export type Table = { columns: string[]; rows: string[][] }
export type ChartKind = 'bar' | 'scatter' | 'histogram' | 'box'
export type Aggregate = 'count' | 'sum' | 'mean' | 'median'
export type Point = { x: number; y: number; group: string; index: number }
export const maxBytes = 16 * 1024 * 1024

function delimited(text: string, separator: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  // Sticky matching consumes a complete quoted or unquoted field and its terminator.
  const field = new RegExp(`(?:"((?:[^"]|"")*)"|([^"${separator}\\r\\n]*))(${separator}|\\r\\n?|\\n|$)`, 'y')
  let more = true
  while (more) {
    const match = field.exec(text)
    if (!match || row.length >= 128) throw new Error('Invalid field')
    row.push((match[0].startsWith('"') ? match[1].replace(/""/g, '"') : match[2]).trim())
    more = Boolean(match[3])
    if (match[3] === separator) continue
    if (row.length > 1 || row[0]) rows.push(row)
    if (rows.length > 100001 || rows.length * row.length > 2000000) throw new Error('Table too large')
    row = []
  }
  return rows
}

function jsonTable(text: string): string[][] {
  const data: unknown = JSON.parse(text)
  const rows: unknown = data && typeof data === 'object' && 'modes' in data ? data.modes : data
  if (!Array.isArray(rows) || !rows.length || rows.length > 100000) throw new Error('Invalid records')
  const columns = Object.keys(rows[0] as object)
  if (columns.length > 128 || columns.length * rows.length > 2000000) throw new Error('Table too large')
  return [
    columns,
    ...rows.map((entry: unknown) => {
      if (
        !entry ||
        typeof entry !== 'object' ||
        Array.isArray(entry) ||
        Object.keys(entry).length !== columns.length
      )
        throw new Error('Invalid record')
      return columns.map((key) => {
        const value: unknown = (entry as Record<string, unknown>)[key]
        if (value === null) return ''
        if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
          throw new Error('Invalid field')
        return String(value).trim()
      })
    })
  ]
}

function separator(source: string, format: string) {
  const header = source.split(/[\r\n]/, 1)[0] ?? ''
  return format === 'tsv' || header.includes('\t')
    ? '\t'
    : header.split(';').length > header.split(',').length
      ? ';'
      : ','
}
export function readTable(text: string, format: string): Table {
  const source = text.replace(/^\uFEFF/, '')
  const [columns, ...rows] =
    format === 'json' ? jsonTable(source) : delimited(source, separator(source, format))
  if (!rows.length || rows.some((r) => r.length !== columns.length)) throw new Error('Invalid dimensions')
  if (columns[0] === '') columns[0] = 'Index'
  if (columns.some((c) => !c || c.length > 80) || new Set(columns).size !== columns.length)
    throw new Error('Ambiguous fields')
  return { columns, rows }
}

export function numeric(value: string | undefined): number | undefined {
  if (!value || !/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(value)) return
  const n = Number(value.replace(',', '.'))
  return Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? n : undefined
}

export function describe(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  if (!n) throw new Error('No observations')
  const q = (fraction: number) => {
    const pos = (n - 1) * fraction
    const left = sorted[Math.floor(pos)]
    return left + (sorted[Math.ceil(pos)] - left) * (pos % 1)
  }
  const sum = sorted.reduce((a, b) => a + b, 0)
  return { count: n, sum, mean: sum / n, min: q(0), q1: q(0.25), median: q(0.5), q3: q(0.75), max: q(1) }
}

export function groupPoints(points: Point[]) {
  const groups = new Map<string, number[]>()
  for (const point of points) {
    const values = groups.get(point.group) ?? []
    values.push(point.y)
    groups.set(point.group, values)
  }
  return Array.from(groups, ([label, values]) => ({ label, ...describe(values) }))
}

export function histogram(points: Point[], bins: number) {
  const { min, max } = describe(points.map((p) => p.y))
  const count = min === max ? 1 : bins
  const width = (max - min) / count
  const result = Array.from({ length: count }, (_, i) => ({
    low: min + i * width,
    high: i === count - 1 ? max : min + (i + 1) * width,
    count: 0
  }))
  for (const p of points) result[width ? Math.min(count - 1, Math.floor((p.y - min) / width)) : 0].count++
  return result
}
