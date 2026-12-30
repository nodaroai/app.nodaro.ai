import { executionOutcome } from "@nodaro/shared/workflow"
/**
 * Workflow execution routes.
 * POST /v1/workflows/:id/run — Create execution (trigger_type: manual)
 * GET  /v1/workflow-executions/:id — Get execution status + node_states
 * POST /v1/workflow-executions/:id/cancel — Cancel execution
 * GET  /v1/workflows/:id/executions — List executions for a workflow
 */

import { stopRuleSelect, videoRouteSchemaReady } from "../lib/video-route-schema.js"
import { STOP_RULE_COLUMNS, UNSENT_FILTER_COLUMNS, finishesWhenStopped, stopsAtSegmentBoundary, withUnsentFilters, type StopRuleRow } from "../lib/stop-rule.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { assertCanvasExecutionAllowed, SequenceExecutionRequiredError } from "@nodaro/shared/pipeline"
import {
  CONTINUATION_PREVIEW_PENDING,
  CONTINUATION_SUBSET_REQUIRED,
  CONTINUATION_SUPERSEDED,
  PREVIEW_RENDER_NODE_TYPES,
  REVIEW_HOLDING_USE_CASE_TYPES,
  type SavedRenderStampReader,
  isPreviewHoldingType,
} from "@nodaro/shared/nodes"
import { filterCloneNodes } from "@nodaro/shared/workflow"
import { supabase } from "../lib/supabase.js"
import { resolveWebSurfaceFlag } from "../middleware/credit-guard.js"
import { tryRemoveFromQueue } from "../lib/queue.js"
import { withdrawFromLane } from "../lib/concurrency-lanes/withdraw.js"
import { isWaitingRow, queueField, queueInfoFor, waitingRowsOf } from "../lib/concurrency-lanes/queue-info.js"
import { readWithLaneStamp } from "../lib/concurrency-lanes/columns.js"
import { orchestrationQueue } from "../lib/orchestration-queue.js"
import { enqueueExecution } from "../lib/enqueue-execution.js"
import { refuseIfConsentPending } from "../lib/consent-gate.js"
import { createSSEStream } from "../lib/sse.js"
import { executionEvents, type ExecutionEvent } from "../lib/execution-events.js"
import type { SimpleNode, WorkflowExecutionJob } from "../services/workflow-engine/types.js"
import { isInAppSession, resolveBillingContext, shouldRefuseDegradedRun } from "../lib/billing-context.js"
import { billingPairColumns } from "../lib/insert-job.js"
import { ACTIVE_EXECUTION_STATUSES } from "../lib/request-helpers.js"
import { IN_FLIGHT_JOB_STATUSES, isParkedJobStatus } from "../lib/job-status.js"
import { cancelOwnedJob, refundReservedHolds } from "../lib/cancel-job.js"
import { cancelDeadTextCalls } from "../lib/cancel-dead-text-call.js"
import { liveUseCaseWrappersOf } from "../lib/use-case/execution-wrappers.js"
import { USE_CASE_WRAPPER_PROVIDER, isWrapperJobProvider } from "../lib/wrapper-providers.js"
import { getRuntimeEnv } from "../lib/runtime-env.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { importViaOf } from "../lib/import-via.js"
import { previewReviewRefusal, previewReviewStops } from "../lib/preview-review-gate.js"
import { checkIsAdmin } from "../lib/admin-check.js"
import { CHILD_JOB_COLUMN, nonAdminJobInputData, redactPrivateJobData, trendRunErrorText, TRASHED_JOB_COLUMN } from "../lib/public-job-data.js"
import { adminSeesProviderDetails, providerDetailsHidden } from "../lib/provider-details.js"
import { nodeStatesRunMetaShownTo } from "../lib/provider-meta-shown.js"
import { creditsChargedOf, runCreditsFor, runCreditsOf, type JobChargeRow, type RunCredits } from "../lib/job-credit-status.js"

/** No run figures loaded: the hold, as before. */
const EMPTY_RUN_CREDITS = new Map() as unknown as RunCredits
import { invalidateBalanceCache } from "../ee/routes/credits.js"
import { openApiRegistry } from "../lib/openapi-registry.js"
import { requireScope } from "../lib/scopes.js"
import { findIdempotentRow, insertWithIdempotencyKey } from "../lib/idempotent-insert.js"
import { sendInternalError } from "../lib/http-errors.js"
import { MIN_IDEMPOTENCY_KEY_LENGTH } from "../lib/dedup-fingerprint.js"
import { resolvePrimaryInputField } from "../lib/mcp/extract-app-inputs.js"
import { describeLockedOverrides, findLockedOverrides } from "../lib/input-override-lock.js"
import { findUnitFieldOverrideRefusals, unitFieldOverrideErrorBody } from "../lib/exposed-unit-field-check.js"
import { migrateLegacyNodeType } from "../services/workflow-engine/normalize-node-types.js"
import { accessAtLeast, canRunWorkflow, workflowAccessFromRow } from "../lib/workflow-access.js"
import { toAccessRow } from "../lib/workflow-route-access.js"
import { limitedKeyWorkflows, refuseLimitedKey } from "../middleware/token-workflow-scope.js"
import { providerWordsReachOwners, runStatesNeedReaderRelation, runStatesProviderWords, type ProviderWordsReader } from "../lib/provider-words.js"
import { jobsFailureTextFor, readerCanOpenWorkflow, runStatesReader, runWordsReadable, workflowsReaderCanOpen } from "../lib/provider-words-readers.js"
import { withoutProviderNames } from "../lib/provider-names.js"
import { deriveRenderFinalRun, isRenderFinalRefusal, parseRenderFinalBody, renderFinalCredits, type ContinuationPricing } from "../lib/render-final-run.js"
import {
  CONTINUATION_REFUSAL_MESSAGE,
  CONTINUATION_REFUSAL_STATUS,
  continuationHeadRefusal,
  continuationRefusal,
  continuationInputOverrides,
  continuationRenderStamps,
  continuationSeeds,
  fromFailedClosedRunSet,
  loadContinuationSource,
} from "../services/workflow-engine/run-continuation.js"
import { analysisRefusal } from "../middleware/video-analysis-access.js"
import { runsInALevel } from "../services/workflow-engine/execution-graph.js"
import { namedWorkNodeIds } from "../services/workflow-engine/named-work.js"
import { fromFailedConsidered, isUseCaseNodeType, usecaseContinuePath } from "@nodaro/render-rules"
import { heldFinalRun, type HeldFinalRun } from "../lib/continuation-held-final.js"
import {
  carriedHolds,
  continuationPointOf,
  continueFromFailedStamp,
  lineageRootOf,
  lineageScopeOf,
  newestGeneration,
  nodeScopeOfRow,
  nodeSelectionData,
  previewPendingMessage,
  subsetJoinsLineage,
  type ContinueFromFailedStamp,
  type SupersedingRun,
} from "../lib/continue-from-failed-lineage.js"
import { retryStampOf } from "../lib/schedule-retry.js"
import { refuseIfRunUnpriced } from "../lib/llm-unpriced-refusal.js"
import { replyIfEstimateRefused } from "../lib/estimate-refusal.js"
import { unfillableCloneRefusal } from "../lib/clone-app-run.js"

openApiRegistry.registerPath({
  method: "post",
  path: "/v1/workflows/{id}/run",
  description: "Start a workflow execution. Returns the executionId for polling.",
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        "application/json": {
          schema: z
            .object({
              nodeIds: z
                .array(z.string())
                .optional()
                .openapi({
                  description:
                    "Optional subset of node IDs to execute. If omitted, the full workflow is executed. " +
                    "With continueMode \"from-failed\", the nodes to consider (default: the nodes the run's chain was first started on — its " +
                    "nodeIds, every node when it was sent none — plus every node the failed run left failed or held back); the run executes " +
                    "only those the failed run did not complete. Sent, they replace that default, and the run is built on the chain's newest " +
                    "continuation when it failed or is done (one held at a Preview review still answers continuation_preview_pending), " +
                    "running the nodes they name that it left. Every id sent counts as named: a node of work no run of the chain ever ran " +
                    "(each only handed on its saved results) runs and is priced; a source, trigger, parameter picker or container keeps what " +
                    "the run handed on, and a node set to skip (or a Lottie Motion Graphics node whose plan the overrides set) never runs.",
                }),
              continueFromExecutionId: z
                .string()
                .uuid()
                .optional()
                .openapi({
                  description:
                    "Continue from an earlier execution: your own run of this workflow (not of a published app version) — completed, " +
                    "or failed with continueMode \"from-failed\". Requires nodeIds (except with continueMode); every node not run hands on " +
                    "that execution's output instead of the workflow's saved results. A continuation its payer cannot cover (priced on the " +
                    "nodes it runs) is refused with 402 insufficient_credits before any execution exists.",
                }),
              continueMode: z
                .enum(["from-failed"])
                .optional()
                .openapi({
                  description:
                    "\"from-failed\": continue a FAILED run from where it stopped. Requires continueFromExecutionId (the run that failed); " +
                    "not combinable with renderFinal. Runs every node that run did not complete (of nodeIds; by default of the nodes the " +
                    "first run of its chain was started on, every node when that run was sent no nodeIds, plus every node left failed or held " +
                    "back by it, by the run it builds on, or by an earlier run of its chain), and each node of work nodeIds names that no " +
                    "run of its chain ever ran, and hands " +
                    "on what it did complete, never dispatched or billed again (a node that failed runs again in full; a use-case node resumes " +
                    "its failed attempt). A run its payer cannot cover, priced on what is left, answers 402 insufficient_credits before " +
                    "any execution exists. When a later " +
                    "continuation of it completed only part of what it left, the run builds on the newest such one: it is seeded from that " +
                    "execution and runs only what is still left (continuedFrom in the answer names it). A run a later " +
                    "continuation supersedes answers 409 continuation_superseded naming it (supersededBy.status \"failed\": continue that one — " +
                    "sent nodeIds, the run is built on it instead; " +
                    "\"completed\": it ran all this run left, so the work is done and its results are there). When the newest later " +
                    "continuation completed by stopping at a Preview review, it answers 409 continuation_preview_pending naming it " +
                    "(executionId), its renders (renderNodeIds) and its review-on use-case nodes (reviewNodeIds), with the run that " +
                    "finishes them (next: continueFromExecutionId, nodeIds, inputOverrides — for one render, its renderFinal): run that " +
                    "first. A Render final, or a run of nodeIds, continuing the newest later continuation joins the chain. A run " +
                    "with nothing left answers 409 continuation_subset_required.",
                }),
              renderFinal: z
                .object({ renderNodeId: z.string() })
                .optional()
                .openapi({
                  description:
                    "Render final: run this Apply EDL render at Final for this run only, and every node after it. " +
                    "The server derives nodeIds and the override (send neither); requires continueFromExecutionId. " +
                    "Quote it first with POST /v1/workflows/{id}/render-final/estimate. A Render final its payer cannot cover " +
                    "is refused with 402 insufficient_credits before any execution exists.",
                }),
            })
            .openapi({
              description: "Optional execution overrides. Pass an empty body to run the full workflow.",
            }),
        },
      },
    },
  },
  responses: {
    200: {
      description:
        "This request already started a run (an earlier request of yours carried the same Idempotency-Key header): that run, whatever " +
        "its state is by now, and nothing new",
      content: {
        "application/json": {
          schema: z.object({ executionId: z.string().uuid(), status: z.literal("pending"), deduped: z.literal(true) }),
        },
      },
    },
    202: {
      description: "Execution accepted",
      content: {
        "application/json": {
          schema: z.object({
            executionId: z.string().uuid(),
            status: z.enum(["pending", "running"]),
            continuedFrom: z
              .string()
              .uuid()
              .optional()
              .openapi({
                description:
                  "With continueMode \"from-failed\": the execution this run continued from — its states seed the run. The run " +
                  "asked for (continueFromExecutionId), or the newest later continuation of it that completed part of what it left.",
              }),
          }),
        },
      },
    },
    401: { description: "Unauthorized" },
    402: {
      description: "A continuation (a Render final, a run of nodeIds, or a continue-from-failed) its payer cannot cover (insufficient_credits): nothing was created",
      content: {
        "application/json": {
          schema: z.object({
            error: z.object({
              code: z.literal("insufficient_credits"),
              message: z.string(),
              required: z.number(),
              available: z.number().optional(),
            }),
          }),
        },
      },
    },
    404: { description: "Workflow not found" },
    409: {
      description: "Workflow already has an active execution",
      content: {
        "application/json": {
          schema: z.object({
            error: z.object({
              code: z.literal("already_running"),
              message: z.string(),
            }),
            executionId: z.string().uuid(),
          }),
        },
      },
    },
  },
})

/**
 * Refund the reserved credit holds of the given (cancelled) job IDs — through
 * the shared cancel refund (`refundReservedHolds`, lib/cancel-job.ts), so a
 * workflow cancel applies the same rule as every other cancel (D10, R22): a
 * billed metered LLM hold (a Generate Script / lottie / structured / 3D scene
 * call already answered, or a scrape's billed analyses) is COMMITTED, never
 * refunded; one that cannot be committed is left reserved and reported. Every
 * other hold is refunded exactly as before.
 *
 * Without the refund, cancelling a workflow execution leaves every child
 * job's `usage_logs` row stuck at `status='reserved'` — the user's balance was
 * decremented when each node was reserved but never restored. Same shape as
 * the per-job leak fixed in PR #1508; this closes the workflow-level variant
 * for all queued/running children.
 */
