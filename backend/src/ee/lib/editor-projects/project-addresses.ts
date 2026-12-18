import { isOwnStorageAddress, type OwnStorageHosts } from "../../../lib/own-storage-address.js"
import { LOTTIE_SLOT_ID, isSourceKeyReading, keyReading } from "../editor-agent/source-keys.js"
import { refuse } from "./refusal.js"

/**
 * THE ADDRESS RULE: what a project's content may name when a connected app
 * saves it or restores a version of it (`request.ts` `addressRuleOf` decides
 * who is held to it; the routes hand it to the heavy-work thread, where
 * `heavy-jobs.ts` runs it on the content it already parsed). A connected app
 * never supplies an address the person's browser would load: media come only
 * from the person's library on this deployment's storage. Pure: it reads
 * nothing but the value and the hosts it is handed, so it runs on the
 * heavy-work thread.
 *
 * It reads the WHOLE content, at every depth, whatever its shape (the page's
 * envelope `{ format, projectJson, media }` or anything else), and only the
 * fields that load or are drawn with. Every other string is left alone: a
 * project holds any text the person typed, web addresses in captions
 * included. Content that breaks it is refused, never cleaned.
 *
 *  1. MEDIA: a media entry's `assetUrl` (an entry of the envelope's `media`,
 *     the files the page has the editor fetch when the project opens) is
 *     absent, null (the page reads an entry without an address as a file on
 *     the person's device, and fetches nothing), or an address on this
 *     deployment's own storage (`isOwnStorageAddress`). Whose file it is, is
 *     asked after this rule, off this thread (`own-media.ts`): this rule says
 *     where a file is, that one whose it is. An entry's other fields are not
 *     fetched (`ref`, `name`, `type`, `assetId`, `deviceOnly`); a source key
 *     among them is held as in 2.
 *  2. SOURCE KEYS (`source-keys.ts`, the rule the operations an app sends a
 *     live editor are held to): absent, or a value that carries no address
 *     ("", a number, a boolean, null), or exactly what the editor itself
 *     writes under that key (`SOURCE_FORMS`). Never a list or an object.
 *  3. FIELDS THE EDITOR DRAWS WITH, held to their value's shape so none can
 *     carry a CSS function that loads (`url(`, `image-set(`, …):
 *     - a colour (`isColour`): every key named like one (ending in "color" or
 *       "colour": a shape's fill, stroke and gradient colours, a text's colour
 *       and its background, shadow and stroke colours, a marker's, a track's,
 *       a project's or composition's background), the value of a composition
 *       control override whose control sets a colour, and such a control's
 *       default value;
 *     - a gradient map's custom stops (`customStops`): colours joined by commas;
 *     - an alpha mask's feather (`maskFeather`): a number;
 *     - a font family (`fontFamily`): a font's name, letters, digits and
 *       spaces (the editor asks the web-font service for it by name);
 *     - an `id`: an id's characters only (`[A-Za-z0-9_.:-]`), since the
 *       editor names its SVG masks and filters after its items' ids.
 *  4. MAPS KEYED BY IDS (`ID_KEYED_MAPS`: the envelope's media, a Lottie's
 *     text, colour and value overrides, a composition's control overrides).
 *     Such a map changes how its KEYS are read, never whether its VALUES are:
 *     each key is held to the id shape the editor writes there (and is never
 *     `__proto__`, `constructor` or `prototype`), and each value to what the
 *     editor writes there, by the map's own rule (`ID_KEYED_MAPS`, one entry
 *     per map, each stating both): a media entry is an object, read as in 1;
 *     a text override is text; a colour override a colour; a value override a
 *     number or a pair of numbers; a control override text or a colour, as
 *     its control sets (one that names no control is held to what is safe as
 *     either). No other value, so nothing can be nested under one of them.
 *  Nesting past `ADDRESS_RULE_MAX_DEPTH` is refused (no project nests near it).
 *
 * A refusal names the field's path and why, in fixed words, never its value;
 * a key that is not id-shaped is named `<key>`.
 */

/** The rule a save or restore is held to: null (not held), or this deployment's own storage hosts. */
export type AddressRule = { readonly ownStorage: OwnStorageHosts } | null

