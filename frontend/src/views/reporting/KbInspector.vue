<template>
  <aside
    id="reporting-clinical-inspector"
    class="reporting-right-rail"
    aria-label="Befunddetails"
  >
    <div class="card shadow-sm kb-reference-panel">
      <div class="card-header"><h6 class="mb-0">Befunddetails</h6></div>
      <div class="card-body">
        <section
          v-if="evidence"
          class="mb-3 text-break"
          aria-live="polite"
        >
          <h6>Textstelle</h6>
          <mark>{{ evidence.evidence }}</mark>
          <div>
            {{
              evidence.source === 'imported_report'
                ? 'Importierter Bericht'
                : evidence.source === 'llm'
                  ? 'KI-Entwurf'
                  : 'Abschnittsnotiz'
            }}
            · Zeichen {{ evidence.start + 1 }}–{{ evidence.end }}
          </div>
          <small
            >{{ evidence.modelId }} · {{ evidence.modelVersion }} ·
            {{
              evidence.confidence === null
                ? 'Keine Konfidenz verfügbar'
                : 'Konfidenz ' +
                  (evidence.confidence * 100).toLocaleString('de-DE', {
                    maximumFractionDigits: 1
                  }) +
                  ' %'
            }}</small
          >
        </section>
        <template v-if="activeReferenceFinding">
          <div
            class="kb-focus-block concept-panel mb-3"
            data-concept-kind="finding"
          >
            <span class="kb-focus-label">Aktiver Befund</span>
            <strong class="kb-focus-value">{{ activeReferenceFinding }}</strong>
            <small class="kb-focus-description">{{ activeFindingDescription }}</small>
            <template v-if="tags">
              <ul
                v-if="tags.length"
                aria-label="Befund-Tags"
              >
                <li
                  v-for="tag in tags"
                  :key="tag.source + ':' + tag.name"
                >
                  {{ tag.name }} ({{ tag.source === 'human' ? 'manuell' : 'System' }})
                </li>
              </ul>
            </template>
          </div>

          <div class="kb-reference-group">
            <h6 class="kb-reference-heading">Klassifikationen</h6>
            <div
              v-if="activeReferenceClassifications.length"
              class="kb-classification-list"
            >
              <div
                v-for="classification in activeReferenceClassifications"
                :key="classification.key"
                class="kb-classification-row concept-panel"
                data-concept-kind="classification"
              >
                <div class="d-flex justify-content-between gap-2">
                  <strong>{{ classification.label }}</strong>
                  <span
                    class="kb-classification-precedence"
                    :class="{ 'is-required': classification.required }"
                  >
                    {{ classification.required ? 'erforderlich' : 'optional' }}
                  </span>
                </div>
                <small
                  v-if="classification.choicesLabel"
                  class="kb-classification-description concept-label"
                  data-concept-kind="classification_choice"
                >
                  {{ classification.choicesLabel }}
                </small>
                <small
                  v-if="classification.inputLabel"
                  class="kb-classification-description"
                >
                  {{ classification.inputLabel }}
                </small>
                <small
                  v-if="classification.description"
                  class="kb-classification-description"
                >
                  {{ classification.description }}
                </small>
              </div>
            </div>
            <div
              v-else
              class="small text-muted"
            >
              Keine Klassifikationen in der aktuellen Vorlage hinterlegt.
            </div>
          </div>

          <div class="kb-reference-group">
            <h6 class="kb-reference-heading">Dokumentierte Befunde</h6>
            <div
              v-if="activeFindingInstances.length"
              class="runtime-instance-list"
            >
              <div
                v-for="instance in activeFindingInstances"
                :key="instance.key"
                class="runtime-instance-row"
              >
                {{ instance.text }}
              </div>
            </div>
            <div
              v-else
              class="small text-muted"
            >
              Noch nicht dokumentiert.
            </div>
          </div>

          <div class="kb-reference-group">
            <h6 class="kb-reference-heading">Prüfregeln</h6>
            <div
              v-if="activeAdviceRows.length"
              class="kb-advice-list"
            >
              <div
                v-for="row in activeAdviceRows"
                :key="row.key"
                class="kb-advice-row"
                :class="{ 'is-ok': row.ok, 'is-warning': !row.ok }"
              >
                <div class="d-flex justify-content-between gap-2">
                  <strong>{{ row.title }}</strong>
                  <span class="kb-advice-kind">{{ row.kind }}</span>
                </div>
                <small class="kb-advice-description">{{ row.detail }}</small>
                <small
                  v-for="message in row.messages"
                  :key="message"
                  class="kb-advice-description"
                >
                  {{ message }}
                </small>
              </div>
            </div>
            <div
              v-else
              class="small text-muted"
            >
              Keine kontextbezogenen Regeln für diesen Befund.
            </div>
          </div>

          <div
            v-if="activeSuggestedActions.length"
            class="kb-reference-group"
          >
            <h6 class="kb-reference-heading">Regelhinweise</h6>
            <div class="kb-suggestion-list">
              <div
                v-for="suggestion in activeSuggestedActions"
                :key="suggestion"
                class="kb-suggestion-row"
              >
                {{ suggestion }}
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>
  </aside>
</template>
<script setup lang="ts">
import type { KbClassificationReference, KbAdviceRow } from './reportingFindingReference'
import type { FindingRecommendation } from '@/api/findingRecommendations'

defineProps<{
  evidence: FindingRecommendation | null
  activeReferenceFinding?: string
  activeFindingDescription: string
  tags?: { name: string; source: string }[]
  activeReferenceClassifications: KbClassificationReference[]
  activeFindingInstances: { key: string; text: string }[]
  activeAdviceRows: KbAdviceRow[]
  activeSuggestedActions: string[]
}>()
</script>
<style scoped>
.kb-reference-panel {
  max-height: calc(100vh - 2rem);
}

.kb-reference-panel .card-body {
  overflow: auto;
  max-height: calc(100vh - 6rem);
}

.kb-focus-block,
.kb-classification-row,
.runtime-instance-row,
.kb-advice-row,
.kb-suggestion-row {
  min-width: 0;
  padding: 0.7rem;
  border: 1px solid #d9e0ea;
  border-radius: 8px;
  background: #f8fafc;
}

.kb-focus-block .kb-focus-label {
  display: block;
  color: #66768c;
  font-size: 0.72rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.kb-focus-block .kb-focus-value,
.kb-focus-block .kb-focus-description,
.kb-classification-row .kb-classification-description,
.kb-advice-row .kb-advice-description {
  display: block;
  overflow-wrap: anywhere;
}

.kb-reference-group {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  margin-top: 1rem;
}

.kb-reference-group .kb-reference-heading {
  margin: 0;
  color: #172234;
  font-size: 0.82rem;
}

.kb-classification-list,
.runtime-instance-list,
.kb-advice-list,
.kb-suggestion-list {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.kb-classification-precedence {
  flex: 0 0 auto;
  color: #475569;
  font-size: 0.7rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.kb-classification-precedence.is-required {
  color: #842029;
}

.runtime-instance-row,
.kb-suggestion-row {
  color: #334155;
  font-size: 0.82rem;
  line-height: 1.35;
}

.kb-advice-row {
  border-left: 3px solid #f0ad4e;
}

.kb-advice-row.is-ok {
  border-left-color: #198754;
}

.kb-advice-kind {
  color: #66768c;
  font-size: 0.7rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
@media (max-width: 1199.98px) {
  .kb-reference-panel,
  .kb-reference-panel .card-body {
    max-height: none;
  }
}
</style>
