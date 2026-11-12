import {
  fetchFrameAnnotationExportJobFile,
  fetchFrameAnnotationExportJobFiles,
  frameAnnotationExportJobArchiveUrl
} from '@/api/frameAnnotationExportJobsApi'
import type { UUID } from '@/types/api/endpoints'

// window.showDirectoryPicker is Chromium-only and absent from the TypeScript
// DOM library; the handle types it returns are part of lib.dom.
export type DirectoryPicker = (options: {
  mode: 'readwrite'
}) => Promise<FileSystemDirectoryHandle>

export function getDirectoryPicker(): DirectoryPicker | null {
  const picker: unknown = Reflect.get(window, 'showDirectoryPicker')
  return typeof picker === 'function' ? (picker.bind(window) as DirectoryPicker) : null
}

export interface ExportSaveProgress {
  filesWritten: number
  fileCount: number
  bytesWritten: number
  totalBytes: number
}

export interface ExportSaveResult {
  outputDir: string
  fileCount: number
  totalBytes: number
}

/** User-facing failure; `message` is German and safe to show. */
export class ExportSaveError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExportSaveError'
  }
}

const isDomError = (error: unknown, name: string): boolean =>
  error instanceof DOMException && error.name === name

async function assertFolderAbsent(
  destination: FileSystemDirectoryHandle,
  outputDir: string
): Promise<void> {
  try {
    await destination.getDirectoryHandle(outputDir)
  } catch (error) {
    if (isDomError(error, 'NotFoundError')) {
      return
    }
    throw error
  }
  throw new ExportSaveError(
    `Am gewählten Speicherort existiert bereits ein Ordner „${outputDir}“. Bitte einen anderen Speicherort wählen oder den Ordner zuerst entfernen.`
  )
}

async function writeFile(handle: FileSystemFileHandle, blob: Blob): Promise<void> {
  // The writable stream commits on close(); abort() discards the swap file so
  // no partially written file becomes visible.
  const writable = await handle.createWritable()
  try {
    await writable.write(blob)
  } catch (error) {
    await writable.abort()
    throw error
  }
  await writable.close()
}

/**
 * Write a completed export run into `<chosen folder>/<output_dir>/`.
 *
 * Returns null when the user cancels the folder picker. The picker is opened
 * first so it still runs within the click's user activation. A folder of the
 * same name is never merged into; on failure the folder created here is
 * removed again, and the error says so when that removal fails.
 */
export async function saveExportRunToDirectory(options: {
  jobId: UUID
  picker: DirectoryPicker
  onProgress: (progress: ExportSaveProgress) => void
}): Promise<ExportSaveResult | null> {
  let destination: FileSystemDirectoryHandle
  try {
    destination = await options.picker({ mode: 'readwrite' })
  } catch (error) {
    if (isDomError(error, 'AbortError')) {
      return null
    }
    throw error
  }

  const listing = await fetchFrameAnnotationExportJobFiles(options.jobId)
  const totalBytes = listing.files.reduce((sum, file) => sum + file.size, 0)
  const progress: ExportSaveProgress = {
    filesWritten: 0,
    fileCount: listing.files.length,
    bytesWritten: 0,
    totalBytes
  }
  options.onProgress({ ...progress })

  await assertFolderAbsent(destination, listing.outputDir)
  const runFolder = await destination.getDirectoryHandle(listing.outputDir, { create: true })
  const folders = new Map<string, FileSystemDirectoryHandle>([['', runFolder]])

  const folderFor = async (parts: string[]): Promise<FileSystemDirectoryHandle> => {
    let current = runFolder
    let key = ''
    for (const part of parts) {
      key = key === '' ? part : `${key}/${part}`
      const known = folders.get(key)
      current = known ?? (await current.getDirectoryHandle(part, { create: true }))
      folders.set(key, current)
    }
    return current
  }

  try {
    for (const file of listing.files) {
      const parts = file.path.split('/')
      const name = parts.pop() ?? ''
      const folder = await folderFor(parts)
      const blob = await fetchFrameAnnotationExportJobFile(options.jobId, file.path)
      if (blob.size !== file.size) {
        throw new ExportSaveError(
          `Die Datei ${file.path} wurde unvollständig übertragen (${String(blob.size)} von ${String(file.size)} Bytes).`
        )
      }
      await writeFile(await folder.getFileHandle(name, { create: true }), blob)
      progress.filesWritten += 1
      progress.bytesWritten += file.size
      options.onProgress({ ...progress })
    }
  } catch (error) {
    try {
      await destination.removeEntry(listing.outputDir, { recursive: true })
    } catch {
      throw new ExportSaveError(
        `Speichern nach ${String(progress.filesWritten)} von ${String(progress.fileCount)} Dateien abgebrochen. Der Ordner „${listing.outputDir}“ ist unvollständig und konnte nicht entfernt werden; bitte manuell löschen.`
      )
    }
    throw error
  }

  return { outputDir: listing.outputDir, fileCount: progress.fileCount, totalBytes }
}

/**
 * Fallback without a folder picker: the browser streams archive.zip itself.
 * The listing request runs first so a run that cannot be served (not
 * completed, superseded, symbolic link) fails here instead of as a silently
 * failed browser download.
 */
export async function downloadExportRunArchive(jobId: UUID): Promise<string> {
  const listing = await fetchFrameAnnotationExportJobFiles(jobId)
  const link = document.createElement('a')
  link.href = frameAnnotationExportJobArchiveUrl(jobId)
  link.download = `${listing.outputDir}.zip`
  link.click()
  return listing.outputDir
}