/** Why a field is refused: fixed words, never the value. */
export const ADDRESS_REFUSALS = {
  mediaAddress: "a media file is named only by its address in the person's library on this deployment's storage",
  sourceField: "a source field holds only what the editor itself writes there (leave it empty)",
  style: "a field the editor draws with holds only its value's shape (a colour, a number, a font name or an id)",
  idKey: "a map keyed by ids is keyed only by ids of the editor's shape",
  idKeyedValue: "a map keyed by ids holds only what the editor writes there",
  tooDeep: "content nested deeper than any project",
} as const

export interface ProjectAddressProblem {
  /** The keys and indexes down to the field (a key that is not id-shaped is named `<key>`). */
  readonly path: ReadonlyArray<string | number>
  readonly message: string
}

/** The deepest a project's content may nest for the rule (the editor's own files nest about a dozen levels). */
export const ADDRESS_RULE_MAX_DEPTH = 256

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const isContainer = (value: unknown): value is object => typeof value === "object" && value !== null

// ── Source keys ─────────────────────────────────────────────────────────────

/** A `blob:` address as a browser makes one for its own page: an https origin and a UUID. */
const PAGE_BLOB = /^blob:https:\/\/[a-z0-9.-]{1,253}(?::\d{1,5})?\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** The editor's cache file of a reversed clip: `media/<media id or item id>/cache/reverse-conform/<key>.mp4`, never a step out. */
const REVERSED_COPY_PATH = /^media\/[A-Za-z0-9_-]{1,128}\/cache\/reverse-conform\/[A-Za-z0-9._-]{1,200}\.mp4$/
/** A reversed copy's cache key (the editor's safe key: these characters, at most 180). */
const REVERSED_COPY_KEY = /^[A-Za-z0-9._-]{1,180}$/
/** A raster picture held inline, as base64 (never SVG, which is a document). */
const INLINE_RASTER_PREFIX = /^data:image\/(?:jpeg|png|webp);base64,/
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
function isInlineRaster(value: string): boolean {
  const prefix = INLINE_RASTER_PREFIX.exec(value)
  if (!prefix) return false
  const data = value.slice(prefix[0].length)
  return data.length % 4 === 0 && BASE64.test(data)
}

/** Whether the item holding a field is a reversed clip (`isReversed: true`): only such an item carries a reversed copy. */
const reversed = (holder: Record<string, unknown>) => holder.isReversed === true

/**
 * What the editor itself writes under each source key it uses, beyond what
 * carries no address at all (`carriesNoAddress`). A source key not listed
 * here (`src`, `audioSrc`, `thumbnailUrl`, or any other spelling of a source)
 * holds nothing else.
 *
 *  - `src` / `audioSrc`: the editor saves a clip's source empty (or leaves it
 *    out) and finds the file again by the clip's media id: a `blob:` source is
 *    emptied on every save, a clip opened from a saved project has none, and
 *    every other item has none.
 *  - `thumbnailUrl`: removed on every save and every load.
 *  - `reverseConformSrc` / `reverseConformPreviewSrc`: the `blob:` address of
 *    a reversed clip's copy in the page that made it; a load never uses it (it
 *    reads the copy again from its cache path, or drops it).
 *  - `reverseConformPath` / `reverseConformPreviewPath`: the copy's cache path
 *    in the person's own workspace, on a reversed clip.
 *  - `reverseConformKey` / `reverseConformPreviewKey`: the copy's cache key.
 *  - `reverseConformStatus`: one of the editor's states.
 *  - `thumbnail`: a project's old inline cover picture, a raster image.
 */
const SOURCE_FORMS: Readonly<Record<string, (value: string, holder: Record<string, unknown>) => boolean>> = {
  reverseConformSrc: (value, holder) => reversed(holder) && PAGE_BLOB.test(value),
  reverseConformPreviewSrc: (value, holder) => reversed(holder) && PAGE_BLOB.test(value),
  reverseConformPath: (value, holder) => reversed(holder) && REVERSED_COPY_PATH.test(value),
  reverseConformPreviewPath: (value, holder) => reversed(holder) && REVERSED_COPY_PATH.test(value),
  reverseConformKey: (value) => REVERSED_COPY_KEY.test(value),
  reverseConformPreviewKey: (value) => REVERSED_COPY_KEY.test(value),
  reverseConformStatus: (value) => value === "ready" || value === "pending" || value === "error",
  thumbnail: (value) => isInlineRaster(value),
}

