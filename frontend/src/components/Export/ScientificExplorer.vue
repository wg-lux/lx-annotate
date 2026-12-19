<template>
  <section
    class="explorer"
    aria-label="Diagrammeditor"
  >
    <div class="top">
      <div
        class="tabs"
        aria-label="Diagrammtyp"
      >
        <button
          v-for="(chartName, key) in kinds"
          :key="key"
          type="button"
          :aria-pressed="kind === key"
          @click="kind = key"
        >
          {{ chartName }}
        </button>
      </div>
      <div class="actions">
        <button
          v-for="type in ['SVG', 'PNG', 'JSON']"
          :key="type"
          type="button"
          :disabled="!valid"
          @click="save(type)"
        >
          ↓ {{ type }}
        </button>
      </div>
    </div>
    <div class="fields">
      <label v-if="kind === 'scatter'"
        >X-Achse<select v-model="x">
          <option
            v-for="i in numbers"
            :key="i"
            :value="i"
          >
            {{ label(i) }}
          </option>
        </select></label
      >
      <label
        >Messwert<select v-model="y">
          <option
            v-for="i in numbers"
            :key="i"
            :value="i"
          >
            {{ label(i) }}
          </option>
        </select></label
      >
      <label v-if="kind === 'bar' || kind === 'box'"
        >Gruppierung<select v-model="category">
          <option :value="-1">Gesamt</option>
          <option
            v-for="i in categories"
            :key="i"
            :value="i"
          >
            {{ label(i) }}
          </option>
        </select></label
      >
      <label v-if="kind === 'bar'"
        >Kennzahl<select v-model="aggregate">
          <option
            v-for="(name, key) in measures"
            :key="key"
            :value="key"
          >
            {{ name }}
          </option>
        </select></label
      >
      <label v-if="kind === 'histogram'"
        >Klassen<select v-model.number="bins">
          <option
            v-for="i in [5, 10, 15, 20, 30, 40]"
            :key="i"
          >
            {{ i }}
          </option>
        </select></label
      >
      <label v-if="category >= 0"
        >Filter · {{ label(category)
        }}<select v-model="subset">
          <option value="">Alle</option>
          <option
            v-for="name in levels"
            :key="name"
            :value="name"
          >
            {{ name }}
          </option>
        </select></label
      >
      <label
        >Titel<input
          v-model="custom"
          maxlength="60"
          :placeholder="defaultTitle"
      /></label>
    </div>
    <p
      v-if="!valid"
      role="status"
    >
      Keine gültigen Zahlen für diese Auswahl. Messwert oder Filter ändern.
    </p>
    <template v-else-if="summary">
      <dl>
        <div
          v-for="(value, name) in cards"
          :key="name"
        >
          <dt>{{ name }}</dt>
          <dd>{{ value }}</dd>
        </div>
      </dl>
      <div class="plot">
        <svg
          ref="svg"
          xmlns="http://www.w3.org/2000/svg"
          :viewBox="`0 0 760 ${height}`"
          width="760"
          :height="height"
          font-family="Arial, sans-serif"
          font-size="13"
          fill="#19384a"
          role="img"
          :aria-label="title"
          @click="pick"
        >
          <rect
            width="760"
            :height="height"
            fill="white"
          />
          <text
            x="20"
            y="29"
            font-size="17"
            font-weight="bold"
          >
            {{ title }}
          </text>
          <text
            x="20"
            y="51"
            fill="#476277"
          >
            {{ context }} · n = {{ summary.count }} / {{ table.rows.length }} · {{ short(subset || 'Alle Gruppen') }} · Filter −{{ excluded }} · Ungültig −{{ invalid }}
          </text>
          <template v-if="grouped">
            <g
              v-for="tick in ticks"
              :key="tick"
            >
              <line
                :x1="horizontal(tick)"
                :x2="horizontal(tick)"
                y1="68"
                :y2="height - 55"
                :stroke="tick === 0 ? '#99afba' : '#dde7eb'"
              />
              <text
                :x="horizontal(tick)"
                :y="height - 36"
                text-anchor="middle"
              >
                {{ fmt(tick) }}
              </text>
            </g>
            <g
              v-for="(g, i) in groups"
              :key="g.label"
              :transform="`translate(0 ${84 + i * 31})`"
            >
              <text
                x="172"
                y="4"
                text-anchor="end"
              >
                {{ short(g.label) }}
                <title>{{ g.label }}</title>
              </text>
              <template v-if="kind === 'bar'">
                <rect
                  :x="horizontal(Math.min(0, g[aggregate]))"
                  y="-8"
                  :width="Math.abs(horizontal(g[aggregate]) - horizontal(0))"
                  height="16"
                  rx="2"
                  fill="#126c83"
                />
                <text
                  x="742"
                  y="4"
                  text-anchor="end"
                >
                  {{ fmt(g[aggregate]) }}
                </text>
              </template>
              <template v-else>
                <line
                  :x1="horizontal(g.min)"
                  :x2="horizontal(g.max)"
                  stroke="#15566c"
                  stroke-width="2"
                />
                <rect
                  :x="horizontal(g.q1)"
                  :width="horizontal(g.q3) - horizontal(g.q1)"
                  height="18"
                  y="-9"
                  fill="#a2dcd5"
                  stroke="#146575"
                />
                <line
                  :x1="horizontal(g.median)"
                  :x2="horizontal(g.median)"
                  y1="-10"
                  y2="10"
                  stroke="#ad4519"
                  stroke-width="3"
                />
                <text
                  x="742"
                  y="4"
                  text-anchor="end"
                >
                  n = {{ g.count }}
                </text>
              </template>
            </g>
            <text
              x="423"
              :y="height - 10"
              text-anchor="middle"
            >
              {{ axis }}
            </text>
          </template>
          <template v-else>
            <g
              v-for="i in [0, 1, 2, 3, 4]"
              :key="i"
            >
              <line
                x1="85"
                x2="725"
                :y1="315 - i * 60"
                :y2="315 - i * 60"
                stroke="#d7e3e7"
              />
              <text
                x="75"
                :y="319 - i * 60"
                text-anchor="end"
              >
                {{ fmt(yRange[0] + (i * (yRange[1] - yRange[0])) / 4) }}
              </text>
              <text
                :x="85 + 160 * i"
                y="337"
                text-anchor="middle"
              >
                {{ fmt(xRange[0] + (i * (xRange[1] - xRange[0])) / 4) }}
              </text>
            </g>
            <text
              transform="translate(18 195) rotate(-90)"
              text-anchor="middle"
            >
              {{ kind === 'scatter' ? label(y) : 'Anzahl' }}
            </text>
            <text
              x="405"
              y="363"
              text-anchor="middle"
            >
              {{ label(kind === 'scatter' ? x : y) }}
            </text>
            <template v-if="kind === 'scatter'">
              <path
                :d="dots"
                stroke="#11677e"
                stroke-width="6"
                stroke-linecap="round"
                stroke-opacity=".68"
                fill="none"
              />
              <circle
                v-if="current"
                :cx="px(current.x)"
                :cy="py(current.y)"
                r="5"
                stroke="#943707"
                stroke-width="2"
                fill="#ffb053"
              />
            </template>
            <rect
              v-for="(bin, i) in buckets"
              v-else
              :key="i"
              :x="85 + (640 * i) / buckets.length"
              :width="640 / buckets.length - 1"
              :y="py(bin.count)"
              :height="315 - py(bin.count)"
              fill="#126c83"
            >
              <title>{{ fmt(bin.low) }} – {{ fmt(bin.high) }} · n = {{ bin.count }}</title>
            </rect>
          </template>
        </svg>
      </div>
      <div
        v-if="kind === 'scatter' && current"
        class="inspect"
      >
        <label
          >Punkt {{ cursor + 1 }} / {{ points.length }}
          <input
            v-model.number="cursor"
            type="range"
            min="0"
            :max="points.length - 1"
        /></label>
        <output
          >{{ current.group }} · {{ label(x) }}: {{ fmt(current.x) }} · {{ label(y) }}:
          {{ fmt(current.y) }}</output
        >
        <button
          v-if="seekable"
          type="button"
          @click="emit('select', current.index)"
        >
          Zum Videozeitpunkt
        </button>
      </div>
      <small
        >{{ table.rows.length }} Zeilen · {{ excluded }} außerhalb des Filters ·
        {{ invalid }} fehlende oder ungültige Werte.
        {{
          kind === 'box'
            ? 'Box: 25.–75. Perzentil, Linie: Median, Spannweite: Minimum bis Maximum.'
            : kind === 'histogram'
              ? 'Klassen links geschlossen, letzte Obergrenze eingeschlossen.'
              : kind === 'scatter'
                ? 'Punkt anklicken oder per Regler wählen. Gleiche Werte können sich überlagern.'
                : ''
        }}
      </small>
    </template>
    <p
      v-if="failure"
      role="alert"
    >
      {{ failure }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  describe,
  groupPoints,
  histogram,
  numeric,
  type Table,
  type Point,
  type ChartKind,
  type Aggregate
} from './science'

