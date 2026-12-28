/**
 * The routed-node estimators (ee/billing/video-route-admission.ts), registered by
 * that module when it loads and read by the price table (credits.ts
 * `getChargedPriceTable`) — injected through this leaf, so credits.ts never
 * imports the routing modules that import it (an import cycle). Unregistered
 * (a process that never loaded admission): the price table keeps the listing,
 * the safe figure.
 */
import type { RoutedRunEstimateArgs } from "./routed-estimate-inputs.js"
import type { PricedProRun } from "./video-route-planned.js"

/**
 * A routed node's price: the route's quote (`alsoDefault` when some request the
 * run may send is declined by a route that falls back to the default provider,
 * lib/route-choices.ts: the caller takes the larger of the two), the default
 * price, the listed price, or null for a node that is not routed.
 */
export type RoutedNodeEstimate = { kind: "route"; credits: number; alsoDefault?: true } | { kind: "default" } | { kind: "listed" } | null

/** A routed node's run, as its estimate reads it, and the price id its run is held under. */
export type RoutedNodeEstimateArgs = RoutedRunEstimateArgs & { readonly priceId: string }

/** Whether this environment switched the route on for a model's switchable task type (lib/video-route-task-type-switches.ts). */
type Switches = (model: string, taskType: string) => boolean

// The settings and route view are passed through as the caller holds them (typed loosely: this leaf imports no routing module).
export interface RoutedNodeEstimators {
  estimateRoutedNode(args: RoutedNodeEstimateArgs & { settings: unknown; view: unknown; fallsBackToDefault?: (model: string) => boolean; switches?: Switches }): RoutedNodeEstimate
  listedRoutedNode(args: RoutedNodeEstimateArgs & { settings: unknown; switches?: Switches }): RoutedNodeEstimate
  /** The base credits an extend run named by its seconds is held at on the route (`routedExtendRunBase`). */
  routedExtendRunBase(args: {
    run: { readonly rateId: string; readonly provider: string; readonly resolution: string; readonly sentSec: number; readonly addedSec: number; readonly silent?: true }
    settings: unknown
    view: unknown
    fallsBackToDefault?: (model: string) => boolean
    switches?: Switches
    /** The choices no model is offered right now (lib/route-choices.ts), as the caller holds them. */
    choices?: unknown
    /** The lookup's own log of the route's faults: one line per kind for the whole lookup. */
    log?: { readonly logged: Set<string> }
  }): { kind: "route"; base: number } | { kind: "default" } | { kind: "refused" } | null
  /** What a Generate Video Pro or Edit Video Pro run holds on the route (`routedProRunCredits`), its segments at `listedCredits` in a process that cannot ask it; undefined where it holds its default price. */
  routedProRunCredits(args: { run: PricedProRun; settings: unknown; fallsBackToDefault?: (model: string) => boolean; listedCredits?: (priceId: string) => number }): number | undefined
}

let registered: RoutedNodeEstimators | undefined

export function registerRoutedNodeEstimators(estimators: RoutedNodeEstimators): void {
  registered = estimators
}

export function registeredRoutedNodeEstimators(): RoutedNodeEstimators | undefined {
  return registered
}
