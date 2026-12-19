import axios, { type AxiosResponse } from 'axios'
import type Hls from 'hls.js'
import type {
  HlsConfig,
  Loader,
  LoaderCallbacks,
  LoaderConfiguration,
  LoaderContext,
  LoaderStats,
  PlaylistLoaderConstructor,
  PlaylistLoaderContext
} from 'hls.js'
import {
  computed,
  isRef,
  onBeforeUnmount,
  readonly,
  ref,
  watch,
  type ComputedRef,
  type Ref
} from 'vue'

import axiosInstance, { silentRequestConfig } from '@/api/axiosInstance'
import { buildVideoPlaybackUrls, type StreamableVideoFileType } from '@/utils/mediaUrls'

type ReadableRef<T> = Ref<T> | ComputedRef<T>

export type AuthenticatedVideoPlaybackMode = 'idle' | 'preparing' | 'hls' | 'native_hls' | 'error'

export type AuthenticatedVideoStreamErrorReason =
  | 'hls_playlist_unauthorized'
  | 'hls_playlist_forbidden'
  | 'hls_playlist_unavailable'
  | 'hls_preparation_timeout'
  | 'hls_playlist_invalid_response'
  | 'hls_playlist_request_failed'
  | 'hls_playback_failed'

export class AuthenticatedVideoStreamError extends Error {
  readonly reason: AuthenticatedVideoStreamErrorReason
  readonly status?: number
  readonly url?: string
  readonly cause?: unknown

  constructor(
    reason: AuthenticatedVideoStreamErrorReason,
    message: string,
    options: {
      status?: number
      url?: string
      cause?: unknown
    } = {}
  ) {
    super(message)
    this.name = 'AuthenticatedVideoStreamError'
    this.reason = reason
    this.status = options.status
    this.url = options.url
    this.cause = options.cause
  }
}

export interface UseAuthenticatedVideoStreamOptions {
  videoElement: Ref<HTMLVideoElement | null>
  videoId: ReadableRef<number | null | undefined>
  artifactKind?: StreamableVideoFileType | ReadableRef<StreamableVideoFileType>
  enabled?: ReadableRef<boolean>
  onFatalError?: (error: AuthenticatedVideoStreamError) => void
}

const HLS_PLAYLIST_ACCEPT = 'application/vnd.apple.mpegurl, application/x-mpegURL, */*'
const HLS_PLAYLIST_CONTENT_TYPES = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl'
])

function readRef<T>(value: ReadableRef<T>): T {
  return value.value
}

function readArtifactKind(
  value: UseAuthenticatedVideoStreamOptions['artifactKind']
): StreamableVideoFileType {
  if (!value) {
    return 'processed'
  }
  return isRef(value) ? value.value : value
}

function axiosStatus(error: unknown): number | undefined {
  if (!axios.isAxiosError(error)) {
    return undefined
  }
  return error.response?.status
}

function buildPlaylistError(error: unknown, url: string): AuthenticatedVideoStreamError {
  const status = axiosStatus(error)
  if (status === 401) {
    return new AuthenticatedVideoStreamError(
      'hls_playlist_unauthorized',
      'HLS playback is not authenticated.',
      { status, url, cause: error }
    )
  }
  if (status === 403) {
    return new AuthenticatedVideoStreamError(
      'hls_playlist_forbidden',
      'HLS playback is not permitted for this video.',
      { status, url, cause: error }
    )
  }
  if (status === 404) {
    return new AuthenticatedVideoStreamError(
      'hls_playlist_unavailable',
      'Encrypted HLS playback is not available for this video yet.',
      { status, url, cause: error }
    )
  }
  return new AuthenticatedVideoStreamError(
    'hls_playlist_request_failed',
    status === undefined
      ? 'HLS playlist could not be requested.'
      : `HLS playlist request failed with status ${String(status)}.`,
    { status, url, cause: error }
  )
}

function normalizeStreamError(error: unknown): AuthenticatedVideoStreamError {
  if (error instanceof AuthenticatedVideoStreamError) {
    return error
  }
  return new AuthenticatedVideoStreamError(
    'hls_playlist_request_failed',
    'HLS playback failed before the player could be configured.',
    { cause: error }
  )
}

