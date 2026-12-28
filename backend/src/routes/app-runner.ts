import { executionOutcome } from "@nodaro/shared/workflow"
import { ugcSumPerNode } from "@nodaro/render-rules"
/**
 * App Runner routes — consumer-facing endpoints for running published apps.
 * GET    /v1/app/:slug          — Load published app (public, auth optional)
 * POST   /v1/app/:slug/run      — Run the app (auth required, runner pays)
 * GET    /v1/app/:slug/runs     — List runner's past runs
 * GET    /v1/app/:slug/runs/:runId  — Get run details
 * DELETE /v1/app/:slug/runs/:runId  — Delete run from history
 *
 * OAuth app tokens: every run route takes a scope (lib/app-run-scopes.ts);
 * the public loader does not.
 */

import { perMinuteOf, selectWithPerMinute } from "../lib/listing-per-minute-columns.js"
import { appFeeWorkspacePays } from "../lib/app-fee-payer.js"
import { appRunFeeCover, storedListingRange, storedListingRunPrice, type StoredAppListing } from "../lib/app-listing-price.js"
import { selectWithMax } from "../lib/listing-max-columns.js"
import { LISTING_ESTIMATE_FLAG_COLUMN, selectWithEstimateFlag } from "../lib/listing-estimate-flag-column.js"
import { refuseIfRunUnpriced } from "../lib/llm-unpriced-refusal.js"
import { previewReviewRefusal } from "../lib/preview-review-gate.js"
import { UGC_APP_PHOTO_REQUIRED, ugcRunMissesPhoto } from "../lib/ugc-app-run.js"
import { cloneRecordingsRefusal, cloneRunCheck, type CloneRunCheck } from "../lib/clone-app-run.js"
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify"
import { sendInternalError } from "../lib/http-errors.js"
import { ACTIVE_EXECUTION_STATUSES } from "../lib/request-helpers.js"
import { IN_FLIGHT_JOB_STATUSES } from "../lib/job-status.js"
import { z } from "zod"
import { supabase } from "../lib/supabase.js"
import { getRuntimeEnv } from "../lib/runtime-env.js"
import { isUserBlocked } from "../lib/access-blocks.js"
import { orchestrationQueue } from "../lib/orchestration-queue.js"
import { enqueueExecution } from "../lib/enqueue-execution.js"
import { checkPayerCanAfford, resolveWebSurfaceFlag } from "../middleware/credit-guard.js"
import { MIN_IDEMPOTENCY_KEY_LENGTH } from "../lib/dedup-fingerprint.js"
import { hasCredits, llmMeteredPricing } from "../lib/config.js"
import { editPlanPerMinuteActive } from "../lib/private-plugins/edit-plan-per-minute.js"
import { CreditsService, DEPLOYMENT_OUT_OF_CREDITS } from "../ee/billing/credits.js"
import { findRestrictedPickerValue, flattenItems, type PickerCardRestrictions } from "@nodaro/shared/apps"
import type { PresentationItem } from "@nodaro/shared/types"
import { canonicalVideoProvider, runningAllowedValues } from "@nodaro/shared/models"
import { executeAppRun, failUnstartedExecution, findStartedAppRun } from "../services/app-execution.js"
import { insertWithIdempotencyKey } from "../lib/idempotent-insert.js"
import { refuseIfLeftOutChoice } from "../lib/app-left-out-choice-refusal.js"
import { withAppRunSettings } from "../lib/app-setting-corrections.js"
import { refuseIfHiddenRouteChoice } from "../lib/route-choice-refusal.js"
import { appRunStamp } from "../lib/app-run-stamp.js"
import { appRunCreditsUsed } from "../lib/app-run-credits.js"
import { shouldRefuseDegradedRunFor, personalPayer } from "../lib/billing-context.js"
import { billingPairColumns } from "../lib/insert-job.js"
import { extractAppInputSchema, flatInputsToOverrides, mergeInputOverrides } from "../lib/mcp/extract-app-inputs.js"
import { describeLockedOverrides, findLockedOverrides } from "../lib/input-override-lock.js"
import { exposedVideoLinkNodeIds } from "../lib/exposed-text-caps.js"
import { importViaOf } from "../lib/import-via.js"
import { quickFieldRefusal } from "../lib/exposed-quick-field-check.js"
import { findUnitFieldOverrideRefusals, unitFieldOverrideErrorBody } from "../lib/exposed-unit-field-check.js"
import { appReviewerPresent } from "../lib/app-reviewer.js"
import { appRunViewStates } from "../lib/app-run-states.js"
import { withoutProviderNames } from "../lib/provider-names.js"
import { walletRefusalFields, walletRefusalOfFailedStates } from "../lib/reserve-errors.js"
import { appRunFinalChain, finalExecutionIdOf, loadAppRunFinals, selectWithFinalExecution, type AppRunFinal } from "../lib/app-run-final-column.js"
import { PREVIEW_RENDER_NESTED } from "@nodaro/shared/nodes"
import { clientRunUpdates, executionBelongsToRun } from "../lib/app-run-ownership.js"
import { requireAnyAppScope, requireAppScope } from "../lib/scope-prehandler.js"
import { APP_RUN_READ_SCOPES } from "../lib/app-run-scopes.js"
import { APP_NOT_FOUND, publishedAppRunWithheld, publishedAppSlugWithheld } from "../lib/published-app-access.js"
import { surfaceAllowsPublicOutputs } from "../lib/surface-profile.js"

// In-memory cache for published app data (30min TTL — explicit invalidation on publish)
const APP_CACHE_TTL_MS = 30 * 60_000
const appCache = new Map<string, { data: unknown; expiry: number }>()

/** Invalidate cached app data when a new version is published */
export function invalidateAppCache(slug: string): void {
  appCache.delete(slug)
}

const slugParams = z.object({
  slug: z.string().min(1),
})

const slugRunParams = z.object({
  slug: z.string().min(1),
  runId: z.string().uuid(),
})

const runBody = z.object({
  inputOverrides: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  // Flat input map ({ key: value }) used by the SDK/CLI (`client.apps.run(slug, { inputs })`)
  // and the documented public API. Translated to nested `inputOverrides` at run time
  // (same as the MCP run_app tool). Without this the flat map was stripped by Zod and the
  // app ran with all default values — every SDK/CLI input silently ignored.
  inputs: z.record(z.string(), z.unknown()).optional(),
  runId: z.string().uuid().optional(),
  version: z.coerce.number().int().min(1).optional(),
  headless: z.boolean().optional(),
  /** The app runner's mark (`"app"`): a person is there to review a Preview (lib/app-reviewer.ts). */
  reviewer: z.string().max(32).optional(),
})

const createRunBody = z.object({
  inputValues: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  version: z.coerce.number().int().min(1).optional(),
})

// The run PATCH: a client's only write to its run. Unknown keys — every
// server-owned field (execution_id, app_id, status, credits, …) — are dropped,
// and the UPDATE is built from APP_RUN_CLIENT_WRITABLE_FIELDS.
const updateRunBody = z.object({
  inputValues: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  name: z.string().max(100).nullable().optional(),
  hiddenNodes: z.array(z.string()).optional(),
  nodeStates: z.record(z.string(), z.unknown()).optional(),
})

const runsQuery = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  archived: z.coerce.boolean().optional().default(false),
})

const appQuery = z.object({
  version: z.coerce.number().int().min(1).optional(),
})

// ---------------------------------------------------------------------------
// Shared helpers — resolve slug → workflow_id → version(s)
// No is_active filter: runs and app data remain visible even when deactivated.
// ---------------------------------------------------------------------------

/**
 * A run's final as the run views carry it (its states are merged into
 * `nodeStates`). A failed final that a deployment's external wallet declined
 * also carries what the wallet said (`walletRefusal`, read from the final's
 * own node states), so a reopened run says it as the run that was watched
 * did; any other final has no such key.
 */
function finalView(final: AppRunFinal | undefined): Record<string, unknown> | null {
  if (!final) return null
  const walletRefusal = final.status === "failed" ? walletRefusalOfFailedStates(final.nodeStates) : undefined
  return {
    id: final.id,
    status: final.status,
    completedNodes: final.completedNodes,
    totalNodes: final.totalNodes,
    // Without the provider's names where the deployment hides them (lib/provider-names.ts).
    errorMessage: withoutProviderNames(final.errorMessage),
    completedAt: final.completedAt,
    creditsUsed: final.creditsUsed,
    ...(walletRefusal ? { walletRefusal: walletRefusalFields(walletRefusal) } : {}),
  }
}