/** A value under a source key that carries no address whatever the key: "", a number, a boolean, or null. */
const carriesNoAddress = (value: unknown): boolean => value === null || value === "" || typeof value === "number" || typeof value === "boolean"

/** Whether `value` may stand under the source key `key` of `holder` (2 above). */
export function sourceValueAllowed(key: string, value: unknown, holder: Record<string, unknown>): boolean {
  if (carriesNoAddress(value)) return true
  if (typeof value !== "string") return false
  const form = SOURCE_FORMS[key]
  return form !== undefined && form(value, holder)
}

// ── Fields the editor draws with ────────────────────────────────────────────

const HEX_COLOUR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
/** A colour function with plain arguments: no parenthesis inside, so no second function (no `url(`). */
const COLOUR_FUNCTION = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([0-9a-z.,%+\s/-]{0,80}\)$/i
/** A colour's name (`white`, `transparent`, `currentColor`): a bare word loads nothing. */
const COLOUR_NAME = /^[a-z]{1,32}$/i

/** Whether a string is a colour as the editor writes one (a hex, a colour function or a colour's name), or empty. */
export const isColour = (value: string): boolean => value === "" || HEX_COLOUR.test(value) || COLOUR_FUNCTION.test(value) || COLOUR_NAME.test(value)

/** A gradient map's custom stops: hex colours joined by commas (read trimmed: no pattern here backtracks on spaces). */
const COLOUR_STOPS = /^#[0-9a-f]{3,8}(?:\s*,\s*#[0-9a-f]{3,8})*$/i
/** A font's name: letters, digits and spaces (the editor asks the web-font service for it by this name). */
const FONT_NAME = /^[\p{L}\p{N} ]{0,100}$/u
/** An id: the characters ids are written with (UUIDs, `project:<id>:cover`, slugs). */
const ID = /^[A-Za-z0-9_.:-]{0,128}$/

const isId = (value: string): boolean => ID.test(value)
const isColourStops = (value: string): boolean => {
  const stops = value.trim()
  return stops === "" || COLOUR_STOPS.test(stops)
}
const isFontName = (value: string): boolean => FONT_NAME.test(value)
const neverAString = (): boolean => false

/**
 * The shape a drawn field's string must have, by key (read as a source key is
 * read, `keyReading`), or null when the key is not one (3 above). A value that
 * is not a string is not read here (a number, a boolean, null; a list or an
 * object is read as any other), but for the feather, which is a number.
 */
function drawnShape(key: string, read: string): ((value: string) => boolean) | null {
  if (key === "id") return isId
  if (key === "customStops") return isColourStops
  if (key === "maskFeather") return neverAString
  if (read.endsWith("color") || read.endsWith("colour")) return isColour
  if (read.endsWith("fontfamily")) return isFontName
  return null
}

/** What the rule does with a key: a source key (2), a drawn field's shape (3), or neither. */
interface KeyClass {
  readonly source: boolean
  readonly shape: ((value: string) => boolean) | null
}
const NEITHER: KeyClass = { source: false, shape: null }

/** Each key read once (`keyReading`) and classified, remembered for the keys a project repeats (a bounded number of them). */
function keyClassifier(): (key: string) => KeyClass {
  const memo = new Map<string, KeyClass>()
  return (key) => {
    const known = memo.get(key)
    if (known !== undefined) return known
    const read = keyReading(key)
    const source = isSourceKeyReading(read)
    const shape = source ? null : drawnShape(key, read)
    const answer = source || shape ? { source, shape } : NEITHER
    if (key.length <= 64 && memo.size < 4_096) memo.set(key, answer)
    return answer
  }
}

/** The composition control property that sets text; every other property a control can name sets a colour. */
const TEXT_CONTROL_PROPERTY = "text.text"

// ── Maps keyed by ids ───────────────────────────────────────────────────────

