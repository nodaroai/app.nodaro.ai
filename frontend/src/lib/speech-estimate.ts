/**
 * Length-based speech pricing — the EDITOR's estimator, the mirror of the
 * backend's `lib/speech-estimate.ts`: what a Text to Speech or Text to Dialogue
 * NODE will send, as far as its data can tell, and the price the pill, the
 * config panel and the Run total quote for it: the server's own answer for the
 * whole request (`<model>:per-100-chars:<N>u`), never a client-side product of
 * a unit price and a count. One fixture pins the two engines case for case,
 * credits included (tools/fixtures/speech-estimate-cases.json).
 *
 * Exact when the text is literal on the node (pre/post text applied, then the
 * one counter: clamp to the run-as model's cap, its tags as the model takes
 * them — kept, rewritten to its own `<angle>` tags, or stripped). Unknown — a connected text, a `{Reference}`, a field
 * mapping, no text — prices at the model's cap, or at an exposed input's
 * character limit: an estimate may over-quote, never under-quote.
 *
 * Pure, and it never reads the flag: the server serves a model's
 * `<model>:per-100-chars` row (and its `:<N>u` request prices) only while it
 * prices speech by length, so the unit price the caller passes in (from the
 * price cache) IS the flag. No price → `speechQuote` is undefined → every
 * surface quotes today's flat row.
 */
import {
  DEFAULT_TTS_PROVIDER,
  dialogueProviderOf,
  getDialogueCapabilities,
  getMaxTtsChars,
} from "@nodaro/shared/models"
import {
  MODEL_CATALOG,
  TTS_FALLBACK_PROVIDER,
  canonicalTtsProvider,
  getTtsCapabilities,
  ttsAngleTags,
} from "@nodaro/shared/model-catalog"
import {
  readPromptAffixes,
} from "@nodaro/shared/nodes"
import {
  SPEECH_FLOOR_UNITS,
  SPEECH_PER_1K_CREDIT_SUFFIX,
  SPEECH_UNIT_CREDIT_SUFFIX,
  speechPriceUnits,
  speechQuoteCreditId,
  speechRowUnits,
  speechUnitCreditId,
} from "@nodaro/shared/credits"
import { angleTagGrowth, applyPromptAffixes, sentDialogueChars, sentSpeechText } from "@nodaro/prompts/prompt-fields"

export const SPEECH_NODE_TYPES: ReadonlySet<string> = new Set(["text-to-speech", "text-to-dialogue"])
/** A `{Label}` reference — resolved at run time, so its length (and its words) are unknown now. */
export const REFERENCE = /\{[^{}]+\}/
const NO_REFS: ReadonlyMap<string, string> = new Map()

/** Whether a price identifier is a speech model's RATE row (`:per-100-chars`, or `:per-1k-chars` for a model quoted per 1,000) — priced by this estimator, never a variant of the model (the model pickers' range skips it). */
export function isSpeechUnitRow(identifier: string): boolean {
  return identifier.endsWith(SPEECH_UNIT_CREDIT_SUFFIX) || identifier.endsWith(SPEECH_PER_1K_CREDIT_SUFFIX)
}

/**
 * The text-to-speech model a request RUNS as — the backend's `speechRunsAs`
 * (the egress seam's `ttsModelKey`): the legacy alias resolved; a missing,
 * unknown or non-string id (node data written straight into workflow JSON)
 * runs as the fallback model.
 */
export function speechRunsAs(provider: unknown): string {
  if (typeof provider !== "string") return TTS_FALLBACK_PROVIDER
  const id = canonicalTtsProvider(provider)
  // A text-to-speech model is a catalog entry that lists the `tts` mode (the
  // backend's wire-model table has exactly those rows). Own properties only.
  return Object.hasOwn(MODEL_CATALOG, id) && MODEL_CATALOG[id]!.modes.includes("tts") ? id : TTS_FALLBACK_PROVIDER
}

/** Characters of `text` the worker will send on `provider` — `sentSpeechText`, the server's one rule: its tags as the model takes them (kept, rewritten or stripped) and its cap (on an angle-tag model applied after the rewrite). */
export function billableSpeechChars(provider: unknown, text: unknown): number {
  if (typeof text !== "string") return 0
  return sentSpeechText(text, getTtsCapabilities(speechRunsAs(provider)))
    .length
}