/**
 * Validate the submitted values of the app's exposed fields: a restricted
 * field's value must be one of its `allowedValues` (an unrestricted field derived
 * from a quick-strip control with a fixed list, one of that list's values); a
 * node unit's app field, exposed or not, one its manifest declares; a text input's value may
 * not exceed its `maxLength` (decided 2026-10-06 — the limit caps the price
 * the app is advertised at, so it must hold when the app runs); a picker
 * card's value must be within its allowed list (cardMeta). Returns the
 * refusal, or null. The limits are read through the ONE input classifier
 * (`extractAppInputSchema`, the pass `get_app_inputs` serves), so a limit on a
 * `field` item and one on a Text node exposed whole are held the same way.
 */
function validateExposedInputs(
  snapshotSettings: Record<string, unknown> | null | undefined,
  inputValues: Record<string, Record<string, unknown>> | undefined,
  snapshotNodes: ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }> | null | undefined,
): { code: "validation_error" | "input_too_long"; message: string } | null {
  // A node unit's app fields (unit.json appFields) are held to their declaration on EVERY key the request
  // sets — exposed by the app or not, null included — before anything else (lib/exposed-unit-field-check.ts;
  // the orchestrator's merge refuses too). Only unit nodes that declare app fields are read.
  const unitRefusals = findUnitFieldOverrideRefusals(snapshotNodes, inputValues)
  if (unitRefusals.length > 0) return unitFieldOverrideErrorBody(unitRefusals)
  const presSettings = (snapshotSettings ?? {} as Record<string, unknown>).presentationSettings as Record<string, unknown> | undefined
  if (!presSettings || !inputValues) return null
  if (presSettings.inputItems) {
    const items = flattenItems(presSettings.inputItems as PresentationItem[])
    const nodeTypeById = new Map((snapshotNodes ?? []).map((n) => [n.id, n.type]))
    for (const fieldItem of items.filter((item): item is Extract<PresentationItem, { type: "field" }> => item.type === "field")) {
      const submitted = inputValues[fieldItem.nodeId]?.[fieldItem.field]
      // null clears the field (mergeNodeInputOverrides drops the key): it is not a value to check.
      if (submitted === undefined || submitted === null) continue
      // A retired video model (RETIRED_VIDEO_PROVIDERS) is read as the model it runs as on both sides:
      // an app restricted to it accepts that model, and a run naming it is checked as that model.
      const allowed = runningAllowedValues(fieldItem.field, fieldItem.allowedValues)
      const asRun = fieldItem.field === "provider" ? canonicalVideoProvider(submitted) : submitted
      if (allowed && !allowed.includes(asRun as string | number | boolean)) {
        return { code: "validation_error", message: `Invalid value for ${fieldItem.field}: ${submitted}. Allowed: ${allowed.join(", ")}` }
      }
      // A field derived from the node's quick-strip control with a fixed list (or a custom range) is held to it.
      const quickRefusal = fieldItem.allowedValues ? null : quickFieldRefusal(nodeTypeById.get(fieldItem.nodeId), fieldItem.field, submitted)
      if (quickRefusal) return { code: "validation_error", message: quickRefusal }
    }
    if (items.some((item) => (item.type === "field" || item.type === "node") && item.maxLength !== undefined)) {
      const { fields, keyMap } = extractAppInputSchema({ snapshotSettings, snapshotNodes: snapshotNodes ?? null })
      for (const field of fields) {
        const target = keyMap[field.key]
        if (!target || field.type !== "text" || field.maxLength === undefined) continue
        const submitted = inputValues[target.nodeId]?.[target.fieldKey]
        if (typeof submitted === "string" && submitted.length > field.maxLength) {
          return { code: "input_too_long", message: `The ${target.fieldKey} input takes at most ${field.maxLength} characters (${submitted.length} given).` }
        }
      }
    }
  }
  // Picker cards keep their allowed values in cardMeta (per field for a
  // multi-dimension picker), not on an input item.
  const pickerRefusal = findRestrictedPickerValue({
    cardMeta: presSettings.cardMeta as Record<string, PickerCardRestrictions | undefined> | undefined,
    nodes: snapshotNodes ?? [],
    inputValues,
  })
  return pickerRefusal ? { code: "validation_error", message: pickerRefusal } : null
}

/**
 * An app run's refusal for want of balance: `sentence` worded with the payer's
 * balance — or, where a deployment pays for its users, the deployment's own
 * words and no figure: its pool is the operator's, never told to the runner.
 * The balance check does not hand that pool out (`payerPool`), and the
 * request's payer is asked as well, as every other refusal answers it.
 */
function appRunShortfall(
  cover: { readonly ok: false; readonly balance: number } | { readonly ok: false; readonly payerPool: true },
  payer: { readonly payer: string } | undefined,
  sentence: (balance: number) => string,
): { error: { code: "insufficient_credits"; message: string } } {
  const message = "payerPool" in cover || payer?.payer === "deployment" ? DEPLOYMENT_OUT_OF_CREDITS : sentence(cover.balance)
  return { error: { code: "insufficient_credits", message } }
}

