<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import type { ModelTrainingRunRecord } from '@/api/modelTrainingApi'
import { alignedLabels, isCount, trainingPercent } from '@/trainingMetrics'
import {
  comparable,
  probability,
  imageRounds,
  roundScores,
  textRound,
  type TrainingRound
} from '@/trainingRounds'
import TrainingEvaluation from './TrainingEvaluation.vue'

const props = defineProps<{ runs: ModelTrainingRunRecord[]; currentId?: string }>()
const emit = defineEmits<{ inspect: [run: ModelTrainingRunRecord] }>()
const mode = ref<'image' | 'text'>('image')
const dataset = ref('')
const model = ref('')
const split = ref<'validation' | 'test'>('validation')
const label = ref('')
const activeOnly = ref(false)
const reference = ref('')
const opened = ref('')
const textRuns = shallowRef<TrainingRound[]>([])
const error = ref(false)
const reading = ref(false)
const images = computed(() => imageRounds(props.runs))
const source = computed(() =>
  mode.value === 'text'
    ? textRuns.value
    : images.value.filter((run) => !activeOnly.value || run.active)
)
const datasets = computed(() => Array.from(new Set(source.value.map((run) => run.dataset))))
const selectedDataset = computed(() =>
  datasets.value.includes(dataset.value) ? dataset.value : datasets.value[0]
)
const cohort = computed(() => source.value.filter((run) => run.dataset === selectedDataset.value))
const models = computed(() => Array.from(new Set(cohort.value.map((run) => run.model))))
const labels = computed(() =>
  Array.from(
    new Set(
      cohort.value.flatMap((run) => {
        const names = run.result.trainingResult?.modelSpec?.labels
        return Array.isArray(names) && alignedLabels(names, names.length) ? names : []
      })
    )
  )
)
const baseline = computed(() => cohort.value.find((run) => run.id === reference.value))
watch([mode, selectedDataset], () => {
  model.value = ''
  label.value = ''
  reference.value = ''
  opened.value = ''
  split.value = 'validation'
})
watch(
  () => props.currentId,
  (id) => {
    if (mode.value === 'image' && id !== opened.value) opened.value = ''
  }
)
watch(models, (values) => {
  if (!values.includes(model.value)) model.value = ''
})
watch(cohort, (runs) => {
  if (!runs.some((run) => run.id === reference.value)) reference.value = ''
})
watch(labels, (values) => {
  if (!values.includes(label.value)) label.value = ''
})
const rows = computed(() => {
  const base = baseline.value
  const previous = base && roundScores(base, split.value, label.value).selected?.f1
  return cohort.value
    .filter((run) => !model.value || model.value === run.model)
    .map((run) => {
      const stats = roundScores(run, split.value, label.value)
      const f1 = stats.selected?.f1
      const change =
        split.value === 'test' &&
        base &&
        comparable(run, base) &&
        probability(previous) &&
        probability(f1)
          ? f1 - previous
          : null
      return { run, ...stats, metrics: run.result.trainingResult?.metrics, change }
    })
})
const inspected = computed(() => rows.value.find((row) => row.run.id === opened.value))
function inspect(id: string) {
  opened.value = opened.value === id ? '' : id
  if (mode.value === 'image' && opened.value) {
    const run = props.runs.find((item) => item.runId === id)
    if (run) emit('inspect', run)
  }
}
const curve = computed(() => {
  if (!model.value && models.value.length !== 1) return null
  const samples = rows.value
    .flatMap((row) => {
      const n = row.metrics?.trainingCount
      const f1 = row.selected?.f1
      if (!isCount(n) || !n || !probability(f1)) return []
      return [{ n, f1, run: row.run }]
    })
    .sort((a, b) => a.n - b.n)
  if (samples.length < 2) return null
  const first = samples[0]
  const last = samples[samples.length - 1]
  if (first.n === last.n) return null
  const matched =
    split.value === 'test' && samples.slice(1).every((point) => comparable(point.run, first.run))
  const points = samples.map((point) => ({
    ...point,
    x: 12 + (576 * (point.n - first.n)) / (last.n - first.n),
    y: 10 + 130 * (1 - point.f1)
  }))
  return {
    points,
    min: first.n,
    max: last.n,
    line: matched ? points.map((p) => [p.x, p.y].join(',')).join(' ') : null
  }
})
const delta = new Intl.NumberFormat('de-DE', {
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero'
})
function count(n: unknown) {
  return isCount(n) ? n.toLocaleString('de-DE') : '—'
}
async function readFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length || reading.value) return
  reading.value = true
  error.value = false
  try {
    if (
      files.length > 50 ||
      files.some((file) => file.size > 1024 * 1024) ||
      files.reduce((total, file) => total + file.size, 0) > 8 * 1024 * 1024
    )
      throw new Error()
    const parsed = await Promise.all(
      files.map(async (file) => textRound(JSON.parse(await file.text()) as unknown))
    )
    if (new Set(parsed.map((run) => run.id)).size !== parsed.length) throw new Error()
    opened.value = ''
    textRuns.value = parsed.sort((a, b) => Number(b.round) - Number(a.round))
    dataset.value = ''
    model.value = ''
    label.value = ''
    reference.value = ''
  } catch {
    textRuns.value = []
    error.value = true
  } finally {
    reading.value = false
  }
}
</script>

