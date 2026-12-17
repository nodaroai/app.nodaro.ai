/**
 * How one string of an operation is read for an address (`op-addresses.ts`
 * walks the operations and says where each reading applies). Two readings:
 *
 * STRICT, for every key and every string but on-video text (`stringProblem`):
 *  - loadable forms (`isLoadable`), read as a URL parser reads a string
 *    (compatibility forms undone, invisible characters, tabs and line breaks
 *    dropped, the ends trimmed, lower-cased) and again with ASCII percent
 *    escapes and character references decoded: a scheme (a letter-led word
 *    straight before a colon with something other than a space after it:
 *    `https:`, `blob:x`, `data:…`, any `xxx:y`), a string that starts
 *    `javascript:`, `vbscript:` or `data:` whatever follows, `//` anywhere, any
 *    backslash, and a CSS function that loads (`CSS_LOADING_FUNCTIONS`: `url(`,
 *    `image-set(`, `cross-fade(`, `image(`, `element(`, `src(`, `paint(` and
 *    their prefixed forms). The editor's own ids written with a colon
 *    (`EDITOR_COLON_IDS`), matched whole as written and as folded, are no
 *    scheme. Times and ratios ("12:30", "16:9") are not either: a scheme
 *    starts with a letter;
 *  - an IPv6 form, a `user@host` (an ASCII user name straight before the at
 *    sign), the word "localhost", an IPv4 address written with a hex or octal
 *    part, as one hex number or, as the whole value, the loopback shortened.
 *    A number of eight to ten digits is left alone: it is as often a phone
 *    number, and reaches no host without a scheme or `//`;
 *  - a path (`holdsPath`): a word with a slash, unless the slash is alone, all
 *    its parts are numbers ("24/7", "1/2/2024", "50%/50%"), or it is the only
 *    one, between two parts each a run of letters and digits or a number
 *    ("and/or", "A/B", "Q1/Q2", "$5/month", "1-1/2", "1/2-inch", "ו-1/2"), or
 *    after a short word ("w/");
 *  - a web address as the platform reads one in every text an agent sends to
 *    be shown (`hasWebAddressInText`: `www.`, a host name, a dotted IPv4
 *    address; a bare media file's name such as "intro.mov" is not one, a
 *    dotted word such as "Name.js" is). Read only on a text with a full
 *    stop, a colon or a look-alike dot (`WEB_ADDRESS_CHARACTER`), as every
 *    address it finds holds one.
 *
 * ON-VIDEO, for the texts drawn in the video (`onVideoProblem`): only what a
 * browser could load, read the same ways. A scheme counts only when it is one
 * a browser acts on (`BROWSER_SCHEMES`: `https:`, `data:`, `blob:`,
 * `javascript:`, `file:`, …) with something other than a space after its
 * colon, so "Title:Main", "Note: hi" and "AI：すごい" are prose; a text that
 * starts `javascript:` or `vbscript:` whatever follows; two slashes or
 * backslashes in a row (`SLASH_PAIR`, in any order); a CSS function that
 * loads, but for an ordinary word's plural written "(s)" or "(es)" ("URL(s)",
 * "image(s)"). A domain, a dotted name, a path, an "@" and a lone backslash
 * ("\o/") are text there.
 *
 * Each pattern reads in time linear in its input (`__tests__/op-addresses-cost.test.ts`).
 */
import { colonIdKept } from "./address-allowlist.js"
import { EDITOR_COLON_ID_SHAPES } from "./editor-id-shapes.js"
import { LOOKALIKE_DOT, NO_WEB_ADDRESS_IN_TEXT, hasWebAddressInText } from "./shown-text.js"

/** Where media come from instead, said in every refusal of an address. */
export const MEDIA_BY_ID = "media come in only through the editor's media: add a file with editor_add_media, then place it with placeMedia or addClip by its id"

/** A string's problem: the rule it breaks, and what to write instead (fixed words: nothing of the value). */
export interface TextProblem {
  readonly rule: "address" | "web_address"
  readonly message: string
}
export const ADDRESS: TextProblem = { rule: "address", message: `no address, link or file path in an operation (${MEDIA_BY_ID})` }
export const WEB_ADDRESS: TextProblem = { rule: "web_address", message: NO_WEB_ADDRESS_IN_TEXT }

const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu
const TAB_OR_LINE_BREAK = /[\t\n\r]/g
/** Controls and line or paragraph separators, read as a space in a text. */
const CONTROL_OR_LINE = /[\p{Cc}\p{Zl}\p{Zp}]/gu

/** What a URL parser trims off both ends: C0 controls and spaces (every code unit up to U+0020). */
function trimmedForUrl(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && text.charCodeAt(start) <= 0x20) start++
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end--
  return text.slice(start, end)
}