/** Characters of a dialogue script: each line as it is sent, summed, at most the dialogue model's total cap (`sentDialogueChars`). */
export function billableDialogueChars(lines: unknown, provider?: unknown): number {
  // Each line as it is sent (on Gemini 3.8 its tags rewritten, then the cap), summed, at most the model's total cap.
  return sentDialogueChars(lines, getDialogueCapabilities(provider))
}

/** The backend's omitted-provider rule (lib/omitted-tts-provider.ts): the default model up to its own cap, turbo above it. */
function resolveOmittedTtsProvider(text: string): string {
  return text.length <= getMaxTtsChars(DEFAULT_TTS_PROVIDER) ? DEFAULT_TTS_PROVIDER : "elevenlabs-turbo"
}

export interface SpeechEstimateChars {
  chars: number
  /** True when `chars` is the literal text the run will send; false when it is a ceiling. */
  exact: boolean
  /** The run-as model's per-request cap. */
  cap: number
  /** The model whose unit row prices this node. */
  runsAs: string
}

/** What the graph says about a node's text — resolved by `upstreamSpeechText`, so the estimate stays pure. */
export interface SpeechEstimateContext {
  /**
   * The largest character limit among the exposed app inputs that may feed this
   * node's text (its own `directText`, the upstream Text node's `text`) when
   * EVERY unknown source has one. A set limit also marks the wire as unknown.
   */
  textCap?: number
  /** The node's own `directText` is an exposed app input: its stored value is a placeholder, not the text that runs. */
  exposed?: boolean
  /** The literal text of the one Text node wired into `prompt` (possibly blank) — the run sends exactly this when it is not blank, plus the affixes. */
  upstreamText?: string
  /** An edge feeds `prompt` whose text cannot be read now (not a literal Text node, an exposed input with no limit, several edges, a {Reference}): it can be any length up to the cap, and it outranks any literal fallback on the node. */
  wireUnknown?: boolean
}

function mapped(data: Record<string, unknown>, field: string): boolean {
  const mappings = data.fieldMappings
  return !!mappings && typeof mappings === "object" && field in (mappings as Record<string, unknown>)
}

/** The run's own test for a usable text (resolve-prompt.ts `present`): non-blank after trim. */
const present = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0

/**
 * The text a Text to Speech node will send, or undefined when it arrives at run
 * time. Follows the run's precedence (computeNodePrompt): a direct node uses
 * its own text when it is not blank, else the wire; a connected node uses the
 * wire when it is not blank, else its own text. A blank text is absent, so it
 * falls through — and an unreadable wire outranks any literal fallback.
 */
function speechTextOf(data: Record<string, unknown>, ctx: SpeechEstimateContext): string | undefined {
  const direct = (data.textSource ?? "connected") === "direct"
  if (ctx.exposed) {
    // An exposed own text is a placeholder: unknown when it is the text that runs,
    // and whenever the wire is blank (a direct node's value, or a connected node's fallback).
    if (direct || (ctx.upstreamText !== undefined && !present(ctx.upstreamText))) return undefined
  }
  const own = typeof data.directText === "string" ? data.directText : undefined
  const wireUnknown = ctx.wireUnknown === true || ctx.textCap !== undefined
  let core: string | undefined
  if (direct) {
    if (mapped(data, "directText")) return undefined
    if (present(own)) core = own
    else if (present(ctx.upstreamText)) core = ctx.upstreamText
    else if (wireUnknown) return undefined
    else core = own
  } else if (present(ctx.upstreamText)) {
    core = ctx.upstreamText
  } else if (wireUnknown) {
    return undefined
  } else if (ctx.upstreamText !== undefined) {
    // A wired Text node that is blank: the run falls back to the node's own text.
    if (mapped(data, "directText")) return undefined
    core = own
  }
  if (core === undefined) return undefined
  // The run wraps the text in the node's pre/post text; with no references to
  // resolve, a `{…}` that survives — in the core or an affix — is resolved at
  // run time: its length is unknown now.
  const text = applyPromptAffixes(core, readPromptAffixes(data), NO_REFS)
  return REFERENCE.test(text) ? undefined : text
}

