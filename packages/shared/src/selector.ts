/**
 * Edge range utilities for resolving 1-based index expressions
 * and applying range/step slicing to output lists.
 *
 * Used by both frontend DAG executor and backend orchestrator
 * to support edge-level range, step, and item selection.
 */

import { evaluateCondition, substituteTriggerTokens, tryParseJson } from "./filter-condition.js"
import { resolveNodeRefs } from "./node-refs.js"

/** Selector tab on an edge — "range" (from/to/step) or "list" (expression). */
export type SelectorMode = "range" | "list"

/** Per-edge output mode controlling how upstream results reach downstream. */
export type OutputMode = "last" | "each" | "all" | "item"

/** Edge-data fields consumed by selectListItems / isDefaultSelectorConfig. */
export type SelectorFields = {
  selectorMode?: SelectorMode
  listExpression?: string
  rangeFrom?: string
  rangeTo?: string
  rangeStep?: number
}

/** Full selector mode set — extends the edge-selector modes with new operators. */
export type FullSelectorMode =
  | "item"
  | "range"
  | "list"
  | "random"
  | "modulo"
  | "predicate"
  | "named-key"

/** Operator set for predicate mode — reused from filter-list. */
export type SelectorPredicateOp =
  | ">" | "<" | ">=" | "<="
  | "=" | "!="
  | "contains" | "not_contains"
  | "starts_with" | "ends_with"
  | "regex"
  | "exists" | "not_exists"

/** Config consumed by `runSelector` and `resolveSelectorRefs`. */
export type SelectorConfig = {
  mode: FullSelectorMode
  // item
  itemIndex?: string
  // range
  rangeFrom?: string
  rangeTo?: string
  rangeStep?: number
  // list
  listExpression?: string
  // random
  seed?: string
  randomCount?: number
  // modulo
  moduloDivisor?: string
  // predicate
  predicateField?: string
  predicateOp?: SelectorPredicateOp
  predicateValue?: string
  predicateMatch?: "first" | "all"
  predicateCaseSensitive?: boolean
  // named-key
  namedKeyField?: string
  namedKeyValue?: string
}

/** Result of a selector run. `picked ∪ rest = items`, `picked ∩ rest = ∅`. */
export type SelectorResult = { picked: string[]; rest: string[] }

/**
 * Resolves a 1-based index expression to a 0-based array index.
 *
 * Supported expressions:
 * - "1", "2", ... — absolute 1-based index
 * - "last" — last element
 * - "last-1", "last-2", ... — relative from end
 *
 * Out-of-bounds values are clamped. Malformed input falls back to `defaultExpr`.
 * A workflow written through the API may hold the number itself: it reads as one.
 */
export function resolveIndex(
  expr: string | number,
  listLength: number,
  defaultExpr: string = "1",
): number {
  if (listLength <= 0) return 0

  const trimmed = String(expr).trim()
  let index: number

  if (trimmed === "last") {
    index = listLength - 1
  } else if (trimmed.startsWith("last-")) {
    const offset = parseInt(trimmed.slice(5), 10)
    if (isNaN(offset) || offset < 0) return resolveIndex(defaultExpr === expr ? "1" : defaultExpr, listLength)
    index = listLength - 1 - offset
  } else {
    const n = parseInt(trimmed, 10)
    if (isNaN(n)) return resolveIndex(defaultExpr === expr ? "1" : defaultExpr, listLength)
    index = n - 1
  }

  return Math.max(0, Math.min(index, listLength - 1))
}

/**
 * The step a range selector walks by, read the same way by every reader (the
 * walk, the indices it picks, its label, whether it is the default, and the
 * estimate's count of what it keeps): a whole number of positions. A number
 * as it is and a numeric string as its number (an API or MCP client may write
 * `"2"`), each rounded toward zero; 0, a missing step, or anything that is
 * not a finite number walks every item (1).
 */
export function selectorRangeStep(step: unknown): number {
  const n = typeof step === "number" ? step : typeof step === "string" && step.trim() !== "" ? Number(step) : Number.NaN
  const whole = Number.isFinite(n) ? Math.trunc(n) : 0
  return whole === 0 ? 1 : whole
}

