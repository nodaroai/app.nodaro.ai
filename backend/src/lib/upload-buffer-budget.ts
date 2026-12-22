/**
 * The process-wide budget of upload bytes held in memory (`UPLOAD_BUFFER_BUDGET_MB`).
 *
 * Every buffered upload route holds the whole file in memory before it is
 * stored: `POST /v1/upload` (up to 500 MB of video), `/v1/upload/image` and
 * `/v1/upload/audio` (50 MB), the MCP proxy `PUT /v1/upload-proxy/:token` and
 * the MCP upload page `POST /v1/upload-page/:token`. Each of them opens a hold
 * here once its caller is known (the signed-in user, or the user an MCP link
 * was signed for), reserving nothing yet.
 *
 * What a hold counts:
 *  - the body, AS IT ARRIVES: grown with every chunk read (a chunked body
 *    with no declared length is counted the same way);
 *  - a faststart remux's second copy of a video (utils/faststart.ts), from
 *    just before it is read back into memory. The copy is the server's own
 *    work, so it does not count against the caller's share but against a
 *    separate per-caller copy allowance ({@link UPLOAD_COPY_ALLOWANCE_BYTES}:
 *    the copy of one maximum-size upload) and the whole budget: a video the
 *    share admits is stored exactly as before unless either has no room, and
 *    then the remux is skipped and the file is stored as sent, never refused
 *    for it. At most two such remuxes run at once per process (utils/faststart.ts).
 * What it does not count (each short-lived or bounded elsewhere): the moment
 * the read chunks are joined into one buffer, the HEIC/AVIF transcode's output
 * (images, at most 50 MB), the thumbnail and probe work after the file is in,
 * the storage client's own part buffers, and ffmpeg's own memory (admitted by
 * the ffmpeg memory budget, providers/video/ffmpeg-memory.ts).
 *
 * A hold lives as long as the route's work with the bytes (`begin` / `end`),
 * not as long as the connection: a client that goes away while the route is
 * still joining, remuxing or storing its file leaves the hold counted until
 * the route has finished. It is given back exactly once, when the work ends,
 * or when the connection closes while no work holds the bytes (the body was
 * never read, or the read was refused). A hold that was given back grants
 * nothing more.
 *
 * Two limits, both refusing rather than queueing (a request waiting with its
 * body unread would still be counted by the request timeout, lib/request-timeout.ts):
 *  - the whole budget: past it, 503 `uploads_busy` with Retry-After;
 *  - one caller's share of it ({@link uploadCallerShareBytes}): past it, 429
 *    `too_many_uploads_in_progress` with Retry-After, so one account cannot
 *    take the budget from everyone else.
 * One upload that could never fit, even alone, is answered 413
 * `upload_exceeds_server_budget`: retrying cannot help. Every refusal goes
 * through `refuseUploadRequest` (lib/upload-refusal.ts), so the sender cannot
 * keep streaming.
 *
 * A sender that stops sending keeps what it already sent counted until the
 * request timeout cuts it (`HTTP_REQUEST_TIMEOUT_MS`, 330 s by default). With
 * that timeout off, a body that sends nothing for {@link UPLOAD_STALL_MS}
 * while it holds part of the budget is cut instead.
 *
 * In-process on purpose: no Redis, so an outage of it cannot refuse or admit
 * an upload. Each replica bounds its own memory.
 */
import type { FastifyReply, FastifyRequest } from "fastify"
import type { IncomingMessage, ServerResponse } from "node:http"
import { totalmem } from "node:os"
import { config } from "./config.js"
import { refuseUploadRequest } from "./upload-refusal.js"
import { cgroupMemoryLimitBytes } from "../providers/video/ffmpeg-memory.js"
import { TOKEN_UPLOAD_KINDS, getSizeLimit, type FileCategory } from "../utils/file-validation.js"
import { faststartBudgetMs, type CopyReservation } from "../utils/faststart.js"
import { STORAGE_MAX_ATTEMPTS, STORAGE_RETRY_BACKOFF_MAX_MS, storageTransferTimeoutMs } from "./storage-timeouts.js"

const MIB = 1024 * 1024

