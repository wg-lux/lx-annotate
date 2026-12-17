<template>
  <div class="card shadow-sm finding-status-panel">
    <div class="card-header d-flex flex-wrap align-items-center justify-content-between gap-2">
      <div>
        <h6 class="mb-0">Befundstatus</h6>
        <small class="text-muted">{{ findingProgressSummary }}</small>
      </div>
      <span
        class="context-status-pill"
        :class="validationPresentation.pillClass"
      >
        {{ validationPresentation.label }}
      </span>
    </div>
    <div class="card-body p-0">
      <slot name="review" />
      <div
        v-if="total || templateContents.length"
        class="finding-status-controls p-3"
      >
        <label
          class="visually-hidden"
          for="finding-status-search"
        >
          Vorlage, Befund oder Tag suchen
        </label>
        <input
          id="finding-status-search"
          v-model="findingStatusQuery"
          class="form-control form-control-sm"
          type="search"
          placeholder="Abschnitt, Befund oder Tag suchen"
          autocomplete="off"
        />
        <div
          v-if="!findingStatusQuery.trim()"
          class="btn-group btn-group-sm flex-wrap w-100 mt-2"
          role="group"
          aria-label="Befundliste"
          data-testid="finding-status-scope"
        >
          <button
            v-for="option in findingStatusScopeOptions"
            :key="option.value"
            type="button"
            class="btn"
            :class="
              !suggested && findingStatusFilter === option.value
                ? 'btn-dark'
                : 'btn-outline-secondary'
            "
            :aria-pressed="!suggested && findingStatusFilter === option.value"
            :data-filter="option.value"
            @click="setScope(option.value)"
          >
            {{ option.label }}
          </button>

          <button
            type="button"
            class="btn"
            :class="suggested ? 'btn-dark' : 'btn-outline-secondary'"
            :aria-pressed="suggested"
            data-filter="suggested"
            @click="suggested = true"
          >
            Vorgeschlagen ({{ suggestions.length }})
          </button>
        </div>
        <div
          v-if="findingAddMessage"
          class="small mt-1"
          :class="findingAddMessage.ok ? 'text-success' : 'text-danger'"
          :role="findingAddMessage.ok ? 'status' : 'alert'"
          data-testid="finding-add-message"
        >
          {{ findingAddMessage.text }}
        </div>
      </div>

      <div
        v-if="error"
        class="small text-danger px-3"
        role="alert"
      >
        {{ error }}
        <button
          class="btn btn-sm btn-link"
          @click="$emit('retry')"
        >
          Erneut laden
        </button>
      </div>
      <div
        v-if="suggested"
        class="p-2"
      >
        <p
          v-if="loading"
          role="status"
        >
          Vorschläge werden geladen…
        </p>
        <p
          v-else-if="!suggestions.length && !error"
          role="status"
        >
          Keine Vorschläge für diesen Entwurf.
        </p>
        <div
          v-for="{ candidate, row } in suggestions"
          :key="candidate.id"
          class="d-flex align-items-center gap-1 border-bottom is-suggested"
        >
          <button
            class="btn text-start text-break flex-grow-1"
            :aria-pressed="candidate.id === selectedId"
            @click="$emit('inspect', candidate, row)"
          >
            {{ row.label }}
            <small class="d-block">{{ suggestionSource(candidate.source) }}</small>
            <small
              v-if="!canAddFindingFromRail(row)"
              class="d-block"
              >Keine weitere Eingabe für diesen Befund möglich.</small
            >
          </button>
          <button
            class="btn btn-outline-success btn-sm"
            :disabled="busy || !canAddFindingFromRail(row)"
            :aria-label="row.label + ' übernehmen'"
            @click="$emit('accept', candidate, row)"
          >
            ✓
          </button>
          <button
            class="btn btn-outline-danger btn-sm"
            :disabled="busy"
            :aria-label="row.label + ' ablehnen'"
            @click="$emit('reject', candidate)"
          >
            ✗
          </button>
        </div>
      </div>
      <template v-else>
        <div
          v-if="findingStatusSections.length"
          class="finding-status-list"
        >
          <section
            v-for="section in findingStatusSections"
            :key="section.key"
            class="finding-status-section"
          >
            <div class="finding-status-section-title">{{ section.title }}</div>
            <div
              v-for="row in section.rows"
              :key="row.key"
              class="finding-status-item"
            >
              <RouterLink
                :to="findingStatusTarget(row)"
                class="finding-status-row"
                :data-finding-key="row.normalizedKey"
                :aria-label="`${row.label}: ${row.statusLabel}`"
                :title="row.label"
                :class="[
                  `is-${row.status}`,
                  { 'is-selected': row.normalizedKey === activeReferenceFindingKey }
                ]"
                @click="selectReferenceFinding(row)"
              >
                <span
                  class="finding-status-icon"
                  aria-hidden="true"
                >
                  <i :class="row.iconClass"></i>
                </span>
                <span class="finding-status-copy">
                  <span class="finding-status-label">{{ row.label }}</span>
                  <span class="finding-status-meta">{{ row.statusLabel }}</span>
                </span>
                <span class="finding-status-count">{{ row.instanceCount }}</span>
              </RouterLink>
              <button
                v-if="canAddFindingFromRail(row)"
                type="button"
                class="btn btn-outline-primary btn-sm finding-status-add"
                data-testid="finding-status-add"
                :aria-label="`${row.label} zum Bericht hinzufügen`"
                :title="`${row.label} zum Bericht hinzufügen`"
                @click="emit('add', row)"
              >
                <i
                  class="fas fa-plus"
                  aria-hidden="true"
                ></i>
              </button>
            </div>
          </section>
        </div>
        <div
          v-else-if="showEmpty"
          class="p-3 small text-muted"
          role="status"
        >
          {{
            findingStatusQuery.trim()
              ? `Keine Treffer für „${findingStatusQuery.trim()}“.`
              : findingStatusFilter === 'open'
                ? 'Keine offenen Befunde. Über die Suche weitere Befunde hinzufügen.'
                : 'Keine Befunde entsprechen den gewählten Filtern.'
          }}
        </div>

        <button
          v-if="rows.length > limit"
          class="btn btn-link"
          @click="limit += batch"
        >
          Mehr anzeigen ({{ rows.length - limit }} weitere)
        </button>
        <details
          v-if="templateContents.length"
          :open="!!findingStatusQuery.trim()"
          class="px-3 py-2"
        >
          <summary>Inhaltsverzeichnis</summary>
          <nav
            class="template-contents mt-2"
            aria-label="Inhaltsverzeichnis der Berichtsvorlage"
          >
            <RouterLink
              v-for="entry in templateContents"
              :key="entry.hash"
              :to="{ path: entry.path, hash: entry.hash }"
              class="d-flex gap-2 align-items-baseline py-1 text-break"
              :aria-current="route.hash === entry.hash ? 'location' : undefined"
              @click="refocusAnchor(entry.hash)"
            >
              <span>{{ entry.number }}.</span>
              <span class="flex-grow-1">{{ entry.title }}</span>
              <span class="text-muted">{{ entry.count || 'Bericht' }}</span>
            </RouterLink>
          </nav>
        </details></template
      >
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { suggestionSource } from './useFindingRecommendations'
import type { FindingRecommendation } from '@/api/findingRecommendations'
import type { FindingStatusFilter } from './reportingValidationPresentation'
import { groupFindingSections, type FindingStatusRow } from './reportingFindingReference'

