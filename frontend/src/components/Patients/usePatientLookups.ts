import { computed } from 'vue'
import { usePatientStore } from '@/stores/patientStore'
import { useStudySelectionStore } from '@/stores/studySelectionStore'
import type { PatientFormData } from '@/types/patient'

export function usePatientLookups() {
  const selection = useStudySelectionStore()
  const store = usePatientStore()
  const current = computed(() => store.genderCohort === (selection.study?.id ?? null))
  const genders = computed(() => current.value ? store.genders : [])
  const centers = computed(() => store.centers)

  async function loadLookupData() {
    const results = await Promise.all([
      genders.value.length || store.fetchGenders(),
      centers.value.length || store.fetchCenters()
    ])
    if (results.includes(false)) throw new Error(store.error || 'Auswahllisten konnten nicht geladen werden.')
  }

  function lookupErrors(form: PatientFormData) {
    return {
      ...(form.gender && !genders.value.some(row => row.name === form.gender)
        ? { gender: 'Bitte ein verfügbares Geschlecht auswählen oder die Angabe entfernen.' } : {}),
      ...(form.centerKey && !centers.value.some(row => row.centerKey === form.centerKey)
        ? { center: 'Bitte ein verfügbares Zentrum auswählen oder die Zuordnung entfernen.' } : {})
    }
  }

  return { genders, centers, lookupErrors, loadLookupData }
}