/** The Retry-After a busy refusal carries, in seconds. */
export const UPLOAD_BUSY_RETRY_AFTER_SEC = 10

/** With the request timeout off: how long a body holding budget may send nothing before it is cut. */
export const UPLOAD_STALL_MS = 60_000

/**
 * The largest video an upload route takes by its kind's own limit (500 MB).
 * Sized from the kinds' own limits, never from the deployment's direct upload
 * limit (`UPLOAD_DIRECT_MAX_MB`, lib/upload-limits.ts): a lower limit only
 * makes each request smaller, so the share and the copy allowance below stay
 * as large and keep the same room for several uploads at once.
 */
const MAX_VIDEO_UPLOAD_BYTES = Math.max(...TOKEN_UPLOAD_KINDS.map(getSizeLimit))

/**
 * What the budget counts for one maximum-size video at its peak: the body
 * (500 MB) and a remux copy of up to 110% of it (the faststart size band).
 */
export const MAX_VIDEO_UPLOAD_COUNTED_BYTES = MAX_VIDEO_UPLOAD_BYTES + Math.ceil(MAX_VIDEO_UPLOAD_BYTES * 1.1)

/** The largest upload any route takes (video's), from the per-kind limits. */
const MAX_UPLOAD_BYTES = Math.max(...(["image", "video", "audio", "data", "document"] as const satisfies readonly FileCategory[]).map(getSizeLimit))

/**
 * One caller's allowance for the server's faststart copies, on top of its
 * share: the copy of one maximum-size upload, at the faststart size band's
 * most (110% of it). A caller's worst case is its share plus this.
 */
export const UPLOAD_COPY_ALLOWANCE_BYTES = Math.ceil(MAX_UPLOAD_BYTES * 1.1)

/**
 * The derived default: an eighth of the memory this process may use, but
 * never less than {@link UPLOAD_BUDGET_FLOOR_BYTES} (one maximum-size video
 * with its remux copy, with room beside it) and never more than
 * {@link UPLOAD_BUDGET_CEILING_BYTES}.
 */
export const UPLOAD_BUDGET_MEMORY_FRACTION = 1 / 8
export const UPLOAD_BUDGET_FLOOR_BYTES = 1536 * MIB
export const UPLOAD_BUDGET_CEILING_BYTES = 8192 * MIB

/**
 * One caller's share of a budget: enough for one maximum-size video with its
 * remux copy, or a quarter of the budget when that is more (the upload widget
 * sends up to 10 files at once: 10 images of 25 MB, or audio files of 50 MB,
 * fit either way), but never more than half of it, so two callers can always
 * both go on. The share counts the caller's own bytes only: a faststart copy
 * counts against its separate copy allowance and the whole budget, so on the
 * smallest derived default (1536 MiB, a share of 768) a 500 MB video still
 * gets its copy when the budget has room for it.
 */
export function uploadCallerShareBytes(budgetBytes: number): number {
  return Math.min(Math.floor(budgetBytes / 2), Math.max(MAX_VIDEO_UPLOAD_COUNTED_BYTES, Math.floor(budgetBytes / 4)))
}

export interface UploadBufferBudgetSetting {
  /** The budget in bytes; 0 = off. */
  readonly bytes: number
  readonly source: "configured" | "off" | "derived"
  /** The memory the derived default was taken from, in bytes. */
  readonly memoryBytes?: number
  readonly memorySource?: "cgroup-v2" | "cgroup-v1" | "host"
}

/** The budget for a configured value (MiB; undefined = derive) on a box with `memory` bytes. */
export function uploadBufferBudgetFor(
  configuredMiB: number | undefined,
  memory: { readonly bytes: number; readonly source: "cgroup-v2" | "cgroup-v1" | "host" },
): UploadBufferBudgetSetting {
  const machine = { memoryBytes: memory.bytes, memorySource: memory.source }
  if (configuredMiB === 0) return { bytes: 0, source: "off", ...machine }
  if (configuredMiB !== undefined) return { bytes: configuredMiB * MIB, source: "configured", ...machine }
  const share = Math.floor((memory.bytes * UPLOAD_BUDGET_MEMORY_FRACTION) / MIB) * MIB
  const bytes = Math.min(UPLOAD_BUDGET_CEILING_BYTES, Math.max(UPLOAD_BUDGET_FLOOR_BYTES, share))
  return { bytes, source: "derived", memoryBytes: memory.bytes, memorySource: memory.source }
}

