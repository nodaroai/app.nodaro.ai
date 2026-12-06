import type { FastifyInstance } from "fastify"
import { config } from "../../lib/config.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { KIE_API_BASE } from "../../providers/kie/client.js"
import { insertKieCreditSnapshot, kieCreditReadingsBetween, type KieCreditReadings } from "../billing/kie-credit-snapshots.js"

/**
 * Fetch current KIE.ai account credit balance from their API.
 * Endpoint: GET https://api.kie.ai/api/v1/chat/credit
 */
export async function fetchKieCredits(): Promise<number | null> {
  const apiKey = config.KIE_API_KEY
  if (!apiKey) return null

  try {
    const res = await fetch(`${KIE_API_BASE}/api/v1/chat/credit`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    })

    if (!res.ok) {
      console.error(`[KIE Credits] HTTP ${res.status}: ${await res.text()}`)
      return null
    }

    const data = (await res.json()) as { code: number; msg: string; data: number }
    if (data.code !== 200) {
      console.error(`[KIE Credits] API error code ${data.code}: ${data.msg}`)
      return null
    }

    return data.data
  } catch (err) {
    console.error("[KIE Credits] Fetch failed:", err)
    return null
  }
}

/**
 * Record a KIE credit snapshot in the database, stamped with this
 * environment (ee/billing/kie-credit-snapshots.ts).
 * Called by the hourly cron job.
 */
export async function recordKieCreditSnapshot(): Promise<{ credits: number } | null> {
  const credits = await fetchKieCredits()
  if (credits === null) return null

  const error = await insertKieCreditSnapshot(credits)
  if (error) {
    console.error("[KIE Credits] Failed to insert snapshot:", error)
    return null
  }

  return { credits }
}

/**
 * The readings recorded within the last `hoursBack` hours, oldest first: this
 * environment's, else every environment's, marked (kie-credit-snapshots.ts
 * `kieCreditReadingsBetween`). Never throws: a failed read is logged and
 * answers no readings. Used by the low-balance runway check
 * (kie-low-balance-alert.ts), which needs a window wide enough to reliably
 * contain a reading ~24h old even if an hourly cron run or two was missed —
 * hence the caller passing 36h rather than exactly 24h — and by the video
 * route's balance check.
 */
export async function fetchKieCreditReadingsSince(hoursBack: number): Promise<KieCreditReadings> {
  const since = new Date(Date.now() - hoursBack * 3_600_000).toISOString()
  try {
    return await kieCreditReadingsBetween(since)
  } catch (err) {
    console.error("[KIE Credits] Failed to fetch recent snapshots:", err instanceof Error ? err.message : String(err))
    return { rows: [], sameEnvironment: true }
  }
}

export async function adminKieCreditsRoutes(app: FastifyInstance) {
  /**
   * GET /v1/admin/kie-credits
   * Returns current KIE.ai credit balance + recent history snapshots.
   * Query params: ?days=7 (default 7, max 90)
   */
  app.get("/v1/admin/kie-credits", { preHandler: requireAdmin }, async (request, reply) => {
    const query = request.query as Record<string, string | undefined>
    const days = Math.min(90, Math.max(1, parseInt(query.days ?? "7", 10) || 7))

    // Fetch live balance from KIE API
    const currentCredits = await fetchKieCredits()

    // Fetch historical snapshots: this environment's, else every environment's, marked.
    const since = new Date(Date.now() - days * 86400_000).toISOString()
    let readings: KieCreditReadings
    try {
      readings = await kieCreditReadingsBetween(since)
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }

    // Compute consumption stats from snapshots
    const history = [...readings.rows]
    let totalConsumed = 0
    let peakCredits = 0
    let minCredits = Infinity

    for (let i = 0; i < history.length; i++) {
      const credits = history[i].credits
      if (credits > peakCredits) peakCredits = credits
      if (credits < minCredits) minCredits = credits
      if (i > 0) {
        const diff = history[i - 1].credits - credits
        if (diff > 0) totalConsumed += diff // Only count decreases as consumption
      }
    }

    if (history.length === 0) {
      minCredits = 0
    }

    return {
      currentCredits,
      configured: !!config.KIE_API_KEY,
      days,
      history,
      // False: this environment kept no reading in the period, so the history is every environment's.
      sameEnvironment: readings.sameEnvironment,
      stats: {
        totalConsumed,
        peakCredits,
        minCredits,
        snapshotCount: history.length,
      },
    }
  })
}