async function resolveSlug(slug: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("published_apps")
    .select("workflow_id")
    .eq("slug", slug)
    .is("deleted_at", null)
    .limit(1)
    .single()
  return error || !data ? null : (data.workflow_id as string)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadAppVersion(
  workflowId: string,
  columns: string,
  version?: number,
): Promise<any | null> {
  let query = supabase
    .from("published_apps")
    .select(columns)
    .eq("workflow_id", workflowId)
    .is("deleted_at", null)

  if (version) {
    query = query.eq("version", version)
  } else {
    query = query.order("version", { ascending: false }).limit(1)
  }

  const { data, error } = await query.single()
  return error || !data ? null : data
}

/**
 * Answer a request whose Idempotency-Key already started an app run with that
 * run, as the keyed insert would (202, `deduped: true`). False when there is
 * none (or no key): the request goes on. Looked up ahead of the checks whose
 * answer that run has itself changed — the app's daily limit, the runner's
 * balance — and again before one of them refuses, for a run the request's
 * other copy started in between.
 */
async function replyWithStartedAppRun(req: FastifyRequest, reply: FastifyReply, userId: string, idempotencyKey: string | undefined): Promise<boolean> {
  if (!idempotencyKey) return false
  let started: Awaited<ReturnType<typeof findStartedAppRun>>
  try {
    started = await findStartedAppRun(userId, idempotencyKey)
  } catch (err) {
    sendInternalError(reply, req, err, "Failed to create app run")
    return true
  }
  if (!started) return false
  reply.header("X-Dedup-Hit", "1").status(202).send({ executionId: started.executionId, runId: started.appRunId, status: "pending", deduped: true })
  return true
}

export async function appRunnerRoutes(app: FastifyInstance) {
  // P14: a DEGRADED resolve on a WORKSPACE-HOMED (or unreadable-home)
  // underlying workflow refuses rather than silently billing the runner's
  // pocket for class-published work — through the ONE fail-closed probe.
  // Retryable.
  async function refuseDegradedAppRun(req: FastifyRequest, reply: FastifyReply, workflowId: string): Promise<boolean> {
    if (!req.billingContext) return false
    if (!(await shouldRefuseDegradedRunFor(req.billingContext, workflowId))) return false
    await reply.status(503).send({
      error: { code: "billing_unavailable", message: "Billing is temporarily unavailable for workspace runs. Try again shortly." },
    })
    return true
  }

  // Does this server charge Edit Plan per started minute (review round F1,
  // decided 2026-10-07)? The runner and the embed price Edit Plan from it: they
  // sit outside the signed-in dashboard, the only place that asks the
  // capabilities route, and an embed viewer may have no user to ask it with.
  // Read per request, never frozen into the cached body.
  async function withEditPlanPerMinute(data: unknown): Promise<Record<string, unknown>> {
    return withListingEstimateGate({ ...(data as Record<string, unknown>), editPlanPerMinute: await editPlanPerMinuteActive() })
  }

  /**
   * The listing's estimate flag is served only while metered pricing is on
   * (Task 12 / R47) — read at send time, so a cached answer follows the
   * rollback switch: under it no figure is an estimate.
   */
  function withListingEstimateGate(data: Record<string, unknown>): Record<string, unknown> {
    if (data.estimatedCreditsIsEstimate !== true || llmMeteredPricing()) return data
    const { estimatedCreditsIsEstimate: _hidden, ...rest } = data
    return rest
  }

  // --- Load published app (public, auth optional for personalization) ---
  app.get("/v1/app/:slug", async (req, reply) => {
    const parsed = slugParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid app slug" },
      })
    }

    const queryParsed = appQuery.safeParse(req.query)
    const requestedVersion = queryParsed.success ? queryParsed.data.version : undefined

    const { slug } = parsed.data
    const cacheKey = requestedVersion ? `${slug}:v${requestedVersion}` : slug

    // A deployment that does not allow public work (`outputs.allowPublic:
    // false`) serves an app's page to its creator alone (an admin keeps a
    // preview, as on a template's page): anyone else gets the answer of an app
    // that does not exist. Asked before the in-memory cache, which holds one
    // answer for every caller; and the creator's answer is never stored by a
    // shared cache. With public work allowed, nothing here changes.
    if (await publishedAppSlugWithheld(slug, req.userId, { adminPreview: true })) {
      return reply.status(404).send(APP_NOT_FOUND)
    }
    const setPageCacheHeaders = () =>
      surfaceAllowsPublicOutputs()
        ? reply.header("Cache-Control", "public, max-age=10, s-maxage=10, stale-while-revalidate=86400")
        : reply.header("Cache-Control", "private, no-store").header("Vary", "Authorization")

    // Check in-memory cache
    const cached = appCache.get(cacheKey)
    if (cached && Date.now() < cached.expiry) {
      setPageCacheHeaders()
      return reply.send(await withEditPlanPerMinute(cached.data))
    }

    // Step 1: resolve slug → workflow_id
    const workflowId = await resolveSlug(slug)
    if (!workflowId) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }

    // Step 2: load all versions by workflow_id (slug is unique per row, workflow_id spans versions)
    // With the per-minute price, unless its column has not reached this database yet.
    // And the listed "up to" (decided 2026-10-14), unless migration 517 has not reached it yet.
    // And the estimate flag (migration 553), unless it has not reached it yet.
    const { data: allVersionRows } = await selectWithEstimateFlag<Record<string, unknown>[]>(
      "published_apps",
      "id, name, description, icon_url, version, snapshot_nodes, snapshot_edges, snapshot_settings, estimated_credits, base_estimated_credits, creator_id, max_runs_per_user_per_day, thumbnail_node_id, supports_remix, created_at, workflow_id, monetization_enabled, monetization_flat_fee, monetization_percent",
      (flagCols) => selectWithMax<Record<string, unknown>[]>(
      "published_apps",
      flagCols,
      (maxCols) => selectWithPerMinute<Record<string, unknown>[]>(
        "published_apps",
        maxCols,
        (columns) =>
          supabase
            .from("published_apps")
            .select(columns)
            .eq("workflow_id", workflowId)
            .is("deleted_at", null)
            .order("version", { ascending: false }),
        // Both per-minute columns: the run's own pair below reads the fee's base.
        "all",
      ),
      "listed",
    ))

    if (!allVersionRows || allVersionRows.length === 0) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }

    // Pick the requested version or latest
    const appRow = requestedVersion
      ? allVersionRows.find((v) => v.version === requestedVersion)
      : allVersionRows[0]

    if (!appRow) {
      return reply.status(404).send({
        error: { code: "not_found", message: `Version ${requestedVersion} not found` },
      })
    }

    const versions = allVersionRows.map((v) => ({
      version: v.version as number,
      id: v.id as string,
      createdAt: v.created_at as string,
    }))

    const runPrice = storedListingRunPrice(appRow as StoredAppListing)
    const responseData = {
      id: appRow.id,
      name: appRow.name,
      description: appRow.description,
      iconUrl: appRow.icon_url,
      version: appRow.version,
      snapshotNodes: appRow.snapshot_nodes,
      snapshotEdges: appRow.snapshot_edges,
      snapshotSettings: appRow.snapshot_settings,
      estimatedCredits: appRow.estimated_credits,
      // Per minute of the episode (decided 2026-10-07): 0 when the price does not follow a recording's length.
      perMinuteCredits: perMinuteOf(appRow, "per_minute_credits"),
      // The app run alone (review round F4): the listing less its Render final
      // part, which is run and charged separately. The Run button's listing.
      runEstimatedCredits: runPrice.fixed,
      runPerMinuteCredits: runPrice.perMinute,
      // Per item beyond the saved count of a List the app user fills (decided
      // 2026-10-07), or per line of a text of theirs that fills one: the listed
      // figure and the run's part of it; 0 when none.
      perItemCredits: perMinuteOf(appRow, "per_item_credits"),
      runPerItemCredits: runPrice.perItem,
      // "Up to" (decided 2026-10-14): present only when a choice the app's user has can cost more.
      ...storedListingRange(appRow),
      // Stored as the row says; served only while metered pricing is on (`withListingEstimateGate`).
      ...(appRow[LISTING_ESTIMATE_FLAG_COLUMN] === true ? { estimatedCreditsIsEstimate: true } : {}),
      creatorId: appRow.creator_id,
      maxRunsPerUserPerDay: appRow.max_runs_per_user_per_day,
      thumbnailNodeId: appRow.thumbnail_node_id ?? null,
      supportsRemix: appRow.supports_remix ?? false,
      createdAt: appRow.created_at,
      workflowId: appRow.workflow_id,
      monetizationEnabled: appRow.monetization_enabled ?? false,
      monetizationFlatFee: appRow.monetization_flat_fee ?? 0,
      monetizationPercent: appRow.monetization_percent ?? 0,
      versions,
    }

    // Cache the response
    appCache.set(cacheKey, { data: responseData, expiry: Date.now() + APP_CACHE_TTL_MS })
    // Evict stale entries periodically
    if (appCache.size > 1000) {
      const now = Date.now()
      for (const [k, v] of appCache) {
        if (now >= v.expiry) appCache.delete(k)
      }
    }

    setPageCacheHeaders()
    return reply.send(await withEditPlanPerMinute(responseData))
  })

  // --- Run the app (auth required, runner pays) ---
  // Spend-surface threading (D1 v2): captured at creation, rides the payload.
  app.post("/v1/app/:slug/run", { config: { slowRoute: true }, preHandler: requireAppScope("workflows:execute") }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = slugParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid app slug" },
      })
    }

    const bodyParsed = runBody.safeParse(req.body ?? {})
    if (!bodyParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid request body" },
      })
    }

    const { slug } = paramsParsed.data
    const { inputOverrides: nestedOverrides, inputs: flatInputs, runId, version, headless, reviewer } = bodyParsed.data

    // Someone else's app is not run on a deployment that does not allow public
    // work: it answers as an app that does not exist (lib/published-app-access.ts).
    if (await publishedAppSlugWithheld(slug, req.userId)) {
      return reply.status(404).send(APP_NOT_FOUND)
    }

    const workflowId = await resolveSlug(slug)
    if (!workflowId) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }

    const appRow = await loadAppVersion(workflowId, "id, workflow_id, creator_id, max_runs_per_user_per_day, snapshot_nodes, snapshot_edges, snapshot_settings, publish_type, monetization_enabled, monetization_flat_fee, monetization_percent, base_estimated_credits", version)
    if (!appRow) {
      return reply.status(404).send({
        error: { code: "not_found", message: version ? `Version ${version} not found` : "App not found" },
      })
    }
    // A blocked creator's app answers like a missing one. The orchestrator
    // refuses its runs anyway (lib/access-blocks.ts); this says so before a
    // run row is ever made.
    if (await isUserBlocked((appRow.creator_id as string | null) ?? null)) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }

    // The client's retry token (the `idempotency-key` header, ≥ 8 chars; the
    // SDK, the CLI and the MCP verbs send one): one call is one run. Read here,
    // ahead of the daily limit and the balance checks: the run a first copy
    // started counts against both, and its repeat must be answered with it,
    // never refused for it.
    const runnerId = req.userId
    const headerKeyRaw = req.headers["idempotency-key"]
    const headerKey = typeof headerKeyRaw === "string" ? headerKeyRaw.trim() : ""
    const idempotencyKey = headerKey.length >= MIN_IDEMPOTENCY_KEY_LENGTH ? headerKey : undefined
    if (await replyWithStartedAppRun(req, reply, runnerId, idempotencyKey)) return reply
    /** Refuse the run, unless this very request's other copy has started it since. */
    const refuseRun = async (status: number, body: unknown): Promise<FastifyReply> => {
      if (await replyWithStartedAppRun(req, reply, runnerId, idempotencyKey)) return reply
      return reply.status(status).send(body)
    }

    // Resolve the inputs the run will use. The flat SDK/CLI `inputs` map is translated
    // → nested overrides via the app's snapshot schema (same path the MCP run_app tool
    // uses), then the explicit nested `inputOverrides` (editor / presentation UI, and
    // raw fields no app input exposes such as promptPrefix) are MERGED over it —
    // per node, per field, the nested side winning. The two are complementary: picking
    // one dropped the other, so `apps.run(slug, inputs, { inputOverrides })` silently
    // ran with default prompt text.
    const flatOverrides = flatInputs
      ? flatInputsToOverrides(
          flatInputs,
          extractAppInputSchema({
            snapshotSettings: appRow.snapshot_settings as Record<string, unknown> | null,
            snapshotNodes: appRow.snapshot_nodes as
              | Array<{ id: string; type?: string; data?: Record<string, unknown> }>
              | null,
          }).keyMap,
        )
      : undefined
    const sentOverrides = mergeInputOverrides(flatOverrides, nestedOverrides)

    // A stranger runs the creator's snapshot here, and the override map is the
    // stranger's: it may not re-point a Webhook Output, a publisher or a
    // scraper (issue #1555). The orchestrator's merge refuses too.
    const lockedOverrides = findLockedOverrides(
      (appRow.snapshot_nodes as ReadonlyArray<{ id: string; type?: string }> | null) ?? [],
      sentOverrides,
      // Only a Video URL node the app exposes may be pointed at the caller's link.
      exposedVideoLinkNodeIds(
        appRow.snapshot_settings as Record<string, unknown> | null,
        appRow.snapshot_nodes as ReadonlyArray<{ id?: string; type?: string }> | null,
      ),
    )
    if (lockedOverrides.length > 0) {
      return reply.status(400).send({
        error: { code: "locked_field", message: describeLockedOverrides(lockedOverrides) },
      })
    }

    // Validate the exposed fields' values (allowedValues, maxLength)
    const inputRefusal = validateExposedInputs(
      (appRow.snapshot_settings ?? {}) as Record<string, unknown>,
      sentOverrides,
      appRow.snapshot_nodes as ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }> | null,
    )
    if (inputRefusal) {
      return reply.status(400).send({ error: inputRefusal })
    }

    // Compute nodeIds if baked presentation settings target a specific route
    let nodeIds: string[] | undefined
    const snapshotSettings = (appRow.snapshot_settings ?? {}) as Record<string, unknown>
    const presSettings = snapshotSettings.presentationSettings as { runTarget?: string; selectedRouteId?: string } | undefined
    if (presSettings?.runTarget === "route" && presSettings?.selectedRouteId) {
      const { getRouteReachableNodeIds } = await import("@nodaro/shared/workflow")
      const nodes = (appRow.snapshot_nodes ?? []) as Array<{ id: string; type?: string; data: Record<string, unknown> }>
      const edges = (appRow.snapshot_edges ?? []) as Array<{ source: string; target: string }>
      const reachable = getRouteReachableNodeIds(nodes, edges, presSettings.selectedRouteId)
      if (reachable.size > 0) {
        nodeIds = [...reachable]
      }
      // If empty (stale routeId in snapshot), fall through → runs entire workflow
    }

    // A length, a size or a shape the app was saved with and does not offer moves to one it does, as on the
    // app's own page (lib/app-setting-corrections.ts), before the run is checked, held and made. What the
    // caller sent was answered above and never moves. A component has no such page.
    const inputOverrides = appRow.publish_type === "component"
      ? sentOverrides
      : await withAppRunSettings(
          { nodes: appRow.snapshot_nodes ?? [], wires: appRow.snapshot_edges ?? [], settings: appRow.snapshot_settings, runNodeIds: nodeIds },
          sentOverrides,
        )

    // A choice this version left out at publish (its route refused it; the listed "up to" does not count
    // it): refused with the route's refusal, before anything is written (lib/app-left-out-choice-refusal.ts).
    if (refuseIfLeftOutChoice(reply, appRow, inputOverrides, "POST /v1/app/:slug/run")) return reply
    // A choice its model is not offered right now (the route that runs it exclusively cannot serve it,
    // lib/route-choice-refusal.ts): refused the same way, before anything is written or held.
    if (await refuseIfHiddenRouteChoice(reply, appRow, inputOverrides, "POST /v1/app/:slug/run")) return reply

    let cloneCheck: CloneRunCheck = { recordings: [] }
    // A UGC Creator set to "My photo" that the run gives no photo: refused before anything is written,
    // priced or spent (the creator would stop the run after the script was paid for; lib/ugc-app-run.ts).
    // Read over every graph the run executes: a creator in a sub-workflow, and a creator whose photo
    // comes from one (the run loads those graphs as published).
    {
      const appNodes = (appRow.snapshot_nodes ?? []) as ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }>
      if (
        await ugcRunMissesPhoto(
          appNodes,
          (appRow.snapshot_edges ?? []) as ReadonlyArray<{ source?: string; target?: string; targetHandle?: string | null }>,
          inputOverrides,
          nodeIds,
          appRow.creator_id as string,
        )
      ) {
        return reply.status(400).send({ error: { ...UGC_APP_PHOTO_REQUIRED } })
      }
      // A one-off voice clone speaks only in the runner's own recordings, on the runner's own consent
      // (decided 2026-11-13): the app's inputs give them, and a run without them is refused here,
      // before anything is written, held or spent (lib/clone-app-run.ts). The recordings themselves
      // are read only after the daily limit and the credit checks below, so a refused run downloads nothing.
      cloneCheck = await cloneRunCheck(
        appNodes,
        (appRow.snapshot_edges ?? []) as ReadonlyArray<{ source?: string; target?: string; targetHandle?: string | null }>,
        inputOverrides,
        nodeIds,
        appRow.creator_id as string,
        req.userId,
      )
      if (cloneCheck.refusal) return reply.status(cloneCheck.refusal.status).send({ error: cloneCheck.refusal.error })
    }

    // Run rate limit (skip for headless/component calls) + app credits allowance checks in parallel
    const rateLimitPromise = !headless && appRow.max_runs_per_user_per_day != null
      ? (async () => {
          const todayStart = new Date()
          todayStart.setUTCHours(0, 0, 0, 0)
          // Count runs across ALL versions of this app (every published_apps row
          // for the workflow), not just the requested version. Counting by the
          // single version-row id let a runner reset the daily cap by cycling
          // ?version= over older (deactivated-but-runnable) versions → K×limit runs.
          const { data: versionRows } = await supabase
            .from("published_apps")
            .select("id")
            .eq("workflow_id", workflowId)
            .is("deleted_at", null)
          const versionIds = (versionRows ?? []).map((r) => r.id as string)
          if (versionIds.length === 0) versionIds.push(appRow.id as string)
          const { count, error: rlError } = await supabase
            .from("app_runs")
            .select("id", { count: "exact", head: true })
            .in("app_id", versionIds)
            .eq("runner_id", req.userId)
            .gte("created_at", todayStart.toISOString())
          if (rlError) return { blocked: true as const, status: 500, code: "internal_error", message: "Failed to check rate limit" }
          if ((count ?? 0) >= appRow.max_runs_per_user_per_day!)
            return { blocked: true as const, status: 429, code: "rate_limit_exceeded", message: `Daily run limit of ${appRow.max_runs_per_user_per_day} reached for this app` }
          return { blocked: false as const }
        })()
      : Promise.resolve({ blocked: false as const })

    const allowancePromise = hasCredits()
      ? CreditsService.checkAppRunEligibility(req.userId)
      : Promise.resolve({ allowed: true as const, error: undefined, appCreditsAllowance: undefined })

    const [rateLimitResult, allowanceResult] = await Promise.all([rateLimitPromise, allowancePromise])

    if (rateLimitResult.blocked) {
      return refuseRun(rateLimitResult.status, {
        error: { code: rateLimitResult.code, message: rateLimitResult.message },
      })
    }

    if (!allowanceResult.allowed) {
      return refuseRun(402, {
        error: {
          code: "insufficient_app_credits",
          message: allowanceResult.error,
          appCreditsAllowance: allowanceResult.appCreditsAllowance,
        },
      })
    }

    // A UGC video holds its clip's ceiling while it renders (R13): refuse a run
    // the runner cannot carry to the end, before any node spends (R25).
    if (hasCredits()) {
      const snapshotNodes = (appRow.snapshot_nodes ?? []) as Array<{ id: string; type: string; data?: Record<string, unknown> }>
      if (snapshotNodes.some((n) => n.type === "ugc-clip")) {
        // Core may not import ee/ statically (tools/check-ee-imports.mjs): every name comes from the dynamic import.
        const { estimateUgcRun, UgcEstimateUnavailable } = await import("../ee/lib/ugc-estimate.js")
        const { ugcGraphVideos, ugcVideoEstimate } = await import("../ee/billing/ugc-run-set.js")
        const snapshotEdges = (appRow.snapshot_edges ?? []) as Array<{ source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }>
        try {
          // One estimate per UGC video, each read through its own wires; each node the video prices
          // holds its part's worst case once per run of the node that executes it, a node two videos
          // share once (`ugcGraphVideos`, the editor's balance check reads the same). A script or
          // creator that hands on what it keeps makes no call, as the run itself reads it (the run's
          // input over the snapshot). `?? {}`: a run with no overrides still counts the slots that
          // will HOLD an image, not the slots that are wired.
          const overrides = inputOverrides ?? {}
          const asRun = snapshotNodes.map((n) => (overrides[n.id] ? { ...n, data: { ...(n.data ?? {}), ...overrides[n.id] } } : n))
          const holds: Array<{ id: string; credits: number }> = []
          const caller = { userId: req.userId, billingContext: req.billingContext }
          for (const video of ugcGraphVideos(asRun, snapshotEdges, { overrides })) {
            const est = await ugcVideoEstimate(video.inputs, (input) => estimateUgcRun(caller, input))
            for (const m of video.parts) holds.push({ id: m.id, credits: est.holdParts[m.part] * m.runs })
          }
          const worstCase = ugcSumPerNode(holds)
          const cover = await CreditsService.checkBalanceCovers(req.userId, worstCase, req.billingContext, await resolveWebSurfaceFlag(req))
          if (!cover.ok) {
            return refuseRun(402, appRunShortfall(cover, req.billingContext, (balance) => `This video can hold up to about ${worstCase} credits while it renders; your balance is ${balance}.`))
          }
        } catch (err) {
          if (!(err instanceof UgcEstimateUnavailable)) throw err
        }
      }
    }

    // A monetized app's creator fee is settled after the run, and only what
    // its payer then holds is collected and passed to the creator: a run whose
    // payer cannot cover the run's listed price with the fee is refused here,
    // before anything runs (lib/app-listing-price.ts `appRunFeeCover`). The
    // creator's own run carries no fee. On a workspace-paid run the payer of
    // the fee is the workspace when its organization approved the app (its
    // budget headroom must cover the run and the fee), and the runner
    // personally otherwise (their own balance must cover the fee; the
    // workspace pays the run). An approval that cannot be read is no check.
    if (hasCredits()) {
      const feeCover = appRunFeeCover(appRow as StoredAppListing & { creator_id?: string | null }, req.userId)
      const ctx = req.billingContext
      if (feeCover && ctx?.payer === "workspace") {
        const workspacePays = await appFeeWorkspacePays(ctx.orgId, appRow.workflow_id as string)
        if (workspacePays === true) {
          const afford = await checkPayerCanAfford(req, feeCover.required)
          if (!afford.ok) return refuseRun(afford.statusCode, afford.body)
        } else if (workspacePays === false) {
          const own = await CreditsService.checkBalanceCovers(req.userId, feeCover.fee, undefined, await resolveWebSurfaceFlag(req))
          if (!own.ok) {
            // The runner's own balance (no billing context: their personal pools), never a deployment's.
            return refuseRun(402, appRunShortfall(own, undefined, (balance) => `This app's creator fee of ${feeCover.fee} credits is paid from your own balance, as your organization has not approved this app; your balance is ${balance}.`))
          }
        }
      } else if (feeCover) {
        const cover = await CreditsService.checkBalanceCovers(req.userId, feeCover.required, ctx, await resolveWebSurfaceFlag(req))
        if (!cover.ok) {
          return refuseRun(402, appRunShortfall(cover, ctx, (balance) => `This app costs about ${feeCover.required} credits to run, including the creator's fee of ${feeCover.fee} credits; your balance is ${balance}.`))
        }
      }
    }


    // The runner's clone recordings, read once the cheaper checks above passed (lib/clone-app-run.ts).
    {
      const refusal = await cloneRecordingsRefusal(cloneCheck.recordings)
      if (refusal) return reply.status(refusal.status).send({ error: refusal.error })
    }

    // P14 (C1): the refusal runs BEFORE any row is written — a refused
    // draft must not leave an orphaned pending execution that bricks the
    // (user, workflow) pair on every already-running guard.
    if (await refuseDegradedAppRun(req, reply, appRow.workflow_id as string)) return

    // Who can review a Preview render: a person in the app runner, which
    // shows the render's card with its Render final (lib/app-reviewer.ts). A
    // run without the runner's mark — the SDK, the CLI, MCP, a headless call —
    // has nobody to press it, so a snapshot whose run holds a Preview render
    // is refused before any row is written (the orchestrator asks again). A
    // component never stops for a review (permanent).
    const isComponent = appRow.publish_type === "component"
    const reviewerPresent = appReviewerPresent(req, { mark: reviewer, headless, component: isComponent })
    if (!reviewerPresent) {
      const refusal = previewReviewRefusal(
        (appRow.snapshot_nodes ?? []) as ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }>,
        (appRow.snapshot_edges ?? []) as ReadonlyArray<{ source: string; target: string }>,
        { triggerType: "app_run", nodeIds, inputOverrides },
        { component: isComponent },
      )
      if (refusal) return reply.status(400).send({ error: refusal })
    }

    // A metered LLM call on a model with no price (R51): refused before any row exists, so no fixed
    // node runs and is charged ahead of the call the run would refuse mid-graph.
    if (await refuseIfRunUnpriced(reply, (appRow.snapshot_nodes ?? []) as ReadonlyArray<{ id: string; type?: string; data?: unknown }>, (appRow.snapshot_edges ?? []) as ReadonlyArray<{ source: string; target: string }>, { runNodeIds: nodeIds, overrides: inputOverrides })) return reply

    if (runId) {
      // Existing draft run path — create execution inline then link the draft.
      //
      // The run must be this runner's run of THIS app — any version of it, so
      // a draft made on an older version still runs. Checked before the
      // execution row is written: a miss leaves no orphaned pending execution
      // (which would brick the (user, workflow) pair, see P14 above), and the
      // UPDATE below repeats the same scope so a race cannot widen it.
      const { data: versionRows, error: versionsError } = await supabase
        .from("published_apps")
        .select("id")
        .eq("workflow_id", appRow.workflow_id)
        .is("deleted_at", null)
      if (versionsError) {
        return sendInternalError(reply, req, versionsError, "Failed to load app versions")
      }
      const versionIds = (versionRows ?? []).map((r) => r.id as string)
      if (!versionIds.includes(appRow.id as string)) versionIds.push(appRow.id as string)

      const { data: draft } = await supabase
        .from("app_runs")
        .select("id")
        .eq("id", runId)
        .eq("runner_id", req.userId)
        .in("app_id", versionIds)
        .is("deleted_at", null)
        .maybeSingle()
      if (!draft) {
        return reply.status(404).send({
          error: { code: "not_found", message: "Run not found" },
        })
      }

      let execution: { id: string }
      try {
        const inserted = await insertWithIdempotencyKey<{ id: string }>(
          "workflow_executions",
          {
            workflow_id: appRow.workflow_id,
            user_id: req.userId,
            status: "pending",
            trigger_type: "manual",
            runtime_env: getRuntimeEnv(),
            // The run it re-runs (lib/app-run-stamp.ts): the run's pointer moves
            // to this execution, and the stamp keeps the earlier one findable.
            trigger_data: appRunStamp(runId),
            // P14/W7: the hook-resolved payer's pair (personal adds nothing).
            ...billingPairColumns(req.billingContext),
          },
          idempotencyKey,
        )
        if (!inserted.created) {
          // The request's other copy started the run since the look above.
          if (await replyWithStartedAppRun(req, reply, req.userId, idempotencyKey)) return reply
          throw new Error(`the Idempotency-Key names execution ${inserted.row.id}, which is no app run's`)
        }
        execution = inserted.row
      } catch (err) {
        return sendInternalError(reply, req, err, "Failed to create execution")
      }

      const { data: updated, error: updateError } = await supabase
        .from("app_runs")
        .update({
          execution_id: execution.id,
          status: "running",
          // A request with no values leaves the ones the draft holds as they are.
          input_values: sentOverrides ? inputOverrides : undefined,
          // The version this execution runs: the run names the version its
          // current execution ran, so what continues it (a Retry, a Render
          // final) reads the same snapshot (run-continuation.ts appVersionId).
          app_id: appRow.id,
        })
        .eq("id", runId)
        .eq("runner_id", req.userId)
        .in("app_id", versionIds)
        .is("deleted_at", null)
        .select("id")
        .single()

      if (updateError || !updated) {
        // The run went away since it was read above: nothing is queued for its execution.
        await failUnstartedExecution(execution.id)
        return reply.status(404).send({
          error: { code: "not_found", message: "Run not found" },
        })
      }

      // Enqueue orchestration job for the existing draft
      const jobData: import("../services/workflow-engine/types.js").WorkflowExecutionJob = {
        executionId: execution.id,
        workflowId: appRow.workflow_id,
        userId: req.userId,
        triggerType: "manual",
        ...(importViaOf(req) ? { importVia: importViaOf(req) as "session" | "api" | "app" | "mcp" } : {}),
        inputOverrides,
        appVersionId: appRow.id,
        nodeIds,
        webFreeMode: await resolveWebSurfaceFlag(req),
        // P14: the route's authenticated context — resolved once by the
        // billing hook (rung 2, the validated workspace header); an app run
        // never resolves through the underlying workflow.
        billingContext: req.billingContext ?? personalPayer(req.userId),
        // From the app runner's mark: a person there can press Render final.
        reviewerPresent,
      }

      // A queue that refuses the run fails its execution from `pending` and
      // answers 500 (lib/enqueue-execution.ts). Nothing is held before this
      // point: the creator's fee and the UGC worst case above are balance
      // checks, and the fee is settled after the run. The run keeps pointing
      // at the failed execution, which is how a reader sees it ended.
      await enqueueExecution(req, reply, execution.id, () =>
        orchestrationQueue.add("workflow-execution", jobData, { jobId: execution.id }),
      )
      if (reply.sent) return

      return reply.status(202).send({
        executionId: execution.id,
        runId: updated.id,
        status: "pending",
      })
    }

    // New run path — use extracted core function. The client's retry token (read
    // above) dedups the execution inside the core (audit 2026-09-06, D-2/A-15/B-3).
    try {
      const result = await executeAppRun({
        appVersionId: appRow.id,
        workflowId: appRow.workflow_id,
        userId: req.userId,
        ...(importViaOf(req) ? { importVia: importViaOf(req) as "session" | "api" | "app" | "mcp" } : {}),
        appId: appRow.id,
        inputOverrides,
        nodeIds,
        idempotencyKey,
        webFreeMode: await resolveWebSurfaceFlag(req),
        billingContext: req.billingContext ?? personalPayer(req.userId),
        reviewerPresent,
      })

      if (result.deduped) reply.header("X-Dedup-Hit", "1")
      return reply.status(202).send({
        executionId: result.executionId,
        runId: result.appRunId,
        status: "pending",
        deduped: result.deduped,
      })
    } catch {
      return sendInternalError(reply, req, undefined, "Failed to create app run")
    }
  })

  // --- Create a draft run (no execution yet) ---
  app.post("/v1/app/:slug/runs", { preHandler: requireAppScope("workflows:execute") }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = slugParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid app slug" },
      })
    }

    const bodyParsed = createRunBody.safeParse(req.body ?? {})
    if (!bodyParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid request body" },
      })
    }

    const { slug } = paramsParsed.data
    const { inputValues, version } = bodyParsed.data

    // A run of someone else's app is not started on a deployment that does not
    // allow public work (lib/published-app-access.ts).
    if (await publishedAppSlugWithheld(slug, req.userId)) {
      return reply.status(404).send(APP_NOT_FOUND)
    }

    const workflowId = await resolveSlug(slug)
    if (!workflowId) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }

    const appRow = await loadAppVersion(workflowId, "id, snapshot_nodes, snapshot_settings", version)
    if (!appRow) {
      return reply.status(404).send({
        error: { code: "not_found", message: version ? `Version ${version} not found` : "App not found" },
      })
    }

    // Validate the exposed fields' values (allowedValues, maxLength)
    const draftRefusal = validateExposedInputs(
      (appRow.snapshot_settings ?? {}) as Record<string, unknown>,
      inputValues,
      appRow.snapshot_nodes as ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }> | null,
    )
    if (draftRefusal) {
      return reply.status(400).send({ error: draftRefusal })
    }

    const { data: run, error: runError } = await supabase
      .from("app_runs")
      .insert({
        app_id: appRow.id,
        runner_id: req.userId,
        input_values: inputValues ?? {},
        status: "draft",
      })
      .select("id, created_at, input_values, status")
      .single()

    if (runError || !run) {
      return sendInternalError(reply, req, runError, "Failed to create run")
    }

    return reply.status(201).send({
      id: run.id,
      createdAt: run.created_at,
      inputValues: run.input_values,
      status: run.status,
    })
  })

  // --- Update a draft run's input values ---
  app.patch("/v1/app/:slug/runs/:runId", { preHandler: requireAppScope("workflows:execute") }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = slugRunParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid parameters" },
      })
    }

    const bodyParsed = updateRunBody.safeParse(req.body ?? {})
    if (!bodyParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid request body" },
      })
    }

    const { runId } = paramsParsed.data
    const updates = clientRunUpdates(bodyParsed.data)

    if (Object.keys(updates).length === 0) {
      return reply.status(400).send({
        error: { code: "bad_request", message: "No fields to update" },
      })
    }

    const { data: run, error: runError } = await supabase
      .from("app_runs")
      .update(updates)
      .eq("id", runId)
      .eq("runner_id", req.userId)
      .select("id, input_values, name, hidden_nodes, node_states")
      .single()

    if (runError || !run) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Run not found" },
      })
    }

    return reply.send({ id: run.id, inputValues: run.input_values, name: run.name, hiddenNodes: run.hidden_nodes ?? [], nodeStates: run.node_states ?? null })
  })

  // --- List runner's past runs for this app ---
  app.get("/v1/app/:slug/runs", { preHandler: requireAnyAppScope(APP_RUN_READ_SCOPES) }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = slugParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid app slug" },
      })
    }

    const queryParsed = runsQuery.safeParse(req.query)
    if (!queryParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid query parameters" },
      })
    }

    const { slug } = paramsParsed.data
    const { cursor, limit, archived } = queryParsed.data

    // Step 1: resolve slug → workflow_id
    const workflowId = await resolveSlug(slug)
    if (!workflowId) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }

    // Step 2: all versions by workflow_id (slug is unique per row, workflow_id spans versions)
    const { data: allVersions } = await supabase
      .from("published_apps")
      .select("id, version, thumbnail_node_id")
      .eq("workflow_id", workflowId)
      .is("deleted_at", null)

    if (!allVersions || allVersions.length === 0) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }

    const versionIds = allVersions.map((v) => v.id as string)
    const versionMap = new Map(allVersions.map((v) => [v.id as string, v.version as number]))

    // Thumbnail from latest version
    const latestVersion = allVersions.reduce((a, b) =>
      (a.version as number) > (b.version as number) ? a : b,
    )
    const thumbnailNodeId = (latestVersion.thumbnail_node_id as string | null) ?? null

    // Build runs query + resolve cursor in parallel
    let cursorDate: string | undefined
    if (cursor) {
      const { data: cursorRow } = await supabase
        .from("app_runs")
        .select("created_at")
        .eq("id", cursor)
        // The caller's own run only: a cursor naming someone else's run
        // would otherwise bisect out when it was made. No row → no cursor.
        .eq("runner_id", req.userId)
        .maybeSingle()
      cursorDate = cursorRow?.created_at as string | undefined
    }

    // The run's Render final (`final_execution_id`, through the column guard)
    // rides along: its results show over the preview's.
    const buildRunsPage = (columns: string) => {
      let query = supabase
        .from("app_runs")
        .select(columns)
        .in("app_id", versionIds)
        .eq("runner_id", req.userId!)
        .order("created_at", { ascending: false })
        .limit(limit + 1) // fetch one extra for cursor

      // Default: active runs only. archived=true: only soft-deleted runs.
      if (archived) {
        query = query.not("deleted_at", "is", null)
      } else {
        query = query.is("deleted_at", null)
      }

      if (cursorDate) {
        query = query.lt("created_at", cursorDate)
      }
      return query as unknown as PromiseLike<{ data: Array<Record<string, unknown>> | null; error: { code?: string | null; message?: string } | null }>
    }
    const { data: runs, error: runsError } = await selectWithFinalExecution(
      "id, app_id, created_at, execution_id, input_values, status, name, credits_used, hidden_nodes, node_states, deleted_at, workflow_executions!execution_id(user_id, workflow_id, status, node_states, completed_nodes, total_nodes, completed_at, total_credits_used)",
      buildRunsPage,
    )

    if (runsError) {
      return sendInternalError(reply, req, runsError, "Failed to fetch runs")
    }

    const hasMore = (runs?.length ?? 0) > limit
    const page = (runs ?? []).slice(0, limit)

    const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].id : undefined

    // A row whose execution is not this runner's run of this app is left out
    // (lib/app-run-ownership.ts). The cursor still follows the page as read.
    const items = page.filter((run) => {
      const exec = run.workflow_executions as unknown as { user_id?: unknown; workflow_id?: unknown } | null
      return !exec || executionBelongsToRun(exec, { runnerId: req.userId, workflowId })
    })
    // Each run's finals, with the earlier finals of a chain (decided 2026-10-06):
    // the runner's own executions of this app's workflow only, as for the run's own.
    const finals = await loadAppRunFinals(
      items.map((run) => finalExecutionIdOf(run)).filter((id): id is string => !!id),
      req.userId,
      items.map((run) => run.execution_id).filter((id): id is string => typeof id === "string" && id.length > 0),
      { workflowId },
    )

    return reply.send({
      data: items.map((run) => {
        const chain = appRunFinalChain(finalExecutionIdOf(run), finals)
        const final = chain.at(-1)
        const edits = (run as { node_states?: unknown }).node_states ?? null
        const exec = run.workflow_executions as unknown as {
          status: string
          node_states: unknown
          completed_nodes: number | null
          total_nodes: number | null
          completed_at: string | null
          total_credits_used: number | null
        } | null

        // What the runner sees: the run's states, its completed finals' over
        // them (oldest first), their edits over all. `finalExecution` is the
        // newest, whatever its end: a failed one is how the runner learns it failed.
        const viewStates = appRunViewStates(exec?.node_states, chain, edits)

        // Extract thumbnail URL from the designated node's output
        let thumbnailUrl: string | null = null
        if (thumbnailNodeId && viewStates) {
          const ns = viewStates as Record<string, { output?: Record<string, unknown> }>
          const nodeOutput = ns[thumbnailNodeId]?.output
          if (nodeOutput) {
            // Try common output keys: url, imageUrl, videoUrl, audioUrl, resultUrl
            thumbnailUrl = (nodeOutput.url ?? nodeOutput.imageUrl ?? nodeOutput.videoUrl ?? nodeOutput.audioUrl ?? nodeOutput.resultUrl ?? null) as string | null
          }
        }

        return {
          id: run.id,
          executionId: run.execution_id ?? null,
          createdAt: run.created_at,
          name: (run as { name?: string | null }).name ?? null,
          inputValues: run.input_values ?? null,
          status: exec?.status ?? (run as { status?: string }).status ?? "draft",
          nodeStates: viewStates,
          /** The runner's own edits alone (`app_runs.node_states`): what a PATCH of `nodeStates` replaces. */
          nodeStateEdits: edits,
          finalExecution: finalView(final),
          completedNodes: exec?.completed_nodes ?? 0,
          totalNodes: exec?.total_nodes ?? 0,
          completedAt: exec?.completed_at ?? null,
          creditsUsed: appRunCreditsUsed(run, exec),
          version: versionMap.get(run.app_id as string) ?? null,
          thumbnailUrl,
          hiddenNodes: (run as { hidden_nodes?: string[] }).hidden_nodes ?? [],
          deletedAt: (run as { deleted_at?: string | null }).deleted_at ?? null,
        }
      }),
      nextCursor,
    })
  })

  // --- Get run details ---
  app.get("/v1/app/:slug/runs/:runId", { preHandler: requireAnyAppScope(APP_RUN_READ_SCOPES) }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = slugRunParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid parameters" },
      })
    }

    const { runId } = parsed.data

    const { data: run, error: runError } = await selectWithFinalExecution<Record<string, unknown>>(
      "id, app_id, runner_id, execution_id, input_values, status, name, credits_used, hidden_nodes, node_states, created_at, published_apps!app_id(version, thumbnail_node_id, workflow_id), workflow_executions!execution_id(id, user_id, workflow_id, status, node_states, total_nodes, completed_nodes, failed_nodes, total_credits_used, error_message, completed_at)",
      (columns) =>
        supabase.from("app_runs").select(columns).eq("id", runId).eq("runner_id", req.userId!).single() as unknown as PromiseLike<{
          data: Record<string, unknown> | null
          error: { code?: string | null; message?: string } | null
        }>,
    )

    if (runError || !run) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Run not found" },
      })
    }

    const exec = run.workflow_executions as unknown as {
      id: string
      status: string
      node_states: unknown
      total_nodes: number | null
      completed_nodes: number | null
      failed_nodes: number | null
      total_credits_used: number | null
      error_message: string | null
      completed_at: string | null
    } | null

    const pubApp = run.published_apps as unknown as { version: number; thumbnail_node_id: string | null; workflow_id?: string | null } | null

    // The run's execution must be the runner's run of this app; otherwise the
    // run answers as missing — never another user's execution
    // (lib/app-run-ownership.ts).
    if (exec && !executionBelongsToRun(exec as unknown as { user_id?: unknown; workflow_id?: unknown }, {
      runnerId: run.runner_id as string | null,
      workflowId: pubApp?.workflow_id ?? null,
    })) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Run not found" },
      })
    }

    // The run's Render final: its results over the preview's, the runner's edits over both.
    const finalId = finalExecutionIdOf(run)
    const chain = finalId
      ? appRunFinalChain(finalId, await loadAppRunFinals([finalId], req.userId, run.execution_id ? [run.execution_id as string] : [], {
          workflowId: pubApp?.workflow_id ?? null,
        }))
      : []
    const final = chain.at(-1)
    const edits = (run as { node_states?: unknown }).node_states ?? null
    const viewStates = exec ? appRunViewStates(exec.node_states, chain, edits) : null

    // Extract thumbnail URL
    let thumbnailUrl: string | null = null
    const tnNodeId = pubApp?.thumbnail_node_id
    if (tnNodeId && viewStates) {
      const ns = viewStates as Record<string, { output?: Record<string, unknown> }>
      const nodeOutput = ns[tnNodeId]?.output
      if (nodeOutput) {
        thumbnailUrl = (nodeOutput.url ?? nodeOutput.imageUrl ?? nodeOutput.videoUrl ?? nodeOutput.audioUrl ?? nodeOutput.resultUrl ?? null) as string | null
      }
    }

    return reply.send({
      id: run.id,
      appId: run.app_id,
      executionId: run.execution_id ?? null,
      name: (run as { name?: string | null }).name ?? null,
      inputValues: run.input_values ?? null,
      status: (run as { status?: string }).status ?? "draft",
      creditsUsed: appRunCreditsUsed(run, exec),
      createdAt: run.created_at,
      version: pubApp?.version ?? null,
      thumbnailUrl,
      hiddenNodes: (run as { hidden_nodes?: string[] }).hidden_nodes ?? [],
      /** The runner's own edits alone (`app_runs.node_states`): what a PATCH of `nodeStates` replaces. */
      nodeStateEdits: edits,
      /** The run's Render final — a continuation outside the run, not counted in `creditsUsed`. */
      finalExecution: finalView(final),
      execution: exec
        ? {
            id: exec.id,
            status: exec.status,
            outcome: executionOutcome(exec.status, exec.node_states as Record<string, { status?: unknown; skipReason?: unknown }> | null),
            nodeStates: viewStates,
            totalNodes: exec.total_nodes,
            completedNodes: exec.completed_nodes,
            failedNodes: exec.failed_nodes,
            totalCreditsUsed: exec.total_credits_used,
            // Without the provider's names where the deployment hides them (lib/provider-names.ts).
            errorMessage: withoutProviderNames(exec.error_message),
            completedAt: exec.completed_at,
          }
        : null,
    })
  })

  // --- List all archived runs across all apps for the authenticated user ---
  // This powers the global archive view in the Nodaro UI. API/SDK/MCP don't
  // surface archived runs by default; listing them is intentionally only
  // available to the runner's own UI.
  app.get("/v1/me/archived-runs", { preHandler: requireAnyAppScope(APP_RUN_READ_SCOPES) }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const queryParsed = z
      .object({
        cursor: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).optional().default(50),
      })
      .safeParse(req.query)
    if (!queryParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid query parameters" },
      })
    }
    const { cursor, limit } = queryParsed.data

    let cursorDate: string | undefined
    if (cursor) {
      const { data: cursorRow } = await supabase
        .from("app_runs")
        .select("deleted_at")
        .eq("id", cursor)
        // The caller's own run only (see the run list's cursor). No row → no cursor.
        .eq("runner_id", req.userId)
        .maybeSingle()
      cursorDate = cursorRow?.deleted_at as string | undefined
    }

    let query = supabase
      .from("app_runs")
      .select(
        "id, app_id, created_at, deleted_at, name, input_values, status, credits_used, execution_id, node_states, published_apps!app_id(slug, name, icon_url, version, thumbnail_node_id, workflow_id), workflow_executions!execution_id(user_id, workflow_id, node_states, total_credits_used, completed_at)"
      )
      .eq("runner_id", req.userId)
      .not("deleted_at", "is", null)
      .order("deleted_at", { ascending: false })
      .limit(limit + 1)

    if (cursorDate) {
      query = query.lt("deleted_at", cursorDate)
    }

    const { data: runs, error: runsError } = await query
    if (runsError) {
      return sendInternalError(reply, req, runsError, "Failed to fetch archived runs")
    }

    const hasMore = (runs?.length ?? 0) > limit
    const page = (runs ?? []).slice(0, limit)
    const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].id : undefined

    // Left out: a row whose execution is not the runner's run of its app
    // (lib/app-run-ownership.ts).
    const items = page.filter((run) => {
      const exec = run.workflow_executions as unknown as { user_id?: unknown; workflow_id?: unknown } | null
      const app = run.published_apps as unknown as { workflow_id?: string | null } | null
      return !exec || executionBelongsToRun(exec, { runnerId: req.userId, workflowId: app?.workflow_id ?? null })
    })

    return reply.send({
      data: items.map((run) => {
        const exec = run.workflow_executions as unknown as {
          node_states: unknown
          total_credits_used: number | null
          completed_at: string | null
        } | null
        const pubApp = run.published_apps as unknown as {
          slug: string
          name: string
          icon_url: string | null
          version: number
          thumbnail_node_id: string | null
        } | null

        let thumbnailUrl: string | null = null
        const tnNodeId = pubApp?.thumbnail_node_id
        if (tnNodeId && exec?.node_states) {
          const ns = exec.node_states as Record<string, { output?: Record<string, unknown> }>
          const nodeOutput = ns[tnNodeId]?.output
          if (nodeOutput) {
            thumbnailUrl = (nodeOutput.url ?? nodeOutput.imageUrl ?? nodeOutput.videoUrl ?? nodeOutput.audioUrl ?? nodeOutput.resultUrl ?? null) as string | null
          }
        }

        return {
          id: run.id,
          appSlug: pubApp?.slug ?? null,
          appName: pubApp?.name ?? null,
          appIconUrl: pubApp?.icon_url ?? null,
          createdAt: run.created_at,
          deletedAt: run.deleted_at,
          name: (run as { name?: string | null }).name ?? null,
          status: (run as { status?: string }).status ?? "draft",
          creditsUsed: appRunCreditsUsed(run, exec),
          thumbnailUrl,
          completedAt: exec?.completed_at ?? null,
        }
      }),
      nextCursor,
    })
  })

  // --- Soft-delete (archive) a run ---
  // The run row is preserved with deleted_at timestamp. Users can restore or
  // permanently delete from the Nodaro UI's archive view. API/SDK/MCP delete
  // calls soft-delete; recovery is UI-only by design.
  app.delete("/v1/app/:slug/runs/:runId", { preHandler: requireAppScope("workflows:execute") }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = slugRunParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid parameters" },
      })
    }

    const { runId } = parsed.data

    const { data: updated, error: updateError } = await supabase
      .from("app_runs")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", runId)
      .eq("runner_id", req.userId)
      .is("deleted_at", null)
      .select("id")
      .single()

    if (updateError || !updated) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Run not found" },
      })
    }

    return reply.send({ success: true, archived: true })
  })

  // --- Restore an archived run ---
  app.post("/v1/app/:slug/runs/:runId/restore", { preHandler: requireAppScope("workflows:execute") }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = slugRunParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid parameters" },
      })
    }

    const { runId } = parsed.data

    // A run of someone else's app is not restored on a deployment that does
    // not allow public work: the app answers as one that does not exist.
    if (await publishedAppRunWithheld(runId, req.userId)) {
      return reply.status(404).send(APP_NOT_FOUND)
    }

    const { data: updated, error: updateError } = await supabase
      .from("app_runs")
      .update({ deleted_at: null })
      .eq("id", runId)
      .eq("runner_id", req.userId)
      .not("deleted_at", "is", null)
      .select("id")
      .single()

    if (updateError || !updated) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Archived run not found" },
      })
    }

    return reply.send({ success: true, restored: true })
  })

  // --- Permanently delete an archived run (real destroy) ---
  // Removes the app_runs row + its workflow_executions row (cascades to node
  // states / outputs in DB). Generated R2 assets are reaped by the existing
  // cleanup-cron based on storage retention; we don't block this request on
  // R2 deletion.
  //
  // Only a SETTLED run (decided 2026-10-06): one whose execution is no longer
  // pending / running / stopping and has no job of the runner's still in
  // flight. A monetized app's creator fee is settled
  // once, when the run completes — the orchestrator prices it from the run's
  // final credits and finds this row by its execution. Deleting mid-run left
  // nothing to settle against (the creator went unpaid while the run kept
  // spending), and a fee cannot be settled here instead because the final
  // credits do not exist yet. So the delete waits; archiving does not (it
  // keeps the row).
  app.delete("/v1/app/:slug/runs/:runId/permanent", { preHandler: requireAppScope("workflows:execute") }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = slugRunParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid parameters" },
      })
    }

    const { runId } = parsed.data

    // Must already be archived. This guards against accidental hard-deletes
    // bypassing the archive flow.
    const { data: run, error: findError } = await selectWithFinalExecution<{ id: string; execution_id: string | null; deleted_at: string | null }>(
      "id, execution_id, deleted_at",
      (columns) =>
        supabase.from("app_runs").select(columns).eq("id", runId).eq("runner_id", req.userId!).single() as unknown as PromiseLike<{
          data: { id: string; execution_id: string | null; deleted_at: string | null } | null
          error: { code?: string | null; message?: string } | null
        }>,
    )

    if (findError || !run) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Run not found" },
      })
    }

    if (!run.deleted_at) {
      return reply.status(400).send({
        error: { code: "not_archived", message: "Run must be archived before permanent deletion. Call DELETE first." },
      })
    }

    if (run.execution_id) {
      const { data: execution, error: execError } = await supabase
        .from("workflow_executions")
        .select("status")
        .eq("id", run.execution_id)
        .eq("user_id", req.userId)
        .maybeSingle()
      // Could not tell whether it is still running: refuse rather than guess.
      if (execError) return sendInternalError(reply, req, execError, "Failed to delete run")
      // Both facts are server-written (474): the execution's status, and the
      // runner's own jobs of it that are still in flight (the same set the
      // reconcile cron keeps a run alive for, parked review holds included).
      // A job still working means the run has not settled, whatever the
      // status column reads.
      const executionActive = !!execution &&
        (ACTIVE_EXECUTION_STATUSES as readonly string[]).includes(execution.status as string)
      let inFlightJob = false
      if (!executionActive) {
        const { data: liveJobs, error: jobsError } = await supabase
          // trash-read: an in-flight check before a delete counts every running job.
          .from("jobs")
          .select("id")
          .eq("workflow_execution_id", run.execution_id)
          .eq("user_id", req.userId)
          .in("status", [...IN_FLIGHT_JOB_STATUSES])
          .limit(1)
        if (jobsError) return sendInternalError(reply, req, jobsError, "Failed to delete run")
        inFlightJob = (liveJobs ?? []).length > 0
      }
      if (executionActive || inFlightJob) {
        return reply.status(409).send({
          error: {
            code: "run_in_progress",
            message: "This run is still running. Stop it or wait for it to finish, then delete it.",
          },
        })
      }
    }

    // Delete the underlying execution row first (its node_states JSONB holds
    // the output URLs). Best-effort: if it's gone or not owned, we still
    // proceed with deleting the app_runs row.
    // Its Render finals — the newest and the earlier ones of a chain — are the
    // run's other executions: they go with the run.
    const newestFinal = finalExecutionIdOf(run as unknown as Record<string, unknown>)
    const finalChain = newestFinal
      ? appRunFinalChain(newestFinal, await loadAppRunFinals([newestFinal], req.userId, run.execution_id ? [run.execution_id] : []))
      : []
    for (const executionId of new Set([run.execution_id, newestFinal, ...finalChain.map((f) => f.id)])) {
      if (!executionId) continue
      await supabase
        .from("workflow_executions")
        .delete()
        .eq("id", executionId)
        .eq("user_id", req.userId)
    }

    const { error: deleteError } = await supabase
      .from("app_runs")
      .delete()
      .eq("id", runId)
      .eq("runner_id", req.userId)

    if (deleteError) {
      return sendInternalError(reply, req, deleteError, "Failed to delete run")
    }

    return reply.send({ success: true, permanentlyDeleted: true })
  })
}