<template>
  <section
    class="rounds"
    aria-labelledby="rounds-heading"
  >
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2">
      <div>
        <h2 id="rounds-heading">Active Learning · Modellvergleich</h2>
        <p class="mb-0">
          Abgeschlossene Läufe auswerten. Die Auswahl ändert kein produktives Modell.
        </p>
      </div>
      <div
        class="btn-group"
        role="group"
        aria-label="Modalität"
      >
        <button
          v-for="kind in ['image', 'text'] as const"
          :key="kind"
          type="button"
          class="btn"
          :class="mode === kind ? 'btn-primary' : 'btn-outline-primary'"
          :aria-pressed="mode === kind"
          :data-test="'mode-' + kind"
          @click="mode = kind"
        >
          {{ kind === 'image' ? 'Bild' : 'Text · LLM' }}
        </button>
      </div>
    </div>
    <div
      v-if="mode === 'text'"
      class="mt-3"
    >
      <label class="form-label"
        >LX-AI · training-summary.json
        <input
          class="form-control"
          type="file"
          accept=".json,application/json"
          multiple
          :disabled="reading"
          @change="readFiles"
        />
      </label>
      <button
        v-if="textRuns.length"
        type="button"
        class="btn btn-link"
        :disabled="reading"
        @click="textRuns = []"
      >
        Auswahl entfernen
      </button>
      <p>
        Nur aggregierte Auswertungen ohne Patientendaten öffnen. Die Auswahl bleibt lokal und
        ersetzt die bisherige Liste.
      </p>
      <p
        v-if="error"
        role="alert"
        class="text-danger"
      >
        Ungültige, doppelte oder zu große Auswertung. Bis zu 50 Dateien, je 1 MiB und zusammen 8
        MiB.
      </p>
    </div>
    <label
      v-else
      class="my-3"
      ><input
        v-model="activeOnly"
        type="checkbox"
        class="form-check-input me-2"
      />Nur Läufe mit dokumentiertem Active-Learning-Plan · letzte 25 Läufe</label
    >
    <p
      v-if="!source.length"
      class="mb-0"
      role="status"
    >
      {{ reading ? 'Dateien werden geprüft …' : 'Keine passenden Auswertungen vorhanden.' }}
    </p>
    <template v-else>
      <div class="filters">
        <label
          >Datensatz<select
            :value="selectedDataset"
            class="form-select"
            data-test="round-dataset"
            @change="dataset = ($event.target as HTMLSelectElement).value"
          >
            <option
              v-for="name in datasets"
              :key="name"
              :value="name"
            >
              {{ name }}
            </option>
          </select></label
        >
        <label
          >Modell<select
            v-model="model"
            class="form-select"
            data-test="round-model"
          >
            <option value="">Alle Modelle</option>
            <option
              v-for="name in models"
              :key="name"
            >
              {{ name }}
            </option>
          </select></label
        >
        <label
          >Auswertung<select
            v-model="split"
            class="form-select"
            data-test="round-split"
          >
            <option value="validation">Validierung</option>
            <option value="test">Test</option>
          </select></label
        >
        <label
          >Label<select
            v-model="label"
            class="form-select"
            data-test="round-label"
          >
            <option value="">Alle · Mikro</option>
            <option
              v-for="name in labels"
              :key="name"
            >
              {{ name }}
            </option>
          </select></label
        >
        <label v-if="split === 'test'"
          >Referenzlauf<select
            v-model="reference"
            class="form-select"
            data-test="round-reference"
          >
            <option value="">Kein Vergleich</option>
            <option
              v-for="run in cohort"
              :key="run.id"
              :value="run.id"
            >
              {{ run.round }} · {{ run.model }} · {{ run.id }}
            </option>
          </select></label
        >
      </div>
      <p class="my-2">
        {{ rows.length }} Läufe · {{ mode === 'image' ? 'Frames' : 'Texte' }} · Neueste zuerst. „—“
        bedeutet fehlend oder nicht auswertbar.
      </p>
      <p v-if="split === 'test'">
        Δ F1 in Prozentpunkten nur bei identischem Testbestand, gleicher Labelreihenfolge und
        gleicher Behandlung unbekannter Labels. Modellwahl anhand der Validierung treffen.
      </p>
      <figure
        v-if="curve"
        class="learning-curve"
      >
        <figcaption>
          F1 nach Trainingsumfang · {{ label || 'Mikro' }} ·
          {{ split === 'test' ? 'Test' : 'Validierung' }}
        </figcaption>
        <div class="d-flex align-items-stretch">
          <div class="d-flex flex-column justify-content-between text-end py-1">
            <span>100 %</span><span>50 %</span><span>0 %</span>
          </div>
          <div class="flex-grow-1 position-relative">
            <svg
              viewBox="0 0 600 150"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path
                d="M12 10H588 M12 75H588 M12 140H588"
                stroke="#bccfda"
                stroke-dasharray="4 4"
              />
              <polyline
                v-if="curve.line"
                :points="curve.line"
                fill="none"
                stroke="#147d78"
                stroke-width="2"
              />
            </svg>
            <span
              v-for="point in curve.points"
              :key="point.run.id"
              class="sample"
              :style="{ left: String(point.x / 6) + '%', top: String(point.y / 1.5) + '%' }"
              :title="[point.run.id, count(point.n), trainingPercent(point.f1)].join(' · ')"
            ></span>
          </div>
        </div>
        <div class="d-flex justify-content-between ms-5">
          <span>{{ count(curve.min) }}</span><span>{{
            mode === 'image' ? 'Trainingsframes' : 'Trainingstexte'
          }}</span
          ><span>{{ count(curve.max) }}</span>
        </div>
        <small v-if="!curve.line"
          >Einzelmessungen ohne nachgewiesenen gemeinsamen Testbestand.</small
        >
      </figure>
      <p v-else-if="models.length > 1 && !model">
        Ein Modell auswählen, um den F1-Verlauf nach Trainingsumfang zu prüfen.
      </p>
      <div
        class="table-responsive"
        tabindex="0"
        role="region"
        aria-label="Lernverlauf nach Modell und Runde"
      >
        <table class="table align-middle text-end mb-0">
          <thead>
            <tr>
              <th scope="col">Modell · {{ mode === 'image' ? 'Datum' : 'Runde' }}</th>
              <th scope="col">Training</th>
              <th scope="col">{{ split === 'test' ? 'Test' : 'Validierung' }}</th>
              <th scope="col">Positive</th>
              <th scope="col">Präzision</th>
              <th scope="col">Recall</th>
              <th scope="col">F1</th>
              <th
                v-if="split === 'test'"
                scope="col"
              >
                Δ F1
              </th>
              <th scope="col">Makro-F1</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in rows"
              :key="row.run.id"
              :class="{ 'table-primary': baseline === row.run && split === 'test' }"
            >
              <th scope="row">
                <button
                  type="button"
                  class="btn btn-link p-0 text-start"
                  :aria-expanded="opened === row.run.id"
                  @click="inspect(row.run.id)"
                >
                  {{ row.run.model }} · {{ row.run.round }}<small>{{ row.run.id }}</small>
                </button>
              </th>
              <td>{{ count(row.metrics?.trainingCount) }}</td>
              <td>
                {{
                  count(split === 'test' ? row.metrics?.testCount : row.metrics?.validationCount)
                }}
              </td>
              <td>{{ count(row.support) }}</td>
              <td>{{ trainingPercent(row.selected?.precision) }}</td>
              <td>{{ trainingPercent(row.selected?.recall) }}</td>
              <td>
                <strong>{{ trainingPercent(row.selected?.f1) }}</strong>
                <meter
                  v-if="row.selected?.f1 != null && row.selected.f1 >= 0 && row.selected.f1 <= 1"
                  :value="row.selected.f1"
                  min="0"
                  max="1"
                  aria-label="F1"
                ></meter>
              </td>
              <td
                v-if="split === 'test'"
                :class="{ 'text-danger': row.change !== null && row.change < 0 }"
              >
                {{ row.change === null ? '—' : delta.format(row.change * 100) }}
              </td>
              <td>
                {{ trainingPercent(row.macro) }}<small>{{ row.measured }} Labels</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="mt-2">
        Lauf für Details auswählen. Makro-F1 mittelt alle auswertbaren Labels mit positiven
        Beispielen. Positive zählen Labelzuweisungen. Unterschiedliche Testbestände sind nicht
        direkt vergleichbar.
      </p>
      <section
        v-if="inspected"
        class="border-top py-2"
        aria-label="Details des ausgewählten Laufs"
      >
        <h3 class="fs-6">
          {{ inspected.run.model }} · {{ inspected.run.round }} · Fehler und Stichprobe
        </h3>
        <div class="stats my-3">
          <span
            v-for="key in ['tp', 'fp', 'fn', 'tn'] as const"
            :key="key"
            >{{ key.toUpperCase() }} <strong>{{ count(inspected.counts?.[key]) }}</strong></span
          >
          <span v-if="mode === 'image'"
            >Personen <strong>{{ count(inspected.metrics?.patientCount) }}</strong></span
          >
          <span v-else
            >Zur Prüfung ausgewählt <strong>{{ count(inspected.run.selected) }}</strong></span
          >
          <template v-if="inspected.run.active">
            <span
              >Geprüfte Segmente
              <strong>{{ count(inspected.run.active.reviewedSegmentCount) }}</strong></span
            >
            <span
              >Geplante Frames
              <strong>{{ count(inspected.run.active.plannedFrameCount) }}</strong></span
            >
            <span
              >Kandidaten
              <strong>{{ count(inspected.run.active.candidateFrameCount) }}</strong></span
            >
          </template>
        </div>
        <p>Fehlerzahlen über alle bekannten Labelentscheidungen im gewählten Datenteil.</p>
        <TrainingEvaluation
          v-if="mode === 'text'"
          text-mode
          :fixed-split="split"
          :result="inspected.run.result"
          :dataset="inspected.run.dataset"
          :run-id="inspected.run.id"
        />
        <a
          v-else
          href="#evaluation-title"
          >Zur vollständigen Bildauswertung</a
        >
      </section>
    </template>
  </section>
