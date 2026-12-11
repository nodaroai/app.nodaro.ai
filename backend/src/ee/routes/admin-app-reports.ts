import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { providerDetailsHidden } from "../../lib/provider-details.js"
import { withoutProviderNames, withoutProviderNamesDeep } from "../../lib/provider-names.js"
import { supabase } from "../../lib/supabase.js"
import { requireAdmin } from "../middleware/require-admin.js"

/** Admin surface for `app_reports` — the generic diagnostic inbox any node
 *  can write to (missing pickers, model rejections, internal errors, …).
 *  List + triage only; writing happens through lib/app-reports.ts, never
 *  through this API.
 *
 *  Where the deployment hides its provider details (lib/provider-details.ts)
 *  the list is served without them: no report of a kind that exists to tell
 *  what generations cost the platform (`PROVIDER_COST_REPORT_KINDS`), no
 *  provider or provider kind on a report or its job, no failed job's
 *  `errorDetail` (the provider's own words), and the provider names in the
 *  platform's own text (titles, errors, diagnostics) replaced. What the user
 *  wrote (a prompt) is served as it is. Off, every answer is as before. */

const updateReportBody = z.object({
  status: z.enum(["new", "reviewed", "resolved", "dismissed"]),
})

const reportIdParams = z.object({ id: z.string().uuid() })

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The report kinds that exist to tell what generations cost the platform, and
 * name the provider that served them: jobs charged under their provider cost,
 * a model switched off for it (or one that could not be), a run the cost check
 * stopped. Not listed where provider details are hidden. Held to their
 * writers' own constants (`COST_SHORTFALL_REPORT_KINDS`,
 * `DEFAULT_SEND_UNCOVERED_REPORT_KIND`) by admin-app-reports.test.ts.
 */
export const PROVIDER_COST_REPORT_KINDS: readonly string[] = [
  "cost-shortfall-job",
  "model-auto-paused",
  "model-auto-pause-failed",
  "default-send-uncovered",
]

/**
 * A report payload's keys never served where provider details are hidden:
 * which provider served the job (`provider`, `providerKind`), and a failed
 * job's `errorDetail` (lib/app-report-sweep.ts copies `jobs.error_detail`):
 * the provider's own words about the failure, which replacing names in them
 * does not make safe to show. And an internal error's `stack`
 * (lib/http-errors.ts): its frames name the code that called a provider
 * (a provider's error class, its client's methods), identifiers the name
 * rule leaves alone.
 */
const PROVIDER_PAYLOAD_KEYS: ReadonlySet<string> = new Set(["provider", "providerKind", "errorDetail", "stack"])

/** A report payload's keys that hold what the user wrote: served as written, never rewritten. */
const USER_TEXT_PAYLOAD_KEYS: ReadonlySet<string> = new Set(["prompt", "promptTemplate"])

/**
 * Why a blocked result's kept charge is still open, as served where provider
 * details are hidden: waiting on the alternate route reads as the settle that
 * has not landed yet (lib/content-check-charge.ts `KEPT_CHARGE_RETRY_REASONS`).
 */
const ROUTED_REASON = "routed_pending"
const ROUTED_REASON_SERVED = "settle_not_landed"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** A report's payload without its provider keys, the platform's text in it with provider names replaced. */
function payloadWithoutProviderDetails(payload: unknown): unknown {
  if (!isRecord(payload)) return withoutProviderNamesDeep(payload)
  return Object.fromEntries(
    Object.entries(payload)
      .filter(([key]) => !PROVIDER_PAYLOAD_KEYS.has(key))
      .map(([key, value]) => {
        if (USER_TEXT_PAYLOAD_KEYS.has(key)) return [key, value]
        if (key === "reason" && value === ROUTED_REASON) return [key, ROUTED_REASON_SERVED]
        return [key, withoutProviderNamesDeep(value)]
      }),
  )
}

/** A report's job context without the provider that served it, its failure sentence with provider names replaced. */
function jobWithoutProviderDetails(job: unknown): unknown {
  if (!isRecord(job)) return job
  const { provider: _provider, ...rest } = job
  return { ...rest, error_message: withoutProviderNames(rest.error_message as string | null | undefined) ?? null }
}

