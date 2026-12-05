// @test-units-by-name it names only image job types, never a node unit
/**
 * A routed image job's row as it sits in `jobs` (lib/image-route.ts): no
 * ledger row; its environment and quote on its signed decision
 * (`input_data.__imageRoute`), the route's done read on its run record
 * (`input_data.__imageRouteRun`, `at` in ms and the billed figure), its cost on
 * `provider_cost` once it completed. Read through the real select of
 * ee/billing/video-route-account.ts `routedImageJobsBetween`.
 */
let seq = 0

export interface RoutedImageRowOptions {
  /** The decision's environment; undefined: a decision that names none. */
  readonly env?: string
  readonly status?: string
  readonly providerCost?: number | null
  readonly quotedUsd?: number
  /** The run record's state; null: no run record at all. */
  readonly runState?: "claimed" | "running" | "done" | "failed" | null
  /** The figure the done read reported; undefined: none on the record. */
  readonly billedUsd?: number | null
  readonly runAt?: string
  readonly completedAt?: string | null
  readonly createdAt?: string
}

export function routedImageJobRow(o: RoutedImageRowOptions = {}): Record<string, unknown> {
  const runState = o.runState === undefined ? "done" : o.runState
  return {
    id: `image-job-${++seq}`,
    job_type: "generate-image",
    provider_kind: "alternate-image-route",
    status: o.status ?? "completed",
    provider_cost: o.providerCost === undefined ? null : o.providerCost,
    created_at: o.createdAt ?? "2026-11-24T12:58:00.000Z",
    completed_at: o.completedAt === undefined ? "2026-11-24T13:00:00.000Z" : o.completedAt,
    input_data: {
      prompt: "a lighthouse at dusk",
      __imageRoute: { route: "alternate", routeId: "r1", model: "m", priceMode: "platform", ...(o.env !== undefined ? { env: o.env } : {}), quotedUsd: o.quotedUsd ?? 0 },
      ...(runState === null
        ? {}
        : { __imageRouteRun: { state: runState, at: Date.parse(o.runAt ?? "2026-11-24T12:59:00.000Z"), routeId: "r1", taskRef: "t", ...(o.billedUsd !== undefined ? { billedUsd: o.billedUsd } : {}) } }),
    },
  }
}
