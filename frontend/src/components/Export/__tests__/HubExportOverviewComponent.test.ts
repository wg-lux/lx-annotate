import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import HubExportOverviewComponent from '../HubExportOverviewComponent.vue'
import { useHubExportStore } from '@/stores/hubExportStore'
import { endpoints } from '@/types/api/endpoints'

const hoisted = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn()
}))

vi.mock('@/api/axiosInstance', () => ({
  r: (path: string) => `/api/${path}`,
  silentRequestConfig: () => ({ suppressErrorToast: true }),
  default: {
    get: hoisted.get,
    post: hoisted.post
  }
}))

vi.mock('@/types/api/endpoints', () => ({
  endpoints: {
    hubExport: {
      overview: 'hub-export/overview/',
      restartCleanup: (id: number) => `hub-export/videos/${String(id)}/restart-cleanup/`,
      preflight: (id: number) => `hub-export/videos/${String(id)}/preflight/`,
      inspectRecovery: (id: number) => `hub-export/videos/${String(id)}/inspect-recovery/`,
      mark: 'hub-export/mark/',
      offloadEligibleVideos: 'hub-export/offload-eligible-videos/',
      retry: (jobId: string) => `hub-export/jobs/${jobId}/retry/`,
      cleanupLocalFiles: (job_id: string) => `media/videos/hub-transfers/${job_id}/local-files/`,
      unmark: 'hub-export/unmark/'
    },
    media: {
      videoMarkReadyForExport: (id: number) => `media/videos/${String(id)}/mark-ready-for-export/`
    }
  }
}))

