<template>
  <main class="science">
    <header>
      <div>
        <div class="eyebrow">DATENANALYSE &nbsp; / &nbsp; EXPORT</div>
        <h1>Wissenschaftliche Exporte</h1>
        <p>Tabellen lokal auswerten, Messwerte vergleichen und Abbildungen speichern.</p>
      </div>
      <label class="picker"
        >{{ table ? 'Tabelle wechseln' : 'Tabelle öffnen' }}
        <input
          type="file"
          accept=".csv,.tsv,.json"
          @change="load"
        />
      </label>
    </header>
    <p
      v-if="error"
      role="alert"
    >
      {{ error }}
    </p>
    <p
      v-if="loading"
      role="status"
    >
      Daten werden geprüft …
    </p>
    <section v-else-if="table">
      <div class="status">
        <strong
          >{{ table.rows.length.toLocaleString('de-DE') }} Zeilen · {{ table.columns.length }} Spalten</strong
        >
        <span>{{
          table.columns.includes('E_tot_J') ? 'Aktivierungsprotokoll · ohne Videozuordnung' : 'Lokale Tabelle'
        }}</span>
        <button
          type="button"
          @click="table = null"
        >
          Daten schließen
        </button>
      </div>
      <ScientificExplorer
        :table="table"
        context="Lokale Tabelle"
      />
    </section>
    <section
      v-else
      class="intro"
    >
      <svg
        width="102"
        height="62"
        viewBox="0 0 102 62"
        aria-hidden="true"
      >
        <path
          stroke="#b7cfd5"
          d="M1 59H101M1 32H101M1 5H101"
        />
        <path
          stroke="#166d82"
          stroke-width="12"
          d="M12 59V41M35 59V15M58 59V27M81 59V5"
        />
        <path
          d="M12 30L35 36L58 8L81 17"
          stroke="#b44911"
          stroke-width="2"
          fill="none"
        />
      </svg>
      <h2>Welche Daten möchten Sie untersuchen?</h2>
      <p>
        Öffnen Sie eine CSV- oder TSV-Datei mit Spaltennamen, ein JSON-Array mit einheitlichen Zeilen oder die
        Modustabelle aus analysis.json.
      </p>
      <p>
        Für Balken und Boxplots stehen Gruppen mit bis zu 30 Ausprägungen zur Verfügung. Streudiagramme zeigen
        Wertepaare, Histogramme die Verteilung eines Messwerts.
      </p>
      <small>UTF-8 · 16 MiB · maximal 100.000 Zeilen und 128 Spalten</small>
    </section>
    <footer>
      Die Daten bleiben im Browser. Nur freigegebene Tabellen verwenden. Vor der Weitergabe Beschriftungen,
      kleine Gruppen und Einzelwerte prüfen. SVG und PNG enthalten die Abbildung, JSON enthält die
      dargestellten Werte. Für den Videoabgleich öffnen Sie die elektrischen Messdaten in der Videoannotation.
    </footer>
  </main>
</template>
<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import ScientificExplorer from '@/components/Export/ScientificExplorer.vue'
import { readTable, maxBytes, type Table } from '@/components/Export/science'
const props = defineProps<{ initialTable?: Table }>()
const table = shallowRef<Table | null>(props.initialTable ?? null)
const loading = ref(false)
const error = ref('')
let revision = 0
async function load(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  input.value = ''
  const version = ++revision
  loading.value = true
  error.value = ''
  table.value = null
  try {
    if (file.size > maxBytes) throw new Error('Size')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (version === revision) table.value = readTable(text, file.name.split('.').pop()?.toLowerCase() ?? '')
  } catch {
    if (version === revision)
      error.value = 'Tabelle konnte nicht gelesen werden. Dateigröße, Format, UTF-8 und Spalten prüfen.'
  } finally {
    if (version === revision) loading.value = false
  }
}
</script>
<style scoped>
.science {
  font:
    15px/1.55 system-ui,
    sans-serif;
  max-width: 1190px;
  padding: clamp(14px, 3vw, 40px);
  margin: auto;
  color: #183748;
  box-sizing: border-box;
}
header,
.status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 15px;
}
header {
  margin-bottom: 26px;
}
.eyebrow {
  font-size: 11px;
  letter-spacing: 1.75px;
  font-weight: 750;
  color: #12647a;
}
h1 {
  font-size: clamp(25px, 3vw, 36px);
  margin: 7px 0;
  letter-spacing: -0.03em;
  color: #183748;
}
p {
  margin: 0;
  color: #526b7a;
  font-size: 14px;
}
.picker {
  position: relative;
  padding: 11px 20px;
  font-weight: 600;
  background: #12647a;
  color: white;
  border-radius: 9px;
  overflow: hidden;
  font-size: 14px;
}
.picker:focus-within {
  outline: 3px solid #cb651c;
}
.picker input {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  cursor: pointer;
}
.status {
  justify-content: start;
  padding: 12px 0;
  font-size: 13px;
  color: #48616f;
}
.status button {
  margin-left: auto;
  background: none;
  border: none;
  color: #11657b;
  text-decoration: underline;
  cursor: pointer;
}
.intro {
  text-align: center;
  background: white;
  border: 1px dashed #91b5bd;
  border-radius: 18px;
  padding: 65px 22px;
}
.intro p {
  max-width: 570px;
  margin: 12px auto;
}
h2 {
  font-size: 20px;
  margin-top: 15px;
}
footer,
small {
  font-size: 12px;
  color: #526b7a;
}
footer {
  margin-top: 18px;
  max-width: 820px;
}
[role='alert'] {
  color: #a0390f;
}
</style>
