/**
 * What a plugin's run that went through the alternate route may leave where
 * the job's owner reads it (decided 2026-12-10).
 *
 * A plugin sends its segments, takes and clips inside its own job, with no row
 * of their own, so they never reach the completion funnel's rule
 * (lib/routed-output-links.ts). The toolkit hands the plugin the route's own
 * download link (`url`, `videoUrl`) and the route's task id (`alt:…`, through
 * `onTaskCreated`), and the plugin keeps both in its checkpoint, which is the
 * job's `output_data` (Generate Video Pro's `pro.segments[i].providerUrl` and
 * `taskId`, UGC's `ugcClip.renders[i]`). The owner reads that column through
 * every API read, all of it but its top-level `__` keys
 * (lib/job-output-visibility.ts); browser roles read no column of it
 * (migration 867).
 *
 * So every toolkit write of a plugin job's output (`updateJobCheckpoint`,
 * `markJobCompleted`, `markJobFailedWithOutput`, and the two job inserts)
 * HOLDS, for a job that used the route, each such value: it is taken out of
 * where the plugin put it (a key removed, an array element set to null) and
 * kept in the server-only top-level key {@link ROUTE_HELD_KEY}, with its
 * place. `readJobCheckpoint` puts every held value back before the plugin
 * reads it, because a plugin's resume needs them: a stored task id is how a
 * restarted run finds its started task (a resend under the same key is
 * refused, and a fresh task would be paid twice), and UGC's link is its only
 * copy between the render and its upload. Every resume reads its checkpoint
 * there. The toolkit's other job reads (`readJob`, `readOwnedJob`,
 * `findJobByIdempotencyKey`) answer without the held values and without the
 * key: a plugin builds what it shows the owner from those (Recast's view of
 * its video run, a transport retry's answer). An output written whole from
 * one of those reads would drop the held values for good.
 *
 * Held: a link that is not this install's own file and that the job's
 * request did not carry, and a route task id. Top-level `__` keys are the
 * plugin's own server-only state and stay as they are.
 *
 * Whether a job used the route is decided by the toolkit, never by the
 * plugin: this process handed it a routed result or a route task id
 * ({@link noteRoutedPluginJob}), or what is being written or already stored
 * holds a route task id or held values. A run that never touched the route is
 * written exactly as before.
 *
 * No I/O here.
 */
import { ALTERNATE_ROUTE_REF_PREFIX } from "../alternate-route-request.js"
import { IMAGE_ROUTE_REF_PREFIX } from "../image-route-request.js"
import { isForeignLink, requestStringsOf, takeStrings, type OutputPath, type TakenValue } from "../routed-output-links.js"

/** The server-only top-level `output_data` key that keeps a routed plugin run's held values (a `__` key: no job read returns it). */
export const ROUTE_HELD_KEY = "__routeHeld"

interface RouteHeld {
  readonly v: 1
  readonly held: readonly TakenValue[]
}

/**
 * Whether `value` is a route's task id: a routed job's (`alt:`, `alt-image:`)
 * or a plugin segment's (`alt:r:`), one token with no whitespace (words that
 * happen to start the same way are not one).
 */
export function isRouteTaskId(value: unknown): value is string {
  return typeof value === "string" && (value.startsWith(ALTERNATE_ROUTE_REF_PREFIX) || value.startsWith(IMAGE_ROUTE_REF_PREFIX)) && !/\s/.test(value)
}

/** The jobs this process handed a routed result or a route task id, oldest first (bounded). */
const routedJobs = new Set<string>()
const ROUTED_JOBS_KEPT = 10_000

/** Notes that the toolkit handed `jobId` (the running job) a routed result or a route task id. */
export function noteRoutedPluginJob(jobId: string | null | undefined): void {
  if (!jobId) return
  routedJobs.delete(jobId)
  routedJobs.add(jobId)
  if (routedJobs.size > ROUTED_JOBS_KEPT) {
    const oldest = routedJobs.values().next().value
    if (oldest !== undefined) routedJobs.delete(oldest)
  }
}

/** Test seam: forget every noted job. */
export function _resetRoutedPluginJobsForTests(): void {
  routedJobs.clear()
}

function routeHeldOf(output: unknown): RouteHeld | undefined {
  if (output === null || typeof output !== "object" || Array.isArray(output)) return undefined
  const raw = (output as Record<string, unknown>)[ROUTE_HELD_KEY]
  if (raw === null || typeof raw !== "object" || !Array.isArray((raw as { held?: unknown }).held)) return undefined
  return raw as RouteHeld
}

