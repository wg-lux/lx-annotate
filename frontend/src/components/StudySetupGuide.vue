<template>
  <nav class="card shadow-sm mb-3 study-setup-guide" aria-label="Studienaufbau" data-test="study-setup-guide">
    <div class="card-body">
      <ol class="study-steps list-unstyled d-flex flex-wrap gap-2 mb-2">
        <li
          v-for="step in steps"
          :key="step.key"
          class="study-step"
          :class="`study-step-${step.status}`"
          :aria-current="step.status === 'current' ? 'step' : undefined"
          :data-test="`study-step-${step.key}`"
        >
          <a :href="`#study-step-${step.key}`" class="text-reset text-decoration-none">
            <span class="fw-semibold">{{ step.number }}. {{ step.label }}</span>
            <span class="visually-hidden">: {{ status_label[step.status] }}</span>
            <span class="d-block small">{{ step.hint }}</span>
          </a>
        </li>
      </ol>
      <p class="mb-0" role="status" data-test="study-next-action">
        <strong>Nächster Schritt:</strong> {{ nextAction }}
      </p>
      <a href="#study-cohort-terminology" class="small">Terminologie für die Kohortenfilter wählen</a>
      <details class="small mt-1">
        <summary>Wie komme ich vom Paket zu strukturierten Daten?</summary>
        <ol class="mb-1">
          <li>Vorhandenes Paket unter <a href="/einstellungen">Einstellungen → Terminologie</a>
            auswählen oder importieren. Für neue Begriffe den
            <a href="https://wg-lux.github.io/lx-terminology-editor/" target="_blank" rel="noopener noreferrer">Terminologie-Editor</a>
            öffnen. Dort nur Definitionen verwenden, keine Patientendaten.</li>
          <li>In Schritt 2 die Paketversion ins Protokoll übernehmen. Filter allein legen keine
            Version fest. Einschlusskriterien bestimmen, welche Befunde erforderlich sind.</li>
          <li>Untersuchung wählen und unter „Strukturierte Befunde“ passende Begriffe prüfen.
            Im Bericht den Katalogbefund hinzufügen und die Klassifikationen ausfüllen.
            Die Suche allein speichert keinen Befund.</li>
          <li>Neue Kohorte vor dem Speichern in der Vorschau prüfen. Bei einer gespeicherten
            Kohorte zuerst Änderungen speichern, dann die Vorschau aktualisieren.</li>
        </ol>
      </details>
    </div>
  </nav>
</template>

<script setup lang="ts">
import type { StepStatus, StudyStep } from '@/views/studies/studySetupGuide'

defineProps<{ steps: StudyStep[]; nextAction: string }>()

const status_label: Record<StepStatus, string> = {
  done: 'erledigt',
  current: 'jetzt bearbeiten',
  open: 'offen',
  optional: 'optional',
  blocked: 'noch nicht möglich'
}
</script>

<style scoped>
.study-setup-guide:not(:has(details[open])) {
  position: sticky;
  top: 0;
  z-index: 2;
}

.study-step {
  flex: 1 1 10rem;
  border-left: 4px solid var(--bs-secondary, #6c757d);
  padding: 0.25rem 0.5rem;
  background: var(--bs-light, #f8f9fa);
}

.study-step-done {
  border-left-color: var(--bs-success, #198754);
}

.study-step-current {
  border-left-color: var(--bs-primary, #0d6efd);
}

.study-step-open {
  border-left-color: var(--bs-warning, #ffc107);
}

.study-step-blocked {
  opacity: 0.7;
}

@media (max-width: 767.98px) {
  .study-setup-guide:not(:has(details[open])) {
    position: static;
  }
}
</style>
