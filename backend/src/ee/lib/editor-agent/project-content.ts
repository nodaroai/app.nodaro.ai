/**
 * What an agent is told of an editor project's saved content
 * (`get_editor_project`, where the deployment turns `projects` on): the
 * media the project uses, by the editor's id, name and type, and, only when
 * asked, the editor's project file. Pure, with no server imports: it runs on
 * the editor projects' heavy-work thread, loaded only by an agent's read
 * (`editor-projects/heavy-jobs.ts`).
 *
 * NO ADDRESS LEAVES THE PLATFORM THROUGH IT. A saved project holds the
 * person's Media addresses (the page's `assetUrl`), the editor's `blob:`
 * and `data:` sources and pictures, digests of the person's files, and any
 * text the person typed. So what may stay is decided by what a value IS,
 * never by the name of the field it sits in: every string, and every object
 * key, at every depth, is kept only when the allowlist passes it
 * (`address-allowlist.ts`, `mayStay`). A string that does not is replaced by
 * `null`, a key that does not is dropped with its value, and each is counted
 * (`removedAddresses`). Field names are never trusted: a new field holding an
 * address is removed the day it appears.
 */
import { AGENT_LEAF_MAX_CHARS, MEDIA_TYPE, keyMayStay, mayStay, shownText } from "./address-allowlist.js"

export { AGENT_TEXT_MAX_CHARS, keyMayStay, mayStay, shownText } from "./address-allowlist.js"

/** The most JSON text the project file may be once its addresses are removed (a client's tool answer stays readable). */
export const AGENT_FILE_MAX_BYTES = 96 * 1024
/** The most media items listed; the rest are counted (`mediaMore`). */
export const AGENT_MEDIA_LISTED_MAX = 50

type Container = unknown[] | Record<string, unknown>

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** Sets an own property, whatever its name ("__proto__" included): never a prototype. */
function put(target: Container, key: string, value: unknown): void {
  if (Array.isArray(target)) target.push(value)
  else Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

/** The bytes of a value's JSON text (a leaf's, or a key's as written before its colon). */
const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? "null", "utf8")

export type Stripped = { value: unknown; removed: number; bytes: number } | { overLimit: true }

/**
 * How much text one read may give the allowlist (its media list and its
 * file's walk together, `agentProjectContent`), as a multiple of the file's
 * cap: what the walk reads is what it keeps (at most the cap) and what it
 * withholds. A real project withholds a few addresses per clip, a small part
 * of what it keeps (the realistic project in the tests withholds text about 7%
 * the size of its copy, and reads, keys included, about three quarters of it),
 * and names its media in a few thousand characters, so three times the cap
 * for withheld text and the media is a wide margin, and no project makes the
 * allowlist read more than four times the cap in one read.
 */
export const AGENT_READ_BUDGET_FACTOR = 4

/**
 * `root` with every string (`mayStay`) and key (`keyMayStay`) that may not
 * stay removed: a string becomes null, a key is dropped with its value. A
 * parsed JSON value in, a new one out (`root` is untouched); walked without
 * recursion, so no depth of nesting can overflow the stack.
 *
 * Two counts hold what a file can cost, both checked BEFORE the allowlist
 * reads a key or a string, and the walk stops at once (`overLimit`) when
 * either passes:
 *  - `bytes`, the copy's JSON text as it is built, held to `maxBytes`, with
 *    a removed key counted as if it had stayed, and a string counted at its
 *    own size before it is read (one that would pass the cap if it stayed is
 *    never read);
 *  - what the allowlist reads: the real length of every key and of every
 *    string it reads, held to `readBudget` (`AGENT_READ_BUDGET_FACTOR` times
 *    `maxBytes` by default), so a file of many strings that are all withheld
 *    is not read whole either.
 * A string longer than the allowlist reads is withheld unread
 * (`AGENT_LEAF_MAX_CHARS`), at no cost but its `null`. So no file makes the
 * walk read more than `readBudget` characters through the allowlist, whose
 * every pattern is linear.
 */
