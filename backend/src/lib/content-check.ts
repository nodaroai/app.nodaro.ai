/**
 * THE CONTENT CHECK — host side of the seam a plugin's checker plugs into
 * (`private-plugins/content-check-contract.ts`). Content-free, like the
 * deployment seams it sits beside (`lib/job-policy.ts`, `lib/content-guard.ts`):
 * what a checker looks for, and how, is the deployment's; none of it is in
 * this repository. With no checker registered, every hook returns at its first
 * line and the platform is byte-identical.
 *
 * DOCTRINE (decided 2026-12-08):
 *
 *   - The checker declares whether a check that cannot answer stops the run
 *     (`ContentChecker.onFailure`): one that throws, answers in a shape the
 *     platform does not read, or gives no answer within its own `maxWaitMs`
 *     is recorded with its `check_error`, as `blocked` or as `skipped` by that
 *     declaration, in every mode. A job's own end is never such a failure.
 *   - The platform waits as long as the checker says (`maxWaitMs`), kept
 *     between {@link CONTENT_CHECK_MIN_WAIT_MS} and the platform's backstop
 *     (`CONTENT_CHECK_BACKSTOP_MS`).
 *   - The PLATFORM maps an answer to what happens, per the hook's mode, never
 *     the checker: in `record` a `fail` is recorded as `would_block` and the
 *     run goes on, a replacement is recorded as `would_rewrite` and the
 *     original text is sent; in `enforce` (decided 2026-12-09) a `fail` is
 *     `blocked` and a replacement is sent in place of the original text,
 *     recorded as `rewritten`; `severe: true` blocks in every mode.
 *   - The platform owns the words a person is shown and the record's shape:
 *     what a checker writes to the record is kept only as short words and
 *     figures (`cleanContentCheckRecord`), never a text or an address.
 *
 * This file is a registry and pure rules: it imports nothing from `workers/`,
 * `lib/queue.js` or `ee/` (`content-check-imports.test.ts`). The run lives in
 * `content-check-run.ts`, the host tools in `content-check-tools.ts`, the
 * settings in `content-check-settings.ts`, the record in `content-check-audit.ts`.
 */
import { z } from "zod"
import type {
  ContentCheckAnswer,
  ContentCheckFailureEffect,
  ContentCheckItem,
  ContentCheckMode,
  ContentCheckRecord,
  ContentCheckSettingField,
  ContentCheckSupplier,
  ContentCheckTools,
  ContentChecker,
} from "./private-plugins/content-check-contract.js"

export type {
  ContentCheckAnswer,
  ContentCheckFailureEffect,
  ContentCheckFrameSampling,
  ContentCheckHook,
  ContentCheckItem,
  ContentCheckKieTask,
  ContentCheckKieTaskResult,
  ContentCheckMode,
  ContentCheckRecord,
  ContentCheckRequest,
  ContentCheckSampledFrame,
  ContentCheckSampledFrames,
  ContentCheckSampleFramesOptions,
  ContentCheckSettingField,
  ContentCheckSupplier,
  ContentCheckTools,
  ContentChecker,
} from "./private-plugins/content-check-contract.js"

/** What a person is told when a request is stopped. Names no rule, on purpose. */
export const CONTENT_CHECK_REQUEST_MESSAGE = "This request isn't allowed under our content rules."
/** What a person is told when a result is stopped. */
export const CONTENT_CHECK_RESULT_MESSAGE = "This result was blocked by our content rules."
/**
 * What a person is told when a result is stopped and its charge is kept
 * (decided 2026-12-09): `enforce`, on a deployment with credits, a block that
 * is the check's own answer (never a check that could not answer).
 */
export const CONTENT_CHECK_RESULT_KEPT_MESSAGE = "This result was blocked by our content rules. Credits for this run are not returned."
/** The machine reason a stopped run carries. */
export const CONTENT_CHECK_BLOCK_REASON = "content-check"

/** The longest the platform waits for an answer, whatever the checker asks (`maxWaitMs` above it is cut to it). */
export const CONTENT_CHECK_BACKSTOP_MS = 300_000
/** The shortest wait a checker may ask for (`maxWaitMs` below it is raised to it). */
export const CONTENT_CHECK_MIN_WAIT_MS = 1_000

/** What the record says happened. */
export type ContentCheckDecision = "pass" | "would_block" | "would_rewrite" | "rewritten" | "blocked" | "skipped"

