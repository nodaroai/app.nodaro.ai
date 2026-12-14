/**
 * The panel's own reading of an agent's batch, before it is posted to the
 * editor: a second line behind the server, which reads every batch first and
 * stays the authority (`backend/src/ee/lib/editor-agent/op-addresses.ts`). A
 * batch is refused (`address_in_operation`) when one of its operations, at any
 * depth, has a source key (`isSourceKey`, whatever its value) or a key or
 * string with a form that loads: a scheme ("https:", "blob:x", any
 * "xxx:y"), a string that starts "javascript:", "vbscript:" or "data:", "//",
 * a backslash, CSS "url(" — read as a URL parser reads a string, and again
 * with its ASCII escapes decoded. The editor's own ids written with a colon
 * (an effect's keyframe property, a path vertex's, a lottie slot's override
 * key) are no scheme. The lists and patterns are the server's, held equal by
 * `__tests__/op-addresses.test.ts`; the server refuses more (a host's name, a
 * path, an IP address), never less.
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

export const EDITOR_COLON_IDS: readonly RegExp[] = [
  /^effect:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/,
  /^pathVertex:\d{1,6}:(?:positionX|positionY|inX|inY|outX|outY)$/,
  /^s:[\p{L}\p{N} _.-]{1,128}$/u,
]
export const SCHEME = /(?:^|[^a-z0-9+.-])[a-z][a-z0-9+.-]*:(?!\s|$)/
export const LEADING_SCRIPT_OR_DATA = /^(?:javascript|vbscript|livescript|data):/
export const CSS_URL = /(?:^|[^a-z0-9_-])url\s*\(/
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

const loadableIn = (read: string, colonId: boolean): boolean =>
  (!colonId && SCHEME.test(read)) || LEADING_SCRIPT_OR_DATA.test(read) || read.includes("//") || read.includes("\\") || CSS_URL.test(read)

/** Whether a string holds a form that loads: a scheme, `//`, a backslash, CSS `url(`; also with its ASCII escapes decoded. */
export function isLoadable(text: string): boolean {
  // An editor id as written and as folded: no character folds into a second scheme past the check.
  const colonId = [text.trim(), text.normalize("NFKC").trim()].every((form) => EDITOR_COLON_IDS.some((shape) => shape.test(form)))
  const read = urlReading(text)
  if (loadableIn(read, colonId)) return true
  if (read.includes("%") && loadableIn(read.replace(PERCENT_ASCII, (_whole: string, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))).toLowerCase(), colonId)) return true
  return read.includes("&") && loadableIn(urlReading(decodedReferences(read)), colonId)
}

/**
 * Where a LUT effect's colour table sits, as base64 text, whose alphabet holds
 * "/": there a whole base64 value that does not start with "/" is data, not an
 * address (the server's `INLINE_DATA_PATHS`; `*` is any index).
 */
export const INLINE_DATA_PATHS: Readonly<Record<string, ReadonlyArray<readonly string[]>>> = {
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

const isInlineData = (kind: unknown, path: readonly (string | number)[], text: string): boolean =>
  typeof kind === "string" &&
  text.length <= DATA_MAX_CHARS &&
  text.length % 4 === 0 &&
  BASE64.test(text) &&
  (INLINE_DATA_PATHS[kind] ?? []).some((pattern) => pattern.length === path.length && pattern.every((segment, i) => segment === "*" || segment === path[i]))

/** The operation that carries an address, and the keys down to the field (never a key that is itself refused). */
export interface AddressInOperation {
  readonly index: number
  readonly field: string
}

/** The first operation of a batch with a source key or a form that loads, or null (the module's header). */
export function addressInOperations(ops: ReadonlyArray<unknown>): AddressInOperation | null {
  let values = 0
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index]
    const kind = typeof op === "object" && op !== null ? (op as { op?: unknown }).op : undefined
    const stack: Array<{ value: unknown; path: readonly (string | number)[] }> = [{ value: op, path: [] }]
    while (stack.length > 0) {
      const { value, path } = stack.pop()!
      const at = (field: readonly (string | number)[]): AddressInOperation => ({ index, field: field.join(".") })
      if ((values += 1) > OPS_READ_LIMITS.values) return at([])
      if (typeof value === "string") {
        if (isLoadable(value) && !isInlineData(kind, path, value)) return at(path)
        continue
      }
      if (value === null || typeof value !== "object") continue
      if (path.length >= OPS_READ_LIMITS.depth) return at(path)
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i--) stack.push({ value: value[i], path: [...path, i] })
        continue
      }
      const entries = Object.entries(value)
      for (const [key] of entries) {
        // A key holding an address is never named back: the field stops at the object holding it.
        if (isLoadable(key)) return at(path)
        if (isSourceKey(key)) return at([...path, key])
      }
      for (let i = entries.length - 1; i >= 0; i--) stack.push({ value: entries[i]![1], path: [...path, entries[i]![0]] })
    }
  }
  return null
}