/** This process's memory: the container's limit when it has one, never more than the host's. */
function memoryOnThisBox(): { bytes: number; source: "cgroup-v2" | "cgroup-v1" | "host" } {
  const host = totalmem()
  const cgroup = cgroupMemoryLimitBytes()
  return cgroup && cgroup.bytes < host ? cgroup : { bytes: host, source: "host" }
}

let setting: UploadBufferBudgetSetting | undefined
let stallOverrideMs: number | undefined

/** The budget of this process, settled once (a container's memory limit does not change while it runs). */
export function uploadBufferBudget(): UploadBufferBudgetSetting {
  setting ??= uploadBufferBudgetFor(config.UPLOAD_BUFFER_BUDGET_MB, memoryOnThisBox())
  return setting
}

/**
 * The boot warning when the budget is more than a quarter of the memory
 * detected: the floor's 1536 MiB on a machine under 6 GB, or a configured
 * value that large. Undefined when there is nothing to warn about.
 */
export function uploadBufferBudgetWarning(s: UploadBufferBudgetSetting = uploadBufferBudget()): string | undefined {
  if (s.bytes === 0 || s.memoryBytes === undefined || s.bytes <= s.memoryBytes / 4) return undefined
  return (
    `upload buffer budget ${Math.round(s.bytes / MIB)} MiB is more than a quarter of the ${Math.round(s.memoryBytes / MIB)} MiB ` +
    "of memory detected: large videos need more memory; set UPLOAD_BUFFER_BUDGET_MB"
  )
}

/** One boot log line naming the budget, one caller's share and where the budget came from. */
export function describeUploadBufferBudget(s: UploadBufferBudgetSetting = uploadBufferBudget()): string {
  if (s.source === "off") return "upload buffer budget off (UPLOAD_BUFFER_BUDGET_MB=0)"
  const mib = Math.round(s.bytes / MIB)
  const share = `, ${Math.round(uploadCallerShareBytes(s.bytes) / MIB)} MiB per caller`
  if (s.source === "configured") return `upload buffer budget ${mib} MiB (UPLOAD_BUFFER_BUDGET_MB)${share}`
  return (
    `upload buffer budget ${mib} MiB = an eighth of ${Math.round((s.memoryBytes ?? 0) / MIB)} MiB ` +
    `(${s.memorySource} memory), clamped to ${UPLOAD_BUDGET_FLOOR_BYTES / MIB}–${UPLOAD_BUDGET_CEILING_BYTES / MIB} MiB${share}`
  )
}

/** Bytes held by open uploads right now, in all and per caller, and the holds not yet given back. */
let inUseBytes = 0
const heldByCaller = new Map<string, number>()
const copiesByCaller = new Map<string, number>()
/** Holds opened and not yet given back (what the sweep reads). */
const liveHolds = new Set<Hold>()

/** Test seam: holds opened and not yet given back. */
export function uploadBufferOpenHolds(): number {
  return liveHolds.size
}

/** The smallest sweep bound, whatever the parts below add up to. */
export const UPLOAD_HOLD_SWEEP_FLOOR_MS = 30 * 60_000
/** The margin the sweep bound keeps over the longest legitimate hold. */
export const UPLOAD_HOLD_SWEEP_HEADROOM = 1.5
/** How often the sweep looks. */
export const UPLOAD_HOLD_SWEEP_EVERY_MS = 60_000

/**
 * The longest a hold of the largest upload can legitimately last past its
 * start (`arrivalMs`: the request timeout, counted from the hold's opening;
 * with the timeout off, the stall bound, counted from its last byte): the
 * body arriving, the faststart remux of the largest file, and storing its
 * copy with every attempt the storage client makes and the backoff between
 * them. Built from the constants each part is bounded by, so it follows them.
 */
