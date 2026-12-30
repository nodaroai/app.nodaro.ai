import type { LlmCreditRung } from "@nodaro/shared/llm-models"
import {
  keepPreviousData,
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import { createClient } from "@/lib/supabase"
import { hasAdmin } from "@/lib/edition"
import { queryKeys } from "@/lib/query-keys"
import { FIRST_TOUCH_UNKNOWN } from "@/ee/components/admin/journey/channels"
import { jobFiltersKey, serverParams, type AdminJobFilters } from "@/ee/app/(admin)/admin/jobs/jobs-filters"
import { nearestPricesOf, type NearestPrices } from "@/ee/lib/price-sheet-types"
import {
  getAuthHeaders,
  fetchAdminNodeDefaults,
  updateAdminNodeDefault,
  deleteAdminNodeDefault,
  fetchAdminTrends,
  fetchNodaroMotionMasking,
  saveNodaroMotionMasking,
  createAdminTrend,
  fetchAdminTrend,
  patchAdminTrend,
  saveAdminTrendDraft,
  storeAdminTrendMedia,
  fetchAdminTrendTestRuns,
  startAdminTrendTestRun,
  fetchAdminTrendRunPrompt,
  promoteAdminTrendExample,
  reorderAdminTrendExamples,
  removeAdminTrendExample,
  publishAdminTrend,
  unpublishAdminTrend,
  archiveAdminTrend,
  restoreAdminTrend,
  deleteAdminTrendTestRun,
  fetchTrendEngineEnvironments,
  startAdminTrendFaceMask,
  approveAdminTrendFaceMask,
  clearAdminTrendFaceMask,
  fetchAdminTrendFaceMaskJob,
  startAdminTrendFaceMaskVariants,
  advanceAdminTrendFaceMaskVariants,
  saveAdminTrendSceneDescription,
  startAdminTrendUpscale,
  applyAdminTrendUpscale,
  discardAdminTrendUpscale,
  startAdminTrendCrop,
  cropAdminTrendFrame,
  dismissAdminTrendCrop,
  fetchAdminTrendUpscaleJob,
  type AdminTrendUpscaleResolution,
  type AdminTrendUpscaleTarget,
  type AdminTrendSceneDescriptionWhich,
  type AdminTrendCropAspect,
  type AdminTrendFrameCrop,
  fetchAdminTrendTags,
  saveAdminTrendTagLabels,
  type AdminTrendMediaKind,
  type AdminTrendPromptMode,
  type AdminTrendRun,
  type TrendBadge,
  type TrendDraftBody,
  type TrendLocalizedText,
  type TrendTestRunRequest,
} from "@/lib/api"

/**
 * The server's own message, when it has one to give.
 *
 * These hooks all threw a hardcoded string, so a refusal that took the trouble
 * to explain itself — the platform-operator gate's `operator_required`, which
 * tells an admin that adminship alone is not enough on this deployment — reached
 * the screen as "Failed to adjust credits". The fallback stays for responses
 * with no body (a proxy 502, a network-shaped failure).
 */
export async function adminError(res: Response, fallback: string): Promise<Error> {
  return adminErrorOf(await res.json().catch(() => null), fallback)
}

/** `adminError` of a refusal's body already read. */
function adminErrorOf(read: unknown, fallback: string): Error {
  const body = read as { error?: { message?: string } } | null
  return new Error(body?.error?.message || fallback)
}

/**
 * A price refused because no stored price is charged exactly what was sent
 * (a deployment that hides its provider details, where an admin types the
 * charged price): the server's message, and the nearest prices that can be
 * charged, below and above (null on a side that has none).
 */
export class PriceNotChargeableError extends Error {
  readonly nearest: NearestPrices
  constructor(message: string, nearest: NearestPrices) {
    super(message)
    this.name = "PriceNotChargeableError"
    this.nearest = nearest
  }
}
import type { AppSettings } from "@/hooks/queries/use-app-settings-queries"

// --- Types ---
export interface AdminStats {
  /** Exact count of profiles (migration 586; it was a planner estimate). */
  readonly totalUsers: number
  /** Users whose marketing-email consent is granted right now. `null`: the
   *  database's `get_admin_stats` predates migration 586 (staging runs dev code
   *  on the shared database until promotion), so the count is unknown, not 0. */
  readonly usersAcceptingEmail: number | null
  /** Users with at least one completed job, of any job type. `null` as above. */
  readonly usersWithGeneration: number | null
  readonly totalProjects: number
  readonly totalWorkflows: number
  readonly totalJobs: number
  readonly jobsByStatus: Record<string, number>
  readonly totalCreditsUsed: number
}

export interface AdminUser {
  readonly id: string
  readonly email: string
  readonly full_name: string | null
  readonly subscription_tier: string
  /** OPTIONAL on purpose (Track A, spec §9.2). On a deployment where one
   *  account pays for everyone, an admin is not a billing role: the server
   *  withholds the Nodaro credit columns entirely rather than sending a 0 an
   *  admin could act on. Undefined means "not yours to see", not "none" — a
   *  `?? 0` here would put a fabricated balance on the screen. */
  readonly subscription_credits?: number
  readonly topup_credits?: number
  readonly daily_spent_credits?: number
  readonly storage_used_bytes: number
  readonly storage_limit_bytes: number
  readonly role: string
  readonly created_at: string
  /** The free signup grant's state: unclaimed | granted | withheld | revoked
   *  (revoked = an admin took it back). Absent from the payer route. */
  readonly free_grant_state?: string | null
  /** The per-user deployment allowance, in DISPLAY UNITS, sent only under a payer.
   *  `null` is "unavailable" (the read failed, or the row has no figure yet) and
   *  renders as an em dash; 0 would read as "exhausted". It is NOT null merely
   *  because enforcement is off — under ruling R-A the allowance is visible from
   *  the moment a payer exists and only BINDS after the `billing.allowances`
   *  flip. */
  readonly sai_granted?: number | null
  readonly sai_remaining?: number | null
  readonly sai_spent?: number | null
}

/**
 * A job's credit figures on the admin Jobs page (GET /v1/admin/jobs `credit`),
 * read off the usage logs. Each row's figures are the job's OWN (the list shows
 * child jobs beside their parent, so a total over rows counts each job once);
 * a parent's run, its steps included, rides in `run`.
 */
export interface AdminJobCredit {
  /** The job's own hold's lifecycle; null with no usage log. */
  readonly status: "reserved" | "committed" | "refunded" | null
  /** The job's own settled charge; null while its hold is open. */
  readonly charged: number | null
  /** The job's own hold (`jobs.credits`). */
  readonly held: number | null
  /** What went back from the job's own hold once it settled. */
  readonly released: number | null
  /** The job as a run with its steps (child jobs); null when it has none. */
  readonly run: {
    readonly steps: number
    readonly charged: number | null
    readonly held: number | null
    readonly released: number | null
    readonly settled: boolean
  } | null
}

export interface AdminJob {
  analysisAttempts?: Array<{
    analysisRoute?: { window: number; roll: number; reason: string; waitMs: number }
    model: string; supplier: string; effort: string | null; attempt: number; status: string
    inputTokens: number | null; outputTokens: number | null; usd: number | null; basis: string
  }>
  readonly id: string
  readonly status: string
  readonly job_type: string | null
  /** The job's own HOLD (what it reserved), not what it was charged: see `credit`. */
  readonly credits: number | null
  /** What the job was charged, beside its hold; null when the server sent none. */
  readonly credit: AdminJobCredit | null
  /**
   * The provider fields (this one, `provider_cost`, `display_cost`,
   * `provider_kind`, `provider_task_id`, `provider_call_started_at`) are null
   * where the deployment hides its provider details: the server sends none of
   * them there (`JobRow`), and `enrichAdminJobRows` reads each one missing as
   * null.
   */
  readonly provider: string | null
  readonly provider_cost: number | null
  readonly display_cost: number | null
  /**
   * The sentence the platform showed for a failure. The provider's own words
   * about it (`jobs.error_detail`) are not a row's: they come with a whole read
   * of the job (`AdminJobDetail`, `AdminJobPageJob`, `AdminChildJob`).
   */
  readonly error_message: string | null
  /**
   * In a list row, the job's `type` only (`GET /v1/admin/jobs` keeps the rows
   * light). The whole input comes from `useAdminJobDetail`.
   */
  readonly input_data: Record<string, unknown> | null
  /**
   * In a list row, a preview: the output's web addresses where they sit, plus
   * `thumbnailUrl` / `imageUrl` and the start of `generatedText` / `text` /
   * `result` — what a gallery tile reads. The whole output comes from
   * `useAdminJobDetail`.
   */
  readonly output_data: Record<string, unknown> | null
  readonly created_at: string
  readonly started_at: string | null
  readonly completed_at: string | null
  readonly user_id: string
  readonly user_email: string
  readonly workflow_id: string | null
  readonly workflow_name: string
  readonly workflow_execution_id: string | null
  /** Which surface created the job — mcp | web | cli | sdk | app | api |
   *  internal. Null for rows predating migration 282. */
  readonly source: string | null
  /** Specific identity within `source`: MCP client name, browser origin host,
   *  client package/version, or developer-app id. */
  readonly source_detail: string | null
  /** Resolved display name when source='app' (source_detail is the app's id).
   *  Null when the app row is gone (DCR sweep) — the badge shows the raw id. */
  readonly source_app_name: string | null
  readonly workflow_project_id: string | null
  /** Set by Phase 1 reconciliation: which upstream provider type was called. */
  readonly provider_kind: string | null
  /** Persisted upstream task ID — used by reconcile cron to recover stuck jobs. */
  readonly provider_task_id: string | null
  /** Times the reconcile cron has tried (and failed) to recover this job.
   *  Force-fails at MAX_ATTEMPTS=18 (Phase 5). */
  readonly reconcile_attempts: number
  readonly reconcile_last_error: string | null
  readonly provider_call_started_at: string | null
}

export type UsageGroupBy =
  | "none"
  | "user"
  | "action"
  | "day"
  | "user-action"
  | "user-day"
  | "action-day"

export type UsageSortBy = "created_at" | "credits_charged" | "credits_used" | "log_count"

export type SortDir = "asc" | "desc"

export interface AdminUsageLog {
  readonly id: string
  readonly user_id: string | null
  readonly user_email: string | null
  readonly action: string | null
  readonly provider: string | null
  readonly day: string | null
  /** Sum of HOLDS (what was reserved when each run was accepted). */
  readonly credits_used: number
  /** Sum of CHARGES (settled; an open hold counts as held, a refund as 0). */
  readonly credits_charged: number
  readonly log_count: number
  readonly created_at: string | null
}

export type UserSortBy =
  | "email"
  | "tier"
  | "subscription_credits"
  | "topup_credits"
  | "total_credits"
  | "daily_spent_credits"
  | "role"
  | "created_at"

// --- Queries ---

export function useAdminStats() {
  return useQuery({
    queryKey: queryKeys.admin.stats(),
    queryFn: async (): Promise<AdminStats> => {
      const supabase = createClient()
      const { data, error } = await supabase.rpc("get_admin_stats")
      if (error) throw error
      const stats = data as unknown as {
        totalUsers: number
        usersAcceptingEmail?: number
        usersWithGeneration?: number
        totalProjects: number
        totalWorkflows: number
        totalJobs: number
        jobsByStatus: Record<string, number>
        totalCreditsUsed: number
      }
      return {
        totalUsers: stats.totalUsers ?? 0,
        usersAcceptingEmail: stats.usersAcceptingEmail ?? null,
        usersWithGeneration: stats.usersWithGeneration ?? null,
        totalProjects: stats.totalProjects ?? 0,
        totalWorkflows: stats.totalWorkflows ?? 0,
        totalJobs: stats.totalJobs ?? 0,
        jobsByStatus: stats.jobsByStatus ?? {},
        totalCreditsUsed: stats.totalCreditsUsed ?? 0,
      }
    },
    enabled: hasAdmin(),
    staleTime: 30_000,
  })
}

// Map UI sort keys to actual profile column names. Keep at module scope so it
// doesn't allocate per render.
const USER_SORT_COLUMN: Record<UserSortBy, string> = {
  email: "email",
  tier: "subscription_tier",
  subscription_credits: "subscription_credits",
  topup_credits: "topup_credits",
  total_credits: "total_credits",
  daily_spent_credits: "daily_spent_credits",
  role: "role",
  created_at: "created_at",
}

// Default direction when activating each sort: text fields ascend, numbers/dates descend.
export const USER_SORT_DEFAULT_DIR: Record<UserSortBy, SortDir> = {
  email: "asc",
  tier: "asc",
  role: "asc",
  subscription_credits: "desc",
  topup_credits: "desc",
  total_credits: "desc",
  daily_spent_credits: "desc",
  created_at: "desc",
}

/**
 * Two data sources, one hook (Track A, WS7).
 *
 * MAINLINE keeps the browser-direct `profiles` read, unchanged — Nodaro Cloud's
 * own admin page depends on its columns, its sort and its stable id tiebreak.
 *
 * UNDER A DEPLOYMENT PAYER the browser-direct read is no longer the right
 * source and soon is no longer a possible one: migration 381 narrows the
 * `profiles` SELECT policy so the payer's row — where the deployment's real
 * money sits — is invisible to admins, and the credit columns mean nothing for
 * anyone else because nothing debits them. `GET /v1/admin/users` answers
 * instead: service-role, payer row omitted, credit columns withheld, per-user
 * deployment allowance figures substituted.
 *
 * The caller supplies the source rather than this hook reading the surface
 * itself, for two reasons. The page already holds the surface (it decides which
 * columns to render from the same flag), and — more importantly — OMITTING the
 * argument must leave this hook exactly as it was: same query key, same
 * `enabled`, same request. `ready` exists because the surface answers
 * `deploymentPayer: false` while it is still loading, and firing the
 * browser-direct query on that default would show a deployment admin a flash of the
 * wrong source. Under a payer the key gains a discriminator so the two sources
 * never share a cache entry; on mainline the key is untouched.
 */
/** The Users table's sign-up range (ISO, open ends null) and, when a source is picked, the server's page of its ids. */
export interface AdminUsersFilters {
  readonly from?: string | null
  readonly to?: string | null
  readonly ids?: readonly string[] | null
}

export function useAdminUsers(
  page: number,
  pageSize = 50,
  sortBy: UserSortBy = "created_at",
  sortDir: SortDir = "desc",
  source?: { readonly viaRoute: boolean; readonly ready: boolean },
  search = "",
  /** First-touch channel slug, or FIRST_TOUCH_UNKNOWN for accounts from before tracking; "" for all. Browser-direct source only. */
  firstTouch = "",
  /** Sign-up range and a source's page of ids. Browser-direct source only. */
  filters: AdminUsersFilters = {},
) {
  const viaRoute = source?.viaRoute === true
  // The search runs in the query, over every user — filtering the rows of the
  // loaded page only found a user who happened to be on it.
  const term = sanitizeUserSearch(search)
  const listKey = queryKeys.admin.users(page, pageSize, sortBy, sortDir, term)
  const from = viaRoute ? null : (filters.from ?? null)
  const to = viaRoute ? null : (filters.to ?? null)
  const ids = viaRoute ? null : (filters.ids ?? null)
  // The key is unchanged without a filter.
  const withTouch = firstTouch && !viaRoute ? [...listKey, "first-touch", firstTouch] : listKey
  const withRange = from || to ? [...withTouch, "signed-up", from ?? "", to ?? ""] : withTouch
  const baseKey = ids ? [...withRange, "ids", ids.join(",")] : withRange
  return useQuery({
    queryKey: viaRoute ? [...baseKey, "route"] : baseKey,
    queryFn: async (): Promise<AdminUser[]> => {
      if (viaRoute) {
        // Sort is the route's (`created_at` desc); the page renders plain
        // headers under a payer rather than arrows that do nothing.
        const searchParam = term ? `&search=${encodeURIComponent(term)}` : ""
        const res = await fetch(
          `/v1/admin/users?limit=${pageSize}&offset=${page * pageSize}${searchParam}`,
          { headers: await getAuthHeaders() },
        )
        if (!res.ok) throw await adminError(res, "Failed to fetch users")
        const json = (await res.json()) as { data?: readonly AdminUser[] }
        return [...(json.data ?? [])]
      }
      // A source's page (the server sorted and paged it): nobody on it, nothing to read.
      if (ids && ids.length === 0) return []
      const supabase = createClient()
      const sortColumn = USER_SORT_COLUMN[sortBy] ?? "created_at"
      const ascending = sortDir === "asc"
      // total_credits is a generated column added in migration 099 — Supabase's
      // generated TS types don't see it, so cast through unknown to keep the
      // typed response shape we use below.
      let query = supabase
        .from("profiles")
        .select(ADMIN_USER_COLUMNS)
      // The same two columns the page renders and the search box names.
      if (term) query = query.or(`email.ilike.%${term}%,full_name.ilike.%${term}%`)
      // first_touch_channel (migration 270) is not in the generated types.
      if (firstTouch === FIRST_TOUCH_UNKNOWN) query = query.is("first_touch_channel" as never, null)
      else if (firstTouch && CHANNEL_SLUG.test(firstTouch)) query = query.eq("first_touch_channel" as never, firstTouch as never)
      if (from) query = query.gte("created_at", from)
      if (to) query = query.lt("created_at", to)
      // A source's page is already the page: the ids are its rows, the range is the server's.
      if (ids) query = query.in("id", [...ids])
      const first = ids ? 0 : page * pageSize
      const last = ids ? ids.length - 1 : (page + 1) * pageSize - 1
      const { data, error } = await query
        .order(sortColumn, { ascending, nullsFirst: false })
        // Stable secondary sort so paginated rows don't shift around between pages.
        .order("id", { ascending: true })
        .range(first, last)
      if (error) throw error
      return (data ?? []).map(adminUserOf)
    },
    enabled: hasAdmin() && (source ? source.ready : true),
    staleTime: 30_000,
    // Keep the current rows on screen while a new search loads — without it the
    // page drops to its full-page spinner, unmounting the box being typed in.
    placeholderData: keepPreviousData,
  })
}

/**
 * The users page's columns, and how a row becomes an `AdminUser` — one copy,
 * for the list and for the direct link. `tier` too: the Stripe paths write
 * only `tier`, so reading `subscription_tier` alone showed paying customers
 * as "free".
 */
const ADMIN_USER_COLUMNS =
  "id, email, full_name, tier, subscription_tier, subscription_credits, topup_credits, daily_spent_credits, storage_used_bytes, storage_limit_bytes, role, created_at, free_grant_state" as const

function adminUserOf<
  T extends {
    tier: string | null
    subscription_tier: string | null
    subscription_credits: number | null
    topup_credits: number | null
    daily_spent_credits: number | null
    storage_limit_bytes: number | null
  },
>(row: T) {
  return {
    ...row,
    // Same precedence credit enforcement uses (backend tier-columns.ts).
    subscription_tier: row.tier ?? row.subscription_tier ?? "free",
    subscription_credits: row.subscription_credits ?? 0,
    topup_credits: row.topup_credits ?? 0,
    daily_spent_credits: row.daily_spent_credits ?? 0,
    storage_limit_bytes: row.storage_limit_bytes ?? 524288000,
  }
}

/**
 * One account by id — the users page's direct link (`/admin/users?user=<id>`),
 * from the same source as the list: under a payer, the route (which never
 * returns the payer's row to anyone else).
 */
export function useAdminUser(id: string | null, source?: { readonly viaRoute: boolean; readonly ready: boolean }) {
  const viaRoute = source?.viaRoute === true
  const baseKey = queryKeys.admin.user(id ?? "")
  return useQuery({
    queryKey: viaRoute ? [...baseKey, "route"] : baseKey,
    queryFn: async (): Promise<AdminUser | null> => {
      // A link that is not an account id names nobody: no request to say so.
      if (!id || !USER_ID.test(id)) return null
      if (viaRoute) {
        const res = await fetch(`/v1/admin/users?id=${encodeURIComponent(id)}&limit=1`, { headers: await getAuthHeaders() })
        if (!res.ok) throw await adminError(res, "Failed to fetch the user")
        const json = (await res.json()) as { data?: readonly AdminUser[] }
        return json.data?.[0] ?? null
      }
      const { data, error } = await createClient().from("profiles").select(ADMIN_USER_COLUMNS).eq("id", id).maybeSingle()
      if (error) throw error
      return data ? adminUserOf(data) : null
    },
    enabled: hasAdmin() && id !== null && (source ? source.ready : true),
    staleTime: 30_000,
    // One answer, at once: the page says the link names nobody rather than spin through retries.
    retry: false,
  })
}

const CHANNEL_SLUG = /^[a-z][a-z-]{0,39}$/

/** An account id (a UUID). */
const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A search term that is safe inside a PostgREST `or=(…)` filter.
 *
 * Letters and digits in any script (names here are often Hebrew), combining
 * marks, spaces and the characters emails use. Everything else — the commas,
 * parentheses and colons of the filter syntax, and the `%` wildcard — is
 * dropped. `/v1/admin/users` applies the same allowlist server-side.
 */
export function sanitizeUserSearch(search: string): string {
  return search.replace(/[^\p{L}\p{N}\p{M}\s@.\-_+]/gu, "").trim()
}

/** One page of the admin jobs list. */
export interface AdminJobsPage {
  readonly jobs: AdminJob[]
  /** The filter named an address no account has: the page is empty because of it. */
  readonly userNotFound: boolean
  /**
   * The server could not apply the newer filters (type, model, source,
   * credits, dates, search) and filtered by status and user only — it runs
   * ahead of the database function those filters need.
   */
  readonly filtersUnavailable: boolean
}

// workflow_execution_id column exists in DB but not in generated Supabase types
/** An admin job row as the server sends it, before the browser enriches it. */
export interface JobRow {
  analysisAttempts?: AdminJob["analysisAttempts"]
  id: string
  status: string
  job_type: string | null
  credits: number | null
  credit?: AdminJobCredit | null
  /** The provider fields are absent where the deployment hides its provider details. */
  provider?: string | null
  provider_cost?: number | null
  display_cost?: number | null
  error_message: string | null
  input_data: Record<string, unknown> | null
  output_data: Record<string, unknown> | null
  created_at: string
  started_at: string | null
  completed_at: string | null
  user_id: string
  workflow_id: string | null
  workflow_execution_id: string | null
  source: string | null
  source_detail: string | null
  provider_kind?: string | null
  provider_task_id?: string | null
  reconcile_attempts: number | null
  reconcile_last_error: string | null
  provider_call_started_at?: string | null
}

// Fetch + client-side enrich ONE page of admin jobs. Extracted verbatim from
// useAdminJobs so the table (useAdminJobs) and the Gallery
// (useAdminJobsInfinite) share exactly one fetch/enrichment implementation.
export async function fetchAdminJobsPage(
  page: number,
  pageSize: number,
  filters: AdminJobFilters,
  excludeUserIds?: ReadonlyArray<string>,
): Promise<AdminJobsPage> {
  // `jobs` is no longer column-readable from the browser: migration 347
  // revoked table-level SELECT from `authenticated` down to the four columns
  // Realtime needs, so provider_cost / display_cost (and 17 other fields
  // this table renders) are service-role-only. The listing comes over REST
  // from GET /v1/admin/jobs (requireAdmin). The enrichment reads (enrichAdminJobRows) are
  // unaffected — those tables keep their admin RLS policies.
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
  for (const [key, value] of serverParams(filters, new Date())) params.set(key, value)
  const excluded = excludedUserIds(filters, excludeUserIds)
  if (excluded.length > 0) params.set("excludeUserIds", excluded.join(","))
  const res = await fetch(`/v1/admin/jobs?${params.toString()}`, {
    headers: await getAuthHeaders(),
  })
  if (!res.ok) throw await adminError(res, "Failed to fetch jobs")
  const body = (await res.json()) as { data: JobRow[]; userNotFound?: true; filtersUnavailable?: true }
  const jobs = body.data
  const filtersUnavailable = body.filtersUnavailable === true
  if (!jobs || jobs.length === 0) return { jobs: [], userNotFound: body.userNotFound === true, filtersUnavailable }
  return { jobs: await enrichAdminJobRows(jobs), userNotFound: false, filtersUnavailable }
}

/**
 * The browser-side enrichment of admin job rows (the account's address, the
 * workflow and its project, a developer app's name): one implementation for
 * the Jobs page's table and gallery and the job page (`use-admin-job-page.ts`).
 */
export async function enrichAdminJobRows(jobs: readonly JobRow[]): Promise<AdminJob[]> {
  if (jobs.length === 0) return []
  const supabase = createClient()
  const userIds = [...new Set(jobs.map((j) => j.user_id))]
  // Orchestrator-created rows carry only workflow_execution_id (their
  // workflow_id is null), so the owning workflow is resolved through the
  // execution row — otherwise the Workflow column has nothing to link.
  const executionIds = [
    ...new Set(jobs.filter((j) => !j.workflow_id && j.workflow_execution_id).map((j) => j.workflow_execution_id as string)),
  ]
  // source='app' rows store the developer-app ID in source_detail (it is a
  // query key for credit-guard/connected-instances, so the stored value
  // stays an id). Resolve the display name here; a miss stays null — the
  // app may have been deleted (DCR sweep) — and the badge shows the id.
  const appIds = [
    ...new Set(jobs.filter((j) => j.source === "app" && j.source_detail).map((j) => j.source_detail as string)),
  ]
  // The two `as never` / `as unknown as` casts mirror the jobs query above:
  // the generated Database type predates these tables.
  const [usersRes, executionsRes, appsRes] = await Promise.all([
    supabase.from("profiles").select("id, email").in("id", userIds),
    supabase.from("workflow_executions" as never).select("id, workflow_id").in("id", executionIds) as unknown as PromiseLike<{
      data: Array<{ id: string; workflow_id: string | null }> | null
    }>,
    supabase.from("developer_apps" as never).select("id, name").in("id", appIds) as unknown as PromiseLike<{
      data: Array<{ id: string; name: string }> | null
    }>,
  ])
  const execWfMap = new Map((executionsRes.data ?? []).map((e) => [e.id, e.workflow_id]))
  const appNameMap = new Map((appsRes.data ?? []).map((a) => [a.id, a.name]))
  const resolveWorkflowId = (j: JobRow): string | null =>
    j.workflow_id ?? (j.workflow_execution_id ? (execWfMap.get(j.workflow_execution_id) ?? null) : null)
  const workflowIds = [...new Set(jobs.map(resolveWorkflowId).filter(Boolean) as string[])]
  const workflowsRes = await supabase.from("workflows").select("id, name, project_id").in("id", workflowIds)
  const userMap = new Map((usersRes.data ?? []).map((u) => [u.id, u.email]))
  const wfMap = new Map((workflowsRes.data ?? []).map((w) => [w.id, { name: w.name, project_id: w.project_id }]))
  const enriched = jobs.map((j) => ({
    id: j.id,
    status: j.status,
    job_type: j.job_type ?? null,
    ...(j.analysisAttempts && { analysisAttempts: j.analysisAttempts }),
    credits: j.credits,
    credit: j.credit ?? null,
    provider: j.provider ?? null,
    provider_cost: j.provider_cost ?? null,
    display_cost: j.display_cost ?? null,
    error_message: j.error_message ?? null,
    input_data: (j.input_data ?? null) as Record<string, unknown> | null,
    output_data: (j.output_data ?? null) as Record<string, unknown> | null,
    created_at: j.created_at,
    started_at: j.started_at ?? null,
    completed_at: j.completed_at ?? null,
    user_id: j.user_id,
    user_email: userMap.get(j.user_id) ?? "Unknown",
    workflow_id: resolveWorkflowId(j),
    workflow_name: wfMap.get(resolveWorkflowId(j) ?? "")?.name ?? "Unknown",
    workflow_execution_id: j.workflow_execution_id ?? null,
    workflow_project_id: wfMap.get(resolveWorkflowId(j) ?? "")?.project_id ?? null,
    source: j.source ?? null,
    source_detail: j.source_detail ?? null,
    source_app_name: j.source === "app" && j.source_detail ? (appNameMap.get(j.source_detail) ?? null) : null,
    provider_kind: j.provider_kind ?? null,
    provider_task_id: j.provider_task_id ?? null,
    reconcile_attempts: j.reconcile_attempts ?? 0,
    reconcile_last_error: j.reconcile_last_error ?? null,
    provider_call_started_at: j.provider_call_started_at ?? null,
  }))
  return enriched
}

/** `enabled: false` holds the request, e.g. until the admins' ids it must exclude have loaded. */
export interface AdminJobsQueryOptions {
  readonly enabled?: boolean
}

export function useAdminJobs(
  page: number,
  pageSize: number,
  filters: AdminJobFilters,
  excludeUserIds?: ReadonlyArray<string>,
  options: AdminJobsQueryOptions = {},
) {
  const excluded = excludedUserIds(filters, excludeUserIds)
  return useQuery({
    queryKey: queryKeys.admin.jobs(page, pageSize, jobFiltersKey(filters), excluded),
    queryFn: () => fetchAdminJobsPage(page, pageSize, filters, excluded),
    enabled: hasAdmin() && (options.enabled ?? true),
    staleTime: 15_000,
  })
}

/**
 * Infinite (Gallery view) counterpart of useAdminJobs — same fetch + per-page
 * client-side enrichment, paged by offset. refetchOnWindowFocus is OFF: each
 * page fans out several Supabase enrichment reads, so a focus refetch of every
 * loaded page would be a burst of dozens of queries. Flatten `pages` deduped by
 * id at the call site — offset paging over a live created_at-desc table repeats
 * a row across page boundaries when new jobs land mid-scroll.
 */
export function useAdminJobsInfinite(
  pageSize: number,
  filters: AdminJobFilters,
  excludeUserIds?: ReadonlyArray<string>,
  options: AdminJobsQueryOptions = {},
) {
  const excluded = excludedUserIds(filters, excludeUserIds)
  return useInfiniteQuery({
    queryKey: queryKeys.admin.jobsInfinite(pageSize, jobFiltersKey(filters), excluded),
    queryFn: ({ pageParam }) => fetchAdminJobsPage(pageParam, pageSize, filters, excluded),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => (lastPage.jobs.length === pageSize ? allPages.length : undefined),
    enabled: hasAdmin() && (options.enabled ?? true),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  })
}

/** What the detail view reads of one job that a list row leaves out, and its failure as that same read has it. */
export interface AdminJobDetail {
  analysisAttempts?: AdminJob["analysisAttempts"]
  readonly input_data: Record<string, unknown> | null
  readonly output_data: Record<string, unknown> | null
  /**
   * The sentence the platform showed for a failure, as this read has it. The
   * detail view shows it with the words below, so the two always describe the
   * same moment of the job: a list row can be older than the job is now.
   */
  readonly error_message: string | null
  /** The provider's own words about the failure (`jobs.error_detail`, redacted where they were written); null when it said nothing. */
  readonly error_detail: string | null
}

/** One job, whole (`GET /v1/admin/jobs/:jobId`): its full input and output, and a failure's sentence with the provider's own words about it. */
export async function fetchAdminJobDetail(jobId: string): Promise<AdminJobDetail> {
  const res = await fetch(`/v1/admin/jobs/${encodeURIComponent(jobId)}`, { headers: await getAuthHeaders() })
  if (!res.ok) throw await adminError(res, "Failed to load the job")
  const body = (await res.json()) as {
    data: {
      analysisAttempts?: AdminJob["analysisAttempts"]
      input_data?: Record<string, unknown> | null
      output_data?: Record<string, unknown> | null
      error_message?: string | null
      error_detail?: string | null
    }
  }
  return {
    ...(body.data.analysisAttempts && { analysisAttempts: body.data.analysisAttempts }),
    input_data: body.data.input_data ?? null,
    output_data: body.data.output_data ?? null,
    error_message: body.data.error_message ?? null,
    error_detail: body.data.error_detail ?? null,
  }
}

/**
 * The full input and output of the job the detail view shows, and its failure
 * (the platform's sentence and the provider's own words), read each time it
 * opens (`job` null holds the read): the list's rows carry only previews, and
 * never the words. `staleTime: 0` is what makes it each time: the app's query
 * client otherwise keeps a read fresh for a minute, and a job opened again
 * inside that minute would show what it was then.
 * The cache is keyed by the row's status and completion time, so a job the
 * list now shows as finished never opens on the output it had before.
 */
export function useAdminJobDetail(job: Pick<AdminJob, "id" | "status" | "completed_at"> | null) {
  return useQuery({
    queryKey: queryKeys.admin.job(job?.id ?? "", job?.status ?? "", job?.completed_at ?? null),
    queryFn: () => fetchAdminJobDetail(job!.id),
    enabled: hasAdmin() && job !== null,
    staleTime: 0,
  })
}

/** One choice of the platform filter. */
export interface AdminJobSource {
  /** The platform key the server filters on (`web:studio`, `app:<id>`, `api`, …). */
  readonly key: string
  readonly label: string
  /** Jobs in the last 90 days. */
  readonly count: number
}

const APP_SOURCE = "app:"
const WEB_SOURCE = "web:"

/**
 * The platform filter's choices: every platform with jobs in the last 90
 * days, most jobs first. A developer app (`app:<id>`) is labelled with its
 * name (the id when the app is gone); a web app (`web:<product>`) with the
 * product. Cached for minutes: the server counts 90 days of jobs per call.
 */
export function useAdminJobSources() {
  return useQuery({
    queryKey: queryKeys.admin.jobSources(),
    queryFn: async (): Promise<AdminJobSource[]> => {
      const res = await fetch("/v1/admin/jobs/sources", { headers: await getAuthHeaders() })
      if (!res.ok) throw await adminError(res, "Failed to fetch job sources")
      const { data } = (await res.json()) as { data: Array<{ key: string; count: number }> | null }
      const rows = data ?? []
      const appIds = [...new Set(rows.filter((r) => r.key.startsWith(APP_SOURCE)).map((r) => r.key.slice(APP_SOURCE.length)))]
      const appNames = new Map<string, string>()
      if (appIds.length > 0) {
        // The generated Database type predates developer_apps (see fetchAdminJobsPage).
        const { data: apps } = await (createClient()
          .from("developer_apps" as never)
          .select("id, name")
          .in("id", appIds) as unknown as PromiseLike<{ data: Array<{ id: string; name: string }> | null }>)
        for (const a of apps ?? []) appNames.set(a.id, a.name)
      }
      return rows.map((r) => ({ key: r.key, label: jobSourceLabel(r.key, appNames), count: r.count }))
    },
    enabled: hasAdmin(),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  })
}

/** A platform key's label: an app's name (or id), a web app's product, else the key. */
export function jobSourceLabel(key: string, appNames: ReadonlyMap<string, string>): string {
  if (key.startsWith(APP_SOURCE)) {
    const id = key.slice(APP_SOURCE.length)
    return appNames.get(id) || id
  }
  if (key.startsWith(WEB_SOURCE)) return key.slice(WEB_SOURCE.length)
  return key
}

/** The ids a jobs request leaves out: the admins' when they are hidden, and none while one user is picked. */
function excludedUserIds(filters: AdminJobFilters, excludeUserIds?: ReadonlyArray<string>): ReadonlyArray<string> {
  return filters.excludeAdmins && !filters.userEmail ? (excludeUserIds ?? []) : []
}

// published_apps and app_runs tables exist in DB but not in generated Supabase types
interface AppRow {
  id: string
  name: string
  slug: string
  workflow_id: string
  creator_id: string
  icon_url: string | null
  version: number
  is_active: boolean
  is_listed: boolean
  estimated_credits: number | null
  created_at: string
  thumbnail_node_id: string | null
  deleted_at: string | null
}

export interface AdminApp extends AppRow {
  readonly creator_email: string
  readonly run_count: number
  readonly workflow_project_id: string | null
}

export function useAdminApps(page: number, pageSize = 50) {
  return useQuery({
    queryKey: queryKeys.admin.apps(page, pageSize),
    queryFn: async () => {
      const supabase = createClient()
      const { data, error } = await (supabase
        .from("published_apps" as "assets")
        .select("id, name, slug, workflow_id, creator_id, icon_url, version, is_active, is_listed, estimated_credits, created_at, thumbnail_node_id, deleted_at") as unknown as PromiseLike<{ data: AppRow[] | null; error: Error | null }>)
      if (error) throw error
      if (!data || data.length === 0) return []
      const creatorIds = [...new Set(data.map((a) => a.creator_id).filter(Boolean))]
      const workflowIds = [...new Set(data.map((a) => a.workflow_id).filter(Boolean))]
      const [creatorsRes, workflowsRes] = await Promise.all([
        supabase.from("profiles").select("id, email").in("id", creatorIds),
        supabase.from("workflows").select("id, project_id").in("id", workflowIds),
      ])
      const creatorMap = new Map((creatorsRes.data ?? []).map((c) => [c.id, c.email]))
      const wfMap = new Map((workflowsRes.data ?? []).map((w) => [w.id, w.project_id]))
      const appIds = data.map((a) => a.id)
      const { data: runs } = await (supabase
        .from("app_runs" as "assets")
        .select("app_id, count")
        .in("app_id", appIds) as unknown as PromiseLike<{ data: { app_id: string; count: number }[] | null; error: Error | null }>)
      const runMap = new Map((runs ?? []).map((r) => [r.app_id, r.count]))
      return data.map((a) => ({
        ...a,
        creator_email: creatorMap.get(a.creator_id) ?? "Unknown",
        run_count: runMap.get(a.id) ?? 0,
        workflow_project_id: wfMap.get(a.workflow_id) ?? null,
      }))
    },
    enabled: hasAdmin(),
    staleTime: 15_000,
  })
}

// Shape returned by the get_admin_usage_logs RPC (migration 099).
interface UsageLogRpcRow {
  id: string
  user_id: string | null
  user_email: string | null
  action: string | null
  provider: string | null
  day: string | null
  credits_used: number | string
  /** Migration 511; absent from a database that has not run it yet. */
  credits_charged?: number | string | null
  log_count: number | string
  created_at: string | null
}

export function useAdminUsageLogs(
  page: number,
  pageSize = 50,
  groupBy: UsageGroupBy = "none",
  sortBy: UsageSortBy = "created_at",
  sortDir: SortDir = "desc",
) {
  return useQuery({
    queryKey: queryKeys.admin.usageLogs(page, pageSize, groupBy, sortBy, sortDir),
    queryFn: async (): Promise<AdminUsageLog[]> => {
      const supabase = createClient()
      // get_admin_usage_logs is added by migration 099 — generated types lag
      // behind the migration, so cast the RPC name (and result) through unknown.
      const { data, error } = await supabase.rpc(
        "get_admin_usage_logs" as unknown as "get_admin_stats",
        {
          p_group_by: groupBy,
          p_sort_by: sortBy,
          p_sort_dir: sortDir,
          p_limit: pageSize,
          p_offset: page * pageSize,
        } as unknown as Record<string, never>,
      )
      if (error) throw error
      const rows = (data ?? []) as unknown as UsageLogRpcRow[]
      const toNum = (v: number | string): number => (typeof v === "string" ? Number(v) : v)
      // Postgres BIGINT comes back as a string in the JSON payload; coerce to
      // number once at the boundary so consumers don't have to.
      return rows.map((r) => ({
        id: r.id,
        user_id: r.user_id,
        user_email: r.user_email,
        action: r.action,
        provider: r.provider,
        day: r.day,
        credits_used: toNum(r.credits_used),
        // Until migration 511 is live the RPC has no charge column: fall back
        // to the hold, which is what this page showed before.
        credits_charged: r.credits_charged == null ? toNum(r.credits_used) : toNum(r.credits_charged),
        log_count: typeof r.log_count === "string" ? Number(r.log_count) : r.log_count,
        created_at: r.created_at,
      }))
    },
    enabled: hasAdmin(),
    staleTime: 15_000,
  })
}

export function useAdminModels() {
  return useQuery({
    queryKey: queryKeys.admin.models(),
    queryFn: async () => {
      const res = await fetch(`/v1/admin/models`, {
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to fetch models")
      return res.json() as Promise<{ data: unknown[] }>
    },
    enabled: hasAdmin(),
    staleTime: 60_000,
  })
}

export function useAdminReports(page: number, status?: string) {
  return useQuery({
    queryKey: queryKeys.admin.reports(page, status),
    queryFn: async () => {
      const supabase = createClient()
      const { data: { session } } = await supabase.auth.getSession()
      const params = new URLSearchParams({
        userId: session?.user?.id ?? "",
        page: String(page),
        limit: "20",
      })
      if (status) params.set("status", status)
      const res = await fetch(`/v1/admin/gallery-reports?${params.toString()}`, {
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to fetch reports")
      return res.json()
    },
    enabled: hasAdmin(),
    staleTime: 15_000,
  })
}

export function useAdminAlerts() {
  return useQuery({
    queryKey: queryKeys.admin.alerts(),
    queryFn: async () => {
      const res = await fetch(`/v1/admin/alerts`, {
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to fetch alerts")
      return res.json()
    },
    enabled: hasAdmin(),
    staleTime: 30_000,
  })
}

export function useAdminSettings() {
  return useQuery({
    queryKey: queryKeys.admin.settings(),
    queryFn: async (): Promise<AppSettings> => {
      const res = await fetch(`/v1/admin/settings`, {
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to fetch settings")
      const data = await res.json()
      const settings = data.settings as Record<string, unknown>
      return {
        ai_provider: (settings.ai_provider as "replicate" | "kie") ?? "replicate",
        cost_markup_percent: (settings.cost_markup_percent as number) ?? 0,
        carousel_video_autoplay: (settings.carousel_video_autoplay as boolean) ?? true,
        apps_page_video_autoplay: (settings.apps_page_video_autoplay as boolean) ?? true,
        // The runtime copilot pause. Defaults to true, matching the seed and
        // the backend's own default — an ABSENT row means on, so a fresh
        // install shows the switch on rather than off.
        copilot_enabled: (settings.copilot_enabled as boolean) ?? true,
        // Content rights: whether a link import without a confirmation is refused. Off until every client sends one.
        content_rights_required: (settings.content_rights_required as boolean | undefined) ?? false,
        // Cost-shortfall auto-pause (ee/billing/cost-shortfall-sweep.ts). An absent row means on.
        cost_shortfall_auto_pause_enabled: (settings.cost_shortfall_auto_pause_enabled as boolean | undefined) ?? true,
        // Returning the credits of interrupted text runs. On only for a stored `true`, as the server reads it.
        metered_sweep_return_unknown_cost: settings.metered_sweep_return_unknown_cost === true,
        copilot_default_tier: (settings.copilot_default_tier as string) ?? "",
        copilot_tier_caps: (settings.copilot_tier_caps && typeof settings.copilot_tier_caps === "object"
          ? settings.copilot_tier_caps
          : {}) as AppSettings["copilot_tier_caps"],
        featured_app_ids: (Array.isArray(settings.featured_app_ids) ? settings.featured_app_ids : []) as string[],
        featured_apps_limit: (settings.featured_apps_limit as number) ?? 20,
        apps_auto_scroll_seconds: (settings.apps_auto_scroll_seconds as number) ?? 4,
        // Consent knobs — the admin settings page reads these off THIS hook, so
        // they must be mapped here (not only in fetchAppSettings) or the card
        // shows defaults forever and never reflects a saved value.
        consent_enabled: (settings.consent_enabled as boolean | undefined) ?? false,
        consent_cadence_hours: (settings.consent_cadence_hours as number | undefined) ?? 24,
        consent_max_asks: (settings.consent_max_asks as number | undefined) ?? 5,
        consent_withdrawn_cadence_hours: (settings.consent_withdrawn_cadence_hours as number | undefined) ?? 720,
        consent_login_definition: (settings.consent_login_definition as "session" | "app_open" | undefined) ?? "session",
        consent_text: (settings.consent_text as string | undefined) ?? "",
        consent_version: (settings.consent_version as number | undefined) ?? 1,
        // Welcome credits opt-in switch (same reasoning as consent above).
        signup_grant_enabled: settings.signup_grant_enabled !== false,
        signup_grant_monthly_limit: typeof settings.signup_grant_monthly_limit === "number" ? settings.signup_grant_monthly_limit : undefined,
        signupCreditBudget: data.signupCreditBudget,
        welcome_offer_enabled: (settings.welcome_offer_enabled as boolean | undefined) ?? false,
        // Free credits per organisation (the domain rule's two runtime knobs).
        signup_grant_domain_others_max: (settings.signup_grant_domain_others_max as number | undefined) ?? 0,
        signup_grant_public_email_domains: Array.isArray(settings.signup_grant_public_email_domains)
          ? (settings.signup_grant_public_email_domains as unknown[]).filter((d): d is string => typeof d === "string")
          : [],
        // Where the sign-in window's "email me" box starts unticked: the saved list (empty = none
        // saved) and the built-in one in force until a list is saved.
        welcome_email_optin_off_countries: Array.isArray(settings.welcome_email_optin_off_countries)
          ? (settings.welcome_email_optin_off_countries as unknown[]).filter((c): c is string => typeof c === "string")
          : [],
        welcome_email_optin_builtin_countries: Array.isArray(data.defaults?.welcome_email_optin_off_countries)
          ? (data.defaults.welcome_email_optin_off_countries as unknown[]).filter((c): c is string => typeof c === "string")
          : [],
        // Internal founder-notification knobs (same reasoning as consent above).
        notify_digest_enabled: (settings.notify_digest_enabled as boolean | undefined) ?? true,
        notify_digest_hour: (settings.notify_digest_hour as number | undefined) ?? 8,
        notify_milestones_enabled: (settings.notify_milestones_enabled as boolean | undefined) ?? true,
        notify_every_signup_enabled: (settings.notify_every_signup_enabled as boolean | undefined) ?? false,
        // The settings page reads THIS hook, so every notify_* switch must be
        // mapped here or it renders its default after every reload no matter
        // what was saved (the welcome-offer switch did exactly that).
        notify_welcome_offer_enabled: (settings.notify_welcome_offer_enabled as boolean | undefined) ?? false,
        notify_credits_digest_enabled: (settings.notify_credits_digest_enabled as boolean | undefined) ?? true,
        notify_credit_purchases_enabled: (settings.notify_credit_purchases_enabled as boolean | undefined) ?? true,
        notify_auto_recharge_enabled: (settings.notify_auto_recharge_enabled as boolean | undefined) ?? true,
        notify_purchase_lock_enabled: (settings.notify_purchase_lock_enabled as boolean | undefined) ?? true,
        notify_weekly_summary_enabled: (settings.notify_weekly_summary_enabled as boolean | undefined) ?? true,
        notify_weekly_summary_language: settings.notify_weekly_summary_language === "en" ? "en" : "he",
        notify_slack_webhook_url: (settings.notify_slack_webhook_url as string | undefined) ?? "",
        // Same class of omission, higher stakes: the page seeds its per-service
        // margin table from this key, so an unmapped value read as {} and the
        // next save of ONE margin row overwrote every stored margin.
        service_margin_percent: (settings.service_margin_percent && typeof settings.service_margin_percent === "object"
          ? settings.service_margin_percent
          : undefined) as AppSettings["service_margin_percent"],
        admin_messages_daily_limit: (settings.admin_messages_daily_limit as number | undefined) ?? 50,
      }
    },
    enabled: hasAdmin(),
    staleTime: 60_000,
  })
}

export interface AdminUserSubscription {
  readonly id: string
  readonly stripe_subscription_id: string
  readonly tier: string
  readonly status: string
  readonly current_period_start: string | null
  readonly current_period_end: string | null
  readonly cancel_at_period_end: boolean | null
  readonly cancel_at: string | null
  readonly canceled_at: string | null
  readonly created_at: string
}

export function useAdminUserSubscription(userId: string) {
  return useQuery({
    queryKey: queryKeys.admin.userSubscription(userId),
    queryFn: async (): Promise<AdminUserSubscription | null> => {
      const res = await fetch(`/v1/admin/users/${userId}/subscription`, {
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to fetch subscription")
      const json = await res.json()
      return json.data ?? null
    },
    enabled: hasAdmin() && !!userId,
    staleTime: 30_000,
  })
}

export function useAdminUserTransactions(userId: string) {
  return useQuery({
    queryKey: queryKeys.admin.userTransactions(userId),
    queryFn: async () => {
      const res = await fetch(`/v1/admin/users/${userId}/transactions?limit=20`, {
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to fetch transactions")
      return res.json()
    },
    enabled: hasAdmin() && !!userId,
    staleTime: 30_000,
  })
}

// --- Mutations ---

export function useUpdateModelPricingMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ modelId, pricing }: { modelId: string; pricing: unknown }) => {
      const res = await fetch(`/v1/admin/models/${modelId}/pricing`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify(pricing),
      })
      if (!res.ok) {
        const body: unknown = await res.json().catch(() => null)
        // A charged price that cannot be charged exactly names the nearest prices that can be.
        const nearest = nearestPricesOf(body)
        const error = adminErrorOf(body, "Failed to update pricing")
        throw nearest ? new PriceNotChargeableError(error.message, nearest) : error
      }
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.models() })
    },
  })
}

export function useAdminAdjustCreditsMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (params: { userId: string; amount: number; creditType: string; description: string; adminUserId: string }) => {
      const res = await fetch(`/v1/admin/users/${params.userId}/credits`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify({ amount: params.amount, creditType: params.creditType, description: params.description, adminUserId: params.adminUserId }),
      })
      if (!res.ok) throw await adminError(res, "Failed to adjust credits")
      return res.json()
    },
    onSuccess: (_data, { userId }) => {
      qc.invalidateQueries({ queryKey: ["admin", "users"] })
      qc.invalidateQueries({ queryKey: queryKeys.admin.userTransactions(userId) })
    },
  })
}

export function useResolveReportMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ reportId, action }: { reportId: string; action: string }) => {
      const res = await fetch(`/v1/admin/gallery-reports/${reportId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify({ action }),
      })
      if (!res.ok) throw await adminError(res, "Failed to resolve report")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "reports"] })
      qc.invalidateQueries({ queryKey: queryKeys.gallery.reportCount() })
      qc.invalidateQueries({ queryKey: queryKeys.gallery.all })
    },
  })
}

export function useCreateAlertMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (alert: Record<string, unknown>) => {
      const res = await fetch(`/v1/admin/alerts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify(alert),
      })
      if (!res.ok) throw await adminError(res, "Failed to create alert")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.alerts() })
    },
  })
}

