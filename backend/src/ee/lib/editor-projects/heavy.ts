// @reads backend/src/ee/lib/editor-projects/heavy-worker.ts
import { Worker } from "node:worker_threads"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import type { HeavyJob, HeavyResult, VersionToRebuild } from "./heavy-jobs.js"
import type { AddressRule, MediaAddress } from "./project-addresses.js"
import { refuse } from "./refusal.js"

/**
 * Where the editor-project routes' heavy work runs: a fixed pool of
 * `HEAVY_WORKERS` worker threads per process, never the request thread
 * (which every user of the instance shares). Each job — inflate, parse,
 * patch, canonicalise, hash, diff, gzip (`heavy-jobs.ts`) — runs under a
 * wall-clock limit (`HEAVY_JOB_TIMEOUT_MS`) and a heap limit
 * (`HEAVY_WORKER_LIMITS`). A job past either is killed with its worker (the
 * slot starts a new one on its next job) and answered as the caller decides:
 * a save 422 `too_complex`, a cut's diff "store the version whole", a version
 * read 500 `version_unreadable`. The process never dies of it and the request
 * thread never holds more than the hand-off: bytes in, bytes out, every
 * buffer copied once and transferred.
 *
 * A job that waits longer than `HEAVY_WAIT_MS` for a free worker is refused
 * 429 `busy` (try again shortly). A worker that cannot start, or dies other
 * than by a limit, fails the request as a server error (a logged 500).
 *
 * Loading: the compiled server starts `heavy-worker.js` beside this file
 * (`dist/`, emitted by the build like every module). Run from source (tests,
 * `tsx` dev) the worker file is TypeScript, so it is loaded through tsx's
 * loader, resolved from here. Idle workers are unref'd: they never keep a
 * process alive.
 */

export const HEAVY_WORKERS = 2
export const HEAVY_JOB_TIMEOUT_MS = 10_000
export const HEAVY_WAIT_MS = 10_000
/** How long a new worker may take to load before its job is given up. */
export const HEAVY_START_TIMEOUT_MS = 30_000
/** Allowed, on top of a job's own limits, for a killed or failed worker to stop before its slot is given back. */
export const HEAVY_STOP_MARGIN_MS = 5_000
export const HEAVY_WORKER_LIMITS = { maxOldGenerationSizeMb: 512 } as const

/** A job killed past its time or memory limit, or whose worker died. */
export class HeavyJobKilled extends Error {
  constructor(readonly why: "timeout" | "memory" | "crashed") {
    super(`editor-project job ${why}`)
    this.name = "HeavyJobKilled"
  }
}

const limits = {
  timeoutMs: HEAVY_JOB_TIMEOUT_MS,
  /** Test only: a time limit for one kind of job. */
  timeoutMsByKind: {} as Partial<Record<HeavyJob["kind"], number>>,
  waitMs: HEAVY_WAIT_MS,
  startTimeoutMs: HEAVY_START_TIMEOUT_MS,
  stopMarginMs: HEAVY_STOP_MARGIN_MS,
  maxOldGenerationSizeMb: HEAVY_WORKER_LIMITS.maxOldGenerationSizeMb as number,
  /** Test only: the source of the workers started from now on (eval'd), in place of `heavy-worker`. */
  workerSource: null as string | null,
}
const started = new Map<string, number>()

/** Test hook: other limits until the returned function restores them (workers started meanwhile keep theirs). */
export function __setHeavyLimitsForTests(next: Partial<typeof limits>): () => void {
  const before = { ...limits }
  Object.assign(limits, next)
  return () => Object.assign(limits, before)
}

/**
 * The longest one job can keep a worker of the pool from everyone else, from
 * asking for one to giving it back: the wait for a free worker, a new
 * worker's start-up, the job's run, and a margin for a killed worker to stop
 * (each path of `run` below ends within these). What holds a share of the
 * pool around one job (an agent's read slot, `editor-agent/agent-read-queue.ts`)
 * is never given back sooner, so the job cannot still be on a worker then.
 * Read from the limits in force (tests make them short).
 */
export function heavyJobMaxMs(): number {
  return limits.waitMs + limits.startTimeoutMs + longestRunMs() + limits.stopMarginMs
}

/**
 * The longest one job takes on a worker that is already running: the wait for
 * a free worker and the job's run (20 s with the limits above). What an
 * agent's job waits for its read slot (`editor-agent/project-reads.ts`): behind
 * a job on a running worker it gets its turn in arrival order; behind a new
 * worker still starting it is answered `busy` and asks again. Read from the
 * limits in force (tests make them short).
 */