async function refundReservedCreditsForJobs(jobIds: string[]): Promise<void> {
  await refundReservedHolds(jobIds)
}

/** True for a plain object (not null, not an array). */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

/**
 * Normalize raw per-node input overrides into the nested
 * `{ nodeId: { fieldKey: value } }` shape the orchestrator consumes
 * (orchestrator-worker.ts merges `inputOverrides[node.id]` into node.data).
 *
 * Accepts two caller shapes, per-entry, building the result entry-by-entry so
 * ONE bad entry can never discard the rest:
 *  - Already-nested `{ nodeId: { field: value } }` (editor / SDK / app-runner)
 *    → kept as-is (a plain, non-array object value is treated as the field map).
 *  - Flat scalar/array `{ nodeId: value }` (MCP `run_workflow.inputs`, which
 *    advertises `Record<nodeId, unknown>` and forwards it verbatim) → the node
 *    is looked up in the graph, its PRIMARY input field resolved via the shared
 *    `resolvePrimaryInputField`, and the value wrapped as `{ [field]: value }`.
 *
 * An entry is DROPPED (logged, not thrown) when its node id isn't in the graph,
 * or a flat value can't resolve a primary field for the node's type. Returns
 * `undefined` when nothing usable remains, so the caller can omit the key.
 *
 * Why here: the run route already loads the workflow, and this is the single
 * choke point every run path (MCP / editor / SDK) flows through. The old strict
 * Zod schema `record(string, record(string, unknown))` rejected the flat MCP
 * shape outright and — worse — dropped the ENTIRE map on any single mismatch.
 */
function normalizeInputOverrides(
  raw: unknown,
  nodes: ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }>,
): Record<string, Record<string, unknown>> | undefined {
  if (!isPlainObject(raw)) return undefined

  // Index nodes by id, normalizing legacy types first so field resolution
  // matches what the orchestrator reads (loop→list, image-to-image→modify, …).
  const nodeById = new Map<string, { type?: string; data?: Record<string, unknown> }>()
  for (const n of nodes) {
    if (!n || typeof n.id !== "string") continue
    const migrated = migrateLegacyNodeType(n)
    nodeById.set(n.id, { type: migrated.type, data: migrated.data })
  }

  const result: Record<string, Record<string, unknown>> = {}
  for (const [nodeId, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue

    // Already-nested: a plain object is the field→value map. Keep verbatim.
    if (isPlainObject(value)) {
      if (Object.keys(value).length > 0) result[nodeId] = value
      continue
    }

    // Flat scalar/array (MCP shape): wrap into the node's primary input field.
    const node = nodeById.get(nodeId)
    if (!node) {
      console.warn(
        `[workflow-run] inputOverrides: node "${nodeId}" not in workflow graph — dropping override`,
      )
      continue
    }
    const field = resolvePrimaryInputField(node.type, node.data)
    if (!field) {
      console.warn(
        `[workflow-run] inputOverrides: no primary input field for node "${nodeId}" (type "${node.type ?? "unknown"}") — dropping override`,
      )
      continue
    }
    result[nodeId] = { [field]: value }
  }

  return Object.keys(result).length > 0 ? result : undefined
}

/**
 * The 409 for a continue-from-failed that goes to another run of its lineage
 * instead (`continuationPointOf`, lib/continue-from-failed-lineage.ts): a
 * later generation that FAILED (continue that one), or one that COMPLETED
 * having run all that was left (the work is done — never continue a completed
 * run); for a continuation that never started, the newest such generation or
 * the run it continued. One that completed only part of what was left is
 * built on instead; one under way is `already_running`.
 */
function supersededReply(later: SupersedingRun): { executionId: string; status: string; message: string } {
  const { executionId, status } = later
  const message =
    status === "completed"
      ? `The work this run left is already done: a later continuation (${executionId}) ran all of it and completed. Its results are on that execution.`
      : later.neverStarted
        ? `That continuation never started, so it holds nothing: continue ${executionId}, which holds its lineage's progress.`
        : `A later continuation of this run failed: continue that one (${executionId}).`
  return { executionId, status, message }
}

const workflowIdParams = z.object({
  id: z.string().uuid(),
})

const executionIdParams = z.object({
  id: z.string().uuid(),
})

const listExecutionsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().uuid().optional(),
  status: z.string().optional(),
  /** "editor" excludes app_run / component / webhook / schedule executions */
  source: z.enum(["editor", "all"]).optional(),
})

const globalExecutionsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().uuid().optional(),
  status: z.string().optional(),
  viewAll: z.enum(["true", "false"]).optional(),
})


/**
 * Job rows for a run's figures WITHOUT their input: a use-case run's input names
 * its inner execution, whose jobs `runCreditsFor` would add to its row. The
 * history lists such a run beside the workflow run that started it, whose total
 * already holds the whole run, so its row keeps its own figure there.
 */
function withoutRunInputs(rows: readonly JobChargeRow[]): JobChargeRow[] {
  return rows.map(({ input_data: _input, ...row }) => row)
}

/**
 * Answers a run request whose Idempotency-Key has already started a run with
 * that run (`200`, `deduped: true`), and says whether it answered. A read, so
 * racy on its own: the keyed insert stays the race-proof backstop.
 */
async function replyWithStartedRun(req: FastifyRequest, reply: FastifyReply, userId: string, idempotencyKey: string | undefined): Promise<boolean> {
  if (!idempotencyKey) return false
  let started: { id: string } | null
  try {
    started = await findIdempotentRow<{ id: string }>("workflow_executions", userId, idempotencyKey)
  } catch (err) {
    sendInternalError(reply, req, err, "Failed to start workflow execution")
    return true
  }
  if (!started) return false
  reply.header("X-Dedup-Hit", "1").status(200).send({ executionId: started.id, status: "pending", deduped: true })
  return true
}

