<template>
  <div class="row g-3">
    <div
      class="col-md-4 concept-panel"
      data-concept-kind="finding"
    >
      <label class="form-label form-label-sm">Befund</label>
      <select
        :value="finding.finding"
        class="form-select form-select-sm"
        @change="updateFinding({ finding: ($event.target as HTMLInputElement).value })"
      >
        <option
          value=""
          disabled
        >
          Befund wählen
        </option>
        <option
          v-for="item in findingOptions"
          :key="item.name"
          :value="item.name"
        >
          {{ item.label }}
        </option>
      </select>
    </div>
    <div class="col-md-3">
      <label class="form-label form-label-sm">Erforderlich</label>
      <select
        :value="finding.required"
        class="form-select form-select-sm"
        @change="updateFinding({ required: ($event.target as HTMLInputElement).value === 'true' })"
      >
        <option :value="true">ja</option>
        <option :value="false">nein</option>
      </select>
    </div>
    <div class="col-md-3">
      <label class="form-label form-label-sm">Mehrfach erlaubt</label>
      <select
        :value="finding.multipleAllowed"
        class="form-select form-select-sm"
        @change="
          updateFinding({ multipleAllowed: ($event.target as HTMLInputElement).value === 'true' })
        "
      >
        <option :value="false">nein</option>
        <option :value="true">ja</option>
      </select>
    </div>
    <div class="col-md-2 d-flex align-items-end">
      <button
        class="btn btn-outline-danger btn-sm w-100"
        @click="$emit('remove')"
      >
        Entfernen
      </button>
    </div>
  </div>

  <div class="mt-3">
    <div class="d-flex justify-content-between align-items-center mb-2">
      <h6 class="mb-0 small text-uppercase text-muted">Klassifikationen</h6>
      <button
        class="btn btn-outline-secondary btn-sm"
        @click="addClassification"
      >
        Klassifikation hinzufügen
      </button>
    </div>

    <div
      v-for="(classification, classificationIndex) in finding.classifications"
      :key="classificationIndex"
      class="row g-2 align-items-end mb-2 concept-panel"
      data-concept-kind="classification"
    >
      <div class="col-md-8">
        <label class="form-label form-label-sm">Klassifikation</label>
        <select
          :value="classification.classification"
          class="form-select form-select-sm"
          @change="
            updateClassification(classificationIndex, {
              classification: ($event.target as HTMLSelectElement).value
            })
          "
        >
          <option
            value=""
            disabled
          >
            Klassifikation waehlen
          </option>
          <option
            v-for="item in classificationOptions"
            :key="item.name"
            :value="item.name"
          >
            {{ item.label }}
          </option>
        </select>
      </div>
      <div class="col-md-3">
        <label class="form-label form-label-sm">Pflicht</label>
        <select
          :value="classification.required"
          class="form-select form-select-sm"
          @change="
            updateClassification(classificationIndex, {
              required: ($event.target as HTMLSelectElement).value === 'true'
            })
          "
        >
          <option :value="true">ja</option>
          <option :value="false">nein</option>
        </select>
      </div>
      <div class="col-md-1 d-flex align-items-end">
        <button
          class="btn btn-outline-danger btn-sm w-100"
          @click="removeClassification(classificationIndex)"
        >
          ×
        </button>
      </div>
    </div>
  </div>

  <div class="mt-3">
    <div class="form-check mb-2">
      <input
        :checked="finding.validator.enabled"
        class="form-check-input"
        type="checkbox"
        @change="updateValidator({ enabled: ($event.target as HTMLInputElement).checked })"
      />
      <label class="form-check-label">Regel für diesen Befund aktivieren</label>
    </div>

    <div
      v-if="finding.validator.enabled"
      class="row g-3"
    >
      <div class="col-md-4">
        <label class="form-label form-label-sm">Regelname</label>
        <input
          :value="finding.validator.name"
          class="form-control form-control-sm"
          @input="
            updateValidator({
              name: ($event.target as HTMLInputElement).value
            })
          "
        />
      </div>
      <div class="col-md-4">
        <label class="form-label form-label-sm">Bedingung</label>
        <select
          :value="finding.validator.operator"
          class="form-select form-select-sm"
          @change="
            updateValidator({
              operator: ($event.target as HTMLInputElement)
                .value as ReportTemplateBuilderFindingValidator['operator']
            })
          "
        >
          <option value="exists">muss vorhanden sein</option>
          <option value="missing">darf nicht vorhanden sein</option>
          <option value="condition">abhängig von Bedingung</option>
        </select>
      </div>
      <template v-if="finding.validator.operator === 'condition'">
        <div class="col-12">
          <label class="form-label"
            >Regelsprache
            <select
              v-model="language"
              class="form-select form-select-sm"
              :disabled="draft !== null"
            >
              <option value="de">Deutsch</option>
              <option value="en">English</option>
            </select>
          </label>
          <label class="d-block"
            >Regel als Text
            <textarea
              class="form-control"
              :lang="language"
              :value="draft ?? sentence"
              :aria-invalid="invalid"
              @input="draft = ($event.target as HTMLTextAreaElement).value"
            />
          </label>
          <small class="form-text d-block"
            >Namen und Textwerte in doppelte Anführungszeichen setzen. Zahlen ohne Anführungszeichen
            eingeben.</small
          >
          <div
            v-if="draft !== null"
            class="mt-2"
          >
            <button
              type="button"
              class="btn btn-primary btn-sm"
              @click="applyText"
            >
              Text übernehmen
            </button>
            <button
              type="button"
              class="btn btn-link btn-sm"
              @click="resetText"
            >
              Verwerfen
            </button>
            <p
              v-if="invalid"
              role="alert"
              class="text-danger"
            >
              Sprache, Reihenfolge, Werte und Klassifikationen prüfen. Aktuelle Regel:
              {{ sentence }}
            </p>
          </div>
        </div>
        <div class="col-md-4">
          <label class="form-label form-label-sm">Bedingungs-Klassifikation</label>
          <select
            :value="finding.validator.condition.classification"
            class="form-select form-select-sm"
            @change="updateCondition({ classification: ($event.target as HTMLInputElement).value })"
          >
            <option
              value=""
              disabled
            >
              Klassifikation wählen
            </option>
            <option
              v-for="item in classificationOptions"
              :key="item.name"
              :value="item.name"
            >
              {{ item.label }}
            </option>
          </select>
        </div>
        <div class="col-md-3">
          <label class="form-label form-label-sm">Vergleich</label>
          <select
            :value="finding.validator.condition.comparator"
            class="form-select form-select-sm"
            @change="
              updateCondition({
                comparator: ($event.target as HTMLInputElement)
                  .value as ReportTemplateBuilderFindingValidator['condition']['comparator']
              })
            "
          >
            <option
              v-for="item in comparatorOptions"
              :key="item"
              :value="item"
            >
              {{ text.comparisons[item] }}
            </option>
          </select>
        </div>
        <div class="col-md-3">
          <label class="form-label form-label-sm">{{
            isMembershipCondition ? 'Werte (einer pro Zeile)' : 'Wert'
          }}</label>
          <textarea
            v-if="isMembershipCondition"
            :value="finding.validator.condition.values?.join('\n') || ''"
            class="form-control form-control-sm"
            data-testid="validator-values"
            @change="
              updateCondition({
                values: ($event.target as HTMLTextAreaElement).value
                  .split('\n')
                  .map((value) => value.trim())
                  .filter(Boolean)
              })
            "
          />
          <input
            v-else
            :value="finding.validator.condition.value"
            :type="isNumericCondition ? 'number' : 'text'"
            class="form-control form-control-sm"
            @input="updateConditionValue(($event.target as HTMLInputElement).value)"
          />
        </div>
        <div class="col-md-6">
          <label class="form-label form-label-sm">Dann erforderlich</label>
          <select
            class="form-select form-select-sm"
            @change="appendThenRequire(($event.target as HTMLSelectElement).value)"
          >
            <option value="">Klassifikation anhängen</option>
            <option
              v-for="item in classificationOptions"
              :key="item.name"
              :value="item.name"
            >
              {{ item.label }}
            </option>
          </select>
          <div class="d-flex flex-wrap gap-2 mt-2">
            <button
              v-for="item in finding.validator.condition.thenRequires"
              :key="item"
              class="badge bg-secondary"
              type="button"
              :aria-label="`${classificationLabel(item)} aus Anforderungen entfernen`"
              @click="
                updateCondition({
                  thenRequires: finding.validator.condition.thenRequires.filter(
                    (name) => name !== item
                  )
                })
              "
            >
              {{ classificationLabel(item) }} ×
            </button>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ReportLanguageCode } from '@/api/reportingLanguagesApi'
