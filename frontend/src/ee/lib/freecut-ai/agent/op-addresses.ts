/**
 * The panel's own reading of an agent's batch, before it is posted to the
 * editor: a second line behind the server, which reads every batch first and
 * stays the authority (`backend/src/ee/lib/editor-agent/op-addresses.ts` and
 * `op-text-rules.ts`). A batch is refused (`address_in_operation`) when one of
 * its operations, at any depth, has:
 *  - a source key (`isSourceKey`, whatever its value), or a key that is a name
 *    every object already has (`RESERVED_NAMES`);
 *  - an id (a value under a key named as one: `isIdKey`) that is not of the
 *    editor's id shape (`ID_SHAPE`), or is a reserved name;
 *  - a key or string with a form that loads, read as a URL parser reads a
 *    string and again with its ASCII escapes decoded: in on-video text (the
 *    exact `ON_VIDEO_TEXT_PATHS`) a scheme a browser acts on
 *    (`BROWSER_SCHEMES`) with something other than a space after its colon, a
 *    text that starts "javascript:" or "vbscript:", two slashes or backslashes
 *    in a row, a CSS function that loads (but for a word's plural in brackets,
 *    "URL(s)");
 *    anywhere else any scheme ("xxx:y"), a text that starts "data:" too, "//",
 *    a backslash, any CSS function that loads. The editor's own ids written
 *    with a colon are no scheme.
 * The lists, shapes, paths and patterns are the server's, held equal by
 * `__tests__/op-addresses.test.ts`; the server refuses more (a host's name, a
 * path, an IP address outside on-video text), never less.
 *
 * Only an agent's batches are read here (an `apply`, a `show`'s edit): the
 * panel's own Edit with AI runs and its placing of added media build their
 * operations in this tab and post them without this reading.
 */

/** The most the reading opens before it refuses a batch: as deep and as many values as the server reads. */
export const OPS_READ_LIMITS = { depth: 32, values: 250_000 } as const

/** How a key is read before it is compared: these characters dropped, then lower-cased. */
const KEY_SPELLING = /[\s_.\-\p{Default_Ignorable_Code_Point}]/gu
export const SOURCE_KEY_PREFIXES: readonly string[] = ["reverseconform", "src", "url", "uri", "href"]
export const SOURCE_KEY_SUFFIXES: readonly string[] = ["src", "srcset", "url", "uri", "href", "path"]
export const SOURCE_KEY_NAMES: readonly string[] = ["thumbnail"]

/** Whether a key is a source key: an operation names media only by id, and never sets one. */
export function isSourceKey(key: string): boolean {
  const read = key.normalize("NFKC").replace(KEY_SPELLING, "").toLowerCase()
  return (
    SOURCE_KEY_NAMES.includes(read) ||
    SOURCE_KEY_PREFIXES.some((prefix) => read.startsWith(prefix)) ||
    SOURCE_KEY_SUFFIXES.some((suffix) => read.endsWith(suffix) || read.endsWith(`${suffix}s`))
  )
}

/** The names every object already has: no key or id may be one. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set(["__proto__", "prototype", ...Object.getOwnPropertyNames(Object.prototype)])
/** A key naming an id or a list of ids. */
export const ID_KEY = /^(?:[iI][dD]s?|.*[a-z0-9]I[dD]s?|.*[_-][iI][dD]s?)$/
export const isIdKey = (key: string): boolean => ID_KEY.test(key)
/** An id as the editor writes one. */
export const ID_SHAPE = /^[\p{L}\p{N}_.:-]{1,256}$/u

/** The editor's own ids written with a colon: the server's one list (`backend/src/ee/lib/editor-agent/editor-id-shapes.ts`). */
export const EDITOR_COLON_IDS: readonly RegExp[] = [
  /^effect:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/,
  /^pathVertex:\d{1,6}:(?:positionX|positionY|inX|inY|outX|outY)$/,
  /^project:[A-Za-z0-9_-]{1,64}:cover$/,
  /^s:(?:(?![\uA78F\u02D1\u1427\uA4F8])[\p{L}\p{N} _-]){1,128}$/u,
]
export const SCHEME = /(?:^|[^a-z0-9+.-])[a-z][a-z0-9+.-]*:(?!\s|$)/
export const LEADING_SCRIPT_OR_DATA = /^(?:javascript|vbscript|livescript|data):/
export const LEADING_SCRIPT = /^(?:javascript|vbscript|livescript):/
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
const BROWSER_SCHEME = new RegExp(`(?:^|[^a-z0-9+.-])(?:${BROWSER_SCHEMES.map((s) => s.replace(/[-.+]/g, "\\$&")).join("|")}):(?!\\s)`)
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
const CSS_LOADING_FUNCTION = new RegExp(`(?:^|[^a-z0-9_-])(?:url\\s*|${CSS_LOADING_FUNCTIONS.filter((f) => f !== "url").join("|")})\\(`)
/** Two slashes or backslashes in a row, in any order: where a URL parser reads a host name next. */
export const SLASH_PAIR = /[\\/]{2}/
const PLURAL_IN_BRACKETS = /(?<=(?:^|[^a-z0-9_-])(?:url|src|image|element|paint))\((?:e?s)\)/g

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
const PERCENT_ASCII = /%([0-7][0-9a-f])/gi
const CHARACTER_REFERENCE = /&#(?:x([0-9a-f]{1,6})|([0-9]{1,7}));?|&(colon|sol|bsol|lpar|period|commat);/gi
const NAMED_REFERENCES: Readonly<Record<string, string>> = { colon: ":", sol: "/", bsol: "\\", lpar: "(", period: ".", commat: "@" }

