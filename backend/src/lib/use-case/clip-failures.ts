/**
 * Which planned clips of a pack failed (decided 2026-10-18), counted once per
 * clip. A clip fails when its render row failed, or — on several cameras —
 * when its Camera Switch row failed: the switch runs once per clip and is
 * tried for every clip, and the render then runs once per clip whose switch
 * delivered (the engine skips a hole, so a failed switch row is never
 * rendered and nothing is reserved for it). A row that failed is one the run
 * started that came back with nothing; a row never started is stamped
 * `cancelled` (only a Stop leaves one, and a stopped run keeps nothing) and
 * is not a failure. A step that failed outright (no row list) failed every
 * clip it was given: the plan's. A pack with no switch (one recording, or one
 * camera with a Master audio) counts exactly its render's failures, as before.
 * A clip a deployment's wallet kept from being rendered (its row's stamp, or
 * the step that failed outright, carries the refusal) is named with it.
 * Pure.
 */
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import { carriedWalletRefusal } from "../reserve-errors.js"
import { isRecord, str } from "./wrapper-output-parts.js"

type State = { readonly status?: unknown; readonly output?: Readonly<Record<string, unknown>>; readonly error?: unknown; readonly errorCode?: unknown }

/** A per-clip step as the run left it: whether it failed outright, and each of its rows' file and stamp. */
export interface ClipStepRows {
  readonly failed: boolean
  readonly rows: readonly string[]
  readonly stamps: ReadonlyArray<Readonly<Record<string, unknown>>>
  /** Why it failed outright, in its own words. */
  readonly error?: string
  /** What a deployment's wallet said when it failed the step outright (why, or a next step); absent otherwise. */
  readonly walletRefusal?: ExternalWalletRefusal
}

/**
 * A per-clip step's rows from its state: its list (a hole is ""), else — a
 * step that ran once — its one value, read by `one`.
 */
export function clipStepRows(state: unknown, one: (out: Readonly<Record<string, unknown>>) => string | undefined): ClipStepRows {
  const s = (isRecord(state) ? state : {}) as State
  const failed = s.status === "failed"
  const out = s.status === "completed" ? s.output : undefined
  const error = failed ? (str(s.error) ?? str(s.errorCode)) : undefined
  const walletRefusal = failed ? carriedWalletRefusal(s) : undefined
  if (!out) return { failed, rows: [], stamps: [], ...(error ? { error } : {}), ...(walletRefusal ? { walletRefusal } : {}) }
  if (Array.isArray(out.listResults)) {
    const rows = (out.listResults as unknown[]).map((u) => str(u) ?? "")
    const stamps = Array.isArray(out.listResultStamps) ? (out.listResultStamps as unknown[]).map((st) => (isRecord(st) ? st : {})) : []
    return { failed, rows, stamps }
  }
  const value = one(out)
  return { failed, rows: value ? [value] : [], stamps: [out] }
}

/** Whether row `i` of a step failed: it started and came back with nothing (a row never started is `cancelled`). */
const rowFailed = (step: ClipStepRows, i: number): boolean => !step.rows[i] && step.stamps[i]?.cancelled !== true

/** The rows a step started that came back with nothing. */
const failedRows = (step: ClipStepRows): number => step.rows.filter((_, i) => rowFailed(step, i)).length

/**
 * WHICH planned clips failed (decided 2026-11-17), by their clip keys, in plan
 * order, each once — the same clips `clipPackFailedClips` counts. `plannedKeys`
 * is the plan's clips' keys in plan order (undefined for a clip that has
 * none). A step that failed outright failed them all. Camera Switch runs once
 * per planned clip, so its row i is planned clip i; the render's rows are
 * named by the clip key each was sent for (stamped on every row, a failed one
 * too). A failed render row with no key names no clip (the count still has it).
 */