/**
 * The editor's own ids written with a colon, matched whole (`editor-id-shapes.ts`, the one list the read allowlist
 * reads too): an effect's keyframe property, a path vertex's, a project's cover picture and a lottie slot's override
 * key (`s:<slot id>`). Only the scheme reading is waived for them: every other check still reads them.
 */
export const EDITOR_COLON_IDS: readonly RegExp[] = EDITOR_COLON_ID_SHAPES

/** A scheme: a letter-led word straight before a colon with something other than a space after it ("https:", "blob:x", "data:…"). */
export const SCHEME = /(?:^|[^a-z0-9+.-])[a-z][a-z0-9+.-]*:(?!\s|$)/
/** A string a browser runs or decodes as an address whatever follows the colon. */
export const LEADING_SCRIPT_OR_DATA = /^(?:javascript|vbscript|livescript|data):/
/** A string a browser runs as a script whatever follows the colon (on-video text: "Data: 3 clips" is prose). */
export const LEADING_SCRIPT = /^(?:javascript|vbscript|livescript):/
/**
 * The schemes a browser acts on: fetches, runs, opens or hands to an app (the
 * on-video reading counts only these; the strict one counts every scheme).
 */
export const BROWSER_SCHEMES: readonly string[] = [
  "http",
  "https",
  "ftp",
  "ftps",
  "sftp",
  "file",
  "data",
  "blob",
  "filesystem",
  "javascript",
  "vbscript",
  "livescript",
  "ws",
  "wss",
  "about",
  "view-source",
  "jar",
  "intent",
  "chrome",
  "chrome-extension",
  "moz-extension",
  "safari-extension",
  "ms-appx",
  "ms-appx-web",
  "resource",
  "mailto",
  "tel",
  "sms",
  "smsto",
  "webcal",
  "feed",
  "magnet",
  "rtsp",
  "rtmp",
  "mms",
]
/** One of `BROWSER_SCHEMES` straight before a colon with nothing or something other than a space after it. */
export const BROWSER_SCHEME = new RegExp(`(?:^|[^a-z0-9+.-])(?:${BROWSER_SCHEMES.map((s) => s.replace(/[-.+]/g, "\\$&")).join("|")}):(?!\\s)`)
/** The CSS functions that load what they name. */
export const CSS_LOADING_FUNCTIONS: readonly string[] = [
  "url",
  "src",
  "image",
  "image-set",
  "-webkit-image-set",
  "cross-fade",
  "-webkit-cross-fade",
  "element",
  "-moz-element",
  "-moz-image-rect",
  "paint",
]
/** One of `CSS_LOADING_FUNCTIONS` straight before "(" (`url` also with spaces between). */
export const CSS_LOADING_FUNCTION = new RegExp(`(?:^|[^a-z0-9_-])(?:url\\s*|${CSS_LOADING_FUNCTIONS.filter((f) => f !== "url").join("|")})\\(`)
/** An ordinary word's plural written in brackets ("URL(s)", "image(es)"): prose in an on-video text. */
const PLURAL_IN_BRACKETS = /(?<=(?:^|[^a-z0-9_-])(?:url|src|image|element|paint))\((?:e?s)\)/g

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

/** The readings a string's loadable forms are looked for in: as a URL parser reads it, and with its ASCII escapes decoded. */
function readingsOf(folded: string): string[] {
  const read = urlReadingOf(folded)
  const forms = [read]
  if (read.includes("%")) forms.push(read.replace(PERCENT_ASCII, (_whole: string, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))).toLowerCase())
  if (read.includes("&")) forms.push(urlReading(decodedReferences(read)))
  return forms
}

/** Whether one reading holds a loadable form, strictly. */
const strictLoadableIn = (read: string, colonId: boolean): boolean =>
  (!colonId && SCHEME.test(read)) || LEADING_SCRIPT_OR_DATA.test(read) || read.includes("//") || read.includes("\\") || CSS_LOADING_FUNCTION.test(read)

/**
 * Two slashes or backslashes in a row, in any order (two slashes, two backslashes, or one of each): where a URL
 * parser reads a host name next. One backslash alone (a shrug's, "\o/") leads nowhere but the page's own address.
 */
export const SLASH_PAIR = /[\\/]{2}/
/** Whether one reading holds a form a browser could load, as on-video text is read. */
const onVideoLoadableIn = (read: string): boolean =>
  BROWSER_SCHEME.test(read) || LEADING_SCRIPT.test(read) || SLASH_PAIR.test(read) || CSS_LOADING_FUNCTION.test(read.replace(PLURAL_IN_BRACKETS, ""))

/** `isLoadable` on a string already compatibility-folded. */
function loadableFolded(text: string, folded: string): boolean {
  // An editor id as written and as folded: no character folds into a second scheme past the check.
  // Its parts read as text, as the read allowlist reads them (`colonIdKept`): only the name and the colons are exempt.
  const colonId = colonIdKept(text.trim()) && colonIdKept(folded.trim())
  return readingsOf(folded).some((read) => strictLoadableIn(read, colonId))
}

