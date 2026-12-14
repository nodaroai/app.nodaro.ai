/**
 * No address and no file path in the operations an app sends to the person's
 * editor: the operations of an `apply`, and those of the edit a `show`
 * carries (`editBatchShape.ops`, the one schema both read; the relay reads
 * them again before a command is published, `opsProblemOfCommand`). Media
 * reach the editor only by their ids in its media: a file is added with
 * `editor_add_media`, then placed with `placeMedia` or `addClip` by its id.
 * Every operation is read whole, at every depth, every key and every string,
 * whatever field it sits in: a field the editor adds later is held to the
 * same rule. A batch that breaks it is refused, never cleaned.
 *
 * SOURCE KEYS, refused whatever their value (`isSourceKey`), read lower-cased
 * without "_", "-", ".", spaces and invisible characters: any key that begins
 * with `reverseconform`, `src`, `url`, `uri` or `href`, ends in `src`,
 * `srcset`, `url`, `uri`, `href` or `path` (with or without a plural "s"), or
 * is `thumbnail`. An operation names media only by id, so it never sets one;
 * and a value such as "secret.mp4" reads as no address anywhere else.
 *
 * STRINGS, and every key as well (`stringProblem`), refused when they are or
 * hold an address:
 *  - loadable forms (`isLoadable`), read as a URL parser reads a string
 *    (compatibility forms undone, invisible characters, tabs and line breaks
 *    dropped, lower-cased) and again with ASCII percent escapes and character
 *    references decoded: a scheme (a letter-led word straight before a colon
 *    with something other than a space after it: `https:`, `blob:x`,
 *    `data:…`, any `xxx:y`), a string that starts `javascript:`, `vbscript:`
 *    or `data:` whatever follows, `//` anywhere, any backslash, and CSS
 *    `url(`. The editor's own ids written with a colon (`EDITOR_COLON_IDS`: an
 *    effect's keyframe property, a path vertex's, a lottie slot's override
 *    key), matched whole, are no scheme. Times and ratios ("12:30", "16:9")
 *    are not either: a scheme starts with a letter;
 *  - an IPv6 form, a `user@host`, the word "localhost", an IPv4 address
 *    written with a hex or octal part ("0x7f.1", "0177.0.0.1"), as one hex
 *    number ("0x7f000001") or, as the whole value, the loopback shortened
 *    ("127.1"). A number of eight to ten digits is left alone: it is as often
 *    a phone number, and reaches no host without a scheme or `//`;
 *  - a path (`holdsPath`): a word with a slash, unless the slash is alone
 *    ("Intro / Outro"), between numbers ("24/7", "1/2/2024", "50%/50%",
 *    "0 0 0/50%"), or the only one, between two runs of letters and digits
 *    ("and/or", "A/B", "km/h", "Q1/Q2"), or after a short word ("w/");
 *  - a web address as the platform reads one in every text an agent sends to
 *    be shown (`hasWebAddressInText`, the same reading as a label's: `www.`, a
 *    host name, a dotted IPv4 address; a bare media file's name such as
 *    "intro.mov" is not one, a dotted word such as "Name.js" is), refused with
 *    that rule's own explanation. Read only on a text with a full stop, a
 *    colon or a look-alike dot (`WEB_ADDRESS_CHARACTER`), as every address it
 *    finds holds one.
 *
 * A string with none of the characters an address needs (`PLAIN`: ASCII
 * letters, digits, spaces and punctuation that cannot start, join or hide
 * one) is read only for "localhost" and a hex number.
 *
 * ON-VIDEO TEXT (`ON_VIDEO_TEXT_PATHS`, `OnVideoTextRule`): the texts drawn in
 * the video (a text item's text and spans, caption and subtitle cues, a
 * lottie's text overrides, a composition's controls) are held to the rule of
 * every string unless the rule is set to `loadable-only`, which refuses there
 * only the loadable forms. `ON_VIDEO_TEXT_RULE` is the one place it is set,
 * and it is `strict`.
 *
 * INLINE DATA (`INLINE_DATA_PATHS`): a LUT effect carries its colour table as
 * base64 text (`params.lutData`), whose alphabet holds "/". At exactly those
 * paths a whole base64 value that does not start with "/" passes, up to
 * `OPS_WALK_LIMITS.dataChars` characters: it has no scheme, no backslash, no
 * dot and no "@", and a "/" inside it starts no address.
 *
 * LIMITS (`OPS_WALK_LIMITS`): the walk counts what it reads and refuses a
 * batch past any limit, before reading further: 32 levels of nesting (an
 * operation is level 0; the editor's deepest field is about 7 down), 250,000
 * values in one batch (the densest legitimate batch the route's 1 MB body can
 * hold, a transcript's captions with every word timed, is under 150,000), a
 * key of 128 characters, a string of 16,384 characters (262,144 for inline
 * data, which only the base64 test reads), 1,048,576 characters of keys and
 * strings in all, and 524,288 characters READ: a short string or key is read
 * once a batch (a captioned two-hour programme reads under 250,000), and only
 * what is read costs more than a scan. Each string is read in time linear in
 * its length; `__tests__/op-addresses-cost.test.ts` holds a batch at the
 * limits to its time.
 *
 * A refusal names the operation and the path of the field, never the value:
 * a key that is itself refused is named by the path of the object holding it.
 */