const props = defineProps<{ table: Table; context: string; seekable?: boolean }>()
const emit = defineEmits<{ select: [index: number] }>()
const kinds = { bar: 'Balken', scatter: 'Streudiagramm', histogram: 'Histogramm', box: 'Boxplot' }
const measures = { sum: 'Summe', count: 'Anzahl', mean: 'Mittelwert', median: 'Median' }
const kind = ref<ChartKind>('bar')
const aggregate = ref<Aggregate>('sum')
const bins = ref(15),
  cursor = ref(0),
  custom = ref(''),
  subset = ref(''),
  failure = ref('')
const svg = ref<SVGSVGElement>()
const labels: Record<string, string> = {
  hfmode: 'HF-Modus',
  duration_s: 'Dauer (s)',
  P_avg_W: 'Mittlere Leistung (W)',
  E_tot_J: 'Energie (J)',
  energy_j: 'Energie (J)'
}
const label = (i: number) => {
  const name = i < 0 ? 'Gesamt' : props.table.columns[i]
  return Object.prototype.hasOwnProperty.call(labels, name) ? labels[name] : name
}
const numbers = computed(() =>
  props.table.columns.flatMap((name, i) =>
    name !== 'Index' && props.table.rows.some((row) => numeric(row[i]) !== undefined) ? [i] : []
  )
)
const categories = computed(() =>
  props.table.columns.flatMap((_, i) => {
    const values = new Set<string>()
    for (const row of props.table.rows) {
      if (row[i]) values.add(row[i])
      if (values.size > 30) return []
    }
    return values.size ? [i] : []
  })
)
const x = ref(-1),
  y = ref(-1),
  category = ref(-1)
