import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import type { FastifyInstance } from "fastify"
import type { McpSession } from "../session.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import { supabase } from "../../supabase.js"
import { isUuid } from "./_id-guard.js"
import { registerUpdateJob } from "./job-update-tool.js"
import { failureGuidance } from "./_job-error.js"
import { withOwnerOnlyRowFields } from "../../job-owner-output.js"
import { CHILD_JOB_COLUMN, TREND_RUN_MARKER_SELECT, jobOutputShown, maskTrendRunError, maskTrendRunErrors, redactPrivateJobData, trendRunErrorText, TRASHED_JOB_COLUMN } from "../../public-job-data.js"
import { jobRowProviderWordsFor } from "../../provider-words.js"
import { jobRowRunMetaShownTo } from "../../provider-meta-shown.js"
import { runJobsProviderWords } from "../../provider-words-readers.js"
import { JOB_STATUSES } from "../../job-status.js"
import { completedJobGuidance, jobView, JOB_VIEW_SCHEMA, outputSizeOf, resolveOutputUrl } from "./_job-view.js"
import { waitForJob, waitForJobCallSeconds, WAIT_FOR_JOB_CALL_CEILING_S } from "./_wait-for-job.js"
import { publicCreditFieldsOf, runCreditsFor } from "../../job-credit-status.js"
import { fillJobRenderQuality, fillJobsRenderQuality } from "../../render-label-fill.js"
import { OWNER_ONLY_RENDER_JOBS, isPreviewListing, renderListingMedium } from "../../render-listing.js"
import { RENDER_NODE_TYPE_IDS } from "@nodaro/shared/nodes"
import { bannedGalleryUsersFilter, galleryHides, loadGalleryModeration } from "../../gallery-moderation.js"
import { surfaceAllowsPublicOutputs } from "../../surface-profile.js"
import { JOB_SOURCES } from "../../job-source.js"
import { applyJobListFilters, jobListFilterSelect, ratingsNotAvailable, withoutFilterEmbeds, MAX_JOB_LIST_FILTER_VALUES, type JobListFilters } from "../../job-list-filters.js"
import { jobOwnerStateFor, ownerStateFields, type JobOwnerStateMap } from "../../job-owner-state.js"
import { JOB_RATINGS, JOB_RATING_FILTERS, setJobRating } from "../../job-ratings.js"
import { liveSessionsOfJobs } from "../../job-sessions.js"
import { queueInfoFor, waitingRowsOf, withoutLaneStamp, type QueueInfo } from "../../concurrency-lanes/queue-info.js"
import { readWithLaneStamp } from "../../concurrency-lanes/columns.js"
import { mcpQueueText } from "../../concurrency-lanes/queue-copy.js"
import { amountsNote, statedJobRow, unitFields } from "../amounts.js"
import { statedFields, statedName } from "../deployment-name.js"

const jobsReadGate: ToolGate = { required: ["jobs:read"] }

// What get_job reads. display_cost (USD) is excluded — see list_jobs.
// error_hint (migration 376) backs failureGuidance's suggestedProvider.
// workflow_execution_id is read for the run rule alone (runJobsProviderWords
// judges a run's job's words by the run's workflow, then takes it off).
const GET_JOB_COLUMNS =
  "id, status, progress, input_data, output_data, error_message, error_detail, error_hint, created_at, started_at, completed_at, job_type, credits, user_id, usage_log_id, workflow_execution_id" as const
// Rating a job writes to it, as REST's PUT /v1/jobs/:id/rating needs assets:write.
const jobsRateGate: ToolGate = { required: ["assets:write"] }

type PublicCreditFields = ReturnType<typeof publicCreditFieldsOf>

/** The run a listed job belongs to, read only to keep a use-case run's steps out of the listing. */
const USE_CASE_RUN_EMBED = "workflow_executions!workflow_execution_id(trigger_type)"

/** A job of a use-case run's own inner run (its execution's trigger is `use_case`): listed only through the run. */
function isUseCaseRunStep(row: Readonly<Record<string, unknown>>): boolean {
  if (row.workflow_execution_id == null) return false
  // A to-one embed arrives as an object; a one-element array is read the same (as GET /v1/jobs reads it).
  const embed = row.workflow_executions
  const execution = (Array.isArray(embed) ? embed[0] : embed) as { trigger_type?: unknown } | null | undefined
  return execution?.trigger_type === "use_case"
}

/** The row without the run embed, which is never returned. */
function withoutRunEmbed(row: Record<string, unknown>): Record<string, unknown> {
  const { workflow_executions: _execution, ...rest } = row
  return rest
}

