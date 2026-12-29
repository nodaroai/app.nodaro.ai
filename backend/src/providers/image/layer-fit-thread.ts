// @reads backend/src/providers/image/layer-fit-worker.ts
import { Worker } from "node:worker_threads"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import type { LayerFit } from "@nodaro/render-rules"
// The image library is loaded on the main thread before any thread loads it (its own rule for worker threads on Linux); layer-fit.js imports it.
import "./layer-fit.js"
import { FIT_JOB_CEILING_MS, FIT_LAYER_BUDGET_MS } from "./layer-fit-limits.js"

/**
 * Where a run's layers are fitted (decided 2026-12-29): on a worker thread,
 * never on the thread that serves the process. The fit's search is a pixel
 * loop; on the main thread several splits finishing together would take turns
 * on it, each layer's budget spent on the others' work.
 *
 *   - ONE THREAD PER JOB, started for it and ended with it (a job is a few
 *     layers; a killed thread takes nothing of another job with it).
 *   - AT MOST `FIT_THREADS` SEARCHES AT ONCE in a process. A turn is taken
 *     for ONE piece of compute (reading the picture, one layer's search) and
 *     given back after it; turns are granted in the order asked, so jobs that
 *     finish together take them layer by layer. A DOWNLOAD HOLDS NO TURN: a
 *     job with slow links or many layers keeps no other job from its search.
 *     A TURN LASTS AS LONG AS ITS COMPUTE REALLY DOES: given back at once
 *     when the thread answered; when it did not (it timed out, died, was
 *     ended at the ceiling) the caller has its flagged answer at once, but
 *     the turn is given back only when the thread has EXITED, so a compute
 *     still under way keeps counting. Ending a thread stops its search loop
 *     at once; a decode under way in the image library ends by its own time
 *     limit (the matcher's `FIT_DECODE_TIMEOUT_S`), which is how long a dying
 *     thread can hold a turn at worst. With every turn held that way, jobs
 *     in the queue wait, and one whose ceiling comes first is flagged `budget`.
 *     Fits do not take the shared render slot: that slot is held for minutes
 *     by a render, and a finished split must not wait behind one for a fit
 *     that works on pictures of 512 pixels.
 *   - A LAYER'S BUDGET IS ITS OWN RUN TIME: counted in the thread from the
 *     moment its search starts (`FIT_LAYER_BUDGET_MS`). Waiting for a turn,
 *     and the downloads, are not on it.
 *   - ONE CEILING PER JOB (`FIT_JOB_CEILING_MS`, from the moment the job
 *     asks): the downloads, the waits for a turn and every search. Each wait
 *     and each search is cut to what is left of it, the last layer's too, so
 *     every answer is in by the ceiling; a layer not answered by then is
 *     flagged `budget`, and one not reached is not loaded.
 *   - NEVER THROWS. A thread that cannot start, dies, runs out of memory or
 *     does not answer (a layer's budget and `FIT_ANSWER_GRACE_MS`) is ended,
 *     and every layer it had not answered is flagged.
 *
 * Memory: the thread's heap is capped; the image library's own memory is not
 * (a decode is refused above the matcher's pixel limit and streamed down to
 * the working size, and at most `FIT_THREADS` decodes run at once).
 *
 * Loading (the pattern of lib/stored-file-names/names-thread.ts): the compiled
 * server starts `layer-fit-worker.js` beside this file; run from source (tests,
 * `tsx` dev) the worker is TypeScript, loaded through tsx's loader.
 */

/** How many pieces of the fit's compute (a picture read, a layer's search) run at once in one process. */
export const FIT_THREADS = 2
/** How long past its budget a layer's answer is waited for before its thread is ended. */
export const FIT_ANSWER_GRACE_MS = 10_000
/** How long the end of a thread is waited for. */
const FIT_END_WAIT_MS = 500
/** How long the thread may take to start and read the picture. */
export const FIT_PICTURE_TIMEOUT_MS = 30_000
/** The thread's heap limit (its pictures are buffers, outside the heap). */
const FIT_THREAD_HEAP_MB = 256

const flagged = (reason: "budget" | "error"): LayerFit => ({ placed: false, confidence: 0, reason })

// ── turns ────────────────────────────────────────────────────────────────────
let running = 0
const waiting: Array<() => void> = []

