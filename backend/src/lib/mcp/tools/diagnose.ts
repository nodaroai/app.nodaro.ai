import { executionOutcome } from "@nodaro/shared/workflow"
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import type { FastifyInstance } from "fastify"
import type { McpSession } from "../session.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import { supabase } from "../../supabase.js"
import { sideHoldChargesFor, withSideCharge } from "../../job-step-charge.js"
import { failureClassOf, type FailureClass } from "./_failure-class.js"
import { resumeFailedRunHint } from "./_resume-hint.js"
import { CHILD_JOB_COLUMN, maskTrendRunError, trendRunErrorText, TRASHED_JOB_COLUMN } from "../../public-job-data.js"
import { ANSWERED_REQUEST_FAILURE_MESSAGE, providerWordsShownTo, type ProviderWordsReader } from "../../provider-words.js"
import { runJobsProviderWords, runWordsReadable } from "../../provider-words-readers.js"
import { amountsNote, statedAmount, unitFields } from "../amounts.js"
import { statedName } from "../deployment-name.js"
import { providerDetailsHidden } from "../../provider-details.js"
import { carriedWalletRefusal, walletRefusalOfJobHint } from "../../reserve-errors.js"
import { withoutProviderNames } from "../../provider-names.js"

const diagnoseGate: ToolGate = { required: ["jobs:read"] }

export interface RegisterDiagnoseOpts {
  server: McpServer
  session: McpSession
  /** Kept for registrar symmetry; handler queries Supabase directly. */
  fastify: FastifyInstance
}

const REMEDIATION: Record<FailureClass, string> = {
  content_policy:
    "The provider rejected the prompt or input under its content policy. Rephrase the prompt or swap the input, then re-run.",
  validation:
    "An input failed validation. Check the node's required fields and value formats (provider, aspect ratio, duration…), then re-run.",
  rate_limited:
    "The provider was rate-limited or out of quota/credits. Wait and re-run, or lower workflow concurrency.",
  timeout:
    "A transient network/timeout error. Re-running the node usually succeeds.",
  post_processing:
    "Generation likely succeeded but a post-processing step (encode/upload/merge) failed. Re-run the node. Reserved credits for post-delivery failures are NOT auto-refunded — check creditsActual.",
  provider_error:
    "The provider returned an error. Read the message; if it's about inputs, adjust parameters, then retry.",
  unknown:
    "No error detail was recorded. Re-run the node; if it recurs, inspect the job with get_job.",
}

function mk(cls: FailureClass): { class: FailureClass; remediation: string } {
  return { class: cls, remediation: REMEDIATION[cls] }
}

/** The class of a failure's error text (`_failure-class.ts`) and what to do about it. */
export function classifyFailure(
  message: string | null | undefined,
): { class: FailureClass; remediation: string } {
  return mk(failureClassOf(message))
}

/**
 * Failure classes for the stable codes a failed node or job records beside its
 * sentence (`node_states[id].errorCode`, or a UGC Clip job's
 * `output_data.clipError.code`). A known code is classed by the code, never by
 * the sentence's wording; any other failure falls back to `classifyFailure`.
 */
const CODE_CLASS: Readonly<Record<string, FailureClass>> = {
  // UGC Clip: the clip's voice runs too long for the video model's longest
  // clip, so the clip was not rendered. Re-running the same lines fails the
  // same way: shorter lines (a re-run of UGC Clips) are the fix.
  clip_voice_too_long: "validation",
}

const CREDITS_NOTE =
  "Reserved credits for failed nodes are automatically refunded EXCEPT post-delivery (post_processing) failures, where the provider was already billed. creditsActual is the committed charge (null = not committed / refunded)."

interface NodeState {
  status?: string
  nodeType?: string
  jobId?: string
  error?: string
  errorCode?: string
  /** The provider's own words for the failure, carried from the job (`errorDetail` on the wire). */
  errorDetail?: string | null
  /** With `errorCode` `external_wallet_denied`: what the deployment's wallet said (its reason, and an offer with its link). */
  walletRefusal?: unknown
}

interface JobRow {
  id?: string
  /** Read so that only a failed job's failure text is withheld (a cancelled job's sentence is the platform's own). */
  status?: string | null
  error_message?: string | null
  /** The provider's own words (`jobs.error_detail`, redacted at the write). */
  error_detail?: string | null
  input_data?: Record<string, unknown> | null
  credits_actual?: number | null
  output_data?: Record<string, unknown> | null
  /** Read so that the words of a job a private plugin ran are judged by its type too (lib/provider-words.ts). */
  job_type?: string | null
  /** A step a deployment's wallet declined writes its reason and offer here (`{ kind: "credits" }`, lib/reserve-errors.ts). */
  error_hint?: unknown
}