const props = defineProps<{
  rows: FindingStatusRow[]
  total: number
  templateContents: { hash: string; title: string; number: number; count: number; path: string }[]
  findingProgressSummary: string
  findingAddMessage: { ok: boolean; text: string } | null
  activeReferenceFindingKey: string | null
  validationPresentation: { label: string; pillClass: string }
  canAddFindingFromRail: (row: FindingStatusRow) => boolean
  findingStatusTarget: (row: FindingStatusRow) => { path: string; hash: string }
  selectReferenceFinding: (row: FindingStatusRow) => void
  refocusAnchor: (hash: string) => void
  suggestions: { candidate: FindingRecommendation; row: FindingStatusRow }[]
  loading: boolean
  busy: boolean
  selectedId?: string
  error?: string | null
}>()
const emit = defineEmits<{
  add: [row: FindingStatusRow]
  retry: []
  inspect: [candidate: FindingRecommendation, row: FindingStatusRow]
  accept: [candidate: FindingRecommendation, row: FindingStatusRow]
  reject: [candidate: FindingRecommendation]
  clear: []
}>()
const findingStatusQuery = defineModel<string>('query', { required: true })
const findingStatusFilter = defineModel<FindingStatusFilter>('filter', { required: true })
const suggested = ref(false)
function setScope(value: FindingStatusFilter) {
  suggested.value = false
  findingStatusFilter.value = value
}
const route = useRoute()
const batch = 12
const limit = ref(batch)
const findingStatusSections = computed(() => groupFindingSections(props.rows.slice(0, limit.value)))
const showEmpty = computed(() =>
  findingStatusQuery.value.trim() ? !props.templateContents.length : props.total > 0
)
watch(findingStatusQuery, () => {
  suggested.value = false
})
watch([findingStatusQuery, findingStatusFilter, suggested], () => {
  limit.value = batch
  emit('clear')
})
const findingStatusScopeOptions: ReadonlyArray<{ value: FindingStatusFilter; label: string }> = [
  { value: 'open', label: 'Offene' },
  { value: 'all', label: 'Alle' }
]
</script>
<style scoped>
.context-status-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 1.75rem;
  padding: 0.25rem 0.65rem;
  border-radius: 999px;
  color: #334155;
  background: #eef2f7;
  border: 1px solid #d7dee8;
  font-size: 0.75rem;
  font-weight: 700;
  white-space: nowrap;
}