export function heavyJobWarmMaxMs(): number {
  return limits.waitMs + longestRunMs()
}

/** The longest time limit of any kind of job (one only in tests). */
function longestRunMs(): number {
  return Math.max(limits.timeoutMs, ...Object.values(limits.timeoutMsByKind).filter((ms): ms is number => ms !== undefined))
}

/** Test hook: how many of the pool's workers a job holds now. */
export function __heavyWorkersBusyForTests(): number {
  return slots.filter((s) => s.busy).length
}

/** Test hook: how many jobs of `kind` were handed to a worker in this process. */
export function __heavyJobsStartedForTests(kind: HeavyJob["kind"]): number {
  return started.get(kind) ?? 0
}

/** Test hook: ends every idle worker (the next job starts a new one, with the limits then set). */
export async function __restartHeavyWorkersForTests(): Promise<void> {
  await Promise.all(slots.filter((s) => !s.busy && s.worker).map(async (s) => {
    const worker = s.worker!.worker
    s.worker = null
    await worker.terminate().catch(() => undefined)
  }))
}

interface Running {
  worker: Worker
  ready: Promise<void>
}
interface Slot {
  worker: Running | null
  busy: boolean
}

const slots: Slot[] = Array.from({ length: HEAVY_WORKERS }, () => ({ worker: null, busy: false }))
const waiting: Array<(slot: Slot) => void> = []
let nextId = 0

function workerSource(): { source: string | URL; eval: boolean } {
  const here = import.meta.url
  if (here.endsWith(".ts")) {
    const tsx = pathToFileURL(createRequire(here).resolve("tsx/esm/api")).href
    const entry = new URL("./heavy-worker.ts", here).href
    return { source: `import(${JSON.stringify(tsx)}).then(({ register }) => { register(); return import(${JSON.stringify(entry)}) })`, eval: true }
  }
  return { source: new URL("./heavy-worker.js", here), eval: false }
}

function start(slot: Slot): Running {
  const { source, eval: isEval } = limits.workerSource !== null ? { source: limits.workerSource, eval: true } : workerSource()
  const worker = new Worker(source, { eval: isEval, resourceLimits: { maxOldGenerationSizeMb: limits.maxOldGenerationSizeMb } })
  // Always listened to: an unheard worker `error` would end the process.
  const forget = () => {
    if (slot.worker?.worker === worker) slot.worker = null
  }
  worker.on("error", forget)
  worker.on("exit", forget)
  const ready = new Promise<void>((resolve, reject) => {
    const onReady = (m: { ready?: unknown }) => {
      if (m?.ready !== true) return
      cleanup()
      resolve()
    }
    const onFail = () => {
      cleanup()
      reject(new HeavyJobKilled("crashed"))
    }
    const timer = setTimeout(onFail, limits.startTimeoutMs)
    const cleanup = () => {
      clearTimeout(timer)
      worker.off("message", onReady)
      worker.off("error", onFail)
      worker.off("exit", onFail)
    }
    worker.on("message", onReady)
    worker.once("error", onFail)
    worker.once("exit", onFail)
  })
  ready.catch(() => undefined)
  worker.unref()
  return { worker, ready }
}

function acquire(): Promise<Slot> {
  const free = slots.find((s) => !s.busy)
  if (free) {
    free.busy = true
    return Promise.resolve(free)
  }
  return new Promise((resolve, reject) => {
    const grant = (slot: Slot) => {
      clearTimeout(timer)
      resolve(slot)
    }
    const timer = setTimeout(() => {
      const i = waiting.indexOf(grant)
      if (i >= 0) waiting.splice(i, 1)
      reject(refuse(429, "busy"))
    }, limits.waitMs)
    waiting.push(grant)
  })
}

function release(slot: Slot): void {
  const next = waiting.shift()
  if (next) next(slot)
  else slot.busy = false
}

/** Runs `job` on a pool worker, handing it `transfer` (buffers this call owns). */
async function run(job: HeavyJob, transfer: ArrayBuffer[]): Promise<HeavyResult> {
  const slot = await acquire()
  try {
    if (!slot.worker) slot.worker = start(slot)
    const running = slot.worker
    try {
      await running.ready
    } catch (err) {
      if (slot.worker === running) slot.worker = null
      await running.worker.terminate().catch(() => undefined)
      throw err
    }
    started.set(job.kind, (started.get(job.kind) ?? 0) + 1)
    return await dispatch(slot, running, job, transfer)
  } finally {
    release(slot)
  }
}