export function speechEstimateChars(nodeType: string, data: Record<string, unknown>, ctx: SpeechEstimateContext = {}): SpeechEstimateChars {
  const textCap = ctx.textCap
  if (nodeType === "text-to-dialogue") {
    const model = dialogueProviderOf(data.provider)
    const cap = getDialogueCapabilities(model).maxChars
    const lines = Array.isArray(data.dialogue) && !mapped(data, "dialogue") ? data.dialogue : undefined
    const literal = lines?.every((l) => typeof (l as { text?: unknown } | null)?.text === "string" && !REFERENCE.test((l as { text: string }).text))
    if (lines && literal) return { chars: billableDialogueChars(lines, model), exact: true, cap, runsAs: model }
    return { chars: Math.min(textCap ?? cap, cap), exact: false, cap, runsAs: model }
  }
  const text = speechTextOf(data, ctx)
  const named = typeof data.provider === "string" && data.provider && !mapped(data, "provider") ? data.provider : undefined
  // Omitted provider: the length rule on literal text; the default model when the text is unknown.
  const runsAs = speechRunsAs(named ?? (text !== undefined ? resolveOmittedTtsProvider(text) : DEFAULT_TTS_PROVIDER))
  const cap = getMaxTtsChars(runsAs)
  if (text !== undefined) return { chars: billableSpeechChars(runsAs, text), exact: true, cap, runsAs }
  return { chars: limitedChars(runsAs, cap, textCap, data), exact: false, cap, runsAs }
}

/**
 * The ceiling of an unknown text: the model's cap, or — under an input limit —
 * the longest text the limit admits AS THE RUN SENDS IT, i.e. wrapped in the
 * node's pre/post text (a plain-letter filler is the widest join), clamped and
 * tag-stripped by the one counter. A {Reference} in an affix is unknown: the cap.
 */
function limitedChars(runsAs: string, cap: number, textCap: number | undefined, data: Record<string, unknown>): number {
  if (textCap === undefined) return cap
  const wrapped = applyPromptAffixes("a".repeat(Math.min(textCap, cap)), readPromptAffixes(data), NO_REFS)
  if (REFERENCE.test(wrapped)) return cap
  return billableSpeechChars(runsAs, wrapped)
}

/**
 * The characters a speech node is PRICED at: its script (`speechEstimateChars`)
 * and, on an angle-tag model (Gemini 3.8), the most an input it does not know
 * yet can grow when its tags are rewritten (`[pause]` → `<short pause>`, ×13/7:
 * the worst case is listed, decided 2026-11-13) — the INPUT part only, under
 * its limit: a literal pre/post text is already counted exactly as it is sent.
 * Never above the cap. The price's count only: the script's length for timing
 * (the backend's listed voice seconds) is `speechEstimateChars`, which never
 * grows.
 */
export function speechPriceChars(nodeType: string, data: Record<string, unknown>, ctx: SpeechEstimateContext = {}): SpeechEstimateChars {
  const script = speechEstimateChars(nodeType, data, ctx)
  if (script.exact || ctx.textCap === undefined || script.chars >= script.cap) return script
  // A dialogue's script under a limit is all input (no pre/post text); a Gemini 3.8 dialogue grows as one speaker does.
  const sheet = nodeType === "text-to-dialogue" ? getDialogueCapabilities(script.runsAs) : undefined
  const tags = sheet ? (sheet.tagSyntax === "angle" ? sheet.tags ?? [] : undefined) : ttsAngleTags(script.runsAs)
  if (!tags) return script
  const input = Math.min(ctx.textCap, script.cap)
  return { ...script, chars: Math.min(script.cap, script.chars + Math.ceil(input * (angleTagGrowth(tags) - 1))) }
}

