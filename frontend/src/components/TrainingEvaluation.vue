<script setup lang="ts">
import { alignedLabels, isCount, lossCurve, trainingPercent as score } from '@/trainingMetrics'
import type { ModelTrainingRunRecord } from '@/api/modelTrainingApi'
import { computed, ref } from 'vue'

const props = defineProps<{
  textMode?: boolean
  fixedSplit?: 'validation' | 'test'
  dataset: string
  epochs?: number
  runId: string
  result: ModelTrainingRunRecord['result']
}>()
const splits = { validation: 'Validierung', test: 'Test' }
const localSplit = ref<keyof typeof splits>('validation')
const split = computed(() => props.fixedSplit ?? localSplit.value)
const metrics = computed(() => props.result?.trainingResult?.metrics)
const scores = computed(() => metrics.value?.[split.value])
const rows = computed(() => {
  const labels = props.result?.trainingResult?.modelSpec?.labels
  const values = scores.value?.perLabel
  const weights = metrics.value?.classWeights
  if (!Array.isArray(values) || !alignedLabels(labels, values.length)) return []
  const alignedWeights = Array.isArray(weights) && weights.length === labels.length ? weights : []
  return labels.map((label, index) => {
    const value = values[index]
    const support = value?.support ?? -1
    const valid = isCount(support)
    const measured = valid && support > 0 ? value : null
    return {
      label,
      excluded: alignedWeights[index] === 0,
      support: valid ? support : '—',
      precision: score(measured?.precision),
      recall: score(measured?.recall),
      f1: score(measured?.f1)
    }
  })
})
const counts = computed(() => {
  const { tp, fp, fn } = scores.value ?? {}
  return isCount(tp) && isCount(fp) && isCount(fn) ? { tp, fp, fn } : null
})
const invalidCounts = computed(() => {
  const values = scores.value
  return (
    values &&
    !counts.value &&
    ['tp', 'fp', 'fn'].some((key) => Object.prototype.hasOwnProperty.call(values, key))
  )
})
const noSupport = computed(() => {
  if (invalidCounts.value) return true
  const totals = counts.value
  if (totals) return totals.tp === 0 && totals.fn === 0
  return rows.value.length > 0 && rows.value.every((row) => row.support === 0)
})
const noPredictions = computed(() => counts.value?.tp === 0 && counts.value.fp === 0)
const curve = computed(() => {
  const history = props.result?.history
  return lossCurve(history?.trainLoss, history?.valLoss, props.epochs)
})
</script>

