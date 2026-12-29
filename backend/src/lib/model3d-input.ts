/**
 * A 3D model a node takes as its INPUT (decided 2026-12-27): one GLB file on
 * this install's own storage, with its exact size.
 *
 * What a model behind the platform is sent is never a link the caller wrote.
 * Who brings it onto storage, and when (decided 2026-12-28):
 *
 *   - AN OUTSIDE LINK is copied by the JOB, after the hold: its worker calls
 *     `glbInputOnStorage` with the job's id (the copy lands in the job's
 *     scratch folder, emptied when the job ends). A copy can take minutes, far
 *     past what a request may wait, so no request fetches one: the run route
 *     and `POST /v1/quote` read nothing from an outside link. A link that
 *     cannot be used fails the job, which the failure funnel refunds in full.
 *   - A FILE ALREADY ON OUR STORAGE is judged where a run is judged before
 *     anything is held (a run route's `beforePricing` step, a quote at the
 *     same step: `inspectGlbInput`, one size lookup, nothing fetched or
 *     stored), and again by the worker.
 *
 * Two cases:
 *
 *   - ALREADY STORED (a model a node made, `models/<job id>.glb`, or any file
 *     on our storage): never fetched. It is a GLB by its stored name — a 3D
 *     model result is stored under its format's own extension
 *     (`modelObjectKey`), and a package of several files under `.zip` — so a
 *     stored file with another name is refused as the wrong kind. Its size is
 *     storage's own record.
 *   - AN OUTSIDE LINK: refused where the deployment turned links to outside
 *     content off; otherwise downloaded through the SSRF-safe fetch, capped on
 *     the bytes read, typed from its first bytes (a GLB says so in its first
 *     four), checked here (its header's stated length is the file's), asked of
 *     the deployment's upload policy, and stored as a short-lived scratch
 *     input.
 *
 * THE LINK AS IT WAS GIVEN is asked of the content restrictions first, in
 * both helpers, before anything is read or copied: a copy has a new address
 * no restriction names, so a restricted file reached through a spelling that
 * reads as an outside link would otherwise come back as a clean input. A lane
 * that swaps a link for a copy therefore gets the check by calling the
 * helper, and keeps the caller's link on the job beside the copy so every
 * seam that judges a job's inputs still judges it.
 *
 * Generic platform plumbing: it names no model and no provider.
 */
import { open, stat } from "node:fs/promises"
import {
  copyOutsideInput,
  inspectOutsideInput,
  isOutsideInputRefusal,
  OUTSIDE_INPUT_SIZE_SCALED_DOWNLOAD,
  OutsideInputFailedError,
  OutsideInputInspectRefusedError,
  OutsideInputRefusal,
} from "./outside-input-copy.js"
import { CONTENT_RESTRICTED_MESSAGE, restrictedInputKey } from "./content-restriction-gate.js"
import { LinkImportsDisabledError } from "./link-imports.js"
import { isOwnStoredFileUrl } from "./own-storage-url.js"

/** A stored file that is not a GLB by its name, or a downloaded one whose header is not a whole GLB's. */
export class Model3dInputNotGlbError extends OutsideInputRefusal {
  readonly code = "input_wrong_kind" as const
  constructor() {
    super("The file is not a 3D model file (GLB) this step can read.")
    this.name = "Model3dInputNotGlbError"
  }
}

/** The link names a file an administrator restricted: refused with the proxies' one sentence, before any read. */
export class Model3dInputRestrictedError extends Error {
  readonly code = "job_blocked" as const
  constructor() {
    super(CONTENT_RESTRICTED_MESSAGE)
    this.name = "Model3dInputRestrictedError"
  }
}

/** Refuse a link that names a restricted file, as it was given, before it is read or copied. */
async function assertNotRestricted(url: string, userId: string): Promise<void> {
  if (await restrictedInputKey({ url }, { userId })) throw new Model3dInputRestrictedError()
}

export interface GlbInputOptions {
  /** Whom the model is fetched for: their download slots, and the upload policy's user. */
  readonly userId: string
  /** The most bytes the model may have, stored or copied. */
  readonly maxBytes: number
  readonly signal?: AbortSignal
}