export async function workflowExecutionRoutes(app: FastifyInstance) {
  // --- Run workflow ---
  // Spend-surface threading (D1 v2): the surface flag is captured here, at
  // run creation, and rides the execution payload — node reserves happen
  // later inside the orchestrator where the surface is no longer visible.
  app.post("/v1/workflows/:id/run", { config: { workflowScope: { workflowParam: "id" } } }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    // Welcome credits opt-in: an account that still owes its email consent
    // cannot start a run. The reservation funnel refuses every node anyway;
    // refusing HERE is what lets the browser open the consent ask instead of
    // watching nodes fail mid-run.
    if (await refuseIfConsentPending(req, reply)) return reply

    if (req.appAuthorization) {
      const err = requireScope(req.appAuthorization.scopes, "workflows:execute")
      if (err) return reply.status(err.statusCode).send(err.body)
    }

    const paramsParsed = workflowIdParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsParsed.error.issues[0]?.message ?? "Invalid workflow ID",
        },
      })
    }

    const { id: workflowId } = paramsParsed.data

    // Parse optional body (nodeIds for partial execution)
    const body = (req.body ?? {}) as Record<string, unknown>
    let nodeIds = Array.isArray(body.nodeIds)
      ? (body.nodeIds as string[]).filter((id) => typeof id === "string")
      : undefined

    // Render final for agents (decided 2026-10-06): `renderFinal` names the
    // render; the server derives the nodes and the render's Final override
    // from the saved graph below, by the editor's own rule. Shape checked
    // here, before any read.
    let renderFinalNodeId: string | undefined
    if (body.renderFinal !== undefined && body.renderFinal !== null) {
      const asked = parseRenderFinalBody(body)
      if (isRenderFinalRefusal(asked)) {
        return reply.status(asked.status).send({ error: { code: asked.code, message: asked.message } })
      }
      renderFinalNodeId = asked.renderNodeId
    }

    // Continue-from-failed (decided 2026-10-17): a FAILED run of this saved
    // workflow, continued from where it stopped. Shape checked here, before
    // any read: it names the run it continues, and it is not a Render final.
    let continueFromFailed = false
    if (body.continueMode !== undefined && body.continueMode !== null) {
      const mode = z.enum(["from-failed"]).safeParse(body.continueMode)
      const message = !mode.success
        ? 'continueMode must be "from-failed"'
        : body.continueFromExecutionId === undefined || body.continueFromExecutionId === null
          ? 'continueMode "from-failed" continues an earlier execution: send continueFromExecutionId (the run that failed)'
          : renderFinalNodeId !== undefined
            ? 'continueMode "from-failed" cannot be combined with renderFinal: a Render final continues a completed run'
            : null
      if (message) return reply.status(400).send({ error: { code: "validation_error", message } })
      continueFromFailed = true
    }

    // Verify the workflow exists and that this caller may RUN it. We also load
    // `nodes` so we can resolve flat per-node overrides (MCP shape) to their
    // primary field (see normalizeInputOverrides below).
    //
    // Read unfiltered, because inside a workspace the person entitled to run a
    // workflow is routinely not the person who created it, and filtering by
    // creator would answer that before asking.
    const { data: workflow, error: wfError } = await supabase
      // tenant-scope-ignore: authorization follows immediately, below.
      .from("workflows")
      .select("id, user_id, workspace_id, visibility, nodes, edges")
      .eq("id", workflowId)
      .maybeSingle()

    if (wfError || !workflow) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Workflow not found" },
      })
    }

    // Two questions, because they have different answers and different
    // refusals. Whether the caller can SEE it decides 404 vs 403; whether they
    // may RUN it is stricter than editing, since a run spends the workspace's
    // credits — an outside collaborator granted edit may change the canvas and
    // must never be able to bill the class for it.
    const accessFacts = toAccessRow(workflow as unknown as Record<string, unknown>)
    const access = await workflowAccessFromRow(req.userId, accessFacts)
    if (access === "none") {
      return reply.status(404).send({
        error: { code: "not_found", message: "Workflow not found" },
      })
    }
    if (!(await canRunWorkflow(req.userId, workflowId))) {
      return reply.status(403).send({
        error: {
          code: "forbidden",
          message: accessAtLeast(access, "edit")
            ? "You are not a member of this workspace, so you cannot run its workflows"
            : "You do not have permission to run this workflow",
        },
      })
    }

    // A request that already started its run (the same Idempotency-Key, sent
    // again on its way or by its caller) is answered with that run, before the
    // checks the run itself has changed the answer of: it is active now, a
    // continuation of its source is newer, the balance is spent.
    const headerKeyRaw = req.headers["idempotency-key"]
    const headerKey = typeof headerKeyRaw === "string" ? headerKeyRaw.trim() : ""
    const idempotencyKey =
      headerKey.length >= MIN_IDEMPOTENCY_KEY_LENGTH ? headerKey : undefined
    if (await replyWithStartedRun(req, reply, req.userId, idempotencyKey)) return reply

    let rawInputOverrides: unknown = body.inputOverrides
    if (renderFinalNodeId !== undefined) {
      const derived = deriveRenderFinalRun(
        renderFinalNodeId,
        (workflow.nodes as ReadonlyArray<{ id: string; type?: string; data?: unknown }> | null) ?? [],
        (workflow.edges as ReadonlyArray<{ source: string; target: string }> | null) ?? [],
      )
      if (isRenderFinalRefusal(derived)) {
        return reply.status(derived.status).send({ error: { code: derived.code, message: derived.message } })
      }
      nodeIds = derived.nodeIds
      rawInputOverrides = derived.inputOverrides
    }
    // Continue-from-failed considers every node unless told otherwise (an
    // expanded loop clone is no node of the graph the run executes); an empty
    // list reads as none. A named id that is no node of the workflow is
    // dropped: it would run nothing, and complete a run that redid nothing.
    // Sent none, it considers the lineage's node scope (and what was left
    // unfinished) instead, once the run it continues is read (below); every
    // node stands in until then, for the checks that only ask that the set is
    // not empty.
    const graphOrder: string[] = filterCloneNodes(
      ((workflow.nodes ?? []) as Array<{ id: string; type?: string; data?: Record<string, unknown> }>).map((n) => ({
        ...n,
        type: n.type ?? "",
        data: n.data ?? {},
      })),
      [] as Array<{ source: string; target: string }>,
    ).nodes.map((n) => n.id)
    const nodeIdsSent = nodeIds !== undefined && nodeIds.length > 0
    // The nodes a continue-from-failed was sent by name (every id sent counts):
    // one of them that no run of its chain ever ran — only handed on from its
    // saved data, a placeholder — runs (and is priced) instead of reading as
    // completed (`completedFor`, `@nodaro/render-rules`; explicit `nodeIds`
    // always win). Only a node the engine executes counts, judged once the
    // execution it builds on is read (`namedWorkNodeIds`, below).
    let sentNodeIds: string[] = []
    let namedNodeIds: string[] = []
    if (continueFromFailed) {
      if (!nodeIds || !nodeIdsSent) {
        nodeIds = graphOrder
      } else {
        const known = new Set(graphOrder)
        nodeIds = nodeIds.filter((id) => known.has(id))
        if (nodeIds.length === 0) {
          return reply.status(400).send({
            error: { code: "validation_error", message: "None of nodeIds is a node of this workflow." },
          })
        }
        sentNodeIds = [...new Set(nodeIds)]
      }
    }

    // Per-node input overrides (MCP run_workflow `inputs`, editor re-runs, SDK).
    // Merged into source-node data at execution time by the orchestrator. The
    // MCP run_workflow tool advertises + sends `inputs: Record<nodeId, unknown>`
    // (a bare scalar/array per node id); the editor/SDK send the already-nested
    // `{ nodeId: { field: value } }`. We normalize BOTH to the nested shape,
    // entry-by-entry, so the flat MCP shape works and one bad entry never
    // discards the rest. The old strict Zod schema rejected the flat shape and
    // dropped the ENTIRE map on any single mismatch.
    const inputOverrides = normalizeInputOverrides(
      rawInputOverrides,
      (workflow.nodes as ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }>) ?? [],
    )

    // A CONTINUED run (`continueFromExecutionId`): the nodes it does not run
    // hand on what that earlier execution produced. Checked here so a refusal
    // leaves no execution row; the orchestrator asks again (it is the wall
    // every producer of the job field passes) and seeds from the execution.
    // This route runs the live workflow, so an app run's execution is another
    // version of the graph.
    //
    // The orchestrator applies the earlier execution's pinned overrides under
    // the sent ones (`continuationInputOverrides`), so the checks below judge
    // that same merged map (`effectiveOverrides`), read through the same column
    // guard (`withPin`) — else they refuse a continuation the orchestrator
    // would run (a pinned Final render), or let through one it would fail. The
    // job still carries only the sent overrides: the orchestrator merges.
    //
    // A render the continuation does not run is read by its SEED — what the
    // earlier execution rendered — as the orchestrator reads it
    // (`continuationRenderStamps` over `continuationSeeds`). So when the
    // Preview review is asked below (no reviewer), the states are read too,
    // through the render registry, as the orchestrator reads them; else a
    // seeded Preview would pass here and fail the run there.
    //
    // Who can review a Preview render: only a person in the editor. An API
    // token, an OAuth app or an MCP client runs with nobody to press Render
    // final, and so does a session JWT that is not the editor — the SDK's
    // `supabaseAuth` and the thin product clients send one too. So the editor
    // marks its own runs (`reviewer: "editor"` in the body); without that mark
    // a run of a Preview render is refused below, before any row exists, unless
    // its overrides set every such render to Final. Forging the mark only lets
    // a caller stop their OWN run at a preview, so it needs no protection. The
    // orchestrator asks again (the wall every lane passes).
    const mcpClient = extractMcpClient(req.body)
    const reviewerPresent = req.authKind === "jwt" && !mcpClient && body.reviewer === "editor"
    let continueFromExecutionId: string | undefined
    let fromFailedStamp: ContinueFromFailedStamp | undefined
    // Explicit nodeIds built the run on a newest generation that is done or
    // failed (`continuationHeadRefusal`'s `reopen`): the worker asks the same.
    let reopenHead: "done" | "failed" | undefined
    // A subset continuation (a Render final, or a run of named nodes) of the
    // newest generation of a continue-from-failed lineage joins it (lib/continue-from-failed-lineage.ts).
    let subsetStamp: ContinueFromFailedStamp | undefined
    let subsetGenerationDone = false
    let subsetCarried: ReturnType<typeof carriedHolds> = { previewRenders: [], reviewHolds: [] }
    let coversAllLeft = false
    let effectiveOverrides = inputOverrides
    let lineageScope: readonly string[] | null = null
    let continuationRenders: ((nodes: readonly SimpleNode[]) => SavedRenderStampReader) | undefined
    let continuationPricing: ContinuationPricing | undefined
    if (body.continueFromExecutionId !== undefined && body.continueFromExecutionId !== null) {
      const parsedContinue = z.string().uuid().safeParse(body.continueFromExecutionId)
      if (!parsedContinue.success) {
        return reply.status(400).send({
          error: { code: "validation_error", message: "continueFromExecutionId must be an execution id" },
        })
      }
      const typeOf = new Map(
        ((workflow.nodes as ReadonlyArray<{ id: string; type?: string }> | null) ?? []).map((node) => [node.id, node.type ?? ""]),
      )
      // Continue-from-failed always reads the states: they decide what runs.
      const withStates = { withStates: true, isRenderNode: (id: string) => isPreviewHoldingType(typeOf.get(id)) } as const
      const sourceOptions = reviewerPresent && !continueFromFailed ? ({ withStates: false, withPin: true } as const) : withStates
      // The graph the run executes, and which of its nodes are work (only a
      // node the engine dispatches through a level counts as work left: a
      // source, a parameter picker or a container runs nothing of its own),
      // read under its current type name.
      const runGraph = {
        nodes: (workflow.nodes as ReadonlyArray<{ id: string; type?: string; data?: unknown }> | null) ?? [],
        edges: (workflow.edges as ReadonlyArray<{ source: string; target: string }> | null) ?? [],
      }
      const currentTypeOf = new Map(
        ((workflow.nodes as ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }> | null) ?? []).map(
          (node) => [node.id, migrateLegacyNodeType(node).type ?? ""],
        ),
      )
      const isWork = (id: string) => runsInALevel(currentTypeOf.get(id) ?? "")
      // The named nodes a run built on `from` executes: the orchestrator's own
      // rule, over the overrides it applies when seeded from `from` (its pin
      // with the sent ones over it) — a named source, trigger or parameter node
      // keeps its seed, a named frozen one is no work.
      const namedOn = (from: Parameters<typeof continuationInputOverrides>[0]) =>
        namedWorkNodeIds(runGraph.nodes, sentNodeIds, continuationInputOverrides(from, inputOverrides))
      /** Every node of work `from` did not complete OF `considered` (and what they need upstream) is in `runs`. */
      const takesOnAllLeftBy = (from: Parameters<typeof fromFailedClosedRunSet>[3], considered: readonly string[], runs: ReadonlySet<string>) =>
        fromFailedClosedRunSet(graphOrder, considered, runGraph, from).filter(isWork).every((id) => runs.has(id))
      const requested = await loadContinuationSource(parsedContinue.data, sourceOptions)
      // Asked of the set REQUESTED, before it is narrowed by the states: someone
      // else's execution must read as missing whatever it holds.
      const continuationRun = {
        userId: req.userId,
        workflowId,
        nodeIds,
        mode: continueFromFailed ? ("from-failed" as const) : ("subset" as const),
      }
      const refusal = continuationRefusal(requested, continuationRun)
      if (refusal) {
        return reply.status(CONTINUATION_REFUSAL_STATUS[refusal]).send({
          error: { code: refusal, message: CONTINUATION_REFUSAL_MESSAGE[refusal] },
        })
      }
      // The execution every check below judges and the orchestrator seeds
      // from: the one asked for, or — continuing from a failure — the newer
      // generation of its lineage it builds on.
      let source = requested!
      // The lineage's node scope (lib/continue-from-failed-lineage.ts): what
      // its root was started on, carried by every generation; null = every
      // node. A run sent no nodeIds considers it PLUS what the runs it
      // continues and builds on left unfinished (a failure outside the scope —
      // in a wider hop, or the run in `next` — is always retried), and "all
      // that was left" is judged against that same set, of the nodes still
      // on the workflow.
      lineageScope = lineageScopeOf(requested!)
      const inScope = lineageScope !== null
      // One rule with the editor's Continue from failed (`@nodaro/render-rules`).
      const consideredOf = (...runs: ReadonlyArray<Parameters<typeof fromFailedConsidered>[2][number]>): string[] =>
        fromFailedConsidered(graphOrder, lineageScope, runs)
      if (continueFromFailed) {
        // The lineage's newest generation decides (lib/continue-from-failed-lineage.ts):
        // a later one that failed, or completed all that was left, supersedes
        // the run; one that completed only part of it is built on.
        let point: Awaited<ReturnType<typeof continuationPointOf>>
        try {
          point = await continuationPointOf(requested!, { userId: req.userId, workflowId })
        } catch (err) {
          return sendInternalError(reply, req, err, "Failed to check the run's later continuations")
        }
        if (point.kind === "superseded") {
          // Explicit nodeIds always win: the run is built on the lineage's
          // newest generation whatever it holds — seeded from it, so nothing it
          // completed runs or is charged again. One that is done (judged
          // against the default set, never against them) is built on when a
          // node they name, or one it needs upstream, is left there; one that
          // failed always is (naming only nodes it completed is then "nothing
          // left"). The worker is told which (`reopenHead`): it cannot tell
          // sent nodeIds from the default set.
          let reopened: Awaited<ReturnType<typeof loadContinuationSource>> = null
          const reopen = point.by.status === "completed" ? ("done" as const) : point.by.status === "failed" ? ("failed" as const) : null
          if (nodeIdsSent && reopen) {
            // A run asked for that never started names, when the newest is a
            // partial one, the failed run it came from — an OLDER run: seeding
            // from it would run again what the newest completed. Only the
            // newest is built on.
            let isNewest = !point.by.neverStarted
            if (!isNewest) {
              try {
                const newest = await newestGeneration({ userId: req.userId, workflowId, root: lineageRootOf(requested!) })
                isNewest = newest?.id === point.by.executionId
              } catch (err) {
                return sendInternalError(reply, req, err, "Failed to check the run's later continuations")
              }
            }
            const head = isNewest ? await loadContinuationSource(point.by.executionId, sourceOptions) : null
            if (
              head &&
              !continuationHeadRefusal(head, requested!, continuationRun, { reopen }) &&
              (reopen === "failed" || fromFailedClosedRunSet(graphOrder, nodeIds!, runGraph, head, namedOn(head)).some(isWork))
            ) {
              reopened = head
              reopenHead = reopen
            }
          }
          if (!reopened) {
            const superseded = supersededReply(point.by)
            return reply.status(CONTINUATION_REFUSAL_STATUS[CONTINUATION_SUPERSEDED]).send({
              error: { code: CONTINUATION_SUPERSEDED, message: superseded.message },
              executionId: superseded.executionId,
              supersededBy: { executionId: superseded.executionId, status: superseded.status },
            })
          }
          source = reopened
        }
        // The newest generation stopped at a Preview review: continuing would
        // stop at the same Preview again. The run that finishes what holds it
        // is the next step, worked out here (`next`, lib/continuation-held-final.ts).
        if (point.kind === "preview-pending") {
          let next: HeldFinalRun | null = null
          try {
            next = await heldFinalRun({ ...point, ...runGraph, userId: req.userId })
          } catch (err) {
            req.log.warn({ err, executionId: point.at }, "continuation_preview_pending: the run that finishes it could not be worked out")
          }
          return reply.status(CONTINUATION_REFUSAL_STATUS[CONTINUATION_PREVIEW_PENDING]).send({
            error: {
              code: CONTINUATION_PREVIEW_PENDING,
              message: previewPendingMessage(
                point.at,
                point.renderNodeIds,
                point.reviewNodeIds,
                point.reviewNodeIds.map((id) => currentTypeOf.get(id)).filter(isUseCaseNodeType).map(usecaseContinuePath),
              ),
            },
            executionId: point.at,
            renderNodeIds: point.renderNodeIds,
            reviewNodeIds: point.reviewNodeIds,
            ...(next ? { next } : {}),
          })
        }
        if (point.kind === "continue" && point.seedFrom !== requested!.id) {
          const head = await loadContinuationSource(point.seedFrom, sourceOptions)
          const headRefusal = continuationHeadRefusal(head, requested!, continuationRun)
          if (headRefusal || !head) {
            return sendInternalError(
              reply,
              req,
              new Error(`continue-from-failed: the lineage's newest generation ${point.seedFrom} is unusable (${headRefusal})`),
              "Failed to read the run's later continuations",
            )
          }
          source = head
        }
        // Sent no nodeIds, the run considers the lineage's scope and what was
        // left unfinished — not every node: a run started on named nodes is
        // continued on those. A set none of whose nodes is still on the
        // workflow leaves nothing to run.
        const considered = consideredOf(requested!, source)
        if (!nodeIdsSent && inScope) {
          if (considered.length === 0) {
            return reply.status(409).send({
              error: {
                code: CONTINUATION_SUBSET_REQUIRED,
                message:
                  "None of the nodes the first run of this chain was started on is still a node of this workflow, so there is " +
                  "nothing to continue by default: name the nodes to run, or start a new run.",
              },
            })
          }
          nodeIds = considered
        }
        // What that run did not complete, closed over the incomplete nodes
        // it needs upstream — the set every check below judges and the
        // orchestrator runs.
        namedNodeIds = namedOn(source)
        const remaining = fromFailedClosedRunSet(graphOrder, nodeIds!, runGraph, source, namedNodeIds)
        if (!remaining.some(isWork)) {
          return reply.status(409).send({
            error: {
              code: CONTINUATION_SUBSET_REQUIRED,
              message: "Every node of that run completed: there is nothing left to continue.",
            },
          })
        }
        // Does this run take on ALL that run left — the remainder of every
        // node, whatever `nodeIds` said? Judged on the work alone (a source or
        // container left out runs nothing either way), from the set sent to
        // the orchestrator. A run that stops at a Preview review is never
        // all: it is decided below, once its overrides and seeds are known.
        coversAllLeft = takesOnAllLeftBy(source, considered, new Set(remaining))
        nodeIds = remaining
        fromFailedStamp = {
          from: requested!.id,
          root: lineageRootOf(requested!),
          seededFrom: source.id,
          all: false,
          ...(lineageScope ? { scope: lineageScope } : {}),
        }
      } else if (requested!.continueFromFailed) {
        // A subset continuation of a generation of a lineage joins it when
        // that generation is the newest. Its `all` (decided below, with its
        // Preview stop): the generation ran all that was left, or this run
        // takes on every node of work it did not complete.
        let joins: boolean
        try {
          joins = await subsetJoinsLineage(requested!, { userId: req.userId, workflowId })
        } catch (err) {
          return sendInternalError(reply, req, err, "Failed to check the run's continuations")
        }
        if (joins) {
          if (!source.nodeStates) {
            const read = await loadContinuationSource(requested!.id, withStates)
            if (!read) return sendInternalError(reply, req, new Error(`continuation: ${requested!.id} vanished`), "Failed to read the run to continue")
            source = read
          }
          subsetGenerationDone = requested!.continueFromFailed.all
          coversAllLeft = takesOnAllLeftBy(source, consideredOf(requested!, source), new Set(nodeIds))
          // What still holds that generation and this run does not execute stays held.
          subsetCarried = carriedHolds(requested!.continueFromFailed, new Set(nodeIds))
          subsetStamp = {
            from: requested!.id,
            root: requested!.continueFromFailed.root,
            seededFrom: requested!.id,
            all: false,
            via: "subset",
            ...(lineageScope ? { scope: lineageScope } : {}),
          }
        }
      }
      continueFromExecutionId = parsedContinue.data
      effectiveOverrides = continuationInputOverrides(source, inputOverrides)
      // What the credit check below prices a resumed use-case node by: the
      // states the orchestrator seeds from (read again only where this read
      // skipped them) and the overrides it seeds with.
      const pricedSource = source
      continuationPricing = {
        sentOverrides: inputOverrides,
        source: async () => (pricedSource.nodeStates ? pricedSource : await loadContinuationSource(pricedSource.id, withStates)),
      }
      // Seeded from the SENT overrides, as the orchestrator seeds (`job.data.inputOverrides`).
      // A continue-from-failed always holds the states (the stop below reads them too).
      const runNodeIds = new Set(nodeIds)
      if (!reviewerPresent || continueFromFailed || subsetStamp) {
        const seedSource = source
        continuationRenders = (nodes) => continuationRenderStamps(nodes, continuationSeeds(nodes, seedSource, runNodeIds, inputOverrides))
      }
    }

    // Asked of the nodes this run executes (a continue-from-failed's are
    // narrowed above), as the orchestrator asks it.
    try {
      const candidates = (workflow.nodes ?? []) as Array<{ id: string; type?: string; data?: { llmModel?: unknown } }>
      const runIds = nodeIds
      const running = runIds ? candidates.filter((node) => runIds.includes(node.id)) : candidates
      assertCanvasExecutionAllowed(running)
      const checked = new Set<unknown>()
      for (const node of running) {
        if (node.type !== "video-analysis") continue
        const override = (effectiveOverrides as Record<string, { llmModel?: unknown }> | undefined)?.[node.id]
        const mode = override && Object.hasOwn(override, "llmModel") ? override.llmModel : node.data?.llmModel
        if (checked.has(mode)) continue
        const refusal = await analysisRefusal(req.userId, mode)
        if (refusal) return reply.status(refusal.status).send({
          error: { code: refusal.code, message: refusal.error, nodeIds: [node.id] },
        })
        checked.add(mode)
      }
    } catch (error) {
      if (error instanceof SequenceExecutionRequiredError) return reply.status(400).send({
        error: { code: error.code, message: error.message, nodeIds: error.nodeIds },
      })
      throw error
    }

    // A run request may not re-point an outbound node (issue #1555). The merge
    // in the orchestrator refuses too; answering here spares the caller a
    // failed execution row.
    const lockedOverrides = findLockedOverrides(
      (workflow.nodes as ReadonlyArray<{ id: string; type?: string }> | null) ?? [],
      effectiveOverrides,
      // The workflow's own run: its owner may point a Video URL node at a link.
      "all",
    )
    if (lockedOverrides.length > 0) {
      return reply.status(400).send({
        error: { code: "locked_field", message: describeLockedOverrides(lockedOverrides) },
      })
    }

    // A node unit's app fields (unit.json appFields) take only the values they declare, on any key this
    // request sets, exposed or not (lib/exposed-unit-field-check.ts); the orchestrator's merge refuses too.
    const unitRefusals = findUnitFieldOverrideRefusals((workflow.nodes as ReadonlyArray<{ id: string; type?: string }> | null) ?? [], effectiveOverrides)
    if (unitRefusals.length > 0) return reply.status(400).send({ error: unitFieldOverrideErrorBody(unitRefusals) })

    // A lineage's generation is stamped `all` only when it takes on all that
    // was left AND does not stop at a Preview review (decided 2026-10-18): a
    // run that stops there completes with its Final render (and all after it)
    // not run, so it must never supersede its source as "done". It names what
    // it stops at instead — the Apply EDL renders (`previewRenders`) and the
    // review-on use-case nodes (`reviewHolds`): a later continue-from-failed
    // of the lineage is sent to the run that finishes them. Asked by the stop
    // rule the orchestrator asks, over the same graph (the merged overrides)
    // and the same seeds; with nobody to review, such a run is refused just
    // below instead. A subset continuation also keeps every hold of the
    // generation it continues that it does not execute, and is `all` only
    // when none is left — so one of a generation that ran all that was left
    // keeps the lineage done unless it stops at a Preview itself.
    let lineageStamp = fromFailedStamp ?? subsetStamp
    if (lineageStamp) {
      const stops = previewReviewStops(
        (workflow.nodes as ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }> | null) ?? [],
        (workflow.edges as ReadonlyArray<{ source: string; target: string }> | null) ?? [],
        {
          triggerType: "manual",
          nodeIds,
          inputOverrides: effectiveOverrides,
          ...(continuationRenders ? { savedRenders: continuationRenders } : {}),
        },
      )
      const typeOfNode = new Map(((workflow.nodes as ReadonlyArray<{ id: string; type?: string }> | null) ?? []).map((n) => [n.id, n.type ?? ""]))
      const heldBy = stops?.heldBy ?? []
      const subset = lineageStamp.via === "subset"
      const union = (own: readonly string[], carried: readonly string[]) => [...new Set([...own, ...(subset ? carried : [])])]
      const previewRenders = union(heldBy.filter((id) => PREVIEW_RENDER_NODE_TYPES.has(typeOfNode.get(id) ?? "")), subsetCarried.previewRenders)
      const reviewHolds = union(heldBy.filter((id) => REVIEW_HOLDING_USE_CASE_TYPES.has(typeOfNode.get(id) ?? "")), subsetCarried.reviewHolds)
      const generationDone = subset && subsetGenerationDone
      const held = stops !== null || previewRenders.length > 0 || reviewHolds.length > 0
      lineageStamp = {
        ...lineageStamp,
        all: !held && (generationDone || coversAllLeft),
        ...(previewRenders.length > 0 ? { previewRenders } : {}),
        ...(reviewHolds.length > 0 ? { reviewHolds } : {}),
      }
      if (fromFailedStamp) fromFailedStamp = lineageStamp
    }

    // The Preview review (who may review: see above).
    if (!reviewerPresent) {
      const refusal = previewReviewRefusal(
        (workflow.nodes as ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }> | null) ?? [],
        (workflow.edges as ReadonlyArray<{ source: string; target: string }> | null) ?? [],
        {
          triggerType: "manual",
          nodeIds,
          inputOverrides: effectiveOverrides,
          ...(continuationRenders ? { savedRenders: continuationRenders } : {}),
        },
      )
      if (refusal) return reply.status(400).send({ error: refusal })
    }

    // A metered LLM call on a model with no price (R51): refused before any row exists, so no fixed
    // node runs and is charged ahead of the call the run would refuse mid-graph.
    if (
      await refuseIfRunUnpriced(
        reply,
        (workflow.nodes as ReadonlyArray<{ id: string; type?: string; data?: unknown }> | null) ?? [],
        (workflow.edges as ReadonlyArray<{ source: string; target: string }> | null) ?? [],
        { runNodeIds: nodeIds, overrides: effectiveOverrides as Record<string, Record<string, unknown>> | undefined },
      )
    ) return reply

    // A one-off voice clone inside a component the run executes is a published snapshot's, its recordings
    // emptied: nothing can fill it, so the run would stop there after the nodes before it were paid for.
    // Refused before any row exists (lib/clone-app-run.ts; decided 2026-11-13).
    {
      const cloneRefusal = await unfillableCloneRefusal(
        (workflow.nodes as ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }> | null) ?? [],
        (workflow.edges as ReadonlyArray<{ source?: string; target?: string; targetHandle?: string | null }> | null) ?? [],
        nodeIds,
        (workflow.user_id as string | null) ?? "",
        { published: false },
      )
      if (cloneRefusal) return reply.status(cloneRefusal.status).send({ error: cloneRefusal.error })
    }

    // Check for an execution THIS CALLER already has running (best-effort fast
    // path; the DB UNIQUE constraint on (user_id, idempotency_key) is the
    // race-proof backstop below).
    //
    // Scoped to the caller, which is what it always meant: before workflows
    // could be shared, only the creator could run one, so "an active execution
    // of this workflow" and "an active execution of mine" were the same set.
    // Widening the run path split them — and left unscoped this would let one
    // member of a class block everybody else from running shared work with a
    // single request, and hand them another member's execution id in the 409.
    const { data: activeExec } = await supabase
      .from("workflow_executions")
      .select("id")
      .eq("workflow_id", workflowId)
      .eq("user_id", req.userId)
      .in("status", ACTIVE_EXECUTION_STATUSES as unknown as string[])
      .limit(1)

    if (activeExec && activeExec.length > 0) {
      // It may be this very request's run, started by its other copy since the look above.
      if (await replyWithStartedRun(req, reply, req.userId, idempotencyKey)) return reply
      return reply.status(409).send({
        error: {
          code: "already_running",
          message: "This workflow already has an active execution",
        },
        executionId: activeExec[0].id,
      })
    }

    // Race-proof execution-row INSERT, gated by the client-supplied
    // Idempotency-Key. We deliberately do NOT derive a fallback key from
    // (workflow_id, user_id, nodeIds) — a user may intentionally re-run
    // the same workflow back-to-back to get different outputs (AI nodes
    // are stochastic). The 409 "already_running" guard above already
    // prevents truly concurrent runs of the same workflow; this layer
    // only catches the React-StrictMode / network-retry case where the
    // same logical click fires the same POST twice with the same UUID.
    //
    // No header → undefined key → plain INSERT → no dedup. That's the
    // correct behavior: two distinct user clicks must produce two rows.
    // The key itself is read above, right after the access checks.

    // P14: the payer is resolved HERE, once per execution — under the
    // requester and the RUN'S workflow (the workflow's home workspace may
    // pay only through the run predicate, already enforced above). On the
    // internal lane (MCP dispatch) the resolver strips the workflowId and
    // the forwarded workspace header is the decision. The execution ROW
    // carries the pair (W7) and the payload carries the context; workers
    // read, never re-resolve.
    // `inAppSession` only matters on a deployment-payer instance: a run started
    // from the product may let the payer's auto-recharge fire; one started
    // with an API token, an OAuth app or the MCP loopback never does.
    const billingContext = await resolveBillingContext(
      {
        userId: req.userId,
        workflowId,
        explicitWorkspaceId: req.workspaceId,
        internal: req.authKind === "internal",
      },
      { inAppSession: isInAppSession(req) },
    )
    // P14: a DEGRADED resolve on WORKSPACE-HOMED work refuses rather than
    // silently billing the member's pocket for class work. Retryable.
    if (shouldRefuseDegradedRun(billingContext, accessFacts.workspace_id)) {
      return reply.status(503).send({
        error: { code: "billing_unavailable", message: "Billing is temporarily unavailable for workspace runs. Try again shortly." },
      })
    }
    const webFreeMode = await resolveWebSurfaceFlag(req)

    // A continuation — an agent's Render final, the run a held continuation's
    // `continuation_preview_pending` names in `next`, any other run of named
    // nodes, and a continue-from-failed (decided 2026-10-18) — is checked
    // against its payer BEFORE the row exists, on the figure a Render final's
    // quote shows (`renderFinalCredits` is the quote's funnel): the graph the
    // orchestrator executes (`effectiveOverrides`, the earlier run's pin with
    // the sent overrides over it) and only the nodes it runs — for a
    // continue-from-failed, what is left after the seeds (`nodeIds`, narrowed
    // above): a completed node is seeded, never charged. A use-case node that
    // will resume a failed attempt is priced at that resume, by the engine's
    // own rule (`continuationPricing`). Without this a run its payer cannot
    // cover would start, charge its first nodes and fail at a later
    // reservation. Balance only: model availability, daily caps and
    // allowances stay with each node's preflight.
    if (continueFromExecutionId !== undefined && nodeIds) {
      // A retry of a request that already started its run (the same
      // Idempotency-Key) is answered with that run, as the insert below would
      // answer it — never refused for the balance that run has since spent.
      if (await replyWithStartedRun(req, reply, req.userId, idempotencyKey)) return reply
      let credits: Awaited<ReturnType<typeof renderFinalCredits>>
      try {
        credits = await renderFinalCredits({
          userId: req.userId,
          nodes: (workflow.nodes as ReadonlyArray<{ id: string; type?: string; data?: unknown }> | null) ?? [],
          edges: (workflow.edges as ReadonlyArray<{ source: string; target: string }> | null) ?? [],
          runNodeIds: nodeIds,
          overrides: effectiveOverrides,
          surface: { billingContext, webFreeMode },
          ...(continuationPricing ? { continuation: continuationPricing } : {}),
        })
      } catch (err) {
        // A metered LLM model with no price (R49), or a routed video node its route cannot take: refused
        // before anything runs, with the refusal's own status and reason (lib/estimate-refusal.ts).
        if (await replyIfEstimateRefused(reply, err, "POST /v1/workflows/:id/run")) return reply
        return sendInternalError(reply, req, err, "Failed to check credits for the continuation")
      }
      if (credits && !credits.sufficient) {
        return reply.status(402).send({
          error: {
            code: "insufficient_credits",
            message: credits.message ?? "Insufficient credits",
            // The figure the check compared: what the run holds while it renders.
            required: credits.holdCredits,
            // Withheld when it is not the caller's to see (a deployment payer).
            ...(credits.available !== null ? { available: credits.available } : {}),
          },
        })
      }
    }

    // The nodes this run was started on, when it was started on named nodes
    // (sent, or a Render final's) — those still on the workflow, each once.
    const graphIds = new Set(graphOrder)
    const selected = nodeIds ? nodeIds.filter((id) => graphIds.has(id)) : []
    const selection = nodeSelectionData(selected)
    const runSelection = selection.nodeSelection ? selection : null

    let execution: { id: string }
    let dedupHit = false
    try {
      const result = await insertWithIdempotencyKey<{ id: string }>(
        "workflow_executions",
        {
          workflow_id: workflowId,
          user_id: req.userId,
          status: "pending",
          trigger_type: mcpClient ? "mcp" : "manual",
          runtime_env: getRuntimeEnv(),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
          // A generation of a continue-from-failed lineage names the run it
          // continues and its lineage (and carries the lineage's node scope);
          // any other run started on named nodes records them, the scope of a
          // later continue-from-failed of it.
          ...(lineageStamp
            ? { trigger_data: continueFromFailedStamp(lineageStamp) }
            : runSelection
              ? { trigger_data: runSelection }
              : {}),
          ...billingPairColumns(billingContext),
        },
        idempotencyKey,
      )
      execution = result.row
      dedupHit = !result.created
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to start workflow execution")
    }

    if (dedupHit) {
      // React StrictMode / network retry of the SAME click (same UUID)
      // resolved to the winner's execution row. Return it so the client
      // can poll on the canonical id.
      //
      // Status code 200 (not 202) to match the dedup-hit contract of every
      // other migrated route (generate-image/video, text-to-video):
      // `200 { id-field, deduped: true }` means "this was already accepted
      // earlier — here's the canonical id". 202 would semantically claim
      // "accepted, processing started by THIS request", which is wrong on
      // a dedup hit (processing started on the FIRST request). SDK retry
      // logic that branches on `status === 200 && body.deduped` works
      // uniformly across all four routes after this change.
      reply.header("X-Dedup-Hit", "1")
      return reply.status(200).send({
        executionId: execution.id,
        status: "pending",
        deduped: true,
      })
    }

    // Enqueue orchestration job (payer resolved above, before the row).
    const jobData: WorkflowExecutionJob = {
      executionId: execution.id,
      workflowId,
      userId: req.userId,
      triggerType: "manual",
      // How the run was started: what its imports of links are held to (`lib/import-via.ts`).
      ...(importViaOf(req) ? { importVia: importViaOf(req) as NonNullable<WorkflowExecutionJob["importVia"]> } : {}),
      // A PLAIN stored credential travels only on the owner's own run from
      // the app: a personal API token or an OAuth app token also sets
      // req.userId to the owner, so the token kind is part of the answer.
      ownerInitiated: req.authKind === "jwt" && req.userId === (workflow.user_id as string | null),
      nodeIds,
      webFreeMode,
      billingContext,
      reviewerPresent,
      ...(inputOverrides ? { inputOverrides } : {}),
      ...(continueFromExecutionId ? { continueFromExecutionId } : {}),
      ...(fromFailedStamp ? { continueMode: "from-failed" as const } : {}),
      // Built on a newer generation of the failed run's lineage: seeded from it.
      ...(fromFailedStamp?.seededFrom && fromFailedStamp.seededFrom !== fromFailedStamp.from
        ? { seedFromExecutionId: fromFailedStamp.seededFrom, ...(reopenHead ? { reopenHead } : {}) }
        : {}),
      // The ids it was sent by name: the worker narrows the run set by the same rule.
      ...(fromFailedStamp && namedNodeIds.length > 0 ? { namedNodeIds } : {}),
    }

    // A queue that refuses the run fails it from `pending` with its
    // Idempotency-Key released, and answers 500 (lib/enqueue-execution.ts).
    // Nothing is held before this point: each node reserves when it runs.
    await enqueueExecution(req, reply, execution.id, () =>
      orchestrationQueue.add("workflow-execution", jobData, { jobId: execution.id }),
    )
    if (reply.sent) return

    return reply.status(202).send({
      executionId: execution.id,
      status: "pending",
      // A continue-from-failed: the execution it continued from (its states seeded this run).
      ...(fromFailedStamp?.seededFrom ? { continuedFrom: fromFailedStamp.seededFrom } : {}),
    })
  })

  // --- Get execution ---
  app.get("/v1/workflow-executions/:id", { config: { workflowScope: { executionParam: "id" } } }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = executionIdParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid execution ID",
        },
      })
    }

    // The reader's admin test, as every job read by id takes it.
    const isAdmin = req.userRole === "admin" || req.userRole === "super_admin"
    const { data: execution, error } = await supabase
      .from("workflow_executions")
      .select("*")
      .eq("id", parsed.data.id)
      .eq("user_id", req.userId)
      .single()

    if (!error && execution) {
      // A run waiting for its run slot stays `pending` and says where it
      // stands (a row the lanes never stamped costs no gate read).
      const queues = await queueInfoFor(waitingRowsOf("execution", [execution]))
      // Whether the reader can open the run's workflow, asked only when a
      // failed node carries provider words they could be shown.
      const reader = await runStatesReader(execution.node_states, { isAdmin, userId: req.userId, run: execution })
      return {
        data: { ...toExecutionResponse(execution, reader), ...queueField(execution.id as string, queues) },
      }
    }

    // Execution-history lists intentionally merge workflow_executions with
    // standalone single-node jobs (`workflow_execution_id IS NULL`). Detail
    // lookup needs the same fallback so a list row's `id` works uniformly.
    // A child job (CHILD_JOB_COLUMN) is never one: it reads as not found to a
    // non-admin, as on every job read by id.
    // Also reads `lane_queued_at` (tolerantly: readWithLaneStamp): a job waits
    // only once a lane stamped it, and its wait counts from that stamp, as on
    // GET /v1/jobs/:id. The stamp itself is never sent.
    const { data: jobRead, error: jobError } = await readWithLaneStamp("job", (stamp) => {
      let jobQuery = supabase
        .from("jobs")
        .select(`id, node_id, workflow_id, user_id, workflow_execution_id, status, progress, provider, mcp_client, input_data, credits, usage_log_id, error_message, started_at, completed_at, created_at${stamp}`)
        .eq("id", parsed.data.id)
        .eq("user_id", req.userId!)
        .is("workflow_execution_id", null)
        // A job in the Trash reads as one that does not exist.
        .is(TRASHED_JOB_COLUMN, null)
      if (!isAdmin) jobQuery = jobQuery.is(CHILD_JOB_COLUMN, null)
      return jobQuery.single()
    })
    // The stamp makes the column list a union the client cannot type: the row is the columns above.
    const job = jobRead as unknown as (Record<string, unknown> & { id: string; usage_log_id?: string | null; credits?: number | null }) | null

    if (jobError || !job) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Execution not found" },
      })
    }

    // A standalone job waiting for a slot says where it stands, as on GET /v1/jobs/:id.
    const queues = await queueInfoFor(waitingRowsOf("job", [job]))
    // Its failure text as this reader reads it (a job whose request the content check answered keeps it for admins).
    const [judged] = await jobsFailureTextFor([job], { isAdmin })
    return {
      data: { ...jobToExecutionResponse(judged!, isAdmin, await runCreditsFor([job], req.userId)), ...queueField(job.id, queues) },
    }
  })

  // --- Stream execution via SSE ---
  app.get("/v1/workflow-executions/:id/stream", { config: { workflowScope: { executionParam: "id" } } }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = executionIdParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid execution ID",
        },
      })
    }

    const execId = parsed.data.id
    // The reader's admin test, as on the detail read: it decides a child job's
    // fallback below and whether the run's states carry the provider's words.
    const isAdmin = req.userRole === "admin" || req.userRole === "super_admin"

    // Load current state from DB. The detail GET (and the executions-list
    // endpoint) merges standalone-job rows into the execution surface, so any
    // job_id can land here as `execId`. Check workflow_executions first; on
    // miss, fall back to the jobs table — otherwise the frontend hits 404 on
    // every workflow load and floods devtools.
    const { data: execution, error } = await supabase
      .from("workflow_executions")
      .select("*")
      .eq("id", execId)
      .eq("user_id", req.userId)
      .single()

    if (error || !execution) {
      // Jobs fallback: emit a one-shot SSE for the job's current state then
      // close. Single-node jobs don't emit ExecutionEvents (no orchestrator
      // worker runs for them), so there's nothing to stream beyond the
      // initial snapshot — the frontend's 3-s job-detail polling carries the
      // live updates from here.
      // As the detail read: never a child job for a non-admin (CHILD_JOB_COLUMN).
      // With the lane stamp, tolerantly, as the detail read (its `queued` sidecar).
      const { data: jobRead, error: jobError } = await readWithLaneStamp("job", (stamp) => {
        let jobQuery = supabase
          .from("jobs")
          .select(`id, node_id, workflow_id, user_id, workflow_execution_id, status, progress, provider, mcp_client, input_data, credits, usage_log_id, error_message, started_at, completed_at, created_at${stamp}`)
          .eq("id", execId)
          .eq("user_id", req.userId!)
          .is("workflow_execution_id", null)
          .is(TRASHED_JOB_COLUMN, null)
        if (!isAdmin) jobQuery = jobQuery.is(CHILD_JOB_COLUMN, null)
        return jobQuery.single()
      })
      const job = jobRead as unknown as (Record<string, unknown> & { id: string; usage_log_id?: string | null; credits?: number | null }) | null

      if (jobError || !job) {
        return reply.status(404).send({
          error: { code: "not_found", message: "Execution not found" },
        })
      }

      const sse = await createSSEStream(req, reply)
      // Its failure text as this reader reads it (a job whose request the content check answered keeps it for admins).
      const [judged] = await jobsFailureTextFor([job], { isAdmin })
      const jobAsExec = jobToExecutionResponse(judged!, isAdmin, await runCreditsFor([job], req.userId)) as unknown as Record<string, unknown>
      sse.sendEvent({ type: "metadata", data: jobAsExec })
      const jobTerminalStatuses = new Set(["completed", "failed", "cancelled"])
      if (jobTerminalStatuses.has(job.status as string)) {
        sse.sendEvent({ type: "done", data: jobAsExec })
      }
      // Always close after the initial snapshot — even non-terminal jobs.
      // The frontend's `/v1/workflow-executions/:id` poll (3-s) keeps watching;
      // it has its own jobs fallback so it'll see the eventual terminal state.
      sse.close()
      return reply
    }

    const terminalStatuses = new Set(["completed", "failed", "cancelled", "timed_out", "discarded"])
    const terminal = terminalStatuses.has(execution.status as string)
    // Whether the reader may read the run's words by the run rule
    // (runWordsReadable: they can open the run's workflow, or own a run that
    // names none) — the provider's words on its states (lib/provider-words.ts) — looked up once
    // for the whole stream, beside opening it so no event waits on it. Only for
    // a reader who is not an admin, where the deployment lets such a reader
    // read the words, and only while the run can still carry words such a
    // reader could read (a finished run's words kept for admins never are).
    const needsRelation = !isAdmin && providerWordsReachOwners() && (!terminal || runStatesNeedReaderRelation(execution.node_states, isAdmin))
    const [sse, canRead] = await Promise.all([
      createSSEStream(req, reply),
      needsRelation ? runWordsReadable(req.userId, execution) : Promise.resolve(true),
    ])
    const reader: ProviderWordsReader = { isAdmin, canRead }

    // Send current DB state as initial metadata so late-connecting clients
    // never miss state that was written before the SSE connection opened.
    sse.sendEvent({
      type: "metadata",
      data: toExecutionResponse(execution, reader) as unknown as Record<string, unknown>,
    })

    // If already terminal, send done immediately and close
    if (terminal) {
      sse.sendEvent({
        type: "done",
        data: toExecutionResponse(execution, reader) as unknown as Record<string, unknown>,
      })
      sse.close()
      return reply
    }

    // Subscribe to in-memory events from the orchestrator worker
    const handler = (event: ExecutionEvent) => {
      if (sse.isClosed) return

      const isTerminal =
        event.type === "execution:completed" ||
        event.type === "execution:failed" ||
        event.type === "execution:cancelled" ||
        event.type === "execution:discarded"

      sse.sendEvent({
        type: isTerminal ? "done" : "execution",
        data: {
          eventType: event.type,
          // The live states as this reader may read them: a failed node's
          // provider words only for a reader who can open the run's workflow
          // (or an admin), where the deployment lets them (lib/provider-words.ts).
          nodeStates: runStatesProviderWords(event.nodeStates, reader),
          completedNodes: event.completedNodes,
          failedNodes: event.failedNodes,
          totalNodes: event.totalNodes,
          totalCreditsUsed: event.totalCreditsUsed,
          // Without the provider's names where the deployment hides them (lib/provider-names.ts).
          errorMessage: withoutProviderNames(event.errorMessage),
          nodeId: event.nodeId,
        },
      })

      if (isTerminal) {
        executionEvents.off(execId, handler)
        sse.close()
      }
    }

    executionEvents.on(execId, handler)

    // Clean up listener on client disconnect
    req.raw.on("close", () => {
      executionEvents.off(execId, handler)
    })

    // Return reply to prevent Fastify from sending another response
    return reply
  })

  // --- Cancel execution ---
  app.post("/v1/workflow-executions/:id/cancel", { config: { workflowScope: { executionParam: "id" } } }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = executionIdParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid execution ID",
        },
      })
    }

    // Try workflow_executions first
    const { data: execution, error } = await supabase
      .from("workflow_executions")
      .select("id, status, runtime_env")
      .eq("id", parsed.data.id)
      .eq("user_id", req.userId)
      .single()

    // Fallback: check if it's a standalone job (single-node execution)
    if (error || !execution) {
      const jobSelect = await stopRuleSelect(`id, status, provider, ${STOP_RULE_COLUMNS}`)
      const { data: job, error: jobError } = await supabase
        // trash-read: cancelling stops work: a deleted job still running can be stopped.
        .from("jobs")
        .select(jobSelect)
        .eq("id", parsed.data.id)
        .eq("user_id", req.userId)
        .single()

      if (jobError || !job) {
        return reply.status(404).send({
          error: { code: "not_found", message: "Execution not found" },
        })
      }

      // Derived, not hand-rolled: the omitted `pending_review` made this
      // fallback answer 409 for a job POST /v1/jobs/:id/cancel would cancel
      // (D17 — user cancel wins over a held job). "running" is pre-existing
      // dead vocabulary for the jobs table (it belongs to workflow_executions);
      // left in place so this hunk changes exactly one thing.
      const activeJobStatuses = new Set<string>([...IN_FLIGHT_JOB_STATUSES, "running"])
      if (!activeJobStatuses.has(job.status as string)) {
        return reply.status(409).send({
          error: {
            code: "not_cancellable",
            message: `Job is already ${job.status}`,
          },
        })
      }

      // A held job is withdrawn by the shared single-job helper — the only path
      // that refunds the reservation, deletes the withheld object and records
      // the `withdrawn` decision. The CAS below can do none of those, and its
      // own status filter would flip zero rows and report success anyway.
      // A use-case wrapper goes there too: only that helper also stops the
      // hidden run the wrapper owns.
      if (isParkedJobStatus(job.status as string) || job.provider === "use-case" || stopsAtSegmentBoundary(job)) {
        const withdrawal = await cancelOwnedJob(parsed.data.id, req.userId)
        if (withdrawal.kind === "cancelled") invalidateBalanceCache(req.userId)
        return withdrawal.kind === "in_flight" ? { success: true, inFlight: true } : { success: true }
      }

      // The stop rule (lib/stop-rule.ts): a job whose paid call already went out
      // finishes in the owner's library and is charged — not cancelled, not refunded.
      if (finishesWhenStopped(job as StopRuleRow)) return { success: true, inFlight: true }

      // A run whose text call had already stopped responding is cancelled and
      // its credits returned (lib/cancel-dead-text-call.ts), where the flip
      // below keeps the hold of a call that started.
      if ((await cancelDeadTextCalls([{ ...(job as StopRuleRow), id: parsed.data.id }], req.userId)).length > 0) {
        invalidateBalanceCache(req.userId)
        return { success: true }
      }

      // Try to remove from BullMQ queue before marking cancelled
      tryRemoveFromQueue(parsed.data.id).catch(() => {})

      // CAS on live statuses (audit D2): a concurrent completion landing
      // between the status read above and this write must NOT be trampled
      // `completed → cancelled` after its credits committed. Refund only
      // when WE flipped the row (mirrors the child-job branch below).
      // Only while its paid call has not gone out (a free cancel): one that went
      // out since the read above keeps running and keeps its hold.
      const single = withUnsentFilters(
        supabase
          .from("jobs")
          .update({ status: "cancelled" })
          .eq("id", parsed.data.id)
          .eq("user_id", req.userId)
          .in("status", ["pending", "queued", "processing", "running"]),
        await videoRouteSchemaReady(),
      )
      const { data: cancelledRows } = await single.select(`id, ${UNSENT_FILTER_COLUMNS}`)

      if (cancelledRows && cancelledRows.length > 0) {
        // Out of its concurrency lane (a waiting job must not stay at the head
        // of its line). Bounded, never throws.
        await withdrawFromLane(parsed.data.id)
        // Refund the reserved credit hold so cancelling doesn't silently
        // forfeit the user's balance (mirrors cancel-jobs.ts after #1508).
        await refundReservedCreditsForJobs([parsed.data.id])
        invalidateBalanceCache(req.userId)
      }

      return { success: true }
    }

    if (execution.status !== "pending" && execution.status !== "running" && execution.status !== "stopping") {
      return reply.status(409).send({
        error: {
          code: "not_cancellable",
          message: `Execution is already ${execution.status}`,
        },
      })
    }

    // mode: "after_current" → status "stopping" (finish current level, then stop)
    // mode: "discard"        → status "discarded" (graceful: in-flight jobs finish
    //                          into My Library, canvas detaches — NO cancel/refund)
    // mode: undefined/default → status "cancelled" (stop ASAP: cancel + refund the
    //                          jobs not yet sent to the model; a job already sent
    //                          finishes into My Library and is charged — the stop rule)
    // Unknown/typo'd modes are rejected with 400 — they must NEVER fall through to
    // the destructive "cancelled" branch (which forfeits paid-for results).
    const cancelBody = z.object({
      userId: z.string().optional(),
      mode: z.enum(["after_current", "discard"]).optional(),
    })
    const parsedBody = cancelBody.safeParse(req.body ?? {})
    if (!parsedBody.success) {
      return reply.status(400).send({
        error: { code: "bad_request", message: "Invalid cancel mode" },
      })
    }
    const mode = parsedBody.data.mode
    const targetStatus =
      mode === "after_current" ? "stopping" : mode === "discard" ? "discarded" : "cancelled"

    const updates: Record<string, unknown> = { status: targetStatus }
    // Only an immediate cancel finalizes here. "stopping"/"discarded" are handled
    // by the orchestrator, which sets completed_at once jobs settle.
    if (targetStatus === "cancelled") updates.completed_at = new Date().toISOString()
    // A row that was still `pending` never reached the orchestrator's claim
    // write. Rows are stamped with the install that created them at insert,
    // but a row written before that stamp carries none (migration 374) — yet
    // "stopping" IS a status the reconcile sweeps scan. Stamp it here, and
    // ONLY a `pending` row with no stamp: a stamped row belongs to the install
    // that created or claimed it (its queue job lives in that install's
    // Redis), and overwriting the stamp from another install's API would hand
    // the run to the wrong environment's sweep.
    if (targetStatus === "stopping" && execution.status === "pending" && execution.runtime_env == null) {
      updates.runtime_env = getRuntimeEnv()
    }

    await supabase
      // tenant-scope-ignore: ownership verified above (the execution was read with .eq("user_id", req.userId))
      .from("workflow_executions")
      .update(updates)
      .eq("id", parsed.data.id)

    // For immediate cancellation, also cancel every pending/queued/processing job
    // of this execution whose paid call has not gone out, so the BullMQ worker
    // discards it, and refund its reserved credit hold (workflow-level analog of
    // cancel-jobs.ts #1508). A job whose call already went out is never cancelled
    // or refunded (the stop rule, lib/stop-rule.ts, decided 2026-12-05): the
    // provider bills it whatever we do, so it finishes into My Library and is
    // charged.
    // Fire-and-forget — the DB status is already set, so the orchestrator will
    // pick up the cancellation regardless.
    if (targetStatus === "cancelled") {
      const userId = req.userId
      void (async () => {
        const runJobsSelect = await stopRuleSelect(`id, provider, ${STOP_RULE_COLUMNS}`)
        const { data: activeJobs } = await supabase
          // trash-read: cancelling an execution stops all its running jobs.
          .from("jobs")
          .select(runJobsSelect)
          .eq("workflow_execution_id", parsed.data.id)
          // The execution is the caller's (checked above); so are its jobs.
          // Another user's row naming it is not cancelled or refunded here.
          .eq("user_id", userId)
          .in("status", ["pending", "queued", "processing"])

        // A use-case wrapper owns a hidden run: the shared single-job cancel
        // refunds its fee AND stops that run; a bulk flip would do only the
        // first. It is never stamped with this execution — the node's state
        // names it — so it is found there (the caller's own live wrappers).
        const wrappers = await liveUseCaseWrappersOf(parsed.data.id, userId)
        for (const id of wrappers) {
          await cancelOwnedJob(id, userId).catch((err: unknown) =>
            console.error(`[cancel] use-case wrapper ${id}:`, err),
          )
        }
        // The stop rule (lib/stop-rule.ts): a job whose paid call already went out
        // is left running — it finishes in the library and is charged.
        const proJobs = (activeJobs ?? []).filter(stopsAtSegmentBoundary)
        // One job's cancel failing never leaves the others of the run uncancelled.
        for (const job of proJobs) {
          await cancelOwnedJob(job.id, userId).catch((err: unknown) => console.error(`[cancel] segmented video job ${job.id}:`, err))
        }
        const unsent = (activeJobs ?? []).filter((j) => !stopsAtSegmentBoundary(j) && j.provider !== USE_CASE_WRAPPER_PROVIDER && !wrappers.includes(j.id as string) && !finishesWhenStopped(j as StopRuleRow))
        // A step whose text call had already stopped responding is cancelled and
        // its credits returned (lib/cancel-dead-text-call.ts); the bulk flip
        // below keeps the hold of every call that started.
        const dead = await cancelDeadTextCalls(unsent.map((j) => ({ ...(j as StopRuleRow), id: j.id as string })), userId)
        const bulk = unsent.filter((j) => !dead.includes(j.id as string))
        if ((wrappers.length > 0 || dead.length > 0) && bulk.length === 0) invalidateBalanceCache(userId)

        if (bulk.length > 0) {
          const jobIds = bulk.map((j) => j.id)
          await Promise.allSettled(jobIds.map((jid) => tryRemoveFromQueue(jid)))
          // CAS: only cancel jobs still live AND whose paid call has not gone out.
          // A worker can complete (and commit) a job, or send its call, in the
          // window between the SELECT above and this UPDATE: that row is not
          // flipped (a completed one keeps its terminal status and its output; a
          // sent one keeps running and keeps its hold, which its own settle charges).
          const { data: flippedRows } = await withUnsentFilters(
            supabase
              .from("jobs")
              .update({ status: "cancelled" })
              .in("id", jobIds)
              .in("status", ["pending", "queued", "processing"]),
            await videoRouteSchemaReady(),
          ).select(`id, ${UNSENT_FILTER_COLUMNS}`)
          // Only what WE flipped is refunded.
          const refundable = ((flippedRows ?? []) as Array<{ id: string }>).map((r) => r.id)
          // Its queued children leave their lanes again, now that they are
          // cancelled (a pickup between the removal and the flip could have
          // parked one once more). A processing child's lease is its worker's.
          await Promise.all(jobIds.map((jid) => withdrawFromLane(jid)))
          // A run left running (its task started in between) keeps its hold, which its own settle charges.
          if (refundable.length > 0) await refundReservedCreditsForJobs(refundable)
          invalidateBalanceCache(userId)
        }
      })().catch(() => {})
    }

    // A run still waiting to start (its run-lane or server-share wait, keyed by
    // the execution id) leaves its line now, whatever the mode: a never-claimed
    // `pending` row stopped or discarded never starts either. Harmless for a
    // run that is executing (only wait entries are dropped). Bounded, never throws.
    await withdrawFromLane(parsed.data.id)

    return { success: true }
  })

  // --- List executions for a workflow ---
  app.get("/v1/workflows/:id/executions", { config: { workflowScope: { workflowParam: "id" } } }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = workflowIdParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsParsed.error.issues[0]?.message ?? "Invalid workflow ID",
        },
      })
    }

    const queryParsed = listExecutionsQuery.safeParse(req.query)
    if (!queryParsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: queryParsed.error.issues[0]?.message ?? "Invalid query",
        },
      })
    }

    const { limit, cursor, status, source } = queryParsed.data
    const { id: workflowId } = paramsParsed.data

    // Resolve cursor timestamp (shared across both sources)
    let cursorTimestamp: string | undefined
    if (cursor) {
      // Try workflow_executions first, then jobs
      const { data: cursorExec } = await supabase
        .from("workflow_executions")
        .select("created_at")
        .eq("id", cursor)
        .single()

      if (cursorExec) {
        cursorTimestamp = cursorExec.created_at as string
      } else {
        const { data: cursorJob } = await supabase
          // trash-read: a cursor's position only; the listing below leaves the Trash out.
          .from("jobs")
          .select("created_at")
          .eq("id", cursor)
          .single()
        if (cursorJob) cursorTimestamp = cursorJob.created_at as string
      }
    }

    // --- Source 1: workflow_executions ---
    let execQuery = supabase
      .from("workflow_executions")
      // trigger_data: read for a schedule retry's "Retry n of m" only (executionRetryOf); never sent.
      .select("id, status, trigger_type, trigger_data, mcp_client, node_states, total_nodes, completed_nodes, failed_nodes, total_credits_used, error_message, started_at, completed_at, created_at")
      .eq("workflow_id", workflowId)
      .eq("user_id", req.userId)
      .order("created_at", { ascending: false })
      .limit(limit + 1)

    // Filter by status (comma-separated for multiple, e.g. "pending,running")
    const statusFilter = status ? status.split(",").map((s) => s.trim()).filter(Boolean) : []
    if (statusFilter.length === 1) {
      execQuery = execQuery.eq("status", statusFilter[0])
    } else if (statusFilter.length > 1) {
      execQuery = execQuery.in("status", statusFilter)
    }

    // source=editor: only return editor-triggered executions (exclude app_run, component, webhook, schedule)
    if (source === "editor") {
      execQuery = execQuery.eq("trigger_type", "manual").or("is_component_execution.is.null,is_component_execution.eq.false")
    }

    if (cursorTimestamp) {
      execQuery = execQuery.lt("created_at", cursorTimestamp)
    }

    // --- Source 2: standalone jobs (single-node runs with no execution record) ---
    // Also reads `lane_queued_at` (tolerantly: readWithLaneStamp), so a job
    // waiting for a slot says how long it has waited (jobToExecutionSummary's
    // `queued` sidecar). The stamp itself is never sent.
    const jobsRead = readWithLaneStamp("job", (stamp) => {
      let jobsQuery = supabase
        .from("jobs")
        .select(`id, node_id, status, progress, provider, mcp_client, input_data, credits, usage_log_id, error_message, started_at, completed_at, created_at${stamp}`)
        .eq("workflow_id", workflowId)
        .eq("user_id", req.userId)
        .is("workflow_execution_id", null)
        .is(TRASHED_JOB_COLUMN, null)
        // A child job is shown only through its parent (CHILD_JOB_COLUMN), as on
        // every job list: listed beside it, its charge would show twice (the
        // parent's row carries its run's charge, the steps' included).
        .is(CHILD_JOB_COLUMN, null)
        .order("created_at", { ascending: false })
        .limit(limit + 1)

      // source=editor: exclude MCP single-node jobs (they carry no canvas node_id
      // and have their own surface). app-runner / component / sub-workflow jobs
      // always carry a workflow_execution_id → already excluded by the `.is(null)`
      // above. Mirrors the exec query's editor-source filter (line ~780).
      if (source === "editor") {
        jobsQuery = jobsQuery.is("mcp_client", null)
      }

      // Map execution status filter to job statuses
      if (statusFilter.length > 0) {
        const jobStatuses = mapExecStatusesToJobStatuses(statusFilter)
        if (jobStatuses.length === 1) {
          jobsQuery = jobsQuery.eq("status", jobStatuses[0])
        } else if (jobStatuses.length > 1) {
          jobsQuery = jobsQuery.in("status", jobStatuses)
        }
      }

      if (cursorTimestamp) {
        jobsQuery = jobsQuery.lt("created_at", cursorTimestamp)
      }
      return jobsQuery
    })
    // The stamp makes the column list a union the client cannot type: the rows are the columns above.
    const [execResult, jobsResult] = (await Promise.all([execQuery, jobsRead])) as [Awaited<typeof execQuery>, { data: Array<Record<string, unknown> & { id: string; usage_log_id?: string | null; credits?: number | null }> | null; error: unknown }]

    if (execResult.error) {
      return sendInternalError(reply, req, execResult.error, "Failed to load executions")
    }

    // Merge both sources, sort by created_at desc, take limit + 1
    const isAdmin = req.userRole === "admin" || req.userRole === "super_admin"
    // The reader's runs of this one workflow: whether they can open it is asked
    // once, and only when a failed node carries provider words they could be shown.
    const execData = execResult.data ?? []
    const canRead = execData.some((row) => runStatesNeedReaderRelation(row.node_states, isAdmin))
      ? await readerCanOpenWorkflow(req.userId, workflowId)
      : true
    const execRows = execData.map((row) => toExecutionSummary(row, { isAdmin, canRead }))
    // Each standalone job as a run (its steps' charges included), in one read per table.
    // Without their input (decided 2026-11-17): a use-case run a workflow's own run started is
    // listed here too, beside that run whose total already holds it, so its steps are not
    // added to its row again — the row keeps the run's own figure, as it always did.
    const jobCredits = await runCreditsFor(withoutRunInputs(jobsResult.data ?? []), req.userId)
    // Their failure text as this reader reads it: one read for the page (lib/provider-words-readers.ts).
    const jobRows = (await jobsFailureTextFor(jobsResult.data ?? [], { isAdmin })).map((row) => jobToExecutionSummary(row, isAdmin, jobCredits))
    const merged = [...execRows, ...jobRows]
      .sort((a, b) => new Date(b.createdAt as string).getTime() - new Date(a.createdAt as string).getTime())

    const hasMore = merged.length > limit
    const items = hasMore ? merged.slice(0, limit) : merged

    return {
      data: items,
      nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id as string : undefined,
    }
  })

  // --- List all executions (global, across all workflows) ---
  app.get("/v1/executions", { config: { workflowScope: "handler" } }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const queryParsed = globalExecutionsQuery.safeParse(req.query)
    if (!queryParsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: queryParsed.error.issues[0]?.message ?? "Invalid query",
        },
      })
    }

    const { limit, cursor, status, viewAll } = queryParsed.data
    const isAdminViewAll = viewAll === "true"

    // A personal API key limited to some workflows lists only their runs, and
    // never the admin view below (an admin's key included).
    const limitedTo = limitedKeyWorkflows(req)
    if (limitedTo && isAdminViewAll) return refuseLimitedKey(reply)

    if (isAdminViewAll) {
      const isAdmin = await checkIsAdmin(req.userId)
      if (!isAdmin) {
        return reply.status(403).send({
          error: { code: "forbidden", message: "Admin access required" },
        })
      }
    }

    // Resolve cursor timestamp (check both tables)
    let cursorTimestamp: string | undefined
    if (cursor) {
      const { data: cursorExec } = await supabase
        .from("workflow_executions")
        .select("created_at")
        .eq("id", cursor)
        .single()
      if (cursorExec) {
        cursorTimestamp = cursorExec.created_at as string
      } else {
        const { data: cursorJob } = await supabase
          // trash-read: a cursor's position only; the listing below leaves the Trash out.
          .from("jobs")
          .select("created_at")
          .eq("id", cursor)
          .single()
        if (cursorJob) cursorTimestamp = cursorJob.created_at as string
      }
    }

    const statusFilter = status ? status.split(",").map((s) => s.trim()).filter(Boolean) : []

    // --- Source 1: workflow_executions ---
    let execQuery = supabase
      .from("workflow_executions")
      .select("id, workflow_id, user_id, status, trigger_type, trigger_data, mcp_client, node_states, total_nodes, completed_nodes, failed_nodes, total_credits_used, error_message, started_at, completed_at, created_at")
      .order("created_at", { ascending: false })
      .limit(limit + 1)

    if (!isAdminViewAll) {
      execQuery = execQuery.eq("user_id", req.userId)
    }
    // A use-case node's hidden run is shown through its wrapper job, never as a run of its own.
    execQuery = execQuery.neq("trigger_type", "use_case")
    if (limitedTo) execQuery = execQuery.in("workflow_id", [...limitedTo])

    if (statusFilter.length === 1) {
      execQuery = execQuery.eq("status", statusFilter[0])
    } else if (statusFilter.length > 1) {
      execQuery = execQuery.in("status", statusFilter)
    }

    if (cursorTimestamp) {
      execQuery = execQuery.lt("created_at", cursorTimestamp)
    }

    // --- Source 2: standalone jobs (single-node runs) ---
    // With the lane stamp, tolerantly (readWithLaneStamp), for the `queued`
    // sidecar of a job waiting for a slot; the stamp itself is never sent.
    const jobsRead = readWithLaneStamp("job", (stamp) => {
      let jobsQuery = supabase
        .from("jobs")
        .select(`id, node_id, workflow_id, user_id, status, progress, mcp_client, input_data, credits, usage_log_id, error_message, started_at, completed_at, created_at${stamp}`)
        .is("workflow_execution_id", null)
        .is(TRASHED_JOB_COLUMN, null)
        // As above: a child job is never listed beside its parent.
        .is(CHILD_JOB_COLUMN, null)
        .not("workflow_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(limit + 1)

      if (!isAdminViewAll) {
        jobsQuery = jobsQuery.eq("user_id", req.userId)
      }
      if (limitedTo) jobsQuery = jobsQuery.in("workflow_id", [...limitedTo])

      if (statusFilter.length > 0) {
        const jobStatuses = mapExecStatusesToJobStatuses(statusFilter)
        if (jobStatuses.length === 1) {
          jobsQuery = jobsQuery.eq("status", jobStatuses[0])
        } else if (jobStatuses.length > 1) {
          jobsQuery = jobsQuery.in("status", jobStatuses)
        }
      }

      if (cursorTimestamp) {
        jobsQuery = jobsQuery.lt("created_at", cursorTimestamp)
      }
      return jobsQuery
    })

    // The stamp makes the column list a union the client cannot type: the rows are the columns above.
    const [execResult, jobsResult] = (await Promise.all([execQuery, jobsRead])) as [Awaited<typeof execQuery>, { data: Array<Record<string, unknown> & { id: string; user_id: string; workflow_id: string; usage_log_id?: string | null; credits?: number | null }> | null; error: unknown }]

    if (execResult.error) {
      return sendInternalError(reply, req, execResult.error, "Failed to load executions")
    }

    // Merge both sources, sort by created_at desc, take limit + 1. The reader
    // is an admin when the admin view was asked for (checked above) or by the
    // role every job read takes: it decides whether the runs' states carry the
    // provider's words (lib/provider-words.ts).
    const readerIsAdmin = isAdminViewAll || req.userRole === "admin" || req.userRole === "super_admin"
    // Which of the runs' workflows the reader can open, each asked once, and
    // only for a run whose failed node carries provider words they could be shown.
    const execData = execResult.data ?? []
    const relationNeeded = (row: Record<string, unknown>) => runStatesNeedReaderRelation(row.node_states, readerIsAdmin)
    const openable = await workflowsReaderCanOpen(req.userId, execData.filter(relationNeeded).map((row) => row.workflow_id))
    const execRows = execData.map((row) => {
      const summary = toExecutionSummary(row, { isAdmin: readerIsAdmin, canRead: !relationNeeded(row) || openable.has(row.workflow_id as string) })
      return {
        ...summary,
        // Another person's run (the admin view) carries no task on its nodes where the deployment hides its
        // provider details (lib/provider-meta-shown.ts): its presence alone would tell the route a node took.
        nodeStates: nodeStatesRunMetaShownTo(summary.nodeStates, row.user_id, req.userId),
        workflowId: row.workflow_id,
        userId: row.user_id,
        _source: "exec" as const,
      }
    })
    // Each standalone job as a run (its steps' charges included), in one read per table.
    // As the workflow list above: the listed rows keep their own figure (withoutRunInputs).
    const jobCredits = await runCreditsFor(withoutRunInputs(jobsResult.data ?? []), [...new Set((jobsResult.data ?? []).map((row) => row.user_id as string))])
    // Their failure text as this reader reads it: one read for the page (lib/provider-words-readers.ts).
    const jobRows = (await jobsFailureTextFor(jobsResult.data ?? [], { isAdmin: readerIsAdmin })).map((row) => ({ ...jobToExecutionSummary(row, isAdminViewAll, jobCredits), workflowId: row.workflow_id, userId: row.user_id, _source: "job" as const }))
    const merged = [...execRows, ...jobRows]
      .sort((a, b) => new Date(b.createdAt as string).getTime() - new Date(a.createdAt as string).getTime())

    const hasMore = merged.length > limit
    const pageRows = hasMore ? merged.slice(0, limit) : merged

    // Enrich with workflow names + project IDs
    const workflowIds = [...new Set(pageRows.map((r) => r.workflowId as string).filter(Boolean))]
    const workflowMap = new Map<string, { name: string; projectId: string }>()
    if (workflowIds.length > 0) {
      // Enrichment only: the id set comes from rows the caller was already
      // authorized to see, so re-filtering here would be decoration.
      const { data: workflows } = await supabase
        // tenant-scope-ignore: enrichment over ids already authorized above.
        .from("workflows")
        .select("id, name, project_id")
        .in("id", workflowIds)
      for (const w of workflows ?? []) {
        workflowMap.set(w.id as string, {
          name: w.name as string,
          projectId: w.project_id as string,
        })
      }
    }

    // For admin view, fetch owner emails
    const emailMap = new Map<string, string>()
    if (isAdminViewAll) {
      const userIds = [...new Set(pageRows.map((r) => r.userId as string).filter(Boolean))]
      if (userIds.length > 0) {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("id, email")
          .in("id", userIds)
        for (const p of profiles ?? []) {
          emailMap.set(p.id as string, p.email as string)
        }
      }
    }

    const items = pageRows.map((row) => {
      const wf = workflowMap.get(row.workflowId as string)
      return {
        id: row.id,
        status: row.status,
        triggerType: row.triggerType,
        mcpClient: row.mcpClient,
        nodeStates: row.nodeStates,
        totalNodes: row.totalNodes,
        completedNodes: row.completedNodes,
        failedNodes: row.failedNodes,
        totalCreditsUsed: row.totalCreditsUsed,
        errorMessage: row.errorMessage,
        startedAt: row.startedAt,
        completedAt: row.completedAt,
        createdAt: row.createdAt,
        workflowId: row.workflowId,
        workflowName: wf?.name ?? null,
        projectId: wf?.projectId ?? null,
        ...(isAdminViewAll ? { ownerEmail: emailMap.get(row.userId as string) ?? null } : {}),
      }
    })

    return {
      data: items,
      nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id as string : undefined,
    }
  })
}