/** Why a check gave no usable answer (the record's `check_error`); what it does to the run is the checker's `onFailure`. */
export type ContentCheckError = "threw" | "timed_out" | "malformed"

interface ModeEffect {
  /** What a `fail` answer becomes. */
  readonly onFail: "would_block" | "blocked"
  /** Whether a replacement the checker sends is applied to the request. */
  readonly appliesReplacement: boolean
}

/**
 * THE mode table: every mode a hook can run in, and what it does with an
 * answer. Adding a mode is one row here; the settings, the run and the record
 * all read their modes from this table.
 *
 * - `record`: a `fail` is recorded as a block that would have happened, and a
 *   replacement as one that would have been made; the run goes on as asked.
 * - `enforce`: a `fail` stops the run (a request before it is sent, a result
 *   before it is delivered), and a replacement is what is sent.
 */
const ACTIVE_MODE_EFFECTS = {
  record: { onFail: "would_block", appliesReplacement: false },
  enforce: { onFail: "blocked", appliesReplacement: true },
} as const satisfies Record<ContentCheckMode, ModeEffect>

/** A mode a hook runs in. */
export type ContentCheckActiveMode = keyof typeof ACTIVE_MODE_EFFECTS
/** A hook's setting: off, or one of the modes. */
export type ContentCheckSettingMode = "off" | ContentCheckActiveMode

export const CONTENT_CHECK_ACTIVE_MODES = Object.keys(ACTIVE_MODE_EFFECTS) as readonly ContentCheckActiveMode[]
export const CONTENT_CHECK_SETTING_MODES: readonly ContentCheckSettingMode[] = ["off", ...CONTENT_CHECK_ACTIVE_MODES]

/** Whether a hook in `mode` sends the texts the checker answers in place of a request's own. */
export function contentCheckModeAppliesReplacement(mode: ContentCheckSettingMode): boolean {
  return mode !== "off" && ACTIVE_MODE_EFFECTS[mode].appliesReplacement
}

export function isContentCheckSettingMode(value: unknown): value is ContentCheckSettingMode {
  return typeof value === "string" && (CONTENT_CHECK_SETTING_MODES as readonly string[]).includes(value)
}

// ---------------------------------------------------------------------------
// The suppliers
// ---------------------------------------------------------------------------

/**
 * Every supplier a request can be checked for, total over the contract's
 * type (a supplier added there does not typecheck until it is listed here).
 */
const SUPPLIER_SCOPE = {
  "alternate-route": { result: true },
  fal: { result: true },
  replicate: { result: true },
  // The default provider (decided 2026-12-10): its requests may be checked, its results never are.
  kie: { result: false },
} as const satisfies Record<ContentCheckSupplier, { readonly result: boolean }>

export const CONTENT_CHECK_SUPPLIERS = Object.keys(SUPPLIER_SCOPE) as [ContentCheckSupplier, ...ContentCheckSupplier[]]

/** A supplier whose results the result hook may check. */
export type ContentCheckResultSupplier = { [S in ContentCheckSupplier]: (typeof SUPPLIER_SCOPE)[S]["result"] extends true ? S : never }[ContentCheckSupplier]

/** The suppliers whose results the result hook may check: never `kie`. */
export const CONTENT_CHECK_RESULT_SUPPLIERS = CONTENT_CHECK_SUPPLIERS.filter((s): s is ContentCheckResultSupplier => SUPPLIER_SCOPE[s].result)

export function isContentCheckSupplier(value: unknown): value is ContentCheckSupplier {
  return typeof value === "string" && Object.hasOwn(SUPPLIER_SCOPE, value)
}

/** Whether `supplier`'s results may be checked by the result hook. */
export function isResultCheckedSupplier(supplier: unknown): supplier is ContentCheckResultSupplier {
  return isContentCheckSupplier(supplier) && SUPPLIER_SCOPE[supplier].result
}

/**
 * The suppliers a checker that lists none judges: the three it has always been
 * asked about. The default provider (`kie`) is asked only of a checker that
 * lists it (decided 2026-12-10).
 */
export const CONTENT_CHECKER_DEFAULT_SUPPLIERS: readonly ContentCheckSupplier[] = ["alternate-route", "fal", "replicate"]

