import { PREVIEW_RENDER_NESTED, withListedReferenceTaskTypes } from "@nodaro/shared/nodes"
import { previewRendersIn } from "../services/workflow-engine/nested-preview-renders.js"
import { previewRefusalMessage } from "../lib/preview-refusal-copy.js"
import { previewHoldKindOf, withLeftOutChoices } from "@nodaro/render-rules"
import type { SimpleEdge, SimpleNode } from "../services/workflow-engine/types.js"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../lib/supabase.js"
import { estimateWorkflowListingCredits, type EstimateNode, type EstimateEdge } from "../ee/billing/credits.js"
import { replyIfListingRefused } from "../lib/listing-refusal.js"
import { listedColumnsRefusal } from "../lib/listing-price-limit.js"
import { MAX_CREDIT_COST } from "../lib/credit-column-limit.js"
import { estimateFlagColumn, listingEstimateFlag, selectWithEstimateFlag, writeWithEstimateFlag } from "../lib/listing-estimate-flag-column.js"
import { usecaseViewerForEveryone } from "../lib/use-case/inner-availability.js"
import { invalidateAppCache } from "./app-runner.js"
import { getNodeResult, getOutputType, parseHandleId } from "@nodaro/shared/apps"
import { appListingPrice, relistedAppPrices, storedListingFinalCredits, storedListingFinalPerItem, storedListingFinalPerMinute, type StoredAppListing } from "../lib/app-listing-price.js"
import { appListingMaxColumns, relistedAppMaxPrices, storedListingRange, type StoredAppListingMax } from "../lib/app-listing-price.js"
import { selectWithMax, writeWithMax } from "../lib/listing-max-columns.js"
import { perMinuteOf, selectWithPerMinute, writeWithPerMinute } from "../lib/listing-per-minute-columns.js"
import { sanitizeSlugBase, generateSlug, getCreatorDisplayName } from "../lib/marketplace-helpers.js"
import { bareOriginSchema } from "../lib/url-validator.js"
import { sendInternalError } from "../lib/http-errors.js"
import { surfaceAllowsPublicOutputs, surfaceListsPublishedApps } from "../lib/surface-profile.js"
import { requireAnyAppScope, requireAppScope } from "../lib/scope-prehandler.js"
import type { Scope } from "../lib/scopes.js"
import { accessAtLeast, workflowAccessFromRow } from "../lib/workflow-access.js"
import { toAccessRow } from "../lib/workflow-route-access.js"
import { findUnpublishableNodeTypes, unpublishableNodesMessage } from "../lib/surface-deny.js"
import { sendCredentialUnbound, unboundCredentialUsesFor } from "../lib/credential-gate.js"
import { resolveCanvasResultIds } from "../lib/canvas-result-ids.js"
import { exposedListNodeIds, exposedMediaNodeIds, exposedTextCaps } from "../lib/exposed-text-caps.js"
import { componentListInputIds, componentPictureInputIds, componentTextInputIds } from "../lib/component-picture-inputs.js"
import { ugcPublishedGraph, type UgcPublishedGraph } from "../lib/ugc-composed-graph.js"

/**
 * OAuth scopes for reading the user's own published apps (mine, by-workflow,
 * favorites): `workflows:read`, or `apps:read`, the scope the MCP `list_apps`
 * tool (with `scope: "mine"`) is registered under. A refusal names the first.
 */
const APP_READ_SCOPES: readonly [Scope, ...Scope[]] = ["workflows:read", "apps:read"]

const VALID_CATEGORIES = [
  "image-generation", "video-production", "audio-music", "content-writing",
  "social-media", "data-processing", "multi-step", "other",
] as const

const VALID_OUTPUT_TYPES = ["image", "video", "audio", "text"] as const

/**
 * Derive a preview media URL: the thumbnail node the author picked, read on their own nodes — their
 * pick ships as they chose it — else the first image/video output of the PUBLISHED nodes, so an
 * automatic preview is never a render or a value publishing strips (stripUgcPublishState).
 */
function derivePreviewMedia(
  nodes: Array<Record<string, unknown>>,
  thumbnailNodeId: string | null | undefined,
  publishedNodes: Array<Record<string, unknown>>,
): { url: string; type: "image" | "video" } | null {
  // Try thumbnail node first
  if (thumbnailNodeId) {
    const thumbNode = nodes.find((n) => n.id === thumbnailNodeId)
    if (thumbNode?.data) {
      const result = getNodeResult(thumbNode.data as Record<string, unknown>)
      if (result.url) {
        const otype = getOutputType(thumbNode.type as string)
        return { url: result.url, type: otype === "video" ? "video" : "image" }
      }
    }
  }

  // Fallback: first image or video node with a result
  for (const n of publishedNodes) {
    const otype = getOutputType(n.type as string)
    if ((otype === "image" || otype === "video") && n.data) {
      const result = getNodeResult(n.data as Record<string, unknown>)
      if (result.url) return { url: result.url, type: otype }
    }
  }

  return null
}

// sanitizeSlugBase, generateSlug imported from lib/marketplace-helpers.ts

function toCamelCase(row: Record<string, unknown>) {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    creatorId: row.creator_id,
    version: row.version,
    slug: row.slug,
    name: row.name,
    description: row.description,
    iconUrl: row.icon_url,
    snapshotNodes: row.snapshot_nodes,
    snapshotEdges: row.snapshot_edges,
    snapshotSettings: row.snapshot_settings,
    isActive: row.is_active,
    isListed: row.is_listed,
    isEmbeddable: row.is_embeddable,
    allowedOrigins: row.allowed_origins,
    estimatedCredits: row.estimated_credits,
    baseEstimatedCredits: row.base_estimated_credits ?? 0,
    // The Render finals' part of the listed price, which the creator's fee never marks up.
    finalEstimatedCredits: storedListingFinalCredits(row as StoredAppListing),
    // Per minute of the episode (decided 2026-10-07): 0 when the price does not follow a recording's length.
    perMinuteCredits: perMinuteOf(row, "per_minute_credits"),
    basePerMinuteCredits: perMinuteOf(row, "base_per_minute_credits"),
    finalPerMinuteCredits: storedListingFinalPerMinute(row as StoredAppListing),
    // Per item beyond the saved count of a List the app user fills (decided 2026-10-07), or per line of a text that fills one: 0 when none.
    perItemCredits: perMinuteOf(row, "per_item_credits"),
    basePerItemCredits: perMinuteOf(row, "base_per_item_credits"),
    finalPerItemCredits: storedListingFinalPerItem(row as StoredAppListing),
    // "Up to" (decided 2026-10-14): present only when a choice the app's user has can cost more.
    ...storedListingRange(row as StoredAppListingMax),
    // The listed price holds a metered LLM estimate (`≈N`, only while metered pricing is on).
    ...listingEstimateFlag(row),
    thumbnailNodeId: row.thumbnail_node_id ?? null,
    category: row.category ?? "other",
    outputTypes: row.output_types ?? [],
    tags: row.tags ?? [],
    previewMediaUrl: row.preview_media_url ?? null,
    previewMediaType: row.preview_media_type ?? null,
    supportsRemix: row.supports_remix ?? false,
    creatorDisplayName: row.creator_display_name ?? null,
    totalRunCount: row.total_run_count ?? 0,
    favoriteCount: row.favorite_count ?? 0,
    createdAt: row.created_at,
    monetizationEnabled: row.monetization_enabled ?? false,
    monetizationFlatFee: row.monetization_flat_fee ?? 0,
    monetizationPercent: row.monetization_percent ?? 0,
    publishType: row.publish_type ?? "app",
    componentMetadata: row.component_metadata ?? null,
  }
}

