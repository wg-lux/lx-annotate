<template>
  <ReportingMediaPreviewCards class="mb-3">
    <template #video="{ debug }">
      <div
        v-if="debug"
        class="mt-2 d-flex flex-wrap gap-2"
      >
        <button
          v-for="option in flow.mediaPreload?.latestVideo?.streamOptions"
          :key="`video-${option.type}`"
          class="btn btn-outline-secondary btn-sm"
          :disabled="!isVideoArtifactKind(option.type)"
          @click="selectVideoStream(option.type)"
        >
          {{ option.type }}
        </button>
      </div>
      <div class="mt-2 d-grid gap-2">
        <button
          class="btn btn-outline-secondary btn-sm"
          :disabled="!preferredVideoArtifactKind"
          @click="selectVideoStream(preferredVideoArtifactKind)"
        >
          Video abspielen
        </button>
      </div>
      <video
        v-if="reportingVideoId"
        ref="reportingVideoElement"
        class="w-100 mt-2 rounded border"
        controls
      />
      <div
        v-if="reportingVideoPlaybackError"
        class="alert alert-warning py-2 mt-2 mb-0"
      >
        Video konnte nicht abgespielt werden.
        <span v-if="debug">{{ reportingVideoPlaybackError.message }}</span>
      </div>
    </template>
  </ReportingMediaPreviewCards>
  <section
    class="card border mb-3"
    aria-labelledby="report-frame-heading"
  >
    <h6
      id="report-frame-heading"
      class="card-header"
    >
      Weitere Bilder aus der Untersuchung
    </h6>
    <div class="card-body">
      <button
        class="btn btn-outline-secondary btn-sm mb-2"
        :disabled="frameCandidatesLoading"
        @click="loadFrameCandidates()"
      >
        Bilder durchsuchen
      </button>
      <label
        for="report-frame-label"
        class="form-label small"
        >Nach Markierung filtern</label
      >
      <select
        id="report-frame-label"
        v-model="frameFilterLabel"
        class="form-select form-select-sm mb-2"
        @change="loadFrameCandidates()"
      >
        <option value="">Alle Markierungen</option>
        <option
          v-for="label in frameFilterLabels"
          :key="label"
          :value="label"
        >
          {{ label }}
        </option>
      </select>
      <div
        v-if="frameCandidatesError"
        class="text-danger"
        role="alert"
      >
        {{ frameCandidatesError }}
      </div>
      <div
        v-if="frameCandidatesLoading"
        class="small text-muted"
      >
        Bilder werden geladen…
      </div>
      <div class="small d-grid gap-2">
        <button
          v-for="frame in visibleReportFrames"
          :key="`${frame.videoId}-${frame.frameNumber}`"
          class="btn btn-outline-secondary btn-sm text-start"
          @click="selectFrameStream(frame)"
        >
          Bild #{{ frame.frameNumber }} ·
          {{
            'labels' in frame ? frame.labels.join(', ') : frame.segmentLabel || frame.category || ''
          }}
        </button>
        <img
          v-if="selectedFrameStreamUrl"
          class="img-fluid rounded border mt-1"
          :src="selectedFrameStreamUrl"
          alt="Vorschau des ausgewählten Videobildes"
        />
        <span
          v-if="framePreview.loading.value"
          class="text-muted"
          >Bild wird geladen…</span
        >
        <span
          v-if="framePreview.error.value"
          class="text-danger"
          role="alert"
          >{{ framePreview.error.value }}</span
        >
      </div>
      <div
        v-if="!visibleReportFrames.length && !frameCandidatesLoading"
        class="small text-muted"
      >
        Keine Bilder verfügbar.
      </div>
      <button
        v-if="frameCandidatesNextOffset !== null"
        class="btn btn-outline-secondary btn-sm"
        :disabled="frameCandidatesLoading"
        @click="loadFrameCandidates(true)"
      >
        Weitere Bilder
      </button>
      <button
        class="btn btn-outline-primary btn-sm mt-2"
        :disabled="!canAddReportFrame"
        data-test="add-report-frame"
        @click="flow.preferredReportFrame && flow.addReportFrame(flow.preferredReportFrame)"
      >
        Zum Bericht hinzufügen
      </button>
      <div
        class="small mt-2"
        aria-live="polite"
      >
        <template v-if="flow.selectedReportFrames != null"
          >{{ flow.selectedReportFrames.length }} / 24 Bilder ausgewählt</template
        >
        <template v-else>Ohne eigene Auswahl wird das zuletzt angeklickte Bild bevorzugt.</template>
      </div>
      <ul
        v-if="flow.selectedReportFrames?.length"
        class="list-unstyled mt-2"
      >
        <li
          v-for="frame in flow.selectedReportFrames"
          :key="`${frame.videoId}-${frame.frameNumber}`"
          class="d-flex gap-2 align-items-center mb-1"
        >
          <button
            class="btn btn-link btn-sm"
            @click="selectFrameStream(frame)"
          >
            Bild #{{ frame.frameNumber }}
          </button>
          <button
            class="btn btn-outline-danger btn-sm"
            :aria-label="`Bild ${frame.frameNumber} entfernen`"
            @click="flow.removeReportFrame(frame)"
          >
            Entfernen
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useReportingFlowStore } from '@/stores/reportingFlowStore'
import ReportingMediaPreviewCards from '@/components/Reporting/ReportingMediaPreviewCards.vue'
import { isVideoArtifactKind, preferredArtifactKind } from './reportingShellPresentation'
import { useAuthenticatedFramePreview } from '@/composables/useAuthenticatedFramePreview'
import { fetchReportFrameCandidates, type ReportFrameCandidate } from '@/api/reportExportApi'
import type { ReportFrameSelection } from '@/utils/frameStreams'
import { useAuthenticatedVideoStream } from '@/composables/useAuthenticatedVideoStream'
import type { StreamableVideoFileType } from '@/utils/mediaUrls'

