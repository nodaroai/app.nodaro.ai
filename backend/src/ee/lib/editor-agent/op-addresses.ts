/**
 * No address and no file path in the operations an app sends to the person's
 * editor: the operations of an `apply`, and those of the edit a `show`
 * carries (`editBatchShape.ops`, the one schema both read). The relay reads
 * them again before a command is published, and the stream that hands a
 * command to the tab reads them once more (`opsProblemOfCommand`), so a
 * command any process publishes is read. Media reach the editor only by their
 * ids in its media: a file is added with `editor_add_media`, then placed with
 * `placeMedia` or `addClip` by its id. Every operation is read whole, at every
 * depth, every key and every string, whatever field it sits in: a field the
 * editor adds later is held to the same rule. A batch that breaks it is
 * refused, never cleaned, naming up to `OPS_MAX_PROBLEMS` of its problems.
 *
 * KEYS: a source key is refused whatever its value (`isSourceKey`, read
 * lower-cased without "_", "-", ".", spaces and invisible characters: any key
 * that begins with `reverseconform`, `src`, `url`, `uri` or `href`, ends in
 * `src`, `srcset`, `url`, `uri`, `href` or `path`, with or without a plural
 * "s", or is `thumbnail`); so is a name every object already has
 * (`RESERVED_NAMES`: `__proto__`, `constructor`, `prototype`, …); and every
 * key is read as a string is, strictly, but for the editor's own colon ids (a
 * lottie slot's `s:<slot id>`), whose shape holds nothing that loads.
 *
 * STRINGS (`op-text-rules.ts` says how each reading reads):
 *  - an ID (a value under a key named `id`, `…Id`, `…Ids`, `…_id`: `isIdKey`)
 *    is held to the editor's id shape (`ID_SHAPE`: letters, digits, "_",
 *    "-", "." and ":"), a colon only in one of the editor's own colon ids
 *    (`editor-id-shapes.ts`, the list the read allowlist passes too, so such an
 *    id reads back as written), and may not be a reserved name: an id lands in
 *    element ids, `url(#…)` references and selectors, and in the editor's
 *    indexes. In that shape it is read only for the forms of an address the
 *    shape can still hold (`idValueProblem`: "localhost", IPv6, an IPv4
 *    number), never for a web address, so `intro.v2` stands (and reads back
 *    withheld, as a dotted word does);
 *  - ON-VIDEO TEXT (`ON_VIDEO_TEXT_PATHS`, exact paths: a text item's text,
 *    spans and drafts, subtitle and caption cues and their words, a lottie's
 *    text overrides, all drawn as text and nothing else) is read as
 *    `ON_VIDEO_TEXT_RULE` says: `loadable-only`, which refuses there only what
 *    a browser could load (`onVideoProblem`), so a caption may name a domain;
 *  - every other string is read strictly (`stringProblem`). A LUT's name
 *    (`LUT_NAME_PATHS`) may be a `.cube` file's name.
 *
 * INLINE DATA (`INLINE_DATA_PATHS`): a LUT effect carries its colour table as
 * base64 text (`params.lutData`), whose alphabet holds "/". At exactly those
 * paths a whole base64 value that does not start with "/" passes, up to
 * `OPS_WALK_LIMITS.dataChars` characters: it has no scheme, no backslash, no
 * dot and no "@", and a "/" inside it starts no address.
 *
 * LIMITS (`OPS_WALK_LIMITS`): the walk counts what it reads and refuses a
 * batch past any limit, stopping there: 32 levels of nesting (an operation is
 * level 0; the editor's deepest field is about 7 down), 250,000 values in one
 * batch (the densest legitimate batch the route's 1 MB body can hold, a
 * transcript's captions with every word timed, is under 150,000), a key of 128
 * characters, a string of 16,384 characters (262,144 for inline data, which
 * only the base64 test reads), 1,048,576 characters of keys and strings in
 * all, and 524,288 characters READ: a short string or key is read once a
 * batch (a captioned two-hour programme reads under 250,000), and only what is
 * read costs more than a scan. `__tests__/op-addresses-cost.test.ts` holds a
 * batch at the limits to its time.
 *
 * A problem names its operation, the path of its field, its rule and what to
 * write instead, never the value: a key that is itself refused is named by the
 * path of the object holding it (a source key and a reserved name excepted,
 * which say only what they are).
 */
