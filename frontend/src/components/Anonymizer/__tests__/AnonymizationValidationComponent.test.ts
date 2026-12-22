import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { reactive, ref } from 'vue'
import { AxiosHeaders, type AxiosResponse } from 'axios'

import { useAnonymizationValidationDraftStore } from '@/stores/anonymizationValidationDraftStore'
import { useAuthKcStore } from '@/stores/auth_kc'
import { useStudyVocabularyStore } from '@/stores/studyVocabularyStore'
import AnonymizationValidationComponent from '../AnonymizationValidationComponent.vue'

// vitest 5 types a bare vi.fn() as a void function or constructor; these fixtures return values.
type UntypedMock = Mock<(...args: never[]) => unknown>

interface AnonymizationStoreFixture {
  loading: boolean
  error: string | null
  current: Record<string, unknown>
  overview: Array<Record<string, unknown>>
  isVideoReimportQueued: (id: number) => boolean
  isAnyFileProcessing: boolean
  processingFiles: unknown[]
  fetchOverview: UntypedMock
  setCurrentForValidation: UntypedMock
  fetchNext: UntypedMock
}

interface MediaStoreFixture {
  isPdf: boolean
  isVideo: boolean
  setCurrentByKey: UntypedMock
  rememberType: UntypedMock
  detectMediaType: UntypedMock
}

interface ToastStoreFixture {
  success: UntypedMock
  error: UntypedMock
  info: UntypedMock
  warning: UntypedMock
}

interface HoistedTestState {
  anonymizationStoreRef: { current: AnonymizationStoreFixture | undefined }
  mediaStoreRef: { current: MediaStoreFixture | undefined }
  toastStoreRef: { current: ToastStoreFixture | undefined }
  axiosGet: UntypedMock
  axiosPost: UntypedMock
  axiosDelete: UntypedMock
  routeQuery: Record<string, string>
  routerPush: UntypedMock
  useAuthenticatedVideoStream: UntypedMock
}

const hoisted = vi.hoisted((): HoistedTestState => ({
  anonymizationStoreRef: {
    current: undefined
  },
  mediaStoreRef: {
    current: undefined
  },
  toastStoreRef: {
    current: undefined
  },
  axiosGet: vi.fn(),
  axiosPost: vi.fn(),
  axiosDelete: vi.fn(),
  routeQuery: {},
  routerPush: vi.fn(),
  useAuthenticatedVideoStream: vi.fn()
}))

const apiResponse = <T>(data: T): AxiosResponse<T> => ({
  data,
  status: 200,
  statusText: 'OK',
  headers: new AxiosHeaders(),
  config: {
    headers: new AxiosHeaders()
  }
})

const resolvedApiResponse = <T>(data: T): Promise<AxiosResponse<T>> =>
  Promise.resolve(apiResponse(data))

function requireAnonymizationStore(): AnonymizationStoreFixture {
  const store = hoisted.anonymizationStoreRef.current
  if (store === undefined) {
    throw new Error('Anonymization store fixture was not initialized.')
  }
  return store
}

function requireMediaStore(): MediaStoreFixture {
  const store = hoisted.mediaStoreRef.current
  if (store === undefined) {
    throw new Error('Media store fixture was not initialized.')
  }
  return store
}

function requireToastStore(): ToastStoreFixture {
  const store = hoisted.toastStoreRef.current
  if (store === undefined) {
    throw new Error('Toast store fixture was not initialized.')
  }
  return store
}

vi.mock('@/api/axiosInstance', () => ({
  default: {
    get: hoisted.axiosGet,
    post: hoisted.axiosPost,
    delete: hoisted.axiosDelete
  },
  endoregApi: (value: string) => value,
  r: (value: string) => value,
  dtypesApi: (value: string) => `dtypes-api/${value}`
}))

vi.mock('@/stores/anonymizationStore', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/stores/anonymizationStore')>(),
  useAnonymizationStore: () => requireAnonymizationStore()
}))

vi.mock('@/stores/mediaTypeStore', () => ({
  useMediaTypeStore: () => requireMediaStore()
}))

vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => requireToastStore()
}))

vi.mock('@/composables/useDebug', () => ({
  useDebug: () => ({ isDebug: false })
}))

vi.mock('@/composables/useAuthenticatedVideoStream', () => ({
  useAuthenticatedVideoStream: hoisted.useAuthenticatedVideoStream
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: hoisted.routerPush,
    replace: hoisted.routerPush
  }),
  useRoute: () => ({
    query: hoisted.routeQuery
  })
}))

vi.mock('@/types/api/endpoints', () => ({
  endpoints: {
    anonymization: {
      rejection: (id: number, kind: string) => `anonymization/rejections/${kind}/${String(id)}/`,
      validate: (fileId: number) => `anonymization/${String(fileId)}/validate/`
    },
    media: {
      pdfCaseResolution: (fileId: number) => `media/pdfs/${String(fileId)}/case-resolution/`,
      videoCaseResolution: (fileId: number) => `media/videos/${String(fileId)}/case-resolution/`,
      pdfDetail: (fileId: number) => `media/pdfs/${String(fileId)}/`,
      patientTimeline: (patientId: number) => `media/patients/${String(patientId)}/timeline/`,
      pdfStream: (fileId: number) => `media/pdfs/${String(fileId)}/stream/`,
      videoStream: (fileId: number) => `media/videos/${String(fileId)}/stream/`,
      videoHlsPlaylist: (fileId: number) => `media/videos/${String(fileId)}/hls/playlist/`,
      videoCorrectionAnonymization: (fileId: number) =>
        `media/videos/video-correction/${String(fileId)}/anonymization/`
    },
    examination: {
      patientExaminationList: 'examination/patient-examinations/'
    }
  }
}))

function buildPdfItem(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    patientFirstName: 'Max',
    patientLastName: 'Mustermann',
    patientGenderName: 'female',
    patientDob: '1994-03-21',
    casenumber: 'CASE-1',
    anonymizedText: 'Anonymized report content',
    text: 'Original report content',
    centerName: 'Test Center',
    examinationDate: '2024-02-15',
    documentType: 'report_final',
    ...overrides
  }
}