function holdsRouteTaskId(value: unknown, depth = 0): boolean {
  if (depth > 64) return false
  if (isRouteTaskId(value)) return true
  if (Array.isArray(value)) return value.some((v) => holdsRouteTaskId(v, depth + 1))
  if (value !== null && typeof value === "object") return Object.values(value).some((v) => holdsRouteTaskId(v, depth + 1))
  return false
}

/**
 * Whether a write of `jobId`'s output must hold its route values: the toolkit
 * noted the job, or any of `outputs` (what is written, what is stored) keeps
 * held values or a route task id.
 */
export function pluginJobUsedRoute(jobId: string | null | undefined, ...outputs: readonly unknown[]): boolean {
  if (jobId && routedJobs.has(jobId)) return true
  return outputs.some((o) => routeHeldOf(o) !== undefined || holdsRouteTaskId(o))
}

/** A copy of `value` deep enough to set values inside it (plain JSON: a checkpoint is). */
function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function putBack(root: Record<string, unknown>, path: OutputPath, value: string): void {
  let node: unknown = root
  for (let i = 0; i < path.length - 1; i++) {
    const part = path[i]!
    node = Array.isArray(node) ? (typeof part === "number" ? node[part] : undefined) : node !== null && typeof node === "object" ? (node as Record<string, unknown>)[String(part)] : undefined
    if (node === null || typeof node !== "object") return
  }
  const last = path[path.length - 1]
  if (last === undefined) return
  if (Array.isArray(node)) {
    if (typeof last === "number" && last < node.length && node[last] === null) node[last] = value
    return
  }
  const obj = node as Record<string, unknown>
  if (!Object.hasOwn(obj, String(last))) obj[String(last)] = value
}

/**
 * `output` as the plugin wrote it: every held value back in its place, and
 * the held key gone. The same object when nothing is held.
 */
export function withRouteValuesRestored<T extends Record<string, unknown> | null>(output: T): T {
  const routeHeld = routeHeldOf(output)
  if (!output || !routeHeld) return output
  const { [ROUTE_HELD_KEY]: _held, ...rest } = output as Record<string, unknown>
  const restored = cloneJson(rest)
  for (const h of routeHeld.held) {
    if (Array.isArray(h.path) && h.path.length > 0 && typeof h.value === "string") putBack(restored, h.path, h.value)
  }
  return restored as T
}

/**
 * `output` as it is stored for a job that used the route: every value
 * {@link isHeld} takes out of where the plugin put it, and kept under
 * {@link ROUTE_HELD_KEY} with its place (the key is written even with
 * nothing held, so a later write after a restart still knows the job used
 * the route). Values already held come back first, so a write that leaves a
 * key unchanged keeps it held.
 */
export function withRouteValuesHeld(output: Record<string, unknown>, request: unknown): Record<string, unknown> {
  const full = withRouteValuesRestored(output)
  const fromRequest = requestStringsOf(request)
  const { output: kept, taken } = takeStrings(
    full,
    (s) => isRouteTaskId(s) || isForeignLink(s, fromRequest),
    (key) => key.startsWith("__"),
  )
  const routeHeld: RouteHeld = { v: 1, held: taken }
  return { ...kept, [ROUTE_HELD_KEY]: routeHeld }
}

/**
 * `output` without the held values' key, and without putting them back: what
 * a job read answers a plugin with outside its checkpoint read. The same
 * object when nothing is held.
 */
export function withoutRouteHeld<T extends Record<string, unknown> | null>(output: T): T {
  if (!output || !Object.hasOwn(output, ROUTE_HELD_KEY)) return output
  const { [ROUTE_HELD_KEY]: _held, ...rest } = output as Record<string, unknown>
  return rest as T
}

/**
 * A plugin job's output as the toolkit writes it: held when the job used the
 * route ({@link pluginJobUsedRoute} over what is written and `stored`),
 * otherwise exactly `output`. Only what `output` itself names is held: a
 * value the row held that the output no longer has stays gone (a plugin
 * clears a failed segment's task id to start it again, or puts a new segment
 * in its place). A plugin writes an output whole from its checkpoint read,
 * which carries every held value.
 */
export function pluginOutputToWrite(jobId: string | null | undefined, output: Record<string, unknown>, opts: { readonly request: unknown; readonly stored?: unknown }): Record<string, unknown> {
  return pluginJobUsedRoute(jobId, output, opts.stored) ? withRouteValuesHeld(output, opts.request) : output
}
