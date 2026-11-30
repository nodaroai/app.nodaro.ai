/**
 * The routed-node estimators (ee/billing/video-route-admission.ts), registered by
 * that module when it loads and read by the price table (credits.ts
 * `getChargedPriceTable`) — injected through this leaf, so credits.ts never
 * imports the routing modules that import it (an import cycle). Unregistered
 * (a process that never loaded admission): the price table keeps the listing,
 * the safe figure.
 */
import type { RoutedRunEstimateArgs } from "./routed-estimate-inputs.js"

export type RoutedNodeEstimate = { kind: "route"; credits: number } | { kind: "default" } | { kind: "listed" } | null

/** A routed node's run, as its estimate reads it, and the price id its run is held under. */
export type RoutedNodeEstimateArgs = RoutedRunEstimateArgs & { readonly priceId: string }

// The settings and route view are passed through as the caller holds them (typed loosely: this leaf imports no routing module).
export interface RoutedNodeEstimators {
  estimateRoutedNode(args: RoutedNodeEstimateArgs & { settings: unknown; view: unknown }): RoutedNodeEstimate
  listedRoutedNode(args: RoutedNodeEstimateArgs & { settings: unknown }): RoutedNodeEstimate
}

let registered: RoutedNodeEstimators | undefined

export function registerRoutedNodeEstimators(estimators: RoutedNodeEstimators): void {
  registered = estimators
}

export function registeredRoutedNodeEstimators(): RoutedNodeEstimators | undefined {
  return registered
}
