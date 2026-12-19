<script setup lang="ts">
defineProps<{
  identityLabel: string
  renderedText: string
}>()

const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <div
    class="d-flex align-items-start gap-2 small bg-light border rounded px-2 py-1 mb-2"
    data-testid="historical-report-read-only"
  >
    <details class="flex-grow-1 text-break">
      <summary>Historischer Bericht (nur lesbar)</summary>
      <div class="text-muted">{{ identityLabel }}</div>
      <textarea
        class="form-control form-control-sm mt-1"
        rows="4"
        readonly
        :value="renderedText"
        aria-label="Historischer Berichtstext"
      />
    </details>
    <button
      type="button"
      class="btn-close"
      aria-label="Historischen Bericht schließen"
      data-testid="close-historical-report"
      @click="emit('close')"
    />
  </div>
</template>
