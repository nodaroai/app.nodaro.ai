/**
 * The surface a job ROW is recorded under (`jobs.source` / `source_detail`).
 *
 * `deriveJobSource` (job-source.ts) answers for the request itself, and an
 * internal hop is `internal` to it. A job such a hop creates is still the
 * person's: an MCP tool's run, a trend run a browser started, a step a Video
 * Remake run starts from its worker. Recording those as `internal` left an
 * admin unable to tell whether a person started a run from the web, from an
 * agent or from the API. So a row records, in this order:
 *
 *  1. a CHILD job (a request the plugin toolkit's `workerRequest` makes for a
 *     job its worker is running: internal auth and the parent in this very
 *     request's server-only scope, `createsChildJob`): the surface its parent
 *     job was recorded under. A grandchild reads its parent's, which is the
 *     root's, so every step of a run records the request that started it.
 *     Only on a row that also records the parent's id (`withJobProvenance`
 *     stamps both): a row with a caller's surface and no `parent_job_id`
 *     would be a top-level job of that caller to everything that tells a
 *     child apart by its parent (an app's spend cap, webhooks, the lists).
 *     So the toolkit's own lane, which stamps no parent, records
 *     `requestJobSource` (a child's hop stays `internal` there);
 *  2. a hop server code vouched for (`trustedProvenanceOf`: MCP's
 *     `mcpInject`, the trend routes' `engineRequest`): the surface it names;
 *  3. anything else: the request's own (`deriveJobSource`).
 *
 * Nothing a caller sends can choose any of it. The parent id comes only from
 * the in-process scope the toolkit opens (never a header or a body field),
 * and the parent is read only as the caller's own job; the vouched surface is
 * attached by server code to that very request (method, url and caller
 * matched); a public request has neither, so it records what
 * `deriveJobSource` reads from it, as before.
 *
 * Only what is RECORDED changes. Every gate that asks where a request comes
 * from (`payg-surface-guard`, the welcome-consent gate, presence) still reads
 * `deriveJobSource` on the request, and `isInternalCall` means what it meant.
 * A child stays marked as one by `parent_job_id`; nothing new marks it.
 */
import type { FastifyRequest } from "fastify"
import { supabase } from "./supabase.js"
import { deriveJobSource, JOB_SOURCES } from "./job-source.js"
import { createsChildJob, jobSubmissionParentJobId, trustedProvenanceOf } from "./job-submission-context.js"

/** A recorded surface: the coarse kind and its detail. */
export interface StampedJobSource {
  readonly source: string
  readonly sourceDetail: string | null
}

const KNOWN_SOURCES: ReadonlySet<string> = new Set(JOB_SOURCES)

/**
 * The request's surface as a row records it, without a parent's: a surface
 * server code attached to this very internal hop, else the request's own.
 * Synchronous, for a hop that carries the surface on (the trend routes hand
 * it to the engine they reach).
 */
export function requestJobSource(req: FastifyRequest): StampedJobSource {
  return trustedProvenanceOf(req)?.source ?? deriveJobSource(req)
}

/**
 * The surface the parent of the child job THIS request creates was recorded
 * under, or null: not a child, or the parent cannot be read, holds no surface,
 * or holds one outside the closed set. Never throws: a surface is provenance,
 * not a gate, and an insert never fails for want of it (the row then records
 * the request's own, `internal`, as before).
 */
export async function parentJobSource(req: FastifyRequest): Promise<StampedJobSource | null> {
  if (!createsChildJob(req) || !req.userId) return null
  let parentJobId: string | undefined
  try {
    parentJobId = jobSubmissionParentJobId(req)
  } catch {
    return null
  }
  if (!parentJobId) return null
  try {
    // trash-read: the running job whose own handler made this request; a run deleted while it works still records its steps.
    const { data, error } = await supabase
      .from("jobs")
      .select("source, source_detail")
      .eq("id", parentJobId)
      .eq("user_id", req.userId)
      .maybeSingle()
    if (error || !data) return null
    const row = data as { source?: unknown; source_detail?: unknown }
    if (typeof row.source !== "string" || !KNOWN_SOURCES.has(row.source)) return null
    return { source: row.source, sourceDetail: typeof row.source_detail === "string" && row.source_detail !== "" ? row.source_detail : null }
  } catch {
    return null
  }
}

/** The two columns as a spreadable row fragment. */
export function stampedSourceColumns(s: StampedJobSource): { source: string; source_detail: string | null } {
  return { source: s.source, source_detail: s.sourceDetail }
}