import { z } from "zod"
import { MAX_OPS } from "./keys.js"
import { colonIdKept, keyMayStay } from "./address-allowlist.js"
import { editorColonIdOf } from "./editor-id-shapes.js"
import { ADDRESS, MEDIA_BY_ID, WEB_ADDRESS, idValueProblem, isFileNameWith, onVideoProblem, stringProblem, type TextProblem } from "./op-text-rules.js"
import { isSourceKey } from "./source-keys.js"

export {
  BROWSER_SCHEMES,
  CSS_LOADING_FUNCTIONS,
  EDITOR_COLON_IDS,
  LEADING_SCRIPT,
  LEADING_SCRIPT_OR_DATA,
  MEDIA_BY_ID,
  SCHEME,
  holdsPath,
  idValueProblem,
  isLoadable,
  isLoadableOnVideo,
  onVideoProblem,
  stringProblem,
  urlReading,
} from "./op-text-rules.js"

/** The most the walk reads before it refuses a batch (the module's header says why each is safe). */
export const OPS_WALK_LIMITS = {
  depth: 32,
  values: 250_000,
  keyChars: 128,
  stringChars: 16_384,
  dataChars: 262_144,
  totalChars: 1_048_576,
  readChars: 524_288,
} as const
/** The most problems a refusal names: enough to fix a batch in one round, never a list as long as the batch. */
export const OPS_MAX_PROBLEMS = 20

/** The rules a part of a batch can break. */
export type OpRule =
  | "source_key"
  | "address"
  | "web_address"
  | "address_in_key"
  | "id_shape"
  | "reserved_name"
  | "key_too_long"
  | "text_too_long"
  | "too_deep"
  | "too_many_values"
  | "too_much_text"
  | "too_much_to_read"

/** What each rule tells the app to do instead (fixed words: nothing of the value is ever repeated). */
export const OP_REFUSALS: Readonly<Record<OpRule, string>> = {
  source_key: `a field an operation never sets (${MEDIA_BY_ID})`,
  address: ADDRESS.message,
  web_address: WEB_ADDRESS.message,
  address_in_key: `a key holding an address, link or file path (${MEDIA_BY_ID})`,
  id_shape: "an id as the editor writes it: letters, digits, '_', '-' and '.', with ':' only in the editor's own colon ids (take ids from editor_get_timeline)",
  reserved_name: "a name every object already has (such as __proto__ or constructor), which no key or id may be",
  key_too_long: `a key of at most ${OPS_WALK_LIMITS.keyChars} characters`,
  text_too_long: `a text of at most ${OPS_WALK_LIMITS.stringChars} characters`,
  too_deep: `operations nested at most ${OPS_WALK_LIMITS.depth} levels deep`,
  too_many_values: `at most ${OPS_WALK_LIMITS.values} values in one batch`,
  too_much_text: `at most ${OPS_WALK_LIMITS.totalChars} characters of keys and texts in one batch (send the rest as another batch)`,
  too_much_to_read: `at most ${OPS_WALK_LIMITS.readChars} characters of different keys and texts in one batch (send the rest as another batch)`,
}
/** The rules that stop the walk: past them nothing more is read. */
const LIMIT_RULES: ReadonlySet<OpRule> = new Set(["too_deep", "too_many_values", "too_much_text", "too_much_to_read"])

// ── Keys ────────────────────────────────────────────────────────────────────

// The source-key rule, shared with the check of the project files an app saves (`source-keys.ts`). Here a source
// key is refused whatever its value.
export { KEY_SPELLING, SOURCE_KEY_NAMES, SOURCE_KEY_PREFIXES, SOURCE_KEY_SUFFIXES, isSourceKey } from "./source-keys.js"

