<template>
  <div
    class="alert alert-warning py-2"
    role="status"
    data-test="source-deselected-notice"
  >
    Diese Quelle ist nicht gewählt, aber folgende Einstellungen wirken weiterhin:
    {{ settings.join(', ') }}.
    <button
      v-if="resettable"
      type="button"
      class="btn btn-link btn-sm p-0 align-baseline"
      data-test="source-reset"
      @click="emit('reset')"
    >
      Filter dieser Quelle zurücksetzen
    </button>
    <span v-else>Diese Einstellungen werden außerhalb dieses Formulars gepflegt.</span>
  </div>
</template>

<script setup lang="ts">
defineProps<{ settings: string[]; resettable?: boolean }>()
const emit = defineEmits<{ reset: [] }>()
</script>
