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
 * The host lists the panels and nothing else: each panel's content is what its
 * own route answers, and the admin site renders it without interpreting it.
 * Admins only.
 */
import type { FastifyInstance } from "fastify"
import { getPluginAdminPanels } from "../../lib/private-plugins/admin-panels-registry.js"
import { requireAdmin } from "../middleware/require-admin.js"

export async function adminPanelsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/panels", { preHandler: requireAdmin }, async (_req, reply) => {
    const data = getPluginAdminPanels().map(({ id, title, route, isNew }) => ({
      id,
      title: { en: title.en, ...(title.he !== undefined ? { he: title.he } : {}) },
      route,
      ...(isNew === true ? { isNew: true } : {}),
    }))
    return reply.header("cache-control", "no-store").send({ data })
  })
}
