import type {
  ModelTrainingRunRecord,
  TrainingEvaluationScores,
  TrainingScores
} from '@/api/modelTrainingApi'
import { alignedLabels, isCount, isLossSeries } from '@/trainingMetrics'

type Summary = NonNullable<ModelTrainingRunRecord['result']>
export interface TrainingRound {
  id: string
  dataset: string
  model: string
  round: string
  result: Summary
  active?: ModelTrainingRunRecord['activeLearning']
  selected?: number
  policy?: boolean
}

export function imageRounds(runs: ModelTrainingRunRecord[]): TrainingRound[] {
  return runs.flatMap((run) => {
    if (
      run.status !== 'completed' ||
      run.trainingTarget === 'phi_region_detector' ||
      !run.result?.trainingResult?.metrics ||
      !run.backboneName ||
      !run.datasetId
    )
      return []
    return [
      {
        id: run.runId,
        dataset: '#' + String(run.datasetId) + ' · ' + (run.datasetName || 'Bilddaten'),
        model: [run.backboneName, run.featureMode].filter(Boolean).join(' · '),
        round: run.createdAt.slice(0, 10),
        active: run.activeLearning,
        policy: run.treatUnlabeledAsNegative,
        result: run.result
      }
    ]
  })
}

function record(value: unknown, keys: string): value is Record<string, unknown> {
  const fields = keys.split(' ')
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((key) => Object.hasOwn(value, key))
  )
}

function code(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value)
}
export function probability(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= 1
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid training summary')
}

function positive(value: unknown): value is number {
  return isCount(value) && value > 0
}

function rate(value: unknown) {
  check(value === null || probability(value))
  return value
}
function rates(value: Record<string, unknown>) {
  return { precision: rate(value.precision), recall: rate(value.recall), f1: rate(value.f1) }
}
function labelScore(row: unknown, samples: number) {
  check(record(row, 'precision recall f1 support'))
  check(isCount(row.support) && row.support <= samples)
  return { ...rates(row), support: row.support }
}
function scoresFor(value: unknown, labels: number, samples: number): TrainingEvaluationScores {
  check(record(value, 'tp fp fn tn precision recall f1 perLabel'))
  const { tp, fp, fn, tn } = value
  check(isCount(tp) && isCount(fp) && isCount(fn) && isCount(tn))
  check(tp + fp + fn + tn <= labels * samples && tp + fp + fn + tn >= samples)
  check(Array.isArray(value.perLabel) && value.perLabel.length === labels)
  const perLabel = value.perLabel.map((entry: unknown) => labelScore(entry, samples))
  check(perLabel.reduce((sum, row) => sum + row.support, 0) === tp + fn)
  const scores = rates(value)
  check(scores.precision === (tp + fp ? tp / (tp + fp) : null))
  check(scores.recall === (tp + fn ? tp / (tp + fn) : null))
  check(scores.f1 === (tp + fp + fn ? (2 * tp) / (2 * tp + fp + fn) : null))
  return { tp, fp, fn, tn, ...scores, perLabel }
}
function digest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}
function testScores(value: unknown, holdoutId: unknown, labels: number, testCount: number) {
  if (!testCount) {
    check(value === null && holdoutId === null)
    return { holdoutId: null }
  }
  check(digest(holdoutId))
  return { holdoutId, test: scoresFor(value, labels, testCount) }
}
function losses(value: unknown) {
  check(record(value, 'trainLoss valLoss'))
  const { trainLoss, valLoss } = value
  check(isLossSeries(trainLoss) && isLossSeries(valLoss))
  check(trainLoss.length === valLoss.length && trainLoss.length <= 10000)
  return { trainLoss, valLoss }
}
function labelCodes(value: unknown) {
  check(Array.isArray(value) && value.length > 0 && value.length <= 512)
  check(alignedLabels(value, value.length) && value.every(code))
  return value
}

// Accept only the LX-AI aggregate contract, never trainer inputs or predictions.
export function textRound(value: unknown): TrainingRound {
  check(
    record(
      value,
      'schemaVersion modality runId model dataset round labels trainingCount validationCount testCount selectedCount validation test history holdoutId'
    )
  )
  const { runId, model, dataset, round, trainingCount, validationCount, testCount, selectedCount } =
    value
  check(value.schemaVersion === 1 && value.modality === 'text')
  check(code(runId) && code(model) && code(dataset) && positive(round))
  check(
    positive(trainingCount) &&
      positive(validationCount) &&
      isCount(testCount) &&
      isCount(selectedCount)
  )
  const labels = labelCodes(value.labels)
  const metrics = {
    trainingCount,
    validationCount,
    testCount,
    validation: scoresFor(value.validation, labels.length, validationCount),
    ...testScores(value.test, value.holdoutId, labels.length, testCount)
  }
  return {
    id: runId,
    model,
    dataset,
    round: String(round),
    selected: selectedCount,
    result: { history: losses(value.history), trainingResult: { modelSpec: { labels }, metrics } }
  }
}

function micro(scores: TrainingEvaluationScores | undefined) {
  if (!scores) return {}
  const { tp, fp, fn } = scores
  if (!isCount(tp) || !isCount(fp) || !isCount(fn)) return {}
  const support = tp + fn
  const selected: TrainingScores | undefined = support
    ? { ...scores, precision: tp + fp ? scores.precision : null }
    : undefined
  return { support, selected, counts: isCount(scores.tn) ? scores : undefined }
}
function labelStats(scores: TrainingEvaluationScores | undefined, names: unknown, label: string) {
  const values = scores?.perLabel
  if (!Array.isArray(values) || !alignedLabels(names, values.length))
    return { measured: 0, macro: null }
  const f1s = values
    .filter((row) => positive(row?.support))
    .map((row) => row?.f1)
    .filter(probability)
  const row = values[names.indexOf(label)]
  const support = isCount(row?.support) ? row.support : undefined
  return {
    measured: f1s.length,
    macro: f1s.length ? f1s.reduce((sum, n) => sum + n, 0) / f1s.length : null,
    support,
    selected: support ? row : undefined
  }
}
export function roundScores(run: TrainingRound, split: 'test' | 'validation', label: string) {
  const result = run.result.trainingResult
  const scores = result?.metrics?.[split]
  const totals = micro(scores)
  const perLabel = labelStats(scores, result?.modelSpec?.labels, label)
  const { selected, support } = label ? perLabel : totals
  return {
    selected,
    support,
    counts: totals.counts,
    macro: perLabel.macro,
    measured: perLabel.measured
  }
}

function testIdentity(run: TrainingRound) {
  const result = run.result.trainingResult
  const { holdoutId, testCount } = result?.metrics ?? {}
  const labels = result?.modelSpec?.labels
  if (
    !digest(holdoutId) ||
    !positive(testCount) ||
    !Array.isArray(labels) ||
    !labels.length ||
    !alignedLabels(labels, labels.length)
  )
    return null
  return JSON.stringify([run.dataset, run.policy, holdoutId, testCount, labels])
}
export function comparable(a: TrainingRound, b: TrainingRound) {
  const identity = testIdentity(a)
  return a.id !== b.id && identity !== null && identity === testIdentity(b)
}
