// The video-queue handler: one post per chosen account, put on the owner's
// calendar (services/social/calendar-run.ts). It publishes nothing itself.
import type { SocialCalendarRunBody } from "@nodaro/render-rules"
import { SUB_WORKFLOW_SCOPE_FIELD } from "../../lib/sub-workflow-scope-field.js"
import { supabase } from "../../lib/supabase.js"
import { runSocialCalendar, withdrawSocialCalendar, type CalendarRunSource } from "../../services/social/calendar-run.js"
import { commitJobCredits, markJobCompleted, shouldSaveJobResult } from "../../workers/shared.js"
import type { UnitWorker } from "../kit.js"

/**
 * A step inside nested workflows, named as the editor names it on its canvas
 * ("__sub_<nested step>_<step>"), so a run there and a run on the server are
 * the same step. The outermost step may carry the number of the item that
 * entered it ("clip-2"), which is left out: a shorter list still replaces
 * everything the longer one made. A step whose own id ends that way keeps it.
 */
async function nestedNodeId([outermost, ...inner]: readonly string[], nodeId: string, workflowId: string | null): Promise<string> {
  if (!outermost) return nodeId
  const numbered = /-\d+$/.test(outermost)
  const { data, error } = numbered && workflowId
    ? await supabase.from("workflows").select("nodes").eq("id", workflowId).maybeSingle()
    : { data: null, error: null }
  if (error) throw new Error("social-calendar: could not read the workflow")
  const isOwnId = ((data?.nodes ?? []) as ReadonlyArray<{ readonly id?: unknown }>).some((node) => node.id === outermost)
  const step = numbered && !isOwnId ? outermost.replace(/-\d+$/, "") : outermost
  return [step, ...inner, nodeId].reduce((outer, id) => `__sub_${outer}_${id}`)
}

/**
 * Whose calendar it is and which step of which workflow this is, read from the
 * job's own row and never from the payload. A run on the server names its step
 * in `input_data` and its workflow through the run; a run from the editor
 * names both on the row.
 */
async function calendarSource(jobId: string, runId: string | undefined): Promise<CalendarRunSource> {
  // trash-read: the job this worker runs
  const { data: job, error } = await supabase
    .from("jobs")
    .select("user_id, workflow_id, node_id, workflow_execution_id, input_data, created_at")
    .eq("id", jobId)
    .single()
  if (error || !job) throw new Error("social-calendar: could not read the job")
  const input = (job.input_data ?? {}) as Readonly<Record<string, unknown>>
  const executionId = job.workflow_execution_id as string | null
  const { data: run, error: runError } = executionId
    ? await supabase.from("workflow_executions").select("workflow_id, created_at").eq("id", executionId).maybeSingle()
    : { data: null, error: null }
  if (runError) throw new Error("social-calendar: could not read the run")
  const nodeId = (job.node_id as string | null) ?? (typeof input.node_id === "string" ? input.node_id : null)
  const scope = Array.isArray(input[SUB_WORKFLOW_SCOPE_FIELD]) ? (input[SUB_WORKFLOW_SCOPE_FIELD] as string[]) : []
  const workflowId = (job.workflow_id as string | null) ?? (run?.workflow_id as string | null | undefined) ?? null
  return {
    jobId,
    userId: job.user_id as string,
    workflowId,
    nodeId: nodeId && (await nestedNodeId(scope, nodeId, workflowId)),
    runId: executionId ?? runId ?? jobId,
    runAt: (run?.created_at as string | undefined) ?? (job.created_at as string),
  }
}

export const worker: UnitWorker = async function handleSocialCalendar(job, ctx) {
  const { runId, ...body } = job.data as SocialCalendarRunBody & { jobId: string; runId?: string }
  const source = await calendarSource(ctx.jobId, runId)
  // Stopped: an earlier attempt of this job may have saved its posts already.
  if (!await shouldSaveJobResult(ctx.jobId)) return withdrawSocialCalendar(ctx.jobId, source.userId)
  const result = await runSocialCalendar(body, source)
  if (!result) return
  const ok = await markJobCompleted(ctx.jobId, { output_data: { posts: result } })
  if (!ok) {
    // Stopped while the posts were being saved. Any other refusal keeps them.
    if (!await shouldSaveJobResult(ctx.jobId)) await withdrawSocialCalendar(ctx.jobId, source.userId)
    return
  }
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
}