<template>
  <section
    class="evaluation mb-4"
    :aria-labelledby="textMode ? 'text-evaluation-title' : 'evaluation-title'"
  >
    <h2 :id="textMode ? 'text-evaluation-title' : 'evaluation-title'">Modellauswertung</h2>
    <p class="identity">
      <strong>{{ dataset }}</strong> · Lauf {{ runId }}
    </p>
    <div
      v-if="!fixedSplit"
      class="btn-group mb-3"
      role="group"
      aria-label="Datenteil"
    >
      <button
        v-for="(name, key) in splits"
        :key="key"
        type="button"
        class="btn btn-sm"
        :class="split === key ? 'btn-primary' : 'btn-outline-primary'"
        :aria-pressed="split === key"
        @click="localSplit = key"
      >
        {{ name }}
      </button>
    </div>
    <div aria-live="polite">
      <p v-if="!scores">Keine gespeicherten Kennzahlen für {{ splits[split] }}.</p>
      <template v-else>
        <h3>{{ splits[split] }} · Mikro-Mittel</h3>
        <dl>
          <div>
            <dt>Präzision</dt>
            <dd>{{ score(noPredictions || noSupport ? null : scores.precision) }}</dd>
          </div>
          <div>
            <dt>Recall</dt>
            <dd>{{ score(noSupport ? null : scores.recall) }}</dd>
          </div>
          <div>
            <dt>F1</dt>
            <dd>{{ score(noSupport ? null : scores.f1) }}</dd>
          </div>
        </dl>
        <p
          v-if="counts"
          class="counts"
        >
          <span
            >Richtig positiv <strong>{{ counts.tp }}</strong></span
          >
          <span
            >Falsch positiv <strong>{{ counts.fp }}</strong></span
          >
          <span
            >Falsch negativ <strong>{{ counts.fn }}</strong></span
          >
        </p>
        <p v-else>Keine vollständigen Fehlerzahlen für {{ splits[split] }}.</p>
        <div
          v-if="rows.length"
          class="table-responsive"
          tabindex="0"
          role="region"
          aria-label="Kennzahlen je Label"
        >
          <table class="table align-middle text-end">
            <thead>
              <tr>
                <th scope="col">Label</th>
                <th scope="col">Präzision</th>
                <th scope="col">Recall</th>
                <th scope="col">F1</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in rows"
                :key="row.label"
              >
                <th scope="row">
                  {{ row.label }}
                  <small class="d-block fw-normal"
                    >Positive {{ textMode ? 'Texte' : 'Frames' }}: {{ row.support }}</small
                  >
                  <small
                    v-if="row.excluded"
                    class="d-block weight-warning"
                    >Trainingsgewicht 0</small
                  >
                </th>
                <td>{{ row.precision }}</td>
                <td>{{ row.recall }}</td>
                <td>{{ row.f1 }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else>Keine eindeutig zuordenbaren Labelwerte.</p>
        <p class="mb-0">
          „—“ bedeutet fehlend oder nicht auswertbar. Die Zählung bezieht sich auf Labels je
          {{ textMode ? 'Text' : 'Frame' }}. Mehrere Beispiele können von derselben Person stammen.
        </p>
      </template>
    </div>
    <figure
      v-if="curve"
      class="mt-4"
    >
      <figcaption class="fw-bold">Verlust je Epoche</figcaption>
      <template v-if="curve.epochs.length > 1">
        <div class="legend"><span>Training</span><span>Validierung</span></div>
        <div
          class="plot"
          aria-hidden="true"
        >
          <span>{{ curve.peak }}</span>
          <svg
            viewBox="0 0 300 100"
            preserveAspectRatio="none"
          >
            <polyline
              :points="curve.train"
              stroke="currentColor"
            />
            <polyline
              :points="curve.validation"
              stroke="var(--validation)"
              stroke-dasharray="6 4"
            />
          </svg>
          <span>0</span>
        </div>
        <div class="d-flex justify-content-between small">
          <span>Epoche 1</span><span>Epoche {{ curve.epochs.length }}</span>
        </div>
      </template>
      <details
        :open="curve.epochs.length === 1"
        class="mt-2"
      >
        <summary>Werte je Epoche</summary>
        <div
          class="epoch-values"
          tabindex="0"
          role="region"
          aria-label="Verlustwerte"
        >
          <table class="w-100 text-end">
            <thead>
              <tr>
                <th scope="col">Epoche</th>
                <th scope="col">Training</th>
                <th scope="col">Validierung</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(epoch, index) in curve.epochs"
                :key="index"
              >
                <th scope="row">{{ index + 1 }}</th>
                <td>{{ epoch.train }}</td>
                <td>{{ epoch.validation }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </figure>
    <p
      v-else-if="result?.history"
      class="mt-3"
    >
      Kein vollständiger Verlustverlauf verfügbar.
    </p>
    <p class="small border-top pt-3 mb-0">
      Keine klinische Freigabe. Die Ergebnisse enthalten keine Auswertung pro Person.
    </p>
  </section>
</template>

<style scoped>
.evaluation {
  container-type: inline-size;
  padding: clamp(1rem, 3vw, 1.5rem);
  background: white;
  color: #17314b;
  border: 1px solid #d5e0ea;
  border-radius: 1rem;
  font-size: 0.9rem;
}
.identity {
  overflow-wrap: anywhere;
}
.counts,
.legend {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.3rem 0.6rem;
  font-size: 0.82rem;
}
.counts strong {
  color: #17314b;
}
figure {
  --validation: #994414;
  --train: #126483;
}
.legend {
  justify-content: flex-start;
}
.legend span::before {
  content: '';
  display: inline-block;
  width: 1.5rem;
  border-top: 3px solid var(--train);
  margin-right: 0.4rem;
  vertical-align: middle;
}
.legend span + span::before {
  border-top: 3px dashed var(--validation);
}
.plot {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0 0.6rem;
  margin-top: 0.75rem;
  font-size: 0.8rem;
}
.plot span:last-child {
  align-self: end;
  text-align: right;
}
svg {
  grid-column: 2;
  grid-row: 1 / 3;
  width: 100%;
  height: 8rem;
  overflow: visible;
  color: var(--train);
  border-block: 1px solid #c8dce6;
  background: linear-gradient(#eff6f9, white);
}
polyline {
  fill: none;
  stroke-width: 2.5;
  vector-effect: non-scaling-stroke;
}
.epoch-values {
  max-height: 12rem;
  overflow: auto;
  font-size: 0.82rem;
}
.epoch-values thead {
  position: sticky;
  top: 0;
  background: #edf6fa;
}
h2 {
  font-size: 1.25rem;
  font-weight: 700;
}
h3 {
  font-size: 1rem;
}
p {
  color: #435b72;
}
dl {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  background: #edf6fa;
  border-radius: 0.75rem;
  padding: 0.8rem 0;
  text-align: center;
}
dt {
  font-size: 0.8rem;
}
dd {
  font-size: clamp(1rem, 2vw, 1.35rem);
  margin: 0;
}
table,
dl {
  font-variant-numeric: tabular-nums;
}
.weight-warning {
  color: #962e1e;
}
.table-responsive {
  margin-bottom: 1rem;
}
.evaluation .table thead th {
  color: #334e63;
  padding: 0.65rem 0.25rem;
  font-size: 0.8rem;
  text-transform: none;
  letter-spacing: normal;
}
.evaluation .table tbody :is(th, td) {
  padding: 0.6rem 0.25rem;
  font-size: 0.875rem;
}
.evaluation .table th:first-child {
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
}
td {
  white-space: nowrap;
}
@container (max-width: 24rem) {
  .table-responsive {
    table,
    thead,
    tbody {
      display: block;
    }
    tr {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      text-align: center;
    }
    th:first-child {
      grid-column: 1 / -1;
    }
    thead th:first-child {
      position: absolute;
      clip-path: inset(50%);
    }
    .table tbody th {
      border-bottom: 0;
      padding-bottom: 0;
    }
    .table tbody td {
      padding-top: 0.25rem;
    }
  }
}
</style>
