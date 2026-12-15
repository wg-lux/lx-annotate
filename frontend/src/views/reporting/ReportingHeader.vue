<template>
  <header
    class="d-flex flex-wrap gap-3 align-items-center bg-white border-bottom py-2 mb-3"
    data-testid="primary-context-summary"
  >
    <div class="me-auto">
      <strong>{{ patient }}</strong> · <span>Geburtsdatum {{ birthDate }}</span>
      <div class="small">{{ examination }}</div>
    </div>
    <span
      role="status"
      data-testid="draft-status"
      :class="{ 'text-danger': failed }"
      >{{ saveState }}</span
    >
    <RouterLink
      v-if="next && !next.disabled"
      class="btn btn-primary"
      :to="next.target"
      >Weiter zu „{{ next.label }}“</RouterLink
    >
    <small v-else-if="next">{{ next.label }} · {{ next.status }}</small>
  </header>
</template>
<script setup lang="ts">
import { RouterLink } from 'vue-router'
import type { ReportBuilderStage } from './reportBuilderContext'
defineProps<{
  patient: string
  birthDate: string
  examination: string
  saveState: string
  failed: boolean
  next?: ReportBuilderStage
}>()
</script>
<style scoped>
header {
  position: sticky;
  top: 0;
  z-index: 20;
  padding-inline: 1rem;
  border-radius: 0.5rem;
}
</style>