/**
 * How a key that is one of the editor's colon ids stands: an animation slot's key (`s:<slot id>`, the only colon id
 * the editor writes as a key) exactly when a read keeps it (`keyMayStay`: its slot id read as text is); any other
 * (`effect:…`, `project:…:cover`, `pathVertex:…`) is a value, never a key, and is refused as one. Null: not a colon id.
 */
function colonIdKeyStands(key: string): boolean | null {
  const id = editorColonIdOf(key)
  if (id === null) return null
  return id.slot && keyMayStay(key)
}

/** The names every object already has: as a key or an id, one would be read through the editor's plain-object indexes. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set(["__proto__", "prototype", ...Object.getOwnPropertyNames(Object.prototype)])

/** A key naming an id or a list of ids: `id`, `ids`, `itemId`, `trackIds`, `itemID`, `item_id`, `item-id`. */
const ID_KEY = /^(?:[iI][dD]s?|.*[a-z0-9]I[dD]s?|.*[_-][iI][dD]s?)$/
export const isIdKey = (key: string): boolean => ID_KEY.test(key)
/** An id as the editor writes one (uuids, `track-1`, `caption-<id>-0`, `fx-1`): letters, digits, "_", "-", "." and ":". */
export const ID_SHAPE = /^[\p{L}\p{N}_.:-]{1,256}$/u
/**
 * Whether a value may stand as an id: in `ID_SHAPE`, no reserved name, and a colon only in one of the editor's own
 * colon ids (`editor-id-shapes.ts`): an id with any other colon ("track:2") is no id the editor writes, and would read
 * back withheld (the read allowlist reads it as a scheme).
 */
export const isIdValue = (text: string): boolean => ID_SHAPE.test(text) && !RESERVED_NAMES.has(text) && (!text.includes(":") || colonIdKept(text))

// ── Where the rule reads otherwise ───────────────────────────────────────────

/** A field's path inside an operation: keys, with `*` for any array index or record key. */
export type FieldPattern = readonly string[]

const ON_VIDEO_ITEM_TEXT = (item: string): FieldPattern[] => [
  [item, "text"],
  [item, "textSpans", "*", "text"],
  [item, "textLayoutDrafts", "single", "text"],
  [item, "textLayoutDrafts", "twoSpans", "*", "text"],
  [item, "textLayoutDrafts", "threeSpans", "*", "text"],
  [item, "cues", "*", "text"],
  [item, "transcriptCaptions", "cues", "*", "text"],
  [item, "textOverrides", "*"],
]

/**
 * The texts drawn in the video, by operation, and only those: a text item's
 * text, spans and drafts, a subtitle item's cues, a clip's transcript
 * captions, the cues (and their words) of `addTranscriptCaptions`, a lottie's
 * text overrides. Exact: every other field, known or not, is read strictly.
 * Not here, on purpose: an item's `label`, a marker's label, a track's or a
 * sequence's name (the timeline's own words, never drawn in the video), and
 * a composition's control overrides (a control's value can be a colour, a
 * style value).
 */
export const ON_VIDEO_TEXT_PATHS: Readonly<Record<string, readonly FieldPattern[]>> = {
  addText: [["text"]],
  addItem: ON_VIDEO_ITEM_TEXT("item"),
  updateItem: ON_VIDEO_ITEM_TEXT("updates"),
  addTranscriptCaptions: [
    ["cues", "*", "text"],
    ["cues", "*", "words", "*", "text"],
  ],
}

/**
 * How an on-video text is read: `strict`, as every other string, or
 * `loadable-only`, which refuses there only what a browser could load
 * (`op-text-rules.ts` `onVideoProblem`).
 */
export type OnVideoTextRule = "strict" | "loadable-only"
/** THE decision for on-video text: its words may name a domain or a dotted name, and nothing in them may load. */
export const ON_VIDEO_TEXT_RULE: OnVideoTextRule = "loadable-only"