export function clipPackFailedClipKeys(input: {
  readonly plannedKeys: ReadonlyArray<string | undefined>
  readonly render: ClipStepRows
  readonly switched?: ClipStepRows
}): string[] {
  const { plannedKeys, render, switched } = input
  const failed = new Set<string>()
  if (switched?.failed || render.failed) {
    for (const k of plannedKeys) if (k) failed.add(k)
  } else {
    if (switched) switched.rows.forEach((_, i) => { const k = plannedKeys[i]; if (k && rowFailed(switched, i)) failed.add(k) })
    render.rows.forEach((_, i) => { const k = str(render.stamps[i]?.clipKey); if (k && rowFailed(render, i)) failed.add(k) })
  }
  return [...new Set(plannedKeys.filter((k): k is string => !!k && failed.has(k)))]
}

/**
 * What a deployment's wallet said about each planned clip it kept from being
 * rendered, by clip key — among the clips `clipPackFailedClipKeys` names. A
 * step that failed outright on a refusal gave it to every planned clip; a
 * failed row gives its own (a Camera Switch row i to planned clip i, a render
 * row to the clip key it was sent for). A clip that failed for any other
 * reason has none.
 */
export function clipPackFailedClipRefusals(input: {
  readonly plannedKeys: ReadonlyArray<string | undefined>
  readonly render: ClipStepRows
  readonly switched?: ClipStepRows
}): ReadonlyMap<string, ExternalWalletRefusal> {
  const { plannedKeys, render, switched } = input
  const out = new Map<string, ExternalWalletRefusal>()
  const outright = switched?.failed ? switched : render.failed ? render : undefined
  if (outright) {
    if (outright.walletRefusal) for (const k of plannedKeys) if (k) out.set(k, outright.walletRefusal)
    return out
  }
  const take = (k: string | undefined, step: ClipStepRows, i: number) => {
    const refusal = rowFailed(step, i) ? carriedWalletRefusal(step.stamps[i]) : undefined
    if (k && refusal && !out.has(k)) out.set(k, refusal)
  }
  if (switched) switched.rows.forEach((_, i) => take(plannedKeys[i], switched, i))
  render.rows.forEach((_, i) => take(str(render.stamps[i]?.clipKey), render, i))
  return out
}

/**
 * The pack's wallet refusal: the first planned clip's (in plan order) a
 * deployment's wallet kept from being rendered, else that of a failed row
 * whose clip has no key; undefined when no failed clip carries one.
 */
export function clipPackWalletRefusal(input: {
  readonly plannedKeys: ReadonlyArray<string | undefined>
  readonly render: ClipStepRows
  readonly switched?: ClipStepRows
}): ExternalWalletRefusal | undefined {
  const byKey = clipPackFailedClipRefusals(input)
  for (const k of input.plannedKeys) {
    const refusal = k ? byKey.get(k) : undefined
    if (refusal) return refusal
  }
  for (const step of [input.switched, input.render]) {
    if (!step) continue
    if (step.failed) return step.walletRefusal
    for (let i = 0; i < step.rows.length; i++) {
      const refusal = rowFailed(step, i) ? carriedWalletRefusal(step.stamps[i]) : undefined
      if (refusal) return refusal
    }
  }
  return undefined
}

/** How many of the plan's `planned` clips failed, and why when a step failed outright (see the module note). */
export function clipPackFailedClips(input: {
  readonly planned: number
  readonly render: ClipStepRows
  /** The per-clip Camera Switch; absent for a pack built without one. */
  readonly switched?: ClipStepRows
}): { readonly failedClips: number; readonly reason?: string } {
  const { planned, render, switched } = input
  // A switch that failed outright failed every clip: none reached the render.
  if (switched?.failed) return { failedClips: planned, ...(switched.error ? { reason: switched.error } : {}) }
  // A render that failed outright failed every clip it was given — every clip whose switch delivered — so with the switch's own failures, the plan's.
  if (render.failed) return { failedClips: planned, ...(render.error ? { reason: render.error } : {}) }
  return { failedClips: (switched ? failedRows(switched) : 0) + failedRows(render) }
}