export function useUpdateAlertMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string } & Record<string, unknown>) => {
      const res = await fetch(`/v1/admin/alerts/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify(updates),
      })
      if (!res.ok) throw await adminError(res, "Failed to update alert")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.alerts() })
    },
  })
}

export function useDeleteAlertMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/v1/admin/alerts/${id}`, {
        method: "DELETE",
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to delete alert")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.alerts() })
    },
  })
}

export function useAdminChangeTierMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ userId, tier }: { userId: string; tier: string }) => {
      const res = await fetch(`/v1/admin/users/${userId}/tier`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify({ tier }),
      })
      if (!res.ok) throw await adminError(res, "Failed to change tier")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "users"] })
    },
  })
}

export function useAdminChangeStorageMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ userId, storageLimitBytes }: { userId: string; storageLimitBytes: number }) => {
      const res = await fetch(`/v1/admin/users/${userId}/storage`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify({ storageLimitBytes }),
      })
      if (!res.ok) throw await adminError(res, "Failed to change storage limit")
      return res.json()
    },
    onSuccess: (_data, { userId }) => {
      qc.invalidateQueries({ queryKey: ["admin", "users"] })
      qc.invalidateQueries({ queryKey: queryKeys.billing.storage(userId) })
    },
  })
}

export function useAdminChangeRoleMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: string }) => {
      const res = await fetch(`/v1/admin/users/${userId}/role`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify({ role }),
      })
      if (!res.ok) throw await adminError(res, "Failed to change role")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "users"] })
    },
  })
}