/**
 * Applies range and step slicing to a list of strings.
 *
 * `from` and `to` are 1-based index expressions (see `resolveIndex`).
 * `step` controls iteration direction and stride, read by
 * {@link selectorRangeStep} (a numeric string as its number, a fraction
 * rounded toward zero):
 * - positive step: forward iteration (from must be <= to)
 * - negative step: reverse iteration (from must be >= to)
 * - step 0 (or no step, or one that is not a number) is treated as step 1
 *
 * Returns empty array if direction mismatches (e.g., from < to with negative step).
 */
export function applyRange(
  list: string[],
  from?: string,
  to?: string,
  step?: number,
): string[] {
  if (list.length === 0) return []

  const fromIdx = resolveIndex(from ?? "1", list.length, "1")
  const toIdx = resolveIndex(to ?? "last", list.length, "last")
  const effectiveStep = selectorRangeStep(step)

  if (effectiveStep > 0 && fromIdx > toIdx) return []
  if (effectiveStep < 0 && fromIdx < toIdx) return []

  const result: string[] = []
  if (effectiveStep > 0) {
    for (let i = fromIdx; i <= toIdx; i += effectiveStep) result.push(list[i])
  } else {
    for (let i = fromIdx; i >= toIdx; i += effectiveStep) result.push(list[i])
  }
  return result
}

/**
 * Migrates legacy `item:N` (0-based) outputMode to structured format.
 *
 * Legacy: `{ outputMode: "item:0" }` — 0-based index baked into mode string
 * New:    `{ outputMode: "item", itemIndex: "1" }` — 1-based expression
 *
 * Returns the data unchanged if not a legacy item mode.
 */
export function migrateEdgeOutputMode(
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!data) return data

  const mode = data.outputMode as string | undefined
  if (!mode || !mode.startsWith("item:")) return data

  const idx = parseInt(mode.split(":")[1], 10)
  return {
    ...data,
    outputMode: "item",
    itemIndex: String(isNaN(idx) ? 1 : idx + 1),
  }
}

/**
 * Builds the edge range label shown as a pill on the edge.
 * Examples:
 * - "2..last-1 +2"  — range with step 2
 * - "last..1 -1"    — reversed
 * - "3"             — item mode, index 3
 * - undefined       — "last" mode has no label
 */
export function buildRangeLabel(
  mode: string,
  rangeFrom?: string,
  rangeTo?: string,
  rangeStep?: number,
  itemIndex?: string,
  selectorMode?: SelectorMode,
  listExpression?: string,
): string | undefined {
  return buildItemLabel(mode, rangeFrom, rangeTo, rangeStep, itemIndex, selectorMode, listExpression)
}

/** Internal: builds the item-side label (range / list / item / each). Mode "last" returns undefined. */
function buildItemLabel(
  mode: string,
  rangeFrom?: string,
  rangeTo?: string,
  rangeStep?: number,
  itemIndex?: string,
  selectorMode?: SelectorMode,
  listExpression?: string,
): string | undefined {
  if (mode === "last") return undefined

  if ((mode === "each" || mode === "all") && selectorMode === "list") {
    const trimmed = (listExpression ?? "").trim()
    if (trimmed === "") return undefined
    return truncateLabel(trimmed, 18)
  }

  if (mode === "item") return itemIndex || undefined

  const from = rangeFrom ?? "1"
  const to = rangeTo ?? "last"
  const step = selectorRangeStep(rangeStep)
  const isDefaultRange = from === "1" && to === "last"
  const isDefaultStep = step === 1
  if (isDefaultRange && isDefaultStep) return undefined

  let label = `${from}..${to}`
  if ((mode === "each" || mode === "all") && !isDefaultStep) {
    label += step > 0 ? ` +${step}` : ` ${step}`
  }
  return label
}

function truncateLabel(s: string, maxLen: number): string {
  if (s.length <= maxLen) return s
  return s.slice(0, maxLen) + "…"
}

/**
 * Validates a list expression without resolving indices.
 * Used for live UI validation in the List tab input.
 *
 * Returns { ok: true } for empty/whitespace input — matches the
 * "empty = all items" runtime semantics.
 */
