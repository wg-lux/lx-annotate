<template>
  <div
    :id="`${inputId}-drop`"
    class="file-drop rounded border p-3 mb-3"
    :class="{ 'border-primary file-drop-active': dragging && !unavailable }"
    @dragover.prevent="dragging = true"
    @dragleave="leave"
    @drop.prevent.stop="drop"
  >
    <div class="mb-2">{{ label }}</div>
    <p class="small text-muted mb-2">
      {{ allowFolders ? 'Dateien oder Ordner hier ablegen.' : 'Datei hier ablegen.' }}
    </p>
    <div class="d-flex flex-wrap gap-2 align-items-center">
      <input
        :id="inputId"
        class="visually-hidden"
        type="file"
        :accept="accept"
        :aria-label="label"
        :multiple="multiple"
        :disabled="unavailable"
        @change="choose"
      />
      <label
        :for="inputId"
        class="btn btn-sm btn-outline-primary mb-0"
        :class="{ disabled: unavailable }"
        >{{ multiple ? 'Dateien auswählen' : 'Datei auswählen' }}</label
      >
      <template v-if="allowFolders">
        <input
          ref="folderInput"
          type="file"
          hidden
          multiple
          webkitdirectory
          :disabled="unavailable"
          @change="choose"
        />
        <button
          type="button"
          class="btn btn-sm btn-outline-primary mb-0"
          :disabled="unavailable"
          @click="folderInput?.click()"
        >
          Ordner auswählen
        </button>
      </template>
    </div>
    <p
      v-if="reading"
      role="status"
      class="small mt-2 mb-0"
    >
      Ordner wird gelesen …
    </p>
    <p
      v-else-if="selectedFiles.length"
      aria-live="polite"
      class="small text-break mt-2 mb-0"
    >
      {{
        selectedFiles.length === 1
          ? selectedFiles[0]?.name
          : `${selectedFiles.length} Dateien ausgewählt`
      }}
    </p>
    <p
      v-if="error"
      role="alert"
      class="small text-danger mt-2 mb-0"
    >
      {{ error }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

const props = defineProps<{
  inputId: string
  label: string
  accept: string
  selectedFiles: readonly File[]
  disabled?: boolean
  multiple?: boolean
  allowFolders?: boolean
}>()
const emit = defineEmits<{ selected: [files: File[]] }>()
const folderInput = ref<HTMLInputElement | null>(null)
const dragging = ref(false)
const reading = ref(false)
const error = ref('')
const unavailable = computed(() => props.disabled || reading.value)

function leave(event: DragEvent) {
  const target = event.currentTarget
  if (
    target instanceof HTMLElement &&
    event.relatedTarget instanceof Node &&
    target.contains(event.relatedTarget)
  )
    return
  dragging.value = false
}

function select(files: File[]) {
  if (!files.length) {
    error.value = 'Keine Dateien gefunden.'
  } else if (!props.multiple && files.length !== 1) {
    error.value = 'Bitte genau eine Datei ablegen.'
  } else if (
    !props.multiple &&
    files.some(
      (file) =>
        !props.accept.split(',').some((extension) => file.name.toLowerCase().endsWith(extension))
    )
  ) {
    error.value = 'Dieses Dateiformat wird hier nicht unterstützt.'
  } else {
    emit('selected', files)
    return
  }
  emit('selected', [])
}

function choose(event: Event) {
  const input = event.target
  if (unavailable.value || !(input instanceof HTMLInputElement)) return
  error.value = ''
  select(Array.from(input.files ?? []))
  input.value = ''
}

async function appendEntry(entry: FileSystemEntry, files: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      ;(entry as FileSystemFileEntry).file(resolve, reject)
    })
    files.push(file)
  } else {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const readBatch = () =>
      new Promise<FileSystemEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject)
      })
    for (let children = await readBatch(); children.length; children = await readBatch()) {
      for (const child of children) await appendEntry(child, files)
    }
  }
}

async function drop(event: DragEvent) {
  dragging.value = false
  if (unavailable.value || !event.dataTransfer) return
  error.value = ''
  const droppedFiles = Array.from(event.dataTransfer.files)
  const entries = Array.from(event.dataTransfer.items)
    .filter((item) => item.kind === 'file')
    .map((item) => ({
      entry: (item as Partial<DataTransferItem>).webkitGetAsEntry?.(),
      file: item.getAsFile()
    }))
  if (!entries.some(({ entry }) => entry?.isDirectory)) {
    select(droppedFiles)
    return
  }
  emit('selected', [])
  if (!props.allowFolders) {
    error.value = 'Bitte eine Datei aus dem Ordner auswählen.'
    return
  }
  reading.value = true
  try {
    const files: File[] = []
    for (const { entry, file } of entries) {
      if (entry) await appendEntry(entry, files)
      else if (file) files.push(file)
    }
    select(files)
  } catch {
    error.value = 'Der Ordner konnte nicht gelesen werden. Bitte erneut auswählen.'
  } finally {
    reading.value = false
  }
}
</script>

<style scoped>
.file-drop {
  border-style: dashed !important;
}

.file-drop-active {
  background: var(--bs-primary-bg-subtle, #eef4ff);
}

input:focus-visible + label {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
</style>