// --- Credit Anomaly Types ---
export interface CreditAnomaly {
  readonly id: string
  readonly created_at: string
  readonly job_id: string | null
  readonly user_id: string
  readonly user_email: string
  readonly model_identifier: string
  readonly provider: string | null
  readonly credits_estimated: number
  readonly credits_actual: number
  readonly diff: number
  /** Absent where the deployment hides its provider details. */
  readonly provider_cost_usd?: number | null
  readonly anomaly_type:
    | "overcharge"
    | "undercharge"
    | "unknown_model"
    | "zero_cost"
    | "reconcile_exhausted"
    | "uncollected_overrun"
    | "metered_settle_unconfirmed"
    /** A job charged less than its provider cost: estimated = the provider cost in credits, actual = credits charged. */
    | "cost_shortfall"
  readonly status: "pending" | "acknowledged" | "dismissed"
  readonly admin_notes: string | null
  readonly resolved_at: string | null
}

export interface AnomalySummary {
  readonly pending: number
  readonly totalOvercharge: number
  readonly totalUndercharge: number
  /** Credits short of cost across the jobs charged less than their provider cost. Absent on an older server. */
  readonly totalCostShortfall?: number
  readonly total: number
}

// --- Credit Anomaly Queries ---

export function useAdminCreditAnomaliesSummary() {
  return useQuery({
    queryKey: queryKeys.admin.creditAnomaliesSummary(),
    queryFn: async (): Promise<AnomalySummary> => {
      const res = await fetch("/v1/admin/credit-anomalies/summary", {
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to fetch summary")
      return res.json()
    },
    enabled: hasAdmin(),
    staleTime: 30_000,
  })
}

export function useAdminCreditAnomalies(offset: number, status: string, anomalyType: string, model: string) {
  return useQuery({
    queryKey: queryKeys.admin.creditAnomalies(offset, status, anomalyType, model),
    queryFn: async (): Promise<{ data: CreditAnomaly[]; total: number }> => {
      const params = new URLSearchParams({ offset: String(offset), limit: "50" })
      if (status !== "all") params.set("status", status)
      if (anomalyType !== "all") params.set("anomalyType", anomalyType)
      if (model.trim()) params.set("model", model.trim())
      const res = await fetch(`/v1/admin/credit-anomalies?${params}`, {
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to fetch anomalies")
      return res.json()
    },
    enabled: hasAdmin(),
    staleTime: 15_000,
  })
}

// --- Credit Anomaly Mutations ---

export function usePatchCreditAnomalyMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: "acknowledged" | "dismissed" }) => {
      const res = await fetch(`/v1/admin/credit-anomalies/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) throw await adminError(res, "Failed to update anomaly")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "credit-anomalies"] })
    },
  })
}

export function useDeleteCreditAnomalyMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/v1/admin/credit-anomalies/${id}`, {
        method: "DELETE",
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to delete anomaly")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "credit-anomalies"] })
    },
  })
}

// --- Picker Catalog Gaps ---
export interface PickerGap {
  readonly id: string
  readonly picker_type: string
  readonly gap_type: "item" | "category"
  readonly dimension: string
  readonly observed: string
  readonly chosen_id: string | null
  readonly count: number
  readonly status: "new" | "reviewed" | "added" | "dismissed"
  readonly first_seen: string
  readonly last_seen: string
}

/** Shared by the list hook and the .md export (which pages through ALL rows). */
export async function fetchAdminPickerGapsPage(
  offset: number,
  limit: number,
  picker: string,
  gapType: string,
  status: string,
): Promise<{ data: PickerGap[]; total: number }> {
  const params = new URLSearchParams({ offset: String(offset), limit: String(limit) })
  if (picker !== "all") params.set("picker", picker)
  if (gapType !== "all") params.set("gapType", gapType)
  if (status !== "all") params.set("status", status)
  const res = await fetch(`/v1/admin/picker-gaps?${params}`, { headers: await getAuthHeaders() })
  if (!res.ok) throw await adminError(res, "Failed to fetch picker gaps")
  return res.json()
}

export function useAdminPickerGaps(offset: number, picker: string, gapType: string, status: string) {
  return useQuery({
    queryKey: queryKeys.admin.pickerGaps(offset, picker, gapType, status),
    queryFn: () => fetchAdminPickerGapsPage(offset, 50, picker, gapType, status),
    enabled: hasAdmin(),
    staleTime: 15_000,
  })
}

export function usePatchPickerGapMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: PickerGap["status"] }) => {
      const res = await fetch(`/v1/admin/picker-gaps/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) throw await adminError(res, "Failed to update gap")
      return res.json()
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "picker-gaps"] }),
  })
}

// --- App Reports (generic diagnostic inbox) ---

/** Originating-job context resolved server-side (all best-effort / nullable):
 *  jobs provenance (`source`/`source_detail`, migration 282), the execution's
 *  trigger + MCP client for orchestrated jobs, and the published app's slug
 *  when the run came from an app. */
export interface AppReportJobInfo {
  readonly status: string | null
  readonly model_identifier: string | null
  /** Absent where the deployment hides its provider details. */
  readonly provider?: string | null
  readonly error_message: string | null
  readonly source: string | null
  readonly source_detail: string | null
  readonly workflow_execution_id: string | null
  readonly execution_trigger: string | null
  readonly mcp_client: string | null
  readonly app_slug: string | null
}

/** Execution context for execution-keyed reports (kind execution-failure):
 *  the run's trigger, MCP client, and the published app's slug when the run
 *  came from an app. */
export interface AppReportExecutionInfo {
  readonly trigger_type: string | null
  readonly mcp_client: string | null
  readonly app_slug: string | null
}

export interface AppReport {
  readonly id: string
  readonly app_slug: string | null
  readonly node: string
  readonly kind: string
  readonly severity: "info" | "warning" | "error"
  readonly title: string
  readonly payload: Record<string, unknown>
  readonly user_id: string | null
  readonly user_email: string | null
  readonly job_id: string | null
  readonly job: AppReportJobInfo | null
  readonly execution_id: string | null
  readonly execution: AppReportExecutionInfo | null
  readonly status: "new" | "reviewed" | "resolved" | "dismissed"
  readonly created_at: string
}

/** User scoping for the reports list — same three modes as the jobs page's
 *  UserFilter: everything, one user, or everyone except admins. */
export interface AppReportsUserScope {
  readonly userId?: string
  readonly excludeUserIds?: ReadonlyArray<string>
}

/** Shared by the list hook and the .md export (which pages through ALL rows). */
export async function fetchAdminAppReportsPage(
  offset: number,
  limit: number,
  kind: string,
  appSlug: string,
  status: string,
  userScope: AppReportsUserScope = {},
): Promise<{ data: AppReport[]; total: number }> {
  const params = new URLSearchParams({ offset: String(offset), limit: String(limit) })
  if (kind !== "all") params.set("kind", kind)
  if (appSlug !== "all") params.set("appSlug", appSlug)
  if (status !== "all") params.set("status", status)
  if (userScope.userId) params.set("userId", userScope.userId)
  if (userScope.excludeUserIds && userScope.excludeUserIds.length > 0) {
    params.set("excludeUserIds", userScope.excludeUserIds.join(","))
  }
  const res = await fetch(`/v1/admin/app-reports?${params}`, { headers: await getAuthHeaders() })
  if (!res.ok) throw await adminError(res, "Failed to fetch app reports")
  return res.json()
}

export function useAdminAppReports(
  offset: number,
  kind: string,
  appSlug: string,
  status: string,
  userScope: AppReportsUserScope = {},
  options: { enabled?: boolean } = {},
) {
  const userFilterKey = userScope.userId ?? (userScope.excludeUserIds?.length ? `excl:${userScope.excludeUserIds.length}` : "all")
  return useQuery({
    queryKey: queryKeys.admin.appReports(offset, kind, appSlug, status, userFilterKey),
    queryFn: () => fetchAdminAppReportsPage(offset, 50, kind, appSlug, status, userScope),
    enabled: hasAdmin() && (options.enabled ?? true),
    staleTime: 15_000,
  })
}

export function usePatchAppReportMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: AppReport["status"] }) => {
      const res = await fetch(`/v1/admin/app-reports/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) throw await adminError(res, "Failed to update report")
      return res.json()
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "app-reports"] }),
  })
}