/**
 * Replace each row's `usage_log_id` with `credits_charged` — the run's settled
 * charge, its steps (child jobs) and settled side holds included — plus
 * `credits_held` (the run's hold) and `credits_released`, read through the one
 * run loader (a read per table for all rows). `credits` stays the job's own
 * hold. The raw usage-log id never reaches the agent.
 */
async function withCreditsCharged<T extends { usage_log_id?: unknown; id?: unknown; credits?: unknown; input_data?: unknown }>(
  rows: readonly T[],
  ownerId: string,
): Promise<Array<Omit<T, "usage_log_id"> & PublicCreditFields>> {
  const logId = (r: T) => (typeof r.usage_log_id === "string" ? r.usage_log_id : null)
  const jobId = (r: T) => (typeof r.id === "string" ? r.id : null)
  const credits = await runCreditsFor(
    rows.flatMap((r) => {
      const id = jobId(r)
      // A use-case run's steps are its inner execution's jobs (read off its input).
      return id ? [{ id, usage_log_id: logId(r), credits: typeof r.credits === "number" ? r.credits : null, input_data: r.input_data }] : []
    }),
    ownerId,
  )
  return rows.map((r) => {
    const { usage_log_id: _log, ...rest } = r
    // Every figure in the deployment's unit when it has one (lib/mcp/amounts.ts).
    return statedJobRow({ ...rest, ...publicCreditFieldsOf(jobId(r), credits) })
  })
}

export interface RegisterJobsOpts {
  server: McpServer
  session: McpSession
  /**
   * Kept on the opts shape for symmetry with other registrars and so a
   * future v1.2 tool can hop to `mcpInject()` if a route grows MCP-specific
   * shaping. The current handlers query Supabase directly because the GET
   * endpoints' Fastify auth path requires `req.userId` set from a request
   * body, and GETs have no body.
   */
  fastify: FastifyInstance
}

/**
 * Job-discovery tools.
 *
 * v1.1 only ships single-shot reads (`list_jobs`, `get_job`); v1.2 will add
 * `tasks/get` long-poll for in-flight jobs. We query Supabase directly,
 * filtered by `session.userId`, because:
 *  1. The OAuth scope (`jobs:read`) is already gated at the MCP layer.
 *  2. The HTTP routes' user resolution path doesn't apply for GETs over
 *     `mcpInject()` (no body to carry `userId`).
 */
