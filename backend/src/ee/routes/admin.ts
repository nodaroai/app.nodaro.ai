import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { requirePlatformOperator } from "../middleware/require-platform-operator.js"
import { collectAppR2KeyReport } from "../../lib/collect-app-r2-keys.js"
import { collectAppExpungeTargets, redactAppExpungeTargets, type AppExpungeTargets } from "../../lib/app-expunge-targets.js"
import { appRunContentRedaction } from "../../lib/app-run-content.js"
import { deletableKeys } from "../../lib/asset-delete.js"
import { answerableAssetRow } from "../../lib/asset-companions.js"
import { deleteKeysRecordingFailures } from "../../lib/storage-delete.js"
import { refundClaimedRecordedObjects } from "../../lib/job-server-output.js"
import { formatZodError } from "../../lib/zod-error.js"
import { noteModelSwitch } from "../../lib/model-switch.js"

// ============================================================
// Admin Routes - Cost Alerts, Model Pricing & Asset Library
// ============================================================

// ---- Zod Schemas ----

const createAlertBody = z.object({
  alertType: z.enum(["cost_overrun", "credit_low", "usage_spike"]),
  threshold: z.number().min(0),
  userId: z.string().uuid().optional(),
  isEnabled: z.boolean().optional().default(true),
})

const updateAlertBody = z.object({
  alertType: z.enum(["cost_overrun", "credit_low", "usage_spike"]).optional(),
  threshold: z.number().min(0).optional(),
  isEnabled: z.boolean().optional(),
})

const alertIdParams = z.object({
  id: z.string().uuid(),
})

const upsertModelPricingBody = z.object({
  modelIdentifier: z.string().min(1),
  displayName: z.string().min(1),
  category: z.enum(["image", "video", "tts", "music", "audio", "processing", "script"]),
  creditCost: z.number().min(0),
  isEnabled: z.boolean().optional().default(true),
  tierRestriction: z.string().optional().default("free"),
})

const modelIdParams = z.object({
  id: z.string().uuid(),
})

const toggleModelBody = z.object({
  isEnabled: z.boolean(),
})

const assetIdParams = z.object({
  id: z.string().uuid(),
})

