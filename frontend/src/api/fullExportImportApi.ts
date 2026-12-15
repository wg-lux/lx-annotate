import axiosInstance, { r } from '@/api/axiosInstance'

export type FullExportImportState =
  'uploading' | 'verifying' | 'verified' | 'applying' | 'applied' | 'failed'

export interface FullExportImportCounts {
  videos: number
  annotations: number
  segments: number
  reusedVideos: number
}

export interface FullExportImportSession {
  id: string
  state: FullExportImportState
  centerKey: string
  fileName: string
  sizeBytes: number
  chunkBytes: number
  chunkCount: number
  receivedChunks: number[]
  verification: FullExportImportCounts | null
  result: FullExportImportCounts | null
  error: string
}

const base = 'media/full-export-imports/'
const session = (id: string) => `${base}${encodeURIComponent(id)}/`

export async function createFullExportImport(
  centerKey: string,
  file: File
): Promise<FullExportImportSession> {
  return (
    await axiosInstance.post<FullExportImportSession>(r(base), {
      centerKey,
      fileName: file.name,
      sizeBytes: file.size
    })
  ).data
}

/** Send every chunk the server has not stored yet; identical retries are accepted. */
export async function uploadFullExportArchive(
  current: FullExportImportSession,
  file: File,
  onProgress: (sentBytes: number) => void
): Promise<FullExportImportSession> {
  const received = new Set(current.receivedChunks)
  const sizeOf = (index: number) =>
    Math.min(current.chunkBytes, current.sizeBytes - index * current.chunkBytes)
  let sent = [...received].reduce((total, index) => total + sizeOf(index), 0)
  let latest = current
  onProgress(sent)
  for (let index = 0; index < current.chunkCount; index++) {
    if (received.has(index)) continue
    const start = index * current.chunkBytes
    latest = (
      await axiosInstance.put<FullExportImportSession>(
        r(`${session(current.id)}chunks/${String(index)}/`),
        file.slice(start, start + current.chunkBytes),
        { headers: { 'Content-Type': 'application/octet-stream' } }
      )
    ).data
    sent += sizeOf(index)
    onProgress(sent)
  }
  return latest
}

export async function verifyFullExportImport(id: string): Promise<FullExportImportSession> {
  return (await axiosInstance.post<FullExportImportSession>(r(`${session(id)}verify/`))).data
}

export async function applyFullExportImport(id: string): Promise<FullExportImportSession> {
  return (
    await axiosInstance.post<FullExportImportSession>(r(`${session(id)}apply/`), {
      confirmAuthorizedAnonymized: true
    })
  ).data
}

export async function fetchFullExportImport(id: string): Promise<FullExportImportSession> {
  return (await axiosInstance.get<FullExportImportSession>(r(`${session(id)}status/`))).data
}

export async function discardFullExportImport(id: string): Promise<void> {
  await axiosInstance.delete(r(session(id)))
}