/** A turn held: calling it gives the turn back, once (a second call does nothing). */
type Turn = () => void

function turn(): Turn {
  running++
  let held = true
  return () => {
    if (!held) return
    held = false
    running--
    waiting.shift()?.()
  }
}

/** A turn, or null when the ceiling comes first. */
function takeTurn(ceilingAt: number): Promise<Turn | null> {
  if (running < FIT_THREADS) return Promise.resolve(turn())
  return new Promise((resolve) => {
    const grant = () => {
      clearTimeout(timer)
      resolve(turn())
    }
    const timer = setTimeout(() => {
      const at = waiting.indexOf(grant)
      if (at >= 0) waiting.splice(at, 1)
      resolve(null)
    }, Math.max(0, ceilingAt - Date.now()))
    waiting.push(grant)
  })
}

/** Test only: the turns held now, and the asks waiting for one. */
export function fitTurnsForTest(): { held: number; waiting: number } {
  return { held: running, waiting: waiting.length }
}

// ── the thread ───────────────────────────────────────────────────────────────
function workerSource(): { source: string | URL; eval: boolean } {
  const here = import.meta.url
  if (here.endsWith(".ts")) {
    const tsx = pathToFileURL(createRequire(here).resolve("tsx/esm/api")).href
    const entry = new URL("./layer-fit-worker.ts", here).href
    return { source: `import(${JSON.stringify(tsx)}).then(({ register }) => { register(); return import(${JSON.stringify(entry)}) })`, eval: true }
  }
  return { source: new URL("./layer-fit-worker.js", here), eval: false }
}

export type Answer = { type: "picture"; ok: boolean } | { type: "fit"; id: number; fit: LayerFit }

/**
 * One job's thread: asked one thing at a time; an ask rejects when the thread
 * dies or does not answer in time (and the thread is then being ended).
 * `gone` settles when the thread has really exited, whenever that was: its
 * listener is attached as the thread is made, so an exit is never missed.
 */
export interface FitThread {
  ask(message: unknown, timeoutMs: number): Promise<Answer>
  /** Ends the thread; waits only a short while for it. */
  end(): Promise<void>
  /** Settles when the thread has exited. Never rejects. */
  readonly gone: Promise<void>
}

function startThread(source: { source: string | URL; eval: boolean }): FitThread {
  const worker = new Worker(source.source, { eval: source.eval, resourceLimits: { maxOldGenerationSizeMb: FIT_THREAD_HEAP_MB } })
  worker.unref()
  const gone = new Promise<void>((resolve) => {
    worker.once("exit", () => resolve())
  })
  let pending: { resolve: (a: Answer) => void; reject: (e: Error) => void } | undefined
  let dead: Error | undefined
  const die = (err: Error) => {
    dead ??= err
    const p = pending
    pending = undefined
    p?.reject(dead)
  }
  // Always listened to: an unheard worker `error` would end the process.
  worker.on("error", (err) => die(err instanceof Error ? err : new Error(String(err))))
  worker.on("exit", () => die(new Error("the fit thread ended")))
  worker.on("message", (answer: Answer) => {
    const p = pending
    pending = undefined
    p?.resolve(answer)
  })
  // Ending a thread is not waited on for long: its answer no longer matters.
  const end = async (): Promise<void> => {
    await Promise.race([worker.terminate().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, FIT_END_WAIT_MS).unref())])
  }
  return {
    ask(message, timeoutMs) {
      if (dead) return Promise.reject(dead)
      return new Promise<Answer>((resolve, reject) => {
        const timer = setTimeout(() => {
          die(new Error("the fit thread did not answer in time"))
          void end()
        }, timeoutMs)
        pending = {
          resolve: (a) => {
            clearTimeout(timer)
            resolve(a)
          },
          reject: (e) => {
            clearTimeout(timer)
            reject(e)
          },
        }
        worker.postMessage(message)
      })
    },
    end,
    gone,
  }
}

export interface FitThreadOptions {
  /** The job's ceiling, from now (default `FIT_JOB_CEILING_MS`). */
  readonly ceilingMs?: number
  /** One layer's budget, counted in the thread (default `FIT_LAYER_BUDGET_MS`). */
  readonly layerBudgetMs?: number
  /** Called after each layer that was loaded, fitted or not (its place in the list): the caller lets its file go. */
  readonly onLayerDone?: (index: number) => Promise<void> | void
  /** Test only: the thread's source (eval'd), in place of `layer-fit-worker`. */
  readonly workerSource?: string
  /** Test only: the thread itself, in place of a real one. */
  readonly startThread?: () => FitThread
}