/** The stable code a failed UGC Clip job recorded in `output_data.clipError.code`. */
function jobErrorCode(job: JobRow | undefined): string | undefined {
  const clipError = job?.output_data?.["clipError"]
  const code = clipError && typeof clipError === "object" ? (clipError as { code?: unknown }).code : undefined
  return typeof code === "string" && code.trim() !== "" ? code : undefined
}

/**
 * The model a failed job asked for, as its `provider` field: null where the
 * deployment hides its provider details (lib/provider-details.ts), as the job
 * view leaves that key out there (_job-view.ts).
 */
function providerOf(input: Record<string, unknown> | null | undefined): string | null {
  if (providerDetailsHidden() || !input || typeof input !== "object") return null
  const p = input["provider"] ?? input["model"]
  return typeof p === "string" ? p : null
}

interface Failure {
  nodeId: string
  nodeType: string | null
  jobId: string | null
  provider: string | null
  error: string | null
  /** The stable code recorded beside the error, when there is one. */
  errorCode?: string
  /** `external_wallet_denied`: why the deployment's wallet declined, and the next step it offers at its link (`actionUrl`, for the user). */
  walletRefusal?: ExternalWalletRefusal
  /** The provider's own words for the failure (the job's `error_detail`, else
   *  the node state's), links cut to their host and secrets removed, when
   *  there are any. Display only: `class` and `remediation` are the verdict. */
  providerReason?: string
  class: FailureClass
  remediation: string
  creditsActual: number | null
}

function buildFailure(
  nodeId: string,
  nodeType: string | null,
  jobId: string | null,
  error: string | null,
  provider: string | null,
  creditsActual: number | null,
  errorCode?: string,
  providerReason?: string,
): Failure {
  const coded = errorCode ? CODE_CLASS[errorCode] : undefined
  const { class: cls, remediation } = coded ? mk(coded) : classifyFailure(error)
  return {
    nodeId,
    nodeType,
    jobId,
    provider,
    // The platform's words about the failure in the deployment's own name (deployment-name.ts),
    // classified off the words as saved.
    error: error === null ? null : statedName(error),
    ...(errorCode ? { errorCode } : {}),
    ...(providerReason ? { providerReason } : {}),
    class: cls,
    remediation: statedName(remediation),
    creditsActual,
  }
}

/** The provider's words a non-admin may read: the job's `error_detail`, else
 *  the node state's; a trend run's are withheld along with its text (an MCP
 *  session is never an admin one), and so is every job's where the deployment
 *  keeps them for its admins — `maskTrendRunError` applies that setting
 *  (lib/provider-words.ts) to both texts. A run's are the reader's only when
 *  they can open its workflow (`reader`, lib/provider-words-readers.ts); a
 *  job of the reader's own is theirs (the default). Words a private plugin's
 *  job keeps for admins are withheld: by their mark, and by the job's type
 *  (`jobType`) when the job was read. */
function providerReasonOf(detail: string | null | undefined, inputData: unknown, jobType: unknown, reader: ProviderWordsReader = { isAdmin: false, canRead: true }): string | undefined {
  const masked = maskTrendRunError({ error_detail: detail ?? null, input_data: inputData ?? null, job_type: jobType ?? null }, false)
  const words = typeof masked.error_detail === "string" && masked.error_detail !== "" ? masked.error_detail : undefined
  return words !== undefined && providerWordsShownTo(reader, { text: words, jobType }) ? words : undefined
}

/** The jobs whose words a reader who is not an admin is not shown in this read (lib/content-check-replaced.ts); loaded only when asked. */
async function jobsWithWordsWithheldOf(jobIds: readonly string[]): Promise<Set<string>> {
  if (jobIds.length === 0) return new Set()
  const { jobsWithWordsWithheld } = await import("../../content-check-replaced.js")
  return jobsWithWordsWithheld(jobIds)
}

/**
 * The failed nodes' jobs whose failure text the reader is not shown: those the
 * check's record names (or every one when it cannot be read), and, once the
 * database may hold such a request, every job this read could not find.
 */
async function failedNodesWithheld(jobIds: readonly string[], jobMap: ReadonlyMap<string, unknown>): Promise<Set<string>> {
  const withheld = await jobsWithWordsWithheldOf(jobIds)
  const unread = jobIds.filter((id) => !jobMap.has(id) && !withheld.has(id))
  if (unread.length === 0) return withheld
  const { answeredTextsMayExist } = await import("../../content-check-replaced.js")
  return (await answeredTextsMayExist()) ? new Set([...withheld, ...unread]) : withheld
}

