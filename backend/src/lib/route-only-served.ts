/**
 * Whether the loaded route service serves a model served only by a route
 * (a catalog entry marked `routeOnly`, decided 2026-12-21;
 * docs/design/alternate-routes.md, "Models served only by a route"), in a
 * process that loaded the plugins. The house rule (`house-models-served.ts`)
 * asks it for such a model, so every surface that withholds an unserved house
 * model withholds an unserved route-only model the same way: hidden from
 * every listing, menu and tool, and refused before anything is held.
 *
 * Served means all of: the route service is loaded here, it has the members a
 * run of the model needs (the send, the status read, and the platform-priced
 * admission that decides its route), it does not say it never takes the model
 * at the platform's price (`platformRouteWanted` / `platformRouteImageWanted`),
 * and it says it serves the model (`servesRouteOnly`). No routing setting has
 * to be saved: the model has no other provider, so the route is its only
 * one. Community and Business load no plugin, so nothing is served there.
 *
 * A LEAF module, like `house-models-served.ts`: it reads only the catalog's
 * flag and the plugin services registry, never supabase or config.
 */
import { routeOnlyKindOf } from "@nodaro/render-rules"
import { getPluginServices } from "./private-plugins/services-registry.js"
import { redactProviderDetail } from "./provider-error-detail.js"

/** Whether a throwing `servesRouteOnly` was already logged: once per process. */
let servesFailureLogged = false

const isFn = (v: unknown): boolean => typeof v === "function"

/**
 * True when the route service loaded in this process serves `id`, a model
 * served only by a route (see the module doc). False for any other id, with no
 * service, with a member missing, or when the service's answer is anything but
 * `true` (a throw included).
 */
export function routeOnlyServedByLoadedPlugin(id: string): boolean {
  const kind = routeOnlyKindOf(id)
  if (!kind) return false
  const service = getPluginServices().alternateRoutes
  if (!service || !isFn(service.servesRouteOnly)) return false
  try {
    if (kind === "video") {
      if (!isFn(service.start) || !isFn(service.poll) || !isFn(service.platformRoute)) return false
      if (isFn(service.platformRouteWanted) && service.platformRouteWanted!(id) !== true) return false
    } else {
      if (!isFn(service.startImage) || !isFn(service.pollImage) || !isFn(service.platformRouteImage)) return false
      if (isFn(service.platformRouteImageWanted) && service.platformRouteImageWanted!(id) !== true) return false
    }
    return service.servesRouteOnly!(id) === true
  } catch (err) {
    if (!servesFailureLogged) {
      servesFailureLogged = true
      console.warn(`[route-only] the route service's answer threw; every model served only by a route reads as not served: ${redactProviderDetail(err instanceof Error ? err.message : String(err)) ?? "(no words)"}`)
    }
    return false
  }
}

/** Test seam: forget that a throw was logged. */
export function resetRouteOnlyServedForTests(): void {
  servesFailureLogged = false
}
