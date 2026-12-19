import axiosInstance, { r, silentRequestConfig } from '@/api/axiosInstance'
import { fetchElectricalMeasurements, type ElectricalMeasurementsOverview } from './electricalMeasurementsApi'

export interface ActivationLog {
  id: number
  sourceSha256: string
  sourceFormat: 'csv' | 'xlsx'
  sourceTimezone: string
  activationCount: number
}

export interface ActivationsOverview extends ElectricalMeasurementsOverview {
  activationLogs: ActivationLog[]
  maxActivationsPerRequest: number
}

export interface ActivationSummary {
  startedAt: string
  durationS: string
  averagePowerW: string
  energyJ: string
  modeLabel: string
  slotNumber: number
}

export interface ActivationCoverage {
  activationIndex: number
  status: 'mapped' | 'outside_synchronization' | 'outside_recording' | 'unbounded_interval'
  summary: ActivationSummary | null
  firstFrame: number | null
  endFrameExclusive: number | null
  startSeconds: number | null
  endSeconds: number | null
}

export const dateLabels = {
  confirmed: 'Aufnahmedatum in Rohmetadaten und Dateiname stimmt mit dem Protokoll überein.',
  metadata_only: 'Aufnahmedatum nur in den Rohmetadaten bestätigt.',
  filename_only: 'Aufnahmedatum nur im Dateinamen bestätigt.',
  conflict: 'Widersprüchliche Datumsangaben oder Aufnahmeidentität.',
  no_overlap: 'Kein gemeinsames Aufnahmedatum mit dem Protokoll.',
  unavailable: 'Kein Aufnahmedatum für den Abgleich verfügbar.'
}

export interface ActivationPage {
  recordingDateMatch?: keyof typeof dateLabels
  videoId: number
  activationLogId: number
  sourceSha256: string
  generationContentHash: string
  timelineVersion: string
  algorithm: string
  timingErrorSeconds: string
  range: {
    firstActivation: number
    activationCount: number
    totalActivationCount: number
    nextFirstActivation: number | null
  }
  activations: ActivationCoverage[]
}

export interface ActivationRequest {
  videoId: number
  log: ActivationLog
  generationContentHash: string
  firstActivation: number
  activationCount: number
}

export async function fetchActivationsOverview(videoId: number, signal?: AbortSignal): Promise<ActivationsOverview> {
  const overview = await fetchElectricalMeasurements(videoId, signal)
  if (!('activationLogs' in overview) || !Array.isArray(overview.activationLogs)) {
    throw new TypeError('Das Backend unterstützt Aktivierungszusammenfassungen noch nicht.')
  }
  if (!('maxActivationsPerRequest' in overview) || overview.maxActivationsPerRequest !== 500) {
    throw new TypeError('Ungültiger Vertrag für Aktivierungszusammenfassungen.')
  }
  const result = overview as ActivationsOverview
  result.activationLogs.forEach(log => {
    if (!Number.isSafeInteger(log.id) || log.id <= 0 ||
      !/^[0-9a-f]{64}$/.test(log.sourceSha256) ||
      !Number.isSafeInteger(log.activationCount) || log.activationCount <= 0) {
      throw new TypeError('Ungültige Identität der Aktivierungsdatei.')
    }
  })
  return result
}

function requireSummary(summary: ActivationSummary): void {
  const values = [summary.durationS, summary.averagePowerW, summary.energyJ]
  if (!values.every(value => typeof value === 'string' && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value)) && Number(value) >= 0) ||
      !Number.isFinite(Date.parse(summary.startedAt)) || typeof summary.modeLabel !== 'string' || !summary.modeLabel.trim()) {
    throw new TypeError('Ungültige Aktivierungszusammenfassung.')
  }
}

function requireCoverage(row: ActivationCoverage): void {
  if (row.status !== 'mapped') {
    const statuses = ['outside_synchronization', 'outside_recording', 'unbounded_interval']
    if (!statuses.includes(row.status) ||
        [row.summary, row.startSeconds, row.endSeconds, row.firstFrame, row.endFrameExclusive].some(value => value !== null)) {
      throw new TypeError('Ungültige fehlende Zeitzuordnung.')
    }
    return
  }
  const times = [row.startSeconds, row.endSeconds]
  const frames = [row.firstFrame, row.endFrameExclusive]
  if (!times.every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0) ||
      !frames.every(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) ||
      row.summary === null) throw new TypeError('Ungültige Frame-Zuordnung.')
  if (Number(row.endSeconds) < Number(row.startSeconds) || Number(row.endFrameExclusive) < Number(row.firstFrame)) {
    throw new TypeError('Umgekehrte Frame-Zuordnung.')
  }
  requireSummary(row.summary)
}

export async function fetchActivationPage(request: ActivationRequest, signal?: AbortSignal): Promise<ActivationPage> {
  const { data } = await axiosInstance.get<ActivationPage>(
    r(`media/videos/${String(request.videoId)}/electrical-activations/${String(request.log.id)}/`),
    silentRequestConfig({ signal, params: {
      generation_content_hash: request.generationContentHash,
      first_activation: request.firstActivation,
      activation_count: request.activationCount
    } })
  )
  if (data.recordingDateMatch !== undefined && !Object.prototype.hasOwnProperty.call(dateLabels, data.recordingDateMatch)) {
    throw new TypeError('Ungültiger Datumsabgleich.')
  }
  if (data.videoId !== request.videoId || data.activationLogId !== request.log.id ||
      data.sourceSha256 !== request.log.sourceSha256 || data.generationContentHash !== request.generationContentHash ||
      data.timelineVersion !== 'pts_v1' || data.algorithm !== 'activation_frame_coverage_v1') {
    throw new TypeError('Aktivierungen gehören zu einer anderen Datei oder Videogeneration.')
  }
  requirePage(data, request)
  return data
}

function requirePage(page: ActivationPage, request: ActivationRequest): void {
  const count = Math.min(request.activationCount, request.log.activationCount - request.firstActivation)
  const end = request.firstActivation + count
  if (page.range.firstActivation !== request.firstActivation || page.range.activationCount !== count ||
      page.range.totalActivationCount !== request.log.activationCount || page.activations.length !== count ||
      page.range.nextFirstActivation !== (end < request.log.activationCount ? end : null)) {
    throw new TypeError('Ungültige Seiteneinteilung der Aktivierungen.')
  }
  if (typeof page.timingErrorSeconds !== 'string' || !Number.isFinite(Number(page.timingErrorSeconds)) || Number(page.timingErrorSeconds) < 0) {
    throw new TypeError('Ungültige Zeitunsicherheit.')
  }
  page.activations.forEach((row, index) => {
    if (row.activationIndex !== request.firstActivation + index) throw new TypeError('Ungeordnete Aktivierungen.')
    requireCoverage(row)
  })
}