const flow = useReportingFlowStore()
const reportingVideoElement = ref<HTMLVideoElement | null>(null)
const selectedVideoArtifactKind = ref<StreamableVideoFileType>('processed')
// The context video streams on demand so opening a report does not start HLS
// preparation and segment loading for a video nobody watches.
const reportingVideoStreamRequested = ref(false)
const framePreview = useAuthenticatedFramePreview()
const selectedFrameStreamUrl = framePreview.imageUrl
let frameSelectionGeneration = 0
const reportingVideoId = computed(() => flow.mediaPreload?.latestVideo?.id ?? null)
const preferredVideoArtifactKind = computed<StreamableVideoFileType | null>(() =>
  preferredArtifactKind(flow.mediaPreload?.latestVideo?.streamOptions || [])
)

const { playbackError: reportingVideoPlaybackError } = useAuthenticatedVideoStream({
  videoElement: reportingVideoElement,
  videoId: reportingVideoId,
  artifactKind: selectedVideoArtifactKind,
  enabled: computed(
    () =>
      reportingVideoStreamRequested.value &&
      reportingVideoId.value !== null &&
      preferredVideoArtifactKind.value !== null
  )
})

watch(
  [reportingVideoId, () => flow.authSubject, () => flow.patientExaminationId],
  () => {
    reportingVideoStreamRequested.value = false
    selectedVideoArtifactKind.value = preferredVideoArtifactKind.value ?? 'processed'
  },
  { immediate: true, flush: 'sync' }
)

function selectVideoStream(artifactKind: string | null) {
  if (!isVideoArtifactKind(artifactKind)) {
    return
  }
  selectedVideoArtifactKind.value = artifactKind
  reportingVideoStreamRequested.value = true
}

const frameFilterLabel = ref('')
const frameCandidates = ref<ReportFrameCandidate[] | null>(null)
const frameFilterLabels = ref<string[]>([])
const frameCandidatesLoading = ref(false)
const frameCandidatesError = ref('')
const frameCandidatesNextOffset = ref<number | null>(null)
let frameCandidatesGeneration = 0
const visibleReportFrames = computed(
  () => frameCandidates.value ?? flow.mediaPreload?.latestFrames ?? []
)
const canAddReportFrame = computed(() => {
  const frame = flow.preferredReportFrame
  return (
    selectedFrameStreamUrl.value &&
    frame &&
    flow.reportFrameSelectionStatus === 'ready' &&
    (flow.selectedReportFrames?.length ?? 0) < 24 &&
    !flow.selectedReportFrames?.some(
      (item) => item.videoId === frame.videoId && item.frameNumber === frame.frameNumber
    )
  )
})

function isCurrentFrameCandidateRequest(generation: number): boolean {
  return generation === frameCandidatesGeneration
}

function applyFrameCandidatePage(
  page: Awaited<ReturnType<typeof fetchReportFrameCandidates>>,
  append: boolean
): void {
  const previousFrames = append ? (frameCandidates.value ?? []) : []
  frameCandidates.value = [...previousFrames, ...page.frames]
  frameFilterLabels.value = page.labels
  frameCandidatesNextOffset.value = page.nextOffset
}

async function loadFrameCandidates(append = false) {
  const examinationId = flow.patientExaminationId
  if (!examinationId) {
    return
  }
  const generation = ++frameCandidatesGeneration
  frameCandidatesLoading.value = true
  frameCandidatesError.value = ''
  if (!append) {
    frameCandidates.value = []
    frameCandidatesNextOffset.value = null
  }
  try {
    const page = await fetchReportFrameCandidates(
      examinationId,
      frameFilterLabel.value,
      append ? (frameCandidatesNextOffset.value ?? 0) : 0
    )
    if (!isCurrentFrameCandidateRequest(generation)) {
      return
    }
    applyFrameCandidatePage(page, append)
  } catch {
    if (isCurrentFrameCandidateRequest(generation)) {
      frameCandidatesError.value = 'Bilder konnten nicht geladen werden.'
    }
  } finally {
    if (isCurrentFrameCandidateRequest(generation)) {
      frameCandidatesLoading.value = false
    }
  }
}
watch(
  [() => flow.patientExaminationId, () => flow.authSubject],
  () => {
    ++frameCandidatesGeneration
    frameCandidates.value = null
    frameFilterLabels.value = []
    frameFilterLabel.value = ''
    frameCandidatesNextOffset.value = null
    frameCandidatesLoading.value = false
    frameCandidatesError.value = ''
    invalidatePreview()
  },
  { flush: 'sync' }
)

async function selectFrameStream(
  frame: Pick<ReportFrameSelection, 'videoId' | 'frameNumber'>,
  preferForExport = true
) {
  const generation = ++frameSelectionGeneration
  if (preferForExport) {
    flow.setPreferredReportFrame(null, 'loading')
  }
  const selection = await framePreview.load(frame.videoId, frame.frameNumber)
  if (generation !== frameSelectionGeneration) {
    return
  }
  if (preferForExport) {
    flow.setPreferredReportFrame(selection, selection ? 'ready' : 'error')
  }
}

function invalidatePreview() {
  ++frameSelectionGeneration
  framePreview.clear()
  if (flow.reportFrameSelectionStatus === 'loading') flow.setPreferredReportFrame(null, 'error')
}

watch(
  () => flow.mediaPreload?.latestFrames,
  (frames) => {
    invalidatePreview()
    const preview = flow.preferredReportFrame ?? frames?.at(0)
    if (preview && frames) void selectFrameStream(preview, false)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  ++frameCandidatesGeneration
  invalidatePreview()
})
</script>