export interface SpeechQuote extends SpeechEstimateChars {
  /**
   * The model's rate row — `<model>:per-100-chars` (one started 100 characters), or `<model>:per-1k-chars` for a
   * model quoted per 1,000 (`speechRowUnits` 10) — and the flag (served only while speech is priced by length).
   */
  id: string
  /** The row's price as the server serves it (per started 100 characters, or per 1,000 on a per-1K row). */
  unit: number
  /** Started hundreds, at least the floor. */
  units: number
  /** `<model>:per-100-chars:<N>u` — the id of this request's whole price. */
  quoteId: string
  /**
   * The Run cost (the ceiling when the text is unknown): the server's price for
   * `quoteId` — the request priced as one whole, as it is reserved. Until that
   * price is cached, `unit × units`, which is never below it.
   */
  credits: number
  /** True when `credits` is the server's answer for `quoteId`; false while it is the `unit × units` bound. */
  served: boolean
  /**
   * The (id, units) a run estimate prices this node at: (`quoteId`, 1) once its
   * price is cached, else (unit row, `units`). `getModelIdentifier` and the
   * units estimator both read it from one call, so they flip together — never
   * the whole price times the units.
   */
  priced: { id: string; units: number }
  /** Set when the text is unknown: from the floor up to the ceiling the quote prices. */
  range?: { min: number; max: number }
}

/**
 * The quote for a speech node, or undefined when the node is not speech OR
 * the server does not serve its unit row (`priceOf` answers undefined —
 * length pricing off, or a cold cache): the caller then quotes the flat row
 * with units 1, today's number. Every id and count comes from this one call.
 */
export function speechQuote(
  nodeType: string,
  data: Record<string, unknown>,
  ctx: SpeechEstimateContext,
  priceOf: (creditId: string) => number | undefined,
): SpeechQuote | undefined {
  if (!SPEECH_NODE_TYPES.has(nodeType)) return undefined
  const chars = speechPriceChars(nodeType, data, ctx)
  const id = speechUnitCreditId(chars.runsAs)
  const unit = priceOf(id)
  if (unit === undefined) return undefined
  const units = speechPriceUnits(chars.chars)
  const quoteId = speechQuoteCreditId(chars.runsAs, units)
  const whole = priceOf(quoteId)
  const served = whole !== undefined
  // Units one row prices: 1, or 10 on a per-1,000-characters row. Until the whole price is cached the bound
  // must stay at or above it: on a per-1K row the request is rounded up once below the row, so one more row's
  // price covers that rounding whatever the markup.
  const rowUnits = speechRowUnits(chars.runsAs)
  const credits = whole ?? (rowUnits === 1 ? unit * units : Math.ceil((unit * units) / rowUnits) + unit)
  // The same bound for the (id, units) pair a run estimate multiplies: one more row on a per-1K row.
  const priced = served ? { id: quoteId, units: 1 } : { id, units: rowUnits === 1 ? units : units / rowUnits + 1 }
  if (chars.exact) return { ...chars, id, unit, units, quoteId, credits, served, priced }
  const min = priceOf(speechQuoteCreditId(chars.runsAs, SPEECH_FLOOR_UNITS)) ?? Math.ceil((SPEECH_FLOOR_UNITS * unit) / rowUnits)
  return { ...chars, id, unit, units, quoteId, credits, served, priced, range: { min: Math.min(min, credits), max: credits } }
}

/**
 * Every id a speech node's quote reads: the unit row (the flag), the whole
 * request's price, and — for a text that arrives at run time — the floor's.
 * Fetched together, one round trip makes the quote exact; a server that prices
 * speech flat answers all of them `missing`.
 */
export function speechQuoteIds(nodeType: string, data: Record<string, unknown>, ctx: SpeechEstimateContext): string[] {
  if (!SPEECH_NODE_TYPES.has(nodeType)) return []
  const chars = speechPriceChars(nodeType, data, ctx)
  const ids = [speechUnitCreditId(chars.runsAs), speechQuoteCreditId(chars.runsAs, speechPriceUnits(chars.chars))]
  if (!chars.exact) ids.push(speechQuoteCreditId(chars.runsAs, SPEECH_FLOOR_UNITS))
  return [...new Set(ids)]
}

type GraphNode = { id?: string; type?: string; data?: unknown }
type GraphEdge = { source?: string; target: string; targetHandle?: string | null }

/** Every exposed text input, "<nodeId>:<field>" → its limit, or null when it has none; absent = not exposed. (In the editor: `{}`.) */
export type ExposedTextCaps = Readonly<Record<string, number | null>>