const EFFECT_PARAM = (param: string): Readonly<Record<string, readonly FieldPattern[]>> => ({
  addEffect: [
    ["effect", "params", param],
    ["params", param],
  ],
  addItem: [["item", "effects", "*", "effect", "params", param]],
  updateItem: [["updates", "effects", "*", "effect", "params", param]],
})
/** Where a LUT effect's colour table sits, as base64 text (the module's header). */
export const INLINE_DATA_PATHS = EFFECT_PARAM("lutData")
/** Where a LUT effect's name sits: it may be the name of the `.cube` file it came from. */
export const LUT_NAME_PATHS = EFFECT_PARAM("lutName")
/** The LUT files the editor imports. */
export const LUT_EXTENSIONS: readonly string[] = ["cube"]
/** Whole base64 text that does not start with "/". */
const BASE64 = /^(?:[A-Za-z0-9+][A-Za-z0-9+/]*={0,2})?$/

const atPath = (patterns: readonly FieldPattern[], path: readonly (string | number)[]): boolean =>
  patterns.some((pattern) => pattern.length === path.length && pattern.every((segment, i) => segment === "*" || segment === path[i]))

const isInlineData = (text: string): boolean => text.length <= OPS_WALK_LIMITS.dataChars && text.length % 4 === 0 && BASE64.test(text)

// ── The walk ─────────────────────────────────────────────────────────────────

export interface OpsAddressProblem {
  /** The operation's index, then the keys and indexes down to the field (never a key holding an address). */
  readonly path: ReadonlyArray<string | number>
  readonly rule: OpRule
  /** What to write instead (`OP_REFUSALS`). */
  readonly message: string
}