import {
  conditionLanguage,
  comparatorOptions,
  isMembership,
  isNumeric,
  type ClassificationOption
} from './reportConditionText'
import type {
  ReportTemplateBuilderFinding,
  ReportTemplateBuilderFindingValidator,
  ReportTemplateBuilderClassification
} from '@/api/reportTemplateBuilderApi'
const finding = defineModel<ReportTemplateBuilderFinding>({ required: true })
const isMembershipCondition = computed(() =>
  isMembership(finding.value.validator.condition.comparator)
)
const isNumericCondition = computed(() => isNumeric(finding.value.validator.condition.comparator))
function updateConditionValue(value: string): void {
  updateCondition({ value: isNumericCondition.value && value !== '' ? Number(value) : value })
}
const props = defineProps<{
  findingOptions: { name: string; label: string }[]
  classificationOptions: ClassificationOption[]
}>()
function classificationLabel(name: string): string {
  return props.classificationOptions.find((item) => item.name === name)?.label || name
}
defineEmits<{ remove: [] }>()
const language = ref<ReportLanguageCode>('de')
const text = computed(() => conditionLanguage(language.value, props.classificationOptions))
const sentence = computed(() => text.value.format(finding.value.validator.condition))
const draft = ref<string | null>(null)
const invalid = ref(false)
function resetText() {
  draft.value = null
  invalid.value = false
}
watch(draft, () => {
  invalid.value = false
})
watch(finding, resetText)
function applyText() {
  const condition = text.value.parse(draft.value ?? '')
  if (!condition) {
    invalid.value = true
    return
  }
  updateValidator({ condition })
  resetText()
}
function updateFinding(patch: Partial<ReportTemplateBuilderFinding>) {
  finding.value = { ...finding.value, ...patch }
}
function updateValidator(patch: Partial<ReportTemplateBuilderFindingValidator>) {
  updateFinding({ validator: { ...finding.value.validator, ...patch } })
}
function updateCondition(patch: Partial<ReportTemplateBuilderFindingValidator['condition']>) {
  const current = finding.value.validator.condition
  if (
    patch.comparator &&
    (isMembership(patch.comparator) !== isMembership(current.comparator) ||
      isNumeric(patch.comparator) !== isNumeric(current.comparator))
  ) {
    updateValidator({
      condition: {
        classification: current.classification,
        thenRequires: current.thenRequires,
        comparator: patch.comparator,
        value: ''
      }
    })
    return
  }
  updateValidator({ condition: { ...current, ...patch } })
}
function addClassification() {
  updateFinding({
    classifications: [...finding.value.classifications, { classification: '', required: false }]
  })
}
function removeClassification(index: number) {
  updateFinding({
    classifications: finding.value.classifications.filter((_, position) => position !== index)
  })
}
function updateClassification(index: number, patch: Partial<ReportTemplateBuilderClassification>) {
  updateFinding({
    classifications: finding.value.classifications.map((entry, position) =>
      position === index ? { ...entry, ...patch } : entry
    )
  })
}
function appendThenRequire(nextValue: string) {
  const items = finding.value.validator.condition.thenRequires
  if (nextValue && !items.includes(nextValue)) {
    updateCondition({ thenRequires: [...items, nextValue] })
  }
}
</script>