// --- LLM Models ---

export interface AdminLlmModel {
  readonly id: string
  readonly displayName: string
  readonly tier: "economy" | "standard" | "premium"
  readonly vendor: "anthropic" | "google" | "openai" | "xai"
  readonly isEnabled: boolean
}

export interface AdminLlmModelsResponse {
  readonly models: AdminLlmModel[]
  /** Keyed by credit rung (`LLM_CREDIT_RUNGS`): economy / standard / premium / premium-direct. */
  readonly tierCosts: Partial<Record<LlmCreditRung, number | null>>
  readonly featureCosts: Record<string, Partial<Record<LlmCreditRung, number | null>>>
}

export function useAdminLlmModels() {
  return useQuery({
    queryKey: queryKeys.admin.llmModels(),
    queryFn: async (): Promise<AdminLlmModelsResponse> => {
      const res = await fetch("/v1/admin/llm-models", {
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to fetch LLM models")
      const json = await res.json()
      return (json.data ?? { models: [], tierCosts: {}, featureCosts: {} }) as AdminLlmModelsResponse
    },
    enabled: hasAdmin(),
    staleTime: 60_000,
  })
}

export function useToggleLlmModelMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ modelId, isEnabled }: { modelId: string; isEnabled: boolean }) => {
      const res = await fetch(`/v1/admin/llm-models/${modelId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify({ isEnabled }),
      })
      if (!res.ok) throw await adminError(res, "Failed to update LLM model")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.llmModels() })
    },
  })
}

// ──────────────────────────────────────────────────────────────────────────
// Node defaults (admin)
// ──────────────────────────────────────────────────────────────────────────

export function useAdminNodeDefaults() {
  return useQuery({
    queryKey: queryKeys.admin.nodeDefaults(),
    queryFn: fetchAdminNodeDefaults,
    enabled: hasAdmin(),
    staleTime: 30_000,
  })
}

export function useUpdateNodeDefaultMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (args: {
      nodeType: string
      provider: string
      qualityLevel?: string | null
      aspectRatio?: string | null
    }) =>
      updateAdminNodeDefault(args.nodeType, {
        provider: args.provider,
        qualityLevel: args.qualityLevel,
        aspectRatio: args.aspectRatio,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.nodeDefaults() })
      qc.invalidateQueries({ queryKey: queryKeys.nodeDefaults.all })
    },
  })
}

export function useResetNodeDefaultMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: deleteAdminNodeDefault,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.nodeDefaults() })
      qc.invalidateQueries({ queryKey: queryKeys.nodeDefaults.all })
    },
  })
}

// ──────────────────────────────────────────────────────────────────────────
// Client apps (admin) — the registry of apps built on the Nodaro SDK.
//
// `workflowsListed` drives THE visibility rule for the user's workflow list:
// a workflow shows iff it is native (app_slug IS NULL) or its app is listed.
// Studio is listed (its workflows are first-class); voice-changer-pro is not
// (its rows are private per-conversion storage). Unregistered apps stay hidden —
// the rule fails closed.
// ──────────────────────────────────────────────────────────────────────────

export interface AdminClientApp {
  readonly slug: string
  readonly name: string
  readonly workflowsListed: boolean
  /** null when the count query failed — render "--", not a misleading 0. */
  readonly workflowCount: number | null
  readonly createdAt: string
}

export function useAdminClientApps() {
  return useQuery({
    queryKey: queryKeys.admin.clientApps(),
    queryFn: async (): Promise<AdminClientApp[]> => {
      const res = await fetch("/v1/admin/client-apps", {
        headers: await getAuthHeaders(),
      })
      if (!res.ok) throw await adminError(res, "Failed to fetch client apps")
      const json = await res.json()
      return (json.data ?? []) as AdminClientApp[]
    },
    enabled: hasAdmin(),
    staleTime: 60_000,
  })
}

export function useToggleClientAppMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ slug, workflowsListed }: { slug: string; workflowsListed: boolean }) => {
      const res = await fetch(`/v1/admin/client-apps/${slug}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...await getAuthHeaders(),
        },
        body: JSON.stringify({ workflowsListed }),
      })
      if (!res.ok) throw await adminError(res, "Failed to update client app")
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.clientApps() })
      // The core registry query is cached with staleTime: Infinity — this toggle
      // is the only thing that moves it, so it must be evicted here or the
      // workflow list keeps filtering on the old listed set for the session.
      qc.invalidateQueries({ queryKey: queryKeys.clientApps.all })
      qc.invalidateQueries({ queryKey: queryKeys.workflows.all })
    },
  })
}

