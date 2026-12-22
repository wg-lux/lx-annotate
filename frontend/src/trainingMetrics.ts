/** Both training responses identify labels by position. Never truncate or reorder them. */
export function alignedLabels(labels: unknown, length: number): labels is string[] {
  return (
    Array.isArray(labels) &&
    labels.length === length &&
    labels.every(
      (label): label is string => typeof label === 'string' && label.trim().length > 0
    ) &&
    new Set(labels.map((label) => label.trim())).size === length
  )
}

const percent = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 1 })
export function trainingPercent(value: unknown): string {
  if (typeof value !== 'number' || !(value >= 0 && value <= 1)) return '—'
  if (value > 0 && value < 0.001) return '< 0,1 %'
  if (value < 1 && value > 0.999) return '> 99,9 %'
  return percent.format(value)
}

export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function isLossSeries(values: unknown): values is number[] {
  return (
    Array.isArray(values) &&
    values.length > 0 &&
    values.every((value) => Number.isFinite(value) && value >= 0)
  )
}

const lossFormat = new Intl.NumberFormat('de-DE', { maximumSignificantDigits: 4 })

export function lossCurve(train: unknown, validation: unknown, epochs?: number) {
  if (!isLossSeries(train) || !isLossSeries(validation) || train.length !== validation.length)
    return null
  if (epochs !== undefined && epochs !== train.length) return null
  const peak = train.reduce((max, value, i) => Math.max(max, value, validation[i]), 0)
  function points(values: number[]) {
    return values
      .map((value, i) => {
        const x = (i / Math.max(1, values.length - 1)) * 300
        const y = peak === 0 ? 100 : (1 - value / peak) * 100
        return `${String(x)},${String(y)}`
      })
      .join(' ')
  }
  return {
    train: points(train),
    validation: points(validation),
    peak: lossFormat.format(peak),
    epochs: train.map((value, index) => ({
      train: lossFormat.format(value),
      validation: lossFormat.format(validation[index])
    }))
  }
}