export async function adminRoutes(app: FastifyInstance) {
  // ============================================================
  // Cost Alerts Endpoints
  // ============================================================

  /**
   * GET /v1/admin/alerts
   * List all cost alerts
   */
  app.get("/v1/admin/alerts", { preHandler: requireAdmin }, async (req, reply) => {
    const query = req.query as Record<string, string | undefined>
    const limit = Math.min(200, Math.max(1, parseInt(query.limit ?? "50", 10) || 50))
    const offset = Math.max(0, parseInt(query.offset ?? "0", 10) || 0)

    const { data, error, count } = await supabase
      .from("admin_alerts")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1)

    if (error) {
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    return { data: data ?? [], total: count ?? 0, limit, offset }
  })

  /**
   * POST /v1/admin/alerts
   * Create a new cost alert
   */
  app.post("/v1/admin/alerts", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = createAlertBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { alertType, threshold, userId: targetUserId, isEnabled } = parsed.data

    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const { data, error } = await supabase
      .from("admin_alerts")
      .insert({
        alert_type: alertType,
        threshold,
        user_id: targetUserId ?? req.userId,
        is_enabled: isEnabled,
      })
      .select()
      .single()

    if (error) {
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    return { data }
  })

  /**
   * PUT /v1/admin/alerts/:id
   * Update an existing cost alert
   */
  app.put<{
    Params: { id: string }
  }>("/v1/admin/alerts/:id", { preHandler: requireAdmin }, async (req, reply) => {
    const paramsResult = alertIdParams.safeParse(req.params)
    if (!paramsResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsResult.error.issues[0]?.message ?? "Invalid ID",
        },
      })
    }

    const bodyResult = updateAlertBody.safeParse(req.body)
    if (!bodyResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: bodyResult.error.issues[0]?.message ?? "Invalid request",
        },
      })
    }

    const { id } = paramsResult.data
    const updates: Record<string, unknown> = {}

    if (bodyResult.data.alertType !== undefined) {
      updates.alert_type = bodyResult.data.alertType
    }
    if (bodyResult.data.threshold !== undefined) {
      updates.threshold = bodyResult.data.threshold
    }
    if (bodyResult.data.isEnabled !== undefined) {
      updates.is_enabled = bodyResult.data.isEnabled
    }

    const { data, error } = await supabase
      .from("admin_alerts")
      .update(updates)
      .eq("id", id)
      .select()
      .single()

    if (error) {
      if (error.code === "PGRST116") {
        return reply.status(404).send({
          error: { code: "not_found", message: "Alert not found" },
        })
      }
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    return { data }
  })

  /**
   * DELETE /v1/admin/alerts/:id
   * Delete a cost alert
   */
  app.delete<{
    Params: { id: string }
  }>("/v1/admin/alerts/:id", { preHandler: requireAdmin }, async (req, reply) => {
    const paramsResult = alertIdParams.safeParse(req.params)
    if (!paramsResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsResult.error.issues[0]?.message ?? "Invalid ID",
        },
      })
    }

    const { id } = paramsResult.data

    const { error } = await supabase
      .from("admin_alerts")
      .delete()
      .eq("id", id)

    if (error) {
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    return { success: true }
  })

  // ============================================================
  // Model Pricing Endpoints
  // ============================================================

  /**
   * GET /v1/admin/model-pricing
   * List all model pricing entries
   */
  app.get("/v1/admin/model-pricing", { preHandler: requireAdmin }, async (req, reply) => {
    const query = req.query as Record<string, string | undefined>
    const limit = Math.min(200, Math.max(1, parseInt(query.limit ?? "100", 10) || 100))
    const offset = Math.max(0, parseInt(query.offset ?? "0", 10) || 0)

    const { data, error, count } = await supabase
      .from("model_pricing")
      .select("*", { count: "exact" })
      .order("category", { ascending: true })
      // A total order: `category` alone ties, and offset pages over tied rows
      // can repeat one row and never return another.
      .order("model_identifier", { ascending: true })
      .range(offset, offset + limit - 1)

    if (error) {
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    return { data: data ?? [], total: count ?? 0, limit, offset }
  })

  /**
   * POST /v1/admin/model-pricing
   * Create or update model pricing (upsert on model_identifier)
   */
  app.post("/v1/admin/model-pricing", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const parsed = upsertModelPricingBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { modelIdentifier, displayName, category, creditCost, isEnabled, tierRestriction } = parsed.data

    const { data, error } = await supabase
      .from("model_pricing")
      .upsert(
        {
          model_identifier: modelIdentifier,
          display_name: displayName,
          category,
          credit_cost: creditCost,
          is_enabled: isEnabled,
          tier_restriction: tierRestriction,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "model_identifier" }
      )
      .select()
      .single()

    if (error) {
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    // The switch also hides the model (lib/model-switch.ts).
    noteModelSwitch(modelIdentifier, isEnabled)
    return { data }
  })

  /**
   * PUT /v1/admin/model-pricing/:id/toggle
   * Enable or disable a model
   */
  app.put<{
    Params: { id: string }
  }>("/v1/admin/model-pricing/:id/toggle", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const paramsResult = modelIdParams.safeParse(req.params)
    if (!paramsResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsResult.error.issues[0]?.message ?? "Invalid ID",
        },
      })
    }

    const bodyResult = toggleModelBody.safeParse(req.body)
    if (!bodyResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: bodyResult.error.issues[0]?.message ?? "Invalid request",
        },
      })
    }

    const { id } = paramsResult.data
    const { isEnabled } = bodyResult.data

    const { data, error } = await supabase
      .from("model_pricing")
      .update({ is_enabled: isEnabled, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select()
      .single()

    if (error) {
      if (error.code === "PGRST116") {
        return reply.status(404).send({
          error: { code: "not_found", message: "Model pricing entry not found" },
        })
      }
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    // The switch also hides the model (lib/model-switch.ts); the row is
    // addressed by its id, so the identifier comes back with it.
    const identifier = (data as { model_identifier?: unknown } | null)?.model_identifier
    if (typeof identifier === "string") noteModelSwitch(identifier, isEnabled)
    return { data }
  })

  /**
   * DELETE /v1/admin/model-pricing/:id
   * Delete a model pricing entry
   */
  app.delete<{
    Params: { id: string }
  }>("/v1/admin/model-pricing/:id", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const paramsResult = modelIdParams.safeParse(req.params)
    if (!paramsResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsResult.error.issues[0]?.message ?? "Invalid ID",
        },
      })
    }

    const { id } = paramsResult.data

    const { data, error } = await supabase
      .from("model_pricing")
      .delete()
      .eq("id", id)
      .select("model_identifier")
      .maybeSingle()

    if (error) {
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    // A deleted row has no switch any more (lib/model-switch.ts): a model
    // whose row was off stops being hidden here at once, not after the TTL.
    const identifier = (data as { model_identifier?: unknown } | null)?.model_identifier
    if (typeof identifier === "string") noteModelSwitch(identifier, true)
    return { success: true }
  })

  // ============================================================
  // Asset Library Endpoints
  // ============================================================

  /**
   * POST /v1/admin/assets/:id/promote-to-library
   * Promote an asset to the shared library (admin only)
   */
  app.post<{
    Params: { id: string }
  }>("/v1/admin/assets/:id/promote-to-library", { preHandler: requireAdmin }, async (req, reply) => {
    const paramsResult = assetIdParams.safeParse(req.params)
    if (!paramsResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsResult.error.issues[0]?.message ?? "Invalid asset ID",
        },
      })
    }

    const { id: assetId } = paramsResult.data

    // Fetch the asset metadata for merging
    const { data: existing, error: fetchError } = await supabase
      .from("assets")
      // companions-read: the merge's own read: written back whole, so the row keeps any companions its metadata still holds (the database moves them to their column)
      .select("id, metadata")
      .eq("id", assetId)
      .single()

    if (fetchError) {
      if (fetchError.code === "PGRST116") {
        return reply.status(404).send({
          error: { code: "not_found", message: "Asset not found" },
        })
      }
      return reply.status(500).send({
        error: { code: "internal_error", message: fetchError.message },
      })
    }

    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    // Merge promotion info, removing stale demote metadata from previous cycle
    const existingMetadata = (existing.metadata as Record<string, unknown>) ?? {}
    const { demoted_at: _da, demoted_by: _db, ...cleanMetadata } = existingMetadata
    const updatedMetadata = {
      ...cleanMetadata,
      promoted_at: new Date().toISOString(),
      promoted_by: req.userId,
    }

    const { data: asset, error: updateError } = await supabase
      .from("assets")
      .update({
        is_library_item: true,
        upload_source: "library",
        metadata: updatedMetadata,
      })
      .eq("id", assetId)
      // companions-read: every column, its companions column too: answered below through answerableAssetRow
      .select()
      .single()

    if (updateError) {
      return reply.status(500).send({
        error: { code: "internal_error", message: updateError.message },
      })
    }

    return {
      success: true,
      message: "Asset promoted to library",
      // The row as written, its companions apart (lib/asset-companions.ts): the
      // row keeps them for its delete (its column, or `metadata` on a row written
      // before the column), the answer drops both.
      data: answerableAssetRow(asset),
    }
  })

  /**
   * POST /v1/admin/assets/:id/demote-from-library
   * Remove an asset from the shared library (admin only)
   */
  app.post<{
    Params: { id: string }
  }>("/v1/admin/assets/:id/demote-from-library", { preHandler: requireAdmin }, async (req, reply) => {
    const paramsResult = assetIdParams.safeParse(req.params)
    if (!paramsResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsResult.error.issues[0]?.message ?? "Invalid asset ID",
        },
      })
    }

    const { id: assetId } = paramsResult.data

    // Fetch the asset metadata for merging
    const { data: existing, error: fetchError } = await supabase
      .from("assets")
      // companions-read: the merge's own read: written back whole, so the row keeps any companions its metadata still holds (the database moves them to their column)
      .select("id, metadata")
      .eq("id", assetId)
      .single()

    if (fetchError) {
      if (fetchError.code === "PGRST116") {
        return reply.status(404).send({
          error: { code: "not_found", message: "Asset not found" },
        })
      }
      return reply.status(500).send({
        error: { code: "internal_error", message: fetchError.message },
      })
    }

    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    // Remove promotion metadata
    const existingMetadata = (existing.metadata as Record<string, unknown>) ?? {}
    const { promoted_at, promoted_by, ...restMetadata } = existingMetadata
    const updatedMetadata = {
      ...restMetadata,
      demoted_at: new Date().toISOString(),
      demoted_by: req.userId,
    }

    const { data: asset, error: updateError } = await supabase
      .from("assets")
      .update({
        is_library_item: false,
        upload_source: "manual_upload",
        metadata: updatedMetadata,
      })
      .eq("id", assetId)
      // companions-read: every column, its companions column too: answered below through answerableAssetRow
      .select()
      .single()

    if (updateError) {
      return reply.status(500).send({
        error: { code: "internal_error", message: updateError.message },
      })
    }

    return {
      success: true,
      message: "Asset demoted from library",
      // The row as written, its companions apart (lib/asset-companions.ts): the
      // row keeps them for its delete (its column, or `metadata` on a row written
      // before the column), the answer drops both.
      data: answerableAssetRow(asset),
    }
  })

  // DELETE /v1/admin/apps/:appId/expunge — Hard-delete a soft-deleted app
  // for legal compliance (GDPR right-to-erasure, takedown requests). Two-
  // step gate: app must be soft-deleted first. Earnings + run records are
  // preserved with snapshot columns; user content is erased: each run's
  // APP_RUN_USER_CONTENT_COLUMNS (the runner's inputs, edited results and run
  // label), every execution of the run (its own, its re-runs' and finals' by
  // their stamps, its components' inner runs) — node states and input
  // overrides — and those executions' owner's jobs' inputs and outputs
  // (lib/app-run-content.ts, lib/app-expunge-targets.ts; decided 2026-10-06),
  // the jobs' error messages and each execution's own error message too, and
  // each component inner run's own app run on the component's app (decided
  // 2026-10-07), the title and payload of the `app_reports` rows filed for
  // those executions and jobs, the rows kept (decided 2026-10-07), plus the R2
  // files the app owns.
  // Executions from before runs were tagged are found only through the run's
  // pointers: an earlier execution of a run re-run back then keeps its
  // content — no fallback guesses at it (decided 2026-10-07). The response and
  // the audit row count the erased runs that started before tagging. Objects a runner's input points at but the
  // app never made (their uploads, pasted library urls) are kept, with their
  // `assets` rows: collectAppR2KeyReport leaves out every key a library row ties
  // to something other than this app's own jobs — and every key nobody can be
  // shown to have made — and the response and the audit row list what was kept.
  //
  // A run with anything still in flight is skipped (decided 2026-10-06): it is
  // left whole, counted in the response and the audit row, and the app row is
  // kept — still soft-deleted — so the admin can expunge again once it has
  // finished. The app's own media goes with the app row.
  app.delete("/v1/admin/apps/:appId/expunge", { preHandler: requireAdmin }, async (req, reply) => {
    if (!req.userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    const userId = req.userId
    const { appId } = req.params as { appId: string }

    const bodyParse = z
      .object({
        reason: z.string().min(10).max(2000),
      })
      .safeParse(req.body)
    if (!bodyParse.success) {
      return reply.status(400).send({ error: { code: "reason_required", message: "Reason required (10-2000 chars)" } })
    }
    const { reason } = bodyParse.data

    const { data: existing, error: fetchError } = await supabase
      .from("published_apps")
      .select("id, deleted_at, slug, workflow_id")
      .eq("id", appId)
      .single()
    if (fetchError || !existing) {
      return reply.status(404).send({ error: { code: "not_found", message: "App not found" } })
    }
    if (!existing.deleted_at) {
      return reply.status(400).send({
        error: {
          code: "app_not_soft_deleted",
          message: "App must be soft-deleted before expunge. Soft-delete first via DELETE /v1/apps/:appId.",
        },
      })
    }

    // THE RELAY DELETE RULE (spec 2026-09-04-sai-local-development §9.3, D18,
    // invariant 9), the same line ee/routes/admin-locations.ts already runs.
    // `collectAppR2Keys` harvests urls straight out of `jobs.output_data`, and
    // under the shared-bucket passthrough a relayed job's output_data holds the
    // FAR end's url — whose key resolves here because both instances share
    // R2_PUBLIC_URL. Expunging an app would otherwise destroy every object the
    // relay target created for it, in one batch, with the far end's job rows
    // still pointing at them. `deletableKeys` is inert without a relay target
    // (it issues no query at all) and this route registers under hasAdmin(),
    // i.e. business self-hosts too — exactly where a relay lives.
    // The app's own runs' executions and their owner's jobs, and which runs
    // are still in flight — read, like the keys, before anything is changed.
    let targets: AppExpungeTargets
    try {
      targets = await collectAppExpungeTargets(appId, (existing.workflow_id as string | null) ?? null)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[admin-expunge] target read failed for ${appId}:`, message)
      return reply.status(500).send({ error: { code: "targets_failed", message } })
    }
    // A running execution's node states are the orchestrator's live state, and
    // a held job's output waits on a reviewer: erasing under either is undone
    // by the next write. Those runs are skipped — nothing of theirs is erased
    // or deleted, the app row stays for the next pass.
    const skipped = targets.skippedRunIds.length
    const appDeleted = skipped === 0

    const harvest = await collectAppR2KeyReport(appId, {
      skipRunIds: new Set(targets.skippedRunIds),
      extraExecutions: targets.unpointedExecutions,
    })
    const r2Keys = await deletableKeys(harvest.keys)
    // A kept video original (or raw clip) (migration 695): claimed off its
    // job's record BEFORE the redaction clears that record, deleted only once
    // its claim ran, and given back once, whichever other path deletes the
    // same object (`reapRecordedObjects`). A claim that did not run stops the
    // expunge here, before anything else is cleared: its record still names
    // the object, and the next attempt reaps it.
    const recordedReap = await refundClaimedRecordedObjects(harvest.recorded ?? [], new Set(r2Keys), "admin-expunge")
    if (recordedReap.failedJobIds.size > 0) {
      console.error(`[admin-expunge] ${appId}: the stored-object record of ${recordedReap.failedJobIds.size} job(s) could not be claimed; expunge stopped before the redaction`)
      return reply.status(500).send({ error: { code: "recorded_claim_failed", message: "Kept originals could not be claimed; try again" } })
    }
    const recordedKeys = new Set((harvest.recorded ?? []).map((r) => r.key))
    // What stays in storage, and why, is told to the admin and written to the
    // audit row — never skipped silently (MEDIUM 3, review of 2026-10-15).
    const deletableSet = new Set(r2Keys)
    const keptKeys = [
      ...harvest.kept,
      ...harvest.keys.filter((k) => !deletableSet.has(k)).map((key) => ({ key, reason: "relay_target" as const })),
    ]
    const keptByReason = keptKeys.reduce<Record<string, number>>(
      (acc, { reason }) => ({ ...acc, [reason]: (acc[reason] ?? 0) + 1 }),
      {},
    )
    const keptListed = keptKeys.slice(0, KEPT_KEYS_LISTED)
    if (keptKeys.length > 0) {
      console.warn(`[admin-expunge] ${appId}: kept ${keptKeys.length} object(s) in storage:`, keptByReason)
    }

    const { error: snapshotError } = await supabase.rpc("expunge_app_snapshots", { p_app_id: appId })
    if (snapshotError) {
      console.error(`[admin-expunge] snapshot RPC failed for ${appId}:`, snapshotError.message)
      return reply.status(500).send({ error: { code: "snapshot_failed", message: snapshotError.message } })
    }

    // Nothing skipped: every run of the app, in one write. Otherwise the
    // finished runs only, by id.
    const runWrites = appDeleted
      ? [() => supabase.from("app_runs").update(appRunContentRedaction()).eq("app_id", appId)]
      : chunked(targets.runIds).map(
          (ids) => () => supabase.from("app_runs").update(appRunContentRedaction()).eq("app_id", appId).in("id", ids),
        )
    for (const write of runWrites) {
      const { error: redactError } = await write()
      if (redactError) {
        console.error(`[admin-expunge] run redact failed for ${appId}:`, redactError.message)
        return reply.status(500).send({ error: { code: "redact_failed", message: redactError.message } })
      }
    }

    let redacted: { executions: number; jobs: number; innerRuns: number; reports: number }
    try {
      redacted = await redactAppExpungeTargets(targets)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[admin-expunge] linked redact failed for ${appId}:`, message)
      return reply.status(500).send({ error: { code: "linked_redact_failed", message } })
    }

    if (appDeleted) {
      const { error: deleteError } = await supabase.from("published_apps").delete().eq("id", appId)
      if (deleteError) {
        console.error(`[admin-expunge] delete failed for ${appId}:`, deleteError.message)
        return reply.status(500).send({ error: { code: "delete_failed", message: deleteError.message } })
      }
    }

    let r2Result: { deleted: number; errors: number; notDeleted?: string[] } = { deleted: 0, errors: 0 }
    if (r2Keys.length > 0) {
      try {
        // A key storage fails to delete is recorded for the retry pass.
        const plain = await deleteKeysRecordingFailures(r2Keys.filter((k) => !recordedKeys.has(k)), "admin-expunge")
        r2Result = { ...plain, deleted: plain.deleted + recordedReap.deleted, errors: plain.errors + recordedReap.errors }
      } catch (err) {
        console.error(`[admin-expunge] R2 batch delete failed for ${appId}:`, err)
      }
    }

    const { error: auditError } = await supabase.from("admin_actions").insert({
      admin_user_id: userId,
      action: "expunge_app",
      target_type: "published_app",
      target_id: appId,
      reason,
      payload: {
        slug: existing.slug,
        r2_keys_count: r2Keys.length,
        r2_deleted: r2Result.deleted,
        r2_errors: r2Result.errors,
        r2_keys_kept: keptKeys.length,
        r2_kept_by_reason: keptByReason,
        r2_kept_keys: keptListed,
        executions_redacted: redacted.executions,
        jobs_redacted: redacted.jobs,
        inner_runs_redacted: redacted.innerRuns,
        reports_redacted: redacted.reports,
        runs_erased: targets.runIds.length,
        runs_skipped: skipped,
        runs_before_run_tag: targets.runsBeforeRunTag,
        app_deleted: appDeleted,
      },
    })
    if (auditError) {
      console.error(`[admin-expunge] audit insert failed for ${appId}:`, auditError.message)
      return reply.send({
        success: true,
        expungedAt: new Date().toISOString(),
        r2KeysCollected: r2Keys.length,
        r2KeysDeleted: r2Result.deleted,
        r2Errors: r2Result.errors,
        r2KeysKept: keptKeys.length,
        r2KeptKeys: keptListed,
        r2KeptKeysTruncated: keptKeys.length > keptListed.length,
        executionsRedacted: redacted.executions,
        jobsRedacted: redacted.jobs,
        innerRunsRedacted: redacted.innerRuns,
        reportsRedacted: redacted.reports,
        runsErased: targets.runIds.length,
        runsSkipped: skipped,
        runsBeforeRunTag: targets.runsBeforeRunTag,
        appDeleted,
        auditWarning: "Audit log insert failed — record manually in admin_actions.",
      })
    }

    return reply.send({
      success: true,
      expungedAt: new Date().toISOString(),
      r2KeysCollected: r2Keys.length,
      r2KeysDeleted: r2Result.deleted,
      r2Errors: r2Result.errors,
      r2KeysKept: keptKeys.length,
      r2KeptKeys: keptListed,
      r2KeptKeysTruncated: keptKeys.length > keptListed.length,
      executionsRedacted: redacted.executions,
      jobsRedacted: redacted.jobs,
      innerRunsRedacted: redacted.innerRuns,
      reportsRedacted: redacted.reports,
      runsErased: targets.runIds.length,
      runsSkipped: skipped,
      runsBeforeRunTag: targets.runsBeforeRunTag,
      appDeleted,
    })
  })
}

/** How many kept keys an expunge lists, in its response and its audit row (all are counted). */
const KEPT_KEYS_LISTED = 500

/** `ids` in lists of at most 100, the size every `.in()` filter here keeps to. */
function chunked(ids: readonly string[]): string[][] {
  const out: string[][] = []
  for (let i = 0; i < ids.length; i += 100) out.push(ids.slice(i, i + 100))
  return out
}