/** The extension of a link's file name, lower-cased ("" when it has none). */
function extensionOf(url: string): string {
  let path: string
  try {
    path = new URL(url).pathname
  } catch {
    return ""
  }
  const name = path.slice(path.lastIndexOf("/") + 1)
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ""
}

/** A file on our storage is a GLB by its stored name; anything else there is refused before a head is asked. */
function assertStoredGlb(url: string): void {
  if (isOwnStoredFileUrl(url) && extensionOf(url) !== "glb") throw new Model3dInputNotGlbError()
}

/**
 * The downloaded copy's own check (the lane's `inspect`): a GLB's 12-byte
 * header states the whole file's length, so a file cut short, or one with
 * bytes after its end, is refused before it is stored.
 */
async function wholeGlb(localPath: string): Promise<{ readonly statedBytes: number }> {
  const fh = await open(localPath, "r")
  try {
    const head = Buffer.alloc(12)
    const { bytesRead } = await fh.read(head, 0, 12, 0)
    const statedBytes = bytesRead === 12 ? head.readUInt32LE(8) : -1
    if (statedBytes !== (await stat(localPath)).size) throw new Model3dInputNotGlbError()
    return { statedBytes }
  } finally {
    await fh.close()
  }
}

function laneOptions(opts: GlbInputOptions) {
  return {
    kind: "model" as const,
    maxBytes: opts.maxBytes,
    userId: opts.userId,
    downloadRate: OUTSIDE_INPUT_SIZE_SCALED_DOWNLOAD,
    inspect: wholeGlb,
    ...(opts.signal ? { signal: opts.signal } : {}),
  }
}

/**
 * `url` as a GLB on our own storage, with its exact size: the canonical
 * address of a stored model, else a copy (in the job's scratch folder when
 * `jobId` is given). Throws the lane's refusals and `Model3dInputNotGlbError`.
 */
export async function glbInputOnStorage(url: string, opts: GlbInputOptions & { readonly jobId?: string }): Promise<{ readonly url: string; readonly bytes: number; readonly copied: boolean }> {
  await assertNotRestricted(url, opts.userId)
  assertStoredGlb(url)
  const stored = await copyOutsideInput(url, { ...laneOptions(opts), ...(opts.jobId ? { jobId: opts.jobId } : {}) })
  return { url: stored.url, bytes: stored.bytes, copied: stored.copied }
}

/** {@link glbInputOnStorage}'s checks with nothing stored. For a file already on our storage (what a request judges) it is one size lookup. */
export async function inspectGlbInput(url: string, opts: GlbInputOptions): Promise<{ readonly bytes: number }> {
  await assertNotRestricted(url, opts.userId)
  assertStoredGlb(url)
  const read = await inspectOutsideInput(url, laneOptions(opts))
  return { bytes: read.bytes }
}

/** A refusal of the model, as a route answers it. */
export interface GlbInputRefusal {
  readonly status: number
  readonly code: string
  readonly message: string
}

/**
 * How the model's refusal reads to the person, or undefined for an error that
 * is not one (a cancellation, a drain, the upload policy's own refusal, which
 * a caller words itself): those go on as they are.
 *   - the link names a restricted file: a blocked request, in the one sentence (422);
 *   - the deployment turned outside links off: its own refusal, unchanged (403);
 *   - the file was refused (not a GLB, too large, unreadable): final (400);
 *   - too many files being fetched, reading took too long, or storage failed:
 *     try again in a moment (429 / 503).
 * No sentence names an address.
 */
export function glbInputRefusal(err: unknown): GlbInputRefusal | undefined {
  if (err instanceof Model3dInputRestrictedError) return { status: 422, code: err.code, message: err.message }
  if (err instanceof LinkImportsDisabledError) return { status: 403, code: err.code, message: err.message }
  if (err instanceof OutsideInputInspectRefusedError) return { status: 400, code: "input_wrong_kind", message: new Model3dInputNotGlbError().message }
  if (isOutsideInputRefusal(err)) {
    const status = err.code === "input_busy" ? 429 : err.code === "input_timed_out" ? 503 : 400
    return { status, code: err.code, message: err.message }
  }
  if (err instanceof OutsideInputFailedError) return { status: 503, code: err.code, message: err.message }
  return undefined
}
