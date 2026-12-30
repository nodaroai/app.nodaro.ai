/**
 * What this browser session knows of stored pictures' pixel sizes, by address
 * (decided 2026-12-29): what an estimate priced by its source picture reads.
 *
 * Every entry is an answer the server gave for exactly that address: an
 * upload's answer, a finished job's `storedImages`, or the
 * size lookup route (`POST /v1/uploads/image-sizes`). Nothing is ever read
 * from a workflow's own data, so no size a workflow carries (written by hand,
 * imported, or by another person who can edit it) reaches an estimate, on the
 * canvas or on an app's page. An address is either known at the size the
 * server last answered or not known, and "not known" prices the larger size.
 *
 * How long an answer is kept depends on whether the file at its address can
 * change:
 *
 *  - a direct upload is stored once, under a random name
 *    (`uploads/<kind>/<random id>.<ext>`): its answer is kept for the session;
 *  - every other stored file can be written again under the same address (a
 *    job's result is named by its job, a keyed large upload by its key, a
 *    template's cover by its template): its answer is trusted for
 *    `REWRITABLE_SIZE_KEPT_MS`. After that it is not known (the larger
 *    price) until the server answers again, and the server is asked again
 *    only when an estimate reads that address: nothing is asked in the
 *    background, so an address no estimate reads costs no request and is
 *    dropped at the bound. An address an estimate did read has its listeners
 *    told when its time is up, so a figure still on screen is computed
 *    again, and that reading is what asks.
 *
 * Two kinds of answer reach it, and they do not rank alike:
 *
 *  - a lookup's answer is a reading of the file as it is now. It always
 *    stands: it replaces whatever is kept for the address, a stamp noted
 *    while it was on its way included;
 *  - a stamp (a job's `storedImages`, an upload's `storedImage`) may be read
 *    again from saved output long after it was made, and nothing tells such
 *    a reading from a new one. So a stamp only fills an address nothing has
 *    been decided for yet, once: no stamp, same or other, changes an address
 *    a lookup has answered or a stamp has filled, and none renews its time.
 *    The addresses decided are remembered up to a bound; once that is
 *    reached no stamp fills any address for the rest of the session (an
 *    address may then be one that was forgotten), and sizes come from
 *    lookups alone.
 *
 * Of two lookups for one address only the one sent last is taken: an
 * earlier one that lands late changes nothing.
 *
 * A lookup that could not be made or did not answer in
 * `LOOKUP_TIMEOUT_MS`, a size the server could not read this time (`retry`)
 * and an address an answer leaves out are all asked again after
 * `LOOKUP_RETRY_MS` by the estimate's next reading; listeners are told when
 * each such pause is over, so a figure on screen reads again.
 *
 * In memory only, for the life of the page, and bounded: never in local
 * storage, never in the workflow.
 */
import { asStoredImageSize, storedImagesOfOutput } from "@nodaro/shared/workflow"
import type { SourceImageSize } from "@nodaro/shared/model-catalog"

/** The most sizes kept; the oldest is dropped first. */
export const STORED_IMAGE_SIZES_MAX = 2000
/** The most addresses one lookup asks about (the route's own limit). */
export const STORED_IMAGE_LOOKUP_BATCH = 20
/** How long asked addresses are gathered into one lookup. */
const LOOKUP_GATHER_MS = 40
/** How long before an address whose lookup failed (not: was answered as not known) may be asked again. */
const LOOKUP_RETRY_MS = 60_000

/** How long the answer for a file that can be written again under its address is trusted. */
export const REWRITABLE_SIZE_KEPT_MS = 120_000

/** A direct upload's address: stored once under a random (version 4) id, never written again. */
const WRITTEN_ONCE = /\/uploads\/(?:[a-z0-9-]+\/)?[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[a-z0-9]+$/i
/** True when the file at `url` is never written again, so its size never changes. */
export function isWrittenOnceAddress(url: string): boolean {
  return !url.includes("?") && !url.includes("#") && WRITTEN_ONCE.test(url)
}

export type StoredImageSizeAnswer = {
  readonly url: string
  readonly width?: number
  readonly height?: number
  /** The server could not read the size this time: ask again later. */
  readonly retry?: boolean
}
/** `signal` is aborted when the lookup has taken too long: its answer would no longer be taken. */
export type StoredImageSizeFetcher = (urls: readonly string[], signal: AbortSignal) => Promise<readonly StoredImageSizeAnswer[]>

/** How long a lookup may take (the route answers within about five seconds); past it, it counts as not made. */
export const LOOKUP_TIMEOUT_MS = 15_000

type KeptSize = SourceImageSize & {
  /** Until when the size is trusted (Infinity: the file cannot change). */
  readonly trustedUntil: number
  /** Whether an estimate read it while trusted: its listeners are told when its time is up. */
  read: boolean
}
const sizes = new Map<string, KeptSize>()
/** Counts lookups sent, in order. */
let sequence = 0
/** Per address, the lookup sent last and not yet settled: the only one whose answer is taken. */
const inFlight = new Map<string, number>()
/** Addresses decided: a lookup answered, or a stamp filled it. No stamp changes one. */
const decided = new Set<string>()
/** True once `decided` has forgotten an address: from then on no stamp fills any. */
let stampsClosed = false
/** When the last pause after a lookup that did not answer is over. */
let retryUntil = 0
let retryTimer: ReturnType<typeof setTimeout> | null = null
let expiryTimer: ReturnType<typeof setTimeout> | null = null
let expiryAt = Number.POSITIVE_INFINITY
/** Addresses the server answered as not known, and those asked and not answered yet (value: when it may be asked again; Infinity = never). */
const asked = new Map<string, number>()
const queue = new Set<string>()
const listeners = new Set<() => void>()
let version = 0
let timer: ReturnType<typeof setTimeout> | null = null
let fetcher: StoredImageSizeFetcher | null = null

function bounded<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key)
  if (map.size >= STORED_IMAGE_SIZES_MAX) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
  map.set(key, value)
}