export function parseListExpression(
  expr: string,
): { ok: true } | { ok: false; error: string } {
  const result = parseListTerms(expr.trim())
  return result.ok ? { ok: true } : { ok: false, error: result.error }
}

/**
 * A list expression's terms in order, as {@link resolveListExpression} walks
 * them — to count what it keeps without building the list. Undefined when the
 * expression is malformed (the walk then keeps every item); none for an empty
 * one (every item too).
 */
export function listExpressionTerms(expr: string): readonly SelectorListTerm[] | undefined {
  const result = parseListTerms(expr.trim())
  return result.ok ? result.terms : undefined
}

/** Internal: validates a single index token ("1", "last", "last-3"). */
function isValidIndexToken(token: string): boolean {
  if (token === "last") return true
  if (/^[1-9]\d*$/.test(token)) return true
  const m = /^last-(\d+)$/.exec(token)
  if (m) return !isNaN(parseInt(m[1], 10))
  return false
}

/**
 * Parses a list expression and returns 0-based indices into the list,
 * in user-specified order. Preserves duplicates.
 *
 * Supported syntax:
 *   <expr>  := <term> ("," <term>)*
 *   <term>  := <index> | <index> ".." <index> (":" <step>)?
 *   <index> := <number> | "last" | "last-" <number>
 *   <step>  := integer (0 coerced to 1)
 *
 * Clamps out-of-bounds indices. Malformed input logs a warning and
 * returns [0..listLength-1] (matches applyRange leniency).
 */
export function resolveListExpression(expr: string, listLength: number): number[] {
  if (listLength <= 0) return []
  const result = parseListTerms(expr.trim())
  if (!result.ok) {
    console.warn("[edge-range] invalid list expression:", expr, "—", result.error)
    return indexRange(0, listLength - 1, 1)
  }
  if (result.terms.length === 0) return indexRange(0, listLength - 1, 1)

  const out: number[] = []
  for (const term of result.terms) {
    if (term.kind === "index") {
      out.push(resolveIndex(term.token, listLength))
    } else {
      const from = resolveIndex(term.from, listLength)
      const to = resolveIndex(term.to, listLength)
      for (const idx of indexRange(from, to, term.step)) out.push(idx)
    }
  }
  return out
}

/** Internal: inclusive index range with step. Returns [] if direction mismatches. */
function indexRange(from: number, to: number, step: number): number[] {
  const out: number[] = []
  if (step > 0) {
    if (from > to) return []
    for (let i = from; i <= to; i += step) out.push(i)
  } else {
    if (from < to) return []
    for (let i = from; i >= to; i += step) out.push(i)
  }
  return out
}

/**
 * Dispatches to either applyRange() or resolveListExpression() based on
 * edgeData.selectorMode. Returns a new string[] containing the selected
 * subset of items — or `items` unchanged when the edge has no filter.
 */
export function selectListItems(
  items: string[],
  edgeData: SelectorFields | undefined,
): string[] {
  if (items.length === 0) return []
  if (isDefaultSelectorConfig(edgeData)) return items
  if (edgeData?.selectorMode === "list") {
    const indices = resolveListExpression(edgeData.listExpression ?? "", items.length)
    return indices.map((i) => items[i])
  }
  return applyRange(items, edgeData?.rangeFrom, edgeData?.rangeTo, edgeData?.rangeStep)
}

/**
 * Returns true when edge data carries no active filter — empty/whitespace list
 * expression in list mode, or defaults (1..last, step 1) in range mode.
 * Callers can skip filtering entirely when this returns true.
 */
export function isDefaultSelectorConfig(edgeData: SelectorFields | undefined): boolean {
  if (!edgeData) return true
  if (edgeData.selectorMode === "list") {
    return ((edgeData.listExpression ?? "").trim()) === ""
  }
  const { from, to, step } = canonicalRange(edgeData)
  return from === "1" && to === "last" && step === 1
}