watch(
  () => props.table,
  (table) => {
    const preferred = (list: number[], names: string[]) =>
      list.find((i) => names.includes(table.columns[i])) ?? list.at(0) ?? -1
    y.value = preferred(numbers.value, ['E_tot_J', 'energy_j'])
    x.value = preferred(
      numbers.value.filter((i) => i !== y.value),
      ['duration_s']
    )
    if (x.value < 0) x.value = y.value
    category.value = preferred(
      categories.value.filter((i) => !numbers.value.includes(i)),
      ['hfmode', 'mode']
    )
    custom.value = subset.value = failure.value = ''
    kind.value = 'bar'
  },
  { immediate: true }
)
watch(category, () => {
  subset.value = ''
})
const levels = computed(() =>
  [...new Set(props.table.rows.map((row) => row[category.value]).filter(Boolean))].sort()
)
const grouped = computed(() => kind.value === 'bar' || kind.value === 'box')
const excluded = computed(() =>
  subset.value ? props.table.rows.filter((r) => r[category.value] !== subset.value).length : 0
)
const points = computed(() => {
  const result: Point[] = []
  props.table.rows.forEach((row, index) => {
    const group = category.value < 0 ? 'Gesamt' : row[category.value]
    if ((subset.value && group !== subset.value) || (grouped.value && !group)) return
    const a = kind.value === 'scatter' ? numeric(row[x.value]) : 0,
      b = numeric(row[y.value])
    if (a !== undefined && b !== undefined) result.push({ x: a, y: b, group: group || '—', index })
  })
  return result
})
watch(points, () => {
  cursor.value = 0
})
const invalid = computed(() => props.table.rows.length - excluded.value - points.value.length)
const current = computed(() => points.value[cursor.value])
const valid = computed(() => points.value.length > 0)
const groups = computed(() =>
  groupPoints(points.value).sort((a, b) => b[aggregate.value] - a[aggregate.value])
)
const buckets = computed(() =>
  kind.value === 'histogram' && valid.value ? histogram(points.value, bins.value) : []
)
const summary = computed(() => (valid.value ? describe(points.value.map((p) => p.y)) : null))
function requireSummary() {
  if (!summary.value) throw new Error('No data')
  return summary.value
}
const format = new Intl.NumberFormat('de-DE', { maximumSignificantDigits: 5 })
const fmt = (n: number) =>
  Math.abs(n) >= 1e6 || (Math.abs(n) > 0 && Math.abs(n) < 0.001) ? n.toExponential(2) : format.format(n)
