/**
 * A published app's run that makes a choice the app left out (`@nodaro/render-rules`
 * `app-left-out-choices.ts`): a combination of its exposed fields the video route refused when the
 * version was published. The publish went ahead without it, and its listed "up to" does not count it,
 * so the run is refused with the refusal the route gave then — its status, `reason` and price id
 * (`route_cannot_take_request`, `video-route-refusal.ts`) — whatever the route would take now. A route
 * that later takes it cannot charge a run above the listed range; one that later refuses more is still
 * held by the run's own admission.
 *
 * Every lane that starts or continues an app run asks this before it writes anything (`refuseIfLeftOutChoice`:
 * the run, its Retry and that Retry's quote, a Render final, a component's run), and the orchestrator asks
 * it again for every app run, over the graph with the run's values on it
 * (`__tests__/app-left-out-choice-sites.test.ts` holds both).
 */
import type { FastifyReply } from "fastify"
import { leftOutChoiceInGraph, readLeftOutChoices } from "@nodaro/render-rules"
import { withRunOverrides } from "@nodaro/shared/nodes"
import { ROUTE_REFUSAL_REASONS, RouteCannotTakeRequestError, replyIfRouteRefused, type RouteRefusalReason } from "./video-route-refusal.js"

type GraphNode = { readonly id: string; readonly type?: string | null; readonly data?: unknown }

/**
 * The refusal of a run whose graph — the version's nodes with the run's values on them — makes a choice
 * the version left out; null when it makes none (or the version left none out).
 */
export function leftOutChoiceRefusal(
  nodesWithRunValues: ReadonlyArray<{ readonly id?: string; readonly data?: unknown }>,
  snapshotSettings: unknown,
): RouteCannotTakeRequestError | null {
  const hit = leftOutChoiceInGraph(readLeftOutChoices(snapshotSettings), nodesWithRunValues)
  if (!hit) return null
  const reason: RouteRefusalReason = (ROUTE_REFUSAL_REASONS as readonly string[]).includes(hit.reason) ? (hit.reason as RouteRefusalReason) : "other"
  return new RouteCannotTakeRequestError(hit.identifier, reason, "left-out-at-publish")
}

/** {@link leftOutChoiceRefusal} for a run of `snapshotNodes` with `inputOverrides` on them, merged as the run merges them. */
export function leftOutChoiceRunRefusal(
  snapshotNodes: ReadonlyArray<GraphNode> | null | undefined,
  snapshotSettings: unknown,
  inputOverrides: Readonly<Record<string, Readonly<Record<string, unknown>>>> | null | undefined,
): RouteCannotTakeRequestError | null {
  if (!readLeftOutChoices(snapshotSettings)) return null
  const nodes = (snapshotNodes ?? []).map((n) => ({ id: n.id, type: n.type ?? undefined, data: (n.data ?? {}) as Record<string, unknown> }))
  return leftOutChoiceRefusal(withRunOverrides(nodes, inputOverrides ?? undefined), snapshotSettings)
}

/**
 * Answer a run that makes a left-out choice with the route's refusal (its status and body); false (nothing
 * sent) when it makes none. `routeName` names the lane in the server log.
 */
export function refuseIfLeftOutChoice(
  reply: FastifyReply,
  version: { readonly snapshot_nodes?: unknown; readonly snapshot_settings?: unknown },
  inputOverrides: Readonly<Record<string, Readonly<Record<string, unknown>>>> | null | undefined,
  routeName: string,
): boolean {
  const refusal = leftOutChoiceRunRefusal(version.snapshot_nodes as ReadonlyArray<GraphNode> | null, version.snapshot_settings, inputOverrides)
  return refusal ? replyIfRouteRefused(reply, refusal, routeName) : false
}