function validateSameOriginMediaUrl(url: string): string {
  const parsedUrl = new URL(url, window.location.origin)
  if (
    parsedUrl.origin !== window.location.origin ||
    !['http:', 'https:'].includes(parsedUrl.protocol)
  ) {
    throw new AuthenticatedVideoStreamError(
      'hls_playlist_request_failed',
      'The encrypted media URL violates the same-origin policy.'
    )
  }
  return parsedUrl.toString()
}

function waitForPreparation(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      window.clearTimeout(timer)
      reject(new DOMException('Playback cancelled', 'AbortError'))
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, milliseconds)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) {
      abort()
    }
  })
}

function preparationDelay(response: AxiosResponse<string>, deadline: number, url: string): number {
  const remaining = deadline - Date.now()
  const retryAfter = String(response.headers['retry-after'] ?? '').trim()
  const seconds = Number(retryAfter)
  const requestedDelay =
    retryAfter && Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now()
  const delay = Number.isFinite(requestedDelay) ? Math.max(1000, requestedDelay) : 2000
  if (remaining <= 0 || delay >= remaining) {
    throw new AuthenticatedVideoStreamError(
      'hls_preparation_timeout',
      'Video preparation timed out. Please reopen the video to retry.',
      { status: response.status, url }
    )
  }
  return delay
}