.context-status-pill.is-ready {
  color: #0f5132;
  background: #d1e7dd;
  border-color: #badbcc;
}

.context-status-pill.is-error {
  color: #842029;
  background: #f8d7da;
  border-color: #f5c2c7;
}

.context-status-pill.is-idle {
  color: #334155;
  background: #eef2f7;
  border-color: #d7dee8;
}

.finding-status-list {
  display: flex;
  flex-direction: column;
}

.finding-status-section {
  border-bottom: 1px solid #e5ebf2;
}

.finding-status-controls {
  border-bottom: 1px solid #e5ebf2;
}

.finding-status-list {
  overflow: auto;
  max-height: min(60vh, 42rem);
}

.template-contents {
  max-height: 12rem;
  overflow: auto;
  font-size: 0.875rem;
}

.template-contents a:hover,
.template-contents a[aria-current] {
  background: #eef4fa;
  text-decoration: underline;
}

.finding-status-section:last-child {
  border-bottom: 0;
}

.finding-status-section-title {
  padding: 0.65rem 0.85rem 0.35rem;
  color: #66768c;
  font-size: 0.72rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.finding-status-item {
  display: flex;
  align-items: center;
}

.finding-status-add {
  flex: 0 0 auto;
  margin-right: 0.6rem;
  padding: 0.15rem 0.45rem;
}

.finding-status-row {
  flex: 1 1 auto;
  min-width: 0;
  display: grid;
  grid-template-columns: 1.65rem minmax(0, 1fr) auto;
  gap: 0.55rem;
  align-items: center;
  padding: 0.55rem 0.85rem;
  color: #1f2a37;
  text-decoration: none;
  border-left: 3px solid transparent;
}

.finding-status-row:hover,
.finding-status-row:focus-visible,
.finding-status-row.is-selected {
  background: #f3f7fb;
  color: #111827;
}

.finding-status-row.is-complete {
  border-left-color: #198754;
}

.finding-status-row.is-warning,
.finding-status-row.is-missing {
  border-left-color: #f0ad4e;
}

.finding-status-icon {
  display: inline-flex;
  width: 1.5rem;
  height: 1.5rem;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  color: #4b5565;
  background: #eef2f7;
  font-size: 0.75rem;
}

.finding-status-row.is-complete .finding-status-icon {
  color: #0f5132;
  background: #d1e7dd;
}

.finding-status-row.is-warning .finding-status-icon,
.finding-status-row.is-missing .finding-status-icon {
  color: #7a4d00;
  background: #fff3cd;
}

.finding-status-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 0.05rem;
}

.finding-status-label {
  display: -webkit-box;
  overflow: hidden;
  font-weight: 700;
  line-height: 1.25;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.finding-status-meta,
.finding-status-count {
  color: #66768c;
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.finding-status-count {
  min-width: 1.25rem;
  text-align: right;
}
</style>