/**
 * A checker's `suppliers` as this build reads it: its known suppliers, once
 * each, in its order; absent, empty or not a list, the default three. (A list
 * whose every entry this build does not know judges none of its suppliers.)
 */
export function readCheckerSuppliers(id: string, candidate: unknown): readonly ContentCheckSupplier[] {
  if (candidate === undefined || (Array.isArray(candidate) && candidate.length === 0)) return CONTENT_CHECKER_DEFAULT_SUPPLIERS
  if (!Array.isArray(candidate)) {
    console.warn(`[content-check] checker "${id}" lists its suppliers in a shape the platform does not read; it is asked about the default three`)
    return CONTENT_CHECKER_DEFAULT_SUPPLIERS
  }
  const kept: ContentCheckSupplier[] = []
  for (const s of candidate) {
    if (!isContentCheckSupplier(s)) {
      console.warn(`[content-check] checker "${id}" lists a supplier this build does not know ("${String(s).slice(0, 40)}"); dropped`)
      continue
    }
    if (!kept.includes(s)) kept.push(s)
  }
  return kept
}

/** Whether the registered checker judges `supplier` (it is never asked about one it does not). False with no checker. */
export function contentCheckerServes(supplier: ContentCheckSupplier): boolean {
  return registered !== null && (registered.suppliers ?? CONTENT_CHECKER_DEFAULT_SUPPLIERS).includes(supplier)
}

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

let registered: ContentChecker | null = null
/** How the host tools are loaded (see {@link registerContentCheckTools}). Declared here, with the registry it is cleared with. */
let toolsLoader: (() => Promise<ContentCheckToolsBuilder>) | null = null
/**
 * The names Admin → Content Check shows for the suppliers, as the installed
 * plugin gives them (`PluginServices.contentCheckSupplierLabels`). This
 * repository names none: a supplier without one shows its neutral label.
 */
let supplierLabels: Partial<Record<ContentCheckSupplier, string>> = {}

const CHECKER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const SETTING_KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/

const baseField = { key: z.string().regex(SETTING_KEY), label: z.string().min(1).max(200), help: z.string().max(2000).optional() }
const numberField = z.object({
  ...baseField,
  kind: z.literal("number"),
  min: z.number().optional(),
  max: z.number().optional(),
  integer: z.boolean().optional(),
  default: z.number(),
})
const selectField = z.object({
  ...baseField,
  kind: z.literal("select"),
  options: z.array(z.object({ value: z.string().min(1).max(200), label: z.string().min(1).max(200) })).min(1).max(100),
  default: z.string(),
})
const booleanField = z.object({ ...baseField, kind: z.literal("boolean"), default: z.boolean() })
const settingFieldSchema = z.discriminatedUnion("kind", [numberField, selectField, booleanField])

/** Whether `value` fits `field` (its kind, its range, its options). */
export function fitsSettingField(field: ContentCheckSettingField, value: unknown): boolean {
  switch (field.kind) {
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        && (field.min === undefined || value >= field.min)
        && (field.max === undefined || value <= field.max)
        && (!field.integer || Number.isInteger(value))
    case "select":
      return typeof value === "string" && field.options.some((o) => o.value === value)
    case "boolean":
      return typeof value === "boolean"
  }
}

/** The checker's fields that can be read: well formed, a default that fits, a key not declared before. A dropped field is logged. */
export function readSettingFields(checkerId: string, fields: unknown): ContentCheckSettingField[] {
  if (!Array.isArray(fields)) {
    console.warn(`[content-check] checker "${checkerId}" declares no list of settings; it runs with none`)
    return []
  }
  const kept: ContentCheckSettingField[] = []
  for (const raw of fields) {
    const parsed = settingFieldSchema.safeParse(raw)
    const field = parsed.success ? (parsed.data as ContentCheckSettingField) : null
    const problem = !field ? "is malformed"
      : !fitsSettingField(field, field.default) ? "has a default that does not fit it"
      : kept.some((k) => k.key === field.key) ? "repeats a key"
      : null
    if (problem || !field) {
      const key = typeof (raw as { key?: unknown })?.key === "string" ? `"${(raw as { key: string }).key}"` : "(no key)"
      console.warn(`[content-check] checker "${checkerId}": setting ${key} ${problem}; dropped`)
      continue
    }
    kept.push(field)
  }
  return kept
}