// --- Trends (EE admin: build, test, promote examples, publish) ---
//
// Every draft write carries the revision the screen holds and returns the new
// one; the screen keeps its own copy (never one from a background refetch), so
// a write after someone else's edit is a 409 `draft_conflict`, not a silent
// overwrite. `isDraftConflict` tells the screen to reload.

/** A run that has not ended yet: the test list polls while one is in flight. */
const TREND_RUN_ENDED = new Set(["completed", "failed", "cancelled"])
export const isTrendRunInFlight = (run: Pick<AdminTrendRun, "status">) => !TREND_RUN_ENDED.has(run.status)

/**
 * The trend screens show every write's refusal themselves (a conflict reloads,
 * a blocked publish lists its reasons, the rest toast the server's message),
 * so the app-wide mutation toast (lib/query-client.ts) must not add a second.
 */
const handledByScreen = () => {}

export function isDraftConflict(err: unknown): boolean {
  return err instanceof Error && (err as { code?: unknown }).code === "draft_conflict"
}

export function useNodaroMotionMasking() {
  return useQuery({
    queryKey: queryKeys.admin.nodaroMotionMasking(),
    queryFn: fetchNodaroMotionMasking,
    enabled: hasAdmin(),
    staleTime: 30_000,
  })
}

export function useSaveNodaroMotionMasking() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: saveNodaroMotionMasking,
    onSuccess: (view) => queryClient.setQueryData(queryKeys.admin.nodaroMotionMasking(), view),
  })
}