export function withoutAddresses(root: unknown, opts: { maxBytes?: number; readBudget?: number } = {}): Stripped {
  const maxBytes = opts.maxBytes ?? Number.POSITIVE_INFINITY
  const readBudget = opts.readBudget ?? maxBytes * AGENT_READ_BUDGET_FACTOR
  let removed = 0
  let bytes = 0
  /** The bytes of every key removed: counted with `bytes` against `maxBytes`. */
  let spent = 0
  /** The characters the allowlist has been given to read. */
  let read = 0
  const values = new Map<string, boolean>()
  const keys = new Map<string, boolean>()
  /** Reads `text` with `check` (once per distinct short text), its length counted first. */
  const verdict = (memo: Map<string, boolean>, check: (text: string) => boolean, text: string): boolean => {
    read += text.length
    if (read > readBudget) throw OVER
    let kept = memo.get(text)
    if (kept === undefined) {
      kept = check(text)
      if (text.length <= 256 && memo.size < 50_000) memo.set(text, kept)
    }
    return kept
  }
  /** A leaf as it is given on, or a new empty container to fill; its bytes counted (a container's two brackets). Throws `OVER` past a count. */
  const copy = (value: unknown): { leaf: unknown } | { container: Container } => {
    if (Array.isArray(value)) {
      bytes += 2
      return { container: [] }
    }
    if (isRecord(value)) {
      bytes += 2
      return { container: {} }
    }
    let leaf = value === undefined ? null : value
    if (typeof value === "string") {
      // Withheld unread past the length the allowlist reads; else counted at its own size before it is read.
      if (value.length > AGENT_LEAF_MAX_CHARS) leaf = null
      else if (bytes + spent + jsonBytes(value) > maxBytes) throw OVER
      else if (!verdict(values, mayStay, value)) leaf = null
      if (leaf === null) removed++
    }
    bytes += jsonBytes(leaf)
    return { leaf }
  }
  try {
    return walk()
  } catch (err) {
    if (err === OVER) return { overLimit: true }
    throw err
  }

  function walk(): Stripped {
    const first = copy(root)
    if ("leaf" in first) return bytes > maxBytes ? { overLimit: true } : { value: first.leaf, removed, bytes }
    const stack: Array<{ source: Container; target: Container; keys: string[]; next: number; written: number }> = [
      { source: root as Container, target: first.container, keys: Object.keys(root as Container), next: 0, written: 0 },
    ]
    while (stack.length > 0) {
      if (bytes + spent > maxBytes) return { overLimit: true }
      const frame = stack[stack.length - 1]!
      if (frame.next >= frame.keys.length) {
        stack.pop()
        continue
      }
      const key = frame.keys[frame.next++]!
      const isArray = Array.isArray(frame.source)
      // A comma before every entry but the first, and an object's key and colon: counted before the key is read.
      const entryBytes = (frame.written > 0 ? 1 : 0) + (isArray ? 0 : jsonBytes(key) + 1)
      if (bytes + spent + entryBytes > maxBytes) return { overLimit: true }
      if (!isArray && !verdict(keys, keyMayStay, key)) {
        removed++
        spent += entryBytes
        continue
      }
      frame.written++
      bytes += entryBytes
      const value = (frame.source as Record<string, unknown>)[key]
      const made = copy(value)
      if ("leaf" in made) {
        put(frame.target, key, made.leaf)
        continue
      }
      put(frame.target, key, made.container)
      stack.push({ source: value as Container, target: made.container, keys: Object.keys(value as Container), next: 0, written: 0 })
    }
    return bytes + spent > maxBytes ? { overLimit: true } : { value: first.container, removed, bytes }
  }
}

/** Thrown inside the walk the moment its count passes the cap. */
const OVER = new Error("over the cap")

/** One media item of a project as an agent is told it: never its address, nor the page's own reference to the file. */
export interface AgentMediaItem {
  /** The editor's id for the item, the one `editor_get_timeline` names. */
  mediaId: string
  name: string | null
  type: string | null
  /** The file's id in the person's Media, when it is there. */
  assetId: string | null
  /** The file is on the device that saved the project only. */
  onOneDeviceOnly: boolean
}

export interface AgentProjectContent {
  /** The media the project uses; null when the saved content is not a project file the page saves (format 1). */
  media: AgentMediaItem[] | null
  /** Media items past `AGENT_MEDIA_LISTED_MAX`, not listed. */
  mediaMore?: number
  /** Only when the file was asked for and fits: the editor's project file, every address removed. */
  file?: unknown
  /** Only with `file`: how many strings and keys were removed from it. */
  removedAddresses?: number
  /** The file was asked for, and is over `limit` bytes of JSON text once its addresses are removed (a removed key counted as if it stayed). */
  fileTooLarge?: { limit: number }
}

const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/
const MEDIA_ID_MAX_CHARS = 200

/** Thrown by a read's allowlist reader the moment its budget is spent. */
const SPENT = new Error("the read's budget is spent")

/**
 * The allowlist as one project read reads it: every text's length counted before it is read, against one budget of
 * characters for the whole read (the media list and the file's walk), and `SPENT` thrown past it. A text longer than
 * the allowlist reads is withheld unread, at no cost (as the walk withholds it).
 */