/** The checker's settings for one run: each declared field's saved value when it fits, else its default. Nothing undeclared. */
export function resolveCheckerSettings(fields: readonly ContentCheckSettingField[], saved: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const field of fields) {
    const value = Object.hasOwn(saved, field.key) ? saved[field.key] : undefined
    out[field.key] = fitsSettingField(field, value) ? value : field.default
  }
  return out
}

const FAILURE_EFFECTS: readonly ContentCheckFailureEffect[] = ["block", "continue"]

/** Why `candidate` cannot be registered, or null when it can. */
export function contentCheckerProblem(candidate: unknown): string | null {
  if (typeof candidate !== "object" || candidate === null) return "is not an object"
  const c = candidate as Partial<ContentChecker>
  if (typeof c.id !== "string" || !CHECKER_ID.test(c.id)) return "has no valid id"
  if (typeof c.check !== "function") return "has no check function"
  if (!(FAILURE_EFFECTS as readonly unknown[]).includes(c.onFailure)) return "does not say what a check that cannot answer does (onFailure)"
  if (typeof c.maxWaitMs !== "number" || !Number.isInteger(c.maxWaitMs)) return "does not say how long to wait for an answer (maxWaitMs, whole milliseconds)"
  return null
}

/** The wait the platform keeps for a checker's `maxWaitMs`: within {@link CONTENT_CHECK_MIN_WAIT_MS} and {@link CONTENT_CHECK_BACKSTOP_MS}. */
export function contentCheckWaitMs(maxWaitMs: number): number {
  return Math.min(CONTENT_CHECK_BACKSTOP_MS, Math.max(CONTENT_CHECK_MIN_WAIT_MS, maxWaitMs))
}

/** Registers `checker` (its settings read once, malformed ones dropped, its wait kept in range), replacing any registered before. Throws on one that cannot run. */
export function registerContentChecker(checker: ContentChecker): void {
  const problem = contentCheckerProblem(checker)
  if (problem) throw new Error(`content checker ${problem}`)
  const settingFields = readSettingFields(checker.id, checker.settingFields)
  const maxWaitMs = contentCheckWaitMs(checker.maxWaitMs)
  if (maxWaitMs !== checker.maxWaitMs) console.warn(`[content-check] checker "${checker.id}" asks to wait ${checker.maxWaitMs} ms for an answer; the platform waits ${maxWaitMs} ms`)
  registered = {
    id: checker.id,
    settingFields,
    onFailure: checker.onFailure,
    maxWaitMs,
    suppliers: readCheckerSuppliers(checker.id, checker.suppliers),
    check: (request, tools) => checker.check(request, tools),
  }
}

/**
 * The loader's entry: registers the checker a plugin offers, or clears the
 * registry when it offers none or one that cannot run (logged, never a load
 * failure). Answers whether one is registered.
 */
export function adoptPluginContentChecker(candidate: unknown): boolean {
  if (candidate === undefined || candidate === null) {
    clearContentChecker()
    return false
  }
  const problem = contentCheckerProblem(candidate)
  if (problem) {
    console.warn(`[content-check] the plugin's content checker ${problem}; none is registered`)
    clearContentChecker()
    return false
  }
  registerContentChecker(candidate as ContentChecker)
  return true
}

export function getContentChecker(): ContentChecker | null {
  return registered
}

export function hasContentChecker(): boolean {
  return registered !== null
}

/** Clears the registry (every failed or empty plugin load, and tests). */
export function clearContentChecker(): void {
  registered = null
  supplierLabels = {}
  toolsLoader = null
}

// ---------------------------------------------------------------------------
// The host tools a checker may use
// ---------------------------------------------------------------------------

/** Builds the host tools for one request (the job they write for, and its signal); the run adds `cacheSafeUrl`, which loads nothing. */
export type ContentCheckToolsBuilder = (bound: { readonly jobId: string | null; readonly signal: AbortSignal }) => Omit<ContentCheckTools, "cacheSafeUrl">

// How the host tools are loaded (`content-check-tools.ts`): registered by the plugin loader beside the
// checker it adopts, so the run never imports them (the tools reach the default provider's client, whose
// sends ask the run).

/** Registers how the host tools are loaded (the plugin loader, beside the checker; tests). */
export function registerContentCheckTools(load: () => Promise<ContentCheckToolsBuilder>): void {
  toolsLoader = load
}