</template>

<style scoped>
.learning-curve {
  max-width: 48rem;
  padding: 1rem;
  background: #edf4f8;
  border-radius: 0.75rem;
  font-size: 0.85rem;
}
figcaption {
  font-weight: 600;
  margin-bottom: 0.75rem;
}
.learning-curve svg {
  display: block;
  width: 100%;
  height: 9rem;
}
.sample {
  position: absolute;
  background: #076d69;
  border: 2px solid white;
  width: 0.85rem;
  height: 0.85rem;
  border-radius: 50%;
  transform: translate(-50%, -50%);
}
.rounds {
  color: #17324d;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
h2 {
  font-size: 1.28rem;
  font-weight: 700;
  margin-bottom: 0.3rem;
}
.filters,
.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
  gap: 0.75rem;
}
.filters label {
  font-weight: 600;
  min-width: 0;
}
select {
  margin-top: 0.25rem;
}
p,
small {
  font-size: 0.875rem;
  color: #486177;
}
th:first-child {
  text-align: left;
  min-width: 12rem;
}
th,
td {
  font-size: 0.9rem;
  padding: 0.75rem;
}
td {
  white-space: nowrap;
}
small,
meter {
  display: block;
  font-weight: 400;
}
meter {
  width: 5rem;
  accent-color: #147d78;
}
.stats span {
  background: #edf4f8;
  border-radius: 0.5rem;
  padding: 0.65rem;
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
}
</style>