export function registerJobs({ server, session, fastify }: RegisterJobsOpts): void {
  if (passesGate(session, jobsRateGate)) {
    registerRateJob(server, session)
    registerUpdateJob(server, session, fastify.log)
  }
  if (!passesGate(session, jobsReadGate)) return

  server.registerTool(
    "list_jobs",
    {
      title: "List Jobs (raw data)",
      description:
        "Raw structured listing of the user's jobs. Returns JSON only — " +
        "no widget, no thumbnails. Use `browse_gallery` instead when the " +
        "user wants to SEE their gallery / library (renders a clickable " +
        "image grid). Use this tool only when the agent needs structured " +
        "fields (status, error_message, credits, timestamps) for " +
        "programmatic logic — e.g. \"how many failed yesterday\", \"how " +
        "many credits did I burn this week\" (sum credits_charged: it " +
        "includes the run's steps; credits is the job's own hold, which it " +
        "can settle below). Your own " +
        "jobs carry favorited and rating." +
        amountsNote(),
      inputSchema: {
        scope: z
          .enum(["mine", "public"])
          .optional()
          .describe(
            "`mine` (default) returns the authenticated user's own " +
            "library. `public` returns recent public outputs from " +
            "OTHER users (excludes the caller's own items, mirroring " +
            "the web app's public gallery) — only use when the user " +
            "explicitly asks for the public gallery / trending / what " +
            "others are making.",
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Max items to return (default 50, max 200)."),
        cursor: z
          .string()
          .optional()
          .describe("ISO `created_at` timestamp from a prior result's `next_cursor`"),
        // Derived from the canonical vocabulary, never re-typed: a hand-rolled
        // copy silently rejects the next status the platform adds (it rejected
        // `pending_review` on day one of the job-policy hook). One status or a
        // list: a single string stays valid for the callers that send one.
        status: z.union([z.enum(JOB_STATUSES), z.array(z.enum(JOB_STATUSES)).min(1)]).optional(),
        kinds: z
          .array(z.enum(["image", "video", "audio"]))
          .min(1)
          .optional()
          .describe(
            "Media kinds to include. Default: `[\"image\", \"video\"]` " +
            "— skips audio because most users browse visual generations. " +
            "Pass any combination explicitly: `[\"audio\"]` for music / " +
            "TTS only, `[\"image\", \"video\", \"audio\"]` for " +
            "everything, etc.",
          ),
        // The owner filters below are lib/job-list-filters.ts, the same as
        // GET /v1/jobs, and apply to scope mine only.
        types: z
          .array(z.string().min(1).max(100))
          .min(1)
          .max(MAX_JOB_LIST_FILTER_VALUES)
          .optional()
          .describe("input_data.type values (the route that made the job, e.g. generate-image). Lifts the default kinds."),
        sources: z
          .array(z.enum(JOB_SOURCES))
          .min(1)
          .optional()
          .describe("Who made it; mcp = your MCP clients."),
        favorited: z.boolean().optional().describe("true: only jobs you favorited; false: only the rest."),
        rating: z.enum(JOB_RATING_FILTERS).optional().describe("Your rating: good, bad, rated (any) or unrated."),
        project_id: z
          .union([z.literal("none"), z.string().uuid()])
          .optional()
          .describe("Jobs a session of this project holds now; none = a session with no project. Each job once."),
        in_session: z.boolean().optional().describe("false: jobs no session holds (General); true: jobs at least one holds."),
        with_sessions: z.boolean().optional().describe("Each job also lists the sessions holding it (id, title, projectId)."),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const limit = args.limit ?? 50
      const scope = args.scope ?? "mine"
      const filters: JobListFilters = {
        ...(args.status ? { statuses: Array.isArray(args.status) ? args.status : [args.status] } : {}),
        ...(args.types ? { types: args.types } : {}),
        ...(args.sources ? { sources: args.sources } : {}),
        ...(args.favorited !== undefined ? { favorited: args.favorited } : {}),
        ...(args.rating ? { rating: args.rating } : {}),
        ...(args.project_id ? { projectId: args.project_id.toLowerCase() } : {}),
        ...(args.in_session !== undefined ? { inSession: args.in_session } : {}),
      }
      if (filters.projectId && filters.inSession === false) {
        return { content: [{ type: "text", text: "project_id lists jobs that are in a session: it cannot be combined with in_session false." }], isError: true }
      }
      // Someone else's jobs have no favorite or rating of yours to filter on,
      // and the public scope is the gallery: its kinds are what it lists.
      if (scope !== "mine" && (filters.types || filters.sources || filters.favorited !== undefined || filters.rating || filters.projectId || filters.inSession !== undefined || args.with_sessions)) {
        return {
          content: [{ type: "text", text: "types, sources, favorited, rating, project_id, in_session and with_sessions are about your own jobs: use scope \"mine\"." }],
          isError: true,
        }
      }
      // The public scope is the gallery: a deployment that does not allow
      // public work has none (`surfaceAllowsPublicOutputs`), so it lists
      // nothing, without reading a job.
      if (scope !== "mine" && !surfaceAllowsPublicOutputs()) {
        return { content: [{ type: "text", text: JSON.stringify({ data: [], next_cursor: null }, null, 2) }] }
      }
      // display_cost (USD) intentionally excluded — MCP surfaces only the
      // credits abstraction; raw $ pricing is internal/admin and distracts
      // the agent's response (Claude was rendering "" in chat for
      // every job before this was stripped).
      const baseSelect =
        "id, status, progress, input_data, output_data, error_message, error_detail, created_at, completed_at, job_type, credits"
      // Build the filter chain BEFORE order/limit so the supabase mock
      // chain in tests (.from().select().eq().order().limit()) matches.
      // For the public gallery, force is_public=true, status=completed,
      // AND user_id != caller — same as the web app's public gallery
      // which never shows the caller their own items.
      //
      // The public scope is the gallery, so it takes the gallery's moderation
      // (lib/gallery-moderation.ts): blocked creators out in the query, banned
      // words dropped below. `user_id` is read for that check only and never
      // returned — it is someone else's.
      const moderation = scope === "mine" ? null : await loadGalleryModeration()
      const excludedUsers = moderation ? bannedGalleryUsersFilter(moderation) : null
      let filtered =
        scope === "mine"
          // trash-read: applyJobListFilters below leaves the Trash out.
          ? supabase.from("jobs").select(`${baseSelect}, usage_log_id, workflow_execution_id, ${USE_CASE_RUN_EMBED}${jobListFilterSelect(filters)}`).eq("user_id", session.userId)
          : supabase
              .from("jobs")
              .select(`${baseSelect}, user_id`)
              .is(TRASHED_JOB_COLUMN, null)
              .eq("is_public", true)
              .eq("status", "completed")
              .neq("user_id", session.userId)
      if (excludedUsers) filtered = filtered.filter("user_id", "not.in", excludedUsers)
      if (args.cursor) filtered = filtered.lt("created_at", args.cursor)
      // Status, types, favorited and rating — the public scope is always
      // completed work, as it has been.
      if (scope === "mine") filtered = applyJobListFilters(filtered, filters, session.userId)
      const query = filtered.order("created_at", { ascending: false }).limit(limit)
      const { data, error } = await query
      if (error) {
        return {
          content: [{ type: "text", text: ratingsNotAvailable(filters, error) ? "Ratings are not available on this server yet." : `Error: ${error.message}` }],
          isError: true,
        }
      }
      // Both scopes' rows as plain records: the two selects differ by one
      // column (the owner's usage_log_id / someone else's user_id). The
      // filters' embeds were only for filtering.
      const page = (data ?? []) as Array<Record<string, unknown>>
      // Where the next page starts — from the RAW page the database returned,
      // as GET /v1/jobs does: the kinds and moderation filters below thin a
      // page AFTER it is read, and paging off the thinned rows would end the
      // listing early (a full page whose last rows were dropped has no cursor)
      // or re-read rows it already passed.
      const lastRead = page[page.length - 1]
      const nextCursor = page.length === limit && lastRead?.created_at ? (lastRead.created_at as string) : null
      // A use-case run's steps are listed only through the run (decided
      // 2026-11-17), as GET /v1/jobs lists them: its credits_charged holds
      // theirs, so listed beside it they would be summed twice.
      let rows = page.filter((row) => !isUseCaseRunStep(row)).map((row) => withoutFilterEmbeds(withoutRunEmbed(row)))
      // Map of media kind → set of job_type strings that produce that
      // media. Filtering happens in JS rather than in the SQL query so a
      // multi-kind selection (e.g. ["image", "video"]) is just a set
      // union — keeps the query simple and avoids a giant `.in(...)`.
      const setForKind: Record<string, string[]> = {
        image: [
          "generate-image",
          "image-to-image",
          "edit-image",
          "generate-character",
          "generate-character-asset",
          "generate-location",
          "generate-location-asset",
          "generate-object",
          "generate-object-asset",
          "generate-creature",
          "generate-creature-asset",
        ],
        video: [
          "image-to-video",
          "text-to-video",
          "generate-video",
          "video-to-video",
          "lip-sync",
          "motion-transfer",
          "extend-video",
          "combine-videos",
          "add-captions",
          "extract-frame",
          // A render (RENDER_NODE_TYPES: Apply EDL) is a video OR an audio
          // file: it sits on both kinds and is matched per job by its output
          // below (decided 2026-10-06).
          ...RENDER_NODE_TYPE_IDS,
        ],
        audio: [
          "text-to-speech",
          "generate-music",
          "text-to-audio",
          "extract-youtube-audio",
          ...RENDER_NODE_TYPE_IDS,
        ],
      }
      // Default kinds: image + video. Audio is opt-in because most users
      // browse for visual generations; surfacing TTS / music outputs by
      // default clutters the gallery view. Caller can pass `["audio"]`
      // or `["image","video","audio"]` etc. for any combination. Asking for
      // `types` names what to list, so it lifts the default: a text job
      // (llm-structured) has no media kind and would never be listed.
      const kinds = args.kinds ?? (filters.types ? null : ["image", "video"])
      // A job is listed when a requested kind's allowlist holds its type. A
      // render is on two kinds but is only ONE of them per job — the medium its
      // output holds (its order's, while it runs) — and an owner-only one
      // (Apply EDL) lists in scope mine only: the public scope is a gallery,
      // which has never listed a render (a Preview is private; a public final
      // would be exposure nobody decided).
      const listedUnder = (r: { job_type?: unknown; input_data?: unknown; output_data?: unknown }): readonly string[] => {
        const type = r.job_type as string | null | undefined
        if (!type) return []
        const renderMedium = renderListingMedium(type, r.input_data, r.output_data)
        if (renderMedium) return scope === "mine" || !OWNER_ONLY_RENDER_JOBS.has(type) ? [renderMedium] : []
        return Object.keys(setForKind).filter((k) => setForKind[k]?.includes(type))
      }
      if (kinds) rows = rows.filter((r) => listedUnder(r).some((k) => kinds.includes(k as "image" | "video" | "audio")))
      // Your own run's job keeps its provider words only when you can open the
      // run's workflow (one read for the page's runs, one per distinct
      // workflow, only for rows with words); the run id is read for that alone
      // and taken off. The public scope reads no run id: its rows are never
      // yours, and lose their words below.
      rows = await runJobsProviderWords(rows, { isAdmin: false, userId: session.userId })
      // An old render carries no stored Preview label: fill it from the order,
      // by the rule the job-status routes use (decided 2026-10-06; response only).
      // A trend run's failure text is replaced (maskTrendRunError): an MCP
      // session is never an admin one.
      // A failed row's words are the platform's: in the deployment's own name (deployment-name.ts).
      // Your own jobs (scope mine) also carry their owner-only output fields (lib/job-owner-output.ts); the public
      // scope's rows are never yours and carry none (the helper reads each row's own owner, `user_id` or the scope's).
      const filledRows = fillJobsRenderQuality(rows)
      rows = maskTrendRunErrors(redactPrivateJobData(filledRows), false).map((r, i) => {
        const own = scope === "mine" ? withOwnerOnlyRowFields(r, { user_id: session.userId, output_data: (filledRows[i] as { output_data?: unknown } | undefined)?.output_data }, { userId: session.userId }) : r
        return statedFields(isPreviewListing(own) ? { ...own, preview: true } : own, ["error_message"])
      })
      // Your own jobs carry what each one was charged once settled
      // (`credits` is the hold) — the sum to read for "what did I spend" —
      // and your favorite / rating of each. Someone else's (public scope)
      // carry neither.
      let shown: Array<Record<string, unknown>>
      if (moderation) {
        shown = (rows as Array<Record<string, unknown>>)
          .filter((r) => !galleryHides(moderation, { userId: r.user_id as string | undefined, inputData: r.input_data, outputData: r.output_data }))
          // Someone else's job never carries its provider's words: they are its
          // owner's (lib/provider-words.ts), judged by `user_id` before it goes.
          .map((r) => jobRowProviderWordsFor(r, { isAdmin: false, userId: session.userId }))
          // Nor, where the deployment hides its provider details, its task: only
          // its owner continues a result with it (lib/provider-meta-shown.ts).
          .map((r) => jobRowRunMetaShownTo(r, r.user_id, session.userId))
          .map(({ user_id: _owner, ...row }) => statedJobRow(row))
      } else {
        const charged = await withCreditsCharged(rows, session.userId)
        // A failed read leaves the two fields out (unknown), as GET /v1/jobs
        // does — the jobs still list.
        let state: JobOwnerStateMap | null = null
        try {
          state = await jobOwnerStateFor(session.userId, charged.map((r) => r.id as string))
        } catch (err) {
          fastify.log.warn({ err }, "list_jobs: job owner state unavailable, favorited / rating omitted")
        }
        shown = charged.map((r) => ({ ...r, ...ownerStateFields(r.id as string, state) }))
        if (args.with_sessions) {
          const links = await liveSessionsOfJobs(session.userId, shown.map((r) => r.id as string))
          if (links.error) return { content: [{ type: "text", text: "Error: could not read the jobs' sessions — try again." }], isError: true }
          shown = shown.map((r) => ({ ...r, sessions: links.data.get(r.id as string) ?? [] }))
        }
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ data: shown, next_cursor: nextCursor, ...unitFields() }, null, 2),
          },
        ],
      }
    },
  )

  server.registerTool(
    "get_job",
    {
      title: "Get Job",
      description:
        "Fetch one of your jobs by id. structuredContent is the job envelope: status (pending | queued | processing | completed | failed | cancelled | pending_review), " +
        "progress, jobType, assetKind, outputUrl (the finished image/video/audio; width/height in pixels when known), outputData, input (the prompt as sent), errorMessage, credits (the hold), creditsCharged (charged once settled, the run's steps included; can be lower), creditsHeld (the run's hold) and timestamps; on failed/cancelled/pending_review " +
        "also retryable, guidance and — for a safety block with a catalog fallback — suggestedProvider. " +
        "queued = waiting for a free slot: guidance gives its place in line; not a failure, do not re-run. " +
        "Poll every 5–10 s (image: about a minute; video: 2–10 minutes), or wait_for_job (blocks up to " + WAIT_FOR_JOB_CALL_CEILING_S + " s a call; call it again while the job runs)." +
        amountsNote(),
      inputSchema: {
        job_id: z.string().min(1),
      },
      outputSchema: JOB_VIEW_SCHEMA,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      // Guard the uuid PK before querying — a non-UUID id (KIE task id,
      // app-run id, truncated id, pasted URL) would make Postgres throw
      // `invalid input syntax for type uuid` and the handler would forward
      // that raw error. A non-UUID can't be a job we hold, so it is simply
      // "not found".
      if (!isUuid(args.job_id)) {
        return {
          content: [
            { type: "text", text: `Job ${args.job_id} not found (expected a job UUID)` },
          ],
          isError: true,
        }
      }
      // lane_queued_at (read tolerantly) is the clock of a waiting job's
      // queue.waitedSeconds, as on the REST job reads; never sent.
      const { data: read, error } = await readWithLaneStamp(
        "job",
        (stamp) =>
          supabase
            .from("jobs")
            // The stamp is read for the queue's clock only; the row is typed as the columns.
            .select(`${GET_JOB_COLUMNS}${stamp}` as typeof GET_JOB_COLUMNS)
            .eq("id", args.job_id)
            .eq("user_id", session.userId)
            // A child job reads as one that does not exist (CHILD_JOB_COLUMN); an
            // MCP session has no admin reading. So does a job in the Trash.
            .is(CHILD_JOB_COLUMN, null)
            .is(TRASHED_JOB_COLUMN, null)
            .maybeSingle(),
      )
      if (error) {
        return {
          content: [{ type: "text", text: `Error: ${error.message}` }],
          isError: true,
        }
      }
      if (!read) {
        return {
          content: [{ type: "text", text: `Job ${args.job_id} not found` }],
          isError: true,
        }
      }
      // A job waiting for a slot: where it stands in its line (no gate read
      // for any other job; none on a gate error).
      const waiting = waitingRowsOf("job", [read])
      const queue = waiting.length > 0 ? (await queueInfoFor(waiting)).get(read.id) : undefined
      const guidance = queue ? queuedGuidance(queue) : undefined
      // A run's job keeps its provider words only when the caller can open the
      // run's workflow; the run id is read for that alone and taken off.
      const [data] = await runJobsProviderWords([withoutLaneStamp(read)], { isAdmin: false, userId: session.userId })
      // On failure, add an explicit `retryable` flag (mirrors get_asset) plus
      // `guidance` and — for a safety-block with a catalog fallback —
      // `suggestedProvider`, a real model id the SAME request can retry on.
      // An old render carries no stored Preview label: fill it from the order
      // (response only, never written back), as the job-status routes do.
      // A trend run's failure text is replaced before either envelope is built.
      const [charged] = await withCreditsCharged([maskTrendRunError(data!, false)], session.userId)
      const filled = fillJobRenderQuality(charged!)
      // The caller reads their own job (the read above): its owner-only output fields too (lib/job-owner-output.ts).
      const publicData = withOwnerOnlyRowFields(redactPrivateJobData(filled), filled as { user_id?: unknown; output_data?: unknown }, { userId: session.userId })
      const failed = publicData.status === "failed" || publicData.status === "cancelled"
      const payload = failed
        ? {
            // The failure's words in the deployment's own name (deployment-name.ts); the guidance is read off the words as saved.
            data: statedFields(publicData, ["error_message"]),
            ...statedFields(
              failureGuidance({
                error_message: publicData.error_message as string | null,
                error_hint: (publicData as { error_hint?: unknown }).error_hint,
                input_data: (publicData as { input_data?: unknown }).input_data,
              }),
              ["guidance"],
            ),
          }
        : publicData.status === "pending_review"
          ? {
              // A third branch, not a failure and not a plain read (spec
              // 2026-09-03-job-policy-hook-design §6.4): the job finished
              // generating and its output is deliberately withheld. Without
              // this the agent sees a status it has no vocabulary for, with a
              // null output_data, and re-runs the request — whose duplicate is
              // held too, at full provider cost.
              data: publicData,
              retryable: false,
              guidance:
                "This job finished generating but its output is held for human review and is " +
                "deliberately withheld. Do NOT re-run it — a duplicate would be held too, and " +
                "charged again. Poll `get_job` later: the output appears when the review approves " +
                "it, or the job becomes `failed` with a policy reason if it is rejected.",
            }
          : queue && guidance
            ? {
                // Waiting for a free slot (concurrency lanes): not a failure,
                // and nothing to re-run — the job keeps its place in line.
                data: { ...publicData, queue },
                guidance,
              }
            : publicData.status === "completed" && completedJobGuidance(publicData.output_data as Record<string, unknown> | null)
              ? // A clip delivered in part, or a result that came back unchanged: said in words beside the row, so it
                // is never reported as the whole clip or as the asked edit.
                { data: publicData, guidance: completedJobGuidance(publicData.output_data as Record<string, unknown> | null) }
              : { data: publicData }
      const view = jobView(filled as Parameters<typeof jobView>[0], { userId: session.userId })
      return {
        content: [{ type: "text", text: JSON.stringify({ ...payload, ...unitFields() }, null, 2) }],
        // The one envelope (audit 2026-09-06 fix #2): the text keeps its
        // `{ data, … }` shape for existing clients; hosts and agents that read
        // structuredContent get the same normalised view get_asset and
        // wait_for_job return.
        structuredContent: guidance ? { ...view, guidance } : view,
      }
    },
  )

  // WAIT (audit 2026-09-06 fix #2, A-9 / D-7): the blocking alternative to
  // polling. Ownership is checked BEFORE waiting (the loop itself reads by id
  // only), the wait stops on the request's own signal, and a deadline is a
  // status (`timeout`) with next-step guidance, never an error — the job is
  // still running.
  //
  // ONE CALL NEVER OUTLIVES THE CLIENT. MCP clients cut a tool call off on
  // their own clock — the reference SDK's default request timeout is 60 s, and
  // hosts observed in the field give up between 60 and 90 s — and this route
  // answers in JSON-response mode, so no in-request progress notification can
  // keep the call alive. A wait longer than that client clock does not wait
  // longer: the client errors, the agent reads a failed tool call, and it may
  // re-run a generation that is still rendering. So every call answers by
  // `WAIT_FOR_JOB_CALL_CEILING_S`, whatever `timeout_s` asks (the schema keeps
  // accepting up to 120 so existing callers do not start failing validation),
  // and a long job is waited on by calling again: the wait is keyed by job id
  // alone, so a repeat call resumes it with nothing lost.
  server.registerTool(
    "wait_for_job",
    {
      title: "Wait For Job",
      description:
        `Block until one of your jobs finishes and return the same job envelope get_job returns. Each call waits at most ${WAIT_FOR_JOB_CALL_CEILING_S} s ` +
        "(longer than that, MCP clients cut the call off). " +
        "If the job is still running then, the result is status `timeout` (not an error) with its progress: call wait_for_job again with the same job_id — it resumes, nothing is lost — and never re-run the generation. " +
        "A held job answers `pending_review` at once — do not re-run it. A job waiting for a free slot answers `timeout` with its place in line: call again. " +
        "A video can take 2–10 minutes: expect several calls." +
        amountsNote(),
      inputSchema: {
        job_id: z.string().min(1),
        timeout_s: z
          .number()
          .int()
          .min(1)
          .max(120)
          .optional()
          .describe(`Seconds to wait before answering \`timeout\` (default and most ${WAIT_FOR_JOB_CALL_CEILING_S}; a larger value waits ${WAIT_FOR_JOB_CALL_CEILING_S}).`),
      },
      outputSchema: JOB_VIEW_SCHEMA,
      annotations: { readOnlyHint: true },
    },
    async (args, extra) => {
      if (!isUuid(args.job_id)) {
        return { content: [{ type: "text", text: `Job ${args.job_id} not found (expected a job UUID)` }], isError: true }
      }
      // Ownership, and never a child job (CHILD_JOB_COLUMN) — checked here, not
      // in the shared wait loop, which server-side callers use on children.
      const { data: own, error } = await supabase
        .from("jobs")
        .select(`id, ${TREND_RUN_MARKER_SELECT}`)
        .eq("id", args.job_id)
        .eq("user_id", session.userId)
        .is(CHILD_JOB_COLUMN, null)
        .is(TRASHED_JOB_COLUMN, null)
        .maybeSingle()
      if (error) return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true }
      if (!own) return { content: [{ type: "text", text: `Job ${args.job_id} not found` }], isError: true }
      const waitS = waitForJobCallSeconds(args.timeout_s)
      const waited = await waitForJob({ jobId: args.job_id, timeoutMs: waitS * 1000, signal: extra?.signal, withQueue: true })
      if (waited.status === "timeout" || waited.status === "aborted") {
        const seen = waited.lastSeen
        const view = {
          jobId: args.job_id,
          status: waited.status,
          progress: seen?.progress ?? null,
          jobType: waited.jobType,
          outputUrl: null,
          outputData: null,
          errorMessage: null,
          createdAt: seen?.createdAt ?? null,
          startedAt: seen?.startedAt ?? null,
        }
        // A job still waiting for a free slot is told as such, with its place
        // in line — never as running, and never as a failure.
        if (waited.status === "timeout" && seen?.queue) {
          const guidance = queuedGuidance(seen.queue)
          return {
            content: [{ type: "text", text: `Job ${args.job_id} has not started yet. ${guidance}` }],
            structuredContent: { ...view, guidance },
          }
        }
        const text =
          waited.status === "timeout"
            ? stillRunningText(args.job_id, waitS, seen)
            : `Wait for job ${args.job_id} was cancelled by the client; the job itself keeps running — poll get_job.`
        return { content: [{ type: "text", text }], structuredContent: view }
      }
      // Terminal or held: read the full public row once so the envelope
      // carries credits, timestamps and the failure guidance.
      const { data: read } = await supabase
        .from("jobs")
        .select("id, status, progress, input_data, output_data, error_message, error_detail, error_hint, created_at, started_at, completed_at, job_type, credits, user_id, usage_log_id, workflow_execution_id")
        .eq("id", args.job_id)
        .eq("user_id", session.userId)
        .is(CHILD_JOB_COLUMN, null)
        .is(TRASHED_JOB_COLUMN, null)
        .maybeSingle()
      // A run's job keeps its provider words only when the caller can open the run's workflow.
      const row = read ? (await runJobsProviderWords([read], { isAdmin: false, userId: session.userId }))[0] : null
      const charged = row ? (await withCreditsCharged([maskTrendRunError(row, false)], session.userId))[0] : null
      // Without the row (gone between the two reads), the wait's own error
      // text, a trend run's replaced as everywhere else, and its output as a
      // served job answer gives it (the wait returns the stored words).
      const waitedError = trendRunErrorText(waited.error, { trend: (own as { trend_run_marker?: unknown }).trend_run_marker }, false)
      const waitedOutput = jobOutputShown(waited.outputData)
      const view = charged
        ? jobView(fillJobRenderQuality(charged) as Parameters<typeof jobView>[0], { userId: session.userId })
        : { jobId: args.job_id, status: waited.status, outputUrl: waitedOutput === waited.outputData ? waited.outputUrl : resolveOutputUrl(waitedOutput), ...outputSizeOf(waitedOutput), outputData: waitedOutput, errorMessage: waitedError === null || waitedError === undefined ? waitedError : statedName(waitedError), jobType: waited.jobType }
      const summary =
        view.status === "completed"
          ? `Job ${args.job_id} completed${view.outputUrl ? `: ${view.outputUrl}` : ""}.${view.guidance ? ` ${view.guidance}` : ""}`
          : view.status === "pending_review"
            ? `Job ${args.job_id} is held for review. ${view.guidance ?? ""}`
            : `Job ${args.job_id} ${view.status}${view.errorMessage ? `: ${view.errorMessage}` : ""}. ${view.guidance ?? ""}`
      return { content: [{ type: "text", text: summary.trim() }], structuredContent: view }
    },
  )
}