export interface OpsCheckOptions {
  /** How an on-video text is read; `ON_VIDEO_TEXT_RULE` when not given. */
  readonly onVideoText?: OnVideoTextRule
  /** The most problems to name; `OPS_MAX_PROBLEMS` when not given. */
  readonly maxProblems?: number
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** One value waiting to be read: its parent's frame, the key or index it sits under, the nearest key above it, and its depth (an operation is 0). */
interface Frame {
  readonly value: unknown
  readonly parent: Frame | null
  readonly segment: string | number | null
  readonly field: string | null
  readonly depth: number
}

const pathOf = (frame: Frame | null): Array<string | number> => {
  const path: Array<string | number> = []
  for (let at = frame; at !== null && at.segment !== null; at = at.parent) path.push(at.segment)
  return path.reverse()
}

/** Answered by the reader past its budget (`OPS_WALK_LIMITS.readChars`): nothing more is read. */
const OVER_BUDGET = Symbol("over the read budget")

/**
 * A reading of a batch's strings and keys: one remembered for the batch when it
 * is short (keys, words and ids repeat), and every one read counted against
 * `OPS_WALK_LIMITS.readChars`, the batch's readings together.
 */
type StrictReader = (text: string) => TextProblem | null | typeof OVER_BUDGET
const MEMO_MAX_CHARS = 256
function readers(): { strict: StrictReader; id: StrictReader } {
  let read = 0
  const reader = (check: (text: string) => TextProblem | null): StrictReader => {
    const memo = new Map<string, TextProblem | null>()
    return (text) => {
      const short = text.length <= MEMO_MAX_CHARS
      const known = short ? memo.get(text) : undefined
      if (known !== undefined) return known
      read += text.length
      if (read > OPS_WALK_LIMITS.readChars) return OVER_BUDGET
      const problem = check(text)
      if (short) memo.set(text, problem)
      return problem
    }
  }
  return { strict: reader(stringProblem), id: reader(idValueProblem) }
}

/** Why one key may not stand in an operation, or null; `named`: the key itself may be said (it holds no address). */
function keyProblem(key: string, strict: StrictReader): { rule: OpRule; named: boolean } | null {
  if (key.length > OPS_WALK_LIMITS.keyChars) return { rule: "key_too_long", named: false }
  if (RESERVED_NAMES.has(key)) return { rule: "reserved_name", named: true }
  // An animation slot's key stands exactly when a read keeps it (`keyMayStay`): its slot id is read as text is.
  const colonId = colonIdKeyStands(key)
  if (colonId !== null) return colonId ? null : { rule: "address_in_key", named: false }
  const read = strict(key)
  if (read === OVER_BUDGET) return { rule: "too_much_to_read", named: false }
  // A key holding an address is never named back: the path stops at the object holding it.
  if (read !== null) return { rule: "address_in_key", named: false }
  if (isSourceKey(key)) return { rule: "source_key", named: true }
  return null
}

/** Why a string at `path` (under the key `field`) of an operation of `kind` may not stand, or null. */
function valueProblem(
  text: string,
  kind: string,
  pathOfText: () => readonly (string | number)[],
  field: string | null,
  reading: { strict: StrictReader; id: StrictReader },
  onVideoText: OnVideoTextRule,
): OpRule | typeof OVER_BUDGET | null {
  const strict = reading.strict
  let known: readonly (string | number)[] | null = null
  const at = (patterns: readonly FieldPattern[] | undefined): boolean => patterns !== undefined && atPath(patterns, (known ??= pathOfText()))
  if (text.length > OPS_WALK_LIMITS.stringChars) return at(INLINE_DATA_PATHS[kind]) && isInlineData(text) ? null : "text_too_long"
  if (field !== null && isIdKey(field)) {
    if (!ID_SHAPE.test(text)) return "id_shape"
    if (RESERVED_NAMES.has(text)) return "reserved_name"
    const asId = reading.id(text)
    if (asId === OVER_BUDGET) return OVER_BUDGET
    if (asId !== null) return asId.rule
    // A colon only in one of the editor's own colon ids (`isIdValue`).
    return isIdValue(text) ? null : "id_shape"
  }
  if (onVideoText === "loadable-only" && at(ON_VIDEO_TEXT_PATHS[kind])) return onVideoProblem(text)?.rule ?? null
  const read = strict(text)
  if (read === OVER_BUDGET) return OVER_BUDGET
  if (read === null) return null
  if (at(INLINE_DATA_PATHS[kind]) && isInlineData(text)) return null
  if (read.rule === "web_address" && at(LUT_NAME_PATHS[kind]) && isFileNameWith(text, LUT_EXTENSIONS)) return null
  return read.rule
}

/**
 * Every part of a batch that may not reach the editor, up to `maxProblems`:
 * every operation read whole (the module's header says how), in order. A key
 * or a value refused is not read further; a limit stops the walk.
 */
export function opsAddressProblems(ops: readonly unknown[], options: OpsCheckOptions = {}): OpsAddressProblem[] {
  const onVideoText = options.onVideoText ?? ON_VIDEO_TEXT_RULE
  const maxProblems = options.maxProblems ?? OPS_MAX_PROBLEMS
  const read = readers()
  const problems: OpsAddressProblem[] = []
  let values = 0
  let chars = 0
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index]
    const kind = isRecord(op) && typeof op.op === "string" ? op.op : ""
    /** Records a problem; true when the walk must stop (a limit, or enough named). */
    const refuse = (frame: Frame | null, rule: OpRule): boolean => {
      problems.push({ path: [index, ...pathOf(frame)], rule, message: OP_REFUSALS[rule] })
      return LIMIT_RULES.has(rule) || problems.length >= maxProblems
    }
    const stack: Frame[] = [{ value: op, parent: null, segment: null, field: null, depth: 0 }]
    while (stack.length > 0) {
      const frame = stack.pop()!
      const { value } = frame
      values += 1
      if (values > OPS_WALK_LIMITS.values) {
        refuse(null, "too_many_values")
        return problems
      }
      if (typeof value === "string") {
        chars += value.length
        if (chars > OPS_WALK_LIMITS.totalChars) {
          refuse(null, "too_much_text")
          return problems
        }
        const rule = valueProblem(value, kind, () => pathOf(frame), frame.field, read, onVideoText)
        if (rule === OVER_BUDGET) {
          refuse(null, "too_much_to_read")
          return problems
        }
        if (rule !== null && refuse(frame, rule)) return problems
        continue
      }
      if (value === null || typeof value !== "object") continue
      if (frame.depth >= OPS_WALK_LIMITS.depth) {
        refuse(frame, "too_deep")
        return problems
      }
      const children: Frame[] = []
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) children.push({ value: value[i], parent: frame, segment: i, field: frame.field, depth: frame.depth + 1 })
      } else {
        for (const [key, inner] of Object.entries(value)) {
          chars += key.length
          if (chars > OPS_WALK_LIMITS.totalChars) {
            refuse(null, "too_much_text")
            return problems
          }
          const child: Frame = { value: inner, parent: frame, segment: key, field: key, depth: frame.depth + 1 }
          const problem = keyProblem(key, read.strict)
          if (problem === null) {
            children.push(child)
            continue
          }
          // A refused key's value is not read: the key alone is named.
          if (refuse(problem.named ? child : frame, problem.rule)) return problems
        }
      }
      // Read in the order written: the first problem in the batch is named first.
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!)
    }
  }
  return problems
}