/** Keys an object must never be given, whatever shape they have. */
const RESERVED_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"])
const EDITOR_ID = /^[A-Za-z0-9_-]{1,128}$/
const LOTTIE_SLOT = new RegExp(`^${LOTTIE_SLOT_ID}$`, "u")
const LOTTIE_SLOT_KEY = new RegExp(`^s:${LOTTIE_SLOT_ID}$`, "u")
const LAYER_INDEX = /^\d{1,6}$/
const COLOUR_ORDINAL = /^c\d{1,6}$/

/** What a value under a map keyed by ids is judged to be: fine, refused, or judged once every control is known. */
type MapVerdict = "fine" | "refused" | "byControl"

/** One map keyed by ids: the shape of its keys and of its values, both stated (the editor's own). */
interface IdKeyedMap {
  readonly key: (key: string) => boolean
  readonly value: (value: unknown) => MapVerdict
  /** Whether its values are media entries, each read as an object (1 above). */
  readonly entries?: true
}

const isFiniteNumber = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value)

/**
 * Every map whose keys are ids, by the key it sits under, with what the
 * editor writes in it (its types, `src/types/timeline.ts`, and the Lottie and
 * composition code that reads them). Typed over every name, so a map added
 * here states both its keys and its values: no map can leave its values unread.
 *
 *  - `media` (the page's envelope only): media id → an entry object.
 *  - `textOverrides`: `s:<slot id>` or a text layer's index → the text drawn
 *    in the animation (Lottie text, which loads nothing).
 *  - `colorOverrides`: `s:<slot id>` or `c<ordinal>` → a colour (the editor
 *    writes `#rrggbb`, and turns it into numbers before drawing).
 *  - `slotOverrides`: a slot id → a number or a pair of numbers (the
 *    animation's own value slots).
 *  - `compositionControlOverrides`: control id → the text or colour that
 *    control sets (`byControl`).
 */
const ID_KEYED_MAPS: Readonly<Record<"media" | "textOverrides" | "colorOverrides" | "slotOverrides" | "compositionControlOverrides", IdKeyedMap>> = {
  media: { key: (key) => EDITOR_ID.test(key), value: (value) => (isRecord(value) ? "fine" : "refused"), entries: true },
  textOverrides: { key: (key) => LOTTIE_SLOT_KEY.test(key) || LAYER_INDEX.test(key), value: (value) => (typeof value === "string" ? "fine" : "refused") },
  colorOverrides: { key: (key) => LOTTIE_SLOT_KEY.test(key) || COLOUR_ORDINAL.test(key), value: (value) => (typeof value === "string" && isColour(value) ? "fine" : "refused") },
  slotOverrides: {
    key: (key) => LOTTIE_SLOT.test(key),
    value: (value) => (isFiniteNumber(value) || (Array.isArray(value) && value.length === 2 && value.every(isFiniteNumber)) ? "fine" : "refused"),
  },
  compositionControlOverrides: { key: (key) => EDITOR_ID.test(key), value: (value) => (typeof value === "string" ? "byControl" : "refused") },
}
type IdKeyedName = keyof typeof ID_KEYED_MAPS

const isIdKeyedName = (key: string | number): key is IdKeyedName => typeof key === "string" && Object.hasOwn(ID_KEYED_MAPS, key)

/**
 * Whether a control override that names NO control in the content is safe as
 * either thing a control sets: a colour, or text with no parenthesis and no
 * backslash (no CSS function can be written without one). The editor applies
 * an override only through a control of the same content, so one that names
 * none is never drawn; the editor also keeps one after its control is removed,
 * so such overrides are in real projects.
 */
const safeWhateverItsControl = (value: string): boolean => isColour(value) || !/[()\\]/.test(value)

// ── The walk ────────────────────────────────────────────────────────────────

/**
 * Where a frame sits: the content itself, a map keyed by ids (`ID_KEYED_MAPS`;
 * the media map only at the top of the content), one media entry, or anything
 * else, whose keys are field names.
 */
type Role = { readonly kind: "root" } | { readonly kind: "map"; readonly map: IdKeyedName } | { readonly kind: "mediaEntry" } | { readonly kind: "fields" }

interface Frame {
  readonly value: object
  readonly parent: Frame | null
  readonly segment: string | number | null
  readonly depth: number
  readonly role: Role
}

