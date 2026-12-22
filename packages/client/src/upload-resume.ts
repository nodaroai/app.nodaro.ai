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
 * from its start). Each file's key is one item, named `prefix` + the file's id.
 * Prefer `sessionStorage`: two tabs that share a `localStorage` and upload the
 * same file at once would share its key, and the second is answered
 * `409 upload_in_progress` until the first finishes.
 */
export function webStorageResume(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  prefix = "nodaro-upload-key:",
): UploadResumeStore {
  return {
    load: (id) => storage.getItem(prefix + id),
    save: (id, key) => storage.setItem(prefix + id, key),
    clear: (id) => storage.removeItem(prefix + id),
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