export function useAdminTrends() {
  return useQuery({
    queryKey: queryKeys.admin.trends(),
    queryFn: fetchAdminTrends,
    enabled: hasAdmin(),
    staleTime: 30_000,
  })
}

/** How often the trend is read while an upscale is being put in its draft on the server. */
export const TREND_UPSCALE_APPLY_POLL_MS = 2_000

export function useAdminTrend(id: string) {
  return useQuery({
    queryKey: queryKeys.admin.trend(id),
    queryFn: () => fetchAdminTrend(id),
    enabled: hasAdmin() && id.length > 0,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    // "Use it" on an upscale runs on the server: read the trend until it is done (or failed).
    refetchInterval: (q) =>
      q.state.data?.upscaleJobs?.some((u) => u.applying && !u.applying.stale) || q.state.data?.sourceCrop?.running
        ? TREND_UPSCALE_APPLY_POLL_MS
        : false,
  })
}

export function useCreateTrend() {
  const qc = useQueryClient()
  return useMutation({
    onError: handledByScreen,
    mutationFn: (input: { slug: string; name: TrendLocalizedText }) => createAdminTrend(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.admin.trends() }),
  })
}

/** Refresh the open trend and the list after a write. */
/**
 * Refresh the open trend and the list after a write. The returned promise
 * settles once the open trend has been refetched, and each hook returns it
 * from `onSuccess`: the mutation stays pending (its buttons off) until the
 * screen shows the data its new revision belongs to, and the screen's own
 * `onSuccess` (which adopts that revision) runs only then. A fresh revision
 * is never paired with a stale list (a second reorder or remove built from
 * the old order would be accepted against the new one).
 */
