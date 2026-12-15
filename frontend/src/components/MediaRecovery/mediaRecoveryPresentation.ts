import type {
  RecoveryAction,
  RecoveryItem,
  RecoveryItemStatus,
  RecoveryRunStatus
} from '@/api/mediaRecoveryApi'

const disasterRecoveryRunbook =
  'https://github.com/wg-lux/lx-annotate/blob/HEAD/docs/guides/secure-backup-disaster-recovery.md'
export const mediaRecoveryRunbook = `${disasterRecoveryRunbook}#phase-1-preserve-and-inspect`
export const mediaRestoreRunbook = `${disasterRecoveryRunbook}#phase-5-restore-protected-media`

export const runStatusLabels: Record<RecoveryRunStatus, string> = {
  planning_queued: 'Prüfung vorgemerkt',
  planning: 'Prüfung läuft',
  awaiting_decision: 'Entscheidung erforderlich',
  apply_queued: 'Anwendung vorgemerkt',
  applying: 'Maßnahmen laufen',
  completed: 'Abgeschlossen',
  completed_with_blocks: 'Mit Sperren abgeschlossen',
  failed: 'Fehlgeschlagen',
  cancelled: 'Abgebrochen'
}
export const itemStatusLabels: Record<RecoveryItemStatus, string> = {
  planned: 'Geprüft',
  decided: 'Maßnahme gewählt',
  applying: 'Wird angewendet',
  applied: 'Angewendet',
  deferred: 'Zurückgestellt',
  blocked: 'Gesperrt',
  drifted: 'Befund hat sich geändert',
  failed: 'Fehlgeschlagen'
}
export const findingLabels: Record<string, string> = {
  inventory_entry_removed_absent: 'Entfernter Inventareintrag',
  inventory_orphan_transient: 'Verwaiste Arbeitsdatei',
  inventory_unreferenced_generation: 'Nicht zugeordnete Dateifassung',
  inventory_unsafe_unknown: 'Unklarer oder nicht sicherer Dateizustand',
  erased_identity_revalidation_available: 'Erneute Freigabe mit bestehender Identität',
  erased_identity_unverified: 'Gelöschte Identität ohne Bestätigung',
  legacy_exemption_without_validation: 'Alte Ausnahme ohne Freigabe',
  erased_identity_no_raw: 'Gelöschte Identität ohne Rohvideo',
  processed_output_missing: 'Verarbeitete Datei fehlt',
  processed_output_missing_no_raw: 'Verarbeitete Datei und Rohvideo fehlen',
  integrity_hash_mismatch: 'Integritätsprüfung fehlgeschlagen',
  integrity_storage_mode_drift: 'Speicherzustand abweichend',
  integrity_streamable_probe: 'Wiedergabedatei prüfen',
  integrity_ffmpeg_metadata: 'Videometadaten prüfen',
  deletion_blocked: 'Löschung gesperrt'
}
export const actionLabels: Record<RecoveryAction, string> = {
  none_required: 'Keine Maßnahme erforderlich',
  blocked: 'Maßnahme gesperrt',
  quarantine: 'In Quarantäne verschieben',
  route_to_generation_cleanup: 'Dateifassung zur Bereinigung vormerken',
  keep_and_retain: 'Datei aufbewahren',
  offer_identity_preserving_revalidation: 'Erneute Freigabe prüfen',
  delete_record: 'Datensatz endgültig löschen',
  queue_reprocessing_from_raw: 'Aus Rohvideo erneut verarbeiten',
  mark_lost: 'Als verloren markieren',
  repair_integrity: 'Integritätszustand reparieren'
}
export const consequenceLabels: Record<string, string> = {
  file_moved_to_quarantine: 'Die Datei wird in Quarantäne verschoben.',
  manual_purge_required:
    'Die Quarantänedatei kann im Speicherüberwachungszentrum manuell gelöscht werden.',
  generation_cleanup_requested: 'Die Dateifassung wird zur gesicherten Bereinigung vorgemerkt.',
  file_retained: 'Die Datei bleibt erhalten.',
  identity_retained: 'Die pseudonyme Zuordnung bleibt erhalten.',
  record_and_files_deleted: 'Datensatz und alle zugehörigen Dateien werden endgültig gelöscht.',
  not_reversible: 'Diese Maßnahme lässt sich nicht rückgängig machen.',
  hub_copy_not_retracted: 'Eine bereits an den Hub übertragene Kopie bleibt dort erhalten.',
  shared_pseudonym_retained:
    'Eine von anderen Datensätzen verwendete pseudonyme Zuordnung bleibt erhalten.',
  raw_source_reprocessed: 'Das Rohvideo wird erneut verarbeitet.',
  superseded_data_removed: 'Abgelöste Daten werden nach erfolgreicher Verarbeitung entfernt.',
  hub_reimport_notice: 'Die Übersicht weist auf die frühere Freigabe und Hub-Übertragung hin.',
  record_marked_lost: 'Das Video wird als verloren markiert.',
  integrity_repair_applied: 'Die freigegebene Integritätskorrektur wird angewendet.'
}
export const blockerLabels: Record<string, string> = {
  source_path_unsafe: 'Der Dateipfad ist nicht sicher zugeordnet.',
  source_symlink: 'Der Dateipfad enthält eine symbolische Verknüpfung.',
  source_still_referenced: 'Die Datei wird weiterhin von einem Datensatz verwendet.',
  source_identity_changed:
    'Die aktuelle Datei stimmt nicht mehr mit dem geprüften Inventar überein.',
  source_not_regular: 'Der Eintrag ist keine reguläre Datei.',
  source_missing_unexpected: 'Eine erwartete Datei fehlt ohne passenden Löschbeleg.',
  active_processing_lease: 'Ein Import oder eine Verarbeitung verwendet die Datei.',
  active_media_operation_lease: 'Ein anderer Medienvorgang verwendet die Datei.',
  target_integrity_failed: 'Die Zieldatei besteht die Integritätsprüfung nicht.'
}
export function selectableOptions(item: RecoveryItem): RecoveryItem['options'] {
  return item.options.filter(
    ({ action }) =>
      Object.prototype.hasOwnProperty.call(actionLabels, action) &&
      !['none_required', 'blocked', 'offer_identity_preserving_revalidation'].includes(action)
  )
}

export function formatDate(value: string): string {
  return new Date(value).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })
}