export function describeEdgeBehavior(
  edgeData:
    | {
        outputMode?: string
        selectorMode?: SelectorMode
        listExpression?: string
        rangeFrom?: string
        rangeTo?: string
        rangeStep?: number
        itemIndex?: string
      }
    | undefined,
): string {
  const mode = edgeData?.outputMode
  return buildBaseSentence(edgeData, mode)
}

function buildBaseSentence(
  edgeData: Parameters<typeof describeEdgeBehavior>[0],
  mode: string | undefined,
): string {
  if (mode === "last") return "Passes the selected result."
  if (mode === "item") return buildItemSentence(edgeData)
  if (mode === "each") return buildEachSentence(edgeData)
  if (mode === "all") return buildAllSentence(edgeData)
  return "Passes all items at once."
}

function buildItemSentence(
  edgeData: Parameters<typeof describeEdgeBehavior>[0],
): string {
  const canonical = canonicalItemIndex(edgeData?.itemIndex)
  return `Passes only ${itemModeForm(canonical)}.`
}

function buildEachSentence(
  edgeData: Parameters<typeof describeEdgeBehavior>[0],
): string {
  if (isDefaultSelectorConfig(edgeData)) return "Runs the next node one by one, per item."
  if (edgeData?.selectorMode === "list") {
    const result = parseListTerms((edgeData.listExpression ?? "").trim())
    if (!result.ok) return "Runs the next node one by one, per item."
  }
  const phrase = buildSelectionPhrase(edgeData)
  if (phrase.kind === "empty-result") {
    return "Nothing selected — the next node runs once, without this input."
  }
  if (phrase.kind === "single-index") {
    return `Runs the next node only on ${phrase.itemModeForm}.`
  }
  return `Runs the next node once for ${phrase.text}.`
}

function buildAllSentence(
  edgeData: Parameters<typeof describeEdgeBehavior>[0],
): string {
  if (isDefaultSelectorConfig(edgeData)) return "Passes all items at once."
  if (edgeData?.selectorMode === "list") {
    const result = parseListTerms((edgeData.listExpression ?? "").trim())
    if (!result.ok) return "Passes all items at once."
  }
  const phrase = buildSelectionPhrase(edgeData)
  if (phrase.kind === "empty-result") {
    return "Nothing selected — the next node will get an empty bundle."
  }
  if (phrase.kind === "single-index") {
    return `Passes only ${phrase.itemModeForm}.`
  }
  return `Passes ${phrase.text} at once.`
}

type CanonicalRange = { from: string; to: string; step: number }

function canonicalItemIndex(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim()
  if (trimmed === "") return "1"
  if (!isValidIndexToken(trimmed)) return "1"
  return trimmed
}

function canonicalRange(
  edgeData: Parameters<typeof describeEdgeBehavior>[0],
): CanonicalRange {
  const from = ((edgeData?.rangeFrom ?? "").trim() || "1")
  const to = ((edgeData?.rangeTo ?? "").trim() || "last")
  return { from, to, step: selectorRangeStep(edgeData?.rangeStep) }
}


function itemModeForm(canonical: string): string {
  if (canonical === "1") return "the first item"
  if (/^\d+$/.test(canonical)) return `item ${canonical}`
  if (canonical === "last" || canonical === "last-0") return "the last item"
  const m = /^last-(\d+)$/.exec(canonical)
  if (m) {
    const n = parseInt(m[1], 10)
    if (n === 1) return "the second-to-last item"
    if (n === 2) return "the third-to-last item"
    if (n === 3) return "the fourth-to-last item"
    return `the ${ordinal(n + 1)}-from-last item`
  }
  return "the first item"
}

function compactForm(canonical: string): string {
  if (/^\d+$/.test(canonical)) return canonical
  if (canonical === "last" || canonical === "last-0") return "the last one"
  const m = /^last-(\d+)$/.exec(canonical)
  if (m) {
    const n = parseInt(m[1], 10)
    if (n === 1) return "the second-to-last"
    if (n === 2) return "the third-to-last"
    if (n === 3) return "the fourth-to-last"
    return `the ${ordinal(n + 1)}-from-last`
  }
  return canonical
}