function dispatch(slot: Slot, running: Running, job: HeavyJob, transfer: ArrayBuffer[]): Promise<HeavyResult> {
  const { worker } = running
  const id = ++nextId
  return new Promise((resolve, reject) => {
    let settled = false
    let killed = false
    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      worker.off("message", onMessage)
      worker.off("error", onError)
      worker.off("exit", onExit)
      worker.unref()
      fn()
    }
    // A killed job is answered only once its worker has stopped, so the slot is never reused while it still runs.
    const kill = (why: HeavyJobKilled["why"]) => {
      if (settled || killed) return
      // From here no answer counts, even one already on its way.
      killed = true
      if (slot.worker === running) slot.worker = null
      void worker.terminate().catch(() => undefined).finally(() => settle(() => reject(new HeavyJobKilled(why))))
    }
    const timer = setTimeout(() => kill("timeout"), limits.timeoutMsByKind[job.kind] ?? limits.timeoutMs)
    const onMessage = (m: { id?: number; result?: HeavyResult; refusal?: { status: number; code: string; detail?: string }; failed?: string }) => {
      if (m?.id !== id || killed) return
      if (m.result) settle(() => resolve(m.result!))
      else if (m.refusal) settle(() => reject(refuse(m.refusal!.status, m.refusal!.code, m.refusal!.detail)))
      else settle(() => reject(Object.assign(new Error("editor-project job failed"), { name: m.failed ?? "Error" })))
    }
    const onError = (err: { code?: unknown }) => kill(err?.code === "ERR_WORKER_OUT_OF_MEMORY" ? "memory" : "crashed")
    const onExit = () => kill("crashed")
    worker.on("message", onMessage)
    worker.once("error", onError)
    worker.once("exit", onExit)
    worker.ref()
    worker.postMessage({ id, job }, transfer)
  })
}

/** A copy of `bytes` that this call owns, to transfer (a Buffer may share pooled memory). */
function owned(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(bytes)
}

const asBuffer = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)

/**
 * A job past its time or memory limit (the work's own cost). A worker that
 * could not start or died otherwise is a server failure: it is answered as a
 * logged 500, never blamed on the request.
 */
const overLimits = (err: unknown): boolean => err instanceof HeavyJobKilled && err.why !== "crashed"

/** A save's own work past its limits is 422 `too_complex`. */
const asSaveRefusal = (err: unknown): unknown => (overLimits(err) ? refuse(422, "too_complex") : err)

/** What a save's heavy work answers: the canonical text, its gzip, the file names it holds, and (held to the address rule only) the media addresses it adds. */
export interface SavedContent {
  text: Buffer
  gz: Buffer
  names: string[]
  /** The media addresses the content names that the content saved before it does not: empty unless held to the rule. */
  added: MediaAddress[]
}

/**
 * PUT: the body (gzip) as canonical text and its gzip, checked against `hash`,
 * and against the address rule when `addresses` is set (422
 * `address_not_allowed`, project-addresses.ts), with the media addresses it
 * adds to `stored` (the saved file, gzip; null when there is none to read).
 * Every route that saves passes the rule it derived (`addressRuleOf`); null,
 * the default, holds nothing.
 */
export async function canonicalContent(body: Uint8Array, hash: string, addresses: AddressRule = null, stored: Uint8Array | null = null): Promise<SavedContent> {
  const copy = owned(body)
  const s = addresses && stored ? owned(stored) : null
  try {
    const result = await run({ kind: "content", body: copy, hash, addresses, stored: s }, s ? [copy.buffer as ArrayBuffer, s.buffer as ArrayBuffer] : [copy.buffer as ArrayBuffer])
    if (result.kind !== "content") throw new Error("unexpected job result")
    return { text: asBuffer(result.text), gz: asBuffer(result.gz), names: result.names, added: result.added ?? [] }
  } catch (err) {
    throw asSaveRefusal(err)
  }
}

/**
 * PATCH: the client's patch (gzip) applied to the saved file (gzip), checked
 * against `hash`; the whole result held to the address rule when `addresses`
 * is set, with the media addresses it adds to the saved file.
 */