function changed(): void {
  version++
  for (const listener of [...listeners]) listener()
}

/** Remembers an address as decided. At the bound the oldest is forgotten, and stamps are closed for good. */
function decide(url: string): void {
  if (decided.has(url)) return
  if (decided.size >= STORED_IMAGE_SIZES_MAX) {
    const oldest = decided.values().next().value
    if (oldest !== undefined) decided.delete(oldest)
    stampsClosed = true
  }
  decided.add(url)
}

/**
 * Writes a size for an address. Returns whether what an estimate reads for it changed (a new size, or one that
 * was no longer trusted). A size an estimate already read keeps its notice: its listeners are still told when
 * the new time is up.
 */
function record(url: string, size: SourceImageSize): boolean {
  const now = Date.now()
  const known = sizes.get(url)
  const same = known !== undefined && now < known.trustedUntil && known.width === size.width && known.height === size.height
  const trustedUntil = isWrittenOnceAddress(url) ? Number.POSITIVE_INFINITY : now + REWRITABLE_SIZE_KEPT_MS
  const read = known?.read === true && trustedUntil !== Number.POSITIVE_INFINITY
  bounded(sizes, url, { width: size.width, height: size.height, trustedUntil, read })
  decide(url)
  asked.delete(url)
  if (read) watchExpiry(trustedUntil)
  return !same
}

/**
 * Keeps one stamp (a job's, an upload's), if nothing is decided for its address yet. Anything that is not a
 * whole `{ url, width, height }` is ignored.
 */
function keepStamp(answer: unknown): boolean {
  const stamped = asStoredImageSize(answer)
  if (!stamped || stampsClosed || decided.has(stamped.url)) return false
  return record(stamped.url, { width: stamped.width, height: stamped.height })
}

/** Tells listeners when a size an estimate read is no longer trusted. Asks nothing: the estimate's next reading does. */
function expire(): void {
  expiryTimer = null
  expiryAt = Number.POSITIVE_INFINITY
  const now = Date.now()
  let any = false
  let next = Number.POSITIVE_INFINITY
  for (const kept of sizes.values()) {
    if (!kept.read) continue
    if (now >= kept.trustedUntil) {
      kept.read = false
      any = true
    } else if (kept.trustedUntil < next) next = kept.trustedUntil
  }
  watchExpiry(next)
  if (any) changed()
}

function watchExpiry(at: number): void {
  if (at >= expiryAt) return
  if (expiryTimer !== null) clearTimeout(expiryTimer)
  expiryAt = at
  expiryTimer = setTimeout(expire, Math.max(0, at - Date.now()))
}

/**
 * Keeps sizes the SERVER answered: one record or several. Call it only with a
 * server answer (an upload's `storedImage`, the lookup route's), never with
 * anything read from a node.
 */
export function noteStoredImages(...answers: readonly unknown[]): void {
  let any = false
  for (const answer of answers) any = keepStamp(answer) || any
  if (any) changed()
}

/** Keeps the sizes a finished job's output carries (`output_data.storedImages`, the server's own stamp). */
export function noteJobStoredImages(output: unknown): void {
  noteStoredImages(...storedImagesOfOutput(output))
}

/** The size the server answered for exactly this address, while it is trusted, or undefined. Asks nothing. */
export function knownStoredImageSize(url: string): SourceImageSize | undefined {
  const kept = sizes.get(url)
  if (!kept || Date.now() >= kept.trustedUntil) return undefined
  return { width: kept.width, height: kept.height }
}

/**
 * The lookup an estimate reads: the size trusted for exactly this address, else
 * undefined, and the address is then asked of the server once, a moment later
 * and together with any others ({@link onStoredImageSizes} tells when an
 * answer arrived, and when a size this returned is no longer trusted).
 */
export function storedImageSizeOf(url: string): SourceImageSize | undefined {
  const kept = sizes.get(url)
  if (kept && Date.now() < kept.trustedUntil) {
    if (kept.trustedUntil !== Number.POSITIVE_INFINITY && !kept.read) {
      kept.read = true
      watchExpiry(kept.trustedUntil)
    }
    return { width: kept.width, height: kept.height }
  }
  requestStoredImageSize(url)
  return undefined
}