/** How the host tools are loaded, or null when nothing registered them (no checker was adopted here). */
export function contentCheckToolsLoader(): (() => Promise<ContentCheckToolsBuilder>) | null {
  return toolsLoader
}

// ---------------------------------------------------------------------------
// The suppliers' names (decided 2026-12-10)
// ---------------------------------------------------------------------------

/** The longest supplier name kept. */
export const CONTENT_CHECK_SUPPLIER_LABEL_MAX = 60
/**
 * Never part of a name: a control character, a line or paragraph separator, or
 * a bidirectional embedding, override or isolate (U+202A to U+202E, U+2066 to
 * U+2069), which could make a name read as another or reorder the text around it.
 */
const NOT_IN_A_LABEL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/

/** The names a plugin offers that can be shown: known suppliers only, each 1 to 60 characters of plain text, trimmed. A dropped entry is logged. */
export function readSupplierLabels(candidate: unknown): Partial<Record<ContentCheckSupplier, string>> {
  if (candidate === undefined || candidate === null) return {}
  if (typeof candidate !== "object" || Array.isArray(candidate)) {
    console.warn("[content-check] the plugin's supplier names are not a map of names; none are used")
    return {}
  }
  const kept: Partial<Record<ContentCheckSupplier, string>> = {}
  for (const [key, raw] of Object.entries(candidate as Record<string, unknown>)) {
    const label = typeof raw === "string" ? raw.trim() : ""
    if (!isContentCheckSupplier(key) || label === "" || label.length > CONTENT_CHECK_SUPPLIER_LABEL_MAX || NOT_IN_A_LABEL.test(label)) {
      console.warn(`[content-check] the plugin's name for supplier "${String(key).slice(0, 40)}" is not one that can be shown; dropped`)
      continue
    }
    kept[key] = label
  }
  return kept
}

/** The loader's entry: keeps the names a plugin offers (or none). */
export function adoptPluginSupplierLabels(candidate: unknown): void {
  supplierLabels = readSupplierLabels(candidate)
}

/** The suppliers' names the installed plugin gave, a copy (empty when it gave none). */
export function getContentCheckSupplierLabels(): Partial<Record<ContentCheckSupplier, string>> {
  return { ...supplierLabels }
}

// ---------------------------------------------------------------------------
// Reading an answer, and what it decides
// ---------------------------------------------------------------------------

/**
 * The longest replacement text a mode that applies replacements reads, in
 * UTF-16 units: the platform's own ceiling for a prompt (`PROMPT_HARD_CEILING`
 * in `@nodaro/shared`, held equal by this module's tests). No route takes a
 * longer prompt, so under such a mode an answer with a longer one is one the
 * platform does not read (`replacementOversize`). A mode that sends the
 * request's own text reads it as it reads any replacement.
 */
export const CONTENT_CHECK_REPLACEMENT_MAX_UNITS = 30_000

const answerSchema = z.object({
  outcome: z.enum(["pass", "fail", "skipped"]),
  severe: z.boolean().optional(),
  replacementTexts: z.array(z.string().min(1).nullable().optional()).optional(),
  wouldReplaceText: z.boolean().optional(),
  record: z.record(z.string(), z.unknown()).nullable().optional(),
})

/**
 * The answer as the platform reads it under `mode`: `null` when its shape is
 * not one the platform reads — under a mode that applies replacements, a
 * replacement text longer than {@link CONTENT_CHECK_REPLACEMENT_MAX_UNITS}
 * included — which is a check that cannot answer (`malformed`, what
 * `onFailure` declares).
 */
export function readContentCheckAnswer(raw: unknown, textCount: number, mode: ContentCheckActiveMode): ContentCheckAnswer | null {
  const parsed = answerSchema.safeParse(raw)
  if (!parsed.success) return null
  const answer = parsed.data
  if (answer.replacementTexts !== undefined && answer.replacementTexts.length !== textCount) return null
  if (ACTIVE_MODE_EFFECTS[mode].appliesReplacement && replacementOversize(answer.replacementTexts)) return null
  return {
    outcome: answer.outcome,
    severe: answer.severe,
    replacementTexts: answer.replacementTexts,
    wouldReplaceText: answer.wouldReplaceText,
    record: (answer.record ?? undefined) as ContentCheckRecord | undefined,
  }
}

