<template>
  <main class="container-fluid py-4">
    <RouterLink to="/administration">Zur Administration</RouterLink>
    <h1 class="h3 mt-2">Medienwiederherstellung</h1>
    <p
      v-if="!store.canRead"
      role="alert"
      class="alert alert-warning"
    >
      Für diese Ansicht fehlt die Wartungsberechtigung.
    </p>
    <template v-else>
      <p
        v-if="store.error"
        role="alert"
        class="alert alert-warning"
      >
        {{ store.error }}
      </p>
      <form
        v-if="store.canWrite"
        class="card p-3 mb-3"
        @submit.prevent="start"
      >
        <label
          for="recovery-video-ids"
          class="form-label"
          >Video-IDs</label
        >
        <input
          id="recovery-video-ids"
          v-model="videoIdInput"
          class="form-control mb-2"
          placeholder="z. B. 47, 58"
          aria-describedby="recovery-video-id-help"
          :disabled="store.pending"
        />
        <p
          id="recovery-video-id-help"
          class="form-text"
        >
          Trennen Sie mehrere IDs durch Kommas. Ohne IDs werden alle Videos im zugelassenen Bereich
          geprüft.
        </p>
        <p
          v-if="inputError"
          role="alert"
          class="text-danger"
        >
          {{ inputError }}
        </p>
        <div>
          <button
            class="btn btn-primary mb-0"
            :disabled="store.pending"
          >
            Prüfung starten
          </button>
        </div>
      </form>

      <MediaRecoveryRunList
        :runs="store.runs"
        :pending="store.pending"
        @select="store.selectRun"
      />
      <MediaRecoveryRunDetail
        v-if="store.run"
        :run="store.run"
        :choices="choices"
        :can-decide="canDecide"
        :can-cancel="Boolean(canCancel)"
        :can-retry="store.canWrite"
        :can-review="Boolean(selectedActions.length && !hasUnreviewableDecisions)"
        :review-open="confirmation !== null"
        :pending="store.pending"
        @choose="
          (id, action) => {
            choices[id] = action
          }
        "
        @retry="(id) => store.start([id])"
        @cancel="store.cancel"
        @review="openConfirmation"
      />

      <section
        v-if="confirmation"
        class="card border-warning p-3 mt-3"
        role="dialog"
        aria-labelledby="recovery-confirmation"
        @keydown.esc="confirmation = null"
      >
        <h2
          id="recovery-confirmation"
          class="h5"
        >
          Ausgewählte Maßnahmen bestätigen
        </h2>
        <ul>
          <li
            v-for="{ item, option } in confirmation.actions"
            :key="item.id"
          >
            {{ confirmationLabels[item.videoId] ?? media_file_name(null, 'video', item.videoId) }}
            · {{ actionLabels[option.action] }}
            <ul>
              <li
                v-for="consequence in option.consequences"
                :key="consequence"
              >
                {{ consequenceLabels[consequence] ?? 'Die Folge ist in dieser Version unbekannt.' }}
              </li>
            </ul>
          </li>
        </ul>
        <div class="d-flex gap-2">
          <button
            type="button"
            class="btn btn-outline-secondary mb-0"
            @click="confirmation = null"
          >
            Abbrechen
          </button>
          <button
            type="button"
            class="btn btn-warning mb-0"
            :disabled="store.pending || unknownConsequences || checkingLabels"
            @click="confirmApply"
          >
            Maßnahmen anwenden
          </button>
        </div>
      </section>
    </template>
  </main>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  mediaRecoveryApi,
  type RecoveryAction,
  type RecoveryItem,
  type RecoveryRun,
  type RecoveryRunStatus
} from '@/api/mediaRecoveryApi'
import { usePolling } from '@/composables/usePolling'
import { useMediaRecoveryStore } from '@/stores/mediaRecoveryStore'
import { media_file_name } from '@/utils/patientIdentity'
import MediaRecoveryRunList from '@/components/MediaRecovery/MediaRecoveryRunList.vue'
import MediaRecoveryRunDetail from '@/components/MediaRecovery/MediaRecoveryRunDetail.vue'
import {
  actionLabels,
  consequenceLabels
} from '@/components/MediaRecovery/mediaRecoveryPresentation'

