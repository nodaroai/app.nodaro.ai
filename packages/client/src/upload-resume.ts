/**
 * Resuming an upload after the page that started it was reloaded (or the
 * process restarted): the caller keeps, in a store of its own choosing, the
 * one thing needed to pick it up again — the upload's `Idempotency-Key`,
 * under an id made from the file (its name, size, last-modified time and a
 * digest of its first and last 64 KiB).
 * When the same file is uploaded again, the SDK finds its key there and sends
 * it, and the server answers with what it already holds: the stored file, or
 * the large upload still open with the parts it has, so only the rest is sent.
 *
 * Opt-in: without `resume` the SDK writes nothing anywhere. Nothing secret is
 * ever written: the key alone gives nothing to anyone without the account's
 * own credentials, and no token, signed address or credential is stored.
 */

/** Something a value may be, or a promise of it. */
type MaybePromise<T> = T | Promise<T>

/**
 * Where an upload's key is kept between page loads, for
 * `uploads.upload(file, { resume })` and `uploads.uploadLarge`. `id` names the
 * file (made from its name, size, last-modified time and a SHA-256 of its first
 * and last 64 KiB); the value is the upload's `Idempotency-Key`. A store that
 * fails (throws or rejects), or does not answer within
 * {@link RESUME_TIMING} `storeAnswerMs`, is passed over: the upload goes on as
 * if it held nothing. {@link webStorageResume} makes one over
 * `sessionStorage` or `localStorage`.
 */
export interface UploadResumeStore {
  /** The key kept for this file, if any. */
  load(id: string): MaybePromise<string | null | undefined>
  /** Keep `key` for this file (called before the first byte is sent). */
  save(id: string, key: string): MaybePromise<void>
  /** Forget this file's key: its upload is done, given up or refused for good. */
  clear(id: string): MaybePromise<void>
}

/**
 * An {@link UploadResumeStore} over a Web Storage area: `sessionStorage` to
 * resume within the tab after a reload, `localStorage` to resume after the
 * browser is reopened (an open large upload is kept by the server for 7 hours
 * from its start). Each file's key is one item, named `prefix` + a SHA-256 hex
 * digest of the file's id, so the item's name holds no file name, size or
 * content digest and its value only the key. Where the runtime cannot make the
 * digest (`crypto.subtle` missing), nothing is kept and nothing is found.
 * Items kept under the names earlier versions used (the raw id) are removed
 * when the store is made, where the area can list its items.
 * Prefer `sessionStorage`: two tabs that share a `localStorage` and upload the
 * same file at once would share its key, and the second is answered
 * `409 upload_in_progress` until the first finishes.
 */
export function webStorageResume(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> & Partial<Pick<Storage, "key" | "length">>,
  prefix = "nodaro-upload-key:",
): UploadResumeStore {
  removeRawIdItems(storage, prefix)
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle
  const nameOf = async (id: string): Promise<string | undefined> => {
    if (!subtle) return undefined
    const digest = new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(id)))
    return prefix + Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("")
  }
  // Each call waits for the digest, so the calls of one file are run in the order they were made (across stores over
  // the same area): a clear never lands after a later save, nor a save before an earlier clear.
  const inOrder = <T>(id: string, call: (name: string | undefined) => T): Promise<T> =>
    queued(storage, prefix + "\u0000" + id, async () => call(await nameOf(id)))
  return {
    load: (id) => inOrder(id, (name) => (name === undefined ? null : storage.getItem(name))),
    save: (id, key) =>
      inOrder(id, (name) => {
        if (name !== undefined) storage.setItem(name, key)
      }),
    clear: (id) =>
      inOrder(id, (name) => {
        if (name !== undefined) storage.removeItem(name)
      }),
  }
}

/** The last call queued per area and file: the next waits for it to settle. */
const lastCalls = new WeakMap<object, Map<string, Promise<unknown>>>()

function queued<T>(area: object, item: string, call: () => Promise<T>): Promise<T> {
  let calls = lastCalls.get(area)
  if (!calls) {
    calls = new Map()
    lastCalls.set(area, calls)
  }
  const done = (calls.get(item) ?? Promise.resolve()).then(call, call)
  const settled = done.then(
    () => undefined,
    () => undefined,
  )
  calls.set(item, settled)
  void settled.then(() => {
    if (calls.get(item) === settled) calls.delete(item)
  })
  return done
}

/** The shortest prefix whose items are ever removed: a shorter one could match items that are not this store's. */
const MIN_PREFIX_TO_CLEAN = 4