function ordinal(n: number): string {
  const absN = Math.abs(n)
  const lastTwo = absN % 100
  if (lastTwo >= 11 && lastTwo <= 13) return `${n}th`
  switch (absN % 10) {
    case 1: return `${n}st`
    case 2: return `${n}nd`
    case 3: return `${n}rd`
    default: return `${n}th`
  }
}

type SelectionPhrase =
  | { kind: "items"; text: string }
  | { kind: "single-index"; itemModeForm: string }
  | { kind: "empty-result" }

function buildSelectionPhrase(
  edgeData: Parameters<typeof describeEdgeBehavior>[0],
): SelectionPhrase {
  if (edgeData?.selectorMode === "list") {
    return buildListSelectionPhrase((edgeData.listExpression ?? "").trim())
  }
  return buildRangeSelectionPhrase(canonicalRange(edgeData))
}

function indexKind(token: string): "concrete" | "relative" | "invalid" {
  if (/^[1-9]\d*$/.test(token)) return "concrete"
  if (token === "last" || /^last-\d+$/.test(token)) return "relative"
  return "invalid"
}

function relativeOffset(token: string): number {
  if (token === "last") return 0
  const m = /^last-(\d+)$/.exec(token)
  return m ? parseInt(m[1], 10) : 0
}

function compareTokens(a: string, b: string): -1 | 0 | 1 | "indeterminate" {
  const ka = indexKind(a)
  const kb = indexKind(b)
  if (ka !== kb) return "indeterminate"
  if (ka === "concrete") {
    const na = parseInt(a, 10)
    const nb = parseInt(b, 10)
    return na < nb ? -1 : na > nb ? 1 : 0
  }
  if (ka === "relative") {
    const oa = relativeOffset(a)
    const ob = relativeOffset(b)
    return oa < ob ? 1 : oa > ob ? -1 : 0
  }
  return "indeterminate"
}

function buildRangeSelectionPhrase(r: CanonicalRange): SelectionPhrase {
  const { from, to, step } = r

  const cmp = compareTokens(from, to)
  if (cmp !== "indeterminate") {
    if (step > 0 && cmp === 1) return { kind: "empty-result" }
    if (step < 0 && cmp === -1) return { kind: "empty-result" }
  }

  if (cmp === 0) {
    return { kind: "single-index", itemModeForm: itemModeForm(from) }
  }

  const absStep = Math.abs(step)
  if (step === -1 && from === "last" && to === "1") {
    return { kind: "items", text: "all items in reverse order" }
  }

  let text = `items ${compactForm(from)} through ${compactForm(to)}`
  if (absStep === 1 && step < 0) {
    text += " in reverse order"
  } else if (absStep > 1 && step > 0) {
    text += ` (every ${ordinal(absStep)} item)`
  } else if (absStep > 1 && step < 0) {
    text += ` (every ${ordinal(absStep)} item, in reverse)`
  }
  return { kind: "items", text }
}

/**
 * One term of a list expression, as {@link parseListExpression} reads it: an
 * index token (`"2"`, `"last"`, `"last-1"`), or a range of two tokens walked
 * by a whole step (never 0).
 */
export type SelectorListTerm =
  | { readonly kind: "index"; readonly token: string }
  | { readonly kind: "range"; readonly from: string; readonly to: string; readonly step: number }

type ListTerm = SelectorListTerm

type ParseResult =
  | { ok: true; terms: ListTerm[] }
  | { ok: false; error: string }

/**
 * Core list-expression parser. Returns structured terms on success or a
 * specific error message on failure. Empty input → zero terms (not an error).
 * Error messages are surfaced unchanged in the edge-config tooltip, so they
 * must stay stable:
 *   - "Empty item between commas"
 *   - "Invalid index: <token>"
 *   - "Range missing endpoint: <term>"
 *   - "Step must be an integer"
 */