function useInvalidateTrend() {
  const qc = useQueryClient()
  return (id: string): Promise<void> => {
    void qc.invalidateQueries({ queryKey: queryKeys.admin.trends(), exact: true })
    return qc.invalidateQueries({ queryKey: queryKeys.admin.trend(id), exact: true })
  }
}

export function useSaveTrendDraft(id: string) {
  const qc = useQueryClient()
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({ data, revision }: { data: TrendDraftBody; revision: string }) => saveAdminTrendDraft(id, data, revision),
    onSuccess: () => {
      // "Show prompt" lists the trend's prompt parts as saved: a save may change them.
      void qc.invalidateQueries({ queryKey: queryKeys.admin.trendRunPrompts() })
      return invalidate(id)
    },
  })
}

export function usePatchTrend(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: (patch: { slug?: string; tags?: string[]; badges?: TrendBadge[]; sortOrder?: number }) =>
      patchAdminTrend(id, patch),
    onSuccess: () => invalidate(id),
  })
}

/** Every tag in use (or labelled), with its labels. */
export function useAdminTrendTags(enabled = true) {
  return useQuery({
    queryKey: queryKeys.admin.trendTags(),
    queryFn: fetchAdminTrendTags,
    enabled: hasAdmin() && enabled,
    staleTime: 30_000,
  })
}

