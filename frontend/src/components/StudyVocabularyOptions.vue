<template>
  <option
    v-for="choice in options"
    :key="choice.value"
    :value="asBoolean ? choice.value === 'true' : choice.value"
  >
    {{ choice.label }}
  </option>
</template>

<script setup lang="ts">
defineProps<{
  options: readonly { value: string; label: string }[]
  asBoolean?: boolean
}>()
</script>