export function uploadHoldWorstCaseMs(arrivalMs: number): number {
  const storeMs = STORAGE_MAX_ATTEMPTS * storageTransferTimeoutMs(UPLOAD_COPY_ALLOWANCE_BYTES) + (STORAGE_MAX_ATTEMPTS - 1) * STORAGE_RETRY_BACKOFF_MAX_MS
  return arrivalMs + faststartBudgetMs(MAX_UPLOAD_BYTES) + storeMs
}

/** The sweep's bound: the worst case times the headroom, never under the floor. */
export function uploadHoldSweepBoundMs(requestTimeoutMs: number): number {
  const arrivalMs = requestTimeoutMs > 0 ? requestTimeoutMs : UPLOAD_STALL_MS
  return Math.max(UPLOAD_HOLD_SWEEP_FLOOR_MS, Math.ceil(uploadHoldWorstCaseMs(arrivalMs) * UPLOAD_HOLD_SWEEP_HEADROOM))
}

/**
 * Whether a hold is past its bound: {@link uploadHoldSweepBoundMs} from its
 * opening, or with the request timeout off from its last byte. No request can
 * still be arriving by then and no route's work with an upload runs that
 * long: a hold still open is one a code path forgot to give back.
 */
function staleHold(hold: Hold, now: number, requestTimeoutMs: number): boolean {
  const since = requestTimeoutMs > 0 ? hold.openedAt : hold.lastByteAt
  return now - since > uploadHoldSweepBoundMs(requestTimeoutMs)
}

/**
 * Give back every hold past its age bound, with one error line each (the
 * route and the age; nothing about the sender), so a code path that forgets
 * a hold costs minutes of budget, never the process. Returns how many were reclaimed.
 */
export function sweepUploadBufferHolds(now = Date.now(), requestTimeoutMs = config.HTTP_REQUEST_TIMEOUT_MS): number {
  let reclaimed = 0
  for (const hold of [...liveHolds]) {
    if (!staleHold(hold, now, requestTimeoutMs)) continue
    // Told apart: a hold whose handler is still working past every bound (work that outran its own limits)
    // from one no handler ever owned or gave back (a code path that forgot it).
    const what = hold.isWorking ? "a hold whose handler was still working" : "a hold that was never given back (no handler owned it)"
    console.error(
      `[upload-buffer-budget] reclaimed ${what}: lane=${hold.lane} ageMs=${now - hold.openedAt} ` +
        `sinceLastByteMs=${now - hold.lastByteAt} heldBytes=${hold.heldBytes}`,
    )
    hold.release()
    reclaimed++
  }
  return reclaimed
}

let sweepTimer: NodeJS.Timeout | undefined

function ensureSweep(): void {
  if (sweepTimer) return
  sweepTimer = setInterval(() => sweepUploadBufferHolds(), UPLOAD_HOLD_SWEEP_EVERY_MS)
  sweepTimer.unref?.()
}

/** Test seam: stop the sweep (a new one starts with the next hold). */
export function stopUploadBufferSweepForTests(): void {
  clearInterval(sweepTimer)
  sweepTimer = undefined
}

export interface UploadBufferSnapshot {
  readonly budgetBytes: number
  readonly inUseBytes: number
  readonly openHolds: number
  /** The oldest open hold's age, or null with none open. */
  readonly oldestHoldAgeMs: number | null
}

/** What this process holds right now, for the admin live-usage view. */
export function uploadBufferSnapshot(now = Date.now()): UploadBufferSnapshot {
  let oldest: number | null = null
  for (const hold of liveHolds) oldest = oldest === null ? hold.openedAt : Math.min(oldest, hold.openedAt)
  return { budgetBytes: uploadBufferBudget().bytes, inUseBytes, openHolds: liveHolds.size, oldestHoldAgeMs: oldest === null ? null : now - oldest }
}

/** Test seam: the bytes held right now (by one caller when named). */
export function uploadBufferBytesInUse(caller?: string): number {
  return caller === undefined ? inUseBytes : (heldByCaller.get(caller) ?? 0)
}

/** Test seam: replace the budget (bytes; 0 = off), or `undefined` to settle it from the configuration again. */
export function setUploadBufferBudgetForTests(bytes: number | undefined): void {
  setting = bytes === undefined ? undefined : { bytes, source: bytes === 0 ? "off" : "configured" }
}

