<template>
  <fieldset class="mt-4">
    <legend class="h6">Annotationslabels</legend>
    <p class="text-sm">
      Anzeigenamen, Farben und Reihenfolge gelten bei Auswahl dieser Studie. Die gespeicherten
      Labelkennungen bleiben unverändert.
    </p>
    <button
      v-if="!model"
      type="button"
      class="btn btn-outline-secondary btn-sm"
      @click="enable"
    >
      Labels für diese Studie konfigurieren
    </button>
    <template v-else>
      <label class="d-block mb-2">
        <input
          v-model="model.locked"
          type="checkbox"
          data-testid="labels-locked"
        />
        Nur die konfigurierten Labels für diese Studie zulassen
      </label>
      <p class="text-sm">
        Diese Einschränkung gilt für neue Annotationen im Studienkontext. Vorhandene Annotationen
        bleiben sichtbar; die Einstellungen bleiben bearbeitbar.
      </p>
      <p
        v-if="model.locked && !model.labels.length"
        class="text-warning"
        role="status"
      >
        Die erlaubte Liste ist leer. Für diese Studie können keine neuen Labels annotiert werden.
      </p>
      <div class="d-flex flex-wrap gap-2 align-items-end mb-3">
        <label
          >Label hinzufügen
          <select
            v-model="selectedLabel"
            class="form-select"
            data-testid="label-to-add"
          >
            <option value="">Label auswählen</option>
            <option
              v-for="label in availableLabels"
              :key="label.name"
              :value="label.name"
            >
              {{ label.displayName || label.name }}
            </option>
          </select>
        </label>
        <button
          type="button"
          class="btn btn-outline-primary btn-sm"
          :disabled="!selectedLabel"
          @click="addLabel"
        >
          Hinzufügen
        </button>
        <button
          type="button"
          class="btn btn-outline-secondary btn-sm"
          :disabled="loading"
          @click="reload"
        >
          Labelkatalog neu laden
        </button>
      </div>
      <p
        v-if="error"
        class="text-danger"
        role="alert"
      >
        {{ error }}
      </p>
      <div
        v-for="(label, index) in model.labels"
        :key="label.name"
        class="border rounded p-2 mb-2"
        :data-label="label.name"
      >
        <code>{{ label.name }}</code>
        <div class="d-flex flex-wrap gap-2 align-items-end">
          <label
            >Anzeigename
            <input
              :value="label.displayName ?? ''"
              class="form-control"
              @input="setAppearance(label, 'displayName', $event)"
            />
          </label>
          <label
            >Farbe (optional)
            <input
              :value="label.color ?? ''"
              class="form-control"
              pattern="#[0-9a-fA-F]{6}"
              placeholder="#RRGGBB"
              @input="setAppearance(label, 'color', $event)"
            />
          </label>
          <button
            type="button"
            class="btn btn-link btn-sm"
            :disabled="index === 0"
            :aria-label="`${label.name} nach oben`"
            @click="move(model.labels, index, -1)"
          >
            ↑
          </button>
          <button
            type="button"
            class="btn btn-link btn-sm"
            :disabled="index === model.labels.length - 1"
            :aria-label="`${label.name} nach unten`"
            @click="move(model.labels, index, 1)"
          >
            ↓
          </button>
          <button
            type="button"
            class="btn btn-link btn-sm"
            @click="removeLabel(label.name)"
          >
            Label entfernen
          </button>
        </div>
      </div>
      <h6 class="mt-3">Expertisegruppen</h6>
      <p class="text-sm">
        Gruppen bündeln Labels zur Auswahl. Sie vergeben keine zusätzlichen Benutzerrechte.
      </p>
      <div
        v-for="(scope, index) in model.scopes"
        :key="index"
        class="border rounded p-2 mb-2"
        data-testid="label-scope"
      >
        <div class="d-flex flex-wrap gap-2 align-items-end">
          <label
            >Gruppenkennung<input
              v-model="scope.name"
              class="form-control"
              required
          /></label>
          <label
            >Gruppenname<input
              v-model="scope.displayName"
              class="form-control"
              required
          /></label>
          <button
            type="button"
            class="btn btn-link btn-sm"
            :disabled="index === 0"
            aria-label="Gruppe nach oben"
            @click="move(model.scopes, index, -1)"
          >
            ↑
          </button>
          <button
            type="button"
            class="btn btn-link btn-sm"
            :disabled="index === model.scopes.length - 1"
            aria-label="Gruppe nach unten"
            @click="move(model.scopes, index, 1)"
          >
            ↓
          </button>
          <button
            type="button"
            class="btn btn-link btn-sm"
            @click="model.scopes.splice(index, 1)"
          >
            Gruppe entfernen
          </button>
        </div>
        <label
          v-for="label in model.labels"
          :key="label.name"
          class="d-inline-block me-3 mt-2"
        >
          <input
            v-model="scope.labels"
            type="checkbox"
            :value="label.name"
          />
          {{ label.displayName || label.name }}
        </label>
      </div>
      <button
        type="button"
        class="btn btn-outline-secondary btn-sm"
        @click="model.scopes.push({ name: '', displayName: '', labels: [] })"
      >
        Expertisegruppe hinzufügen
      </button>
      <button
        type="button"
        class="btn btn-link btn-sm"
        @click="model = null"
      >
        Studien-Labelkonfiguration entfernen
      </button>
    </template>
  </fieldset>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { fetchAnnotationLabelCatalog } from '@/api/annotationLabelsApi'
import type { StudyLabelAppearance, StudyLabelPresentation } from '@/api/studyCohortApi'

const model = defineModel<StudyLabelPresentation | null>()
const catalog = ref<StudyLabelAppearance[]>([])
const selectedLabel = ref('')
const loading = ref(false)
const error = ref('')
const availableLabels = computed(() =>
  catalog.value.filter(
    (label) => !model.value?.labels.some((configured) => configured.name === label.name)
  )
)

function enable(): void {
  model.value = { locked: false, labels: [], scopes: [] }
}

async function reload(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    catalog.value = (await fetchAnnotationLabelCatalog()).labels.map((label) => ({
      name: label.name,
      displayName: label.displayName ?? null,
      color: label.color ?? null
    }))
  } catch {
    error.value =
      'Der Labelkatalog konnte nicht geladen werden. Die vorhandene Konfiguration bleibt erhalten.'
  } finally {
    loading.value = false
  }
}

watch(
  () => Boolean(model.value),
  async (enabled) => {
    if (enabled) await reload()
  },
  { immediate: true }
)

function addLabel(): void {
  const label = availableLabels.value.find((candidate) => candidate.name === selectedLabel.value)
  if (!model.value || !label) return
  model.value.labels.push({ name: label.name, displayName: label.displayName, color: label.color })
  selectedLabel.value = ''
}

function removeLabel(name: string): void {
  if (!model.value) return
  model.value.labels = model.value.labels.filter((label) => label.name !== name)
  for (const scope of model.value.scopes)
    scope.labels = scope.labels.filter((label) => label !== name)
}

function setAppearance(
  label: StudyLabelAppearance,
  field: 'displayName' | 'color',
  event: Event
): void {
  if (event.target instanceof HTMLInputElement) label[field] = event.target.value.trim() || null
}

function move(items: unknown[], index: number, offset: number): void {
  const target = index + offset
  if (target < 0 || target >= items.length) return
  const [item] = items.splice(index, 1)
  items.splice(target, 0, item)
}
</script>