export async function patchedContent(patch: Uint8Array, base: Uint8Array, hash: string, addresses: AddressRule = null): Promise<SavedContent> {
  const p = owned(patch)
  const b = owned(base)
  try {
    const result = await run({ kind: "patch", patch: p, base: b, hash, addresses }, [p.buffer as ArrayBuffer, b.buffer as ArrayBuffer])
    if (result.kind !== "content") throw new Error("unexpected job result")
    return { text: asBuffer(result.text), gz: asBuffer(result.gz), names: result.names, added: result.added ?? [] }
  } catch (err) {
    throw asSaveRefusal(err)
  }
}

/** Whether a stored project file inflates to text with `hash`, that text's size in bytes, and the file names it holds. */
export async function fileFacts(file: Uint8Array, hash: string): Promise<{ ok: boolean; textBytes: number; names: string[] }> {
  const copy = owned(file)
  try {
    const result = await run({ kind: "verify", file: copy, hash }, [copy.buffer as ArrayBuffer])
    return result.kind === "verified" ? { ok: result.ok, textBytes: result.textBytes, names: result.names } : { ok: false, textBytes: 0, names: [] }
  } catch (err) {
    throw asSaveRefusal(err)
  }
}

/**
 * A cut's patch version: the gzip of the patch from the full version `base`
 * to `current`, or null to store the version whole — including when the diff
 * is killed past its limits or no worker is free (never attempted again).
 */
export async function versionPatch(base: Uint8Array, baseHash: string, current: Uint8Array, currentHash: string): Promise<Buffer | null> {
  const b = owned(base)
  const c = owned(current)
  try {
    const result = await run({ kind: "diff", base: b, baseHash, current: c, currentHash }, [b.buffer as ArrayBuffer, c.buffer as ArrayBuffer])
    return result.kind === "diff" && result.patch ? asBuffer(result.patch) : null
  } catch {
    return null
  }
}

/**
 * A version's whole content as gzip, rebuilt and verified (500
 * `version_unreadable` otherwise, past the limits included), with the file
 * names it holds; held to the address rule when `addresses` is set (a restore
 * by an app: 422 `address_not_allowed`), with the media addresses it adds to
 * `current` (the project's saved file, gzip; null when there is none to read).
 */
export async function versionContent(
  file: Uint8Array,
  version: VersionToRebuild,
  base: { file: Uint8Array; content_hash: string } | null,
  addresses: AddressRule = null,
  current: Uint8Array | null = null,
): Promise<{ gz: Buffer; names: string[]; added: MediaAddress[] }> {
  const f = owned(file)
  const b = base ? owned(base.file) : null
  const c = addresses && current ? owned(current) : null
  try {
    const result = await run(
      {
        kind: "version",
        file: f,
        version: { kind: version.kind, content_hash: version.content_hash },
        base: b && base ? { file: b, content_hash: base.content_hash } : null,
        addresses,
        current: c,
      },
      [f, b, c].flatMap((bytes) => (bytes ? [bytes.buffer as ArrayBuffer] : [])),
    )
    if (result.kind !== "version") throw new Error("unexpected job result")
    return { gz: asBuffer(result.gz), names: result.names, added: result.added ?? [] }
  } catch (err) {
    throw overLimits(err) ? refuse(500, "version_unreadable") : err
  }
}

/**
 * An agent's read of a stored project or version file (gzip), verified against
 * `hash`: what it is told of the content (`editor-agent/project-content.ts`),
 * every address removed, as JSON text; null when the file is not readable as
 * that content. A read past the work's limits is 500 `file_unreadable`.
 */
export async function agentReadContent(file: Uint8Array, hash: string, opts: { withFile: boolean; fileMaxBytes: number }): Promise<Buffer | null> {
  const copy = owned(file)
  try {
    const result = await run({ kind: "agentRead", file: copy, hash, withFile: opts.withFile, fileMaxBytes: opts.fileMaxBytes }, [copy.buffer as ArrayBuffer])
    if (result.kind !== "agentRead") throw new Error("unexpected job result")
    return result.content ? asBuffer(result.content) : null
  } catch (err) {
    throw overLimits(err) ? refuse(500, "file_unreadable") : err
  }
}

/**
 * The names of our stored files a stored project or version file's text holds
 * (lib/named-file-tokens.ts): null when the file does not inflate within the
 * project cap (no editor can read it either). Throws when the work itself
 * fails (past its limits, no worker), so a caller never takes that for "none".
 */
export async function fileNames(file: Uint8Array): Promise<string[] | null> {
  const copy = owned(file)
  const result = await run({ kind: "names", file: copy }, [copy.buffer as ArrayBuffer])
  if (result.kind !== "names") throw new Error("unexpected job result")
  return result.names
}
