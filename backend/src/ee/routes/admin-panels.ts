/**
 * The admin panels the loaded plugins declare (`adminPanels()` in
 * `lib/private-plugins/types.ts`): one admin nav entry and one page,
 * `/admin/panels/:id`, per panel.
 *
 *   GET /v1/admin/panels → { data: [{ id, title: { en, he? }, route, isNew? }] }
 *
 * `isNew: true` is there only for a panel its plugin marks new (the admin menu
 * says "New" beside it); it is left out for every other panel.
 * Empty where no plugin declares one (every edition but Cloud loads none).
 * Where the deployment hides its provider details (`HIDE_PROVIDER_DETAILS`,
 * lib/provider-details.ts), a panel its plugin marks `providerDetails` is not
 * listed; the mark itself is never sent. Where they are hidden at boot, its
 * route is not served either (`registerProviderDetailsPanelRefusal`).
 * The host lists the panels and nothing else: each panel's content is what its
 * own route answers, and the admin site renders it without interpreting it.
 * Admins only.
 */
import type { FastifyInstance, FastifyRequest } from "fastify"
import { getPluginAdminPanels, isProviderDetailsPanelPath } from "../../lib/private-plugins/admin-panels-registry.js"
import { providerDetailsHidden } from "../../lib/provider-details.js"
import { requireAdmin } from "../middleware/require-admin.js"

/** A request's path, without its query, and the same path with its escapes decoded (when it has escapes that decode). */
function pathsOf(req: FastifyRequest): string[] {
  const path = req.url.split("?")[0] ?? ""
  try {
    const decoded = decodeURIComponent(path)
    return decoded === path ? [path] : [path, decoded]
  } catch {
    return [path]
  }
}

/**
 * Whether a request reaches a panel route marked `providerDetails`: by the
 * route the router matched (so an escaped spelling of the path is caught as
 * the router reads it), or by its path (so a plugin route whose parameter
 * spans the panel's path is caught too).
 */
function reachesProviderDetailsPanel(req: FastifyRequest): boolean {
  const matched = req.routeOptions.url
  if (typeof matched === "string" && isProviderDetailsPanelPath(matched)) return true
  return pathsOf(req).some(isProviderDetailsPanelPath)
}

/**
 * Where the deployment hides its provider details when the server starts, a
 * request to the route of a panel its plugin marks `providerDetails`, or to a
 * path below it, is answered as one to a route that does not exist (the
 * server's own not-found answer), before any of the plugin's hooks or its
 * handler runs: a plugin from before the mark still registers that route.
 * Registered by app.ts before the plugins load; the panels are read at request
 * time. Where the details are shown, nothing is added.
 */
export function registerProviderDetailsPanelRefusal(app: FastifyInstance): void {
  if (!providerDetailsHidden()) return
  app.addHook("onRequest", async (req, reply) => {
    if (!reachesProviderDetailsPanel(req)) return
    reply.callNotFound()
    // The reply is a thenable: returned, the request goes no further until the not-found answer is sent.
    return reply
  })
}

export async function adminPanelsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/panels", { preHandler: requireAdmin }, async (_req, reply) => {
    const hidden = providerDetailsHidden()
    const listed = getPluginAdminPanels().filter((panel) => !(hidden && panel.providerDetails === true))
    const data = listed.map(({ id, title, route, isNew }) => ({
      id,
      title: { en: title.en, ...(title.he !== undefined ? { he: title.he } : {}) },
      route,
      ...(isNew === true ? { isNew: true } : {}),
    }))
    return reply.header("cache-control", "no-store").send({ data })
  })
}