export function registerDiagnose({ server, session }: RegisterDiagnoseOpts): void {
  if (!passesGate(session, diagnoseGate)) return

  server.registerTool(
    "diagnose_run",
    {
      title: "Diagnose Run",
      description:
        "Diagnose a workflow run or single job. Pass a workflow execution id OR a job id; " +
        "for an execution, returns EVERY node with its dispatched job id, type, and status (`nodes`) — " +
        "the only surface that maps an execution's nodes to their job ids — plus each failed node with " +
        "its error, a best-effort failure class " +
        "(content_policy / validation / rate_limited / timeout / post_processing / provider_error / unknown), " +
        "a remediation hint, and the credits actually charged." +
        amountsNote(),
      inputSchema: {
        id: z.string().min(1).describe("A workflow execution id or a job id"),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      // 1) Try as a workflow execution.
      const { data: execution, error: execErr } = await supabase
        .from("workflow_executions")
        .select(
          "id, status, node_states, error_message, total_credits_used, started_at, completed_at, user_id, workflow_id, trigger_type, trigger_data",
        )
        .eq("id", args.id)
        .eq("user_id", session.userId)
        .maybeSingle()
      if (execErr) {
        return {
          content: [{ type: "text", text: `Error: ${execErr.message}` }],
          isError: true,
        }
      }

      if (execution) {
        const nodeStates = (execution.node_states ?? {}) as Record<string, NodeState>
        const failedEntries = Object.entries(nodeStates).filter(
          ([, s]) => s.status === "failed",
        )
        const jobIds = failedEntries
          .map(([, s]) => s.jobId)
          .filter((j): j is string => typeof j === "string" && j.length > 0)

        const jobMap = new Map<string, JobRow>()
        if (jobIds.length > 0) {
          // The ids come from node_states, so they are pointers: read only
          // the caller's own jobs (the execution is theirs, checked above),
          // and never a child job (CHILD_JOB_COLUMN).
          const { data: jobs } = await supabase
            .from("jobs")
            .select("id, status, error_message, error_detail, input_data, credits_actual, output_data, job_type")
            .in("id", jobIds)
            .eq("user_id", session.userId)
            .is(CHILD_JOB_COLUMN, null)
            // Nor a job in the Trash: it reads as one that does not exist.
            .is(TRASHED_JOB_COLUMN, null)
          for (const j of (jobs ?? []) as JobRow[]) {
            if (j.id) jobMap.set(j.id, j)
          }
        }
        // R53: a step's charge includes its settled metered side holds (554).
        const sideCharges = await sideHoldChargesFor([...jobMap.keys()])

        // A failed node's provider words can quote the prompt of the workflow the
        // run executed: the reader's only when they may read them by the run rule
        // (runWordsReadable: they can open it — a person who ran someone else's
        // share link or published app cannot — or own a run that names none), asked only when a
        // failed node has words they could be shown (lib/provider-words.ts).
        // (The words a reader who may read them would be shown: none for a trend
        // run, none where the deployment keeps them for its admins.)
        const anyWords = failedEntries.some(([, s]) => {
          const job = s.jobId ? jobMap.get(s.jobId) : undefined
          return providerReasonOf(job?.error_detail ?? s.errorDetail, job?.input_data, job?.job_type) !== undefined
        })
        const runReader: ProviderWordsReader = {
          isAdmin: false,
          canRead: anyWords ? await runWordsReadable(session.userId, execution) : true,
        }
        // A job whose request the content check answered with other texts keeps its failure text
        // for admins (lib/content-check-replaced.ts): asked once for every failed node's job. Its
        // words are withheld whatever the job's status; its sentence only when the job failed (a
        // cancelled job's sentence is the platform's own). A node whose job could not be read is
        // withheld once the database may hold such a request (nothing says it was not answered).
        const withheld = await failedNodesWithheld(failedEntries.flatMap(([, s]) => (s.jobId ? [s.jobId] : [])), jobMap)

        const failures: Failure[] = failedEntries.map(([nodeId, s]) => {
          const job = s.jobId ? jobMap.get(s.jobId) : undefined
          const answered = s.jobId !== undefined && withheld.has(s.jobId)
          const neutralSentence = answered && (job === undefined || job.status === "failed")
          // A trend run's failure text is replaced (an MCP session is never an admin one).
          const error = neutralSentence ? ANSWERED_REQUEST_FAILURE_MESSAGE : trendRunErrorText(job?.error_message ?? s.error ?? null, job?.input_data, false)
          const failure = buildFailure(
            nodeId,
            s.nodeType ?? null,
            s.jobId ?? null,
            error,
            providerOf(job?.input_data),
            // In the deployment's unit when it has one (lib/mcp/amounts.ts).
            statedAmount(withSideCharge(job?.credits_actual ?? null, job?.id, sideCharges)),
            s.errorCode ?? jobErrorCode(job),
            answered ? undefined : providerReasonOf(job?.error_detail ?? s.errorDetail, job?.input_data, job?.job_type, runReader),
          )
          // A deployment wallet's decline: why, and its offer's link, read again by the shared rules.
          const walletRefusal = carriedWalletRefusal(s)
          return walletRefusal ? { ...failure, walletRefusal } : failure
        })

        const total = Object.keys(nodeStates).length
        const summary = failures.length
          ? `${failures.length} of ${total} node(s) failed`
          : "No node failures recorded"
        // Full node→job map (2026-08-03): the execution row's node_states is
        // the ONLY place an orchestrator-dispatched node's job id lives, and
        // nothing else exposed it — a successful run was un-inspectable from
        // MCP (get_job needs the id; list_jobs is media-kinds only; worker
        // logs carry no per-node ids). Same ownership gate as the rest of
        // this handler; ids only, no payloads.
        const nodes = Object.entries(nodeStates).map(([nodeId, s]) => ({
          nodeId,
          nodeType: s.nodeType ?? null,
          status: s.status ?? null,
          // Why the run skipped it (`empty_input`); absent on a router-gated node.
          ...((s as { skipReason?: string }).skipReason ? { skipReason: (s as { skipReason?: string }).skipReason } : {}),
          jobId: s.jobId ?? null,
        }))
        // How a completed run ended: "nothing_new" when a node was skipped for want of input.
        const outcome = executionOutcome(execution.status, nodeStates as Record<string, { status?: unknown; skipReason?: unknown }>) ?? null
        // A failed run of a saved workflow, or an app run, can be continued where it stopped.
        const resumeHint = await resumeFailedRunHint(execution, session)
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  id: execution.id,
                  kind: "execution",
                  status: execution.status,
                  outcome,
                  summary,
                  // The run's failure as the platform worded it, without the provider's names where the deployment hides them.
                  executionError: execution.error_message == null ? null : withoutProviderNames(statedName(execution.error_message)),
                  ...(resumeHint ? { resumeHint } : {}),
                  nodes,
                  failures,
                  creditsNote: CREDITS_NOTE,
                  ...unitFields(),
                },
                null,
                2,
              ),
            },
          ],
        }
      }

      // 2) Fall back to a single job.
      const { data: job, error: jobErr } = await supabase
        .from("jobs")
        .select(
          // workflow_execution_id is read for the run rule alone (runJobsProviderWords).
          "id, status, error_message, error_detail, error_hint, input_data, credits_actual, output_data, job_type, user_id, workflow_execution_id",
        )
        .eq("id", args.id)
        .eq("user_id", session.userId)
        // A child job reads as one that does not exist (CHILD_JOB_COLUMN), and
        // so does a job in the Trash.
        .is(CHILD_JOB_COLUMN, null)
        .is(TRASHED_JOB_COLUMN, null)
        .maybeSingle()
      if (jobErr) {
        return {
          content: [{ type: "text", text: `Error: ${jobErr.message}` }],
          isError: true,
        }
      }
      if (!job) {
        return {
          content: [
            {
              type: "text",
              text: `No workflow execution or job found for id ${args.id} (or it isn't yours).`,
            },
          ],
          isError: true,
        }
      }

      // A run's job keeps its provider words only when the caller can open the
      // run's workflow, as the run itself does above.
      const [judged] = await runJobsProviderWords([job as JobRow & { status?: string; job_type?: string }], { isAdmin: false, userId: session.userId })
      const j = judged!
      const sideCharges = await sideHoldChargesFor([j.id])
      // A step a deployment's wallet declined (a Component's or a use-case node's run, a Video
      // Director job): the reason and offer its credits hint kept, as a run's node carries them.
      const jobWalletRefusal = j.status === "failed" ? walletRefusalOfJobHint((j as JobRow).error_hint) : undefined
      const failures: Failure[] =
        j.status === "failed"
          ? [
              {
                ...buildFailure(
                  j.id ?? args.id,
                  (j.job_type as string) ?? null,
                  j.id ?? args.id,
                  trendRunErrorText(j.error_message, j.input_data, false),
                  providerOf(j.input_data),
                  // In the deployment's unit when it has one (lib/mcp/amounts.ts).
                  statedAmount(withSideCharge(j.credits_actual ?? null, j.id, sideCharges)),
                  jobErrorCode(j),
                  providerReasonOf((j as JobRow).error_detail, j.input_data, j.job_type),
                ),
                ...(jobWalletRefusal ? { errorCode: "external_wallet_denied", walletRefusal: jobWalletRefusal } : {}),
              },
            ]
          : []
      const summary =
        j.status === "failed" ? "Job failed" : `Job status: ${j.status}`
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                id: j.id ?? args.id,
                kind: "job",
                status: j.status,
                summary,
                failures,
                creditsNote: CREDITS_NOTE,
                ...unitFields(),
              },
              null,
              2,
            ),
          },
        ],
      }
    },
  )
}