/** Save one tag's labels (none clears them). */
export function useSaveTrendTagLabels() {
  const qc = useQueryClient()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({ tag, labels }: { tag: string; labels: Partial<TrendLocalizedText> }) => saveAdminTrendTagLabels(tag, labels),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.admin.trendTags(), exact: true }),
  })
}

/** Copy an uploaded file's URL into the trend's storage (a source clip or a reference picture). */
export function useTrendMedia(id: string) {
  return useMutation({
    onError: handledByScreen,
    mutationFn: (input: { url: string; kind: AdminTrendMediaKind }) => storeAdminTrendMedia(id, input),
  })
}

export function useTrendTestRuns(id: string) {
  return useQuery({
    queryKey: queryKeys.admin.trendTestRuns(id),
    queryFn: () => fetchAdminTrendTestRuns(id),
    enabled: hasAdmin() && id.length > 0,
    refetchInterval: (q) => (q.state.data?.some(isTrendRunInFlight) ? 5_000 : false),
  })
}

export function useStartTrendTestRun(id: string) {
  const qc = useQueryClient()
  return useMutation({
    onError: handledByScreen,
    mutationFn: (body: TrendTestRunRequest) => startAdminTrendTestRun(id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.admin.trendTestRuns(id) }),
  })
}

/** "Show prompt" for a run, as a Full or 4 s preview run (left out = the mode it ran in). */
export function useTrendRunPrompt(jobId: string | null, mode?: AdminTrendPromptMode) {
  return useQuery({
    queryKey: queryKeys.admin.trendRunPrompt(jobId ?? "", mode ?? "run"),
    queryFn: () => fetchAdminTrendRunPrompt(jobId!, mode),
    enabled: hasAdmin() && !!jobId,
    staleTime: Infinity,
    retry: false,
  })
}

export function usePromoteExample(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: (jobId: string) => promoteAdminTrendExample(id, jobId),
    onSuccess: () => invalidate(id),
  })
}

export function useReorderExamples(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({ order, revision }: { order: number[]; revision: string }) => reorderAdminTrendExamples(id, order, revision),
    onSuccess: () => invalidate(id),
  })
}

export function useRemoveExample(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({ index, revision }: { index: number; revision: string }) => removeAdminTrendExample(id, index, revision),
    onSuccess: () => invalidate(id),
  })
}

export function usePublishTrend(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: (revision?: string) => publishAdminTrend(id, revision),
    onSuccess: () => invalidate(id),
  })
}

export function useUnpublishTrend(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: () => unpublishAdminTrend(id),
    onSuccess: () => invalidate(id),
  })
}

export function useArchiveTrend(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: () => archiveAdminTrend(id),
    onSuccess: () => invalidate(id),
  })
}

export function useRestoreTrend(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: () => restoreAdminTrend(id),
    onSuccess: () => invalidate(id),
  })
}

export function useDeleteTrendTestRun(id: string) {
  const qc = useQueryClient()
  return useMutation({
    onError: handledByScreen,
    mutationFn: (jobId: string) => deleteAdminTrendTestRun(id, jobId),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.admin.trendTestRuns(id) }),
  })
}

/** Mask the saved draft's source clip once (the admin pays); follow the job with `useTrendFaceMaskJob`. */
export function useStartTrendFaceMask(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: (revision: string) => startAdminTrendFaceMask(id, revision),
    onSuccess: () => invalidate(id),
  })
}

/** Follow a face mask job until it ends (every 5 s while it runs). */
export function useTrendFaceMaskJob(jobId: string | null) {
  return useQuery({
    queryKey: queryKeys.admin.trendFaceMaskJob(jobId ?? ""),
    queryFn: () => fetchAdminTrendFaceMaskJob(jobId!),
    enabled: hasAdmin() && !!jobId,
    refetchInterval: (q) => {
      const status = q.state.data?.status
      return status === "completed" || status === "failed" || status === "cancelled" ? false : 5_000
    },
  })
}

/** Store a finished face mask on the draft at `revision`. */
export function useApproveTrendFaceMask(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({ jobId, revision }: { jobId: string; revision: string }) => approveAdminTrendFaceMask(id, jobId, revision),
    onSuccess: () => invalidate(id),
  })
}

/** Save a full-depth clip's stored scene description (full run or preview) on the draft. */
export function useSaveTrendSceneDescription(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({ which, text, revision }: { which: AdminTrendSceneDescriptionWhich; text: string; revision: string }) =>
      saveAdminTrendSceneDescription(id, which, text, revision),
    onSuccess: () => invalidate(id),
  })
}

/** Make every person mask not made yet (the admin pays); move them on with `useAdvanceTrendFaceMaskVariants`. */
export function useStartTrendFaceMaskVariants(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: (revision: string) => startAdminTrendFaceMaskVariants(id, revision),
    onSuccess: () => invalidate(id),
  })
}

/** Move the person masks being made on; the trend reloads when one moved. */
export function useAdvanceTrendFaceMaskVariants(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: (revision: string) => advanceAdminTrendFaceMaskVariants(id, revision),
    onSuccess: (r) => {
      if (r.changed) invalidate(id)
    },
  })
}

/** Clear the draft's face mask at `revision`. */
export function useClearTrendFaceMask(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: (revision: string) => clearAdminTrendFaceMask(id, revision),
    onSuccess: () => invalidate(id),
  })
}

/** Upscale the saved draft's source clip or one example to 720p or 1080p (the admin pays); follow it with `useTrendUpscaleJob`. */
export function useStartTrendUpscale(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({
      target,
      resolution,
      revision,
      idempotencyKey,
    }: {
      target: AdminTrendUpscaleTarget
      resolution: AdminTrendUpscaleResolution
      revision: string
      idempotencyKey: string
    }) => startAdminTrendUpscale(id, target, resolution, revision, idempotencyKey),
    onSuccess: () => invalidate(id),
  })
}

/** Follow an upscale job until it ends (every 5 s while it runs). */
export function useTrendUpscaleJob(jobId: string | null) {
  return useQuery({
    queryKey: queryKeys.admin.trendUpscaleJob(jobId ?? ""),
    queryFn: () => fetchAdminTrendUpscaleJob(jobId!),
    enabled: hasAdmin() && !!jobId,
    refetchInterval: (q) => {
      const status = q.state.data?.status
      return status === "completed" || status === "failed" || status === "cancelled" ? false : 5_000
    },
  })
}

/** Use a finished upscale at `revision` (the server finishes it in the background); stays pending until the trend is read again. */
export function useApplyTrendUpscale(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({ jobId, revision }: { jobId: string; revision: string }) => applyAdminTrendUpscale(id, jobId, revision),
    onSuccess: () => invalidate(id),
  })
}

/** Discard an upscale in the making at `revision`. */
export function useDiscardTrendUpscale(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({ jobId, revision }: { jobId: string; revision: string }) => discardAdminTrendUpscale(id, jobId, revision),
    onSuccess: () => invalidate(id),
  })
}

/** Crop one frame of the saved original into a picture in trend storage (a slot's default picture); the draft is not written. */
export function useCropTrendFrame(id: string) {
  return useMutation({
    onError: handledByScreen,
    mutationFn: (body: AdminTrendFrameCrop) => cropAdminTrendFrame(id, body),
  })
}

/** Crop the saved source clip to 16:9 or 9:16 (in the background). */
export function useStartTrendCrop(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({ aspect, position, revision }: { aspect: AdminTrendCropAspect; position: number; revision: string }) =>
      startAdminTrendCrop(id, aspect, position, revision),
    onSuccess: () => invalidate(id),
  })
}

/** Dismiss a failed source crop at `revision`. */
export function useDismissTrendCrop(id: string) {
  const invalidate = useInvalidateTrend()
  return useMutation({
    onError: handledByScreen,
    mutationFn: ({ revision }: { revision: string }) => dismissAdminTrendCrop(id, revision),
    onSuccess: () => invalidate(id),
  })
}

export function useEngineEnvironments() {
  return useQuery({
    queryKey: queryKeys.admin.trendEngineEnvironments(),
    queryFn: fetchTrendEngineEnvironments,
    enabled: hasAdmin(),
    staleTime: 60_000,
  })
}