const FIELDS: Role = { kind: "fields" }

/** Whether `key` of a record in `role` names a map keyed by ids: the page's media map only at the top of the content (anywhere else `media` is a field like any other). */
const mapNamed = (role: Role, key: string | number): key is IdKeyedName => isIdKeyedName(key) && (key !== "media" || role.kind === "root")

function childRole(parent: Role, key: string | number, value: unknown): Role {
  if (parent.kind === "map") return ID_KEYED_MAPS[parent.map].entries && isRecord(value) ? { kind: "mediaEntry" } : FIELDS
  return isRecord(value) && mapNamed(parent, key) ? { kind: "map", map: key } : FIELDS
}

/** Whether a frame is a composition control (`compositionControls.controls[n]`). */
const isControl = (frame: Frame): boolean => typeof frame.segment === "number" && frame.parent?.segment === "controls" && frame.parent.parent?.segment === "compositionControls"

/** A key as a refusal names it: an id-shaped key as written, any other as `<key>` (a key is the caller's text). */
const ID_SHAPED_KEY = /^[A-Za-z0-9_-]{1,64}$/
const named = (segment: string | number): string | number => (typeof segment === "number" || ID_SHAPED_KEY.test(segment) ? segment : "<key>")

function pathOf(frame: Frame | null, last: string | number | null): Array<string | number> {
  const path: Array<string | number> = []
  if (last !== null) path.push(named(last))
  for (let at = frame; at !== null && at.segment !== null; at = at.parent) path.push(named(at.segment))
  return path.reverse()
}

/** One key of a record and its value, judged: fine (its value walked if it is a container), refused, or left to the controls. */
type Judgement = { readonly refused: string } | { readonly byControl: true } | null

/**
 * The first field of `doc` that breaks the rule, or null. Read in one pass,
 * without recursion, whatever the content's shape. Every key of every record
 * is judged by `judge`, whatever the record is, and every value that is a
 * list or an object is then walked; control overrides are judged once every
 * control is known.
 */
