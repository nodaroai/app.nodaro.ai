import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { fetchAllKieLogs } from "../../providers/kie/credit-lookup.js"
import { formatZodError } from "../../lib/zod-error.js"

const creditAuditSyncBody = z.object({
  token: z.string().min(1, "token is required"),
  mode: z.enum(["theoretical", "actual", "per-task"]).optional(),
  days: z.number().int().min(1).max(30).optional(),
  lookbackMinutes: z.number().int().min(1).max(43200).optional(),
})
import {
  KIE_IMAGE_MODELS, KIE_VIDEO_MODELS, KIE_TEXT_TO_VIDEO_MODELS,
  KIE_VIDEO_TO_VIDEO_MODELS, KIE_MOTION_TRANSFER_MODELS, KIE_VIDEO_UPSCALE_MODELS,
  KIE_LIP_SYNC_MODELS, KIE_MUSIC_MODELS, KIE_TTS_MODELS,
  KIE_AUDIO_ISOLATION_MODELS, KIE_STT_MODELS,
  KIE_SPEECH_TO_VIDEO_MODELS, KIE_SPECIAL_MODELS, LTX_2_5_FAST_AUDIO_TO_VIDEO_MODEL,
  VIDU_Q4_REFERENCE_MODEL,
  MAGI_2_REFERENCE_TO_VIDEO_MODEL,
  KLING_3_OMNI_REFERENCE_MODEL,
  KLING_4_FLASH_KEYFRAME_MODEL,
  KLING_45_PREVIEW_REFERENCE_MODEL,
} from "../../providers/kie/models.js"
import type { KieModelConfig } from "../../providers/kie/models.js"
import { KIE_CREDIT_USD } from "../../providers/kie/models.js"
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { isVideoSecondRateRow } from "@nodaro/render-rules"
import { STATIC_CREDIT_COSTS } from "../billing/credits.js"
import { getAppSettings } from "../../lib/app-settings.js"
import { usageAmount } from "../../lib/usage-amount.js"
import { creditStatusMapFor, type JobCreditFigures } from "../../lib/job-credit-status.js"

// T2V credit overrides: some providers bill differently for text-to-video vs image-to-video.
// Grok mirrors T2V_CREDIT_OVERRIDES, Wan the text heads of wanRun (both @nodaro/shared).
const T2V_CREDIT_OVERRIDES: Record<string, string> = {
  "grok": "grok-i2v",
  "wan": "wan-t2v",
  "wan-turbo": "wan-turbo-t2v",
}

/**
 * How many KIE credits one Nodaro credit is worth — DERIVED from the two rates,
 * never written down.
 *
 * It was hardcoded to 4, which was right only while a Nodaro credit was worth
 * $0.02 (0.02 / 0.005). The ×10 re-denomination made it 0.4, and a stale 4 made
 * this audit read every one of our prices as 10× KIE's bill — i.e. it would
 * report healthy margin on rows that are actually under-recovering, which is
 * the exact failure an audit exists to prevent.
 */
const KIE_CREDITS_PER_NODARO = CREDIT_BASE_USD / KIE_CREDIT_USD

/** One usage_logs row as the "actual" audit reads it. */
export interface AuditUsageLog {
  action: string
  credits_used: number | null
  credits_charged: number | null
  status: string | null
}

/**
 * Credits per base model key (composite ":variant" suffix stripped), counting
 * what each run was CHARGED (`usageAmount`), never the hold it reserved: a run
 * settled below its hold (a ceiling, a measured length) would otherwise read
 * as an overcharge against the provider's cost.
 */
export function usageByBaseModelKey(
  logs: readonly AuditUsageLog[],
): Map<string, { count: number; totalCredits: number; min: number; max: number }> {
  const usageByBaseKey = new Map<string, { count: number; totalCredits: number; min: number; max: number }>()
  for (const log of logs) {
    const baseKey = log.action.split(":")[0]
    const credits = usageAmount(log) ?? 0
    const existing = usageByBaseKey.get(baseKey)
    if (existing) {
      existing.count++
      existing.totalCredits += credits
      existing.min = Math.min(existing.min, credits)
      existing.max = Math.max(existing.max, credits)
    } else {
      usageByBaseKey.set(baseKey, { count: 1, totalCredits: credits, min: credits, max: credits })
    }
  }
  return usageByBaseKey
}

// Build reverse map: KIE model ID → { ourKey, kieCredits, category }
interface ModelMapping {
  ourKey: string
  kieCredits: number      // raw KIE credits from our config
  /** What we charge users: the key's bare row (STATIC_CREDIT_COSTS), or null
   *  when it has none — a key priced only through its composite rows
   *  (`<key>:<length>:<resolution>`…), or priced nowhere. */
  ourCredits: number | null
  category: string
}