function parseListTerms(expr: string): ParseResult {
  if (expr === "") return { ok: true, terms: [] }
  const terms: ListTerm[] = []
  const raw = expr.split(",")
  for (const rawTerm of raw) {
    const term = rawTerm.trim()
    if (term === "") return { ok: false, error: "Empty item between commas" }
    const rangeIdx = term.indexOf("..")
    if (rangeIdx === -1) {
      if (!isValidIndexToken(term)) return { ok: false, error: `Invalid index: ${term}` }
      terms.push({ kind: "index", token: term })
      continue
    }
    const left = term.slice(0, rangeIdx).trim()
    const rightWithStep = term.slice(rangeIdx + 2).trim()
    if (left === "" || rightWithStep === "") {
      return { ok: false, error: `Range missing endpoint: ${term}` }
    }
    const colonIdx = rightWithStep.indexOf(":")
    const right = colonIdx === -1 ? rightWithStep : rightWithStep.slice(0, colonIdx).trim()
    const stepStr = colonIdx === -1 ? null : rightWithStep.slice(colonIdx + 1).trim()
    if (right === "") return { ok: false, error: `Range missing endpoint: ${term}` }
    if (!isValidIndexToken(left)) return { ok: false, error: `Invalid index: ${left}` }
    if (!isValidIndexToken(right)) return { ok: false, error: `Invalid index: ${right}` }
    let step = 1
    if (stepStr !== null) {
      if (!/^-?\d+$/.test(stepStr)) return { ok: false, error: "Step must be an integer" }
      const parsed = parseInt(stepStr, 10)
      step = parsed === 0 ? 1 : parsed
    }
    terms.push({ kind: "range", from: left, to: right, step })
  }
  return { ok: true, terms }
}

function buildListSelectionPhrase(expr: string): SelectionPhrase {
  const result = parseListTerms(expr)
  if (!result.ok) return { kind: "empty-result" }
  if (result.terms.length === 0) return { kind: "items", text: "items" } // unreachable via callers; default-config catches empty

  const normalized = result.terms.map<ListTerm>((t) => {
    if (t.kind === "range") {
      const cmp = compareTokens(t.from, t.to)
      if (cmp === 0) return { kind: "index", token: t.from }
    }
    return t
  })

  if (normalized.length === 1 && normalized[0].kind === "index") {
    return { kind: "single-index", itemModeForm: itemModeForm(normalized[0].token) }
  }

  const rendered = normalized.map((t) => {
    if (t.kind === "index") return compactForm(t.token)
    let text = `${compactForm(t.from)} through ${compactForm(t.to)}`
    const absStep = Math.abs(t.step)
    if (absStep === 1 && t.step < 0) {
      if (t.from === "last" && t.to === "1") return "all items in reverse"
      text += " in reverse"
    } else if (absStep > 1 && t.step > 0) {
      text += ` (every ${ordinal(absStep)})`
    } else if (absStep > 1 && t.step < 0) {
      text += ` (every ${ordinal(absStep)}, in reverse)`
    }
    return text
  })

  let joined: string
  if (rendered.length === 1) {
    joined = rendered[0]
  } else if (rendered.length === 2) {
    joined = `${rendered[0]} and ${rendered[1]}`
  } else {
    const head = rendered.slice(0, -1).join(", ")
    joined = `${head}, and ${rendered[rendered.length - 1]}`
  }
  return { kind: "items", text: `items ${joined}` }
}

/**
 * Run the selector against `items`. Returns the picked subset plus the
 * complement (`rest`). For modes that pick by index, `rest` is computed by
 * index exclusion (not value) so duplicate items are handled correctly.
 */
export function runSelector(items: string[], config: SelectorConfig): SelectorResult {
  if (items.length === 0) return { picked: [], rest: [] }

  switch (config.mode) {
    case "item": {
      const idx = resolveIndex(config.itemIndex ?? "1", items.length, "1")
      return splitByIndices(items, [idx])
    }
    case "range": {
      const indices = applyRangeIndices(items.length, config.rangeFrom, config.rangeTo, config.rangeStep)
      return splitByIndices(items, indices)
    }
    case "list": {
      const indices = resolveListExpression(config.listExpression ?? "", items.length)
      return splitByIndices(items, indices)
    }
    case "random":
      return selectRandom(items, config.randomCount ?? 1, config.seed)
    case "modulo":
      return selectByModulo(items, config.moduloDivisor)
    case "predicate":
      return selectByPredicate(items, config)
    case "named-key":
      return selectByNamedKey(items, config.namedKeyField, config.namedKeyValue)
    default:
      return { picked: [], rest: items.slice() }
  }
}

