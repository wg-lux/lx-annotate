export interface ForestRow {
  label: string
  value: number | null
  low: number | null
  high: number | null
  detail: string
}
export function plotDomain(values: number[]): [number, number] {
  const finite = values.filter(Number.isFinite)
  if (!finite.length) return [0, 1]
  const low = Math.min(...finite)
  const high = Math.max(...finite)
  const padding = (high - low || Math.abs(low) || 1) * 0.05
  return [low - padding, high + padding]
}
export function plotPosition(
  value: number,
  domain: [number, number],
  start: number,
  size: number
): number {
  return start + ((value - domain[0]) / (domain[1] - domain[0])) * size
}
