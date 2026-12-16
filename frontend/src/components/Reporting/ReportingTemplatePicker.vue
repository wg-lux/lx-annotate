<template>
  <div
    class="reporting-template-picker"
    data-testid="new-examination-template-picker"
  >
    <label
      class="form-label concept-label"
      data-concept-kind="report_template"
      for="new-examination-template"
      >Berichtsvorlage</label
    >
    <select
      id="new-examination-template"
      v-model="templateName"
      class="form-select concept-input"
      data-concept-kind="report_template"
      required
      :disabled="loading || !templates.length || disabled"
      @change="manualBundleKey = null"
    >
      <option value="">{{ templatePrompt }}</option>
      <option
        v-for="template in templates"
        :key="template.name"
        :value="template.name"
      >
        {{
          language === 'en' ? template.nameEn || template.name : template.nameDe || template.name
        }}
      </option>
    </select>
    <label
      class="form-label concept-label mt-2"
      data-concept-kind="terminology"
      for="new-examination-terminology"
      >Terminologiepaket und Version</label
    >
    <select
      id="new-examination-terminology"
      v-model="bundleKey"
      class="form-select concept-input"
      data-concept-kind="terminology"
      required
      :disabled="!providers.length || disabled"
      aria-describedby="reporting-package-hint"
    >
      <option value="">
        {{ templateName ? 'Bitte Paket und Version wählen' : 'Zuerst Vorlage wählen' }}
      </option>
      <option
        v-for="bundle in providers"
        :key="key(bundle)"
        :value="key(bundle)"
      >
        {{ bundle.moduleName }} · {{ bundle.version }} · Vorlage
        {{
          bundle.templates.find((entry) => entry.name === templateName)?.version || 'ohne Version'
        }}
      </option>
    </select>
    <small
      id="reporting-package-hint"
      class="form-text"
      role="status"
    >
      <template v-if="templateName && !bundleKey">
        Wählen Sie jetzt die Paketversion für diese Vorlage aus.
      </template>
      <template v-else-if="bundleKey"
        >Die gewählte Version bestimmt die verfügbaren Befunde und Regeln.</template
      >
      <template v-else-if="templates.length"
        >Nur veröffentlichte Vorlagen für diese Untersuchung werden angezeigt.</template
      >
    </small>
    <p
      v-if="error"
      class="text-danger mt-2"
      role="alert"
    >
      {{ error }}
    </p>
    <p
      v-else-if="examination && !loading && !templates.length"
      class="text-muted mt-2"
    >
      Für diese Untersuchung ist keine veröffentlichte Berichtsvorlage verfügbar.
    </p>
    <details
      v-if="bundles.length"
      class="mt-2"
    >
      <summary>Vorlagen nach Terminologiepaket für diese Untersuchung</summary>
      <ul>
        <li
          v-for="bundle in bundles"
          :key="key(bundle)"
        >
          {{ bundle.moduleName }} · {{ bundle.version }}:
          <span
            v-if="bundle.error"
            class="text-danger"
            role="alert"
            >{{ bundle.error }}</span
          >
          <span v-else>{{
            bundle.templates.length
              ? `${bundle.templates.length} veröffentlichte Vorlage(n)`
              : 'Keine veröffentlichte Vorlage'
          }}</span>
        </li>
      </ul>
    </details>
    <button
      v-if="error || failedBundles.length"
      type="button"
      class="btn btn-outline-secondary btn-sm"
      :disabled="loading || disabled"
      @click="load"
    >
      Vorlagen erneut laden
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  fetchTerminologyReportTemplates,
  type TerminologyReportTemplateBundle,
  type TerminologyReportTemplateChoice
} from '@/api/terminologyApi'
import { reportingApiErrorMessage } from '@/views/reporting/reportingError'

const props = defineProps<{
  examination: string
  language: 'de' | 'en'
  disabled: boolean
  preferredBundleKey?: string
}>()
const emit = defineEmits<{
  select: [choice: TerminologyReportTemplateChoice | null]
  'choose-package': [bundleKey: string]
}>()
const bundles = ref<TerminologyReportTemplateBundle[]>([])
const templateName = ref('')
const manualBundleKey = ref<string | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
let generation = 0
const key = (bundle: TerminologyReportTemplateBundle) => `${bundle.moduleName}@@${bundle.version}`
const templates = computed(() => [
  ...new Map(
    bundles.value.flatMap((bundle) => bundle.templates).map((template) => [template.name, template])
  ).values()
])
const providers = computed(() =>
  bundles.value.filter((bundle) =>
    bundle.templates.some((template) => template.name === templateName.value)
  )
)
const bundleKey = computed({
  get: () => {
    if (manualBundleKey.value !== null) return manualBundleKey.value
    const preferred = props.preferredBundleKey
    return preferred && providers.value.some((bundle) => key(bundle) === preferred) ? preferred : ''
  },
  set: (value: string) => {
    manualBundleKey.value = value
    if (providers.value.some((bundle) => key(bundle) === value)) emit('choose-package', value)
  }
})
const failedBundles = computed(() => bundles.value.filter((bundle) => bundle.error))
const templatePrompt = computed(() => {
  if (!props.examination) return 'Zuerst Untersuchung wählen'
  if (loading.value) return 'Vorlagen werden geladen…'
  if (error.value) return 'Vorlagen konnten nicht geladen werden'
  return templates.value.length ? 'Bitte Vorlage wählen' : 'Keine Vorlage verfügbar'
})

watch([templateName, bundleKey], () => {
  const bundle = providers.value.find((entry) => key(entry) === bundleKey.value)
  const template = bundle?.templates.find((entry) => entry.name === templateName.value)
  emit(
    'select',
    bundle && template ? { moduleName: bundle.moduleName, version: bundle.version, template } : null
  )
})

async function load() {
  const request = ++generation
  templateName.value = ''
  manualBundleKey.value = null
  bundles.value = []
  error.value = null
  emit('select', null)
  loading.value = Boolean(props.examination)
  if (!props.examination) return
  try {
    const response = await fetchTerminologyReportTemplates(props.examination)
    if (request === generation) bundles.value = response.bundles
  } catch (caught: unknown) {
    if (request === generation)
      error.value = reportingApiErrorMessage(
        caught,
        'Berichtsvorlagen konnten nicht geladen werden.'
      )
  } finally {
    if (request === generation) loading.value = false
  }
}
watch(() => props.examination, load, { immediate: true })
</script>

<style scoped>
.reporting-template-picker {
  min-width: 0;
  width: 100%;
  overflow-wrap: anywhere;
}
</style>