import { z } from "zod"
import { MAX_OPS } from "./keys.js"
import { LOOKALIKE_DOT, NO_WEB_ADDRESS_IN_TEXT, hasWebAddressInText } from "./shown-text.js"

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

/** Where media come from instead, said in every refusal of an address. */
export const MEDIA_BY_ID = "media come in only through the editor's media: add a file with editor_add_media, then place it with placeMedia or addClip by its id"

/** Why each part of a batch is refused (fixed words: nothing of the value is ever repeated). */
export const OP_REFUSALS = {
  sourceKey: `a field an operation never sets (${MEDIA_BY_ID})`,
  address: `no address, link or file path in an operation (${MEDIA_BY_ID})`,
  addressInKey: `a key holding an address, link or file path (${MEDIA_BY_ID})`,
  webAddress: NO_WEB_ADDRESS_IN_TEXT,
  keyTooLong: `a key of at most ${OPS_WALK_LIMITS.keyChars} characters`,
  stringTooLong: `a text of at most ${OPS_WALK_LIMITS.stringChars} characters`,
  tooDeep: `operations nested at most ${OPS_WALK_LIMITS.depth} levels deep`,
  tooManyValues: `at most ${OPS_WALK_LIMITS.values} values in one batch`,
  tooMuchText: `at most ${OPS_WALK_LIMITS.totalChars} characters of keys and texts in one batch (send the rest as another batch)`,
  tooMuchToRead: `at most ${OPS_WALK_LIMITS.readChars} characters of different keys and texts in one batch (send the rest as another batch)`,
} as const

// ── Keys ────────────────────────────────────────────────────────────────────

/** How a key is read before it is compared: these characters dropped, then lower-cased. */
export const KEY_SPELLING = /[\s_.\-\p{Default_Ignorable_Code_Point}]/gu
/** A source key begins with one of these … */
export const SOURCE_KEY_PREFIXES: readonly string[] = ["reverseconform", "src", "url", "uri", "href"]
/** … or ends in one of these, with or without a plural "s" … */
export const SOURCE_KEY_SUFFIXES: readonly string[] = ["src", "srcset", "url", "uri", "href", "path"]
/** … or is one of these. */
export const SOURCE_KEY_NAMES: readonly string[] = ["thumbnail"]

/** Whether a key is a source key (refused whatever its value). */
export function isSourceKey(key: string): boolean {
  const read = key.normalize("NFKC").replace(KEY_SPELLING, "").toLowerCase()
  return (
    SOURCE_KEY_NAMES.includes(read) ||
    SOURCE_KEY_PREFIXES.some((prefix) => read.startsWith(prefix)) ||
    SOURCE_KEY_SUFFIXES.some((suffix) => read.endsWith(suffix) || read.endsWith(`${suffix}s`))
  )
}

