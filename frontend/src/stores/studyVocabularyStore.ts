import { defineStore } from 'pinia'
import { computed, ref, watch, type Ref } from 'vue'
import axiosInstance, { r } from '@/api/axiosInstance'
import { endpoints } from '@/types/api/endpoints'
import { createRuntimeLogger } from '@/utils/runtimeLogger'
import { useStudySelectionStore } from './studySelectionStore'

interface Choice {
  value: string
  de: string
  en: string
  selectable: boolean
  aliases: string[]
}

interface Group {
  group: string
  options: Choice[]
}

function isChoice(value: unknown): value is Choice {
  if (!value || typeof value !== 'object') return false
  const option = value as Partial<Choice>
  return (
    typeof option.value === 'string' &&
    option.value.length > 0 &&
    [option.de, option.en].every((label) => typeof label === 'string' && !!label.trim()) &&
    typeof option.selectable === 'boolean' &&
    Array.isArray(option.aliases) &&
    option.aliases.every((alias) => typeof alias === 'string')
  )
}

function isGroup(value: unknown): value is Group {
  return (
    !!value &&
    typeof value === 'object' &&
    'group' in value &&
    typeof value.group === 'string' &&
    'options' in value &&
    Array.isArray(value.options) &&
    value.options.every(isChoice)
  )
}

const logger = createRuntimeLogger('study-vocabulary')

export const useStudyVocabularyStore = defineStore('studyVocabulary', () => {
  const selection = useStudySelectionStore()
  const vocabulary = useScopedStudyVocabulary(computed(() => selection.study?.id))
  watch(
    () => selection.study,
    (next, previous) => {
      if (next && next.id === previous?.id) vocabulary.reload()
    }
  )
  return vocabulary
})

export function useScopedStudyVocabulary(scope: Ref<number | null | undefined>) {
  const cohortId = computed(() => scope.value ?? null)
  const groups = ref<Group[]>([])
  const ready = computed(() => groups.value.length > 0)
  const error = ref('')
  let pending: Promise<void> | undefined
  let generation = 0

  function load(): Promise<void> {
    if (pending) return pending
    if (ready.value) return Promise.resolve()
    const request = ++generation
    error.value = ''
    pending = (async () => {
      try {
        const { data } = await axiosInstance.get<unknown>(r(endpoints.study.vocabulary), {
          params: cohortId.value === null ? {} : { cohort_id: cohortId.value }
        })
        if (request !== generation) return
        if (
          !Array.isArray(data) ||
          !data.length ||
          !data.every(isGroup) ||
          new Set(data.map((row) => row.group)).size !== data.length
        ) {
          throw new TypeError('Invalid study vocabulary')
        }
        groups.value = data
      } catch (reason) {
        if (request !== generation) return
        error.value = 'Studienauswahl konnte nicht geladen werden.'
        logger.error('study-vocabulary-load-failed', reason)
      } finally {
        if (request === generation) pending = undefined
      }
    })()
    return pending
  }

  function reload() {
    generation++
    pending = undefined
    groups.value = []
    void load()
  }
  watch(cohortId, reload, { flush: 'sync' })

  const byGroup = computed(() => new Map(groups.value.map((row) => [row.group, row.options])))
  function options(group: string, language = 'de') {
    return (byGroup.value.get(group) ?? [])
      .filter((option) => option.selectable)
      .map((option) => ({ value: option.value, label: language === 'en' ? option.en : option.de }))
  }
  function find(group: string, value?: string | null) {
    if (!value) return undefined
    const fold = (token: string) => {
      if (group === 'gender') return token.trim().toLowerCase().replace(/\s+/gu, ' ')
      return group === 'validation_tag' ? token.toLowerCase() : token
    }
    return byGroup.value
      .get(group)
      ?.find((row) => [row.value, ...row.aliases].some((alias) => fold(alias) === fold(value)))
  }
  function label(group: string, value?: string | null, language = 'de'): string {
    const row = find(group, value)
    return row ? (language === 'en' ? row.en : row.de) : (value ?? '')
  }
  function resolve(group: string, value?: string | null): string {
    const row = find(group, value)
    return row?.selectable ? row.value : ''
  }
  return { cohortId, groups, ready, error, load, reload, options, label, resolve }
}
