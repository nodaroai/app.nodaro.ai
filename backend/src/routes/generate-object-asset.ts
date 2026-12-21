import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { safeUrlSchema } from "../lib/url-validator.js"
import { insertJob } from "../lib/insert-job.js"
import { supabase } from "../lib/supabase.js"
import { videoQueue } from "../lib/queue.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { plainEntityCheckIdentifier, plainEntityCreditIdentifier } from "../lib/entity-credit-identifier.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { withResolvedModel } from "../lib/job-resolved-model.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { resolveEntityAspect, OBJECT_ATTACH_COLUMNS } from "@nodaro/shared/entities"
import { OBJECT_ASSET_PRESETS, OBJECT_ASSET_PROMPTS } from "@nodaro/prompts/presets"
import { llmComplete } from "../lib/llm-client.js"
import {
  OBJECT_ASSET_DESCRIPTION_SYSTEM_PROMPT,
  OBJECT_ASSET_DESCRIPTION_LLM_OPTIONS,
  buildObjectAssetDescriptionUserMessage,
} from "../lib/object-asset-description.js"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "@nodaro/shared/model-catalog"
import { providerRunModel } from "../lib/run-model.js"
import { laneGuard } from "../lib/concurrency-lanes/request-scope.js"
import { isFilledText, llmProviderOf, rawBodyOf } from "../lib/concurrency-lanes/live-routes.js"
import { ASSET_DESCRIPTION_MODEL } from "../lib/asset-description-prompt.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"

const assetTypeEnum = z.enum(["angles", "materials", "variations", "custom"])

// Valid preset variants per asset type — derived from the shared single source
// of truth (`@nodaro/shared` object-asset-presets) so the frontend preset chips
// and THIS validation can never drift. Previously these were hand-maintained
// here at 5/6/5 while the UI shipped 9/13/11, so ~17 chips 400'd silently.
const VARIANTS: Record<string, readonly string[]> = OBJECT_ASSET_PRESETS

const generateObjectAssetBody = z.object({
  assetType: assetTypeEnum,
  variant: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  // Object Studio Identity Foundation: per-asset description, capped at 1000
  // chars (mirrors generate-character-asset.ts:52). When the studio path
  // runs (attachToObjectId set) and this field is absent, the route asks
  // Claude Sonnet for a one-sentence draft scoped to the object's
  // canonical_description + asset type/variant (spec Pass 7 F-81).
  description: z.string().max(1000).optional(),
  userPrompt: z.string().max(8000).optional(),
  category: z.string().max(50).optional(),
  // Free-text style (matches the entity save route + DB; a narrow enum would 400 inherited styles like "cinematic").
  style: z.string().max(50).optional(),
  sourceImageUrl: safeUrlSchema.optional(),
  provider: z.string().optional().default(IMAGE_MODEL_ROLE_DEFAULTS.general),
  userId: z.string().uuid().optional(),
  // Object Studio auto-attach: when all three are set, the worker appends
  // `{name: attachName, url: <result>}` to the named JSONB array column on
  // the user's object row after generation. `attachToColumn` is the *DB
  // column* (e.g. "material_variants"), separate from the prompt-builder
  // `assetType` — important for custom prompts where assetType="custom"
  // but the asset still belongs in angles / material_variants / variations.
  attachToObjectId: z.string().uuid().optional(),
  attachToColumn: z.enum(OBJECT_ATTACH_COLUMNS).optional(),
  attachName: z.string().min(1).max(200).optional(),
  // Phase E picker-hint pass-through: prompt-fragment for the worker.
  seedPromptHint: z.string().max(2000).optional(),
  // Optional explicit aspect override ("W:H"). Permissive on purpose — the
  // shared `resolveEntityAspect` validates the format (RATIO_RE) and falls
  // through to the per-asset-type default when absent/malformed, so a stale
  // value never poisons the request. Explicit wins over the default.
  aspectRatio: z.string().max(16).optional(),
})

