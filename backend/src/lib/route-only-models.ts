/**
 * THE one place that decides what happens to a model served only by a route
 * (a catalog entry marked `routeOnly`, decided 2026-12-21;
 * docs/design/alternate-routes.md, "Models served only by a route") at every
 * point where a run of a routable model can reach a default provider.
 *
 * Such a model has no default provider at all: no KIE or Replicate request
 * exists for it. So at each exit below, where any other routable model goes on
 * to its default provider, a model served only by a route does not:
 *   - before credits are held, it is refused ("not available here"): the house
 *     rule withholds it wherever no route serves it (`isModelDenied`,
 *     lib/route-only-served.ts), so nothing is held;
 *   - after credits are held, the run fails with {@link ROUTE_ONLY_FAILED_MESSAGE}
 *     as a final (deterministic) failure, so the worker fails the row and
 *     returns the hold on this attempt, and the admission paths fail it and
 *     release the hold themselves.
 *
 * Host-side and inert for every other model: it reads only the catalog's flag,
 * never the route service, so it holds where no plugin is loaded (Community,
 * Business) and where the plugin has no member to ask.
 *
 * `__tests__/route-only-exits.test.ts` drives a route-only fixture model through
 * every exit listed in {@link ROUTE_ONLY_EXITS} and fails when one reaches a
 * default send.
 *
 * A LEAF module (no supabase, no config): lib/surface-deny.ts and the provider
 * router may import it.
 */
import { isRouteOnlyModel } from "@nodaro/render-rules"
import { DeterministicJobError } from "./deterministic-job-error.js"

/** What the person reads when a run of a model served only by a route ends after its hold: nothing ran, and the credits are back. */
export const ROUTE_ONLY_FAILED_MESSAGE = "This model isn't available right now. Your credits have been returned. Try again later, or try another model."

/** The stable code beside that sentence, so a caller tells this failure apart without reading the words. */
export const ROUTE_ONLY_FAILED_CODE = "route_only_unavailable"

/**
 * Every point where a run of a routable model can reach a default provider,
 * and how each is closed for a model served only by a route. The list the
 * exits test drives; a new exit is added here and to that test together.
 */
export const ROUTE_ONLY_EXITS = [
  // Admission (after the hold: refused and refunded where it is decided).
  { id: "platform-admission-no-route", where: "ee/billing/video-route-platform.ts decidePlatformRoute (and a run the saved routing prices on the route that the route-priced admission did not decide)", closedBy: "every answer but a route id refuses the run, failed and refunded" },
  { id: "orchestrator-admission-not-asked", where: "ee/billing/video-route-platform.ts admitPlatformRouteAnywhere", closedBy: "never paused for such a model; an ask that fails leaves no decision, and the send then fails it" },
  { id: "route-not-exclusive", where: "lib/route-choices.ts fallsBackToDefault", closedBy: "never falls back: the route takes such a model exclusively whatever it answers" },
  { id: "image-platform-admission-no-route", where: "ee/billing/image-route-admission.ts admitPlatformImageRoute", closedBy: "every answer but a route id refuses the run, failed and refunded" },
  { id: "image-orchestrator-admission-not-asked", where: "ee/billing/image-route-admission.ts admitPlatformImageRouteAnywhere", closedBy: "never paused for such a model; an ask that fails leaves no decision, and the send then fails it" },
  // The send.
  { id: "router-chain", where: "providers/router.ts routeAndExecute", closedBy: "dispatched by the flag to its own provider (providers/route-only), never down a provider chain" },
  { id: "plugin-render", where: "lib/private-plugins/toolkit.ts tk.providers.textToVideo / imageToVideo / generateImage (a plugin's render, sent straight to the KIE provider or the router for every other model)", closedBy: "a video render is dispatched by the flag to its own provider, so a render with no signed decision fails; an image render fails at once, before any request" },
  { id: "send-uncarried-setting", where: "providers/route-only (a setting the route request has no field for)", closedBy: "the run fails before the route is asked" },
  {
    id: "send-not-taken",
    where: "lib/alternate-route.ts takeAlternateRoute: no job stated, no route service with a platform-priced decision, a decision that steps aside, no decision with a routing setting saved, a policy-only model with no decision (`routedOnlyByPolicy`), the legacy consult",
    closedBy: "the provider fails every answer that is not the route's result (it never sends a default request)",
  },
  { id: "saved-default-request", where: "lib/alternate-route.ts savedDefaultOf", closedBy: "no default request is saved on the claim, so nothing can resend one" },
  { id: "routed-retry-on-default", where: "lib/alternate-route.ts retryRoutedRunOnDefault", closedBy: "never retried on a default provider" },
  { id: "recovery-resend", where: "lib/reconcile/alternate-route.ts sendSavedDefault", closedBy: "the default-run gate is closed for such a model; the job fails, refunded" },
  { id: "default-run-gate", where: "lib/default-run-gate.ts defaultRunVerdict", closedBy: "closed, asked of no service" },
  { id: "image-send-not-taken", where: "lib/image-route.ts takeImageRoute: no decision, no route service with a platform-priced decision, a send the decision does not cover, a failed claim, a start refused before anything existed", closedBy: "the provider fails every answer that is not the route's result" },
  { id: "image-route-scope", where: "providers/kie/image-route-scope.ts imageRouteSendable", closedBy: "a model served only by a route is in the route's scope with no default provider's config" },
] as const

export type RouteOnlyExit = (typeof ROUTE_ONLY_EXITS)[number]["id"]

/**
 * The concurrency name every job of a model served only by a route counts
 * against (lib/concurrency-lanes/provider-of.ts), whatever the job: one
 * neutral name, as house models have theirs, never a supplier's. Like any
 * provider name, it has no ceiling until an admin sets one (Admin → Live
 * usage → Settings).
 */
export const ROUTE_ONLY_MODELS_PROVIDER = "route-only-models"

/** True when `model` has no default provider: every exit in {@link ROUTE_ONLY_EXITS} is closed for it. */
export function hasNoDefaultProvider(model: unknown): model is string {
  return isRouteOnlyModel(model)
}

/**
 * The final failure of a run of a model served only by a route that reached
 * `exit` after its hold: the platform's sentence, the `deterministic` marker
 * (the worker fails the row and returns the hold on this attempt) and
 * {@link ROUTE_ONLY_FAILED_CODE}. `why` goes to the log only.
 */
export function routeOnlyFailure(model: string, exit: RouteOnlyExit, why: string, jobId?: string): DeterministicJobError & { readonly code: typeof ROUTE_ONLY_FAILED_CODE; readonly routeOnlyExit: RouteOnlyExit } {
  console.warn(`[route-only] ${jobId ? `job ${jobId}: ` : ""}${model} has no default provider; ${why} (${exit}): the run fails, its credits returned`)
  return Object.assign(new DeterministicJobError(ROUTE_ONLY_FAILED_MESSAGE), { code: ROUTE_ONLY_FAILED_CODE, routeOnlyExit: exit } as const)
}

/** Whether `err` is a {@link routeOnlyFailure}. */
export function isRouteOnlyFailure(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === ROUTE_ONLY_FAILED_CODE
}