// Exported for scripts/kie-actual-billing.mts (A2 audit collection) — the
// KIE-model → our-identifier mapping with all its aliases lives ONLY here;
// re-implementing it in a script would drift.
/** The jobs columns the per-task audit reads. */
export interface AuditJobCredits {
  /** The hold the run reserved (never changes). */
  credits: number | null
  usage_log_id: string | null
}

/**
 * What a job's payer is out, as the per-task audit compares it with the
 * provider's bill: the SETTLED charge off its usage log (the one reader,
 * `settledCharge` via `creditStatusMapFor`), the hold while it is still open,
 * and the hold for a job with no usage log. Never the hold once the run has
 * settled: a run settled below it (a ceiling, a measured length) would read
 * as an overcharge, a refunded one as fully charged.
 */
export function perTaskCharge(
  job: AuditJobCredits,
  usage: ReadonlyMap<string, JobCreditFigures>,
): { charged: number; reserved: number | null; creditStatus: JobCreditFigures["status"] | null } {
  const figures = job.usage_log_id ? usage.get(job.usage_log_id) : undefined
  const reserved = job.credits ?? null
  const charged = figures && figures.status !== "reserved" ? (figures.charged ?? reserved ?? 0) : (reserved ?? 0)
  return { charged, reserved, creditStatus: figures?.status ?? null }
}