/** Test seam: the stall bound in ms (0 = none), or `undefined` for the configured rule. */
export function setUploadStallForTests(ms: number | undefined): void {
  stallOverrideMs = ms
}

/** The stall bound now: only while the request timeout is off. */
function stallMs(): number {
  return stallOverrideMs ?? (config.HTTP_REQUEST_TIMEOUT_MS === 0 ? UPLOAD_STALL_MS : 0)
}

export type UploadBudgetRefusalCode = "uploads_busy" | "too_many_uploads_in_progress" | "upload_exceeds_server_budget"

export interface UploadBudgetRefusal {
  readonly status: 503 | 429 | 413
  readonly code: UploadBudgetRefusalCode
  readonly message: string
  /** Seconds, on a 503 or 429 only. */
  readonly retryAfterSec?: number
  readonly lane: string
  readonly budgetBytes: number
  readonly inUseBytes: number
}

export const UPLOADS_BUSY_MESSAGE = "The server is handling many uploads. Try again in a moment."
export const UPLOAD_TOO_LARGE_FOR_SERVER_MESSAGE = "This file is too large for this server to accept."
export const TOO_MANY_UPLOADS_IN_PROGRESS_MESSAGE = "You have too many uploads in progress. Wait for one to finish and try again."

function refusal(lane: string, budgetBytes: number, kind: "busy" | "share" | "never"): UploadBudgetRefusal {
  const base = { lane, budgetBytes, inUseBytes }
  if (kind === "never") {
    return {
      ...base,
      status: 413,
      code: "upload_exceeds_server_budget",
      // The setting is named only in the log line and the docs, never to the person.
      message: UPLOAD_TOO_LARGE_FOR_SERVER_MESSAGE,
    }
  }
  if (kind === "share") {
    return { ...base, status: 429, code: "too_many_uploads_in_progress", message: TOO_MANY_UPLOADS_IN_PROGRESS_MESSAGE, retryAfterSec: UPLOAD_BUSY_RETRY_AFTER_SEC }
  }
  return { ...base, status: 503, code: "uploads_busy", message: UPLOADS_BUSY_MESSAGE, retryAfterSec: UPLOAD_BUSY_RETRY_AFTER_SEC }
}

/** Whether `more` bytes fit, for a hold of `held` bytes whose caller holds `callerHeld`; the refusal kind when not. */
function verdict(held: number, callerHeld: number, more: number, budget: number): "busy" | "share" | "never" | null {
  const share = uploadCallerShareBytes(budget)
  if (held + more > share) return "never"
  if (callerHeld + more > share) return "share"
  if (inUseBytes + more > budget) return "busy"
  return null
}

/** One upload's share of the budget. */
export interface UploadBufferHold {
  /** Grow the hold to at least `bytes` (the body read so far). Null when held; the refusal when there is no room. */
  ensure(bytes: number): UploadBudgetRefusal | null
  /** Hold `bytes` more of the caller's own (counted against its share). Null when held; the refusal when there is no room. */
  add(bytes: number): UploadBudgetRefusal | null
  /** Hold `bytes` more for the server's own copy (a faststart remux): against the caller's copy allowance and the whole budget, never its share. True when held. */
  addCopy(bytes: number): boolean
  /** Give back `bytes` of the server's copies (a reservation larger than the copy turned out). */
  dropCopy(bytes: number): void
  /** The route's work with the bytes starts: the connection closing no longer gives the hold back. Idempotent. */
  begin(): void
  /** The route's work with the bytes is over: the hold is given back. */
  end(): void
  /** Give everything back. Idempotent. */
  release(): void
  /** Bytes held now. */
  readonly heldBytes: number
  /** Given back already (its request is over, or the sweep reclaimed it). */
  readonly released: boolean
}

class Hold implements UploadBufferHold {
  private held = 0
  /** The server's own copies, counted against the whole budget only. */
  private copies = 0
  private given = false
  private working = false
  private stallTimer: NodeJS.Timeout | undefined

  readonly openedAt = Date.now()
  lastByteAt = this.openedAt