/**
 * The one-hop rule for the text a speech node is fed (the common published-app
 * shape is a Text node → Text to Speech, with the app input ON THE TEXT NODE):
 * the ONE edge into `prompt` (a null handle counts — the input resolver's
 * `inputs.prompt = output` fallback) from a `text-prompt` node whose `text` is
 * literal and NOT exposed → that text (`upstreamText`, which may be blank);
 * exposed with a limit → that limit; exposed without one, any other source, or
 * a {Reference} → unknown (`wireUnknown`). SEVERAL edges into `prompt` are
 * unknown: the run keeps the one it routes last, which depends on the resolver,
 * so no single edge may price the node. The node's own exposed `directText` is
 * read the same three ways. Both are resolved for a direct AND a connected
 * node, because a blank text falls through to the other.
 */
export function upstreamSpeechText(node: GraphNode, nodes: ReadonlyArray<GraphNode>, edges: ReadonlyArray<GraphEdge>, caps: ExposedTextCaps): SpeechEstimateContext {
  if (!node.id) return {}
  // The limit of every source whose text is unknown now (null = no limit).
  const limits: Array<number | null> = []
  const ctx: { exposed?: true; upstreamText?: string } = {}
  const into = edges.filter((e) => e.target === node.id && (e.targetHandle === "prompt" || e.targetHandle == null))
  let wireUnknown = false
  if (into.length > 0) {
    const first = into[0]!
    const source = into.length === 1 && first.source ? nodes.find((n) => n.id === first.source) : undefined
    const text = (source?.data as Record<string, unknown> | undefined)?.text
    if (!source || source.type !== "text-prompt") {
      wireUnknown = true
      limits.push(null)
    } else if (Object.hasOwn(caps, `${source.id}:text`)) {
      wireUnknown = true
      limits.push(caps[`${source.id}:text`] ?? null)
    } else if (typeof text === "string" && !REFERENCE.test(text)) {
      ctx.upstreamText = text
    } else {
      wireUnknown = true
      limits.push(null)
    }
  }
  // The node's own exposed `directText`: the text that runs on a direct node; on
  // a connected node only the fallback for a blank wired text (with no wire, or an
  // unreadable one, a connected node's text arrives some other way: the cap).
  const ownKey = `${node.id}:directText`
  if (Object.hasOwn(caps, ownKey) && (((node.data as Record<string, unknown> | undefined)?.textSource ?? "connected") === "direct" || (ctx.upstreamText !== undefined && ctx.upstreamText.trim() === ""))) {
    ctx.exposed = true
    limits.push(caps[ownKey] ?? null)
  }
  const capped = limits.length > 0 && limits.every((l): l is number => l !== null)
  return {
    ...ctx,
    ...(capped ? { textCap: Math.max(...(limits as number[])) } : {}),
    ...(wireUnknown && !capped ? { wireUnknown: true } : {}),
  }
}

/** Today's flat row for a speech node: the stored model (the default when none) / the dialogue model it runs as. */
export function speechFlatId(nodeType: string, data: Record<string, unknown>): string {
  if (nodeType === "text-to-dialogue") return dialogueProviderOf(data.provider)
  return (typeof data.provider === "string" && data.provider) || DEFAULT_TTS_PROVIDER
}

/**
 * The price ids the speech nodes among `nodes` read (each once): every node's
 * `speechQuoteIds`, on the model its estimate runs as. A pre-run estimate
 * fetches these beside the flat ids, so a node with no pill mounted still
 * learns that the server prices speech by length — and what its request costs.
 */
export function speechPriceIdsFor(nodes: ReadonlyArray<GraphNode>, allNodes: ReadonlyArray<GraphNode>, edges: ReadonlyArray<GraphEdge>): string[] {
  const ids = new Set<string>()
  for (const node of nodes) {
    if (!node.type || !SPEECH_NODE_TYPES.has(node.type)) continue
    const data = (node.data ?? {}) as Record<string, unknown>
    for (const id of speechQuoteIds(node.type, data, upstreamSpeechText(node, allNodes, edges, {}))) ids.add(id)
  }
  return [...ids]
}