/** A listed report as served where provider details are hidden (see the module note). */
function reportWithoutProviderDetails(report: Record<string, unknown>): Record<string, unknown> {
  return {
    ...report,
    title: typeof report.title === "string" ? withoutProviderNames(report.title) : report.title,
    payload: payloadWithoutProviderDetails(report.payload),
    job: jobWithoutProviderDetails(report.job),
  }
}

/** The kinds a hidden deployment lists none of, as a PostgREST `in` list. */
function providerCostKindsList(): string {
  return `(${PROVIDER_COST_REPORT_KINDS.map((kind) => `"${kind}"`).join(",")})`
}

/** Job context attached to each listed report (all best-effort; null when the
 *  report has no job or the job row is gone). `source`/`source_detail` are the
 *  jobs provenance columns (migration 282: mcp | web | cli | sdk | app | api |
 *  …); orchestrated jobs carry them on the EXECUTION instead — trigger type +
 *  mcp client — and app runs resolve to the published app's slug via app_runs. */
interface ReportJobInfo {
  readonly status: string | null
  readonly model_identifier: string | null
  readonly provider: string | null
  readonly error_message: string | null
  readonly source: string | null
  readonly source_detail: string | null
  readonly workflow_execution_id: string | null
  readonly execution_trigger: string | null
  readonly mcp_client: string | null
  readonly app_slug: string | null
}

/** Batch-resolve user emails + job/execution/app-run context for a page of
 *  reports. Enrichment is best-effort by design: any lookup error degrades to
 *  nulls rather than failing the list. */
async function enrichReports(rows: Array<Record<string, unknown>>): Promise<Array<Record<string, unknown>>> {
  const userIds = [...new Set(rows.map((r) => r.user_id).filter(Boolean))] as string[]
  const jobIds = [...new Set(rows.map((r) => r.job_id).filter(Boolean))] as string[]

  const [{ data: users }, { data: jobs }] = await Promise.all([
    userIds.length > 0
      ? ((supabase.from("profiles") as any).select("id, email").in("id", userIds) as Promise<{ data: any[] | null }>)
      : Promise.resolve({ data: [] }),
    jobIds.length > 0
      ? ((supabase.from("jobs") as any)
          .select("id, status, model_identifier, provider, error_message, source, source_detail, workflow_execution_id")
          .in("id", jobIds) as Promise<{ data: any[] | null }>)
      : Promise.resolve({ data: [] }),
  ])
  const userMap = new Map((users ?? []).map((u: any) => [u.id, u.email]))

  // Orchestrated jobs: the caller lives on the execution (trigger type + mcp
  // client), and an app_runs row means the run came from a published app.
  // Execution-keyed reports (kind execution-failure) carry execution_id on the
  // report row itself — resolve those through the same lookups.
  const executionIds = [...new Set([
    ...(jobs ?? []).map((j: any) => j.workflow_execution_id),
    ...rows.map((r) => r.execution_id),
  ].filter(Boolean))] as string[]
  const [{ data: executions }, { data: appRuns }] = executionIds.length > 0
    ? await Promise.all([
        (supabase.from("workflow_executions") as any).select("id, trigger_type, mcp_client").in("id", executionIds) as Promise<{ data: any[] | null }>,
        (supabase.from("app_runs") as any).select("execution_id, app_id").in("execution_id", executionIds) as Promise<{ data: any[] | null }>,
      ])
    : [{ data: [] }, { data: [] }]
  const executionMap = new Map((executions ?? []).map((e: any) => [e.id, e]))
  const appRunMap = new Map((appRuns ?? []).map((r: any) => [r.execution_id, r.app_id]))

  const appIds = [...new Set([...appRunMap.values()].filter(Boolean))] as string[]
  const { data: apps } = appIds.length > 0
    ? await ((supabase.from("published_apps") as any).select("id, slug").in("id", appIds) as Promise<{ data: any[] | null }>)
    : { data: [] as any[] }
  const appSlugMap = new Map((apps ?? []).map((a: any) => [a.id, a.slug]))

  const jobMap = new Map(
    (jobs ?? []).map((j: any) => {
      const execution = j.workflow_execution_id ? executionMap.get(j.workflow_execution_id) : undefined
      const appId = j.workflow_execution_id ? appRunMap.get(j.workflow_execution_id) : undefined
      const info: ReportJobInfo = {
        status: j.status ?? null,
        model_identifier: j.model_identifier ?? null,
        provider: j.provider ?? null,
        error_message: j.error_message ?? null,
        source: j.source ?? null,
        source_detail: j.source_detail ?? null,
        workflow_execution_id: j.workflow_execution_id ?? null,
        execution_trigger: (execution as any)?.trigger_type ?? null,
        mcp_client: (execution as any)?.mcp_client ?? null,
        app_slug: appId ? ((appSlugMap.get(appId) as string | undefined) ?? null) : null,
      }
      return [j.id, info]
    }),
  )

  return rows.map((r) => {
    const reportExecution = r.execution_id ? executionMap.get(r.execution_id) : undefined
    const reportAppId = r.execution_id ? appRunMap.get(r.execution_id) : undefined
    return {
      ...r,
      user_email: r.user_id ? ((userMap.get(r.user_id) as string | undefined) ?? null) : null,
      job: r.job_id ? (jobMap.get(r.job_id) ?? null) : null,
      execution: reportExecution
        ? {
            trigger_type: (reportExecution as any).trigger_type ?? null,
            mcp_client: (reportExecution as any).mcp_client ?? null,
            app_slug: reportAppId ? ((appSlugMap.get(reportAppId) as string | undefined) ?? null) : null,
          }
        : null,
    }
  })
}