/** Slim card-only transform for browse results (no snapshot data) */
function toBrowseCard(row: Record<string, unknown>) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    iconUrl: row.icon_url,
    estimatedCredits: row.estimated_credits,
    // Per minute of the episode (decided 2026-10-07): 0 when none.
    perMinuteCredits: perMinuteOf(row, "per_minute_credits"),
    // Per further item of a List the app user fills (decided 2026-10-07): 0 when none.
    perItemCredits: perMinuteOf(row, "per_item_credits"),
    // "Up to" (decided 2026-10-14): present only when a choice the app's user has can cost more.
    ...storedListingRange(row as StoredAppListingMax),
    // The listed price holds a metered LLM estimate: the card shows it `≈N` (only while metered pricing is on).
    ...listingEstimateFlag(row),
    category: row.category ?? "other",
    outputTypes: row.output_types ?? [],
    tags: row.tags ?? [],
    previewMediaUrl: row.preview_media_url ?? null,
    previewMediaType: row.preview_media_type ?? null,
    supportsRemix: row.supports_remix ?? false,
    creatorId: row.creator_id,
    creatorDisplayName: row.creator_display_name ?? null,
    totalRunCount: row.total_run_count ?? 0,
    favoriteCount: row.favorite_count ?? 0,
    monetizationEnabled: row.monetization_enabled ?? false,
    publishType: row.publish_type ?? "app",
    componentMetadata: row.component_metadata ?? null,
    createdAt: row.created_at,
  }
}

const componentIOSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  type: z.enum(["image", "video", "audio", "text"]),
  required: z.boolean(),
  mediaPreview: z.boolean().optional(),
  fieldKey: z.string(),
})

const componentMetadataSchema = z.object({
  // No .min on inputs: zero-input components are valid (e.g. a sub-workflow
  // with ports only on the output side, or a "press to generate" app whose
  // only knobs are exposed settings).
  inputs: z.array(componentIOSchema),
  outputs: z.array(componentIOSchema).min(1),
  exposedSettings: z.array(z.object({
    nodeId: z.string(),
    field: z.string(),
    label: z.string(),
    type: z.enum(["select", "text", "number", "toggle", "aspect-ratio"]),
    allowedValues: z.array(z.unknown()).optional(),
    options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
    defaultValue: z.unknown(),
    /** A text setting's character limit (decided 2026-10-06). */
    maxLength: z.number().int().positive().optional(),
    /** A quick setting's node type and the lever values its options depend on (ExposedSetting.quick). */
    quick: z.object({
      nodeType: z.string().max(64),
      context: z.record(z.string().max(64), z.union([z.string().max(200), z.number(), z.boolean()]))
        .refine((c) => Object.keys(c).length <= 32, "too many context keys")
        .optional(),
    }).optional(),
  })),
})

const publishBodySchema = z.object({
  workflowId: z.string().uuid(),
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  slug: z.string().min(1).max(50).optional(),
  iconUrl: z.string().url().optional(),
  thumbnailNodeId: z.string().max(100).nullable().optional(),
  // Marketplace fields
  category: z.enum(VALID_CATEGORIES).optional(),
  outputTypes: z.array(z.enum(VALID_OUTPUT_TYPES)).max(4).optional(),
  tags: z.array(z.string().max(30)).max(10).optional(),
  previewMediaUrl: z.string().url().optional(),
  previewMediaType: z.enum(["image", "video"]).optional(),
  supportsRemix: z.boolean().optional(),
  isListed: z.boolean().optional(),
  // Component fields
  publishType: z.enum(["app", "component"]).optional(),
  componentMetadata: componentMetadataSchema.optional(),
})

const updateBodySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  isActive: z.boolean().optional(),
  isListed: z.boolean().optional(),
  isEmbeddable: z.boolean().optional(),
  // Validated as bare origins because this list is concatenated into the
  // `frame-ancestors` CSP header in routes/embed.ts. Without strict
  // validation, a developer could store strings containing whitespace or
  // semicolons that would inject extra CSP directives at the response
  // boundary. bareOriginSchema rejects anything other than a bare http(s)
  // origin URL — same shape developer_apps.allowed_origins already enforces.
  allowedOrigins: z.array(bareOriginSchema).max(20).optional(),
  maxRunsPerUserPerDay: z.number().int().min(0).optional(),
  thumbnailNodeId: z.string().max(100).nullable().optional(),
  // Marketplace fields
  category: z.enum(VALID_CATEGORIES).optional(),
  outputTypes: z.array(z.enum(VALID_OUTPUT_TYPES)).max(4).optional(),
  tags: z.array(z.string().max(30)).max(10).optional(),
  previewMediaUrl: z.string().url().nullable().optional(),
  previewMediaType: z.enum(["image", "video"]).nullable().optional(),
  supportsRemix: z.boolean().optional(),
  // Monetization fields
  monetizationEnabled: z.boolean().optional(),
  // A flat fee is stored in an integer column: past its limit is a clear 400, never a database error.
  monetizationFlatFee: z.number().int().min(0).max(MAX_CREDIT_COST).optional(),
  monetizationPercent: z.number().int().min(0).max(500).optional(),
})

const browseQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
  category: z.enum(VALID_CATEGORIES).optional(),
  outputType: z.enum(VALID_OUTPUT_TYPES).optional(),
  tag: z.string().max(30).optional(),
  search: z.string().max(100).optional(),
  sort: z.enum(["popular", "newest", "most-favorited"]).optional().default("popular"),
  creatorId: z.string().uuid().optional(),
  favoritesOnly: z.coerce.boolean().optional(),
  publishType: z.enum(["app", "component"]).optional(),
})

// getCreatorDisplayName imported from lib/marketplace-helpers.ts