function requestStoredImageSize(url: string): void {
  if (!fetcher || !/^https?:\/\//i.test(url) || url.length > 2048) return
  const again = asked.get(url)
  if (again !== undefined && Date.now() < again) return
  if (queue.has(url)) return
  queue.add(url)
  if (timer === null) timer = setTimeout(flush, LOOKUP_GATHER_MS)
}

function flush(): void {
  timer = null
  const ask = fetcher
  const urls = [...queue].slice(0, STORED_IMAGE_LOOKUP_BATCH)
  for (const url of urls) queue.delete(url)
  if (queue.size > 0) timer = setTimeout(flush, LOOKUP_GATHER_MS)
  if (!ask || urls.length === 0) return
  // Until it answers, the same address is not asked twice.
  for (const url of urls) bounded(asked, url, Date.now() + LOOKUP_RETRY_MS)
  const sent = ++sequence
  for (const url of urls) bounded(inFlight, url, sent)
  const abort = new AbortController()
  let settled = false
  /** Ends the lookup once. Returns the addresses whose answer may still be taken: those no later lookup asked. */
  const settle = (): string[] => {
    if (settled) return []
    settled = true
    clearTimeout(limit)
    const mine = urls.filter((url) => inFlight.get(url) === sent)
    for (const url of mine) inFlight.delete(url)
    return mine
  }
  const limit = setTimeout(() => {
    // Too long: it counts as not made, and an answer that still comes is not taken.
    if (settled) return
    settle()
    abort.abort()
    readAgainAfterPause()
  }, LOOKUP_TIMEOUT_MS)
  let answering: Promise<readonly StoredImageSizeAnswer[]>
  try {
    answering = Promise.resolve(ask(urls, abort.signal))
  } catch (err) {
    answering = Promise.reject(err)
  }
  void answering.then(
    (answers) => {
      const mine = new Set(settle())
      let any = false
      let again = false
      const answered = new Set<string>()
      for (const answer of Array.isArray(answers) ? answers : []) {
        // Only an address this lookup asked about, and no later lookup, is taken from its answer.
        const url = (answer as StoredImageSizeAnswer | null)?.url
        if (typeof url !== "string" || !mine.has(url) || answered.has(url)) continue
        answered.add(url)
        const measured = asStoredImageSize(answer)
        if (measured) {
          // The file as it is now: it stands over whatever is kept, a stamp noted meanwhile included.
          if (record(url, { width: measured.width, height: measured.height })) any = true
          continue
        }
        if ((answer as StoredImageSizeAnswer).retry === true) {
          // Not read this time: asked again after the pause set when the lookup was sent.
          again = true
          continue
        }
        // Answered as not known: never asked again, and a size kept for it before is no longer the file's.
        if (sizes.delete(url)) any = true
        decide(url)
        bounded(asked, url, Number.POSITIVE_INFINITY)
      }
      // An address the answer leaves out was not read: asked again after the pause, like one it could not read.
      for (const url of mine) if (!answered.has(url)) again = true
      if (again) readAgainAfterPause()
      if (any) changed()
    },
    () => {
      // Not answered (signed out, offline, too many asks): asked again after the pause.
      if (settled) return
      settle()
      readAgainAfterPause()
    },
  )
}

/**
 * Tells listeners when the pause after a lookup that did not answer is over: a figure on screen reads again,
 * and that reading asks. Nothing is asked here. Each failure has its own pause; listeners are told at the
 * earliest one's end and again at the latest's, so every address is read again once its own pause is over.
 */
function readAgainAfterPause(): void {
  retryUntil = Date.now() + LOOKUP_RETRY_MS
  if (retryTimer === null) armRetry()
}

function armRetry(): void {
  retryTimer = setTimeout(() => {
    retryTimer = null
    if (Date.now() < retryUntil) armRetry()
    changed()
  }, Math.max(0, retryUntil - Date.now()))
}

/** The one way sizes are asked of the server; set once by the API module. */
export function setStoredImageSizeFetcher(next: StoredImageSizeFetcher | null): void {
  fetcher = next
}

/** Tells `listener` whenever a new size is known. Returns the way to stop. */
export function onStoredImageSizes(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A number that changes whenever a new size is known. */
export function storedImageSizesVersion(): number {
  return version
}

/** Forgets everything: for tests. */
export function forgetStoredImageSizes(): void {
  sizes.clear()
  asked.clear()
  queue.clear()
  if (timer !== null) clearTimeout(timer)
  timer = null
  if (expiryTimer !== null) clearTimeout(expiryTimer)
  expiryTimer = null
  expiryAt = Number.POSITIVE_INFINITY
  sequence = 0
  inFlight.clear()
  decided.clear()
  stampsClosed = false
  retryUntil = 0
  if (retryTimer !== null) clearTimeout(retryTimer)
  retryTimer = null
  version++
}