/**
 * Partition `items` into picked (indices ∈ pickedIndices, in their original
 * order in the source list) and rest (everything else). Deduplicates
 * `pickedIndices` so passing the same index twice doesn't double-count.
 */
function splitByIndices(items: string[], pickedIndices: number[]): SelectorResult {
  const pickedSet = new Set(pickedIndices.filter((i) => i >= 0 && i < items.length))
  const picked: string[] = []
  const rest: string[] = []
  for (let i = 0; i < items.length; i++) {
    if (pickedSet.has(i)) picked.push(items[i])
    else rest.push(items[i])
  }
  return { picked, rest }
}

/**
 * Returns the indices that `applyRange` would pick. Extracted so `runSelector`
 * range mode can compute the exact picked-index set (`items.indexOf(value)`
 * would return the wrong duplicate when the list contains repeated values).
 */
export function applyRangeIndices(
  length: number,
  from?: string,
  to?: string,
  step?: number,
): number[] {
  if (length === 0) return []
  const fromIdx = resolveIndex(from ?? "1", length, "1")
  const toIdx = resolveIndex(to ?? "last", length, "last")
  const effectiveStep = selectorRangeStep(step)
  if (effectiveStep > 0 && fromIdx > toIdx) return []
  if (effectiveStep < 0 && fromIdx < toIdx) return []
  const result: number[] = []
  if (effectiveStep > 0) {
    for (let i = fromIdx; i <= toIdx; i += effectiveStep) result.push(i)
  } else {
    for (let i = fromIdx; i >= toIdx; i += effectiveStep) result.push(i)
  }
  return result
}

/** mulberry32 PRNG — deterministic given a seed (any 32-bit signed integer).
 *
 * TWIN WARNING: backend/src/providers/video/audio-fx.ts carries its own
 * private mulberry32 (cosmetically different — `>>> 0` seed masking — but the
 * same sequence). The two are deliberately INDEPENDENT and both frozen: the
 * audio-fx copy seeds every reverb impulse response that the committed
 * characterization goldens (and every customer's rendered reverb waveform)
 * are pinned to. Do NOT "deduplicate" them into one shared export or "sync"
 * one to match the other — a change to either sequence is a silent behavior
 * change in its domain. */
function mulberry32(seed: number): () => number {
  let a = seed | 0
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Hash a seed string to a 32-bit integer (FNV-1a variant). */
function hashSeed(s: string): number {
  let h = 2166136261 | 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h
}

/**
 * Pick `count` items uniformly at random without replacement.
 * If `seed` is non-empty, the PRNG is seeded deterministically.
 * Otherwise `Math.random` is used (fresh randomness per call).
 */
export function selectRandom(items: string[], count: number, seed?: string): SelectorResult {
  if (items.length === 0) return { picked: [], rest: [] }
  const k = Math.max(0, Math.min(count, items.length))
  const rand = seed && seed.length > 0 ? mulberry32(hashSeed(seed)) : Math.random
  // Partial Fisher-Yates: shuffle the first k positions, pick those indices.
  const indices = items.map((_, i) => i)
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(rand() * (indices.length - i))
    ;[indices[i], indices[j]] = [indices[j], indices[i]]
  }
  return splitByIndices(items, indices.slice(0, k))
}

/**
 * Pick a single item at `divisor % items.length`. Non-numeric `divisor`
 * falls back to index 0. Caller is responsible for resolving any
 * `{NodeLabel}` template refs in `divisor` BEFORE calling this — see
 * `resolveSelectorRefs`.
 */
export function selectByModulo(items: string[], divisor: string | undefined): SelectorResult {
  if (items.length === 0) return { picked: [], rest: [] }
  const n = divisor ? Number.parseInt(divisor.trim(), 10) : NaN
  const safeN = Number.isFinite(n) ? n : 0
  const idx = ((safeN % items.length) + items.length) % items.length
  return splitByIndices(items, [idx])
}