  constructor(
    readonly lane: string,
    private readonly caller: string,
    private readonly raw: IncomingMessage,
  ) {
    liveHolds.add(this)
    ensureSweep()
  }

  get heldBytes(): number {
    return this.held + this.copies
  }

  get released(): boolean {
    return this.given
  }

  /** The route's handler owns the bytes right now. */
  get isWorking(): boolean {
    return this.working
  }

  addCopy(bytes: number): boolean {
    if (this.given) return false
    const budget = uploadBufferBudget().bytes
    if (bytes <= 0 || budget === 0) return true
    if (inUseBytes + bytes > budget) return false
    const callerCopies = copiesByCaller.get(this.caller) ?? 0
    if (callerCopies + bytes > UPLOAD_COPY_ALLOWANCE_BYTES) return false
    inUseBytes += bytes
    copiesByCaller.set(this.caller, callerCopies + bytes)
    this.copies += bytes
    return true
  }

  dropCopy(bytes: number): void {
    const drop = Math.min(Math.max(0, bytes), this.copies)
    if (this.given || drop === 0) return
    this.copies -= drop
    inUseBytes -= drop
    const left = (copiesByCaller.get(this.caller) ?? 0) - drop
    if (left > 0) copiesByCaller.set(this.caller, left)
    else copiesByCaller.delete(this.caller)
  }

  ensure(bytes: number): UploadBudgetRefusal | null {
    if (this.given) return refusal(this.lane, uploadBufferBudget().bytes, "busy")
    this.lastByteAt = Date.now()
    this.armStall()
    return bytes > this.held ? this.add(bytes - this.held) : null
  }

  add(bytes: number): UploadBudgetRefusal | null {
    const budget = uploadBufferBudget().bytes
    // A hold given back grants nothing: its route's work is over, or its connection went away unread.
    if (this.given) return refusal(this.lane, budget, "busy")
    if (bytes <= 0 || budget === 0) return null
    const refused = verdict(this.held, heldByCaller.get(this.caller) ?? 0, bytes, budget)
    if (refused) return refusal(this.lane, budget, refused)
    inUseBytes += bytes
    heldByCaller.set(this.caller, (heldByCaller.get(this.caller) ?? 0) + bytes)
    this.held += bytes
    return null
  }

  begin(): void {
    this.working = true
  }

  end(): void {
    this.working = false
    this.release()
  }

  /**
   * The response closed (answered, or the connection went away): given back
   * unless the route's handler is working with the bytes. Before the handler
   * starts (the body still being read, or a hook answering in its place) the
   * close is the end of the hold.
   */
  closed(): void {
    if (!this.working) this.release()
  }

  release(): void {
    if (this.given) return
    this.given = true
    liveHolds.delete(this)
    clearTimeout(this.stallTimer)
    inUseBytes -= this.held + this.copies
    const copiesLeft = (copiesByCaller.get(this.caller) ?? 0) - this.copies
    if (copiesLeft > 0) copiesByCaller.set(this.caller, copiesLeft)
    else copiesByCaller.delete(this.caller)
    this.copies = 0
    const left = (heldByCaller.get(this.caller) ?? 0) - this.held
    if (left > 0) heldByCaller.set(this.caller, left)
    else heldByCaller.delete(this.caller)
    this.held = 0
  }

  /** With the request timeout off: a body that sends nothing for the stall bound is cut (its read then fails and the work ends). */
  private armStall(): void {
    const ms = stallMs()
    if (ms <= 0) return
    clearTimeout(this.stallTimer)
    this.stallTimer = setTimeout(() => {
      if (!this.given && !this.raw.complete) this.raw.socket?.destroy()
    }, ms)
    this.stallTimer.unref?.()
  }
}

const holds = new WeakMap<IncomingMessage, UploadBufferHold>()

/** A hold that counts nothing (no hold was opened for this request). */
const NO_HOLD: UploadBufferHold = {
  ensure: () => null,
  add: () => null,
  addCopy: () => true,
  dropCopy: () => undefined,
  begin: () => undefined,
  end: () => undefined,
  release: () => undefined,
  heldBytes: 0,
  released: false,
}