function mountComponent(props: { fileId: number; mediaType?: string } = { fileId: 5, mediaType: 'pdf' }) {
  return mount(AnonymizationValidationComponent, {
    props,
    global: {
      stubs: {
        RouterLink: {
          props: ['to'],
          template: '<a :data-to="typeof to === \'string\' ? to : JSON.stringify(to)"><slot /></a>'
        }
      }
    }
  })
}

function requireDefined<Value>(value: Value | undefined, context: string): Value {
  if (value === undefined) {
    throw new Error(`${context} was not rendered.`)
  }
  return value
}

function requireAttribute(
  attributes: Readonly<Record<string, string | undefined>>,
  name: string,
  context: string
): string {
  const value = attributes[name]
  if (value === undefined) {
    throw new Error(`${context} did not provide the ${name} attribute.`)
  }
  return value
}

describe('AnonymizationValidationComponent', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const option = (value: string, de = value, aliases: string[] = []) => ({
      value, de, en: value, aliases, selectable: true
    })
    useStudyVocabularyStore().$patch({ groups: [
      { group: 'gender', options: [option('female'), option('male'), option('other', 'Divers', ['d']), option('unknown', 'Unbekannt')] },
      { group: 'media_type', options: [option('video'), option('pdf')] },
      { group: 'name_confirmation', options: [option('unknown', 'Nicht bewertet'), option('confirmed', 'Keine weiteren Namen vorhanden'), option('not_confirmed', 'Weitere Namen nicht ausgeschlossen')] },
      { group: 'examination_link', options: [option('auto'), option('__manual__')] },
      { group: 'validation_tag', options: [option('Ausgeschlossen')] },
      { group: 'document_type', options: [option('report_final', 'Finaler Befund'), option('histology_draft', 'Histologie-Entwurf')] }
    ] })
    hoisted.useAuthenticatedVideoStream.mockImplementation(() => ({
      playbackMode: ref('idle'),
      playbackSourceUrl: ref(''),
      playbackError: ref(null),
      isHlsPlayback: ref(false)
    }))

    hoisted.routeQuery = {}
    hoisted.anonymizationStoreRef.current = reactive({
      loading: false,
      error: null,
      current: buildPdfItem(),
      overview: [buildPdfItem()],
      isVideoReimportQueued: () => false,
      isAnyFileProcessing: false,
      processingFiles: [],
      fetchOverview: vi.fn().mockResolvedValue(undefined),
      setCurrentForValidation: vi.fn().mockResolvedValue(true),
      fetchNext: vi.fn().mockResolvedValue(undefined)
    })

    hoisted.mediaStoreRef.current = reactive({
      isPdf: true,
      isVideo: false,
      setCurrentByKey: vi.fn(),
      rememberType: vi.fn(),
      detectMediaType: vi.fn().mockReturnValue('pdf')
    })

    hoisted.toastStoreRef.current = {
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warning: vi.fn()
    }

    hoisted.axiosGet.mockImplementation((url: string) => {
      if (url === 'media/pdfs/5/case-resolution/') {
        return resolvedApiResponse({})
      }
      if (url === 'media/pdfs/5/') {
        return resolvedApiResponse({})
      }
      if (url === 'examination/patient-examinations/') {
        return resolvedApiResponse([])
      }
      if (url === 'media/videos/video-correction/5/anonymization/') {
        return resolvedApiResponse({
          strategies: ['detector_assisted', 'processor_region'],
          defaultStrategy: 'detector_assisted',
          selectedStrategy: 'detector_assisted',
          model: { name: 'phi-detector', version: '1.0' },
          ocrEngines: ['RapidOCR'],
          reviewRequired: true,
          processedArtifact: {
            available: true,
            streamUrl: '/api/media/videos/5/hls/playlist/?artifact=processed'
          },
          latestRun: null
        })
      }
      return resolvedApiResponse({})
    })
  })

  function field(wrapper: ReturnType<typeof mountComponent>, label: string) {
    const group = wrapper.findAll('.mb-3').find((entry) => entry.find('label').exists() && entry.find('label').text() === label)
    return requireDefined(group, label).find('input, textarea, select')
  }

  async function open_correction(wrapper: ReturnType<typeof mountComponent>) {
    const button = wrapper.findAll('button').find((entry) => /(?:PDF|Video)-Korrektur/.test(entry.text()))
    await requireDefined(button, 'Correction button').trigger('click')
    await flushPromises()
  }

  it('opens the first managed file awaiting review on a context-free link', async () => {
    const store = requireAnonymizationStore()
    const file = { id: 5, mediaType: 'pdf', anonymizationPhase: 'awaiting_validation', anonymizationStatus: 'done_processing_anonymization' }
    store.overview = [{ ...file, id: 4, quarantined: true }, file]
    const wrapper = mountComponent({ fileId: Number.NaN })
    await flushPromises()
    expect(store.fetchOverview).toHaveBeenCalledOnce()
    expect(hoisted.routerPush).toHaveBeenCalledWith({
      name: 'AnonymisierungValidierung', query: { fileId: '5', mediaType: 'pdf' }
    })
    expect(store.setCurrentForValidation).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('rejects a malformed PDF query even when its numeric prop is valid', async () => {
    hoisted.routeQuery = { fileId: '5.0', mediaType: 'pdf' }
    const wrapper = mountComponent()
    await flushPromises()
    expect(requireAnonymizationStore().fetchOverview).not.toHaveBeenCalled()
    expect(requireAnonymizationStore().setCurrentForValidation).not.toHaveBeenCalled()
    expect(wrapper.find('.dual-pdf-container').exists()).toBe(false)
    wrapper.unmount()
  })

  it('leaves validation unavailable when the queue is empty', async () => {
    const store = requireAnonymizationStore()
    store.overview = []
    const wrapper = mountComponent({ fileId: Number.NaN })
    await flushPromises()
    expect(store.fetchOverview).toHaveBeenCalledOnce()
    expect(hoisted.routerPush).not.toHaveBeenCalled()
    expect(store.setCurrentForValidation).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it.each([
    { fileId: Number.NaN, mediaType: '' },
    { fileId: 5, mediaType: '' },
    { fileId: 5, mediaType: 'meta' },
    { fileId: 1.5, mediaType: 'video' },
    { fileId: -1, mediaType: 'pdf' }
  ])('does not open stale metadata for an invalid legacy target %j', async (props) => {
    useAnonymizationValidationDraftStore().remember('video', 12)
    const wrapper = mountComponent(props)
    await flushPromises()
    expect(requireAnonymizationStore().setCurrentForValidation).not.toHaveBeenCalled()
    expect(hoisted.axiosGet).not.toHaveBeenCalled()
    expect(wrapper.find('textarea').exists()).toBe(false)
    expect(wrapper.find('.dual-pdf-container').exists()).toBe(false)
    expect(wrapper.text()).toContain('Datei nicht eindeutig')
    await action(wrapper, 'Zur Übersicht').trigger('click')
    expect(hoisted.routerPush).toHaveBeenCalledWith({ name: 'Anonymisierung Übersicht' })
    wrapper.unmount()
  })

  it.each(['pdf', 'video'])('retries the same %s after refreshing a stale overview', async (mediaType) => {
    const store = requireAnonymizationStore()
    store.overview = [{ id: 5, mediaType: 'pdf' }, { id: 5, mediaType: 'video' }]
    store.setCurrentForValidation.mockResolvedValueOnce(null)
    const wrapper = mountComponent({ fileId: 5, mediaType })
    await flushPromises()
    expect(wrapper.text()).toContain('Importstatus')
    expect(wrapper.find('textarea').exists()).toBe(false)
    expect(hoisted.axiosGet).not.toHaveBeenCalled()
    await action(wrapper, 'Erneut laden').trigger('click')
    await flushPromises()
    expect(store.fetchOverview).toHaveBeenCalledOnce()
    expect(store.setCurrentForValidation.mock.calls).toEqual([[5, mediaType], [5, mediaType]])
    expect(requireMediaStore().rememberType).toHaveBeenCalledWith(5, mediaType, mediaType)
    expect(wrapper.text()).toContain(mediaType === 'pdf' ? 'PDF-ID: 5' : 'Video-ID: 5')
    wrapper.unmount()
  })

  it('keeps successful approval final when navigation fails', async () => {
    hoisted.axiosPost.mockResolvedValueOnce(apiResponse({}))
    hoisted.routerPush.mockRejectedValueOnce(new Error('Navigation failed'))
    const wrapper = mountComponent({ fileId: 5, mediaType: 'video' })
    await flushPromises()
    await action(wrapper, 'Bestätigen').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Freigabe gespeichert')
    expect(wrapper.find('button.btn-success').exists()).toBe(false)
    expect(requireToastStore().error).not.toHaveBeenCalled()
    await action(wrapper, 'Zur Übersicht').trigger('click')
    expect(hoisted.axiosPost).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('restores patient edits and a manual examination assignment after visiting reporting', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await field(wrapper, 'Vorname:').setValue('Edited name')
    await field(wrapper, 'Befund-Fall (PatientExamination):').setValue('__manual__')
    await wrapper.find('input[type="number"]').setValue('42')
    const link = wrapper.findAll('a').find((entry) => entry.text().includes('Fallauflösung öffnen'))
    await requireDefined(link, 'Reporting link').trigger('click')
    expect(hoisted.axiosPost).not.toHaveBeenCalled()
    wrapper.unmount()
    requireAnonymizationStore().current = buildPdfItem({ patientFirstName: 'Server value' })
    const returned = mountComponent()
    await flushPromises()
    expect((field(returned, 'Vorname:').element as HTMLInputElement).value).toBe('Edited name')
    expect((field(returned, 'Befund-Fall (PatientExamination):').element as HTMLSelectElement).value).toBe('__manual__')
    expect((returned.find('input[type="number"]').element as HTMLInputElement).value).toBe('42')
    returned.unmount()
  })

  it.each(['pdf', 'video'])('preserves all entered %s fields across correction and backend reload', async (media_type) => {
    requireMediaStore().isPdf = media_type === 'pdf'
    requireMediaStore().isVideo = media_type === 'video'
    const props = { fileId: 5, mediaType: media_type }
    const wrapper = mountComponent(props)
    await flushPromises()
    const edits = [
      ['Vorname:', 'Edited name'], ['Nachname:', ''], ['Geschlecht:', 'male'],
      ['Geburtsdatum:', '12.10.1994'], ['Fallnummer:', 'CASE-EDIT'],
      ['Untersuchungsdatum:', '01.02.2024'], ['Anonymisierter Text:', 'Edited report'],
      ['Externe ID:', 'EXT-EDIT'], ['Untersucher:', 'Examiner edit'],
      ['Quelle der Daten:', 'Source edit'], ['Zentrum:', 'Center edit'],
      ['Validierungsnotiz:', 'Review note']
    ] as const
    for (const [label, value] of edits) await field(wrapper, label).setValue(value)
    await wrapper.find('input[placeholder="Eigenen Tag eingeben"]').setValue('Unfinished tag')
    const tag = wrapper.findAll('button').find((entry) => entry.text() === 'Ausgeschlossen')
    await requireDefined(tag, 'Tag button').trigger('click')
    await wrapper.find('#noMoreNamesConfirmation').setValue('not_confirmed')
    if (media_type === 'pdf') {
      await field(wrapper, 'Dokumenttyp:').setValue('')
      await field(wrapper, 'Befund-Fall (PatientExamination):').setValue('__manual__')
      await wrapper.find('input[type="number"]').setValue('42')
    }
    await open_correction(wrapper)
    expect(hoisted.axiosPost).not.toHaveBeenCalled()
    expect(hoisted.routerPush).toHaveBeenCalledWith({
      name: 'Anonymisierung Korrektur', params: { fileId: '5' }, query: { mediaType: media_type }
    })
    wrapper.unmount()
    // Correction reloads server metadata; it must not replace the local draft.
    requireAnonymizationStore().current = buildPdfItem({ id: 99, patientFirstName: 'Server value' })
    const returned = mountComponent(props)
    await flushPromises()
    for (const [label, value] of edits) {
      expect((field(returned, label).element as HTMLInputElement).value).toBe(value)
    }
    expect((returned.find('input[placeholder="Eigenen Tag eingeben"]').element as HTMLInputElement).value).toBe('Unfinished tag')
    expect(returned.findAll('.badge').some((badge) => badge.text().includes('Ausgeschlossen'))).toBe(true)
    expect((returned.find('#noMoreNamesConfirmation').element as HTMLSelectElement).value).toBe('not_confirmed')
    if (media_type === 'pdf') {
      expect((field(returned, 'Dokumenttyp:').element as HTMLSelectElement).value).toBe('')
      expect((returned.find('input[type="number"]').element as HTMLInputElement).value).toBe('42')
    }
    returned.unmount()
  })

  it.each([{ fileId: 6, mediaType: 'pdf' }, { fileId: 5, mediaType: 'video' }])(
    'isolates correction drafts from another media identity: %j', async (props) => {
      const wrapper = mountComponent()
      await flushPromises()
      await field(wrapper, 'Vorname:').setValue('Draft name')
      await open_correction(wrapper)
      wrapper.unmount()
      requireMediaStore().isPdf = props.mediaType === 'pdf'
      requireMediaStore().isVideo = props.mediaType === 'video'
      const other = mountComponent(props)
      await flushPromises()
      expect((field(other, 'Vorname:').element as HTMLInputElement).value).toBe('Max')
      other.unmount()
    }
  )

  it.each([true, false])('clears drafts only after successful approval: %s', async (success) => {
    const wrapper = mountComponent()
    await flushPromises()
    await field(wrapper, 'Vorname:').setValue('Draft name')
    await open_correction(wrapper)
    wrapper.unmount()
    if (success) hoisted.axiosPost.mockResolvedValue(apiResponse({ case_resolution: { patient_examination_id: 42 } }))
    else hoisted.axiosPost.mockRejectedValue(new Error('Approval failed'))
    const returned = mountComponent()
    await flushPromises()
    await returned.find('button.btn.btn-success').trigger('click')
    await flushPromises()
    expect(useAnonymizationValidationDraftStore().draft === null).toBe(success)
    expect(useAnonymizationValidationDraftStore().resume_target).toEqual(
      success ? null : { file_id: 5, media_type: 'pdf' }
    )
    expect(sessionStorage.getItem('last:fileId')).toBe(success ? null : '5')
    expect(sessionStorage.getItem('last:scope')).toBe(success ? null : 'pdf')
    returned.unmount()
  })

  it('retains entries when correction navigation fails and clears the draft on account change', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await field(wrapper, 'Vorname:').setValue('Draft name')
    hoisted.routerPush.mockRejectedValueOnce(new Error('Navigation failed'))
    await open_correction(wrapper)
    expect((field(wrapper, 'Vorname:').element as HTMLInputElement).value).toBe('Draft name')
    expect(useAnonymizationValidationDraftStore().draft).not.toBeNull()
    useAuthKcStore().user = { username: 'another-user', roles: [] }
    expect(useAnonymizationValidationDraftStore().draft).toBeNull()
    wrapper.unmount()
  })

  it.each([
    [' Max ', ' Mustermann '],
    ['MAX', 'MUSTERMANN'],
    ['Max  Peter', 'Mustermann'],
    ['Max\u00a0Peter', 'Mustermann'],
    ['Mxa', 'Musterman']
  ])('submits name spelling unchanged: %s / %s', async (first_name, last_name) => {
    // Arrange
    hoisted.axiosPost.mockResolvedValue(
      apiResponse({ case_resolution: { patient_examination_id: 42 } })
    )
    const wrapper = mountComponent()
    await flushPromises()
    const name_inputs = wrapper.findAll('input[type="text"]')
    await requireDefined(name_inputs[0], 'First name input').setValue(first_name)
    await requireDefined(name_inputs[1], 'Last name input').setValue(last_name)

    // Act
    await wrapper.find('button.btn.btn-success').trigger('click')
    await flushPromises()

    // Assert
    expect(hoisted.axiosPost).toHaveBeenCalledWith(
      'anonymization/5/validate/',
      expect.objectContaining({ patient_first_name: first_name, patient_last_name: last_name })
    )
    wrapper.unmount()
  })

  it.each([
    [' 21.03.1994 ', '21.03.1994'],
    ['1994-03-21', '21.03.1994'],
    ['21.03.1994', '21.03.1994'],
    ['12.10.1994', '12.10.1994'],
    ['10.12.1994', '10.12.1994'],
    ['21.03.1995', '21.03.1995']
  ])('normalizes birth date format but preserves valid date edits: %s', async (input, expected) => {
    // Arrange
    hoisted.axiosPost.mockResolvedValue(
      apiResponse({ case_resolution: { patient_examination_id: 42 } })
    )
    const wrapper = mountComponent()
    await flushPromises()
    const dob_input = wrapper.find('input[autocomplete="bday"]')
    await dob_input.setValue(input)

    // Act
    await dob_input.trigger('blur')
    await wrapper.find('button.btn.btn-success').trigger('click')
    await flushPromises()

    // Assert
    expect(hoisted.axiosPost).toHaveBeenCalledWith(
      'anonymization/5/validate/',
      expect.objectContaining({ patient_dob: expected })
    )
    wrapper.unmount()
  })

  it.each(['31.02.1994', '29.02.1993', 'not-a-date', '   '])(
    'blocks approval for an invalid birth date: %s',
    async (input) => {
      // Arrange
      const wrapper = mountComponent()
      await flushPromises()
      const dob_input = wrapper.find('input[autocomplete="bday"]')

      // Act
      await dob_input.setValue(input)
      await dob_input.trigger('blur')
      await wrapper.find('button.btn.btn-success').trigger('click')
      await flushPromises()

      // Assert
      expect(wrapper.find('button.btn.btn-success').attributes('disabled')).toBeDefined()
      expect(hoisted.axiosPost).not.toHaveBeenCalled()
      wrapper.unmount()
    }
  )

  it('submits an invalid examination date as empty for backend rejection', async () => {
    // Arrange
    hoisted.axiosPost.mockRejectedValue({
      response: { data: { examination_date: ['Invalid date'] } }
    })
    const wrapper = mountComponent()
    await flushPromises()
    const examination_input = wrapper.find('input[autocomplete="off"]')

    // Act
    await examination_input.setValue('31.02.2024')
    await examination_input.trigger('blur')
    await wrapper.find('button.btn.btn-success').trigger('click')
    await flushPromises()

    // Assert
    expect(hoisted.axiosPost).toHaveBeenCalledWith(
      'anonymization/5/validate/',
      expect.objectContaining({ examination_date: '' })
    )
    wrapper.unmount()
  })

  it('renders German labels and submits only configured identifiers after switching PDFs', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    requireAnonymizationStore().current = buildPdfItem({ documentType: 'referral', patientGenderName: 'D' })
    await flushPromises()
    const document = field(wrapper, 'Dokumenttyp:')
    expect((document.element as HTMLSelectElement).selectedIndex).toBe(0)
    expect(document.text()).toContain('Histologie-Entwurf')
    expect(wrapper.find('button.btn.btn-success').attributes('disabled')).toBeDefined()
    await document.setValue('histology_draft')
    hoisted.axiosPost.mockResolvedValue(apiResponse({}))
    await wrapper.find('button.btn.btn-success').trigger('click')
    await flushPromises()
    expect(hoisted.axiosPost).toHaveBeenCalledWith(
      'anonymization/5/validate/',
      expect.objectContaining({ patient_gender: 'other', document_type: 'histology_draft' })
    )
    wrapper.unmount()
  })

  it('blocks pdf approval when no document type is selected', async () => {
    requireAnonymizationStore().current = buildPdfItem({ documentType: '' })

    const wrapper = mountComponent()
    await flushPromises()

    const approveButton = wrapper.find('button.btn.btn-success')
    expect(approveButton.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Bitte wählen Sie einen Dokumenttyp für die PDF-Validierung.')
  })

  it.each(['pending', 'failed', 'unavailable', 'review_not_required'])(
    'keeps video approval available when artifact lookup is %s',
    async (lookup_state) => {
      requireMediaStore().isPdf = false
      requireMediaStore().isVideo = true
      hoisted.axiosGet.mockImplementation((url: string) => {
        if (url === 'media/videos/video-correction/5/anonymization/') {
          if (lookup_state === 'pending') return new Promise<AxiosResponse<unknown>>(() => {})
          if (lookup_state === 'failed') return Promise.reject(new Error('Lookup unavailable'))
          return resolvedApiResponse({
            selectedStrategy: 'detector_assisted',
            ocrEngines: [],
            reviewRequired: lookup_state !== 'review_not_required',
            processedArtifact: { available: lookup_state !== 'unavailable' },
            latestRun: null
          })
        }
        return resolvedApiResponse({})
      })
      hoisted.axiosPost.mockResolvedValue(apiResponse({}))
      const wrapper = mountComponent({ fileId: 5, mediaType: 'video' })
      await flushPromises()

      const approve_button = wrapper.find('button.btn.btn-success')
      expect(approve_button.attributes('disabled')).toBeUndefined()
      expect(wrapper.text()).toContain('blockiert die Bestätigung nicht')
      if (lookup_state === 'pending')
        expect(wrapper.text()).toContain('Release-Artefakt wird geprüft')
      if (lookup_state === 'failed') expect(wrapper.text()).toContain('Lookup unavailable')
      await approve_button.trigger('click')
      await flushPromises()
      expect(hoisted.axiosPost).toHaveBeenCalledWith(
        'anonymization/5/validate/',
        expect.objectContaining({})
      )
      wrapper.unmount()
    }
  )

  it('renders the source file id in the validation header', async () => {
    requireAnonymizationStore().current = buildPdfItem({ id: 99 })

    const wrapper = mountComponent()
    await flushPromises()

    expect(wrapper.text()).toContain('PDF-ID: 5')
    expect(wrapper.text()).not.toContain('PDF-ID: 99')
    const urls = ['raw', 'processed'].map(type => `media/pdfs/5/stream/?type=${type}`)
    const frames = wrapper.findAll('iframe.pdf-frame')
    urls.forEach((url, index) => { expect(frames[index].attributes('src')).toContain(url) })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    try {
      for (const button of wrapper.findAll('.pdf-controls button')) await button.trigger('click')
      urls.forEach((url, index) => { expect(open.mock.calls[index][0]).toContain(url + '&download=1') })
    } finally {
      open.mockRestore()
    }
  })

  it('still requires valid patient fields while artifact lookup is pending', async () => {
    requireMediaStore().isPdf = false
    requireMediaStore().isVideo = true
    requireAnonymizationStore().current = buildPdfItem({ patientFirstName: '' })
    hoisted.axiosGet.mockImplementation((url: string) =>
      url === 'media/videos/video-correction/5/anonymization/'
        ? new Promise<AxiosResponse<unknown>>(() => {})
        : resolvedApiResponse({})
    )
    const wrapper = mountComponent({ fileId: 5, mediaType: 'video' })
    await flushPromises()

    expect(wrapper.find('button.btn.btn-success').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Bitte korrigieren Sie: Vorname')
    expect(hoisted.axiosPost).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  function action(wrapper: ReturnType<typeof mountComponent>, label: string) {
    return requireDefined(wrapper.findAll('button').find(button => button.text() === label), label)
  }

  it('returns to the overview on Skip without changing the file', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await action(wrapper, 'Überspringen').trigger('click')
    expect(hoisted.routerPush).toHaveBeenCalledWith({ name: 'Anonymisierung Übersicht' })
    expect(requireAnonymizationStore().fetchNext).not.toHaveBeenCalled()
    expect(hoisted.axiosPost).not.toHaveBeenCalled()
    expect(hoisted.axiosDelete).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('only warns about earlier rejections of the selected media type', async () => {
    const store = requireAnonymizationStore()
    store.overview = [{ id: 5, mediaType: 'video', previouslyRejected: true }, { id: 5, mediaType: 'pdf' }]
    const wrapper = mountComponent()
    await flushPromises()
    expect(wrapper.text()).not.toContain('bereits abgelehnt')
    store.overview[1].previouslyRejected = true
    await flushPromises()
    expect(wrapper.text()).toContain('bereits abgelehnt')
    wrapper.unmount()
  })

  it('keeps the review open if recording rejection fails', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await action(wrapper, 'Ablehnen').trigger('click')
    hoisted.axiosPost.mockRejectedValueOnce(new Error('failed'))
    await open_correction(wrapper)
    expect(hoisted.routerPush).not.toHaveBeenCalled()
    expect(requireToastStore().error).toHaveBeenCalled()
    expect(action(wrapper, 'Abbrechen').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('offers correction with the review draft after rejection', async () => {
    const wrapper = mountComponent()
    await flushPromises()
    await action(wrapper, 'Ablehnen').trigger('click')
    hoisted.axiosPost.mockResolvedValueOnce(apiResponse({ fileId: 5, fileType: 'pdf' }))
    await open_correction(wrapper)
    expect(hoisted.axiosPost).toHaveBeenCalledWith('anonymization/rejections/pdf/5/')
    expect(hoisted.routerPush).toHaveBeenCalledWith({
      name: 'Anonymisierung Korrektur', params: { fileId: '5' }, query: { mediaType: 'pdf' }
    })
    expect(useAnonymizationValidationDraftStore().draft?.file_id).toBe(5)
    expect(hoisted.axiosDelete).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it.each(['video', 'pdf'])('requires confirmation and deletes only the selected %s', async (mediaType) => {
    const store = requireAnonymizationStore()
    store.current = buildPdfItem({ id: 99 })
    store.overview = ['video', 'pdf'].map(kind => ({ id: 5, mediaType: kind, anonymizationPhase: 'awaiting_validation' }))
    requireMediaStore().isPdf = mediaType === 'pdf'
    requireMediaStore().isVideo = mediaType === 'video'
    const wrapper = mountComponent({ fileId: 5, mediaType })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    try {
      await flushPromises()
      await action(wrapper, 'Ablehnen').trigger('click')
      const remove = action(wrapper, 'Dauerhaft löschen')
      await remove.trigger('click')
      expect(hoisted.axiosDelete).not.toHaveBeenCalled()
      let finish!: (value: AxiosResponse<unknown>) => void
      hoisted.axiosDelete.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      await remove.trigger('click')
      expect(hoisted.axiosDelete).toHaveBeenCalledWith(`anonymization/rejections/${mediaType}/5/`)
      expect(action(wrapper, 'Überspringen').attributes('disabled')).toBeDefined()
      expect(action(wrapper, 'Abbrechen').attributes('disabled')).toBeDefined()
      expect(wrapper.find('button.btn-success').exists()).toBe(false)
      finish(apiResponse({ fileId: 5, fileType: mediaType }))
      await flushPromises()
      expect(useAnonymizationValidationDraftStore().resume_target).toBeNull()
      expect(hoisted.routerPush).toHaveBeenCalledWith({ name: 'Anonymisierung Übersicht' })
      expect(hoisted.axiosPost).not.toHaveBeenCalled()
    } finally {
      confirm.mockRestore()
      wrapper.unmount()
    }
  })

  it('blocks video deletion during queued playback preparation', async () => {
    requireMediaStore().isPdf = false
    requireMediaStore().isVideo = true
    requireAnonymizationStore().overview = [{
      id: 5, mediaType: 'video', anonymizationPhase: 'awaiting_validation',
      hlsMaterializations: [{ artifactKind: 'processed', status: 'queued' }]
    }]
    const wrapper = mountComponent({ fileId: 5, mediaType: 'video' })
    await flushPromises()
    await action(wrapper, 'Ablehnen').trigger('click')
    expect(action(wrapper, 'Dauerhaft löschen').attributes('disabled')).toBeDefined()
    expect(hoisted.axiosDelete).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it.each([{ fileId: 6, fileType: 'pdf' }, { fileId: 5, fileType: 'video' }])(
    'retains review when deletion returns a different target %o', async receipt => {
      requireAnonymizationStore().overview = [{ id: 5, mediaType: 'pdf', anonymizationPhase: 'awaiting_validation' }]
      const wrapper = mountComponent()
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
      try {
        await flushPromises()
        await action(wrapper, 'Ablehnen').trigger('click')
        hoisted.axiosDelete.mockResolvedValueOnce(apiResponse(receipt))
        await action(wrapper, 'Dauerhaft löschen').trigger('click')
        await flushPromises()
        expect(requireToastStore().error).toHaveBeenCalled()
        expect(requireToastStore().success).not.toHaveBeenCalled()
        expect(hoisted.routerPush).not.toHaveBeenCalled()
        expect(useAnonymizationValidationDraftStore().resume_target).toEqual({ file_id: 5, media_type: 'pdf' })
      } finally {
        confirm.mockRestore()
        wrapper.unmount()
      }
    }
  )

  it('blocks ambiguous or busy deletion and keeps a failed deletion in review', async () => {
    const store = requireAnonymizationStore()
    const file = { id: 5, mediaType: 'pdf', anonymizationPhase: 'awaiting_validation' }
    store.overview = [file, file]
    const wrapper = mountComponent()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    try {
      await flushPromises()
      await action(wrapper, 'Ablehnen').trigger('click')
      const remove = action(wrapper, 'Dauerhaft löschen')
      expect(remove.attributes('disabled')).toBeDefined()
      store.overview = [{ ...file, anonymizationPhase: 'in_progress' }]
      await flushPromises()
      expect(remove.attributes('disabled')).toBeDefined()
      store.overview = [file]
      await flushPromises()
      hoisted.axiosDelete.mockRejectedValueOnce(new Error('failed'))
      await remove.trigger('click')
      await flushPromises()
      expect(requireToastStore().error).toHaveBeenCalled()
      expect(hoisted.routerPush).not.toHaveBeenCalled()
      expect(remove.attributes('disabled')).toBeUndefined()
      await action(wrapper, 'Abbrechen').trigger('click')
      expect(action(wrapper, 'Bestätigen').exists()).toBe(true)
    } finally {
      confirm.mockRestore()
      wrapper.unmount()
    }
  })

  it('discards delayed case and examination lookups after replacing the review item', async () => {
    const requests: AbortSignal[] = []
    const finish: Array<() => void> = []
    hoisted.axiosGet.mockImplementation((url: string, config: { signal: AbortSignal }) => {
      const isCase = url.endsWith('/case-resolution/')
      requests.push(config.signal)
      if (requests.length <= 2) {
        return new Promise((resolve) => {
          finish.push(() => {
            resolve(apiResponse(isCase
              ? { pseudoPatient: { id: 8181 } }
              : { patientExaminationId: 9191 }))
          })
        })
      }
      return resolvedApiResponse(isCase
        ? { pseudoPatient: { id: 8282 } }
        : { patientExaminationId: 9292 })
    })
    const wrapper = mountComponent()
    await flushPromises()
    expect(requests).toHaveLength(2)
    requireAnonymizationStore().current = buildPdfItem({ id: 99 })
    await flushPromises()
    expect(requests).toHaveLength(4)
    expect(requests.slice(0, 2).every((signal) => signal.aborted)).toBe(true)
    for (const complete of finish) complete()
    await flushPromises()
    expect(wrapper.text()).toContain('8282')
    expect(wrapper.text()).not.toContain('8181')
    expect(wrapper.find('option[value="9292"]').exists()).toBe(true)
    expect(wrapper.find('option[value="9191"]').exists()).toBe(false)
    wrapper.unmount()
    expect(requests.every((signal) => signal.aborted)).toBe(true)
  })

  it('locks review inputs, Skip and Reject until the submitted approval completes', async () => {
    let complete!: (value: AxiosResponse<unknown>) => void
    hoisted.axiosPost.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    const wrapper = mountComponent()
    await flushPromises()
    await wrapper.find('button.btn.btn-success').trigger('click')
    await flushPromises()
    const skip = wrapper.findAll('button').find((button) => button.text() === 'Überspringen')
    const reject = wrapper.findAll('button').find((button) => button.text() === 'Ablehnen')
    if (!skip || !reject) {
      throw new Error('Approval navigation buttons are missing')
    }
    expect(skip.attributes('disabled')).toBeDefined()
    expect(reject.attributes('disabled')).toBeDefined()
    const inputs = [
      field(wrapper, 'Vorname:'),
      wrapper.get('textarea[rows="6"]'),
      wrapper.get('#noMoreNamesConfirmation')
    ]
    expect(inputs.every((input) => input.element.matches(':disabled'))).toBe(true)
    complete(apiResponse({ case_resolution: { patient_examination_id: 42 } }))
    await flushPromises()
    expect(hoisted.routerPush).toHaveBeenCalledWith('/reporting/42/report-editor')
    wrapper.unmount()
  })

  it.each([
    ['processed_report_artifact_unavailable', 'Die anonymisierte PDF fehlt oder ist nicht lesbar bzw. inkonsistent. Bitte in der PDF-Korrektur speichern und prüfen, danach erneut bestätigen. Es wurde kein Bericht freigegeben.'],
    ['examiner_identity_review_required', 'Die untersuchende Person konnte nicht eindeutig zugeordnet werden. Die Freigabe wurde nicht gespeichert. Bitte lassen Sie die Zuordnung durch die Administration prüfen.'],
    ['identity_review_required', 'Die Patientenidentität konnte nicht eindeutig zugeordnet werden. Die Freigabe wurde nicht gespeichert. Bitte lassen Sie die Zuordnung durch die Administration prüfen.']
  ])('keeps the report in review for %s', async (errorCode, text) => {
    hoisted.axiosPost.mockRejectedValue({ response: { data: { errorCode } } })
    const wrapper = mountComponent()
    await flushPromises()
    await wrapper.find('button.btn.btn-success').trigger('click')
    await flushPromises()
    expect(requireToastStore().error).toHaveBeenCalledWith({ text })
    expect(wrapper.get('textarea[rows="6"]').element.matches(':disabled')).toBe(false)
    expect(requireToastStore().success).not.toHaveBeenCalled()
    expect(hoisted.routerPush).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('shows backend validation errors when approval fails', async () => {
    hoisted.axiosPost.mockRejectedValue({
      response: {
        data: {
          error: 'document_type is required',
          allowed_document_types: ['report_final']
        }
      }
    })

    const wrapper = mountComponent()
    await flushPromises()
    await wrapper.find('button.btn.btn-success').trigger('click')
    await flushPromises()

    expect(requireToastStore().error).toHaveBeenCalledWith({
      text: 'Bitte den Dokumenttyp prüfen und erneut bestätigen.'
    })
  })

  it('submits the normalized pdf validation payload and shows success toasts', async () => {
    hoisted.axiosPost.mockResolvedValue(
      apiResponse({
        report_file: null,
        case_resolution: {
          patient_examination_id: 42
        }
      })
    )

    const wrapper = mountComponent()
    await flushPromises()
    await wrapper.find('button.btn.btn-success').trigger('click')
    await flushPromises()

    expect(hoisted.axiosPost).toHaveBeenCalledWith(
      'anonymization/5/validate/',
      expect.objectContaining({
        file_type: 'pdf',
        document_type: 'report_final',
        patient_dob: '21.03.1994',
        examination_date: '15.02.2024'
      })
    )
    expect(hoisted.axiosPost.mock.calls[0][1]).not.toHaveProperty('no_more_names_confirmed')
    expect(requireToastStore().success).toHaveBeenCalledWith({
      text: 'Anonymisierte PDF bestätigt und für den Hub-Transfer aufbewahrt'
    })
    expect(requireToastStore().info).toHaveBeenCalledWith({
      text: 'PDF validiert. Patientenfall 42 wurde automatisch zugeordnet und im Berichtseditor geöffnet.'
    })
    expect(hoisted.routerPush).toHaveBeenCalledWith('/reporting/42/report-editor')
  })

  it('submits no_more_names_confirmed only after an explicit selection', async () => {
    hoisted.axiosPost.mockResolvedValue(
      apiResponse({
        report_file: null,
        case_resolution: {
          patient_examination_id: 42
        }
      })
    )

    const wrapper = mountComponent()
    await flushPromises()
    await wrapper.find('#noMoreNamesConfirmation').setValue('confirmed')
    await wrapper.find('button.btn.btn-success').trigger('click')
    await flushPromises()

    expect(hoisted.axiosPost.mock.calls[0][1]).toMatchObject({
      no_more_names_confirmed: true
    })
  })

  it('links unresolved validation into case resolution with a return path to validation', async () => {
    const wrapper = mountComponent()
    await flushPromises()

    const resolutionLink = wrapper
      .findAll('a')
      .find((link) => link.text().includes('Fallauflösung öffnen'))
    expect(resolutionLink).toBeTruthy()
    const renderedResolutionLink = requireDefined(resolutionLink, 'Case-resolution link')
    const resolutionTarget = requireAttribute(
      renderedResolutionLink.attributes(),
      'data-to',
      'Case-resolution link'
    )
    expect(JSON.parse(resolutionTarget)).toEqual({
      path: '/reporting/case-resolution',
      query: {
        fileId: '5',
        mediaType: 'pdf',
        preferredExamination: 'colonoscopy',
        returnTo: '/anonymisierung/validierung?fileId=5&mediaType=pdf'
      }
    })
  })

  it('links video validation into the PHI frame-box annotation preset', async () => {
    requireMediaStore().isPdf = false
    requireMediaStore().isVideo = true

    const wrapper = mountComponent({ fileId: 5, mediaType: 'video' })
    await flushPromises()

    const phiBoxLink = wrapper.find('[data-test="phi-region-frame-annotation-link"]')
    expect(phiBoxLink.exists()).toBe(true)
    const phiBoxTarget = requireAttribute(
      phiBoxLink.attributes(),
      'data-to',
      'PHI frame-box annotation link'
    )
    expect(JSON.parse(phiBoxTarget)).toEqual({
      path: '/frame-annotation',
      query: {
        mode: 'phi_region',
        taskMode: 'random',
        targetLabel: 'sensitive_region',
        informationSource: 'lx_anonymizer_evaluation',
        fileId: '5',
        mediaType: 'video',
        returnTo: '/anonymisierung/validierung?fileId=5&mediaType=video'
      }
    })
  })

  it('renders the camel-cased video anonymization status returned by axios', async () => {
    requireMediaStore().isPdf = false
    requireMediaStore().isVideo = true

    const wrapper = mountComponent({ fileId: 5, mediaType: 'video' })
    await flushPromises()

    expect(wrapper.text()).toContain('PHI-Detektor-gestützte All-Frame-Anonymisierung')
    expect(wrapper.text()).toContain('RapidOCR')
    expect(wrapper.text()).toContain('Anonymisierte Fassung verfügbar')
    expect(wrapper.text()).toContain('Menschliche Prüfung und Freigabe erforderlich')
  })

  it('uses authenticated raw and processed HLS players without direct src bindings', async () => {
    requireMediaStore().isPdf = false
    requireMediaStore().isVideo = true

    const wrapper = mountComponent({ fileId: 5, mediaType: 'video' })
    await flushPromises()

    const videoElements = wrapper.findAll('video').map((video) => {
      const element = video.element
      if (!(element instanceof HTMLVideoElement)) {
        throw new Error('Authenticated video player did not render an HTMLVideoElement.')
      }
      return element
    })
    expect(videoElements).toHaveLength(2)
    expect(wrapper.find('.outside-timeline-container').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Segment-Annotation prüfen')
    expect(hoisted.axiosGet.mock.calls.some(([url]) => String(url).includes('/segments/'))).toBe(
      false
    )
    for (const element of videoElements) {
      expect(element.getAttribute('preload')).toBe('none')
      expect(element.getAttribute('src')).toBeNull()
    }
    expect(hoisted.useAuthenticatedVideoStream).toHaveBeenCalledTimes(2)
    expect(hoisted.useAuthenticatedVideoStream).toHaveBeenCalledWith(
      expect.objectContaining({ artifactKind: 'raw' })
    )
    expect(hoisted.useAuthenticatedVideoStream).toHaveBeenCalledWith(
      expect.objectContaining({ artifactKind: 'processed' })
    )

    wrapper.unmount()
    expect(requireAnonymizationStore().fetchNext).not.toHaveBeenCalled()
  })

  it('starts the raw stream only after the processed stream can play', async () => {
    requireMediaStore().isPdf = false
    requireMediaStore().isVideo = true
    useAuthKcStore().user = { username: 'validator', roles: [] }

    const wrapper = mountComponent({ fileId: 5, mediaType: 'video' })
    await flushPromises()

    const streamOptions = (artifactKind: 'raw' | 'processed') => {
      const call = hoisted.useAuthenticatedVideoStream.mock.calls.find(
        ([options]) => (options as { artifactKind?: unknown }).artifactKind === artifactKind
      )
      return requireDefined(call?.[0] as { enabled?: { value: boolean } } | undefined, artifactKind)
    }
    expect(streamOptions('processed').enabled?.value).toBe(true)
    expect(streamOptions('raw').enabled?.value).toBe(false)

    await wrapper.find('.anonymized-video video').trigger('canplay')
    await flushPromises()

    expect(streamOptions('raw').enabled?.value).toBe(true)
    wrapper.unmount()
  })
})