describe('HubExportOverviewComponent', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it.each([false, true])('qualifies report completion by current artifact evidence: %s', async (completedCurrentArtifact) => {
    hoisted.get.mockResolvedValue({ data: {
      selectedTargetNodeKey: 'hub-node', sourceNodeKey: 'site', hubNodes: [],
      configReady: true, configError: '', privacySummary: null, syncSummary: null,
      items: [{
        id: 92, resourceKind: 'report', filename: 'corrected.pdf',
        anonymizationStatus: 'validated', segmentAnnotationStatus: 'not_started',
        exportIntegrityStatus: 'persisted_verified', processedMediaPresent: true,
        sourceCenterKey: 'center-a', sourceCenterName: 'Center A',
        markedForUpload: completedCurrentArtifact, markedByUsername: 'operator', markedAt: null,
        outboundJobId: 'job-92', outboundStatus: 'completed', completedCurrentArtifact,
        lastError: '', lastTransferTimestamp: null, targetNodeKey: 'hub-node',
        eligible: true, createdAt: null
      }]
    } })
    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    const progress = wrapper.get('[data-test="hub-transfer-progress-report-92"]').text()
    expect(progress).toContain(completedCurrentArtifact ? 'Übertragen' : 'Historischer Abschluss')
    wrapper.unmount()
  })

  it.each(['completed', 'uploading', 'queued'])('exposes local file cleanup only for completed retained videos: %s', async (outboundStatus) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const item = {
      id: 91, resourceKind: 'video', filename: 'retained.mp4',
      anonymizationStatus: 'validated', segmentAnnotationStatus: 'validated',
      exportIntegrityStatus: 'verified', processedMediaPresent: true,
      sourceCenterKey: 'center-a', sourceCenterName: 'Center A',
      markedForUpload: true, markedByUsername: 'operator', markedAt: null,
      outboundJobId: 'job-91', outboundStatus, lastError: '', blockedReason: '',
      lastTransferTimestamp: null, targetNodeKey: 'hub-node', eligible: false,
      createdAt: null, localFilesRemoved: false
    }
    const data = {
      selectedTargetNodeKey: 'hub-node', sourceNodeKey: 'site', hubNodes: [],
      configReady: true, configError: '', privacySummary: null, syncSummary: null,
      items: [item]
    }
    hoisted.get.mockResolvedValue({ data })
    hoisted.post.mockResolvedValue({ data: { localFilesRemoved: true } })
    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    const button = wrapper.find('[data-test="hub-export-cleanup-job-91"]')
    expect(button.exists()).toBe(outboundStatus === 'completed')
    if (outboundStatus === 'completed') {
      confirm.mockReturnValueOnce(false)
      await button.trigger('click')
      expect(hoisted.post).not.toHaveBeenCalled()
      hoisted.get.mockResolvedValue({ data: { ...data, items: [{ ...item, localFilesRemoved: true }] } })
      await button.trigger('click')
      await flushPromises()
      expect(hoisted.post).toHaveBeenCalledTimes(1)
      expect(hoisted.post).toHaveBeenCalledWith('/api/media/videos/hub-transfers/job-91/local-files/')
      expect(wrapper.find('[data-test="hub-export-cleanup-job-91"]').exists()).toBe(false)
      expect(wrapper.text()).toContain('Lokale Dateien entfernt')
    }
    wrapper.unmount()
    confirm.mockRestore()
  })

  it.each(['queued', 'failed'])(
    'resumes retained %s transfers after remount',
    async (outboundStatus) => {
      vi.useFakeTimers()
      hoisted.get.mockResolvedValue({
        data: {
          selectedTargetNodeKey: 'hub-node',
          sourceNodeKey: 'site-node',
          hubNodes: [],
          configReady: true,
          configError: '',
          items: [
            {
              id: 11,
              resourceKind: 'report',
              filename: 'report.pdf',
              anonymizationStatus: 'validated',
              processedMediaPresent: true,
              sourceCenterKey: 'center-a',
              sourceCenterName: 'Center A',
              markedForUpload: true,
              outboundStatus,
              lastError: '',
              lastTransferTimestamp: null,
              targetNodeKey: 'hub-node',
              eligible: true,
              createdAt: '2026-04-08T12:00:00Z'
            }
          ]
        }
      })
      const first = mount(HubExportOverviewComponent)
      await flushPromises()
      first.unmount()
      const second = mount(HubExportOverviewComponent)
      try {
        await flushPromises()
        const requests = hoisted.get.mock.calls.length
        await vi.advanceTimersByTimeAsync(5000)
        await flushPromises()
        expect(hoisted.get).toHaveBeenCalledTimes(requests + 1)
      } finally {
        second.unmount()
        vi.useRealTimers()
      }
    }
  )

  it('bulk-marks selected eligible items', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [
          {
            nodeKey: 'hub-node',
            displayName: 'Hub',
            baseUrl: 'https://hub.example',
            owningCenterKey: 'center-a'
          }
        ],
        configReady: true,
        configError: '',
        items: [
          {
            id: 11,
            resourceKind: 'report',
            filename: 'report-a.pdf',
            anonymizationStatus: 'validated',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: false,
            markedByUsername: null,
            markedAt: null,
            outboundStatus: '',
            lastError: '',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: '2026-04-08T12:00:00Z'
          }
        ]
      }
    })
    hoisted.post.mockResolvedValue({ data: { markedCount: 1, targetNodeKey: 'hub-node' } })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    await wrapper.get('[data-test="hub-export-select-all"]').setValue(true)
    await wrapper.get('[data-test="hub-export-mark-selected"]').trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith(`/api/${endpoints.hubExport.mark}`, {
      targetNodeKey: 'hub-node',
      resources: [{ id: 11, resourceKind: 'report' }],
      retainLocalProcessedMedia: true
    })
  })

  it('shows persisted marker attribution for marked resources', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [
          {
            nodeKey: 'hub-node',
            displayName: 'Hub',
            baseUrl: 'https://hub.example',
            owningCenterKey: 'center-a'
          }
        ],
        configReady: true,
        configError: '',
        items: [
          {
            id: 41,
            resourceKind: 'report',
            filename: 'report-marked.pdf',
            anonymizationStatus: 'validated',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: true,
            markedByUsername: 'hub-operator',
            markedAt: '2026-08-03T12:00:00Z',
            outboundStatus: 'marked',
            lastError: '',
            blockedReason: '',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: '2026-08-03T11:00:00Z'
          }
        ]
      }
    })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    const marker = wrapper.get('[data-test="hub-export-marker-report-41"]')
    expect(marker.text()).toContain('hub-operator')
    expect(marker.text()).toContain('03.08.26')
  })

  it('shows configuration warnings and bulk-unmarks marked items', async () => {
    hoisted.get
      .mockResolvedValueOnce({
        data: {
          selectedTargetNodeKey: null,
          sourceNodeKey: 'site-node',
          hubNodes: [
            {
              nodeKey: 'hub-node-a',
              displayName: 'Hub A',
              baseUrl: 'https://hub-a.example',
              owningCenterKey: 'center-a'
            },
            {
              nodeKey: 'hub-node-b',
              displayName: 'Hub B',
              baseUrl: 'https://hub-b.example',
              owningCenterKey: 'center-a'
            }
          ],
          configReady: false,
          configError: 'Normal sender mode requires exactly one active central hub node.',
          items: [
            {
              id: 21,
              resourceKind: 'video',
              filename: 'video-a.mp4',
              anonymizationStatus: 'validated',
              processedMediaPresent: true,
              sourceCenterKey: 'center-a',
              sourceCenterName: 'Center A',
              markedForUpload: true,
              outboundStatus: 'marked',
              lastError: '',
              lastTransferTimestamp: null,
              targetNodeKey: 'hub-node-a',
              eligible: true,
              createdAt: '2026-04-08T12:00:00Z'
            }
          ]
        }
      })
      .mockResolvedValueOnce({
        data: {
          selectedTargetNodeKey: 'hub-node-a',
          sourceNodeKey: 'site-node',
          hubNodes: [
            {
              nodeKey: 'hub-node-a',
              displayName: 'Hub A',
              baseUrl: 'https://hub-a.example',
              owningCenterKey: 'center-a'
            }
          ],
          configReady: true,
          configError: '',
          items: [
            {
              id: 21,
              resourceKind: 'video',
              filename: 'video-a.mp4',
              anonymizationStatus: 'validated',
              processedMediaPresent: true,
              sourceCenterKey: 'center-a',
              sourceCenterName: 'Center A',
              markedForUpload: true,
              outboundStatus: 'marked',
              lastError: '',
              lastTransferTimestamp: null,
              targetNodeKey: 'hub-node-a',
              eligible: true,
              createdAt: '2026-04-08T12:00:00Z'
            }
          ]
        }
      })
      .mockResolvedValueOnce({
        data: {
          selectedTargetNodeKey: 'hub-node-a',
          sourceNodeKey: 'site-node',
          hubNodes: [
            {
              nodeKey: 'hub-node-a',
              displayName: 'Hub A',
              baseUrl: 'https://hub-a.example',
              owningCenterKey: 'center-a'
            }
          ],
          configReady: true,
          configError: '',
          items: []
        }
      })
    hoisted.post.mockResolvedValue({ data: { unmarkedCount: 1, targetNodeKey: 'hub-node-a' } })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    expect(wrapper.get('[data-test="hub-export-config-warning"]').text()).toContain(
      'exactly one active central hub node'
    )

    const store = useHubExportStore()
    store.selectedTargetNodeKey = 'hub-node-a'
    await store.fetchOverview('hub-node-a')
    await flushPromises()

    await wrapper.get('[data-test="hub-export-select-all"]').setValue(true)
    await wrapper.get('[data-test="hub-export-unmark-selected"]').trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith(`/api/${endpoints.hubExport.unmark}`, {
      targetNodeKey: 'hub-node-a',
      resources: [{ id: 21, resourceKind: 'video' }]
    })
  })

  it('shows a warning privacy badge and k-anonymity metrics', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [
          {
            nodeKey: 'hub-node',
            displayName: 'Hub',
            baseUrl: 'https://hub.example',
            owningCenterKey: 'center-a'
          }
        ],
        configReady: true,
        configError: '',
        privacySummary: {
          minK: 5,
          eligibleResourceCount: 3,
          eligibleCaseCount: 3,
          markedResourceCount: 0,
          smallestEquivalenceClassSize: 3,
          violatingEquivalenceClassCount: 1,
          passesKAnonymity: false,
          status: 'warning'
        },
        items: [
          {
            id: 31,
            resourceKind: 'report',
            filename: 'report-small.pdf',
            anonymizationStatus: 'validated',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: false,
            outboundStatus: '',
            lastError: '',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: '2026-04-08T12:00:00Z'
          }
        ]
      }
    })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    expect(wrapper.get('[data-test="hub-export-privacy-summary"]').text()).toContain(
      'K-Anonymität k=5'
    )
    expect(wrapper.get('[data-test="hub-export-privacy-badge"]').text()).toBe('nicht ausreichend')
    expect(wrapper.get('[data-test="hub-export-privacy-smallest-class"]').text()).toBe('3')
    expect(wrapper.get('[data-test="hub-export-privacy-violating-classes"]').text()).toBe('1')
  })

  it('shows ineligible videos when the backend provides a blocked reason', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [
          {
            nodeKey: 'hub-node',
            displayName: 'Hub',
            baseUrl: 'https://hub.example',
            owningCenterKey: 'center-a'
          }
        ],
        configReady: true,
        configError: '',
        syncSummary: {
          centers: [
            {
              centerKey: 'center-a',
              displayName: 'Center A',
              activeNodeKeys: ['site-node'],
              processedFiles: [
                {
                  resourceKind: 'video',
                  resourceId: 31,
                  filename: 'video-cleanup.mp4',
                  resourceHash: 'cleanup-hash',
                  processedFileHash: 'cleanup-processed-hash',
                  centerKey: 'center-a',
                  centerName: 'Center A',
                  eligible: false,
                  transferRegistered: false,
                  transferKey: null,
                  transferStatus: '',
                  targetNodeKey: null
                }
              ],
              candidateCount: 0,
              rejectionCount: 1,
              duplicateCount: 0
            }
          ],
          rejections: [
            {
              resourceKind: 'video',
              resourceId: 31,
              filename: 'video-cleanup.mp4',
              centerKey: 'center-a',
              reason: 'segment_cleanup_pending',
              detail: 'segment cleanup pending'
            }
          ],
          duplicates: [],
          processedFileCount: 1,
          candidateCount: 0
        },
        items: [
          {
            id: 31,
            resourceKind: 'video',
            filename: 'video-cleanup.mp4',
            anonymizationStatus: 'validated',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: false,
            outboundStatus: '',
            lastError: '',
            blockedReason: 'segment cleanup pending',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: false,
            createdAt: '2026-04-08T12:00:00Z'
          }
        ]
      }
    })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    expect(wrapper.text()).toContain('video-cleanup.mp4')
    expect(wrapper.text()).toContain('Die Segmentbereinigung läuft noch.')
    expect(
      wrapper.get('[data-test="hub-export-select-video-31"]').attributes('disabled')
    ).toBeDefined()
  })

  it('summarizes centers, processed files, rejections, and registered transfers', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [
          {
            nodeKey: 'hub-node',
            displayName: 'Hub',
            baseUrl: 'https://hub.example',
            owningCenterKey: null
          }
        ],
        configReady: true,
        configError: '',
        syncSummary: {
          centers: [
            {
              centerKey: 'center-a',
              displayName: 'Center A',
              activeNodeKeys: ['site-node'],
              processedFiles: [
                {
                  resourceKind: 'video',
                  resourceId: 41,
                  filename: 'candidate.mp4',
                  resourceHash: 'candidate-hash',
                  processedFileHash: 'candidate-processed-hash',
                  centerKey: 'center-a',
                  centerName: 'Center A',
                  eligible: true,
                  transferRegistered: false,
                  transferKey: null,
                  transferStatus: '',
                  targetNodeKey: null
                },
                {
                  resourceKind: 'video',
                  resourceId: 43,
                  filename: 'registered.mp4',
                  resourceHash: 'registered-hash',
                  processedFileHash: 'registered-processed-hash',
                  centerKey: 'center-a',
                  centerName: 'Center A',
                  eligible: true,
                  transferRegistered: true,
                  transferKey: 'site-node__video__registered-hash__processed_v1',
                  transferStatus: 'queued',
                  targetNodeKey: 'hub-node'
                }
              ],
              candidateCount: 1,
              rejectionCount: 0,
              duplicateCount: 1
            },
            {
              centerKey: 'center-b',
              displayName: 'Center B',
              activeNodeKeys: [],
              processedFiles: [],
              candidateCount: 0,
              rejectionCount: 1,
              duplicateCount: 0
            }
          ],
          rejections: [
            {
              resourceKind: 'report',
              resourceId: 42,
              filename: 'rejected.pdf',
              centerKey: 'center-b',
              reason: 'missing_processed_file',
              detail: 'processed media missing'
            }
          ],
          duplicates: [
            {
              resourceKind: 'video',
              resourceId: 43,
              filename: 'registered.mp4',
              centerKey: 'center-a',
              reason: 'transfer_already_registered',
              transferKey: 'site-node__video__registered-hash__processed_v1',
              transferStatus: 'queued',
              targetNodeKey: 'hub-node'
            }
          ],
          processedFileCount: 2,
          candidateCount: 1
        },
        items: [
          {
            id: 41,
            resourceKind: 'video',
            filename: 'candidate.mp4',
            anonymizationStatus: 'validated',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: false,
            outboundStatus: '',
            lastError: '',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: null
          },
          {
            id: 42,
            resourceKind: 'report',
            filename: 'rejected.pdf',
            anonymizationStatus: 'not_started',
            processedMediaPresent: false,
            sourceCenterKey: 'center-b',
            sourceCenterName: 'Center B',
            markedForUpload: false,
            outboundStatus: '',
            lastError: '',
            blockedReason: 'processed media missing',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: false,
            createdAt: null
          },
          {
            id: 43,
            resourceKind: 'video',
            filename: 'registered.mp4',
            anonymizationStatus: 'validated',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: true,
            outboundStatus: 'queued',
            lastError: '',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: null
          }
        ]
      }
    })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    expect(wrapper.get('[data-test="hub-sync-center-count"]').text()).toContain('2')
    expect(wrapper.get('[data-test="hub-sync-processed-count"]').text()).toContain('2')
    expect(wrapper.get('[data-test="hub-sync-rejection-count"]').text()).toContain('1')
    expect(wrapper.get('[data-test="hub-sync-duplicate-count"]').text()).toContain('1')
    expect(wrapper.get('[data-test="hub-sync-center-center-a"]').text()).toContain('Center A')
    expect(wrapper.get('[data-test="hub-sync-rejections"]').text()).toContain(
      'Die anonymisierte verarbeitete Datei fehlt noch.'
    )
    expect(wrapper.get('[data-test="hub-sync-duplicates"]').text()).toContain('queued')
    expect(wrapper.text()).toContain('rejected.pdf')
  })

  it('shows progress stages without rendering transfer problems as red errors', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [
          {
            nodeKey: 'hub-node',
            displayName: 'Hub',
            baseUrl: 'https://hub.example',
            owningCenterKey: null
          }
        ],
        configReady: true,
        configError: '',
        items: [
          {
            id: 51,
            resourceKind: 'video',
            filename: 'uploading.mp4',
            anonymizationStatus: 'validated',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: true,
            outboundStatus: 'uploading',
            lastError: '',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: '2026-04-08T12:00:00Z'
          },
          {
            id: 52,
            resourceKind: 'report',
            filename: 'waiting.pdf',
            anonymizationStatus: 'validated',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: true,
            outboundStatus: 'failed',
            failureClass: 'authorization_denial',
            lastError: 'Hub temporarily unavailable',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: '2026-04-08T12:00:00Z'
          },
          {
            id: 53,
            resourceKind: 'video',
            filename: 'cleanup.mp4',
            anonymizationStatus: 'validated',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: false,
            outboundStatus: '',
            lastError: '',
            blockedReason: 'segment cleanup pending',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: false,
            createdAt: '2026-04-08T12:00:00Z'
          }
        ]
      }
    })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    expect(wrapper.get('[data-test="hub-transfer-active-count"]').text()).toContain('1')
    expect(wrapper.get('[data-test="hub-transfer-attention-count"]').text()).toContain('1')
    expect(wrapper.get('[data-test="hub-transfer-prerequisite-count"]').text()).toContain('1')
    expect(wrapper.get('[data-test="hub-transfer-overall-progress"]').text()).toContain('keine Byteanzeige')
    expect(wrapper.get('[data-test="hub-transfer-progress-video-51"]').text()).toContain(
      'Datei wird übertragen'
    )
    expect(wrapper.get('[data-test="hub-transfer-progress-report-52"]').text()).toContain(
      'Prüfung erforderlich'
    )
    expect(wrapper.text()).toContain('Node-Autorisierung abgelehnt')
    expect(wrapper.text()).toContain('Die Segmentbereinigung läuft noch.')
    expect(wrapper.find('.alert-danger').exists()).toBe(false)
    expect(wrapper.find('.bg-danger').exists()).toBe(false)

    wrapper.unmount()
  })

  it('shows canonical workflow states and a marking-time integrity rejection', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [
          {
            nodeKey: 'hub-node',
            displayName: 'Hub',
            baseUrl: 'https://hub.example',
            owningCenterKey: 'center-a'
          }
        ],
        configReady: true,
        configError: '',
        items: [
          {
            id: 61,
            resourceKind: 'video',
            filename: 'integrity-race.mp4',
            anonymizationStatus: 'validated',
            segmentAnnotationStatus: 'validated',
            exportIntegrityStatus: 'persisted_verified',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: false,
            markedByUsername: null,
            markedAt: null,
            outboundStatus: '',
            lastError: '',
            blockedReason: '',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: null
          }
        ]
      }
    })
    hoisted.post.mockRejectedValue({
      isAxiosError: true,
      message: 'Request failed with status code 400',
      response: {
        data: {
          detail: 'Video 61 is not eligible for hub export: processed media hash mismatch.'
        }
      }
    })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    expect(wrapper.get('[data-test="hub-export-segment-status-video-61"]').text()).toBe('Validiert')
    expect(wrapper.get('[data-test="hub-export-integrity-status-video-61"]').text()).toBe(
      'Nachweis vorhanden'
    )

    await wrapper.get('[data-test="hub-export-select-video-61"]').setValue(true)
    await wrapper.get('[data-test="hub-export-mark-selected"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="hub-export-operation-error"]').text()).toContain(
      'processed media hash mismatch'
    )
    expect(
      wrapper.get('[data-test="hub-export-select-video-61"]').attributes('checked')
    ).toBeDefined()
  })

  it('offers row and bulk export-readiness checks in German', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [],
        configReady: true,
        configError: '',
        privacySummary: null,
        syncSummary: null,
        items: [
          {
            id: 2,
            resourceKind: 'video',
            filename: 'NINJAU_S001_S001_T004.mp4',
            anonymizationStatus: 'validated',
            segmentAnnotationStatus: 'validated',
            exportIntegrityStatus: 'not_ready',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: false,
            markedByUsername: null,
            markedAt: null,
            outboundStatus: '',
            lastError: '',
            blockedReason: 'not ready for export',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: false,
            createdAt: null
          }
        ]
      }
    })
    hoisted.post.mockResolvedValue({ data: { success: true, readyForExport: true } })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    expect(wrapper.get('[data-test="hub-export-check-readiness-video-2"]').text()).toBe(
      'Exportfreigabe prüfen'
    )
    expect(wrapper.get('[data-test="hub-export-check-readiness-all"]').text()).toBe(
      'Alle Videos auf Exportfreigabe prüfen'
    )

    await wrapper.get('[data-test="hub-export-check-readiness-video-2"]').trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith('/api/media/videos/2/mark-ready-for-export/', {
      centerKey: 'center-a'
    })
  })

  it('queues all eligible videos through the German bulk transfer button', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [
          {
            nodeKey: 'hub-node',
            displayName: 'Hub',
            baseUrl: 'https://hub.example',
            owningCenterKey: 'center-a'
          }
        ],
        configReady: true,
        configError: '',
        privacySummary: null,
        syncSummary: null,
        items: [
          {
            id: 71,
            resourceKind: 'video',
            filename: 'eligible.mp4',
            anonymizationStatus: 'validated',
            segmentAnnotationStatus: 'validated',
            exportIntegrityStatus: 'verified',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: false,
            markedByUsername: null,
            markedAt: null,
            outboundStatus: '',
            lastError: '',
            blockedReason: '',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: null
          }
        ]
      }
    })
    hoisted.post.mockResolvedValue({
      data: {
        targetNodeKey: 'hub-node',
        discoveredCount: 1,
        eligibleCount: 1,
        queuedCount: 1,
        alreadyRegisteredCount: 0,
        skippedCount: 0
      }
    })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    expect(wrapper.get('[data-test="hub-local-retention-explanation"]').text()).toContain('redundant')
    await wrapper.get('[data-test="hub-local-retention"]').setValue('false')
    expect(wrapper.get('[data-test="hub-local-retention-explanation"]').text()).toContain('Rückübertragung')

    const button = wrapper.get('[data-test="hub-export-offload-eligible-videos"]')
    expect(button.text()).toBe('Alle geeigneten Videos zum Hub übertragen')
    await button.trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith('/api/hub-export/offload-eligible-videos/', {
      targetNodeKey: 'hub-node',
      retainLocalProcessedMedia: false
    })
  })

  it('enables the bulk transfer button for an eligible failed video', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [
          {
            nodeKey: 'hub-node',
            displayName: 'Hub',
            baseUrl: 'https://hub.example',
            owningCenterKey: 'center-a'
          }
        ],
        configReady: true,
        configError: '',
        privacySummary: null,
        syncSummary: null,
        items: [
          {
            id: 72,
            resourceKind: 'video',
            filename: 'failed-video.mp4',
            anonymizationStatus: 'validated',
            segmentAnnotationStatus: 'validated',
            exportIntegrityStatus: 'verified',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: true,
            markedByUsername: 'hub-operator',
            markedAt: '2026-08-20T08:00:00Z',
            outboundJobId: 'job-72',
            outboundStatus: 'failed',
            failureClass: 'transient_retry',
            lastError: 'Hub transfer temporarily failed.',
            blockedReason: '',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: null
          }
        ]
      }
    })
    hoisted.post.mockResolvedValue({
      data: {
        targetNodeKey: 'hub-node',
        discoveredCount: 1,
        eligibleCount: 1,
        queuedCount: 1,
        alreadyRegisteredCount: 0,
        skippedCount: 0
      }
    })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    const button = wrapper.get('[data-test="hub-export-offload-eligible-videos"]')
    expect(button.attributes('disabled')).toBeUndefined()
    await button.trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith('/api/hub-export/offload-eligible-videos/', {
      targetNodeKey: 'hub-node',
      retainLocalProcessedMedia: true
    })
  })

  it('filters hub resources by resource type and processed-media storage state', async () => {
    hoisted.get.mockResolvedValue({
      data: {
        selectedTargetNodeKey: 'hub-node',
        sourceNodeKey: 'site-node',
        hubNodes: [],
        configReady: true,
        configError: '',
        privacySummary: null,
        syncSummary: null,
        items: [
          {
            id: 81,
            resourceKind: 'video',
            filename: 'stored-video.mp4',
            anonymizationStatus: 'validated',
            segmentAnnotationStatus: 'validated',
            exportIntegrityStatus: 'verified',
            processedMediaPresent: true,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: false,
            markedByUsername: null,
            markedAt: null,
            outboundStatus: '',
            lastError: '',
            blockedReason: '',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: true,
            createdAt: null
          },
          {
            id: 82,
            resourceKind: 'report',
            filename: 'missing-report.pdf',
            anonymizationStatus: 'validated',
            segmentAnnotationStatus: 'not_started',
            exportIntegrityStatus: 'missing_processed_media',
            processedMediaPresent: false,
            sourceCenterKey: 'center-a',
            sourceCenterName: 'Center A',
            markedForUpload: false,
            markedByUsername: null,
            markedAt: null,
            outboundStatus: '',
            lastError: '',
            blockedReason: 'processed media missing',
            lastTransferTimestamp: null,
            targetNodeKey: 'hub-node',
            eligible: false,
            createdAt: null
          }
        ]
      }
    })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    await wrapper.get('[data-test="hub-resource-type-filter"]').setValue('report')
    let rows = wrapper.findAll('.table-responsive > table.table-hover tbody tr')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('missing-report.pdf')
    expect(wrapper.get('[data-test="hub-export-table-filters"]').text()).toContain(
      '1 von 2 Ressourcen'
    )

    await wrapper.get('[data-test="hub-storage-state-filter"]').setValue('present')
    expect(wrapper.text()).toContain('Keine passenden Ressourcen')

    await wrapper.get('[data-test="hub-table-filters-reset"]').trigger('click')
    rows = wrapper.findAll('.table-responsive > table.table-hover tbody tr')
    expect(rows).toHaveLength(2)

    await wrapper.get('[data-test="hub-storage-state-filter"]').setValue('missing')
    rows = wrapper.findAll('.table-responsive > table.table-hover tbody tr')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('missing-report.pdf')
  })

  it('offers an explicit retry for a failed transfer job', async () => {
    hoisted.get
      .mockResolvedValueOnce({
        data: {
          selectedTargetNodeKey: 'hub-node',
          sourceNodeKey: 'site-node',
          hubNodes: [
            {
              nodeKey: 'hub-node',
              displayName: 'Hub',
              baseUrl: 'https://hub.example',
              owningCenterKey: 'center-a'
            }
          ],
          configReady: true,
          configError: '',
          privacySummary: null,
          syncSummary: null,
          items: [
            {
              id: 91,
              resourceKind: 'video',
              filename: 'failed-video.mp4',
              anonymizationStatus: 'validated',
              segmentAnnotationStatus: 'validated',
              exportIntegrityStatus: 'verified',
              processedMediaPresent: true,
              sourceCenterKey: 'center-a',
              sourceCenterName: 'Center A',
              markedForUpload: true,
              markedByUsername: 'hub-operator',
              markedAt: '2026-08-20T08:00:00Z',
              outboundJobId: 'job-91',
              outboundStatus: 'failed',
              failureClass: 'configuration_rejection',
              lastError: 'Hub transfer configuration or payload was rejected.',
              blockedReason: '',
              lastTransferTimestamp: null,
              targetNodeKey: 'hub-node',
              eligible: true,
              createdAt: '2026-08-20T08:00:00Z'
            }
          ]
        }
      })
      .mockResolvedValueOnce({
        data: {
          selectedTargetNodeKey: 'hub-node',
          sourceNodeKey: 'site-node',
          hubNodes: [],
          configReady: true,
          configError: '',
          privacySummary: null,
          syncSummary: null,
          items: []
        }
      })
    hoisted.post.mockResolvedValue({
      data: {
        outboundJobId: 'job-91',
        transferKey: 'site-node__video__hash__processed_v1',
        localStatus: 'queued'
      }
    })

    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()

    expect(wrapper.text()).toContain('Prüfung erforderlich')
    expect(wrapper.text()).not.toContain('Wartet auf erneuten Versuch')
    const retryButton = wrapper.get('[data-test="hub-export-retry-job-91"]')
    expect(retryButton.text()).toBe('Erneut versuchen')
    await retryButton.trigger('click')
    await flushPromises()

    expect(hoisted.post).toHaveBeenCalledWith('/api/hub-export/jobs/job-91/retry/')
  })
})


