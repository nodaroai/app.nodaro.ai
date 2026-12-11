/**
 * What a run an alternate route made may name in its job's output (decided
 * 2026-12-10): only files on this install's own storage, and links the job's
 * own request already carried.
 *
 * `jobs.output_data` is the job owner's to read: browser roles read no column
 * of it (migration 867 grants them only a job's id, owner and status), and
 * every API read (REST, the SDK, MCP, webhooks) returns all of it but its
 * top-level `__` keys (lib/job-output-visibility.ts). A link the route handed
 * back (its own signed download address) would show the owner where the run
 * went and give them a third party's link, so the completion funnel
 * (`finalizeJobWithMedia`, lib/job-finalize.ts) leaves every other link out of
 * a routed run's output, and the plugin toolkit holds it out of what a
 * plugin's routed run stores (lib/private-plugins/routed-plugin-output.ts). A
 * link that came with the request (the person's own audio a draft re-applies,
 * say) is theirs already and stays.
 *
 * No I/O here.
 */
import { isOwnMediaUrl, isWebLink, requestStringsOf } from "./own-links.js"
import { ALTERNATE_ROUTE_PROVIDER_KIND } from "./alternate-route-request.js"
import { IMAGE_ROUTE_PROVIDER_KIND } from "./image-route-request.js"

/**
 * What the owner reads when a routed run's result is not a file of this
 * install's storage: the run fails for good (a `DeterministicJobError`, so
 * the worker fails and refunds it on this attempt and no retry pays for the
 * route again) rather than completing with no media (lib/job-finalize.ts,
 * step 3d; the plugin toolkit's completion).
 */
export const ROUTED_RESULT_NOT_STORED_MESSAGE = "The result could not be saved."

/** The `jobs.provider_kind` values of a job a route holds (video and image). */
const ROUTE_KINDS: ReadonlySet<string> = new Set([ALTERNATE_ROUTE_PROVIDER_KIND, IMAGE_ROUTE_PROVIDER_KIND])

/**
 * Whether the run being completed is one a route made: its result says so
 * (`routedVia`), or its row is held on a route's kind. A run that fell back to
 * the default provider is back on that provider's kind, and is not.
 */
export function ranOnAlternateRoute(
  row: { readonly provider_kind?: string | null },
  result?: { readonly routedVia?: string } | null,
): boolean {
  if (typeof result?.routedVia === "string" && result.routedVia !== "") return true
  return typeof row.provider_kind === "string" && ROUTE_KINDS.has(row.provider_kind)
}

/** Every string the request carried, but under a `__` key (lib/own-links.ts). */
export { requestStringsOf } from "./own-links.js"

/** Whether `value` is a link outside this install's storage that `request` did not carry. */
export function isForeignLink(value: string, request: ReadonlySet<string>): boolean {
  return isWebLink(value) && !isOwnMediaUrl(value.trim()) && !request.has(value)
}

/** One place in an output: object keys and array indexes, from the top. */
export type OutputPath = readonly (string | number)[]

/** A string taken out of an output, and where it was. */
export interface TakenValue {
  readonly path: OutputPath
  readonly value: string
}

/**
 * `output` without every string leaf `take` answers true for, and those
 * strings with their places. A key whose value is taken is removed; an array
 * element is set to null, so every other element keeps its index (an array
 * read beside another, element by element, still lines up). Nothing is
 * mutated, and an output with nothing taken is returned as it is (the same
 * object). `skipTopLevel` names top-level keys left untouched.
 */
export function takeStrings(
  output: Record<string, unknown>,
  take: (value: string) => boolean,
  skipTopLevel: (key: string) => boolean = () => false,
): { readonly output: Record<string, unknown>; readonly taken: readonly TakenValue[] } {
  const taken: TakenValue[] = []
  const walk = (value: unknown, path: OutputPath): { keep: boolean; value: unknown } => {
    if (typeof value === "string") {
      if (!take(value)) return { keep: true, value }
      taken.push({ path, value })
      return { keep: false, value }
    }
    if (Array.isArray(value)) {
      let changed = false
      const next = value.map((v, i) => {
        const w = walk(v, [...path, i])
        if (!w.keep || w.value !== v) changed = true
        return w.keep ? w.value : null
      })
      return { keep: true, value: changed ? next : value }
    }
    if (value !== null && typeof value === "object") return { keep: true, value: walkObject(value as Record<string, unknown>, path) }
    return { keep: true, value }
  }
  const walkObject = (obj: Record<string, unknown>, path: OutputPath): Record<string, unknown> => {
    let changed = false
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(obj)) {
      if (path.length === 0 && skipTopLevel(k)) {
        out[k] = v
        continue
      }
      const w = walk(v, [...path, k])
      if (!w.keep || w.value !== v) changed = true
      if (w.keep) out[k] = w.value
    }
    return changed ? out : obj
  }
  return { output: walkObject(output, []), taken }
}

/** A path as the log names it: `pro.segments[2].providerUrl`. */
export function pathLabel(path: OutputPath): string {
  return path.reduce<string>((label, part) => (typeof part === "number" ? `${label}[${part}]` : label === "" ? part : `${label}.${part}`), "")
}

/** What {@link withOwnLinksOnly} kept, and where it left a link out (paths only, never the link). */
export interface OwnLinksOnly {
  readonly output: Record<string, unknown>
  readonly dropped: readonly string[]
}

/**
 * `output` with every http(s) link that is not a file of this install's own
 * storage (`isOwnMediaUrl`), not a string of `request` and not one of `ours`
 * (what the caller stored itself, whatever its host) left out, as
 * {@link takeStrings} leaves a string out. `dropped` names each place one was
 * left out (`rawExtensionUrl`, `list[2]`), for the log.
 */
export function withOwnLinksOnly(output: Record<string, unknown>, request: unknown, ours: ReadonlySet<string> = new Set()): OwnLinksOnly {
  const fromRequest = requestStringsOf(request)
  const { output: kept, taken } = takeStrings(output, (s) => !ours.has(s) && isForeignLink(s, fromRequest))
  return { output: kept, dropped: taken.map((t) => pathLabel(t.path)) }
}
