<template>
  <p
    v-if="failed"
    role="alert"
  >
    Streamlit konnte nicht geladen werden.
    <button
      type="button"
      class="btn btn-link"
      @click="restart"
    >
      Erneut versuchen
    </button>
  </p>
  <p
    v-else-if="!ready"
    role="status"
  >
    Auswertung wird angezeigt …
  </p>
  <iframe
    ref="frame"
    :key="attempt"
    src="/analytics/?embed=true"
    :title="title"
    class="analytics-frame"
    @lx-analytics-request="sendReport"
  />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'

const props = defineProps<{ title: string; report: object; view: 'dashboard' | 'study' }>()
const frame = ref<HTMLIFrameElement | null>(null)
const attempt = ref(0)
const ready = ref(false)
const failed = ref(false)
let timeout: ReturnType<typeof setTimeout>

function startTimer() {
  clearTimeout(timeout)
  ready.value = false
  failed.value = false
  timeout = setTimeout(() => {
    failed.value = true
  }, 30_000)
}

function restart() {
  attempt.value++
  startTimer()
}

function sendReport(event: Event) {
  // Only the same-origin embedded document can access its frameElement.
  const receive = (event as CustomEvent<(payload: object) => void>).detail
  if (typeof receive !== 'function') return
  receive({ view: props.view, report: toRaw(props.report) })
  clearTimeout(timeout)
  ready.value = true
  failed.value = false
}

watch(
  () => props.report,
  () => {
    frame.value?.dispatchEvent(new Event('lx-analytics-update'))
  }
)
onMounted(startTimer)
onBeforeUnmount(() => {
  clearTimeout(timeout)
})
</script>

<style scoped>
.analytics-frame {
  width: 100%;
  height: 78vh;
  min-height: 28rem;
  border: 0;
}
</style>
