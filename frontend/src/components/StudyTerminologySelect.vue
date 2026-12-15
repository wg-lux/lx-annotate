<template>
  <div>
    <label
      class="d-block concept-label"
      data-concept-kind="terminology"
    >
      {{ label ?? 'Terminologiepaket' }}
      <select
        class="form-select concept-input"
        :value="selectedKey"
        :required="!optional"
        :disabled="terminology.loading"
        @change="selectBundle"
      >
        <option
          value=""
          disabled
        >
          {{
            optional ? 'Paket auswählen' : 'In den Einstellungen ein Terminologiepaket aktivieren'
          }}
        </option>
        <option
          v-if="selectedKey && !registered"
          :value="selectedKey"
          disabled
        >
          {{ model.module }} · {{ model.version }} (nicht registriert)
        </option>
        <option
          v-for="bundle in terminology.bundles"
          :key="terminology.bundleKey(bundle)"
          :value="terminology.bundleKey(bundle)"
        >
          {{ bundle.moduleName }} · {{ bundle.version }}
        </option>
      </select>
    </label>
    <slot>
      <small>
        Pakete aus lx-terminology-editor unter
        <a href="/einstellungen">Einstellungen → Terminologie</a> importieren und aktivieren.
        Gespeicherte Referenzen behalten ihre Version.
      </small>
    </slot>
    <p
      v-if="terminology.error"
      role="alert"
    >
      {{ terminology.error }}
    </p>
    <button
      v-if="terminology.error"
      type="button"
      class="btn btn-link"
      @click="loadBundles"
    >
      Erneut laden
    </button>
  </div>
</template>

<script setup lang="ts" generic="T extends { module: string; version: string }">
import { computed, onMounted, watch } from 'vue'
import { useTerminologyStore } from '@/stores/terminologyStore'

const props = defineProps<{
  studyTerminology?: { module: string; version: string }
  label?: string
  optional?: boolean
}>()
const model = defineModel<T>({ required: true })
const terminology = useTerminologyStore()
const selectedKey = computed(() =>
  model.value.module || model.value.version
    ? terminology.bundleKey({ moduleName: model.value.module, version: model.value.version })
    : ''
)
const registered = computed(() => terminology.findBundleByKey(selectedKey.value))
const defaultBundle = computed(() => {
  const study = props.studyTerminology
  return study
    ? { moduleName: study.module, version: study.version }
    : terminology.registryActiveBundle
})

watch(
  [defaultBundle, selectedKey],
  ([bundle, key]) => {
    if (bundle && !key) {
      model.value = { ...model.value, module: bundle.moduleName, version: bundle.version }
    }
  },
  { immediate: true }
)

async function loadBundles() {
  try {
    await terminology.loadBundles()
  } catch {
    // The store exposes the request failure above; keep existing study pins intact.
  }
}
onMounted(() => {
  if (!terminology.registryRevision && !terminology.loading) void loadBundles()
})

function selectBundle(event: Event) {
  if (!(event.target instanceof HTMLSelectElement)) return
  const bundle = terminology.findBundleByKey(event.target.value)
  if (bundle) model.value = { ...model.value, module: bundle.moduleName, version: bundle.version }
}
</script>
