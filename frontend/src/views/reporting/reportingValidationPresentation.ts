import type {
  ReportTemplateRuntimeValidationResult,
  ReportTemplateSection,
  RuntimeValidationIssue
} from '@/types/reportTemplate'
import { normalizeKnowledgeKey, type FindingStatus } from './reportingShellPresentation'

export type FindingStatusFilter =
  'open' | 'missing' | 'warning' | 'all' | 'complete' | 'required' | 'optional'

type SearchableFinding = {
  status: FindingStatus
  required: boolean
  label: string
  findingName: string
  sectionTitle: string
  tags?: string[]
}

const statusFilters: Record<FindingStatusFilter, (finding: SearchableFinding) => boolean> = {
  all: () => true,
  open: (finding) => finding.status === 'warning' || finding.status === 'missing',
  missing: (finding) => finding.status === 'missing',
  warning: (finding) => finding.status === 'warning',
  complete: (finding) => finding.status === 'complete',
  required: (finding) => finding.required,
  optional: (finding) => !finding.required
}

export function filterFindingStatuses<Finding extends SearchableFinding>(
  findings: Finding[],
  status: FindingStatusFilter,
  search: string
): Finding[] {
  const query = normalizeKnowledgeKey(search)
  return findings.filter(
    (finding) =>
      statusFilters[status](finding) &&
      [finding.label, finding.findingName, finding.sectionTitle, ...(finding.tags ?? [])].some(
        (value) => normalizeKnowledgeKey(value).includes(query)
      )
  )
}

type FindingValidator = {
  finding: string
  ok: boolean
  issues: RuntimeValidationIssue[]
}

function addValidatorMessages<Validator extends FindingValidator>(
  grouped: Map<string, Set<string>>,
  validators: Validator[],
  describeOpen: (validator: Validator) => string
): void {
  for (const validator of validators) {
    const key = normalizeKnowledgeKey(validator.finding)
    const messages = grouped.get(key) ?? new Set<string>()
    const issueMessages = validator.issues.map((issue) => issue.message)
    if (!validator.ok && !issueMessages.length) {
      issueMessages.push(describeOpen(validator))
    }
    for (const message of issueMessages.filter(Boolean)) {
      messages.add(message)
    }
    grouped.set(key, messages)
  }
}

export function groupValidationMessages(
  validation: ReportTemplateRuntimeValidationResult | null,
  label: (name: string) => string = (name) => name
): Map<string, string[]> {
  const grouped = new Map<string, Set<string>>()
  addValidatorMessages(
    grouped,
    validation?.findingsValidators ?? [],
    () => 'Die Angaben zu diesem Befund sind noch unvollständig.'
  )
  addValidatorMessages(
    grouped,
    validation?.classificationValidators ?? [],
    (validator) => `Klassifikation "${label(validator.classification)}" prüfen.`
  )
  addValidatorMessages(
    grouped,
    validation?.interventionValidators ?? [],
    (validator) => `Intervention "${label(validator.intervention)}" prüfen.`
  )
  addValidatorMessages(
    grouped,
    validation?.unitValidators ?? [],
    (validator) => `Einheit "${label(validator.unit)}" prüfen.`
  )
  return new Map(Array.from(grouped, ([key, messages]) => [key, Array.from(messages)]))
}

export function descriptorLabelsForSections(
  sections: readonly Pick<ReportTemplateSection, 'findings'>[],
  language: 'de' | 'en' = 'de'
): Map<string, string> {
  const descriptors = sections
    .flatMap((section) => section.findings)
    .flatMap((finding) => finding.classifications)
    .flatMap((classification) => classification.input?.choices ?? [])
    .flatMap((choice) => choice.descriptors)
  return new Map(
    descriptors.flatMap((descriptor) => {
      const label =
        language === 'de'
          ? descriptor.nameDe || descriptor.nameEn
          : descriptor.nameEn || descriptor.nameDe
      return label ? [[normalizeKnowledgeKey(descriptor.name), label]] : []
    })
  )
}
