<template>
  <form
    class="border rounded p-3 mb-3"
    @submit.prevent="submit"
  >
    <h5>Dateien hochladen</h5>
    <p class="small text-muted">
      Videos und PDF-Berichte werden auf diesem Server importiert und anonymisiert. Danach können
      Sie die Anonymisierung prüfen und Annotationen bearbeiten. Maximal 1 GiB pro Datei.
    </p>
    <p class="small">
      Excel- und CSV-Dateien importieren Sie in
      <RouterLink to="/studies">Registerstudien über den Tabellenimport</RouterLink>. Dort können
      Sie auch Berichte nach Studienkriterien auswerten und Befundvorschläge bestätigen.
    </p>
    <label for="upload-center">Zentrum (center_key)</label>
    <input
      id="upload-center"
      v-model="centerKey"
      class="form-control mb-2"
      required
      :disabled="busy"
    />
    <label for="upload-files">Videos oder PDF-Berichte</label>
    <input
      id="upload-files"
      class="form-control mb-2"
      type="file"
      multiple
      accept=".pdf,.mp4,.m4v,.avi,.mov,.qt,.wmv"
      :disabled="busy"
      @change="selectFiles"
    />
    <button
      class="btn btn-primary"
      type="submit"
      :disabled="busy || !files.length || !centerKey.trim()"
    >
      {{ busy ? 'Upload läuft…' : 'Hochladen' }}
    </button>
    <p
      v-if="error"
      role="alert"
      class="text-danger"
    >
      {{ error }}
    </p>
    <ul
      aria-live="polite"
      class="mb-0"
    >
      <li
        v-for="item in results"
        :key="item.name"
      >
        {{ item.name }}: {{ item.message }}
      </li>
    </ul>
  </form>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { uploadFiles } from '@/api/upload'

const emit = defineEmits<{ accepted: [] }>()
const centerKey = ref('')
const files = ref<File[]>([])
const busy = ref(false)
const error = ref('')
const results = ref<{ name: string; message: string }[]>([])

function selectFiles(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  files.value = Array.from(input.files ?? [])
  results.value = []
  error.value = ''
}

async function submit() {
  if (busy.value || !files.value.length || !centerKey.value.trim()) return
  error.value = ''
  if (
    files.value.some(
      (file) =>
        !file.size || file.size > 1024 ** 3 || !/\.(pdf|mp4|m4v|avi|mov|qt|wmv)$/i.test(file.name)
    )
  ) {
    error.value = 'Bitte nur nicht leere Videos oder PDF-Berichte bis 1 GiB auswählen.'
    return
  }
  busy.value = true
  results.value = []
  const pending = [...files.value]
  try {
    for (const file of pending) {
      try {
        await uploadFiles([file], {
          centerKey: centerKey.value.trim(),
          sourceSystem: 'lx-annotate-browser'
        })
        files.value = files.value.filter((candidate) => candidate !== file)
        results.value.push({
          name: file.name,
          message: 'Angenommen. Verarbeitung und Validierung in der Übersicht verfolgen.'
        })
        emit('accepted')
      } catch {
        results.value.push({
          name: file.name,
          message:
            'Upload fehlgeschlagen. Zentrum, Berechtigung und Verbindung prüfen; anschließend erneut versuchen.'
        })
      }
    }
  } finally {
    busy.value = false
  }
}
</script>