// ── Strings: the loadable forms ──────────────────────────────────────────────

const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu
const TAB_OR_LINE_BREAK = /[\t\n\r]/g
/** What a URL parser trims off both ends: C0 controls and spaces (every code unit up to U+0020). */
function trimmedForUrl(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && text.charCodeAt(start) <= 0x20) start++
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end--
  return text.slice(start, end)
}
/** Controls and line or paragraph separators, read as a space in a text. */
const CONTROL_OR_LINE = /[\p{Cc}\p{Zl}\p{Zp}]/gu

/**
 * The editor's own ids written with a colon, matched whole: an effect's
 * keyframe property (`effect:<effect type>:<effect id>:<parameter>`), a path
 * vertex's (`pathVertex:<n>:<component>`), and a lottie slot's override key
 * (`s:<slot id>`). Only the scheme reading is waived for them: every other
 * check still reads them.
 */
export const EDITOR_COLON_IDS: readonly RegExp[] = [
  /^effect:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/,
  /^pathVertex:\d{1,6}:(?:positionX|positionY|inX|inY|outX|outY)$/,
  /^s:[\p{L}\p{N} _.-]{1,128}$/u,
]

/** A scheme: a letter-led word straight before a colon with something other than a space after it ("https:", "blob:x", "data:…"). */
export const SCHEME = /(?:^|[^a-z0-9+.-])[a-z][a-z0-9+.-]*:(?!\s|$)/
/** A string a browser runs or decodes as an address whatever follows the colon. */
export const LEADING_SCRIPT_OR_DATA = /^(?:javascript|vbscript|livescript|data):/
/** A CSS address. */
export const CSS_URL = /(?:^|[^a-z0-9_-])url\s*\(/
/** ASCII percent escapes ("%2f%2f") and character references ("&#58;", "&colon;"), decoded once to read the forms again. */
const PERCENT_ASCII = /%([0-7][0-9a-f])/gi
const CHARACTER_REFERENCE = /&#(?:x([0-9a-f]{1,6})|([0-9]{1,7}));?|&(colon|sol|bsol|lpar|period|commat);/gi
const NAMED_REFERENCES: Readonly<Record<string, string>> = { colon: ":", sol: "/", bsol: "\\", lpar: "(", period: ".", commat: "@" }

/**
 * A string with no character an address needs: ASCII letters, digits, spaces
 * and punctuation that cannot start, join or hide one (no ".", ":", "/", "\\",
 * "@", "%", "&", "(", nothing outside ASCII). Read no further, unless it names
 * the loopback host or holds a hex number (an IPv4 address written as one).
 */
const PLAIN = /^[A-Za-z0-9 _#,!?'"+*;=<>[\]{}|~^$\t\n\r-]*$/
const PLAIN_BUT_AN_ADDRESS = /localhost|(?:^|[^a-z0-9])0x[0-9a-f]/i

/** A string as a URL parser reads it, from its compatibility-folded form: invisible characters, tabs and line breaks dropped, the ends trimmed, lower-cased. */
const urlReadingOf = (folded: string): string => trimmedForUrl(folded.replace(IGNORABLE, "").replace(TAB_OR_LINE_BREAK, "")).toLowerCase()

/** A string as a URL parser reads it: compatibility forms undone, invisible characters, tabs and line breaks dropped, the ends trimmed, lower-cased. */
export const urlReading = (text: string): string => urlReadingOf(text.normalize("NFKC"))

function decodedReferences(read: string): string {
  return read.replace(CHARACTER_REFERENCE, (_whole: string, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
    if (name !== undefined) return NAMED_REFERENCES[name.toLowerCase()] ?? ""
    const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(decimal)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
  })
}

const isEditorColonId = (text: string): boolean => EDITOR_COLON_IDS.some((shape) => shape.test(text))

/** Whether one reading holds a loadable form. */
const loadableIn = (read: string, colonId: boolean): boolean =>
  (!colonId && SCHEME.test(read)) || LEADING_SCRIPT_OR_DATA.test(read) || read.includes("//") || read.includes("\\") || CSS_URL.test(read)

/** `isLoadable` on a string already compatibility-folded. */
function loadableFolded(text: string, folded: string): boolean {
  // An editor id as written and as folded: no character folds into a second scheme past the check.
  const colonId = isEditorColonId(text.trim()) && isEditorColonId(folded.trim())
  const read = urlReadingOf(folded)
  if (loadableIn(read, colonId)) return true
  if (read.includes("%") && loadableIn(read.replace(PERCENT_ASCII, (_whole: string, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))).toLowerCase(), colonId)) return true
  return read.includes("&") && loadableIn(urlReading(decodedReferences(read)), colonId)
}

/**
 * Whether a string holds a form a browser or a URL parser loads or resolves: a
 * scheme, `//`, a backslash, CSS `url(`; read as a URL parser reads it, and
 * again with its ASCII percent escapes and character references decoded.
 */
export function isLoadable(text: string): boolean {
  if (PLAIN.test(text)) return false
  return loadableFolded(text, text.normalize("NFKC"))
}

// ── Strings: the other forms of an address ───────────────────────────────────

/** A compatibility-folded text with invisible characters dropped, controls or line separators read as a space, lower-cased. */
const shownReadingOf = (folded: string): string => folded.replace(IGNORABLE, "").replace(CONTROL_OR_LINE, " ").toLowerCase()

/** IPv6: `::` beside a hex digit ("::1", "2001:db8::"), the unspecified address alone or in brackets, or eight colon-joined hex groups. */
const IPV6 = /[0-9a-f]::|::[0-9a-f]|\[::\]|^\s*::\s*$|(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}/
/** `user@host`: a letter, digit or one of `._%+-` straight before the at sign and a letter or digit straight after ("Follow @handle" is not one). */
const USER_AT_HOST = /[\p{L}\p{N}._%+-]@[\p{L}\p{N}]/u
/** The loopback host's name, as a word. */
const LOCALHOST = /(?<![\p{L}\p{N}])localhost(?![\p{L}\p{N}])/u
/** IPv4 as one hex number, or written with dots and a hex or octal part ("0x7f.1", "0177.0.0.1"). */
const IPV4_HEX = /^0x[0-9a-f]{1,8}$/
const IPV4_DOTTED = /^(?:0x[0-9a-f]{1,8}|\d{1,12})(?:\.(?:0x[0-9a-f]{1,8}|\d{1,12})){1,3}$/
const HEX_OR_OCTAL_PART = /(?:^|\.)(?:0x|0[0-7]{2,}(?:\.|$))/
/** The loopback shortened ("127.1", "127.0.1"), as a whole value. */
const LOOPBACK_SHORT = /^127(?:\.\d{1,8}){1,2}$/

/** Wrapping a word may stand in (shown-text.ts), and a possessive "'s", taken off its ends. */
const WORD_OPENERS = /^['"¡¿\p{Ps}\p{Pi}]+/u
const WORD_CLOSERS = /(?:['’]s)?['".,:;!?。\p{Pe}\p{Pf}]*$/u
const NUMBER_CLOSERS = /[\p{Pe}\p{Pf},;!?]+$/u
/** Characters drawn as a slash, read as one. */
const LOOKALIKE_SLASHES = /[⁄∕⧸╱⟋〳]/g
const LOOKALIKE_SLASH = /[⁄∕⧸╱⟋〳]/
const NUMBER_PART = /^\d[\d.,]*%?$/
const WORD_PART = /^[\p{L}\p{N}]{1,16}$/u
const SHORT_WORD = /^\p{L}{1,3}$/u
const WHITESPACE_RUN = /\s+/u

/** Whether a word holding a slash is ordinary text, not a path (`holdsPath`). */
function isSlashInText(word: string): boolean {
  if (word === "/") return true
  const parts = word.split("/")
  if (parts.every((part) => NUMBER_PART.test(part))) return true
  if (parts.length !== 2) return false
  const [left = "", right = ""] = parts
  return (WORD_PART.test(left) && WORD_PART.test(right)) || (SHORT_WORD.test(left) && right === "")
}

/** `holdsPath` on a text already read as shown (`shownReadingOf`). */
function pathIn(shown: string): boolean {
  if (!shown.includes("/") && !LOOKALIKE_SLASH.test(shown)) return false
  for (const word of shown.replace(LOOKALIKE_SLASHES, "/").split(WHITESPACE_RUN)) {
    if (!word.includes("/")) continue
    const core = word.replace(WORD_OPENERS, "").replace(WORD_CLOSERS, "")
    if (!isSlashInText(core)) return true
  }
  return false
}

/**
 * Whether a text holds a path: a word with a slash that is not ordinary text —
 * a slash alone, between numbers, or the only one between two runs of letters
 * and digits or after a short word (`isSlashInText`).
 */
export const holdsPath = (text: string): boolean => pathIn(shownReadingOf(text.normalize("NFKC")))

/** Whether a text holds an IPv4 address written as a number with a hex or octal part, or is the loopback shortened. */
function holdsAddressNumber(shown: string): boolean {
  if (LOOPBACK_SHORT.test(shown.trim())) return true
  if (!shown.includes("0")) return false
  return shown.split(WHITESPACE_RUN).some((word) => {
    const core = word.replace(WORD_OPENERS, "").replace(NUMBER_CLOSERS, "")
    return IPV4_HEX.test(core) || (IPV4_DOTTED.test(core) && HEX_OR_OCTAL_PART.test(core))
  })
}

/**
 * A character every web address `hasWebAddressInText` finds needs, in the text
 * compatibility-folded: a full stop, a colon or a look-alike dot (its scheme,
 * `www.`, IP address and host name patterns each hold one). A text without
 * one is not read by it.
 */
const WEB_ADDRESS_CHARACTER = new RegExp(`[.:]|${LOOKALIKE_DOT}`, "u")

/** Why a string may not stand in an operation, or null. `rule` is the reading of an on-video text (the module's header). */
export function stringProblem(text: string, rule: OnVideoTextRule = "strict"): string | null {
  if (PLAIN.test(text)) return rule === "strict" && PLAIN_BUT_AN_ADDRESS.test(text) && strictOnly(shownReadingOf(text)) ? OP_REFUSALS.address : null
  const folded = text.normalize("NFKC")
  if (loadableFolded(text, folded)) return OP_REFUSALS.address
  if (rule === "loadable-only") return null
  if (strictOnly(shownReadingOf(folded))) return OP_REFUSALS.address
  if (WEB_ADDRESS_CHARACTER.test(folded) && hasWebAddressInText(text)) return OP_REFUSALS.webAddress
  return null
}

/** The forms of an address that load nothing by themselves, read on a text read as shown: IPv6, `user@host`, "localhost", an IPv4 number, a path. */
const strictOnly = (shown: string): boolean => IPV6.test(shown) || USER_AT_HOST.test(shown) || LOCALHOST.test(shown) || holdsAddressNumber(shown) || pathIn(shown)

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
  [item, "compositionControlOverrides", "*"],
]

/**
 * The texts drawn in the video, by operation: a text item's text and spans, a
 * subtitle item's cues, a clip's transcript captions, the cues (and their
 * words) of `addTranscriptCaptions`, a lottie's text overrides and a
 * composition's controls. Exact: every other field, known or not, is read
 * strictly whatever `OnVideoTextRule` says.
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
 * How an on-video text is read: `strict`, as every other string (no web
 * address, the platform's rule for every text an agent has shown), or
 * `loadable-only`, which refuses there only what loads (a scheme, `//`, a
 * backslash, `url(`), so a caption may name a bare domain.
 */
export type OnVideoTextRule = "strict" | "loadable-only"
/** THE decision for on-video text. Strict until decided otherwise. */
export const ON_VIDEO_TEXT_RULE: OnVideoTextRule = "strict"

/** Where a LUT effect's colour table sits, as base64 text (the module's header). */
export const INLINE_DATA_PATHS: Readonly<Record<string, readonly FieldPattern[]>> = {
  addEffect: [
    ["effect", "params", "lutData"],
    ["params", "lutData"],
  ],
  addItem: [["item", "effects", "*", "effect", "params", "lutData"]],
  updateItem: [["updates", "effects", "*", "effect", "params", "lutData"]],
}
/** Whole base64 text that does not start with "/". */
const BASE64 = /^(?:[A-Za-z0-9+][A-Za-z0-9+/]*={0,2})?$/

const atPath = (patterns: readonly FieldPattern[] | undefined, path: readonly (string | number)[]): boolean =>
  patterns !== undefined && patterns.some((pattern) => pattern.length === path.length && pattern.every((segment, i) => segment === "*" || segment === path[i]))

const isInlineData = (text: string): boolean => text.length <= OPS_WALK_LIMITS.dataChars && text.length % 4 === 0 && BASE64.test(text)

// ── The walk ─────────────────────────────────────────────────────────────────

export interface OpsAddressProblem {
  /** The operation's index, then the keys and indexes down to the field (never a key that is itself refused). */
  readonly path: ReadonlyArray<string | number>
  readonly message: string
}

export interface OpsCheckOptions {
  /** How an on-video text is read; `ON_VIDEO_TEXT_RULE` when not given. */
  readonly onVideoText?: OnVideoTextRule
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** One value waiting to be read: its parent's frame, the key or index it sits under, and its depth (an operation is 0). */
interface Frame {
  readonly value: unknown
  readonly parent: Frame | null
  readonly segment: string | number | null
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
 * The strict reading of a batch's strings and keys: one remembered for the
 * batch when it is short (keys, words and ids repeat), and every one read
 * counted against `OPS_WALK_LIMITS.readChars`.
 */
type StrictReader = (text: string) => string | null | typeof OVER_BUDGET
const MEMO_MAX_CHARS = 256
function strictReader(): StrictReader {
  const memo = new Map<string, string | null>()
  let read = 0
  return (text) => {
    const short = text.length <= MEMO_MAX_CHARS
    const known = short ? memo.get(text) : undefined
    if (known !== undefined) return known
    read += text.length
    if (read > OPS_WALK_LIMITS.readChars) return OVER_BUDGET
    const problem = stringProblem(text)
    if (short) memo.set(text, problem)
    return problem
  }
}

/** Why one key may not stand in an operation, or null. */
function keyProblem(key: string, strict: StrictReader): { message: string; named: boolean } | null {
  if (key.length > OPS_WALK_LIMITS.keyChars) return { message: OP_REFUSALS.keyTooLong, named: false }
  const read = strict(key)
  if (read === OVER_BUDGET) return { message: OP_REFUSALS.tooMuchToRead, named: false }
  // A key holding an address is never named back: the path stops at the object holding it.
  if (read !== null) return { message: OP_REFUSALS.addressInKey, named: false }
  if (isSourceKey(key)) return { message: OP_REFUSALS.sourceKey, named: true }
  return null
}

/**
 * The first part of a batch that may not reach the editor, or null: every
 * operation read whole (the module's header says how), in order, stopping at
 * the first problem or at any of `OPS_WALK_LIMITS`.
 */
export function opsAddressProblem(ops: readonly unknown[], options: OpsCheckOptions = {}): OpsAddressProblem | null {
  const onVideoText = options.onVideoText ?? ON_VIDEO_TEXT_RULE
  const strict = strictReader()
  let values = 0
  let chars = 0
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index]
    const kind = isRecord(op) && typeof op.op === "string" ? op.op : ""
    const refused = (frame: Frame | null, message: string): OpsAddressProblem => ({ path: [index, ...pathOf(frame)], message })
    const stack: Frame[] = [{ value: op, parent: null, segment: null, depth: 0 }]
    while (stack.length > 0) {
      const frame = stack.pop()!
      const { value } = frame
      values += 1
      if (values > OPS_WALK_LIMITS.values) return refused(null, OP_REFUSALS.tooManyValues)
      if (typeof value === "string") {
        chars += value.length
        if (chars > OPS_WALK_LIMITS.totalChars) return refused(null, OP_REFUSALS.tooMuchText)
        // A string past the limit is not read at all, unless it is inline data where the editor keeps some.
        const tooLong = value.length > OPS_WALK_LIMITS.stringChars
        const read = tooLong ? OP_REFUSALS.stringTooLong : strict(value)
        if (read === OVER_BUDGET) return refused(null, OP_REFUSALS.tooMuchToRead)
        const problem = read
        if (problem === null) continue
        const path = pathOf(frame)
        if (atPath(INLINE_DATA_PATHS[kind], path) && isInlineData(value)) continue
        // An on-video text read the looser way: only what loads is refused there.
        if (!tooLong && onVideoText === "loadable-only" && atPath(ON_VIDEO_TEXT_PATHS[kind], path) && stringProblem(value, "loadable-only") === null) continue
        return refused(frame, problem)
      }
      if (value === null || typeof value !== "object") continue
      if (frame.depth >= OPS_WALK_LIMITS.depth) return refused(frame, OP_REFUSALS.tooDeep)
      const children: Frame[] = []
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) children.push({ value: value[i], parent: frame, segment: i, depth: frame.depth + 1 })
      } else {
        for (const [key, inner] of Object.entries(value)) {
          chars += key.length
          if (chars > OPS_WALK_LIMITS.totalChars) return refused(null, OP_REFUSALS.tooMuchText)
          const problem = keyProblem(key, strict)
          if (problem) return refused(problem.named ? { value: inner, parent: frame, segment: key, depth: frame.depth + 1 } : frame, problem.message)
          children.push({ value: inner, parent: frame, segment: key, depth: frame.depth + 1 })
        }
      }
      // Read in the order written: the first problem in the batch is the one named.
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!)
    }
  }
  return null
}