// ---------------------------------------------------------------------------
// Response formatters
// ---------------------------------------------------------------------------

/**
 * Strip the per-node-state `inputs` blob (resolved upstream inputs, kept only
 * for debugging) from a `node_states` map. The 2s/3s execution-status poll
 * (app-runner + editor live state) reads `node_states[].output` to render
 * live results but never reads `inputs`, so dropping it trims a large
 * payload from the hottest poll path without changing observable behavior.
 * `output` and every other field are preserved verbatim. Non-mutating —
 * returns a fresh map (and fresh per-node objects for any node that carried
 * an `inputs` field).
 */
function stripNodeStateInputs(nodeStates: unknown): unknown {
  if (!nodeStates || typeof nodeStates !== "object") return nodeStates
  const out: Record<string, unknown> = {}
  for (const [nodeId, state] of Object.entries(nodeStates as Record<string, unknown>)) {
    if (state && typeof state === "object" && "inputs" in (state as Record<string, unknown>)) {
      const { inputs: _inputs, ...rest } = state as Record<string, unknown>
      out[nodeId] = rest
    } else {
      out[nodeId] = state
    }
  }
  return out
}

/**
 * A schedule retry's place in its chain, for the run history's "Retry 2 of 3"
 * — read only off a `schedule` row, whose `trigger_data` is the platform's
 * own (a webhook body could post the same shape). Absent on every other run.
 */
