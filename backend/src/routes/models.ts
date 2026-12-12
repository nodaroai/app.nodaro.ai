import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { listModels, groupByKindAndFamily, MODEL_RECOMMENDATIONS, MODEL_CATALOG, MODEL_MAKERS, type ModelKind, type ModelMakerId, type ModelMode } from "@nodaro/shared/model-catalog"
import { discoveredRecommendation, projectModel } from "../lib/mcp/tools/models.js"
import { isModelDenied, recommendationsServedHere } from "../lib/surface-deny.js"
import { loadChargedPrices } from "../lib/pricing/charged-prices.js"
import { makerLogoUrls } from "../lib/maker-logos.js"
import { formatZodError } from "../lib/zod-error.js"
import { routeChoicesNow } from "../lib/route-choices.js"

/**
 * GET /v1/models — the REST twin of the MCP `list_models` tool, for plain
 * SDK/HTTP clients (Nodaro Cine's model picker + optimizer badge). Public:
 * model availability is not a secret (same stance as the MCP tool and
 * GET /v1/nodes). Reuses the exact MCP projection — including
 * `doctrineCovered`, the truth flag for "vendor doctrine · real rewrite"
 * badges, and each model's `maker` — so the two surfaces cannot drift. One
 * field is this route's alone: `logoUrl`, the maker's mark for apps that draw
 * a picker (null until the deployment publishes it — lib/maker-logos.ts).
 */

const modelsQuery = z.object({
  kind: z.enum(["image", "video", "audio"]).optional(),
  mode: z
    .enum([
      "t2i", "i2i", "edit", "upscale", "remove-bg",
      "i2v", "t2v", "v2v", "extend", "motion-transfer", "lip-sync", "video-upscale",
      "tts", "music", "sfx", "stt", "voice-design",
      "voice-changer", "voice-changer-pro", "isolation", "dubbing", "forced-alignment",
      "video-analysis", "video-audit",
    ])
    .optional(),
  family: z.string().max(100).optional(),
  featuredOnly: z.coerce.boolean().optional(),
})

export async function modelsRoutes(app: FastifyInstance) {
  app.get("/v1/models", async (req, reply) => {
    const parsed = modelsQuery.safeParse(req.query ?? {})
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    }
    const { kind, mode, family, featuredOnly } = parsed.data

    const filtered = listModels({
      kind: kind as ModelKind | undefined,
      mode: mode as ModelMode | undefined,
      family,
    })
      .filter((m) => !m.mcpHidden)
      .filter((m) => (featuredOnly ? m.featured === true : true))
      // Deployment surface deny (B1): a denied model is invisible in discovery.
      .filter((m) => !isModelDenied(m.id))

    // Each model under ITS OWN kind, then by family — the shared envelope the
    // MCP tool renders too (a mixed vendor appears once per kind, #1332).
    // Each model without the choices it is not offered right now (lib/route-choices.ts).
    const [prices, logos, choices] = await Promise.all([loadChargedPrices(), makerLogoUrls(), routeChoicesNow()])
    const sections = groupByKindAndFamily(filtered).map(({ kind: k, families }) => ({
      kind: k,
      families: families.map(({ family: fam, models }) => ({ family: fam, models: models.map((m) => projectModel(m, prices, { logos, hiddenChoices: choices.byModel })) })),
    }))

    // A house model this install does not serve is recommended nowhere.
    const allRecs = recommendationsServedHere(MODEL_RECOMMENDATIONS)
    // In this deployment's words where it hides its provider details (the same objects otherwise).
    const recommendations = (kind
      ? allRecs.filter((r) => r.modelIds.some((id) => MODEL_CATALOG[id]?.kind === kind))
      : allRecs
    ).map(discoveredRecommendation)

    // Public + read-only: cache generously. The prices are the admin's and
    // change rarely; the Run button reads them live when it matters.
    reply.header("Cache-Control", "public, max-age=300")
    return reply.send({ sections, recommendations, totalModels: filtered.length })
  })

  /**
   * GET /v1/model-makers — every company in `MODEL_MAKERS` with the mark this
   * deployment publishes for it (`logoUrl`, null when none), the same address
   * GET /v1/models puts on that maker's models. For a client that only draws
   * marks (the editor's model picker): a few hundred bytes instead of the whole
   * catalog, and a maker whose models are hidden from discovery keeps its mark.
   */
  app.get("/v1/model-makers", async (_req, reply) => {
    const logos = await makerLogoUrls()
    const makers = (Object.keys(MODEL_MAKERS) as ModelMakerId[]).map((id) => ({
      id,
      name: MODEL_MAKERS[id].name,
      logoUrl: logos.get(id) ?? null,
    }))
    reply.header("Cache-Control", "public, max-age=300")
    return reply.send({ makers })
  })
}