/**
 * Whether a string holds a form a browser or a URL parser loads or resolves: a
 * scheme, `//`, a backslash, a CSS function that loads; read as a URL parser
 * reads it, and again with its ASCII percent escapes and character references
 * decoded.
 */
export function isLoadable(text: string): boolean {
  if (PLAIN.test(text)) return false
  return loadableFolded(text, text.normalize("NFKC"))
}

/** Whether an on-video text holds a form a browser could load (the module's header). */
export function isLoadableOnVideo(text: string): boolean {
  if (PLAIN.test(text)) return false
  return readingsOf(text.normalize("NFKC")).some(onVideoLoadableIn)
}

// ── Strings: the other forms of an address ───────────────────────────────────

/** A compatibility-folded text with invisible characters dropped, controls or line separators read as a space, lower-cased. */
const shownReadingOf = (folded: string): string => folded.replace(IGNORABLE, "").replace(CONTROL_OR_LINE, " ").toLowerCase()

/** IPv6: `::` beside a hex digit ("::1", "2001:db8::"), the unspecified address alone or in brackets, or eight colon-joined hex groups. */
const IPV6 = /[0-9a-f]::|::[0-9a-f]|\[::\]|^\s*::\s*$|(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}/
/**
 * `user@host`: an ASCII letter, digit or one of `._%+-` straight before the at sign and a letter or digit straight
 * after. "Follow @handle" is not one, and neither is a handle after another script's word ("Instagramで@talasa").
 */
const USER_AT_HOST = /[a-z0-9._%+-]@[\p{L}\p{N}]/u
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
/**
 * A number as one part of a single slash: a number that may carry a currency sign or a short word or number joined
 * by a hyphen before it ("$5", "1-1", "ו-1"), and a hyphen and a word after it ("2-inch").
 */
const NUMBER_WITH_AFFIXES = /^(?:\p{Sc}|\p{L}{1,3}-|\d{1,4}-)?\d[\d.,]*%?(?:-\p{L}{1,16})?$/u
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
  const part = (side: string) => WORD_PART.test(side) || NUMBER_WITH_AFFIXES.test(side)
  return (part(left) && part(right)) || (SHORT_WORD.test(left) && right === "")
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

/** Whether a text holds a path: a word with a slash that is not ordinary text (`isSlashInText`). */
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

/** The forms of an address that load nothing by themselves, read on a text read as shown: IPv6, `user@host`, "localhost", an IPv4 number, a path. */
const strictOnly = (shown: string): boolean => IPV6.test(shown) || USER_AT_HOST.test(shown) || LOCALHOST.test(shown) || holdsAddressNumber(shown) || pathIn(shown)

/** Why a string may not stand in an operation, read strictly (the module's header), or null. */
export function stringProblem(text: string): TextProblem | null {
  if (PLAIN.test(text)) return PLAIN_BUT_AN_ADDRESS.test(text) && strictOnly(shownReadingOf(text)) ? ADDRESS : null
  const folded = text.normalize("NFKC")
  if (loadableFolded(text, folded)) return ADDRESS
  if (strictOnly(shownReadingOf(folded))) return ADDRESS
  if (WEB_ADDRESS_CHARACTER.test(folded) && hasWebAddressInText(text)) return WEB_ADDRESS
  return null
}

/**
 * Why a value in a field that is an id by name, already in the editor's id shape (letters, digits, "_", "-", "."
 * and ":": no slash, backslash, bracket, quote, "@", "%", "&" or space), may not stand, or null. The shape leaves
 * no form that loads but a scheme's colon, and the editor never reads an id field as an address: it looks an id up,
 * names a cache file of its own by it, or sets it inside a quoted selector or a `url(#…)` fragment, none of which
 * the shape can leave. So an id is not read for a web address ("intro.v2"), and its colon is held apart: only the
 * editor's own colon ids may hold one (`op-addresses.ts` `isIdValue`); the other forms of an address the shape can
 * still hold are refused, as everywhere: "localhost", IPv6, an IPv4 number.
 */
export function idValueProblem(text: string): TextProblem | null {
  const shown = shownReadingOf(text.normalize("NFKC"))
  return IPV6.test(shown) || LOCALHOST.test(shown) || holdsAddressNumber(shown) ? ADDRESS : null
}

/** Why an on-video text may not stand in an operation (only what a browser could load), or null. */
export const onVideoProblem = (text: string): TextProblem | null => (isLoadableOnVideo(text) ? ADDRESS : null)

/** Whether a text, not loadable, holds no web address once a trailing file extension of `extensions` is taken off. */
export function isFileNameWith(text: string, extensions: readonly string[]): boolean {
  const dot = text.lastIndexOf(".")
  if (dot <= 0 || !extensions.includes(text.slice(dot + 1).toLowerCase())) return false
  const stem = text.slice(0, dot)
  return stringProblem(stem) === null && !text.includes("/")
}