const urlReading = (text: string): string => trimmedForUrl(text.normalize("NFKC").replace(IGNORABLE, "").replace(TAB_OR_LINE_BREAK, "")).toLowerCase()

function decodedReferences(read: string): string {
  return read.replace(CHARACTER_REFERENCE, (_whole: string, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
    if (name !== undefined) return NAMED_REFERENCES[name.toLowerCase()] ?? ""
    const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(decimal)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
  })
}

/** The readings a string is read in: as a URL parser reads it, and with its ASCII escapes decoded. */
function readings(text: string): string[] {
  const read = urlReading(text)
  const forms = [read]
  if (read.includes("%")) forms.push(read.replace(PERCENT_ASCII, (_whole: string, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))).toLowerCase())
  if (read.includes("&")) forms.push(urlReading(decodedReferences(read)))
  return forms
}

const isEditorColonId = (text: string): boolean => [text.trim(), text.normalize("NFKC").trim()].every((form) => EDITOR_COLON_IDS.some((shape) => shape.test(form)))

/** Whether a string holds a form that loads, read strictly: any scheme, `//`, a backslash, a CSS function that loads. */
export function isLoadable(text: string): boolean {
  const colonId = isEditorColonId(text)
  return readings(text).some(
    (read) => (!colonId && SCHEME.test(read)) || LEADING_SCRIPT_OR_DATA.test(read) || read.includes("//") || read.includes("\\") || CSS_LOADING_FUNCTION.test(read),
  )
}

/** Whether an on-video text holds a form a browser could load. */
export function isLoadableOnVideo(text: string): boolean {
  return readings(text).some(
    (read) => BROWSER_SCHEME.test(read) || LEADING_SCRIPT.test(read) || SLASH_PAIR.test(read) || CSS_LOADING_FUNCTION.test(read.replace(PLURAL_IN_BRACKETS, "")),
  )
}

type FieldPattern = readonly string[]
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
/** The texts drawn in the video, by operation (the server's `ON_VIDEO_TEXT_PATHS`; `*` is any index or key). */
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
 * Where a LUT effect's colour table sits, as base64 text, whose alphabet holds
 * "/": there a whole base64 value that does not start with "/" is data, not an
 * address (the server's `INLINE_DATA_PATHS`).
 */
export const INLINE_DATA_PATHS: Readonly<Record<string, readonly FieldPattern[]>> = {
  addEffect: [
    ["effect", "params", "lutData"],
    ["params", "lutData"],
  ],
  addItem: [["item", "effects", "*", "effect", "params", "lutData"]],
  updateItem: [["updates", "effects", "*", "effect", "params", "lutData"]],
}
const BASE64 = /^(?:[A-Za-z0-9+][A-Za-z0-9+/]*={0,2})?$/
/** The longest inline data the server takes. */
const DATA_MAX_CHARS = 262_144

const atPath = (patterns: readonly FieldPattern[] | undefined, path: readonly (string | number)[]): boolean =>
  patterns !== undefined && patterns.some((pattern) => pattern.length === path.length && pattern.every((segment, i) => segment === "*" || segment === path[i]))
const isInlineData = (kind: string, path: readonly (string | number)[], text: string): boolean =>
  text.length <= DATA_MAX_CHARS && text.length % 4 === 0 && BASE64.test(text) && atPath(INLINE_DATA_PATHS[kind], path)

/** The operation that carries an address, and the keys down to the field (never a key holding an address). */
export interface AddressInOperation {
  readonly index: number
  readonly field: string
}

/** Whether a string at `path` (under the key `field`) of an operation of `kind` may not be posted. */
function refusedString(text: string, kind: string, path: readonly (string | number)[], field: string | null): boolean {
  // An id field holds the editor's id shape, which leaves no form that loads but a scheme's colon ("track:2"); the
  // editor never reads an id field as an address, so an id in that shape is not read for one.
  if (field !== null && isIdKey(field)) return !ID_SHAPE.test(text) || RESERVED_NAMES.has(text)
  if (atPath(ON_VIDEO_TEXT_PATHS[kind], path)) return isLoadableOnVideo(text)
  return isLoadable(text) && !isInlineData(kind, path, text)
}

/** The first operation of a batch the editor must not be posted, or null (the module's header). */
export function addressInOperations(ops: ReadonlyArray<unknown>): AddressInOperation | null {
  let values = 0
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index]
    const named = typeof op === "object" && op !== null ? (op as { op?: unknown }).op : undefined
    const kind = typeof named === "string" ? named : ""
    const stack: Array<{ value: unknown; path: readonly (string | number)[]; field: string | null }> = [{ value: op, path: [], field: null }]
    while (stack.length > 0) {
      const { value, path, field } = stack.pop()!
      const at = (where: readonly (string | number)[]): AddressInOperation => ({ index, field: where.join(".") })
      if ((values += 1) > OPS_READ_LIMITS.values) return at([])
      if (typeof value === "string") {
        if (refusedString(value, kind, path, field)) return at(path)
        continue
      }
      if (value === null || typeof value !== "object") continue
      if (path.length >= OPS_READ_LIMITS.depth) return at(path)
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i--) stack.push({ value: value[i], path: [...path, i], field })
        continue
      }
      const entries = Object.entries(value)
      for (const [key] of entries) {
        // A key holding an address is never named back: the field stops at the object holding it.
        if (isLoadable(key)) return at(path)
        if (RESERVED_NAMES.has(key) || isSourceKey(key)) return at([...path, key])
      }
      for (let i = entries.length - 1; i >= 0; i--) stack.push({ value: entries[i]![1], path: [...path, entries[i]![0]], field: entries[i]![0] })
    }
  }
  return null
}