function budgetedReader(budget: number): { mayStay: (text: string) => boolean; left: () => number } {
  let left = budget
  return {
    mayStay: (text) => {
      if (text.length > AGENT_LEAF_MAX_CHARS) return false
      if (text.length > left) throw SPENT
      left -= text.length
      return mayStay(text)
    },
    left: () => left,
  }
}

/** A media entry of the page's file, read as the page reads it: in the person's Media only with an address, else on one device. Its id, name, type and asset id read with `read`. */
function mediaItem(mediaId: string, raw: unknown, read: (text: string) => boolean): AgentMediaItem | null {
  if (!mediaIdMayStay(mediaId, read)) return null
  const entry = isRecord(raw) ? raw : {}
  const inMedia = typeof entry.ref === "string" && typeof entry.name === "string" && typeof entry.type === "string" && typeof entry.assetUrl === "string"
  const name = shownText(entry.name, read)
  // A media type's shape, and then the allowlist itself: a vendor tree can be a host's name ("application/vnd.evil.com").
  const type = typeof entry.type === "string" && MEDIA_TYPE.test(entry.type) && read(entry.type.toLowerCase()) ? entry.type.toLowerCase() : null
  return {
    mediaId,
    name,
    type,
    assetId: inMedia && typeof entry.assetId === "string" && ASSET_ID.test(entry.assetId) && read(entry.assetId) ? entry.assetId : null,
    onOneDeviceOnly: !inMedia,
  }
}

/** Whether a media entry's id may be passed on (an entry whose id may not is not listed, nor counted). */
const mediaIdMayStay = (mediaId: string, read: (text: string) => boolean): boolean => mediaId.length > 0 && mediaId.length <= MEDIA_ID_MAX_CHARS && read(mediaId)

/**
 * The media list, its entries read in order with `read`: the first `AGENT_MEDIA_LISTED_MAX` whose id may stay are
 * listed, and `mediaMore` counts the others whose id may stay. Once the read's budget is spent, the entry being read
 * and every one after it are counted in `mediaMore` unread.
 */
function mediaList(entries: ReadonlyArray<[string, unknown]>, read: (text: string) => boolean): Pick<AgentProjectContent, "media" | "mediaMore"> {
  const media: AgentMediaItem[] = []
  let more = 0
  let at = 0
  try {
    for (; at < entries.length; at++) {
      const [mediaId, raw] = entries[at]!
      if (media.length < AGENT_MEDIA_LISTED_MAX) {
        const item = mediaItem(mediaId, raw, read)
        if (item) media.push(item)
      } else if (mediaIdMayStay(mediaId, read)) {
        more++
      }
    }
  } catch (err) {
    if (err !== SPENT) throw err
    more += entries.length - at
  }
  return { media, ...(more > 0 ? { mediaMore: more } : {}) }
}

/** The media part of a content: what a read without the file answers (and what is kept for the next one, by content hash). */
export const mediaPartOf = (content: AgentProjectContent): AgentProjectContent => ({ media: content.media, ...(content.mediaMore !== undefined ? { mediaMore: content.mediaMore } : {}) })

/**
 * The content an agent is told, from a project's saved text parsed: its media
 * (from the page's format-1 envelope: `{ format: 1, projectJson, media }`),
 * and with `withFile` the editor's project file (`projectJson`; the whole
 * document when it is not such an envelope) with every address removed, or
 * `fileTooLarge` as soon as that passes `fileMaxBytes` of JSON text.
 *
 * One read has one bound: what the allowlist reads for the media list (`mediaList`) and for the file's walk
 * (`withoutAddresses`) together is held to `AGENT_READ_BUDGET_FACTOR` times `fileMaxBytes` characters. The media
 * list reads first; the walk is given what it left.
 */
export function agentProjectContent(doc: unknown, opts: { withFile: boolean; fileMaxBytes: number }): AgentProjectContent {
  const reader = budgetedReader(opts.fileMaxBytes * AGENT_READ_BUDGET_FACTOR)
  const envelope = isRecord(doc) && doc.format === 1 && Object.hasOwn(doc, "projectJson") && isRecord(doc.media) ? doc : null
  const content: AgentProjectContent = envelope ? mediaList(Object.entries(envelope.media as Record<string, unknown>), reader.mayStay) : { media: null }
  if (!opts.withFile) return content
  const stripped = withoutAddresses(envelope ? envelope.projectJson : doc, { maxBytes: opts.fileMaxBytes, readBudget: reader.left() })
  if ("overLimit" in stripped) return { ...content, fileTooLarge: { limit: opts.fileMaxBytes } }
  return { ...content, file: stripped.value, removedAddresses: stripped.removed }
}