/**
 * Removes the items under `prefix` named by a raw file id (what earlier versions wrote: a JSON array of the file's
 * name, size, last-modified time and a 64-character hex digest), where the area can list its items. Nothing else is
 * touched, and nothing at all under an empty or very short prefix. Best-effort: an area that cannot be listed, or
 * fails, is left as it is.
 */
function removeRawIdItems(storage: Partial<Pick<Storage, "key" | "length" | "removeItem">>, prefix: string): void {
  if (prefix.length < MIN_PREFIX_TO_CLEAN) return
  try {
    if (typeof storage.key !== "function" || typeof storage.length !== "number" || typeof storage.removeItem !== "function") return
    const raw: string[] = []
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i)
      if (name !== null && name.startsWith(prefix) && isRawId(name.slice(prefix.length))) raw.push(name)
    }
    for (const name of raw) storage.removeItem(name)
  } catch {
    // Left as it is: those items are never read.
  }
}

function isRawId(rest: string): boolean {
  if (!rest.startsWith("[")) return false
  try {
    const value: unknown = JSON.parse(rest)
    return (
      Array.isArray(value) &&
      value.length === 4 &&
      typeof value[0] === "string" &&
      value[0] !== "" &&
      typeof value[1] === "number" &&
      typeof value[2] === "number" &&
      typeof value[3] === "string" &&
      /^[0-9a-f]{64}$/.test(value[3])
    )
  } catch {
    return false
  }
}

/** The waits of a resume store's calls. Internal, and read at call time so a test can shorten them. */
export const RESUME_TIMING = {
  /** The longest a store's call is waited for; past it the store is passed over, as one that failed. */
  storeAnswerMs: 2_000,
}

/** The bytes from each end of a file its id is made with. */
const SAMPLE_BYTES = 64 * 1024

/**
 * The id a file is kept under: its name, size, last-modified time (a browser
 * `File` has all three) and a SHA-256 of its first and last 64 KiB, so two
 * files that agree on the first three are told apart by their bytes.
 * Undefined for a value without a name or a last-modified time (a bare
 * `Blob`), or where the runtime cannot make the digest (`crypto.subtle`
 * missing, as on a page not served over https): such an upload is not
 * resumed, never kept under a weaker id. Undefined too when making it takes
 * longer than {@link RESUME_TIMING} `storeAnswerMs`, or `signal` aborts first.
 */
export async function resumeIdOf(file: Blob, signal?: AbortSignal): Promise<string | undefined> {
  // Reading the file's ends may be slow (a file on a network drive): bounded and cancelled like a store's call.
  return storeCall(() => fileId(file), signal)
}

async function fileId(file: Blob): Promise<string | undefined> {
  const { name, lastModified } = file as Blob & { readonly name?: unknown; readonly lastModified?: unknown }
  if (typeof name !== "string" || name === "" || typeof lastModified !== "number" || !Number.isFinite(lastModified)) return undefined
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle
  if (!subtle) return undefined
  try {
    const head = new Uint8Array(await file.slice(0, SAMPLE_BYTES).arrayBuffer())
    const tail = new Uint8Array(await file.slice(Math.max(0, file.size - SAMPLE_BYTES)).arrayBuffer())
    const sample = new Uint8Array(head.length + tail.length)
    sample.set(head)
    sample.set(tail, head.length)
    const digest = new Uint8Array(await subtle.digest("SHA-256", sample))
    const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("")
    return JSON.stringify([name, file.size, lastModified, hex])
  } catch {
    return undefined
  }
}

/**
 * The store's call, or undefined when it fails, does not answer within
 * {@link RESUME_TIMING} `storeAnswerMs`, or `signal` aborts first: a store
 * never fails or holds up the upload. The call is always made (a store that
 * answers at once, as Web Storage does, is never cut short).
 */
export async function storeCall<T>(call: () => MaybePromise<T>, signal?: AbortSignal): Promise<T | undefined> {
  let pending: Promise<T | undefined>
  try {
    pending = Promise.resolve(call()).catch(() => undefined)
  } catch {
    return undefined
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  const bound = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), RESUME_TIMING.storeAnswerMs)
    if (signal?.aborted) resolve(undefined)
    else if (signal) {
      onAbort = () => resolve(undefined)
      signal.addEventListener("abort", onAbort, { once: true })
    }
  })
  try {
    return await Promise.race([pending, bound])
  } finally {
    clearTimeout(timer)
    if (onAbort) signal?.removeEventListener("abort", onAbort)
  }
}