function executionRetryOf(row: Record<string, unknown>): { attempt: number; maxAttempts: number; retryOf: string } | undefined {
  if (row.trigger_type !== "schedule") return undefined
  const stamp = retryStampOf(row.trigger_data)
  return stamp ? { attempt: stamp.attempt, maxAttempts: stamp.maxAttempts, retryOf: stamp.retryOf } : undefined
}

/**
 * A run as its reader reads it (GET /v1/workflow-executions/:id and the
 * stream's snapshots). A failed node's provider words (`errorDetail`) are the
 * reader's only when `reader` says so (lib/provider-words.ts): an admin, or a
 * reader who can open the run's workflow, where the deployment lets them.
 */
function toExecutionResponse(row: Record<string, unknown>, reader: ProviderWordsReader) {
  const retry = executionRetryOf(row)
  return {
    id: row.id,
    kind: "execution" as const,
    workflowId: row.workflow_id,
    userId: row.user_id,
    status: row.status,
    // How a completed run ended — derived here, never a column (execution-outcome.ts).
    outcome: executionOutcome(row.status, row.node_states as Record<string, { status?: unknown; skipReason?: unknown }> | null),
    triggerType: row.trigger_type,
    mcpClient: (row.mcp_client as string | null | undefined) ?? null,
    ...(retry ? { retry } : {}),
    // `triggerData` (top-level) is debug-only and not read by any poll
    // consumer (verified across frontend/backend), so it's omitted here to
    // trim the hot-path detail/poll response. The per-node `inputs` blobs are
    // also stripped — pollers read `node_states[].output`, never `inputs`.
    nodeStates: runStatesProviderWords(stripNodeStateInputs(row.node_states), reader),
    // What a continue-from-failed of this run sent no nodeIds considers,
    // besides what it left unfinished (lib/continue-from-failed-lineage.ts):
    // the editor predicts the server's set by it. null: every node.
    nodeScope: nodeScopeOfRow(row),
    totalNodes: row.total_nodes,
    completedNodes: row.completed_nodes,
    failedNodes: row.failed_nodes,
    totalCreditsUsed: row.total_credits_used,
    errorMessage: runErrorShown(row.error_message),
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * A run's saved failure sentence as a run read serves it: without the
 * provider's names where the deployment hides them (lib/provider-names.ts),
 * to every reader alike. Anything that is not text is served as it is.
 */
function runErrorShown(value: unknown): unknown {
  return typeof value === "string" ? withoutProviderNames(value) : value
}

/**
 * A run as a list row (GET /v1/workflows/:id/executions, GET /v1/executions).
 * `reader` as on `toExecutionResponse`; absent reads as a reader who may not
 * read the provider's words (the side that withholds them).
 */
export function toExecutionSummary(row: Record<string, unknown>, reader: ProviderWordsReader = { isAdmin: false, canRead: false }) {
  const retry = executionRetryOf(row)
  return {
    id: row.id,
    kind: "execution" as const,
    status: row.status,
    outcome: executionOutcome(row.status, row.node_states as Record<string, { status?: unknown; skipReason?: unknown }> | null),
    triggerType: row.trigger_type,
    mcpClient: (row.mcp_client as string | null | undefined) ?? null,
    ...(retry ? { retry } : {}),
    // Strip the per-node `inputs` blob (resolved upstream inputs — large,
    // debug-only) exactly as toExecutionResponse does. The list row + node-info
    // modal render status/type/timing/error/output, never `inputs`, so this
    // trims the paginated (and polled) list payload without changing the UI.
    // Full node_states (incl. inputs) remain on GET /v1/workflow-executions/:id.
    nodeStates: runStatesProviderWords(stripNodeStateInputs(row.node_states), reader),
    totalNodes: row.total_nodes,
    completedNodes: row.completed_nodes,
    failedNodes: row.failed_nodes,
    totalCreditsUsed: row.total_credits_used,
    errorMessage: runErrorShown(row.error_message),
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  }
}

// ---------------------------------------------------------------------------
// Standalone job → execution summary (for single-node runs)
// ---------------------------------------------------------------------------

const JOB_STATUS_MAP: Record<string, string> = {
  processing: "running",
  pending: "pending",
  queued: "pending",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  // A job parked by the result gate keeps its OWN name — deliberately NOT
  // mapped onto "running". This map also backs the public
  // `GET /v1/workflows/:id/executions` and `jobToExecutionResponse`, and this
  // same branch exposes `pending_review` through the SDK and the CLI; calling a
  // held job "running" here would put the two halves of one API at odds.
  // The canvas branches on the `awaitingReview` sidecar below instead (D15: no
  // new execution-status member). Spelled out rather than left to the
  // `?? row.status` passthrough so the mapping is a stated fact with a test.
  pending_review: "pending_review",
}

/**
 * The `queued` sidecar of a job waiting for a slot: `waitedSeconds`, whole
 * seconds since its lane stamp, when the stamp is readable (else left out).
 */
function queuedSidecar(laneQueuedAt: unknown, now: number = Date.now()): { queued: true; waitedSeconds?: number } {
  const at = typeof laneQueuedAt === "string" ? Date.parse(laneQueuedAt) : Number.NaN
  return Number.isFinite(at) ? { queued: true, waitedSeconds: Math.max(0, Math.floor((now - at) / 1000)) } : { queued: true }
}

/** Job statuses the canvas treats as IN FLIGHT — a hold is a pending human
 *  decision with credits still reserved, not a terminal state. */
const HELD_JOB_STATUS = "pending_review"

/**
 * The `provider` column as a job's label of last resort (a job whose input
 * names no node type): a wrapper's marker always, the name of what served the
 * job only where the deployment shows it (lib/provider-details.ts).
 */
function providerColumnLabel(provider: string | undefined): string | undefined {
  return providerDetailsHidden() && !isWrapperJobProvider(provider) ? undefined : provider
}

/**
 * A standalone job as an execution-history row. Its credits are what the run
 * was charged once settled — its steps (child jobs) included, read through the
 * one run loader (`credits` from `runCreditsFor`) — and the run's hold until
 * then.
 */
export function jobToExecutionSummary(row: Record<string, unknown>, isAdmin = false, credits?: RunCredits) {
  const inputData = (row.input_data ?? {}) as Record<string, unknown>
  // A trend run's failure text is replaced for a non-admin, as on every job read
  // (`sanitizeJobForPublic`): also for an admin where the deployment hides its
  // provider details (lib/provider-details.ts).
  const error = trendRunErrorText(row.error_message as string | null | undefined, row.input_data, adminSeesProviderDetails(isAdmin))
  const provider = row.provider as string | undefined
  // Component jobs: show the component name as the node type label
  const jobType = provider === "component"
    ? (inputData.componentName as string) ?? "Component"
    : (inputData.type as string) ?? (providerColumnLabel(provider) ?? "unknown")
  const mappedStatus = JOB_STATUS_MAP[row.status as string] ?? (row.status as string)
  const mcpClient = (row.mcp_client as string | null | undefined) ?? null
  // Key the (single-entry) nodeStates map by the CANVAS node id when the job
  // carries one (editor single-node Run → jobs.node_id, Gap 3) so the editor's
  // applyBackendExecutionState — which looks up `nodeStates[node.id]` — can
  // re-hydrate the running node after a page reload. Falls back to the job id
  // for jobs with no node_id (SDK / pre-migration rows).
  const nodeId = (row.node_id as string | null | undefined) ?? null
  const stateKey = nodeId ?? (row.id as string)
  // The run's charge once settled; until then its hold (the steps' included).
  const figures = credits ? runCreditsOf(row.id as string, credits) : null
  const creditsShown = creditsChargedOf(row.id as string, credits ?? EMPTY_RUN_CREDITS) ?? figures?.held ?? ((row.credits ?? 0) as number)

  return {
    id: row.id,
    // A single-node job listed beside the runs — never an orchestrator run the
    // canvas could follow, whatever lane started it (an MCP client's one-node
    // job says "mcp" below, like a run would).
    kind: "job" as const,
    status: mappedStatus,
    // Single-node jobs triggered via MCP show the "via Claude/Cursor/..." badge
    triggerType: mcpClient ? "mcp" : "single-node",
    mcpClient,
    nodeStates: {
      [stateKey]: {
        status: mappedStatus,
        nodeType: jobType,
        nodeId,
        jobId: row.id,
        progress: (row.progress as number | null | undefined) ?? 0,
        creditsUsed: creditsShown,
        error,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        // Sidecar, exactly as the orchestrator writes it on `node_states`
        // (workflow-engine/types.ts `NodeExecutionState.awaitingReview`), so
        // the editor's restore can branch on a boolean instead of sniffing a
        // raw status string. Present only when true — mirrors the
        // orchestrator worker, which DELETES the key on the false edge.
        ...(row.status === HELD_JOB_STATUS ? { awaitingReview: true } : {}),
        // A job waiting for a free concurrency slot reads as "pending" above
        // (the API's word for it); this sidecar tells the editor's reload
        // restore it is waiting in line, not stuck, and — when the read has the
        // row's lane stamp (`lane_queued_at`, the clock the server's own queue
        // timeout runs from) — for how long, so the restore credits exactly
        // that. Present only on a queued row.
        ...(isWaitingRow("job", row) ? queuedSidecar(row.lane_queued_at) : {}),
      },
    },
    totalNodes: 1,
    completedNodes: mappedStatus === "completed" ? 1 : 0,
    failedNodes: mappedStatus === "failed" ? 1 : 0,
    totalCreditsUsed: mappedStatus === "completed" ? creditsShown : 0,
    errorMessage: error,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  }
}

function jobToExecutionResponse(row: Record<string, unknown>, isAdmin: boolean, credits: RunCredits) {
  const summary = jobToExecutionSummary(row, isAdmin, credits)
  // A standalone job's input, through the redaction every job read applies:
  // its server-only top-level `__` keys (a trend run's hidden inputs) and
  // `unscoredUrl` never reach the caller; a non-admin also never reads the
  // orchestrator's bookkeeping or the model fields (`provider`,
  // `resolvedModel`) — the same keys `sanitizeJobForPublic` drops, for an admin
  // too where the deployment hides its provider details. Shared by the JSON and
  // SSE paths.
  const inputData = redactPrivateJobData({ input_data: row.input_data }).input_data
  return {
    ...summary,
    workflowId: row.workflow_id,
    userId: row.user_id,
    triggerData: adminSeesProviderDetails(isAdmin) ? inputData : nonAdminJobInputData(inputData),
    // `jobs` has no updated_at: its last transition is the closest stamp.
    updatedAt: row.completed_at ?? row.started_at ?? row.created_at,
  }
}

function mapExecStatusesToJobStatuses(execStatuses: string[]): string[] {
  const jobStatuses: string[] = []
  for (const s of execStatuses) {
    switch (s) {
      case "running":
        // A HELD job (result gate → `pending_review`) is in flight: credits are
        // reserved and a reviewer decision is pending. The editor's load path
        // asks for `pending,running,stopping` and re-hydrates whatever comes
        // back; without `pending_review` here the held job is invisible to the
        // reload, so the node paints idle with no overlay and no poll — and the
        // user re-runs it into a SECOND reservation.
        jobStatuses.push("processing", HELD_JOB_STATUS)
        break
      case HELD_JOB_STATUS:
        // Asking for held jobs explicitly (admin/review surfaces) answers with
        // exactly those, rather than falling through to "no matching status"
        // and silently returning the whole unfiltered page.
        jobStatuses.push(HELD_JOB_STATUS)
        break
      case "pending":
        jobStatuses.push("pending", "queued")
        break
      case "completed":
        jobStatuses.push("completed")
        break
      case "failed":
        jobStatuses.push("failed")
        break
      case "cancelled":
        jobStatuses.push("cancelled")
        break
      default:
        // No matching job status for stopping, timed_out, etc.
        break
    }
  }
  return jobStatuses
}