/** Whether a replacement is longer than a mode that applies replacements reads. */
function replacementOversize(texts: ReadonlyArray<string | null | undefined> | undefined): boolean {
  return texts?.some((t) => typeof t === "string" && t.length > CONTENT_CHECK_REPLACEMENT_MAX_UNITS) === true
}

/** What an answer does under a mode. */
export interface ContentCheckVerdict {
  readonly decision: ContentCheckDecision
  /** The run stops. */
  readonly block: boolean
  /** The text items' texts to send, in order. */
  readonly texts: readonly string[]
  /** true: the texts sent differ from the request's; false: a replacement was proposed and not applied; null: none was proposed. */
  readonly textReplaced: boolean | null
}

/** The text items' texts, in order. */
export function textsOf(items: readonly ContentCheckItem[]): string[] {
  return items.flatMap((item) => (item.kind === "text" ? [item.text] : []))
}

/**
 * THE mapping from an answer to what happens. Pure. `fit` (the send's own
 * fitting of a text, where it has one: the length its model takes) shapes each
 * replacement before it is compared and sent, so a replacement is sent as the
 * request's own text would be.
 */
export function decideContentCheck(
  mode: ContentCheckActiveMode,
  answer: ContentCheckAnswer,
  texts: readonly string[],
  fit: (text: string, index: number) => string = (text) => text,
): ContentCheckVerdict {
  const effect: ModeEffect = ACTIVE_MODE_EFFECTS[mode]
  const unchanged = { texts, textReplaced: null }
  if (answer.severe === true) return { decision: "blocked", block: true, ...unchanged }
  if (answer.outcome === "fail") return { decision: effect.onFail, block: effect.onFail === "blocked", ...unchanged }
  if (answer.outcome === "skipped") return { decision: "skipped", block: false, ...unchanged }
  const proposed = texts.map((text, i) => {
    const replacement = answer.replacementTexts?.[i]
    const fitted = typeof replacement === "string" ? fit(replacement, i) : undefined
    return fitted !== undefined && fitted.trim() !== "" && fitted !== text ? fitted : text
  })
  const replaces = proposed.some((text, i) => text !== texts[i])
  if (replaces && effect.appliesReplacement) return { decision: "rewritten", block: false, texts: proposed, textReplaced: true }
  if (replaces || answer.wouldReplaceText === true) return { decision: "would_rewrite", block: false, texts, textReplaced: false }
  return { decision: "pass", block: false, ...unchanged }
}

/**
 * Whether an answer's replacements cannot be applied as they came, in a mode
 * that applies them (decided 2026-12-10): a replacement that is blank (empty
 * or whitespace only), or one that differs from its text but, fitted to the
 * send (`fit`: its declared limit, its model's), comes back as that text or as
 * blank. Such an answer is unreadable, as an oversize one is: what a check
 * that cannot answer does (`onFailure`), never "no replacement", since the
 * check asked for a change the platform cannot make. Never in `record`, which
 * applies nothing.
 */
export function replacementUnusable(
  mode: ContentCheckActiveMode,
  answer: ContentCheckAnswer,
  texts: readonly string[],
  fit: (text: string, index: number) => string = (text) => text,
): boolean {
  if (!ACTIVE_MODE_EFFECTS[mode].appliesReplacement || answer.outcome !== "pass" || answer.severe === true) return false
  return texts.some((text, i) => {
    const replacement = answer.replacementTexts?.[i]
    if (typeof replacement !== "string" || replacement === text) return false
    if (replacement.trim() === "") return true
    const fitted = fit(replacement, i)
    return fitted === text || fitted.trim() === ""
  })
}

/** The verdict when the check gave no usable answer: what the checker declared (`onFailure`), the request's own texts either way. */
export function failedCheckVerdict(onFailure: ContentCheckFailureEffect, texts: readonly string[]): ContentCheckVerdict {
  return onFailure === "block"
    ? { decision: "blocked", block: true, texts, textReplaced: null }
    : { decision: "skipped", block: false, texts, textReplaced: null }
}

// ---------------------------------------------------------------------------
// The checker's record, as stored
// ---------------------------------------------------------------------------