const short = (s: string) => (s.length > 21 ? s.slice(0, 20) + '…' : s)
const cards = computed(() => {
  const s = summary.value
  return s
    ? {
        'Gültig · n': fmt(s.count),
        Summe: fmt(s.sum),
        Mittelwert: fmt(s.mean),
        Median: fmt(s.median),
        'Q1 – Q3': fmt(s.q1) + ' – ' + fmt(s.q3)
      }
    : {}
})
const axis = computed(() =>
  kind.value === 'box' ? label(y.value) : measures[aggregate.value] + ' · ' + label(y.value)
)
const defaultTitle = computed(() =>
  kind.value === 'scatter'
    ? label(y.value) + ' nach ' + label(x.value)
    : kind.value === 'histogram'
      ? 'Verteilung · ' + label(y.value)
      : axis.value + (category.value >= 0 ? ' nach ' + label(category.value) : '')
)
const title = computed(() => custom.value.trim() || defaultTitle.value)
const height = computed(() => (grouped.value ? 131 + 31 * groups.value.length : 380))
function range(lo: number, hi: number): [number, number] {
  const pad = Math.max(0.5, Math.abs(lo) * 0.01)
  return lo === hi ? [lo - pad, hi + pad] : [lo, hi]
}
const xRange = computed(() => {
  const s = kind.value === 'scatter' ? describe(points.value.map((p) => p.x)) : requireSummary()
  return range(s.min, s.max)
})
const yRange = computed(() =>
  kind.value === 'scatter'
    ? range(requireSummary().min, requireSummary().max)
    : range(0, Math.max(...buckets.value.map((b) => b.count)))
)
const ticks = computed(() => {
  const values = groups.value.map((g) => g[aggregate.value])
  const [a, b] =
    kind.value === 'box'
      ? range(requireSummary().min, requireSummary().max)
      : range(Math.min(0, ...values), Math.max(0, ...values))
  return [a, a + (b - a) / 4, (a + b) / 2, a + (3 * (b - a)) / 4, b]
})
function horizontal(v: number) {
  return 185 + (470 * (v - ticks.value[0])) / (ticks.value[4] - ticks.value[0])
}
const scale = (v: number, [lo, hi]: [number, number]) => (v - lo) / (hi - lo)
const px = (v: number) => 85 + 640 * scale(v, xRange.value)
const py = (v: number) => 315 - 240 * scale(v, yRange.value)
const dots = computed(() =>
  points.value.map((p) => 'M' + px(p.x).toFixed(2) + ' ' + py(p.y).toFixed(2) + 'h.01').join('')
)
function pick(event: MouseEvent) {
  if (kind.value !== 'scatter' || !svg.value) return
  const transform = svg.value.getScreenCTM()
  if (!transform) return
  const click = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse())
  let best = 14
  points.value.forEach((p, i) => {
    const delta = Math.hypot(px(p.x) - click.x, py(p.y) - click.y)
    if (delta < best) {
      best = delta
      cursor.value = i
    }
  })
}
function download(blob: Blob, type: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'science-' + kind.value + '.' + type.toLowerCase()
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(a.href)
  }, 1000)
}
async function save(type: string) {
  if (!svg.value) return
  failure.value = ''
  try {
    if (type === 'JSON') {
      const data = {
        title: title.value,
        kind: kind.value,
        scope: props.context,
        rows: props.table.rows.length,
        filteredOut: excluded.value,
        invalid: invalid.value,
        filter: subset.value,
        group: label(category.value),
        measure: label(y.value),
        summary: summary.value,
        ...(grouped.value
          ? { aggregate: kind.value === 'bar' ? aggregate.value : undefined, groups: groups.value }
          : kind.value === 'scatter'
            ? { x: label(x.value), points: points.value.map(({ x, y }) => [x, y]) }
            : { bins: buckets.value })
      }
      download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), type)
      return
    }
    const copy = svg.value.cloneNode(true) as SVGSVGElement
    copy.querySelector('circle')?.remove()
    const blob = new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' })
    if (type === 'SVG') {
      download(blob, type)
      return
    }
    await renderPng(blob)
  } catch {
    failure.value = 'Export fehlgeschlagen. Bitte erneut versuchen.'
  }
}
async function renderPng(blob: Blob) {
  const image = new Image()
  const url = URL.createObjectURL(blob)
  try {
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth * 3
    canvas.height = image.naturalHeight * 3
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas')
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const png = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve)
    })
    if (!png) throw new Error('PNG')
    download(png, 'PNG')
  } finally {
    URL.revokeObjectURL(url)
  }
}
</script>