export function buildModelMap(): Map<string, ModelMapping[]> {
  const map = new Map<string, ModelMapping[]>()

  function addModels(models: Record<string, KieModelConfig>, category: string) {
    for (const [key, config] of Object.entries(models)) {
      const existing = map.get(config.model) ?? []
      existing.push({
        ourKey: key,
        kieCredits: config.credits,
        ourCredits: STATIC_CREDIT_COSTS[key] ?? null,
        category,
      })
      map.set(config.model, existing)
    }
  }

  addModels(KIE_IMAGE_MODELS, "image")
  addModels(KIE_VIDEO_MODELS, "i2v")

  // For T2V models, apply T2V_CREDIT_OVERRIDES so the audit uses the correct
  // credit key (e.g., grok T2V → grok-i2v, wan T2V → wan-t2v).
  // Without this, the audit compares T2V provider costs against I2V/image credit prices.
  const t2vModels: Record<string, KieModelConfig> = {}
  for (const [key, cfg] of Object.entries(KIE_TEXT_TO_VIDEO_MODELS)) {
    const overrideKey = T2V_CREDIT_OVERRIDES[key]
    if (overrideKey) {
      t2vModels[overrideKey] = { ...cfg, credits: STATIC_CREDIT_COSTS[overrideKey] ? STATIC_CREDIT_COSTS[overrideKey] * KIE_CREDITS_PER_NODARO : cfg.credits }
    } else {
      t2vModels[key] = cfg
    }
  }
  addModels(t2vModels, "t2v")

  addModels(KIE_VIDEO_TO_VIDEO_MODELS, "v2v")
  addModels(KIE_MOTION_TRANSFER_MODELS, "motion")
  addModels(KIE_VIDEO_UPSCALE_MODELS, "upscale")
  addModels(KIE_LIP_SYNC_MODELS, "lip-sync")
  addModels(KIE_MUSIC_MODELS, "music")
  addModels(KIE_TTS_MODELS, "tts")
  addModels(KIE_AUDIO_ISOLATION_MODELS, "isolation")
  addModels(KIE_STT_MODELS, "stt")
  addModels(KIE_SPEECH_TO_VIDEO_MODELS, "s2v")
  addModels(KIE_SPECIAL_MODELS, "special")

  // Suno model-specific endpoints return chirp-* codenames instead of suno/v4 etc.
  // Map them as aliases so they aren't UNMAPPED.
  function addAlias(alias: string, targetKey: string, category: string) {
    const existing = map.get(alias) ?? []
    existing.push({
      ourKey: targetKey,
      kieCredits: STATIC_CREDIT_COSTS[targetKey] ? STATIC_CREDIT_COSTS[targetKey] * KIE_CREDITS_PER_NODARO : 0,
      ourCredits: STATIC_CREDIT_COSTS[targetKey] ?? null,
      category,
    })
    map.set(alias, existing)
  }

  // LTX 2.5 Fast's audio-to-video endpoint runs under `ltx-2.5-fast` (no routing config of its own).
  addAlias(LTX_2_5_FAST_AUDIO_TO_VIDEO_MODEL, "ltx-2.5-fast", "i2v")

  // Suno chirp-* → our model keys
  addAlias("chirp-v4", "suno", "music")
  addAlias("chirp-auk", "suno", "music")           // V4.5
  addAlias("chirp-bluejay", "suno", "music")        // V4.5+
  addAlias("chirp-crow", "suno-v5", "music")        // V5
  addAlias("chirp-hawk", "suno-v6", "music")        // V6 (KIE reports the same backend for V5.5 and every legacy alias, 2026-09-11 probe)
  addAlias("chirp-hawk-wild", "suno-v6_wild", "music") // V6_WILD
  addAlias("chirp-goose", "suno-v6_mini", "music")     // V6_MINI

  // Suno ops endpoints return sourceLabel as model key (no model field in records)
  addAlias("suno-lyrics", "suno-lyrics", "music")
  addAlias("suno-style", "suno-style-boost", "music")

  // Flux Kontext: model-specific endpoint uses "flux-kontext-pro" / "flux-kontext-max"
  // as model names, but records without a model field fall back to sourceLabel "flux-kontext"
  addAlias("flux-kontext-pro", "flux-kontext", "image")
  addAlias("flux-kontext-max", "flux-kontext-max", "image")
  addAlias("flux-kontext", "flux-kontext", "image")

  // VEO record endpoint may return model as "generate" or fall back to sourceLabel "veo-generate".
  // VEO 3.1 Lite is the one tier KIE serves (veo3 and veo3_fast retired 2026-12-09).
  addAlias("veo-generate", "veo3_lite", "i2v")
  addAlias("generate", "veo3_lite", "i2v")
  // ...but records from before the retirement still name VEO 3.1 Quality (KIE `veo3`) and Fast
  // (`veo3_fast`), so an audit of those dates attributes them to the ids they ran as then. Their
  // configs and price rows are gone, so the figures they mapped with then are kept here: only
  // records are read through them (a new run is Lite), and the credit-based pick still tells the
  // three tiers apart on a "generate" record.
  const retiredVeo = (alias: string, ourKey: string, kieCredits: number, ourCredits: number) => {
    map.set(alias, [...(map.get(alias) ?? []), { ourKey, kieCredits, ourCredits, category: "i2v" }])
  }
  retiredVeo("veo3", "veo3", 250, 1000)
  retiredVeo("veo3_fast", "veo3.1", 60, 150)
  for (const alias of ["veo-generate", "generate"]) {
    retiredVeo(alias, "veo3", 400, 1000)
    retiredVeo(alias, "veo3.1", 60, 150)
  }

  // Vidu Q4: one key over two KIE endpoints — the reference-to-video id is not
  // any config's `model`, so map it back to the key that bills it.
  addAlias(VIDU_Q4_REFERENCE_MODEL, "vidu-q4", "i2v")

  // MAGI-2: one key over three KIE task models — the reference-to-video id is
  // not any config's `model` (the image and text ones are), so map it back too.
  addAlias(MAGI_2_REFERENCE_TO_VIDEO_MODEL, "magi-2", "i2v")

  // Kling 3 Omni: one key over two KIE endpoints — the reference endpoint is
  // not any config's `model` (the image endpoint is), so map it back too.
  addAlias(KLING_3_OMNI_REFERENCE_MODEL, "kling-3-omni", "i2v")

  // Kling 4.0 Flash: one key over two KIE endpoints — the keyframe endpoint is
  // not any config's `model` (the reference endpoint is), so map it back too.
  addAlias(KLING_4_FLASH_KEYFRAME_MODEL, "kling-4-flash", "i2v")

  // Kling 4.5 Preview: one key over three KIE endpoints — the reference-to-video
  // id is not any config's `model` (the frame and text ones are), so map it back too.
  addAlias(KLING_45_PREVIEW_REFERENCE_MODEL, "kling-4-5-preview", "i2v")

  return map
}

// Lazy-cached model map (pure function of static imports, safe to cache at module level)
let _cachedModelMap: Map<string, ModelMapping[]> | null = null
function getCachedModelMap() {
  if (!_cachedModelMap) _cachedModelMap = buildModelMap()
  return _cachedModelMap
}

function isSuccessState(state: string | undefined): boolean {
  const s = state?.toLowerCase?.() ?? ""
  return s === "success" || s === "completed" || s === "1" || s === "done"
}

function findBestMapping(mappings: ModelMapping[], avgKieCredits: number): ModelMapping {
  return mappings.length === 1
    ? mappings[0]
    : mappings.reduce((best, m) =>
        Math.abs(m.kieCredits - avgKieCredits) < Math.abs(best.kieCredits - avgKieCredits) ? m : best
      )
}