export function projectAddressProblem(doc: unknown, rule: NonNullable<AddressRule>): ProjectAddressProblem | null {
  if (!isContainer(doc)) return null
  const hosts = rule.ownStorage
  const classify = keyClassifier()
  /** The controls that set a colour and those that set text, by id, and the overrides that name a control, read at the end. */
  const colourControls = new Set<string>()
  const textControls = new Set<string>()
  const overrides: Array<{ frame: Frame; key: string; value: string }> = []

  /** Judges one key of `record` (in `frame`) and its value. */
  const judge = (frame: Frame, record: Record<string, unknown>, key: string, inner: unknown, colourControl: boolean): Judgement => {
    const { role } = frame
    // A map keyed by ids: its key is an id, its value what the map holds.
    if (role.kind === "map") {
      const map = ID_KEYED_MAPS[role.map]
      if (RESERVED_KEYS.has(key) || !map.key(key)) return { refused: ADDRESS_REFUSALS.idKey }
      const verdict = map.value(inner)
      if (verdict === "refused") return { refused: role.map === "media" ? ADDRESS_REFUSALS.mediaAddress : ADDRESS_REFUSALS.idKeyedValue }
      return verdict === "byControl" ? { byControl: true } : null
    }
    // Every other record's keys are field names. One that names a map keyed by ids holds that map (an object) or nothing.
    if (mapNamed(role, key) && inner !== null && !isRecord(inner)) return { refused: key === "media" ? ADDRESS_REFUSALS.mediaAddress : ADDRESS_REFUSALS.idKeyedValue }
    if (role.kind === "mediaEntry" && key === "assetUrl") return inner === null || (typeof inner === "string" && isOwnStorageAddress(inner, hosts)) ? null : { refused: ADDRESS_REFUSALS.mediaAddress }
    const kind = classify(key)
    if (kind.source) return sourceValueAllowed(key, inner, record) ? null : { refused: ADDRESS_REFUSALS.sourceField }
    const shape = colourControl && key === "defaultValue" ? isColour : kind.shape
    // A drawn field's string is held to its shape; the feather is a number, so any other value is refused.
    const breaks = typeof inner === "string" ? shape !== null && !shape(inner) : shape === neverAString && inner !== null && typeof inner !== "number"
    return breaks ? { refused: ADDRESS_REFUSALS.style } : null
  }

  const stack: Frame[] = [{ value: doc, parent: null, segment: null, depth: 0, role: { kind: "root" } }]
  while (stack.length > 0) {
    const frame = stack.pop()!
    if (frame.depth > ADDRESS_RULE_MAX_DEPTH) return { path: pathOf(frame, null), message: ADDRESS_REFUSALS.tooDeep }
    const { value } = frame
    const children: Frame[] = []
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const item: unknown = value[i]
        if (isContainer(item)) children.push({ value: item, parent: frame, segment: i, depth: frame.depth + 1, role: FIELDS })
      }
    } else {
      const record = value as Record<string, unknown>
      // A control: what it sets (any property but text's, so an unknown one too, sets a colour). An override is
      // looked up by the control's id as a key, so a numeric id names the same override as its text.
      const control = isControl(frame) && (typeof record.id === "string" || typeof record.id === "number") ? String(record.id) : null
      const colourControl = isControl(frame) && record.property !== TEXT_CONTROL_PROPERTY
      if (control !== null) (colourControl ? colourControls : textControls).add(control)
      // In the canonical text's order (keys sorted as `canonical.ts` sorts them), so the field named is the same
      // whatever order a client wrote the keys in.
      for (const key of Object.keys(record).sort()) {
        const inner = record[key]
        const judgement = judge(frame, record, key, inner, colourControl)
        if (judgement && "refused" in judgement) return { path: pathOf(frame, key), message: judgement.refused }
        if (judgement && "byControl" in judgement) overrides.push({ frame, key, value: inner as string })
        if (isContainer(inner)) children.push({ value: inner, parent: frame, segment: key, depth: frame.depth + 1, role: childRole(frame.role, key, inner) })
      }
    }
    // Read in that order.
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!)
  }
  for (const { frame, key, value } of overrides) {
    // A control that sets a colour wins over one that sets text under the same id; one that names none is held to both.
    const allowed = colourControls.has(key) ? isColour(value) : textControls.has(key) ? true : safeWhateverItsControl(value)
    if (!allowed) return { path: pathOf(frame, key), message: ADDRESS_REFUSALS.style }
  }
  return null
}

/** A refusal's message: the field's path, then why (fixed words). */
export const addressRefusalMessage = (problem: ProjectAddressProblem): string => `${problem.path.join(".") || "content"}: ${problem.message}`

/** Throws the rule's refusal (422 `address_not_allowed`, its message the path of the field) when `doc` breaks it. */
export function refuseOutsideAddresses(doc: unknown, rule: NonNullable<AddressRule>): void {
  const problem = projectAddressProblem(doc, rule)
  if (problem) throw refuse(422, "address_not_allowed", addressRefusalMessage(problem))
}

// ── The media files a project names ─────────────────────────────────────────

/** One media file a project names: its entry's id in the envelope's `media`, and the address. */
export interface MediaAddress {
  readonly id: string
  readonly url: string
}

/**
 * Every address the envelope's media name (`media.<id>.assetUrl`, a string),
 * in the order of the ids: exactly the field 1 above reads, and the only one
 * that can name a file on this deployment's storage (no source key holds an
 * address, 2 above). Anything else, at any depth, names none. Read for content
 * an app saves (after the rule passed it) and for the content stored before it,
 * whatever that holds (a person's own saves are not held to the rule, and an
 * older project may not be an envelope at all: then it names none).
 */
export function mediaAddressesOf(doc: unknown): MediaAddress[] {
  if (!isRecord(doc) || !isRecord(doc.media)) return []
  const out: MediaAddress[] = []
  for (const id of Object.keys(doc.media).sort()) {
    const entry = doc.media[id]
    if (isRecord(entry) && typeof entry.assetUrl === "string") out.push({ id, url: entry.assetUrl })
  }
  return out
}

/** The path a refusal names for a media entry's address (`media.<id>.assetUrl`, an id that is not id-shaped as `<key>`). */
export const mediaAddressPath = (id: string): Array<string | number> => ["media", named(id), "assetUrl"]