function playlistNeedsRetry(
  response: AxiosResponse<string>,
  url: string,
  retriedBody: boolean
): boolean {
  if (response.status === 202) return true
  if (response.status === 503) {
    if (response.headers['retry-after']) return true
    throw new AuthenticatedVideoStreamError(
      'hls_playlist_request_failed',
      'The video preparation service is unavailable.',
      { status: response.status, url }
    )
  }
  const contentType = String(response.headers['content-type'] || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase()
  if (!HLS_PLAYLIST_CONTENT_TYPES.has(contentType)) {
    throw new AuthenticatedVideoStreamError(
      'hls_playlist_invalid_response',
      contentType === 'text/html'
        ? 'The video request returned a web page. Check your sign-in and reopen the video.'
        : 'The server returned an unexpected video playlist format.',
      { status: response.status, url }
    )
  }
  if (/^\s*#EXTM3U(?:\r?\n|$)/.test(response.data)) return false
  if (!retriedBody) return true
  throw new AuthenticatedVideoStreamError(
    'hls_playlist_invalid_response',
    'The encrypted playlist is still incomplete after retrying. Please report this video for repair.',
    { status: response.status, url }
  )
}

function requestPlaylist(url: string, signal: AbortSignal, timeout: number) {
  return axiosInstance.get<string>(
    url,
    silentRequestConfig({
      headers: { Accept: HLS_PLAYLIST_ACCEPT },
      responseType: 'text',
      validateStatus: (status: number) => status === 200 || status === 202 || status === 503,
      timeout,
      signal,
      withCredentials: true
    })
  )
}

// One authenticated demand checks the derivative and queues missing playback media.
export async function checkProcessedPlaylist(videoId: number, signal: AbortSignal) {
  const url = validateSameOriginMediaUrl(
    buildVideoPlaybackUrls(videoId, 'processed').hlsPlaylistUrl
  )
  const response = await requestPlaylist(url, signal, 30_000)
  if (response.status === 503) return 'unavailable'
  return playlistNeedsRetry(response, url, true) ? 'preparing' : 'ready'
}

async function validateHlsPlaylist(
  url: string,
  signal: AbortSignal,
  onPreparing: () => void
): Promise<string | null> {
  const deadline = Date.now() + 120_000
  let retriedBody = false
  try {
    while (!signal.aborted) {
      const response = await requestPlaylist(url, signal, Math.max(1, deadline - Date.now()))
      if (!playlistNeedsRetry(response, url, retriedBody)) return response.data.trimStart()
      if (response.status === 200) retriedBody = true
      onPreparing()
      await waitForPreparation(preparationDelay(response, deadline, url), signal)
    }
    return null
  } catch (error) {
    if (error instanceof AuthenticatedVideoStreamError) {
      throw error
    }
    throw buildPlaylistError(error, url)
  }
}

type HlsModule = typeof import('hls.js')

interface ValidatedPlaylist {
  url: string
  text: string
}

/**
 * Serves the playlist that was already fetched and validated to hls.js once,
 * so the manifest is not requested a second time. Every other playlist load
 * (including retries) goes through the configured default loader.
 */
function createValidatedPlaylistLoader(
  playlist: ValidatedPlaylist,
  LoadStats: HlsModule['LoadStats']
): PlaylistLoaderConstructor {
  let pending: ValidatedPlaylist | null = playlist

  return class ValidatedPlaylistLoader implements Loader<PlaylistLoaderContext> {
    private readonly delegate: Loader<LoaderContext>
    private servedContext: PlaylistLoaderContext | null = null
    private servedStats: LoaderStats | null = null
    private aborted = false

    constructor(config: HlsConfig) {
      this.delegate = new config.loader(config)
    }

    get context(): PlaylistLoaderContext | null {
      return this.servedContext ?? (this.delegate.context as PlaylistLoaderContext | null)
    }

    get stats(): LoaderStats {
      return this.servedStats ?? this.delegate.stats
    }

    load(
      context: PlaylistLoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<PlaylistLoaderContext>
    ): void {
      const validated = pending
      if (!validated || context.url !== validated.url) {
        this.delegate.load(context, config, callbacks as LoaderCallbacks<LoaderContext>)
        return
      }
      pending = null
      const stats = new LoadStats()
      const now = performance.now()
      stats.loading = { start: now, first: now, end: now }
      stats.loaded = validated.text.length
      stats.total = validated.text.length
      this.servedContext = context
      this.servedStats = stats
      queueMicrotask(() => {
        if (this.aborted) return
        callbacks.onSuccess({ url: validated.url, data: validated.text }, stats, context, null)
      })
    }

    abort(): void {
      this.aborted = true
      this.delegate.abort()
    }

    destroy(): void {
      this.aborted = true
      this.delegate.destroy()
    }
  }
}

function canPlayNativeHls(video: HTMLVideoElement): boolean {
  return video.canPlayType('application/vnd.apple.mpegurl') !== ''
}

export function useAuthenticatedVideoStream(options: UseAuthenticatedVideoStreamOptions) {
  const playbackMode = ref<AuthenticatedVideoPlaybackMode>('idle')
  const playbackSourceUrl = ref<string>('')
  const playbackError = ref<AuthenticatedVideoStreamError | null>(null)
  const isHlsPlayback = computed(
    () => playbackMode.value === 'hls' || playbackMode.value === 'native_hls'
  )

  let hlsInstance: Hls | null = null
  let playlistAbortController: AbortController | null = null
  let mediaRecoveryAttempted = false
  let loadSerial = 0

  function destroyHls(): void {
    if (hlsInstance) {
      hlsInstance.destroy()
      hlsInstance = null
    }
  }

  function clearVideoElement(video: HTMLVideoElement | null): void {
    playlistAbortController?.abort()
    playlistAbortController = null
    destroyHls()
    if (video) {
      const hadSource = Boolean(video.getAttribute('src') || video.currentSrc)
      if (!video.paused) {
        video.pause()
      }
      video.removeAttribute('src')
      if (hadSource) {
        // Force the user agent to release buffered, decrypted media data.
        video.load()
      }
    }
    playbackSourceUrl.value = ''
  }

  function setError(error: AuthenticatedVideoStreamError): void {
    playbackMode.value = 'error'
    playbackError.value = error
    options.onFatalError?.(error)
  }

  function useNativeHls(video: HTMLVideoElement, url: string): void {
    destroyHls()
    video.crossOrigin = 'use-credentials'
    video.src = url
    playbackSourceUrl.value = url
    playbackMode.value = 'native_hls'
    playbackError.value = null
  }

  function useHlsJs(
    video: HTMLVideoElement,
    playlist: ValidatedPlaylist,
    hlsModule: HlsModule
  ): void {
    const { default: Hls, LoadStats } = hlsModule
    const { url } = playlist
    destroyHls()
    mediaRecoveryAttempted = false
    video.crossOrigin = 'use-credentials'

    const hls = new Hls({
      backBufferLength: 30,
      capLevelToPlayerSize: true,
      maxBufferLength: 30,
      maxMaxBufferLength: 120,
      startFragPrefetch: true,
      pLoader: createValidatedPlaylistLoader(playlist, LoadStats),
      xhrSetup: (xhr: XMLHttpRequest, requestUrl: string) => {
        try {
          validateSameOriginMediaUrl(requestUrl)
        } catch {
          xhr.abort()
          return
        }
        xhr.withCredentials = true
      }
    })
    hlsInstance = hls
    hls.loadSource(url)
    hls.attachMedia(video)
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) {
        return
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveryAttempted) {
        mediaRecoveryAttempted = true
        hls.recoverMediaError()
        return
      }
      clearVideoElement(video)
      setError(
        new AuthenticatedVideoStreamError(
          'hls_playback_failed',
          `HLS playback failed: ${data.type}/${data.details}.`,
          { url, cause: data }
        )
      )
    })

    playbackSourceUrl.value = url
    playbackMode.value = 'hls'
    playbackError.value = null
  }

  function resolveHlsPlaylistUrl(videoId: number): string | null {
    const urls = buildVideoPlaybackUrls(videoId, readArtifactKind(options.artifactKind))
    try {
      return validateSameOriginMediaUrl(urls.hlsPlaylistUrl)
    } catch (error) {
      setError(normalizeStreamError(error))
      return null
    }
  }

  function supportedPlaybackModes(
    video: HTMLVideoElement,
    Hls: typeof import('hls.js').default
  ): { useHlsJs: boolean; useNativeHls: boolean } | null {
    const useHlsJs = Hls.isSupported()
    const useNativeHls = canPlayNativeHls(video)
    if (useHlsJs || useNativeHls) {
      return { useHlsJs, useNativeHls }
    }
    setError(
      new AuthenticatedVideoStreamError(
        'hls_playback_failed',
        'This browser cannot securely play encrypted HLS video.'
      )
    )
    return null
  }

  async function prepareHlsPlaylist(
    url: string,
    serial: number
  ): Promise<ValidatedPlaylist | null> {
    const abortController = new AbortController()
    playlistAbortController = abortController
    try {
      const text = await validateHlsPlaylist(url, abortController.signal, () => {
        if (serial === loadSerial) playbackMode.value = 'preparing'
      })
      return text !== null && serial === loadSerial ? { url, text } : null
    } catch (error) {
      if (serial === loadSerial) setError(normalizeStreamError(error))
      return null
    } finally {
      if (playlistAbortController === abortController) {
        playlistAbortController = null
      }
    }
  }

  async function loadPlayer(
    video: HTMLVideoElement,
    playlist: ValidatedPlaylist,
    serial: number
  ): Promise<void> {
    const { url } = playlist
    try {
      const hlsModule = await import('hls.js')
      if (serial !== loadSerial) return
      const playbackModes = supportedPlaybackModes(video, hlsModule.default)
      if (!playbackModes) return
      if (playbackModes.useHlsJs) {
        useHlsJs(video, playlist, hlsModule)
      } else {
        useNativeHls(video, url)
      }
    } catch (error) {
      if (serial === loadSerial) {
        clearVideoElement(video)
        setError(
          new AuthenticatedVideoStreamError(
            'hls_playback_failed',
            'The HLS player could not be loaded or configured.',
            { url, cause: error }
          )
        )
      }
    }
  }

  async function configurePlayback(): Promise<void> {
    const serial = ++loadSerial
    const video = options.videoElement.value
    const videoId = readRef(options.videoId)
    const enabled = options.enabled ? readRef(options.enabled) : true

    clearVideoElement(video)
    playbackMode.value = 'idle'
    playbackError.value = null

    if (!video || !videoId || !enabled) return
    const url = resolveHlsPlaylistUrl(videoId)
    if (!url) return
    const playlist = await prepareHlsPlaylist(url, serial)
    if (!playlist) return
    await loadPlayer(video, playlist, serial)
  }

  watch(
    [
      () => options.videoElement.value,
      () => readRef(options.videoId),
      () => readArtifactKind(options.artifactKind),
      () => (options.enabled ? readRef(options.enabled) : true)
    ],
    () => {
      void configurePlayback()
    },
    { flush: 'post', immediate: true }
  )

  onBeforeUnmount(() => {
    loadSerial += 1
    clearVideoElement(options.videoElement.value)
    playbackMode.value = 'idle'
  })

  return {
    playbackMode: readonly(playbackMode),
    playbackSourceUrl: readonly(playbackSourceUrl),
    playbackError: readonly(playbackError),
    isHlsPlayback
  }
}