/** The registry the schema guard reads: a schema in it is the checked operations (`__tests__/op-addresses-guard.test.ts`). */
export const ADDRESS_CHECKED = z.registry<{ readonly check: "ops-addresses" }>()


/**
 * The operations of an edit batch: the editor's own, each `{ op, …its fields }`,
 * checked here for addresses (`opsAddressProblem`), and otherwise by the editor.
 * A refusal is a validation issue at the field's path.
 */
export const checkedOps = z
  .array(z.looseObject({ op: z.string().min(1).max(64) }))
  .min(1)
  .max(MAX_OPS)
  .superRefine((ops, ctx) => {
    const problem = opsAddressProblem(ops)
    if (problem) ctx.addIssue({ code: "custom", path: [...problem.path], message: problem.message })
  })
  .register(ADDRESS_CHECKED, { check: "ops-addresses" })

/**
 * What the relay reads before a command is published, whatever route built
 * it: the operations a command carries (`ops`, and those of the edit it
 * carries), as `validation_error`'s issue, or null: read whole every time,
 * whatever read them before, so nothing changed or built after a route's
 * schema reaches a tab unread.
 */
export function opsProblemOfCommand(args: Readonly<Record<string, unknown>>): string | null {
  const carried: Array<[string, unknown]> = [
    ["args.ops", args.ops],
    ["args.edit.ops", isRecord(args.edit) ? args.edit.ops : undefined],
  ]
  for (const [at, ops] of carried) {
    if (ops === undefined) continue
    if (!Array.isArray(ops)) return `${at}: the editor's operations, as a list`
    const problem = opsAddressProblem(ops)
    if (problem) return `${[at, ...problem.path].join(".")}: ${problem.message}`
  }
  return null
}