/**
 * `rate_job` — the MCP face of `PUT /v1/jobs/:id/rating` (lib/job-ratings.ts):
 * the caller rates one of their own jobs, or clears the rating with null.
 */
function registerRateJob(server: McpServer, session: McpSession): void {
  server.registerTool(
    "rate_job",
    {
      title: "Rate Job",
      description:
        "Rate one of your jobs good or bad, or clear its rating with null. Free. " +
        "list_jobs shows the rating and filters by it.",
      inputSchema: {
        job_id: z.string().min(1),
        rating: z.enum(JOB_RATINGS).nullable(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const notFound = { content: [{ type: "text" as const, text: `Job ${args.job_id} not found` }], isError: true }
      if (!isUuid(args.job_id)) return notFound
      let outcome
      try {
        outcome = await setJobRating(session.userId, args.job_id, args.rating)
      } catch {
        return { content: [{ type: "text", text: "Error: could not save the rating — try again." }], isError: true }
      }
      if (outcome.kind === "not_found") return notFound
      if (outcome.kind === "not_available") {
        return { content: [{ type: "text", text: "Ratings are not available on this server yet." }], isError: true }
      }
      return { content: [{ type: "text", text: JSON.stringify({ data: { jobId: args.job_id, rating: outcome.rating } }) }] }
    },
  )
}

/** What a job waiting for a slot is not: a failure, or a reason to run it again. */
const STILL_QUEUED_NEXT_STEP = "Waiting is not a failure: the job keeps its place and nothing is lost. Do not re-run the generation."

/** get_job's guidance for a job waiting for a slot: its place in line, then what to do. */
function queuedGuidance(queue: QueueInfo): string {
  return `${mcpQueueText(queue)} ${STILL_QUEUED_NEXT_STEP}`
}

/** The `timeout` answer: how far the job got and how long it has run, then what to do next. */
function stillRunningText(
  jobId: string,
  waitedS: number,
  seen: { status: string; progress: number | null; createdAt: string | null } | undefined,
): string {
  const state = seen ? ` (${seen.status}${seen.progress !== null ? `, ${seen.progress}%` : ""})` : ""
  const age = seen?.createdAt ? Math.round((Date.now() - Date.parse(seen.createdAt)) / 1000) : NaN
  const running = Number.isFinite(age) && age > 0 ? `, ${age} s since it was submitted` : ""
  return (
    `Job ${jobId} is still running after this ${waitedS} s wait${state}${running}. ` +
    "Call wait_for_job again with the same job_id to keep waiting — the job is not affected and nothing is lost. Do not re-run the generation."
  )
}