function buildVariantPrompt(
  assetType: string,
  variant: string,
  name: string,
  description?: string,
  category?: string,
  style?: string,
): string {
  const categoryDesc = category ?? "object"
  const descPart = description ? `, ${description}` : ""
  const styleDesc = style ?? "realistic"

  const base = `Single ${categoryDesc} ${name}${descPart}. ${styleDesc} art style, 4k, highly detailed, white/plain background, no text, no labels, no watermarks, product photography style.`

  if (assetType === "custom") {
    return `${variant}. ${base}`
  }

  // Prompt fragment per preset, from the shared single source of truth
  // (object-asset-presets). Unknown variants fall back to a sensible per-type
  // phrasing so a freshly-added preset never yields a broken prompt.
  const fragment = OBJECT_ASSET_PROMPTS[assetType as keyof typeof OBJECT_ASSET_PROMPTS]?.[variant]

  if (assetType === "angles") {
    return `${name}, ${fragment ?? `${variant} view`}. ${base}`
  }
  if (assetType === "materials") {
    return `${name}, ${fragment ?? `made of ${variant}`}. ${base}`
  }
  // variations
  return `${name}, ${fragment ?? `${variant} style`}. ${base}`
}

export async function generateObjectAssetRoutes(app: FastifyInstance) {
  app.post("/v1/generate-object-asset", { config: { slowRoute: true },
    preHandler: [
      creditGuard((req) => plainEntityCheckIdentifier(req.body, IMAGE_MODEL_ROLE_DEFAULTS.general), { runModel: providerRunModel(IMAGE_MODEL_ROLE_DEFAULTS.general) }),
      // The lane last, and only for a request that will make the LLM call.
      laneGuard("llm", {
        // The studio path drafts a missing description with an LLM before it reserves.
        when: (req) => { const b = rawBodyOf(req); return b.attachToObjectId != null && !isFilledText(b.description) },
        provider: () => llmProviderOf(ASSET_DESCRIPTION_MODEL),
      }),
    ],
  }, async (req, reply) => {
    const parsed = generateObjectAssetBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { assetType, variant, name, category, style } = parsed.data
    const userId = req.userId

    if (assetType !== "custom") {
      const validVariants = VARIANTS[assetType]
      if (validVariants && !validVariants.includes(variant)) {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: `Invalid variant "${variant}" for asset type "${assetType}". Valid: ${validVariants.join(", ")}`,
          },
        })
      }
    }

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "userId is required" },
      })
    }

    // ─────────────────────────────────────────────────────────────────────
    // Main-image-required gate (studio path only).
    //
    // When attachToObjectId is set we MUST have an anchor source image on
    // the object row — every subsequent asset is generated as an
    // image-to-image off that anchor, so a missing main image would
    // silently drop identity. Rejecting here costs nothing: no LLM tokens,
    // no credits reserved, no DB writes.
    //
    // Mirrors generate-character-asset.ts:244-302 with character → object
    // substitution (spec Pass 7 F-81 + Phase C1a F-1).
    //
    // Per spec Pass 10 F-90b: object uses a uniform `"not_found"` error
    // code for missing/cross-user/soft-deleted rows. The main-image-empty
    // case stays as a distinct 400 `"main_image_required"` because it's
    // a user-fixable application-state problem, not an ownership leak.
    // ─────────────────────────────────────────────────────────────────────
    let canonicalDescription: string | null = null
    let sourceImageUrlAnchor: string | null = null
    if (parsed.data.attachToObjectId) {
      const { data: obj, error: objErr } = await supabase
        .from("objects")
        .select("source_image_url, canonical_description")
        .eq("id", parsed.data.attachToObjectId)
        .eq("user_id", userId)
        .is("deleted_at", null)
        .maybeSingle()

      if (objErr || !obj) {
        return reply.status(404).send({
          error: { code: "not_found", message: "Object not found" },
        })
      }
      if (!obj.source_image_url) {
        return reply.status(400).send({
          error: { code: "main_image_required", message: "Generate a main image first" },
        })
      }
      canonicalDescription = (obj.canonical_description as string | null) ?? null
      sourceImageUrlAnchor = obj.source_image_url as string

      // ───────────────────────────────────────────────────────────────────
      // Studio-gated LLM draft of `description` (when caller omitted it
      // AND a canonical description exists). Non-fatal on failure: log +
      // proceed with description undefined. DO NOT 502 — a transient LLM
      // hiccup must not block the user from generating an asset they
      // already configured.
      //
      // External-API callers supplying their own description skip the LLM
      // draft entirely (the !parsed.data.description guard). Callers with
      // no attachToObjectId (non-studio path) also skip (guard above).
      // ───────────────────────────────────────────────────────────────────
      if (!parsed.data.description && canonicalDescription) {
        try {
          const llm = await llmComplete({
            modelId: ASSET_DESCRIPTION_MODEL,
            system: OBJECT_ASSET_DESCRIPTION_SYSTEM_PROMPT,
            messages: [
              {
                role: "user",
                content: buildObjectAssetDescriptionUserMessage({
                  assetType,
                  variant,
                  userPrompt: parsed.data.userPrompt,
                  canonicalDescription,
                }),
              },
            ],
            ...OBJECT_ASSET_DESCRIPTION_LLM_OPTIONS,
          })
          const text = llm.text.trim()
          if (text.length > 0) parsed.data.description = text
        } catch (err) {
          req.log.warn(
            { err, objectId: parsed.data.attachToObjectId, assetType, variant },
            "[generate-object-asset] LLM description draft failed",
          )
          // Leave parsed.data.description undefined and continue.
        }
      }
    }

    // Use the object's anchor source image as the i2i source when the
    // studio path runs, UNLESS the caller passed an explicit
    // sourceImageUrl (their choice wins). Outside the studio path,
    // behavior is unchanged.
    const resolvedSourceImageUrl = parsed.data.sourceImageUrl ?? sourceImageUrlAnchor ?? undefined
    // Priced on the image the worker sends, which the CHECK may not have seen.
    const modelIdentifier = plainEntityCreditIdentifier(parsed.data.provider, resolvedSourceImageUrl ? 1 : 0)

    const prompt = buildVariantPrompt(assetType, variant, name, parsed.data.description, category, style)

    const mcpClient = extractMcpClient(req.body)
    const { data: job, error } = await insertJob(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: { ...withResolvedModel(buildJobInputData(parsed.data, "generate-object-asset"), "generate-object-asset"), prompt },
        ...(mcpClient ? { mcp_client: mcpClient } : {}),
      })

    if (error) {
      return sendInternalError(reply, req, error, "Failed to create job")
    }

    // Reserve credits
    const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
    if (reply.sent) return
    const usageLogId = reservation?.usageLogId

    // Per-asset-type aspect ratio so full-body / non-square assets aren't
    // generated square and cropped. Mirrors generate-character-asset.ts — the
    // worker forwards this as the provider `aspect_ratio` (clamped to model).
    // Defaults: object angles/materials/variations 1:1; custom → 1:1.
    // Explicit caller value wins over the default.
    const aspectRatio = resolveEntityAspect({
      entity: "object",
      assetType,
      explicit: parsed.data.aspectRatio,
    })

    await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("generate-object-asset", {
      jobId: job.id,
      prompt,
      sourceImageUrl: resolvedSourceImageUrl,
      assetType,
      variant,
      provider: parsed.data.provider,
      aspectRatio,
      usageLogId,
      attachToObjectId: parsed.data.attachToObjectId,
      attachToColumn: parsed.data.attachToColumn,
      attachName: parsed.data.attachName,
      description: parsed.data.description,
      seedPromptHint: parsed.data.seedPromptHint,
    }))
    if (reply.sent) return

    return { jobId: job.id }
  })
}