<style scoped>
.explorer {
  --sea: #12647a;
  --edge: #d7e3e7;
  color: #183748;
  background: white;
  border: 1px solid var(--edge);
  border-radius: 14px;
  padding: clamp(12px, 2vw, 24px);
  font:
    14px/1.45 system-ui,
    sans-serif;
  container-type: inline-size;
}
.top,
.actions,
.tabs,
.inspect {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.top {
  justify-content: space-between;
}
button,
select,
input {
  font: inherit;
  color: #20465a;
  background: white;
  border: 1px solid #c8d9de;
  border-radius: 7px;
  padding: 7px 10px;
  cursor: pointer;
}
button:hover {
  background: #edf7f6;
}
button[aria-pressed='true'],
.actions button:first-child {
  color: white;
  background: var(--sea);
  border-color: var(--sea);
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
.fields,
dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
  gap: 12px;
  margin: 20px 0;
}
label,
dt,
small {
  font-size: 12px;
  color: #496475;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.fields select,
.fields input {
  display: block;
  width: 100%;
  margin-top: 5px;
  font-size: 13px;
  box-sizing: border-box;
}
dl {
  background: #eff6f7;
  padding: 15px;
  border-radius: 9px;
  grid-template-columns: repeat(auto-fit, minmax(104px, 1fr));
}
dd {
  font-size: 18px;
  font-weight: 650;
  margin: 3px 0 0;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.plot {
  overflow: auto;
}
svg {
  display: block;
  width: 100%;
  min-width: 540px;
  height: auto;
  max-width: 1060px;
  margin: auto;
}
.inspect {
  justify-content: space-between;
  margin: 10px 0;
  padding: 10px;
  background: #fff7ed;
  border-radius: 8px;
  font-size: 13px;
}
.inspect input {
  vertical-align: middle;
  accent-color: var(--sea);
}
small {
  display: block;
  margin-top: 12px;
}
</style>