/**
 * Pick items whose parsed JSON satisfies the predicate. `match: "first"`
 * (default) stops at the first hit; `"all"` collects every hit.
 *
 * Reuses the filter-list condition evaluator so operator semantics
 * (numeric coercion on `=`/`!=`, locale-aware ordering, case-sensitive
 * text ops) stay identical to the Filter List node.
 */
export function selectByPredicate(
  items: string[],
  config: SelectorConfig,
): SelectorResult {
  if (items.length === 0) return { picked: [], rest: [] }
  // Default operator to "=" so the UI's visual default (selector-config.tsx
  // shows `op={config.predicateOp ?? "="}`) matches runtime; first-time
  // predicate use without explicitly setting an operator used to silently
  // return picked=[].
  // predicateField is intentionally allowed to be empty/undefined —
  // evaluateCondition treats an empty path as "compare against the whole
  // item" (filter-condition.ts:161), matching the UI placeholder hint
  // "blank = whole item" on the field input.
  const op = config.predicateOp ?? "="
  // Pass caseSensitive explicitly. evaluateCondition defaults undefined to
  // `true` (case-sensitive) to preserve legacy callers, but the selector
  // UI checkbox shows unchecked by default — so undefined config must map
  // to case-INsensitive at runtime to match what the user sees.
  const opts = { caseSensitive: config.predicateCaseSensitive ?? false }
  const matchAll = config.predicateMatch === "all"
  const cond = {
    id: "selector-predicate",
    field: config.predicateField ?? "",
    operator: op,
    value: config.predicateValue ?? "",
    valueType: "static" as const,
  }
  const matchedIndices: number[] = []
  for (let i = 0; i < items.length; i++) {
    const parsed = tryParseJson(items[i])
    const hit = evaluateCondition(parsed, items[i], cond, undefined, opts)
    if (hit) {
      matchedIndices.push(i)
      if (!matchAll) break
    }
  }
  return splitByIndices(items, matchedIndices)
}

/**
 * Shortcut for `predicate(op="=", match="first")` — pick the first item
 * whose `field` strictly equals `value`. Implemented as a thin wrapper
 * so the UI can offer a 2-field form ("look up by name") instead of the
 * full 4-field predicate form.
 */
export function selectByNamedKey(
  items: string[],
  field: string | undefined,
  value: string | undefined,
): SelectorResult {
  return selectByPredicate(items, {
    mode: "predicate",
    predicateField: field,
    predicateOp: "=",
    predicateValue: value,
    predicateMatch: "first",
  })
}

/**
 * Returns a new SelectorConfig with `{NodeLabel}` refs and `{{trigger.*}}` /
 * `{{now}}` / `{{last_N_*:N}}` template tokens resolved in the four
 * template-aware fields: moduloDivisor, predicateValue, namedKeyValue, seed.
 * All other fields are passed through unchanged. Callers must build
 * `variables` via `buildConditionVariables` (or equivalent) BEFORE calling.
 *
 * Other selector fields (itemIndex, range/list expressions, randomCount, etc.)
 * are treated as literals — they have their own selector-lib syntax and are
 * not resolved against the variable space.
 *
 * Token resolution matches `resolveConditionValue` exactly (both reuse
 * `substituteTriggerTokens`) so the selector's `{{trigger.foo}}` semantics
 * stay in lockstep with filter-list / router conditions.
 *
 * Pure: returns a new object; the input config is not mutated.
 */
export function resolveSelectorRefs(
  config: SelectorConfig,
  triggerData: Record<string, unknown> | undefined,
  variables: ReadonlyMap<string, string>,
): SelectorConfig {
  const resolve = (v: string | undefined): string | undefined => {
    if (v == null) return v
    const refsResolved = resolveNodeRefs(v, variables)
    return substituteTriggerTokens(refsResolved, triggerData)
  }
  return {
    ...config,
    moduloDivisor: resolve(config.moduloDivisor),
    predicateValue: resolve(config.predicateValue),
    namedKeyValue: resolve(config.namedKeyValue),
    seed: resolve(config.seed),
  }
}