/** The first part of a batch that may not reach the editor, or null (`opsAddressProblems`). */
export const opsAddressProblem = (ops: readonly unknown[], options: OpsCheckOptions = {}): OpsAddressProblem | null =>
  opsAddressProblems(ops, { ...options, maxProblems: 1 })[0] ?? null

/** The registry the schema guard reads: a schema in it is the checked operations (`__tests__/op-addresses-guard.test.ts`). */
export const ADDRESS_CHECKED = z.registry<{ readonly check: "ops-addresses" }>()

/** What marks a validation issue as one of an operation's problems (`route-kit.ts` `bodyOf` lists them). */
export const OPS_PROBLEM_PARAM = "opsProblem"

/**
 * The operations of an edit batch: the editor's own, each `{ op, …its fields }`,
 * checked here for addresses (`opsAddressProblems`), and otherwise by the
 * editor. Each problem is a validation issue at the field's path.
 */
export const checkedOps = z
  .array(z.looseObject({ op: z.string().min(1).max(64) }))
  .min(1)
  .max(MAX_OPS)
  .superRefine((ops, ctx) => {
    for (const problem of opsAddressProblems(ops)) {
      ctx.addIssue({ code: "custom", path: [...problem.path], message: problem.message, params: { [OPS_PROBLEM_PARAM]: problem.rule } })
    }
  })
  .register(ADDRESS_CHECKED, { check: "ops-addresses" })

/** One problem as an app is told it: the operation's index, the field's path, the rule and what to write instead. */
export interface ToldProblem {
  readonly op: number
  readonly field: string
  readonly rule: OpRule
  readonly hint: string
}

/** A validation refusal's details for a list of problems at `at` (`args.ops`, `args.edit.ops`): the first as `issue`, all as `problems`. */
export function refusalDetails(at: string, problems: readonly OpsAddressProblem[]): { issue: string; problems: ToldProblem[] } {
  const told = problems.map(({ path, rule, message }) => ({ op: Number(path[0]), field: path.slice(1).join("."), rule, hint: message }))
  const [first] = problems
  return { issue: `${[at, ...first!.path].join(".")}: ${first!.message}`, problems: told }
}

/** The places a command may carry operations, or a track id the tab writes into one. */
const TRACK_ID_ISSUE = `args.place.trackId: ${OP_REFUSALS.id_shape}`

/**
 * What the relay, and the stream handing a command to the tab, read before a
 * command goes on, whatever process built it: the operations it carries
 * (`ops`, and those of the edit it carries), read whole every time, and the
 * track a media placement names. The refusal's details, or null.
 */
export function opsProblemOfCommand(args: Readonly<Record<string, unknown>>): { issue: string; problems?: ToldProblem[] } | null {
  const carried: Array<[string, unknown]> = [
    ["args.ops", args.ops],
    ["args.edit.ops", isRecord(args.edit) ? args.edit.ops : undefined],
  ]
  for (const [at, ops] of carried) {
    if (ops === undefined) continue
    if (!Array.isArray(ops)) return { issue: `${at}: the editor's operations, as a list` }
    const problems = opsAddressProblems(ops)
    if (problems.length > 0) return refusalDetails(at, problems)
  }
  const trackId = isRecord(args.place) ? args.place.trackId : undefined
  if (trackId !== undefined && (typeof trackId !== "string" || !isIdValue(trackId))) return { issue: TRACK_ID_ISSUE }
  return null
}
