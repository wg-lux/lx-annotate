<template>
  <div class="report-builder d-flex flex-column gap-3">
    <nav
      class="report-builder-stages card shadow-sm"
      aria-label="Bericht aufbauen"
      data-testid="report-builder-stages"
    >
      <ol class="report-builder-stage-list">
        <li
          v-for="(stage, index) in stages"
          :key="stage.label"
          class="report-builder-stage-item"
        >
          <RouterLink
            v-if="!stage.disabled"
            :to="stage.target"
            class="report-builder-stage"
            :class="{ 'is-current': index === currentIndex }"
            :aria-current="index === currentIndex ? 'step' : undefined"
            data-testid="report-builder-stage"
          >
            <span class="report-builder-stage-index">{{ index + 1 }}</span>
            <span class="report-builder-stage-copy">
              <span class="report-builder-stage-label">{{ stage.label }}</span>
              <small class="report-builder-stage-status">{{ stage.status }}</small>
            </span>
          </RouterLink>
          <span
            v-else
            class="report-builder-stage is-disabled"
            aria-disabled="true"
            data-testid="report-builder-stage"
          >
            <span class="report-builder-stage-index">{{ index + 1 }}</span>
            <span class="report-builder-stage-copy">
              <span class="report-builder-stage-label">{{ stage.label }}</span>
              <small class="report-builder-stage-status">{{ stage.status }}</small>
            </span>
          </span>
        </li>
      </ol>
    </nav>

    <RouterView />

    <div
      v-if="previousStage && !previousStage.disabled"
      class="report-builder-footer"
      data-testid="report-builder-footer"
    >
      <RouterLink
        :to="previousStage.target"
        class="btn btn-outline-secondary"
        data-testid="report-builder-previous"
      >
        ← Zurück: {{ previousStage.label }}
      </RouterLink>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import { useReportBuilderContext } from './reportBuilderContext'

// The shell owns stage availability (case, examination, verified template); this page
// only presents the stages of one report as a guided sequence.
const { stages } = useReportBuilderContext()
const route = useRoute()

const currentIndex = computed(() => stages.value.findIndex((stage) => stage.path === route.path))
const previousStage = computed(() =>
  currentIndex.value > 0 ? stages.value[currentIndex.value - 1] : null
)
</script>

<style scoped>
.report-builder-stage-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: 0.5rem;
  margin: 0;
  padding: 0.75rem;
  list-style: none;
}

.report-builder-stage {
  display: flex;
  gap: 0.5rem;
  align-items: center;
  height: 100%;
  padding: 0.5rem 0.65rem;
  border: 1px solid #d9e0ea;
  border-radius: 8px;
  color: #34445a;
  background: #fff;
  text-decoration: none;
}

.report-builder-stage:hover:not(.is-disabled) {
  border-color: #315a94;
}

.report-builder-stage.is-current {
  border-color: #315a94;
  color: #fff;
  background: #315a94;
}

.report-builder-stage.is-disabled {
  color: #8592a3;
  background: #f5f7fa;
  cursor: not-allowed;
}

.report-builder-stage-index {
  display: inline-flex;
  flex: 0 0 1.6rem;
  width: 1.6rem;
  height: 1.6rem;
  align-items: center;
  justify-content: center;
  border: 1px solid currentcolor;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 700;
}

.report-builder-stage-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.report-builder-stage-label {
  font-weight: 600;
  line-height: 1.2;
}

.report-builder-stage-status {
  opacity: 0.8;
  font-size: 0.72rem;
}

.report-builder-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  align-items: center;
  justify-content: space-between;
}
</style>