describe('hub recovery guidance', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })
  const overview = (action: string, blockers: object[] = []) => ({
    selectedTargetNodeKey: 'hub-node', sourceNodeKey: 'site-node', hubNodes: [], configReady: true, configError: '',
    items: [{ id: 38, resourceKind: 'video', filename: 'selected-video', anonymizationStatus: 'validated',
      segmentAnnotationStatus: 'validated', exportIntegrityStatus: 'persisted_verified', processedMediaPresent: true,
      sourceCenterKey: 'center-a', markedForUpload: false, outboundStatus: '', lastError: '', eligible: true,
      recovery: { verification: 'stored_metadata', blockers, allowedActions: [action], checkedAt: null, completedCurrentArtifact: false }
    }]
  })
  it('shows local usage and unavailable probes without starting a transfer', async () => {
    const observedAt = '2026-10-13T10:00:00Z'
    hoisted.get.mockResolvedValue({ data: { ...overview('preflight'), resourceChecks: [
      { key: 'storage.media', status: 'warning', summary: '8 GiB free', observedAt },
      { key: 'hardware.cpu', status: 'ok', summary: 'CPU 70% used', observedAt },
      { key: 'hardware.gpu', status: 'unknown', summary: 'Unavailable', observedAt }
    ] } })
    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    const resources = wrapper.get('[data-test="site-resources"]').text()
    for (const value of ['8 GiB free', 'Warnung', 'CPU 70%', 'GPU', 'Unbekannt']) expect(resources).toContain(value)
    expect(hoisted.post).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it.each(['mark', 'send', 'retry'])('runs only the selected %s action after preflight', async action => {
    const data = overview('preflight')
    const item = { ...data.items[0], markedForUpload: action !== 'mark',
      outboundStatus: action === 'retry' ? 'failed' : action === 'send' ? 'marked' : '',
      outboundJobId: action === 'mark' ? null : 'job-38' }
    hoisted.get.mockResolvedValueOnce({ data: { ...data, items: [item] } }).mockResolvedValue({ data: overview('preflight') })
    hoisted.post.mockResolvedValueOnce({ data: { ...item.recovery, allowedActions: [action], verification: 'fresh_payload' } })
      .mockResolvedValueOnce({ data: {} })
    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    const next = () => wrapper.get('[data-test="hub-next-step-38"]')
    await next().trigger('click')
    await flushPromises()
    expect(hoisted.post).toHaveBeenCalledExactlyOnceWith('/api/hub-export/videos/38/preflight/')
    await next().trigger('click')
    await flushPromises()
    expect(hoisted.post).toHaveBeenCalledTimes(2)
    if (action === 'retry') {
      expect(hoisted.post).toHaveBeenLastCalledWith('/api/hub-export/jobs/job-38/retry/')
    } else {
      expect(hoisted.post).toHaveBeenLastCalledWith('/api/hub-export/mark/', {
        targetNodeKey: 'hub-node', resources: [{ id: 38, resourceKind: 'video' }],
        retainLocalProcessedMedia: action === 'mark' ? true : undefined,
        queueMarkedJobId: action === 'send' ? 'job-38' : undefined
      })
    }
    expect(next().text()).toBe('Transfer prüfen')
    wrapper.unmount()
  })

  it('allows the requested proof repair even when the overview had a verified digest', async () => {
    hoisted.get.mockImplementation(() => Promise.resolve({ data: overview('preflight') }))
    hoisted.post.mockResolvedValueOnce({ data: overview('check_export_readiness', [
      { code: 'export_proof', action: 'check_export_readiness', detail: 'Renew export proof' }
    ]).items[0].recovery }).mockResolvedValueOnce({ data: {} })
    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    const next = () => wrapper.get('[data-test="hub-next-step-38"]')
    await next().trigger('click')
    await flushPromises()
    await next().trigger('click')
    await flushPromises()
    expect(hoisted.post).toHaveBeenLastCalledWith('/api/media/videos/38/mark-ready-for-export/', { centerKey: 'center-a' })
    expect(next().text()).toBe('Transfer prüfen')
    wrapper.unmount()
  })

  it('shows the specific administrative blocker and clears it on manual refresh', async () => {
    hoisted.get.mockResolvedValue({ data: overview('preflight') })
    hoisted.post.mockResolvedValueOnce({ data: overview('administrator_recovery', [
      { code: 'receipt', action: 'administrator_recovery', detail: 'Receipt mismatch' }
    ]).items[0].recovery })
    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    const next = () => wrapper.get('[data-test="hub-next-step-38"]')
    await next().trigger('click')
    await flushPromises()
    await next().trigger('click')
    expect(wrapper.get('[role="status"]').text()).toContain('Video-ID 38. Receipt mismatch')
    expect(hoisted.post).toHaveBeenCalledTimes(1)
    await wrapper.get('[data-test="hub-export-refresh"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('Receipt mismatch')
    expect(next().text()).toBe('Transfer prüfen')
    wrapper.unmount()
  })

  it('keeps a repair available through polling only while the failed job is unchanged', async () => {
    vi.useFakeTimers()
    let jobId = 'job-38'
    hoisted.get.mockImplementation(() => {
      const data = overview('preflight')
      return Promise.resolve({ data: { ...data, items: [{ ...data.items[0], markedForUpload: true,
        outboundStatus: 'failed', outboundJobId: jobId }] } })
    })
    hoisted.post.mockResolvedValueOnce({ data: overview('check_frame_mapping', [
      { code: 'provenance', detail: 'Conflicting frame mapping', action: 'check_frame_mapping' }
    ]).items[0].recovery })
    const wrapper = mount(HubExportOverviewComponent)
    try {
      await flushPromises()
      await wrapper.get('[data-test="hub-next-step-38"]').trigger('click')
      await vi.advanceTimersByTimeAsync(5000)
      expect(wrapper.find('[data-test="hub-provenance-repair-38"]').exists()).toBe(true)
      expect(wrapper.get('[data-test="hub-export-retry-job-38"]').attributes('disabled')).toBeDefined()
      jobId = 'replacement'
      await vi.advanceTimersByTimeAsync(5000)
      expect(wrapper.find('[data-test="hub-provenance-repair-38"]').exists()).toBe(false)
      expect(wrapper.get('[data-test="hub-next-step-38"]').text()).toBe('Transfer prüfen')
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('recovers a marked failed video and retries only its existing job after an explicit click', async () => {
    const data = overview('preflight')
    const item = { ...data.items[0], markedForUpload: true, outboundStatus: 'failed', outboundJobId: 'job-38' }
    hoisted.get.mockResolvedValue({ data: { ...data, items: [item] } })
    hoisted.post.mockResolvedValueOnce({ data: {
      verification: 'stored_metadata', blockers: [{ code: 'provenance', detail: 'Conflicting frame mapping', action: 'check_frame_mapping' }],
      allowedActions: ['check_frame_mapping'], completedCurrentArtifact: false
    } })
    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    expect(wrapper.find('[data-test="hub-provenance-repair-38"]').exists()).toBe(false)
    await wrapper.get('[data-test="hub-next-step-38"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="hub-export-retry-job-38"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="hub-provenance-repair-38"]').trigger('click')
    const panel = wrapper.get('[data-test="provenance-repair"]')
    const response = { videoId: 38, mappingStatus: 'unresolved', electricalMatchingEligible: false, originalTimestampsAvailable: true }
    hoisted.post.mockResolvedValueOnce({ data: { ...response, status: 'preview' } })
    await panel.findAll('button')[0].trigger('click')
    await flushPromises()
    expect(hoisted.post).toHaveBeenLastCalledWith('/api/media/videos/38/provenance/recover/', {
      acknowledge_unresolved: true, dry_run: true, recording_started_at: null, recording_ended_at: null
    }, { suppressErrorToast: true })
    hoisted.post.mockResolvedValueOnce({ data: { ...response, status: 'recovered' } })
    await panel.findAll('button')[1].trigger('click')
    await flushPromises()
    expect(hoisted.post).toHaveBeenCalledTimes(3)
    expect(hoisted.post).toHaveBeenLastCalledWith('/api/media/videos/38/provenance/recover/', {
      acknowledge_unresolved: true, dry_run: false, recording_started_at: null, recording_ended_at: null
    }, { suppressErrorToast: true })
    expect(wrapper.text()).toContain('Die Wiederherstellung hat keine lokalen Dateien entfernt')
    const retry = wrapper.get('[data-test="hub-export-retry-job-38"]')
    expect(retry.attributes('disabled')).toBeUndefined()
    hoisted.post.mockResolvedValueOnce({ data: { outboundJobId: 'job-38', transferKey: 'same-transfer', localStatus: 'queued' } })
    hoisted.get.mockResolvedValue({ data: { ...data, items: [{ ...item, outboundStatus: 'queued' }] } })
    await retry.trigger('click')
    await flushPromises()
    expect(hoisted.post).toHaveBeenCalledTimes(4)
    expect(hoisted.post).toHaveBeenLastCalledWith('/api/hub-export/jobs/job-38/retry/')
    expect(wrapper.find('[data-test="hub-export-retry-job-38"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('includes videos without jobs and preserves selection during refresh', async () => {
    hoisted.get.mockResolvedValue({ data: overview('preflight') })
    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    await wrapper.get('[data-test="hub-needs-action"]').setValue(true)
    expect(wrapper.text()).toContain('Handlungsbedarf (1)')
    await wrapper.get('[data-test="hub-export-select-video-38"]').setValue(true)
    await useHubExportStore().fetchOverview()
    await flushPromises()
    expect((wrapper.get('[data-test="hub-export-select-video-38"]').element as HTMLInputElement).checked).toBe(true)
    expect(wrapper.text()).not.toContain('Freigegeben')
    wrapper.unmount()
  })
  it('runs only preflight and offers a frame-mapping check for conflicting evidence', async () => {
    hoisted.get.mockResolvedValue({ data: overview('preflight') })
    hoisted.post.mockResolvedValue({ data: { verification: 'stored_metadata', blockers: [{ code: 'provenance', detail: 'Conflicting frame mapping', action: 'check_frame_mapping' }], allowedActions: ['check_frame_mapping'], checkedAt: '2026-10-13T10:00:00Z', completedCurrentArtifact: false } })
    const wrapper = mount(HubExportOverviewComponent, { attachTo: document.body })
    await flushPromises()
    const button = wrapper.get<HTMLButtonElement>('[data-test="hub-next-step-38"]')
    button.element.focus()
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    await flushPromises()
    expect(hoisted.post).toHaveBeenCalledExactlyOnceWith('/api/hub-export/videos/38/preflight/')
    expect(wrapper.get('[data-test="hub-provenance-repair-38"]').text()).toBe('Frame-Zuordnung prüfen')
    expect(wrapper.find('[role="status"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Erneut versuchen')
    wrapper.unmount()
  })
  it('restores filters and keyboard focus to the selected video on return', async () => {
    const originalUrl = window.location.href
    window.history.replaceState({}, '', '/hub-export?video=38&needsAction=1&kind=video')
    hoisted.get.mockResolvedValue({ data: overview('preflight') })
    const wrapper = mount(HubExportOverviewComponent, { attachTo: document.body })
    try {
      await flushPromises()
      expect(wrapper.get('#hub-export-video-38').classes()).toContain('table-active')
      const button = wrapper.get<HTMLButtonElement>('[data-test="hub-next-step-38"]')
      expect(document.activeElement).toBe(button.element)
      expect(button.element.tabIndex).toBe(0)
      expect((wrapper.get('[data-test="hub-needs-action"]').element as HTMLInputElement).checked).toBe(true)
    } finally {
      wrapper.unmount()
      window.history.replaceState({}, '', originalUrl)
    }
  })

  it('requires both administrator confirmations before a reviewed cleanup restart', async () => {
    hoisted.get.mockResolvedValue({ data: overview('inspect_recovery') })
    hoisted.post.mockResolvedValueOnce({ data: { queue: 'frame_extraction', workerAvailable: true, taskObserved: false,
      lastObservedProgress: null, inspectionAt: '2026-10-13T10:00:00Z', historyId: 7, status: 'pending', ageSeconds: 9000,
      staleCandidate: true, recoveryAllowed: true, previewToken: 'signed-preview', activeMediaOperation: false,
      retainedSourcePresent: true, detail: 'Review the broker and all consumers.' } }).mockResolvedValueOnce({ data: { status: 'queued' } })
    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    await wrapper.get('[data-test="hub-next-step-38"]').trigger('click')
    await flushPromises()
    const restart = wrapper.get<HTMLButtonElement>('[data-test="hub-recovery-restart-38"]')
    expect(restart.element.disabled).toBe(true)
    await wrapper.get('[data-test="hub-recovery-queue-38"]').setValue(true)
    expect(restart.element.disabled).toBe(true)
    await wrapper.get('[data-test="hub-recovery-rollback-38"]').setValue(true)
    await restart.trigger('click')
    await flushPromises()
    expect(hoisted.post).toHaveBeenLastCalledWith('/api/hub-export/videos/38/restart-cleanup/', {
      preview_token: 'signed-preview', queue_and_consumers_reviewed: true, confirm_frame_rollback: true
    })
    expect(wrapper.text()).toContain('Wiederanlauf für Video 38 eingeplant')
    expect(wrapper.find('[data-test="hub-recovery-restart-38"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each([
    ['repair_processing', '/anonymisierung/uebersicht', 'video'],
    ['review_anonymization', '/anonymisierung/validierung', 'fileId'],
    ['review_segments', '/video-untersuchung', 'video']
  ])('links %s to the selected video and retains originating filters', async (action, path, key) => {
    hoisted.get.mockResolvedValue({ data: overview(action) })
    const wrapper = mount(HubExportOverviewComponent)
    await flushPromises()
    await wrapper.get('[data-test="hub-needs-action"]').setValue(true)
    const link = new URL(wrapper.get<HTMLAnchorElement>('[data-test="hub-next-step-38"]').element.href)
    expect(link.pathname).toBe(path)
    expect(link.searchParams.get(key)).toBe('38')
    expect(link.searchParams.get('returnTo')).toContain('needsAction=1')
    wrapper.unmount()
  })
})
