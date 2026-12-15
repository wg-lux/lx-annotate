<template>
  <form
    class="border rounded p-3 mb-3"
    @submit.prevent="submit"
  >
    <h2 class="h5">{{ allowFolders ? 'Rohvideos zur Anonymisierung' : 'Dateien hochladen' }}</h2>
    <p
      v-if="allowFolders"
      class="small text-muted"
    >
      Rohvideos und PDF-Berichte werden wie in der Anonymisierungsübersicht zur Verarbeitung
      eingereiht. Sie können einzelne Dateien oder einen Ordner ablegen. Maximal 1 GiB pro Datei.
    </p>
    <p
      v-else
      class="small text-muted"
    >
      Videos und PDF-Berichte werden auf diesem Server importiert und anonymisiert. Danach können
      Sie die Anonymisierung prüfen und Annotationen bearbeiten. Maximal 1 GiB pro Datei.
    </p>
    <p
      v-if="!allowFolders"
      class="small"
    >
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
    <FileDropInput
      input-id="upload-files"
      :label="allowFolders ? 'Rohvideos oder PDF-Berichte' : 'Videos oder PDF-Berichte'"
      multiple
      :allow-folders="allowFolders"
      accept=".pdf,.mp4,.m4v,.avi,.mov,.qt,.wmv"
      :disabled="busy"
      :selected-files="files"
      @selected="selectFiles"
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
        v-for="(item, index) in results"
        :key="index"
      >
        {{ item.name }}: {{ item.message }}
      </li>
    </ul>
    <RouterLink
      v-if="allowFolders"
      to="/anonymisierung/uebersicht"
      class="small"
    >
      Importstatus in der Anonymisierungsübersicht verfolgen
    </RouterLink>
  </form>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { uploadFiles } from '@/api/upload'
import FileDropInput from '@/components/FileDropInput.vue'

defineProps<{ allowFolders?: boolean }>()
const emit = defineEmits<{ accepted: [] }>()
const centerKey = ref('')
const files = ref<File[]>([])
const busy = ref(false)
const error = ref('')
const results = ref<{ name: string; message: string }[]>([])

function selectFiles(selection: File[]) {
  if (busy.value) return
  results.value = []
  error.value = ''
  if (
    selection.some(
      (file) => file.name.toLowerCase() === 'export_manifest.json' || /\.zip$/i.test(file.name)
    )
  ) {
    files.value = []
    error.value =
      'Vollexporte bitte als ZIP unter „Vollexport mit Videos und Annotationen“ auf der Importseite ablegen.'
    return
  }
  files.value = selection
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