const cancellable = new Set<RecoveryRunStatus>([
  'planning_queued',
  'planning',
  'awaiting_decision',
  'apply_queued'
])
const store = useMediaRecoveryStore()
const route = useRoute()
const videoIdInput = ref(typeof route.query.video === 'string' ? route.query.video : '')
const inputError = ref('')
const choices = ref<Partial<Record<string, RecoveryAction>>>({})
type SelectedAction = { item: RecoveryItem; option: RecoveryItem['options'][number] }
const confirmation = ref<{ run: RecoveryRun; actions: SelectedAction[] } | null>(null)
const confirmationLabels = ref<Partial<Record<number, string>>>({})
const checkingLabels = ref(false)

const canDecide = computed(
  () => store.canWrite && store.run?.status === 'awaiting_decision' && Boolean(store.run.planDigest)
)
const canCancel = computed(() => store.canWrite && store.run && cancellable.has(store.run.status))
const selectedActions = computed<SelectedAction[]>(() =>
  (store.run?.items ?? []).flatMap((item) => {
    const selected = choices.value[item.id] ?? item.decision
    const option = item.options.find(
      ({ action }) => action === selected && Object.prototype.hasOwnProperty.call(actionLabels, action)
    )
    return option ? [{ item, option }] : []
  })
)
const hasUnreviewableDecisions = computed(() =>
  (store.run?.items ?? []).some(
    (item) =>
      Boolean(item.decision) && !selectedActions.value.some((entry) => entry.item.id === item.id)
  )
)
const unknownConsequences = computed(
  () =>
    confirmation.value?.actions.some(({ option }) =>
      option.consequences.some(
        (consequence) => !Object.prototype.hasOwnProperty.call(consequenceLabels, consequence)
      )
    ) ?? false
)

watch(
  [
    () => store.run?.id,
    () => store.run?.planDigest,
    () => store.run?.status,
    () => store.run?.stateVersion
  ],
  () => {
    choices.value = Object.fromEntries(
      (store.run?.items ?? []).flatMap(({ id, decision }) => (decision ? [[id, decision]] : []))
    )
    confirmation.value = null
  }
)

async function start(): Promise<void> {
  const tokens = videoIdInput.value
    .trim()
    .split(',')
    .map((token) => token.trim())
  const ids = videoIdInput.value.trim() ? tokens.map(Number) : []
  if (
    (ids.length > 0 && tokens.some((token) => !/^[1-9]\d*$/.test(token))) ||
    ids.some((id) => !Number.isSafeInteger(id))
  ) {
    inputError.value = 'Geben Sie eine durch Kommas getrennte Liste gültiger Video-IDs ein.'
    return
  }
  inputError.value = ''
  await store.start([...new Set(ids)])
}

function openConfirmation(): void {
  if (store.run && canDecide.value && selectedActions.value.length) {
    confirmation.value = { run: store.run, actions: selectedActions.value }
  }
}

watch(confirmation, async (reviewed, _prior, onCleanup) => {
  confirmationLabels.value = {}
  checkingLabels.value = false
  if (!reviewed) return
  const controller = new AbortController()
  const { signal } = controller
  onCleanup(() => {
    controller.abort()
  })
  const deletionIds = Array.from(
    new Set(
      reviewed.actions
        .filter(({ option }) => option.action === 'delete_record')
        .map(({ item }) => item.videoId)
    )
  )
  checkingLabels.value = deletionIds.length > 0
  for (let offset = 0; !signal.aborted && offset < deletionIds.length; offset += 5) {
    await Promise.all(
      deletionIds.slice(offset, offset + 5).map(async (videoId) => {
        const label = await mediaRecoveryApi.localVideoDeletionLabel(videoId, undefined, signal)
        if (!signal.aborted) confirmationLabels.value[videoId] = label
      })
    )
  }
  if (!signal.aborted) checkingLabels.value = false
})

async function confirmApply(): Promise<void> {
  const reviewed = confirmation.value
  if (
    !reviewed ||
    checkingLabels.value ||
    unknownConsequences.value ||
    reviewed.run.stateVersion !== store.run?.stateVersion
  ) {
    confirmation.value = null
    return
  }
  confirmation.value = null
  await store.apply(
    reviewed.run,
    reviewed.actions.flatMap(({ item, option }) =>
      item.decision === option.action ? [] : [{ item_id: item.id, action: option.action }]
    )
  )
}

usePolling({ task: store.refresh, onError: store.showError, intervalMs: 5000 })
</script>