export async function adminAppReportsRoutes(app: FastifyInstance): Promise<void> {
  // List reports, newest first, with filters + pagination.
  app.get("/v1/admin/app-reports", { preHandler: requireAdmin }, async (req, reply) => {
    const { offset = "0", limit = "50", kind, appSlug, node, status, userId, excludeUserIds } = req.query as {
      offset?: string; limit?: string; kind?: string; appSlug?: string; node?: string; status?: string
      userId?: string; excludeUserIds?: string
    }
    const from = parseInt(offset, 10)
    const size = Math.min(parseInt(limit, 10) || 50, 100)

    let query = supabase
      .from("app_reports" as "assets")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(from, from + size - 1) as unknown as ReturnType<typeof supabase.from>

    if (kind) query = (query as any).eq("kind", kind)
    if (appSlug) query = (query as any).eq("app_slug", appSlug)
    if (node) query = (query as any).eq("node", node)
    if (status) query = (query as any).eq("status", status)
    if (userId && UUID_RE.test(userId)) query = (query as any).eq("user_id", userId)
    if (excludeUserIds) {
      // Strictly UUIDs only — these ids are interpolated into a PostgREST
      // `or` expression, so anything else is dropped, never passed through.
      const ids = excludeUserIds.split(",").filter((id) => UUID_RE.test(id))
      if (ids.length > 0) {
        // user_id is nullable (platform-internal reports): a plain NOT IN
        // would drop the NULL rows too, so keep them explicitly.
        query = (query as any).or(`user_id.is.null,user_id.not.in.(${ids.join(",")})`)
      }
    }
    // In the query, so the total and every page count only what is served.
    const hidden = providerDetailsHidden()
    if (hidden) query = (query as any).not("kind", "in", providerCostKindsList())

    const { data, error, count } = await (query as any)
    if (error) return reply.status(500).send({ error: { message: withoutProviderNames(error.message as string) } })
    const reports = await enrichReports(data ?? [])
    return reply.send({ data: hidden ? reports.map(reportWithoutProviderDetails) : reports, total: count ?? 0 })
  })

  // Update a report's triage status.
  app.patch("/v1/admin/app-reports/:id", { preHandler: requireAdmin }, async (req, reply) => {
    const paramsResult = reportIdParams.safeParse(req.params)
    if (!paramsResult.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: paramsResult.error.issues[0]?.message ?? "Invalid id" } })
    }
    const bodyResult = updateReportBody.safeParse(req.body ?? {})
    if (!bodyResult.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: bodyResult.error.issues[0]?.message ?? "Invalid request" } })
    }
    const { error } = await (supabase
      .from("app_reports" as "assets")
      .update({ status: bodyResult.data.status })
      .eq("id", paramsResult.data.id) as any)
    if (error) return reply.status(500).send({ error: { message: withoutProviderNames(error.message as string) } })
    return reply.send({ ok: true })
  })
}