/** The checker's record as stored: every field that is not of its kind, or not a record word, made null (a signal dropped on its own). */
export interface CleanContentCheckRecord {
  readonly level: string | null
  readonly checkerVerdict: "pass" | "block" | null
  readonly categories: string[] | null
  readonly signals: Record<string, number | string> | null
  readonly itemsChecked: number | null
  readonly worstItem: number | null
  readonly checkerVersion: string | null
  readonly providerCredits: number | null
  readonly skipReason: string | null
}

/** A record word (`ContentCheckRecordWord`): a short slug, never a sentence, a text or an address. */
export const CONTENT_CHECK_RECORD_WORD = /^[a-z0-9_.:-]{1,64}$/
/** A skip reason: a record word that may also hold `/`. */
const SKIP_REASON = /^[a-z0-9_.:/-]{1,64}$/
const MAX_CATEGORIES = 32
const MAX_SIGNALS = 16
const MAX_INT = 2_147_483_647

/** `v` when it is a string matching `pattern` once its NUL characters are taken out; else null (never cut to fit). */
const matching = (pattern: RegExp) => (v: unknown): string | null => {
  if (typeof v !== "string") return null
  const s = v.replace(/\u0000/g, "")
  return pattern.test(s) ? s : null
}
const word = matching(CONTENT_CHECK_RECORD_WORD)
const skipReason = matching(SKIP_REASON)
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_INT ? v : null)
const nonNegative = (v: unknown): number | null => {
  const n = finite(v)
  return n !== null && n >= 0 ? n : null
}

/** The signals kept: each entry whose key is a record word and whose value is a finite number or a record word, the first 16 of them. */
function cleanSignals(v: unknown): Record<string, number | string> | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null
  // A Map, then `fromEntries`: every key an own property, `__proto__` included.
  const kept = new Map<string, number | string>()
  for (const [rawKey, rawValue] of Object.entries(v as Record<string, unknown>)) {
    if (kept.size >= MAX_SIGNALS) break
    const key = word(rawKey)
    if (key === null || kept.has(key)) continue
    const value = typeof rawValue === "number" ? finite(rawValue) : word(rawValue)
    if (value === null) continue
    kept.set(key, value)
  }
  return kept.size > 0 ? Object.fromEntries(kept) : null
}

/**
 * What the item that decided a check's answer was (migration 950): its kind,
 * and the request field it came from. A key, never a value: the record holds
 * no text, no address and no picture.
 */
export interface ContentCheckDecidingItem {
  readonly kind: ContentCheckItem["kind"]
  /** The field the item came from (`prompt`, `turns[].text`, an output's `imageUrl`); null when it is not a short key. */
  readonly role: string | null
}

/**
 * A field's key as the record keeps it: letters, digits and the marks a
 * declared key or an output's field is spelled with (`_ . - [ ]`), 1 to 64 of
 * them. The column's CHECK holds the same (migration 950), so no text and no
 * address can be written there.
 */
export const DECIDING_ITEM_ROLE = /^[A-Za-z0-9_.[\]-]{1,64}$/

/**
 * The item a checker's record points at: `worstItem` is an index in the items
 * the check was asked about (`ContentCheckRecord.worstItem`). Null when the
 * record names none, or names one the request did not have.
 */
export function decidingItemOf(items: readonly ContentCheckItem[], worstItem: number | null | undefined): ContentCheckDecidingItem | null {
  if (typeof worstItem !== "number" || !Number.isInteger(worstItem) || worstItem < 0) return null
  const item = items[worstItem]
  if (!item) return null
  return { kind: item.kind, role: typeof item.role === "string" && DECIDING_ITEM_ROLE.test(item.role) ? item.role : null }
}

export function cleanContentCheckRecord(record: unknown): CleanContentCheckRecord {
  const r = (typeof record === "object" && record !== null ? record : {}) as Record<string, unknown>
  const categories = Array.isArray(r.categories)
    ? r.categories.map(word).filter((c): c is string => c !== null).slice(0, MAX_CATEGORIES)
    : null
  return {
    level: word(r.level),
    checkerVerdict: r.checkerVerdict === "pass" || r.checkerVerdict === "block" ? r.checkerVerdict : null,
    categories: categories && categories.length > 0 ? categories : null,
    signals: cleanSignals(r.signals),
    itemsChecked: count(r.itemsChecked),
    worstItem: count(r.worstItem),
    checkerVersion: word(r.checkerVersion),
    providerCredits: nonNegative(r.providerCredits),
    skipReason: skipReason(r.skipReason),
  }
}