/**
 * The fit of every layer of one job, in order, computed on a thread of its
 * own. `loadPicture` and each layer's loader answer the PATH of a file (they
 * run here, on the calling thread, holding no turn: a download is I/O).
 * Every answer is in by the ceiling. Never throws.
 */
export async function fitLayersInThread(
  loadPicture: () => Promise<string>,
  layers: ReadonlyArray<() => Promise<string>>,
  opts: FitThreadOptions = {},
): Promise<LayerFit[]> {
  if (layers.length === 0) return []
  const ceilingAt = Date.now() + (opts.ceilingMs ?? FIT_JOB_CEILING_MS)
  const layerBudgetMs = opts.layerBudgetMs ?? FIT_LAYER_BUDGET_MS
  const left = (): number => ceilingAt - Date.now()
  /** What an ask that failed is flagged: out of time when the ceiling came, else the thread's fault. */
  const failed = (): LayerFit => flagged(left() <= 0 ? "budget" : "error")
  let thread: FitThread | undefined
  /**
   * A turn whose compute did not answer: the thread is ended, and the turn is
   * given back when it has exited (at once when there is no thread, or it had
   * exited already).
   */
  const releaseWhenGone = (held: Turn): void => {
    const t = thread
    if (!t) return held()
    void t.end().catch(() => undefined)
    void t.gone.then(held, held)
  }
  try {
    // The picture: fetched with no turn held, read by the thread under one.
    let picturePath: string
    try {
      picturePath = await loadPicture()
    } catch {
      return layers.map(() => failed())
    }
    const pictureTurn = await takeTurn(ceilingAt)
    if (!pictureTurn) return layers.map(() => flagged("budget"))
    try {
      if (left() <= 0) {
        pictureTurn()
        return layers.map(() => flagged("budget"))
      }
      thread = opts.startThread ? opts.startThread() : startThread(opts.workerSource !== undefined ? { source: opts.workerSource, eval: true } : workerSource())
      const ready = await thread.ask({ type: "picture", path: picturePath }, Math.min(FIT_PICTURE_TIMEOUT_MS, left()))
      // It answered: its compute is over.
      pictureTurn()
      if (ready.type !== "picture" || !ready.ok) return layers.map(() => flagged("error"))
    } catch {
      releaseWhenGone(pictureTurn)
      return layers.map(() => failed())
    }
    const fits: LayerFit[] = []
    let lost = false
    for (const [index, load] of layers.entries()) {
      if (left() <= 0) {
        fits.push(flagged("budget"))
        continue
      }
      if (lost) {
        fits.push(flagged("error"))
        continue
      }
      // The layer: fetched with no turn held.
      let path: string | undefined
      try {
        path = await load()
      } catch {
        fits.push(failed())
      }
      if (path !== undefined) {
        const layerTurn = await takeTurn(ceilingAt)
        if (!layerTurn) fits.push(flagged("budget"))
        else {
          try {
            const room = left()
            if (room <= 0) {
              layerTurn()
              fits.push(flagged("budget"))
            } else {
              // The search and its answer are both cut to what is left of the ceiling.
              const budgetMs = Math.min(layerBudgetMs, room)
              const answer = await thread.ask({ type: "layer", id: index, path, budgetMs }, Math.min(budgetMs + FIT_ANSWER_GRACE_MS, room))
              // It answered: its compute is over.
              layerTurn()
              fits.push(answer.type === "fit" && answer.id === index ? answer.fit : flagged("error"))
            }
          } catch {
            // The thread did not answer (ended for time, out of memory, crashed): this layer and the rest are flagged, and the turn waits for the thread's exit.
            lost = true
            releaseWhenGone(layerTurn)
            fits.push(failed())
          }
        }
      }
      try {
        await opts.onLayerDone?.(index)
      } catch {
        // The caller's tidying never changes a fit.
      }
    }
    return fits
  } catch {
    return layers.map(() => flagged("error"))
  } finally {
    await thread?.end()
  }
}