export async function publishedAppsRoutes(app: FastifyInstance) {
  // GET /v1/apps/browse — Public marketplace browse
  app.get("/v1/apps/browse", async (req, reply) => {
    const parsed = browseQuerySchema.safeParse(req.query)
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() })
    }

    const { cursor, limit, category, outputType, tag, search, sort, creatorId, favoritesOnly, publishType } = parsed.data

    // If favoritesOnly, require auth
    if (favoritesOnly && !req.userId) {
      return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required for favorites" } })
    }
    // The public catalog takes no scope; the caller's own favorites do (as GET /v1/apps/favorites).
    if (favoritesOnly) {
      await requireAnyAppScope(APP_READ_SCOPES)(req, reply)
      if (reply.sent) return reply
    }

    // The marketplace is other people's published work: a deployment that does
    // not allow public work (`outputs.allowPublic: false`) has none, so every
    // browse — favorites included — lists nothing, without reading an app (as
    // MCP `list_apps` / `list_components` in their public scope). A person's
    // own apps stay listed by GET /v1/apps/mine.
    if (!surfaceAllowsPublicOutputs()) {
      reply.header("Cache-Control", "public, max-age=30, stale-while-revalidate=86400")
      return reply.send({ data: [], nextCursor: null })
    }
    // The listing follows the Apps page (decided 2026-11-11): a deployment that
    // hides the `apps` navigation entry lists no published apps here either —
    // favorites included — and reads none to find that out. Components are not
    // apps: a components-only browse (the editor's component marketplace) is
    // unchanged; a browse that names no type lists apps too, so it lists
    // nothing. A person's own apps stay listed by GET /v1/apps/mine.
    if (publishType !== "component" && !surfaceListsPublishedApps()) {
      reply.header("Cache-Control", "public, max-age=30, stale-while-revalidate=86400")
      return reply.send({ data: [], nextCursor: null })
    }

    // Card-only columns (no snapshot_nodes/edges/settings)
    const selectCols = "id, slug, name, description, icon_url, estimated_credits, category, output_types, tags, preview_media_url, preview_media_type, supports_remix, creator_id, creator_display_name, total_run_count, favorite_count, created_at, monetization_enabled, publish_type, component_metadata"

    // Favorites-only filter
    let favoriteIds: string[] | null = null
    if (favoritesOnly && req.userId) {
      const { data: favIds } = await supabase
        .from("app_favorites")
        .select("app_id")
        .eq("user_id", req.userId)
      favoriteIds = (favIds ?? []).map((f: { app_id: string }) => f.app_id)
      if (favoriteIds.length === 0) {
        return reply.send({ data: [], nextCursor: null })
      }
    }

    // With the per-minute column, unless it has not reached this database yet
    // (lib/listing-per-minute-columns.ts).
    const buildQuery = (columns: string) => {
      let query = supabase
        .from("published_apps")
        .select(columns)
        .eq("is_listed", true)
        .eq("is_active", true)
        .is("deleted_at", null)
        .limit(limit + 1) // fetch one extra to detect next page

      // Filters
      if (category) query = query.eq("category", category)
      if (outputType) query = query.contains("output_types", [outputType])
      if (tag) query = query.contains("tags", [tag])
      if (creatorId) query = query.eq("creator_id", creatorId)
      if (publishType) query = query.eq("publish_type", publishType)

      if (favoriteIds) query = query.in("id", favoriteIds)

      // Full-text search
      if (search) {
        const tsQuery = search.trim().split(/\s+/).join(" & ")
        query = query.textSearch("search_vector", tsQuery)
      }

      // Sort + cursor. Split on the FIRST colon only — the timestamp half
      // contains colons (`2026-03-23T19:30:10...`), so a naive `split(":")`
      // shreds it and the resulting `dateStr` is a partial like `"2026-03-23T19"`,
      // which Postgres rejects as an invalid timestamp (500 internal_error).
      const splitCursor = (raw: string): { countStr: string; dateStr: string } => {
        const idx = raw.indexOf(":")
        return idx < 0
          ? { countStr: raw, dateStr: "" }
          : { countStr: raw.slice(0, idx), dateStr: raw.slice(idx + 1) }
      }

      if (sort === "popular") {
        query = query.order("total_run_count", { ascending: false }).order("created_at", { ascending: false })
        if (cursor) {
          // cursor = "runCount:createdAt"
          const { countStr, dateStr } = splitCursor(cursor)
          const countVal = Number(countStr)
          if (!isNaN(countVal) && dateStr) {
            query = query.or(`total_run_count.lt.${countVal},and(total_run_count.eq.${countVal},created_at.lt.${dateStr})`)
          }
        }
      } else if (sort === "most-favorited") {
        query = query.order("favorite_count", { ascending: false }).order("created_at", { ascending: false })
        if (cursor) {
          const { countStr, dateStr } = splitCursor(cursor)
          const countVal = Number(countStr)
          if (!isNaN(countVal) && dateStr) {
            query = query.or(`favorite_count.lt.${countVal},and(favorite_count.eq.${countVal},created_at.lt.${dateStr})`)
          }
        }
      } else {
        // newest
        query = query.order("created_at", { ascending: false })
        if (cursor) {
          query = query.lt("created_at", cursor)
        }
      }

      return query
    }

    // With the estimate flag (migration 553), unless it has not reached this database yet.
    const { data: rows, error } = await selectWithEstimateFlag<Record<string, unknown>[]>("published_apps", selectCols, (flagCols) =>
      selectWithMax<Record<string, unknown>[]>("published_apps", flagCols, (columns) =>
        selectWithPerMinute<Record<string, unknown>[]>("published_apps", columns, buildQuery, "listed"), "listed"))

    if (error) {
      return sendInternalError(reply, req, error, "Failed to browse apps")
    }

    const items = (rows ?? []).slice(0, limit)
    const hasMore = (rows ?? []).length > limit

    let nextCursor: string | null = null
    if (hasMore && items.length > 0) {
      const last = items[items.length - 1] as Record<string, unknown>
      if (sort === "popular") {
        nextCursor = `${last.total_run_count}:${last.created_at}`
      } else if (sort === "most-favorited") {
        nextCursor = `${last.favorite_count}:${last.created_at}`
      } else {
        nextCursor = last.created_at as string
      }
    }

    reply.header("Cache-Control", "public, max-age=30, stale-while-revalidate=86400")
    return reply.send({
      data: items.map((r: unknown) => toBrowseCard(r as Record<string, unknown>)),
      nextCursor,
    })
  })

  // GET /v1/apps/by-slug/:slug/latest-version — Check latest version of a published app/component
  app.get("/v1/apps/by-slug/:slug/latest-version", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })

    const { slug } = req.params as { slug: string }
    const { data } = await supabase
      .from("published_apps")
      .select("id, version")
      .eq("slug", slug)
      .eq("is_active", true)
      .is("deleted_at", null)
      .order("version", { ascending: false })
      .limit(1)
      .single()

    if (!data) return reply.status(404).send({ error: "Component not found" })
    return { latestVersion: data.version, latestVersionId: data.id }
  })

  // POST /v1/apps/favorite — Toggle favorite
  app.post("/v1/apps/favorite", { preHandler: requireAppScope("workflows:write") }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })

    const parsed = z.object({ appId: z.string().uuid() }).safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() })
    }

    const { appId } = parsed.data

    // Check if already favorited
    const { data: existing } = await supabase
      .from("app_favorites")
      .select("id")
      .eq("user_id", userId)
      .eq("app_id", appId)
      .maybeSingle()

    if (existing) {
      // Remove favorite
      await supabase.from("app_favorites").delete().eq("id", existing.id)
      return reply.send({ favorited: false })
    }

    // Add favorite
    const { error } = await supabase
      .from("app_favorites")
      .insert({ user_id: userId, app_id: appId })

    if (error) {
      return sendInternalError(reply, req, error, "Failed to favorite app")
    }

    return reply.send({ favorited: true })
  })

  // GET /v1/apps/favorites — Get user's favorited app IDs
  app.get("/v1/apps/favorites", { preHandler: requireAnyAppScope(APP_READ_SCOPES) }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })

    const { data, error } = await supabase
      .from("app_favorites")
      .select("app_id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })

    if (error) {
      return sendInternalError(reply, req, error, "Failed to fetch favorites")
    }

    return reply.send({ data: (data ?? []).map((f: { app_id: string }) => f.app_id) })
  })

  // POST /v1/apps/publish — Publish a workflow as an app
  app.post("/v1/apps/publish", { preHandler: requireAppScope("workflows:write") }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })

    const parsed = publishBodySchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() })
    }

    const {
      workflowId, name, description, slug: providedSlug, iconUrl, thumbnailNodeId,
      category, outputTypes, tags, previewMediaUrl, previewMediaType, supportsRemix, isListed,
      publishType: rawPublishType, componentMetadata,
    } = parsed.data

    const publishType = rawPublishType ?? "app"

    // Validate component metadata when publishing as a component
    if (publishType === "component") {
      if (!componentMetadata) {
        return reply.status(400).send({ error: { code: "bad_request", message: "componentMetadata is required for component publish type" } })
      }

      // Server-side dedup: remove duplicate outputs (by id) and settings (by nodeId:field)
      const seenOutputIds = new Set<string>()
      componentMetadata.outputs = componentMetadata.outputs.filter((o) => {
        if (seenOutputIds.has(o.id)) return false
        seenOutputIds.add(o.id)
        return true
      })
      const seenSettingKeys = new Set<string>()
      componentMetadata.exposedSettings = componentMetadata.exposedSettings.filter((s) => {
        const k = `${s.nodeId}:${s.field}`
        if (seenSettingKeys.has(k)) return false
        seenSettingKeys.add(k)
        return true
      })

      // Exactly one output must have mediaPreview: true
      const previewOutputs = componentMetadata.outputs.filter((o) => o.mediaPreview)
      if (previewOutputs.length !== 1) {
        return reply.status(400).send({ error: { code: "bad_request", message: "Exactly one output must have mediaPreview: true" } })
      }
    }

    // Publishing is a DISCLOSURE decision, not an edit — it puts a snapshot of
    // this work in front of strangers — so it takes `own`, the same bar as
    // changing who a workflow is visible to. A workspace editor may help with
    // the class's work and does not get to publish it.
    const { data: workflow, error: wfError } = await supabase
      // tenant-scope-ignore: authorization follows immediately, below.
      .from("workflows")
      .select("id, user_id, workspace_id, visibility, nodes, edges, settings")
      .eq("id", workflowId)
      .maybeSingle()

    if (wfError || !workflow) {
      return reply.status(404).send({ error: { code: "not_found", message: "Workflow not found" } })
    }
    // 403 rather than 404 for an insufficient level, because that is what this
    // route has always answered here (§9's "match what it does") — the
    // existence of the id is already disclosed to anyone who reaches this.
    const access = await workflowAccessFromRow(userId, toAccessRow(workflow as unknown as Record<string, unknown>))
    if (!accessAtLeast(access, "own")) {
      return reply.status(403).send({ error: { code: "forbidden", message: "Not your workflow" } })
    }
    // `own` is the LEVEL bar; authorship is a separate one, and both are
    // needed. A platform admin resolves to `own` on every workflow in the
    // database (that is decision 1 of the access rule, and it is deliberate),
    // which would let one publish a stranger's private work under their own
    // creator id. Publishing is the one act where being able to reach the
    // work is not the question — having made it is.
    if (workflow.user_id !== userId) {
      return reply.status(403).send({ error: { code: "forbidden", message: "Not your workflow" } })
    }
    // What is published is run by its USERS, so it must be runnable by them —
    // asked as the users' view even when the publisher is an admin who can run
    // the node themselves (lib/surface-deny.ts :: findUnpublishableNodeTypes).
    const unpublishable = findUnpublishableNodeTypes(workflow.nodes as ReadonlyArray<{ type?: unknown }> | undefined)
    if (unpublishable.length > 0) {
      return reply.status(400).send({
        error: { code: "node_not_available", message: unpublishableNodesMessage(unpublishable) },
      })
    }

    // A component runs inside its caller's run, with no Render final path: one
    // that holds a Preview render is refused here, permanently (the
    // orchestrator also refuses the inner run of a version published before
    // this check).
    if (publishType === "component") {
      const componentNodes = (workflow.nodes ?? []) as SimpleNode[]
      const previews = previewRendersIn(componentNodes, ((workflow as { edges?: unknown }).edges ?? []) as SimpleEdge[])
      if (previews.length > 0) {
        return reply.status(400).send({
          error: { code: PREVIEW_RENDER_NESTED, message: previewRefusalMessage("componentPublish", previewHoldKindOf(previews, componentNodes)) },
        })
      }
    }

    // Validate component handles and exposed settings against snapshot nodes
    if (publishType === "component" && componentMetadata) {
      const snapshotNodes = (workflow.nodes || []) as Array<Record<string, unknown>>
      const nodeIds = new Set(snapshotNodes.map((n) => n.id as string))
      const nodeById = new Map(snapshotNodes.map((n) => [n.id as string, n] as const))

      const validateHandle = (label: "Input" | "Output", handleId: string): { ok: true } | { ok: false; message: string } => {
        const { nodeId, portId } = parseHandleId(handleId)
        if (!nodeIds.has(nodeId)) {
          return { ok: false, message: `${label} handle references unknown node: ${nodeId}` }
        }
        if (portId) {
          // Compound id — must point at a real port on a sub-workflow node.
          const node = nodeById.get(nodeId)!
          const type = node.type as string | undefined
          if (label === "Input" && type !== "sub-workflow-input") {
            return { ok: false, message: `Input handle ${handleId} expects a sub-workflow-input node, got ${type ?? "unknown"}` }
          }
          if (label === "Output" && type !== "sub-workflow-output") {
            return { ok: false, message: `Output handle ${handleId} expects a sub-workflow-output node, got ${type ?? "unknown"}` }
          }
          const ports = ((node.data as Record<string, unknown> | undefined)?.ports as Array<{ id?: string }> | undefined) ?? []
          if (!ports.some((p) => p.id === portId)) {
            return { ok: false, message: `${label} handle references unknown port: ${nodeId}::${portId}` }
          }
        }
        return { ok: true }
      }

      for (const input of componentMetadata.inputs) {
        const v = validateHandle("Input", input.id)
        if (!v.ok) return reply.status(400).send({ error: { code: "bad_request", message: v.message } })
      }
      for (const output of componentMetadata.outputs) {
        const v = validateHandle("Output", output.id)
        if (!v.ok) return reply.status(400).send({ error: { code: "bad_request", message: v.message } })
      }

      // Validate exposed setting nodeIds reference real nodes
      for (const setting of componentMetadata.exposedSettings) {
        if (!nodeIds.has(setting.nodeId)) {
          return reply.status(400).send({ error: { code: "bad_request", message: `Exposed setting references unknown node: ${setting.nodeId}` } })
        }
      }
    }

    // Estimate credits. The snapshot keeps the canvas's results, so their saved
    // ids are resolved first (canvas-result-ids.ts): a published version is
    // immutable and is never resolved again on an app open.
    const nodes = await resolveCanvasResultIds(workflow.nodes || [], workflow.user_id, { settings: workflow.settings })
    const edges = workflow.edges || []

    // A published app runs this snapshot for strangers: every Webhook Output
    // that sends with a stored credential must be locked to its address first
    // (plan D3). The credentials are the workflow OWNER's, which publishing
    // already requires the caller to be.
    const unboundUses = await unboundCredentialUsesFor(
      nodes as Array<{ id: string; type?: string; data?: Record<string, unknown> }>,
      userId,
      edges as Array<{ target?: unknown; targetHandle?: unknown }>,
    )
    if (unboundUses.length > 0) return sendCredentialUnbound(reply, unboundUses)

    // The listed price is never the run estimate the preview stop rule
    // shortens (decided 2026-10-05). It is the whole graph at Preview with
    // the creator's fee, plus each Render final without it (decided
    // 2026-10-06; a component's final part is 0): the listing estimator's two
    // parts, priced below once the fee is known. It is computed BEFORE any app
    // user's input exists, so every exposed text input reaches the estimator
    // with its character limit (or none): an exposed speech text is priced at
    // that ceiling, never at the author's placeholder (decided 2026-10-06;
    // lib/exposed-text-caps.ts). Likewise an exposed recording is the app
    // user's, not the creator's sample: priced with no length (decided 2026-10-07).
    //
    // A runner reads this snapshot (ugc-composed-graph.ts, the one funnel): a UGC video's run state
    // (a kept creator, the last plan, clip tickets, takes, cards and Notes), everything made from the
    // video — a sub-workflow whose graph holds one among them — and every value that can flow into a
    // UGC Creator's photo input, read with the sub-workflows the graph references, never ship:
    // published UGC nodes, and the nodes made from them, render fresh for each runner, and "My photo"
    // is always the runner's own. The listing is priced on this snapshot, what its runners run: with
    // Keep off, a UGC video's script and creator are priced, at the length its runners get.
    // Read before anything is written (the version step below retires the live one): a referenced
    // graph that fails to read refuses the publish, retryably, instead of cutting a version from a
    // graph read in part.
    let published: UgcPublishedGraph<Record<string, unknown>>
    try {
      published = await ugcPublishedGraph(nodes as Array<Record<string, unknown>>, edges as Array<{ source?: string; target?: string; sourceHandle?: string | null; targetHandle?: string | null }>, workflow.user_id, { failOnError: true, settings: workflow.settings as Record<string, unknown> | null })
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to publish app")
    }
    // A stored reference task type no model the node runs lists never ships (withListedReferenceTaskTypes):
    // an app that exposes the model could otherwise switch it back on.
    const snapshotNodes = withListedReferenceTaskTypes(published.nodes)
    // A component's exposed setting on a node in that set defaults to what the node ships with, never
    // to a copy of the author's value.
    const shippedComponentMetadata = componentMetadata
      ? { ...componentMetadata, exposedSettings: componentMetadata.exposedSettings.map((s) => ({ ...s, defaultValue: published.shippedValue(s.nodeId, s.field, s.defaultValue) })) }
      : componentMetadata
    // Priced BEFORE anything is written (the version step below retires the live version and renames
    // its slug): a publish the listing refuses — a metered LLM model with no price (R49) — writes nothing.
    const speechTextCaps = exposedTextCaps(workflow.settings as Record<string, unknown> | null, snapshotNodes as EstimateNode[])
    const replaceableMediaNodeIds = exposedMediaNodeIds(workflow.settings as Record<string, unknown> | null, snapshotNodes as EstimateNode[])
    // A List the app user fills is listed per further item (decided 2026-10-07). A component's are those among its inputs.
    const exposedLists = publishType === "component"
      ? componentListInputIds(shippedComponentMetadata, snapshotNodes as EstimateNode[])
      : exposedListNodeIds(workflow.settings as Record<string, unknown> | null, snapshotNodes as EstimateNode[])
    // A range (decided 2026-10-14): "from" the saved settings, "up to" the most a
    // run can cost over the choices the app's user has (its exposed fields).
    let listingSplit: Awaited<ReturnType<typeof estimateWorkflowListingCredits>>
    try {
      listingSplit = await estimateWorkflowListingCredits(snapshotNodes as EstimateNode[], edges as EstimateEdge[], {
        publishType,
        speechTextCaps,
        replaceableMediaNodeIds,
        exposedListNodeIds: exposedLists,
        // A component's picture and text inputs are filled by the workflow that uses it: listed as given, and
        // in the "up to" as left out.
        ...(publishType === "component" ? { pictureInputNodeIds: componentPictureInputIds(shippedComponentMetadata), textInputNodeIds: componentTextInputIds(shippedComponentMetadata) } : {}),
        snapshotSettings: published.settings as Record<string, unknown> | null,
        // An app's choice its model's video route refuses is left out of the "up to", stored with the
        // version and refused on every run of it (lib/app-left-out-choice-refusal.ts). A component's and
        // the saved settings' refusal still refuses the publish.
        leaveOutRefusedChoices: publishType === "app",
        // Shown to everyone: a general user's run — several recordings only while Speaker Map is every
        // user's, an `auto` framing source as the even split while Speaker Frames is not (decided 2026-10-20).
        ...usecaseViewerForEveryone(snapshotNodes as EstimateNode[]),
      })
    } catch (err) {
      // A metered LLM model with no price (R49), or a UGC video whose estimate failed for the saved
      // settings or a choice: nothing is listed at a price its run would refuse, or as free.
      if (await replyIfListingRefused(reply, err)) return reply
      throw err
    }
    // No ceiling computed (none to compute): "up to" is the "from".
    const listingCeiling = listingSplit.ceiling ?? listingSplit

    // Compute version + deactivate old versions. Filter deleted rows so a
    // republish after deletion gets a fresh v1 and the deleted row's slug
    // stays intact (restore must yield the original slug).
    const { data: existingApps } = await supabase
      .from("published_apps")
      .select("id, version, slug, is_listed, monetization_enabled, monetization_flat_fee, monetization_percent")
      .eq("workflow_id", workflowId)
      .is("deleted_at", null)
      .order("version", { ascending: false })
      .limit(1)

    const prevVersion = existingApps && existingApps.length > 0 ? existingApps[0] : null
    const version = prevVersion ? prevVersion.version + 1 : 1

    // Reuse slug from previous version so the app URL stays stable across versions
    const inheritedSlug = prevVersion?.slug ?? null

    // Carry forward listing status from previous version if not explicitly set
    const prevWasListed = prevVersion?.is_listed ?? false
    const effectiveIsListed = isListed ?? prevWasListed

    // Inherit monetization from previous version, then user defaults, then zeros
    let inheritedMonetizationEnabled = false
    let inheritedMonetizationFlatFee = 0
    let inheritedMonetizationPercent = 0

    if (prevVersion) {
      inheritedMonetizationEnabled = prevVersion.monetization_enabled ?? false
      inheritedMonetizationFlatFee = prevVersion.monetization_flat_fee ?? 0
      inheritedMonetizationPercent = prevVersion.monetization_percent ?? 0
    } else {
      // Check user's global defaults
      const { data: profile } = await supabase
        .from("profiles")
        .select("default_monetization_flat_fee, default_monetization_percent")
        .eq("id", userId)
        .single()

      if (profile) {
        const hasFee = (profile.default_monetization_flat_fee ?? 0) > 0
        const hasPct = (profile.default_monetization_percent ?? 0) > 0
        inheritedMonetizationEnabled = hasFee || hasPct
        inheritedMonetizationFlatFee = profile.default_monetization_flat_fee ?? 0
        inheritedMonetizationPercent = profile.default_monetization_percent ?? 0
      }
    }

    // The fee's base is the preview part (the whole graph at Preview); the listed price adds each final, unmarked.
    // Each part is fixed plus per minute of the episode (decided 2026-10-07).
    const {
      base: baseEstimatedCredits,
      estimated: estimatedCredits,
      basePerMinute: basePerMinuteCredits,
      perMinute: perMinuteCredits,
      basePerItem: basePerItemCredits,
      perItem: perItemCredits,
    } = appListingPrice(listingSplit, {
      enabled: inheritedMonetizationEnabled,
      flatFee: inheritedMonetizationFlatFee,
      percent: inheritedMonetizationPercent,
    })
    // The "up to" columns, priced as the "from" (the fee on the preview part).
    const listingMaxColumns = appListingMaxColumns(listingCeiling, {
      enabled: inheritedMonetizationEnabled,
      flatFee: inheritedMonetizationFlatFee,
      percent: inheritedMonetizationPercent,
    })
    // A price the creator's fee lifts past what a listed price can be stored at is refused here, before
    // the version step below retires the live version (decided 2026-12-24): never a database error.
    const tooLarge = listedColumnsRefusal({
      base_estimated_credits: baseEstimatedCredits,
      estimated_credits: estimatedCredits,
      base_per_minute_credits: basePerMinuteCredits,
      per_minute_credits: perMinuteCredits,
      base_per_item_credits: basePerItemCredits,
      per_item_credits: perItemCredits,
      ...listingMaxColumns,
    })
    if (tooLarge) {
      await replyIfListingRefused(reply, tooLarge)
      return reply
    }

    // Auto-deactivate live previous versions and retire their slugs to free
    // the UNIQUE constraint. Deleted rows are skipped so their slugs stay
    // intact for restore.
    if (prevVersion) {
      const { data: allOldVersions } = await supabase
        .from("published_apps")
        .select("id, version, slug")
        .eq("workflow_id", workflowId)
        .eq("creator_id", userId)
        .is("deleted_at", null)

      if (allOldVersions) {
        // Independent per-row updates — run concurrently instead of awaiting
        // each network round-trip in sequence.
        await Promise.all(
          allOldVersions.map((old) =>
            supabase
              .from("published_apps")
              .update({
                is_active: false,
                is_listed: false,
                slug: `${old.slug}-v${old.version}`,
              })
              .eq("id", old.id),
          ),
        )
      }
    }


    // Auto-derive preview media from snapshot nodes if not provided. A preview the author chose — one
    // sent with the publish, or the thumbnail node they picked — ships as they chose it, their photo
    // or something made from it included; an automatic one is read from what ships, never from
    // anything publishing empties.
    const sentPreview = previewMediaUrl ?? null
    let effectivePreviewUrl = sentPreview
    let effectivePreviewType = sentPreview ? previewMediaType ?? null : null
    if (!effectivePreviewUrl) {
      const derived = derivePreviewMedia(
        nodes as Array<Record<string, unknown>>,
        thumbnailNodeId ?? null,
        snapshotNodes,
      )
      if (derived) {
        effectivePreviewUrl = derived.url
        effectivePreviewType = derived.type
      }
    }

    // Get creator display name
    const creatorDisplayName = await getCreatorDisplayName(userId)

    // Generate slug with collision retry
    // Reuse inherited slug if the custom slug base matches (or no custom slug given).
    // Otherwise generate a new slug from the custom slug base with a fresh random suffix.
    const sanitizedProvided = providedSlug ? sanitizeSlugBase(providedSlug) : null
    const canReuseInherited = inheritedSlug && (
      !sanitizedProvided || inheritedSlug === sanitizedProvided || inheritedSlug.startsWith(sanitizedProvided + "-")
    )

    const MAX_SLUG_RETRIES = 5
    let publishedApp: Record<string, unknown> | null = null
    let insertError: { code?: string; message?: string } | null = null

    for (let attempt = 0; attempt < MAX_SLUG_RETRIES; attempt++) {
      const slug = attempt === 0 && canReuseInherited
        ? inheritedSlug
        : generateSlug(attempt === 0 && providedSlug ? providedSlug : name)

      // The per-minute columns drop out until migration 483 reaches this database.
      // The "up to" columns drop out until migration 517 reaches this database.
      // The estimate flag drops out until migration 553 reaches this database.
      const result = await writeWithEstimateFlag("published_apps", {
          workflow_id: workflowId,
          creator_id: userId,
          name,
          description: description || null,
          slug,
          icon_url: iconUrl || null,
          version,
          snapshot_nodes: snapshotNodes,
          snapshot_edges: edges,
          // A character definition whose picture is tainted ships without it (the funnel). The choices the
          // listing left out are stored with it (or a stale set a remix carried is dropped).
          snapshot_settings: withLeftOutChoices(published.settings as Record<string, unknown> | null, listingSplit.leftOutChoices),
          base_estimated_credits: baseEstimatedCredits,
          estimated_credits: estimatedCredits,
          // The listed price holds a metered LLM estimate (shown `≈N`, Task 12 / R47).
          ...estimateFlagColumn(listingSplit),
          base_per_minute_credits: basePerMinuteCredits,
          per_minute_credits: perMinuteCredits,
          base_per_item_credits: basePerItemCredits,
          per_item_credits: perItemCredits,
          ...listingMaxColumns,
          monetization_enabled: inheritedMonetizationEnabled,
          monetization_flat_fee: inheritedMonetizationFlatFee,
          monetization_percent: inheritedMonetizationPercent,
          thumbnail_node_id: thumbnailNodeId ?? null,
          category: category ?? "other",
          output_types: outputTypes ?? [],
          tags: tags ?? [],
          preview_media_url: effectivePreviewUrl,
          preview_media_type: effectivePreviewType,
          supports_remix: supportsRemix ?? false,
          is_listed: effectiveIsListed,
          creator_display_name: creatorDisplayName,
          publish_type: publishType,
          component_metadata: publishType === "component" ? shippedComponentMetadata : null,
        }, (flagged) => writeWithMax("published_apps", flagged, (withMax) => writeWithPerMinute("published_apps", withMax, (row) => supabase.from("published_apps").insert(row).select().single())))

      if (!result.error) {
        publishedApp = result.data
        insertError = null
        break
      }

      // Unique constraint violation — retry with a new random suffix
      if (result.error.code === "23505") {
        insertError = result.error
        continue
      }

      insertError = result.error
      break
    }

    if (insertError || !publishedApp) {
      return sendInternalError(reply, req, insertError, "Failed to publish app")
    }

    // Invalidate app cache for this slug
    const publishedSlug = publishedApp.slug as string
    if (publishedSlug) invalidateAppCache(publishedSlug)

    // Update workflow with published_app_id
    await supabase
      .from("workflows")
      .update({ published_app_id: publishedApp.id })
      .eq("id", workflowId)

    return reply.send(toCamelCase(publishedApp))
  })

  // GET /v1/apps/mine — List creator's published apps
  app.get("/v1/apps/mine", { preHandler: requireAnyAppScope(APP_READ_SCOPES) }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })

    // Explicit column list (mirrors /browse) — excludes the heavy JSONB
    // snapshot columns (snapshot_nodes, snapshot_edges, snapshot_settings)
    // which the card mapper below never reads. Every field the mapper does
    // read is listed here; keep this in sync with the mapper at ~698.
    const mineCols =
      "id, workflow_id, creator_id, version, slug, name, description, icon_url, is_active, is_listed, is_embeddable, allowed_origins, estimated_credits, base_estimated_credits, monetization_enabled, monetization_flat_fee, monetization_percent, thumbnail_node_id, category, output_types, tags, preview_media_url, preview_media_type, supports_remix, creator_display_name, total_run_count, favorite_count, created_at, publish_type, component_metadata, deleted_at"

    // With the estimate flag (migration 553), unless it has not reached this database yet.
    const { data: apps, error } = await selectWithEstimateFlag<any[]>("published_apps", mineCols, (flagCols) => selectWithMax<any[]>("published_apps", flagCols, (maxCols) => selectWithPerMinute<any[]>("published_apps", maxCols, (columns) =>
      supabase
        .from("published_apps")
        .select(`${columns}, app_runs(count), workflows!workflow_id(project_id)`)
        .eq("creator_id", userId)
        .order("created_at", { ascending: false }),
    )))

    if (error) {
      return sendInternalError(reply, req, error, "Failed to fetch apps")
    }

    // Transform to camelCase + flatten count + extract projectId
    const result = (apps || []).map((app: any) => ({
      id: app.id,
      workflowId: app.workflow_id,
      projectId: app.workflows?.project_id ?? null,
      creatorId: app.creator_id,
      version: app.version,
      slug: app.slug,
      name: app.name,
      description: app.description,
      iconUrl: app.icon_url,
      isActive: app.is_active,
      isListed: app.is_listed,
      isEmbeddable: app.is_embeddable,
      allowedOrigins: app.allowed_origins,
      estimatedCredits: app.estimated_credits,
      // `true` when the listed price holds a metered LLM estimate (shown `≈N`), while metered pricing is on.
      ...listingEstimateFlag(app),
      baseEstimatedCredits: app.base_estimated_credits ?? 0,
      // The Render finals' part of the listed price, which the creator's fee never marks up.
      finalEstimatedCredits: storedListingFinalCredits(app),
      // Per minute of the episode (decided 2026-10-07): 0 when none.
      perMinuteCredits: perMinuteOf(app, "per_minute_credits"),
      basePerMinuteCredits: perMinuteOf(app, "base_per_minute_credits"),
      finalPerMinuteCredits: storedListingFinalPerMinute(app),
      perItemCredits: perMinuteOf(app, "per_item_credits"),
      basePerItemCredits: perMinuteOf(app, "base_per_item_credits"),
      finalPerItemCredits: storedListingFinalPerItem(app),
      monetizationEnabled: app.monetization_enabled ?? false,
      monetizationFlatFee: app.monetization_flat_fee ?? 0,
      monetizationPercent: app.monetization_percent ?? 0,
      thumbnailNodeId: app.thumbnail_node_id ?? null,
      category: app.category ?? "other",
      outputTypes: app.output_types ?? [],
      tags: app.tags ?? [],
      previewMediaUrl: app.preview_media_url ?? null,
      previewMediaType: app.preview_media_type ?? null,
      supportsRemix: app.supports_remix ?? false,
      creatorDisplayName: app.creator_display_name ?? null,
      totalRunCount: app.total_run_count ?? 0,
      favoriteCount: app.favorite_count ?? 0,
      createdAt: app.created_at,
      runCount: app.app_runs?.[0]?.count ?? 0,
      publishType: app.publish_type ?? "app",
      componentMetadata: app.component_metadata ?? null,
      deletedAt: app.deleted_at ?? null,
    }))

    return reply.send(result)
  })

  // GET /v1/apps/by-workflow/:workflowId — Get latest published app for a workflow (owner only)
  app.get("/v1/apps/by-workflow/:workflowId", { preHandler: requireAnyAppScope(APP_READ_SCOPES) }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })

    const { workflowId } = req.params as { workflowId: string }

    const { data: appRow, error } = await supabase
      .from("published_apps")
      .select("*")
      .eq("workflow_id", workflowId)
      .eq("creator_id", userId)
      .eq("is_active", true)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error) {
      return sendInternalError(reply, req, error, "Failed to fetch app")
    }
    if (!appRow) {
      return reply.status(404).send({ error: { code: "not_found", message: "No published app found" } })
    }

    return reply.send(toCamelCase(appRow as Record<string, unknown>))
  })

  // PATCH /v1/apps/:appId — Update app metadata
  app.patch("/v1/apps/:appId", { preHandler: requireAppScope("workflows:write") }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })

    const { appId } = req.params as { appId: string }

    const parsed = updateBodySchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() })
    }

    // Verify ownership (include monetization fields to avoid a second SELECT)
    const { data: existing, error: fetchError } = await selectWithMax<StoredAppListingMax & {
      id: string
      creator_id: string
      monetization_enabled: boolean | null
      monetization_flat_fee: number | null
      monetization_percent: number | null
      slug: string
      workflow_id: string
    }>("published_apps", "id, creator_id, base_estimated_credits, estimated_credits, monetization_enabled, monetization_flat_fee, monetization_percent, slug, workflow_id", (maxCols) =>
      selectWithPerMinute("published_apps", maxCols, (columns) =>
        supabase.from("published_apps").select(columns).eq("id", appId).single(),
      ),
    )

    if (fetchError || !existing) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }
    if (existing.creator_id !== userId) {
      return reply.status(403).send({ error: { code: "forbidden", message: "Not your app" } })
    }

    // Build update object from provided fields
    const updates: Record<string, any> = {}
    const body = parsed.data
    if (body.name !== undefined) updates.name = body.name
    if (body.description !== undefined) updates.description = body.description
    if (body.isActive !== undefined) updates.is_active = body.isActive
    if (body.isListed !== undefined) updates.is_listed = body.isListed
    if (body.isEmbeddable !== undefined) updates.is_embeddable = body.isEmbeddable
    if (body.allowedOrigins !== undefined) updates.allowed_origins = body.allowedOrigins
    if (body.maxRunsPerUserPerDay !== undefined) updates.max_runs_per_user_per_day = body.maxRunsPerUserPerDay
    if (body.thumbnailNodeId !== undefined) updates.thumbnail_node_id = body.thumbnailNodeId
    if (body.category !== undefined) updates.category = body.category
    if (body.outputTypes !== undefined) updates.output_types = body.outputTypes
    if (body.tags !== undefined) updates.tags = body.tags
    if (body.previewMediaUrl !== undefined) updates.preview_media_url = body.previewMediaUrl
    if (body.previewMediaType !== undefined) updates.preview_media_type = body.previewMediaType
    if (body.supportsRemix !== undefined) updates.supports_remix = body.supportsRemix
    if (body.monetizationEnabled !== undefined) updates.monetization_enabled = body.monetizationEnabled
    if (body.monetizationFlatFee !== undefined) updates.monetization_flat_fee = body.monetizationFlatFee
    if (body.monetizationPercent !== undefined) updates.monetization_percent = body.monetizationPercent

    // Recalculate estimated_credits when any monetization field changes
    const monetizationChanged = body.monetizationEnabled !== undefined || body.monetizationFlatFee !== undefined || body.monetizationPercent !== undefined
    if (monetizationChanged) {
      const enabled = body.monetizationEnabled ?? existing.monetization_enabled
      const flat = body.monetizationFlatFee ?? existing.monetization_flat_fee ?? 0
      const pct = body.monetizationPercent ?? existing.monetization_percent ?? 0

      // The fee applies to the preview run (the stored bases, fixed and per
      // minute); each Render final, held in the stored prices, stays unmarked
      // (decided 2026-10-06, per minute decided 2026-10-07).
      Object.assign(updates, relistedAppPrices(existing, { enabled: !!enabled, flatFee: flat, percent: pct }))
      // The "up to" columns are re-priced the same way (a row without them stays without).
      Object.assign(updates, relistedAppMaxPrices(existing, { enabled: !!enabled, flatFee: flat, percent: pct }))
      // A fee that lifts a listed price past what its column holds is refused before anything is
      // written, as a publish is (decided 2026-12-24).
      const tooLarge = listedColumnsRefusal({
        estimated_credits: updates.estimated_credits,
        base_per_minute_credits: updates.base_per_minute_credits,
        per_minute_credits: updates.per_minute_credits,
        base_per_item_credits: updates.base_per_item_credits,
        per_item_credits: updates.per_item_credits,
        base_max_estimated_credits: updates.base_max_estimated_credits,
        max_estimated_credits: updates.max_estimated_credits,
        base_max_per_minute_credits: updates.base_max_per_minute_credits,
        max_per_minute_credits: updates.max_per_minute_credits,
        base_max_per_item_credits: updates.base_max_per_item_credits,
        max_per_item_credits: updates.max_per_item_credits,
      })
      if (tooLarge) {
        await replyIfListingRefused(reply, tooLarge)
        return reply
      }

      invalidateAppCache(existing.slug)

      // Owner decision (2026-08-26, E2/P14): an organization's approval of a
      // paid app survives republishes and fixes but NOT a price rise —
      // raising the EFFECTIVE markup (fees count only while monetization is
      // enabled) clears every org approval for this workflow, forcing
      // re-approval. Revoke BEFORE applying the rise: a failed revoke blocks
      // the price change rather than trailing it, so approvals can never
      // outlive a cheaper price than the one they were given for.
      const oldEffFlat = existing.monetization_enabled ? (existing.monetization_flat_fee ?? 0) : 0
      const oldEffPct = existing.monetization_enabled ? (existing.monetization_percent ?? 0) : 0
      const newEffFlat = enabled ? flat : 0
      const newEffPct = enabled ? pct : 0
      if (newEffFlat > oldEffFlat || newEffPct > oldEffPct) {
        const { error: revokeError } = await supabase
          .from("organization_approved_apps")
          .delete()
          .eq("workflow_id", existing.workflow_id)
        // 42P01 = the table has not reached this database yet (352 applies on
        // the next promotion) — no approvals can exist there to outlive a rise.
        if (revokeError && revokeError.code !== "42P01") {
          return sendInternalError(reply, req, revokeError, "Failed to update app")
        }
      }
    }

    if (Object.keys(updates).length === 0) {
      return reply.status(400).send({ error: { code: "bad_request", message: "No fields to update" } })
    }

    const { data: updated, error: updateError } = await writeWithMax("published_apps", updates, (withMax) =>
      writeWithPerMinute("published_apps", withMax, (row) =>
        supabase.from("published_apps").update(row).eq("id", appId).select().single(),
      ),
    )

    if (updateError) {
      return sendInternalError(reply, req, updateError, "Failed to update app")
    }

    return reply.send(toCamelCase(updated as Record<string, unknown>))
  })

  // DELETE /v1/apps/:appId — Soft delete (set deleted_at + is_active = false)
  app.delete("/v1/apps/:appId", { preHandler: requireAppScope("workflows:write") }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })

    const { appId } = req.params as { appId: string }

    // Verify ownership
    const { data: existing, error: fetchError } = await supabase
      .from("published_apps")
      .select("id, creator_id")
      .eq("id", appId)
      .single()

    if (fetchError || !existing) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }
    if (existing.creator_id !== userId) {
      return reply.status(403).send({ error: { code: "forbidden", message: "Not your app" } })
    }

    const { error: updateError } = await supabase
      .from("published_apps")
      .update({
        deleted_at: new Date().toISOString(),
        is_active: false,
      })
      .eq("id", appId)

    if (updateError) {
      return sendInternalError(reply, req, updateError, "Failed to delete app")
    }

    return reply.send({ success: true })
  })

  // POST /v1/apps/:appId/restore — Clears deleted_at, leaves is_active=false
  // (no expiration; user must re-publish manually from the edit page).
  app.post("/v1/apps/:appId/restore", { preHandler: requireAppScope("workflows:write") }, async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })

    const { appId } = req.params as { appId: string }

    const { data: existing, error: fetchError } = await supabase
      .from("published_apps")
      .select("id, creator_id, deleted_at")
      .eq("id", appId)
      .single()

    if (fetchError || !existing) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }
    if (existing.creator_id !== userId) {
      return reply.status(403).send({ error: { code: "forbidden", message: "Not your app" } })
    }
    if (!existing.deleted_at) {
      return reply.status(404).send({ error: { code: "not_deleted", message: "App is not in a deleted state" } })
    }

    const { error: updateError } = await supabase
      .from("published_apps")
      .update({ deleted_at: null, is_active: false })
      .eq("id", appId)

    if (updateError) {
      return sendInternalError(reply, req, updateError, "Failed to restore app")
    }

    return reply.send({ success: true, restored: true })
  })
}