/** The hold `openUploadBufferHold` opened for this request, or one that counts nothing. */
export function uploadBufferHoldOf(raw: IncomingMessage): UploadBufferHold {
  return holds.get(raw) ?? NO_HOLD
}

/**
 * Open the hold of an upload whose caller is known and whose body is about to
 * be read. Reserves nothing: bytes are counted only as they arrive. Refused at
 * once only from a declared length (a `Content-Length`, which Node holds the
 * body to: it is used only to refuse early, never to count less than arrives)
 * that could never fit, or that the caller's share or the budget has no room
 * for now. Given back when the response closes while no work holds the bytes.
 */
export function openUploadBufferHold(
  lane: string,
  caller: string,
  req: FastifyRequest,
  reply: FastifyReply,
): { readonly ok: true; readonly hold: UploadBufferHold } | { readonly ok: false; readonly refusal: UploadBudgetRefusal } {
  const budget = uploadBufferBudget().bytes
  if (budget > 0) {
    const header = req.headers["content-length"]
    const declared = Number(Array.isArray(header) ? header[0] : header)
    if (Number.isFinite(declared) && declared > 0) {
      const refused = verdict(0, heldByCaller.get(caller) ?? 0, declared, budget)
      if (refused) return { ok: false, refusal: refusal(lane, budget, refused) }
    }
  }
  const hold = new Hold(lane, caller, req.raw)
  holds.set(req.raw, hold)
  releaseWhenClosed(req.raw, reply.raw, hold)
  return { ok: true, hold }
}

function releaseWhenClosed(req: IncomingMessage, res: ServerResponse, hold: Hold): void {
  if (res.destroyed || res.closed || req.destroyed) {
    hold.release()
    return
  }
  res.once("close", () => hold.closed())
}

/**
 * The `reserveCopy` a buffered route hands the faststart remux: room for the
 * copy's largest size is taken (from the caller's copy allowance and the whole
 * budget, not its share) before the remux runs, then kept at the copy's real
 * size, or given back when there is no copy.
 */
export function reserveRemuxCopy(hold: UploadBufferHold): (maxBytes: number) => CopyReservation | null {
  return (maxBytes) => {
    if (!hold.addCopy(maxBytes)) return null
    let left = maxBytes
    return {
      settle: (bytes) => {
        const extra = Math.max(0, left - bytes)
        hold.dropCopy(extra)
        left -= extra
      },
      release: () => {
        hold.dropCopy(left)
        left = 0
      },
    }
  }
}

/**
 * Run a route's handler with the bytes under `hold`: the hold is given back
 * when the work ends, however it ends. A hold already given back when the
 * handler starts (its connection closed after the body was read and before
 * the handler ran, or the sweep reclaimed it) means nobody is waiting for the
 * answer: the body is neither processed nor stored, the request is ended and
 * the reply is not written.
 */
export async function withUploadHold<T>(hold: UploadBufferHold, reply: FastifyReply, work: () => Promise<T>): Promise<T | FastifyReply> {
  if (hold.released) {
    reply.hijack()
    reply.raw.socket?.destroy()
    return reply
  }
  hold.begin()
  try {
    return await work()
  } finally {
    hold.end()
  }
}

/**
 * Answer a budget refusal: the 503 or 429 with its Retry-After (or the 413 of
 * an upload that never fits), through `refuseUploadRequest` so what is still
 * arriving is read only within its small allowance. The upload's hold is given
 * back at once (its read kept nothing). One warning line per refusal: the
 * route, the code, the budget and what is held; nothing about the sender.
 */
export function refuseOverUploadBudget(req: FastifyRequest, reply: FastifyReply, r: UploadBudgetRefusal): FastifyReply {
  uploadBufferHoldOf(req.raw).release()
  if (r.retryAfterSec !== undefined) reply.header("retry-after", String(r.retryAfterSec))
  req.log.warn(
    { uploadBufferBudget: { lane: r.lane, code: r.code, budgetBytes: r.budgetBytes, inUseBytes: r.inUseBytes, openHolds: liveHolds.size } },
    "upload refused: the upload buffer budget (UPLOAD_BUFFER_BUDGET_MB) has no room",
  )
  return refuseUploadRequest(req, reply, r.status, { error: { code: r.code, message: r.message } })
}
