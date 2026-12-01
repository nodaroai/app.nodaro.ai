import type { Words } from "@/ee/components/admin/numbers/language"
import type { ChartNodeKind, ChartTurn, PolicyChart, PolicyVocabulary, PolicyWords } from "@/ee/lib/payment-checks-types"

/**
 * Reading the policy's vocabulary: the words of its questions, rules and
 * details, and its chart, all keyed by what the server recorded. Pure. A key
 * the vocabulary does not hold (a newer server, or no policy loaded) is never
 * read off an object's prototype: it is simply not known.
 */

function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | null {
  return record && Object.hasOwn(record, key) ? record[key] : null
}

/** A question's words; the key itself, in both languages, when the vocabulary does not have it. */
export function questionWords(question: string, vocabulary: PolicyVocabulary | null): Words {
  return own(vocabulary?.questions, question) ?? { en: question, he: question }
}

/** The words of the rule that locked; null when the vocabulary does not have it. */
export function ruleWords(rule: string, vocabulary: PolicyVocabulary | null): PolicyWords | null {
  return own(vocabulary?.rules, rule)
}

/** What a step's detail says beyond yes or no; null when the vocabulary has no words for it. */
export function detailWords(detail: string, vocabulary: PolicyVocabulary | null): PolicyWords | null {
  return own(vocabulary?.details, detail)
}

/** The parts a question's two answers light on the chart; null for a question it does not draw. */
export function turnOf(chart: PolicyChart, question: string): { readonly yes: ChartTurn; readonly no: ChartTurn } | null {
  return own(chart.turns, question)
}

const ENDS: ReadonlySet<ChartNodeKind> = new Set(["refused", "done", "lock"])

/** Where a "yes" to this question ends on the chart: the kind of the last end it lights, or null when it ends nowhere. */
export function yesEndsAt(question: string, chart: PolicyChart): ChartNodeKind | null {
  const turn = turnOf(chart, question)?.yes
  if (!turn?.stop) return null
  const kinds = new Map(chart.nodes.map((node) => [node.key, node.kind] as const))
  const ends = turn.keys.map((key) => kinds.get(key)).filter((kind): kind is ChartNodeKind => kind !== undefined && ENDS.has(kind))
  return ends[ends.length - 1] ?? null
}