export async function adminCreditAuditRoutes(app: FastifyInstance) {
  // GET /v1/admin/credit-audit - List recent audit entries
  // Query params: ?mismatch=true&model=kling-3.0&limit=50&offset=0
  app.get("/v1/admin/credit-audit", { preHandler: requireAdmin }, async (request, reply) => {
    const query = request.query as Record<string, string | undefined>
    const limit = Math.min(200, Math.max(1, parseInt(query.limit ?? "50", 10) || 50))
    const offset = Math.max(0, parseInt(query.offset ?? "0", 10) || 0)
    const mismatchOnly = query.mismatch === "true"
    const modelFilter = query.model?.trim() ?? null

    let dbQuery = supabase
      .from("credit_cost_audit")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1)

    if (mismatchOnly) {
      dbQuery = dbQuery.eq("mismatch", true)
    }
    if (modelFilter) {
      dbQuery = dbQuery.eq("model_key", modelFilter)
    }

    const { data, count, error } = await dbQuery
    if (error) return reply.code(500).send({ error: error.message })

    return { data: data ?? [], total: count ?? 0, limit, offset }
  })

  // GET /v1/admin/credit-audit/summary - Aggregated mismatch summary by model
  app.get("/v1/admin/credit-audit/summary", { preHandler: requireAdmin }, async (request, reply) => {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()

    const { data, error } = await supabase
      .from("credit_cost_audit")
      .select("model_key, mismatch")
      .gte("created_at", thirtyDaysAgo)

    if (error) return reply.code(500).send({ error: error.message })

    const summary: Record<string, { total: number; mismatches: number }> = {}
    for (const row of data ?? []) {
      if (!summary[row.model_key]) {
        summary[row.model_key] = { total: 0, mismatches: 0 }
      }
      summary[row.model_key].total++
      if (row.mismatch) summary[row.model_key].mismatches++
    }

    const models = Object.entries(summary)
      .map(([model, stats]) => ({
        model,
        total: stats.total,
        mismatches: stats.mismatches,
        mismatchRate: stats.total > 0 ? (stats.mismatches / stats.total * 100).toFixed(1) + "%" : "0%",
      }))
      .sort((a, b) => b.mismatches - a.mismatches)

    return { data: models, period: "30d" }
  })

  // POST /v1/admin/credit-audit/sync - Fetch KIE logs and compare against our pricing
  // Body: { token, days?: number }
  // token = authorization header from kie.ai session (changes per session)
  // KIE_UNIQUE_ID is read from env (constant per account)
  app.post("/v1/admin/credit-audit/sync", { preHandler: requireAdmin }, async (request, reply) => {
    const parsed = creditAuditSyncBody.safeParse(request.body ?? {})
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    const { token } = parsed.data
    const mode = parsed.data.mode === "actual"
      ? "actual" as const
      : parsed.data.mode === "per-task"
        ? "per-task" as const
        : "theoretical" as const

    // Support both lookbackMinutes (fine-grained) and days (legacy)
    const lookbackMinutes = parsed.data.lookbackMinutes
      ? parsed.data.lookbackMinutes
      : (parsed.data.days ?? 7) * 1440

    const endTime = Date.now()
    const beginTime = endTime - lookbackMinutes * 60_000

    // Fetch all KIE logs for the time window (generic + model-specific endpoints)
    const { records, sources, errors, rawSamples } = await fetchAllKieLogs(token, beginTime, endTime)

    if (records.length === 0) {
      return { mode, lookbackMinutes, message: "No records found", totalRecords: 0, sources, errors, rawSamples, models: [] }
    }

    // Build our model mapping for comparison
    const modelMap = getCachedModelMap()

    // Group by KIE model and aggregate (raw KIE credits)
    const byModel = new Map<string, {
      kieModel: string
      tasks: number
      totalCredits: number
      minCredits: number
      maxCredits: number
      /** Every distinct KIE credit amount observed → how many tasks had that cost */
      costBuckets: Map<number, number>
    }>()

    let successCount = 0
    for (const record of records) {
      if (!isSuccessState(record.state)) continue
      successCount++

      const key = record.model
      const existing = byModel.get(key)
      if (existing) {
        existing.tasks++
        existing.totalCredits += record.consumeCredits
        existing.minCredits = Math.min(existing.minCredits, record.consumeCredits)
        existing.maxCredits = Math.max(existing.maxCredits, record.consumeCredits)
        existing.costBuckets.set(record.consumeCredits, (existing.costBuckets.get(record.consumeCredits) ?? 0) + 1)
      } else {
        byModel.set(key, {
          kieModel: key,
          tasks: 1,
          totalCredits: record.consumeCredits,
          minCredits: record.consumeCredits,
          maxCredits: record.consumeCredits,
          costBuckets: new Map([[record.consumeCredits, 1]]),
        })
      }
    }

    const round2 = (n: number) => Math.round(n * 100) / 100

    // Read markup from DB (admin settings) so audit matches the pricing formula,
    // INCLUDING its integer-domain rounding: expected = ceil(x * (100 + pct) / 100),
    // not ceil(x * (1 + pct/100)). The float form lands a hair above an integer
    // for whole-credit trap bases (720 @ 10% = 792.0000000000001 → 793), which
    // would sit one credit ABOVE what we now actually charge (792) and flag every
    // such KIE model as a phantom UNDERCHARGED (the aggregate/static threshold is
    // diff < -0.5). Same value as before for every non-trap base; pct=0 → ceil(x).
    const settings = await getAppSettings()
    const markupPercent = settings.cost_markup_percent

    // ---------- Per-task mode: match each KIE task to our jobs row by provider_task_id ----------
    // Uses the `provider_task_id` column added in migration 138 (Phase 1 of reconciliation).
    // Surfaces per-task discrepancies that the aggregated `actual` mode hides — e.g.,
    // one outlier task overcharged while the model average looks OK.
    if (mode === "per-task") {
      const successfulRecords = records.filter(
        (r) => isSuccessState(r.state) && r.taskId && r.taskId.length > 0,
      )
      const taskIds = [...new Set(successfulRecords.map((r) => r.taskId))]

      // Batch-fetch matching jobs by provider_task_id (Supabase IN-clause cap ~1000).
      const jobsByTaskId = new Map<string, {
        id: string
        credits: number | null
        credits_actual: number | null
        usage_log_id: string | null
        status: string
        job_type: string | null
        provider_kind: string | null
        user_id: string
      }>()
      const BATCH = 500
      for (let i = 0; i < taskIds.length; i += BATCH) {
        const slice = taskIds.slice(i, i + BATCH)
        const { data } = await supabase
          .from("jobs")
          // `jobs` has no model_identifier (naming it failed the read, so no KIE
          // task ever matched a job); job_type names what ran.
          .select("id, credits, credits_actual, usage_log_id, status, job_type, provider_kind, user_id, provider_task_id")
          .in("provider_task_id", slice)
        for (const j of (data ?? []) as Array<{
          id: string
          credits: number | null
          credits_actual: number | null
          usage_log_id: string | null
          status: string
          job_type: string | null
          provider_kind: string | null
          user_id: string
          provider_task_id: string
        }>) {
          jobsByTaskId.set(j.provider_task_id, {
            id: j.id,
            credits: j.credits,
            credits_actual: j.credits_actual,
            usage_log_id: j.usage_log_id ?? null,
            status: j.status,
            job_type: j.job_type,
            provider_kind: j.provider_kind,
            user_id: j.user_id,
          })
        }
      }

      // What each matched job was CHARGED, off its usage log (one read per
      // batch, the reader the jobs routes use) — compared below, never the hold.
      const usageByLogId = new Map<string, JobCreditFigures>()
      const logIds = [...jobsByTaskId.values()].map((j) => j.usage_log_id)
      for (let i = 0; i < logIds.length; i += BATCH) {
        for (const [id, figures] of await creditStatusMapFor(logIds.slice(i, i + BATCH))) usageByLogId.set(id, figures)
      }

      type TaskDiff = {
        kieTaskId: string
        kieModel: string
        kieCredits: number
        ourJobId: string | null
        /** What the run was charged (its usage log's settled charge; the hold while still open). */
        ourCredits: number | null
        /** The hold it reserved. */
        ourCreditsReserved: number | null
        ourCreditStatus: JobCreditFigures["status"] | null
        ourCreditsActual: number | null
        ourModelIdentifier: string | null
        ourProviderKind: string | null
        expectedCredits: number
        diff: number | null
        diffPercent: number | null
        status: "OK" | "UNMATCHED" | "UNDERCHARGED" | "OVERCHARGED"
      }
      const taskDiffs: TaskDiff[] = []
      for (const record of successfulRecords) {
        const providerCostInCredits = record.consumeCredits / KIE_CREDITS_PER_NODARO
        const expectedCredits = Math.ceil((providerCostInCredits * (100 + markupPercent)) / 100)
        const job = jobsByTaskId.get(record.taskId)
        if (!job) {
          taskDiffs.push({
            kieTaskId: record.taskId,
            kieModel: record.model,
            kieCredits: record.consumeCredits,
            ourJobId: null,
            ourCredits: null,
            ourCreditsReserved: null,
            ourCreditStatus: null,
            ourCreditsActual: null,
            ourModelIdentifier: null,
            ourProviderKind: null,
            expectedCredits,
            diff: null,
            diffPercent: null,
            status: "UNMATCHED",
          })
          continue
        }
        const { charged: ourCredits, reserved: ourCreditsReserved, creditStatus: ourCreditStatus } = perTaskCharge(job, usageByLogId)
        const diff = ourCredits - expectedCredits
        const diffPercent = expectedCredits > 0 ? round2((diff / expectedCredits) * 100) : null
        let status: TaskDiff["status"] = "OK"
        // Tolerance: ±1 credit is normal rounding noise.
        if (diff < -1) status = "UNDERCHARGED"
        else if (diff > 1) status = "OVERCHARGED"

        taskDiffs.push({
          kieTaskId: record.taskId,
          kieModel: record.model,
          kieCredits: record.consumeCredits,
          ourJobId: job.id,
          ourCredits,
          ourCreditsReserved,
          ourCreditStatus,
          ourCreditsActual: job.credits_actual ?? null,
          ourModelIdentifier: job.job_type,
          ourProviderKind: job.provider_kind,
          expectedCredits,
          diff,
          diffPercent,
          status,
        })
      }

      // Sort: mismatches first, then by absolute diff descending.
      taskDiffs.sort((a, b) => {
        const aBad = a.status !== "OK"
        const bBad = b.status !== "OK"
        if (aBad && !bBad) return -1
        if (!aBad && bBad) return 1
        return Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0)
      })

      const unmatched = taskDiffs.filter((d) => d.status === "UNMATCHED").length
      const underchargedCount = taskDiffs.filter((d) => d.status === "UNDERCHARGED").length
      const overchargedCount = taskDiffs.filter((d) => d.status === "OVERCHARGED").length

      return {
        mode: "per-task" as const,
        lookbackMinutes,
        markupPercent: settings.cost_markup_percent,
        totalRecords: records.length,
        successRecords: successCount,
        matchedJobs: taskDiffs.length - unmatched,
        unmatched,
        undercharged: underchargedCount,
        overcharged: overchargedCount,
        sources, errors, rawSamples,
        tasks: taskDiffs,
      }
    }

    // ---------- Actual mode: compare KIE cost vs what we ACTUALLY charged ----------
    if (mode === "actual") {
      const since = new Date(beginTime).toISOString()
      const until = new Date(endTime).toISOString()

      // Fetch usage_logs for the time window (paginated, up to 10k rows)
      const allUsageLogs: AuditUsageLog[] = []
      let usageOffset = 0
      const USAGE_PAGE = 1000
      while (usageOffset < 10_000) {
        const { data } = await supabase
          .from("usage_logs")
          .select("action, credits_used, credits_charged, status")
          .gte("created_at", since)
          .lte("created_at", until)
          .neq("status", "refunded")
          .range(usageOffset, usageOffset + USAGE_PAGE - 1)
        if (!data || data.length === 0) break
        allUsageLogs.push(...(data as typeof allUsageLogs))
        if (data.length < USAGE_PAGE) break
        usageOffset += USAGE_PAGE
      }

      const usageByBaseKey = usageByBaseModelKey(allUsageLogs)

      const actualResults = []
      for (const [kieModel, stats] of byModel) {
        const mappings = modelMap.get(kieModel)
        const avgKieCredits = round2(stats.totalCredits / stats.tasks)
        const providerCostInCredits = round2(avgKieCredits / KIE_CREDITS_PER_NODARO)
        const expectedCredits = Math.ceil((providerCostInCredits * (100 + markupPercent)) / 100)

        if (!mappings?.length) {
          actualResults.push({
            kieModel, ourKey: null, category: "unknown",
            kieTasks: stats.tasks, ourJobs: 0,
            avgKieCredits, providerCostInCredits, expectedCredits,
            actualAvgCredits: null, actualMin: null, actualMax: null,
            diff: null, diffPercent: null,
            status: "UNMAPPED" as const,
            variable: stats.minCredits !== stats.maxCredits,
          })
          continue
        }

        const mapping = findBestMapping(mappings, avgKieCredits)

        const possibleKeys = [...new Set(mappings.map(m => m.ourKey))]
        let totalOurJobs = 0
        let totalOurCredits = 0
        let ourMin = Infinity
        let ourMax = -Infinity

        for (const key of possibleKeys) {
          const usage = usageByBaseKey.get(key)
          if (usage) {
            totalOurJobs += usage.count
            totalOurCredits += usage.totalCredits
            ourMin = Math.min(ourMin, usage.min)
            ourMax = Math.max(ourMax, usage.max)
          }
        }

        if (totalOurJobs === 0) {
          actualResults.push({
            kieModel, ourKey: possibleKeys.join(", "), category: mapping.category,
            kieTasks: stats.tasks, ourJobs: 0,
            avgKieCredits, providerCostInCredits, expectedCredits,
            actualAvgCredits: null, actualMin: null, actualMax: null,
            diff: null, diffPercent: null,
            status: "UNMATCHED" as const,
            variable: stats.minCredits !== stats.maxCredits,
          })
          continue
        }

        const actualAvgCredits = round2(totalOurCredits / totalOurJobs)
        const diff = round2(actualAvgCredits - expectedCredits)
        const diffPercent = expectedCredits > 0 ? round2((diff / expectedCredits) * 100) : null

        let status: "OK" | "UNDERCHARGED" | "OVERCHARGED" = "OK"
        if (diff < -0.5) status = "UNDERCHARGED"
        else if (expectedCredits > 0 && diffPercent != null && diffPercent > 100) status = "OVERCHARGED"

        actualResults.push({
          kieModel,
          ourKey: possibleKeys.length === 1 ? possibleKeys[0] : possibleKeys.join(", "),
          category: mapping.category,
          kieTasks: stats.tasks, ourJobs: totalOurJobs,
          avgKieCredits, providerCostInCredits, expectedCredits,
          actualAvgCredits,
          actualMin: ourMin === Infinity ? null : ourMin,
          actualMax: ourMax === -Infinity ? null : ourMax,
          diff, diffPercent, status,
          variable: stats.minCredits !== stats.maxCredits || (ourMin !== ourMax && ourMin !== Infinity),
        })
      }

      actualResults.sort((a, b) => {
        if (a.status !== "OK" && b.status === "OK") return -1
        if (a.status === "OK" && b.status !== "OK") return 1
        return Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0)
      })

      const actualMismatches = actualResults.filter(r => r.status !== "OK").length
      return {
        mode: "actual" as const,
        lookbackMinutes,
        markupPercent: settings.cost_markup_percent,
        totalRecords: records.length,
        successRecords: successCount,
        totalUsageLogs: allUsageLogs.length,
        uniqueModels: byModel.size,
        mismatches: actualMismatches,
        sources, errors, rawSamples,
        models: actualResults,
      }
    }

    // ---------- Theoretical mode: compare KIE cost vs our pricing table ----------
    // Compare: provider KIE credits vs what we charge users
    const results = []
    for (const [kieModel, stats] of byModel) {
      const mappings = modelMap.get(kieModel)
      const avgKieCredits = round2(stats.totalCredits / stats.tasks)
      // What the provider actually costs us in Nodaro credit units
      const providerCostInCredits = round2(avgKieCredits / KIE_CREDITS_PER_NODARO)
      // What we SHOULD charge given the markup setting
      const expectedCredits = Math.ceil((providerCostInCredits * (100 + markupPercent)) / 100)

      if (!mappings?.length) {
        results.push({
          kieModel,
          ourKey: null,
          category: "unknown",
          tasks: stats.tasks,
          providerCredits: avgKieCredits,
          providerMin: stats.minCredits,
          providerMax: stats.maxCredits,
          ourCredits: null,
          providerCostInCredits,
          expectedCredits,
          diff: null,
          diffPercent: null,
          status: "UNMAPPED",
          variable: stats.minCredits !== stats.maxCredits,
        })
        continue
      }

      // When multiple keys map to same KIE model, pick the one whose
      // KIE credits are closest to the actual average
      const mapping = findBestMapping(mappings, avgKieCredits)

      // Collect ALL credit tiers for this model (base + composite like key:5s, key:10s:audio)
      const allTiers: number[] = []
      for (const m of mappings) {
        if (STATIC_CREDIT_COSTS[m.ourKey] !== undefined) {
          allTiers.push(STATIC_CREDIT_COSTS[m.ourKey])
        }
        const prefix = m.ourKey + ":"
        for (const k of Object.keys(STATIC_CREDIT_COSTS)) {
          // A rate row is the price of thousands of seconds, not of a task.
          if (k.startsWith(prefix) && !isVideoSecondRateRow(k)) allTiers.push(STATIC_CREDIT_COSTS[k])
        }
      }

      const isVariable = stats.minCredits !== stats.maxCredits
      const hasTiers = allTiers.length > 1
      // A billed amount is judged by the row a task of the key is CHARGED at:
      // its bare row (`ourCredits`). A row other than that one covering the
      // amount says only that SOME charge of the key covers it — the
      // provider's records do not say which row each task was charged at — so
      // such an amount is CHECK_TIERS, never OK; one no row covers is
      // UNDERPRICED (every charge of the key is below it). A key with no bare
      // row is priced only through its composite rows (per length, per
      // resolution…): the charged row is never known, so every amount some
      // row covers is CHECK_TIERS. The breakdown names the cheapest covering
      // row of each amount.
      const chargedRow = mapping.ourCredits
      const compositeOnly = chargedRow === null && allTiers.length > 0
      const requiredFor = (kieCost: number) => Math.ceil(((kieCost / KIE_CREDITS_PER_NODARO) * (100 + markupPercent)) / 100)
      /** Each billed amount with the cheapest row that covers it (the dearest row when none does). */
      const breakdownOf = () =>
        [...stats.costBuckets].map(([kieCost, count]) => {
          const required = requiredFor(kieCost)
          const coveringTiers = allTiers.filter(t => t >= required).sort((a, b) => a - b)
          const covered = coveringTiers.length > 0
          return { kieCost, tasks: count, required, bestTier: covered ? coveringTiers[0]! : Math.max(...allTiers), covered }
        })

      // For variable models with tiers, and keys priced only through composite
      // rows: validate EACH observed cost level against our actual tier
      // pricing, not the meaningless average.
      // For fixed-cost or single-tier models: compare normally.
      let status = "OK"
      let diff: number | null
      let diffPercent: number | null
      let tierBreakdown: { kieCost: number; tasks: number; required: number; bestTier: number; covered: boolean }[] | undefined

      if ((isVariable && hasTiers) || compositeOnly) {
        // Per-cost-level validation
        tierBreakdown = breakdownOf()
        const uncovered = tierBreakdown.filter(t => !t.covered)
        // A level the charged row itself covers is matched; any other covered level is only covered by some row.
        const coveredByOtherRow = tierBreakdown.some(t => t.covered && (chargedRow === null || chargedRow < t.required))
        diffPercent = null
        if (uncovered.length > 0) {
          status = "UNDERPRICED"
          diff = Math.min(0, ...uncovered.map(t => t.bestTier - t.required))
        } else if (coveredByOtherRow) {
          // Covered by some row, not known to be charged at one: no diff to show.
          status = "CHECK_TIERS"
          diff = null
        } else {
          diff = 0
        }
      } else {
        // Fixed-cost model: compare directly (a key priced nowhere at 0)
        diff = round2((mapping.ourCredits ?? 0) - expectedCredits)
        diffPercent = expectedCredits > 0
          ? round2((diff / expectedCredits) * 100)
          : null
        if (diff < -0.5) {
          // Below the bare row: a dearer row that covers the cost makes it a
          // tier to check, never a match; none does: under-priced.
          const levels = chargedRow !== null && hasTiers ? breakdownOf() : []
          if (levels.length > 0 && levels.every(t => t.covered)) {
            status = "CHECK_TIERS"
            tierBreakdown = levels
            diff = null
            diffPercent = null
          } else {
            status = "UNDERPRICED"
          }
        } else if (expectedCredits > 0 && diffPercent != null && diffPercent > 100) {
          status = "OVERPRICED"
        }
      }

      results.push({
        kieModel,
        ourKey: mappings.length === 1 ? mapping.ourKey : mappings.map(m => m.ourKey).join(", "),
        category: mapping.category,
        tasks: stats.tasks,
        providerCredits: avgKieCredits,
        providerMin: stats.minCredits,
        providerMax: stats.maxCredits,
        ourCredits: mapping.ourCredits,
        providerCostInCredits,
        expectedCredits,
        diff,
        diffPercent,
        status,
        variable: isVariable,
        ...(tierBreakdown ? { tierBreakdown } : {}),
      })
    }

    // Sort: mismatches first, then by largest absolute diff
    results.sort((a, b) => {
      if (a.status !== "OK" && b.status === "OK") return -1
      if (a.status === "OK" && b.status !== "OK") return 1
      return Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0)
    })

    const mismatches = results.filter(r => r.status !== "OK")

    return {
      mode: "theoretical" as const,
      lookbackMinutes,
      markupPercent: settings.cost_markup_percent,
      totalRecords: records.length,
      successRecords: successCount,
      uniqueModels: byModel.size,
      mismatches: mismatches.length,
      sources,
      errors,
      rawSamples,
      models: results,
    }
  })
}
