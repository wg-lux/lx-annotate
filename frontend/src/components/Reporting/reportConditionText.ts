import contract from './reportRuleContract.json'
import type { ReportLanguageCode } from '@/api/reportingLanguagesApi'
import type { ReportTemplateBuilderFindingValidator } from '@/api/reportTemplateBuilderApi'

type Condition = ReportTemplateBuilderFindingValidator['condition']
type Comparator = Condition['comparator']
type Term = { name: string; label: string; englishLabel?: string }

export type ClassificationOption = Term & { choices?: Term[] }

if (contract.version !== 'report_condition_v1')
  throw new Error('Unsupported report condition contract')
const grammar = contract.languages
export const comparatorOptions = Object.keys(contract.operands) as Comparator[]
export const isMembership = (op: Comparator) => contract.operands[op] === 'list'
export const isNumeric = (op: Comparator) => contract.operands[op] === 'number'

function terminology(language: ReportLanguageCode, options: Term[]) {
  const labels = new Map<string, string>()
  const names = new Map<string, string | null>()
  for (const option of options) {
    const label = language === 'de' ? option.label : option.englishLabel || option.name
    labels.set(option.name, label)
    names.set(label, names.has(label) ? null : option.name)
  }
  // An identifier always denotes itself, even if another concept uses it as a label.
  const resolve = (text: string) => (labels.has(text) ? text : names.get(text))
  function term(name: string) {
    const label = labels.get(name)
    return JSON.stringify(label && resolve(label) === name ? label : name)
  }
  return { resolve, term }
}

export function conditionLanguage(language: ReportLanguageCode, options: ClassificationOption[]) {
  const { start, then, or, and, comparisons } = grammar[language]
  const { resolve, term } = terminology(language, options)
  const choices = new Map(
    options
      .filter((option) => option.choices?.length)
      .map((option) => [option.name, terminology(language, option.choices ?? [])])
  )
  function format(condition: Condition) {
    const { classification, comparator, value, values, thenRequires } = condition
    const vocabulary = choices.get(classification)
    const display = (item: string | number) =>
      vocabulary && typeof item === 'string' ? vocabulary.term(item) : JSON.stringify(item)
    const operand = isMembership(comparator)
      ? (values?.length ? values : [value]).map(display).join(' ' + or + ' ')
      : display(value)
    return `${start} ${term(classification)} ${comparisons[comparator]} ${operand} ${then} ${thenRequires.map(term).join(' ' + and + ' ') || '""'}.`
  }

  function parse(text: string): Condition | null {
    const tokens =
      text
        .trim()
        .replace(/\.$/, '')
        .match(/"(?:[^"\\]|\\.)*"|[^\s",]+|[",]/gu) ?? []
    let index = 0
    function consume(phrase: string) {
      const words = phrase.toLowerCase().replace(',', ' ,').split(' ')
      if (!words.every((word, i) => tokens[index + i]?.toLowerCase() === word)) return false
      index += words.length
      return true
    }
    function atom(): string {
      const token = tokens[index++]
      if (!token || token === ',') return ''
      if (!token.startsWith('"')) return token
      try {
        const decoded: unknown = JSON.parse(token)
        return typeof decoded === 'string' ? decoded : ''
      } catch {
        return ''
      }
    }
    function readOperand(comparator: Comparator, name: string) {
      const quoted = tokens[index]?.startsWith('"')
      const vocabulary = choices.get(name)
      const read = () => (vocabulary ? (vocabulary.resolve(atom()) ?? '') : atom())
      const first = read()
      if (!first.trim() || /[\r\n]/.test(first)) return null
      if (isMembership(comparator)) {
        const values = [first]
        while (consume(or)) values.push(read())
        if (values.some((item) => !item.trim() || /[\r\n]/.test(item))) return null
        return { value: '', values }
      }
      return scalar(comparator, first, quoted || !!vocabulary)
    }
    function requirements() {
      const result: string[] = []
      do {
        const name = resolve(atom())
        if (!name || result.includes(name)) return null
        result.push(name)
      } while (consume(and))
      return index === tokens.length ? result : null
    }
    if (!consume(start)) return null
    const classification = resolve(atom())
    // Match longer comparisons before their prefixes (greater than or equal to).
    const comparator = [...comparatorOptions]
      .sort((a, b) => comparisons[b].length - comparisons[a].length)
      .find((op) => consume(comparisons[op]))
    if (!classification || !comparator) return null
    const operand = readOperand(comparator, classification)
    if (!operand || !consume(then)) return null
    const thenRequires = requirements()
    return thenRequires && { classification, comparator, ...operand, thenRequires }
  }
  return { format, parse, comparisons }
}

function scalar(comparator: Comparator, input: string, quoted: boolean) {
  const numeric = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(input)
  if (!isNumeric(comparator) && (quoted || !numeric)) return { value: input }
  const value = Number(input)
  return numeric && Number.isFinite(value) ? { value } : null
}
