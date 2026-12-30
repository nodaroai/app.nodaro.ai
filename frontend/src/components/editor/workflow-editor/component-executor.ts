import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { executeComponent as executeComponentApi, getJobStatusLean, cancelJob } from "@/lib/api"
import {
  mergeExposedSettings,
  applyHandleInputOverride,
  isHandleInputWired,
  type ComponentMetadata
} from "@nodaro/shared/apps"
import type { WorkflowNode, GeneratedResult } from "@/types/nodes"
import { isNodeOf } from "@/lib/workflow-node"
import type { ExecutionContext } from "./types"
import { promptCreditsShortfall } from "./credits-shortfall"
import { updateQueueInfoIfChanged } from "./node-queue-info"
import type { FrontendResolvedInputs } from "./node-input-resolver"
import { shouldAbandonNode } from "./abandon-guard"
import { RUN_START_RESET } from "./poll-job"
import { clearJobConnectionLost, jobGoneMessage, shouldStopPolling } from "./poll-connection"
import { ComponentWaitDeadline } from "./component-wait"
import { QueuedPollClock } from "@/lib/queued-poll-clock"
import { tx } from "@/lib/i18n"
import { offerNodeWalletStep } from "./node-wallet-offer"
import { executionErrorText } from "@/lib/execution-error-text"
import { caughtErrorWords, failedJobError } from "@/lib/failed-job-error"

const POLL_INTERVAL_MS = 2_500

/**
 * Execute a component node via POST /v1/component/execute.
 * Creates a wrapper job (black box) and polls it to completion. `runId` names
 * the editor run it is part of (a list batch), so a deployment wallet's step is
 * offered once for that run (`offerNodeWalletStep`).
 */
export async function executeComponent(
  node: WorkflowNode,
  inputs: FrontendResolvedInputs,
  ctx: ExecutionContext,
  runId?: string,
  /** Whether a list makes this run: every input then has its own value, or none. */
  hasRow = false,
): Promise<string> {
  const { updateNodeData } = useWorkflowStore.getState()
  const data = isNodeOf(node, "component") ? node.data : undefined

  if (!data?.appSlug) {
    updateNodeData(node.id, { executionStatus: "failed", errorMessage: "Component not configured — no appSlug" })
    throw new Error("Component not configured — no appSlug")
  }

  const metadata = data.componentMetadata as ComponentMetadata | undefined
  if (!metadata) {
    updateNodeData(node.id, { executionStatus: "failed", errorMessage: "Component metadata missing" })
    throw new Error("Component metadata missing")
  }

  const exposedSettings = (data.exposedSettings as Record<string, unknown>) ?? {}

  // Build inputOverrides from resolved upstream inputs (handle-aware).
  // applyHandleInputOverride routes compound handles (`nodeId::portId`) into
  // the sub-workflow-input node's __injectedPortValues slot; plain handles
  // land on `inputOverrides[nodeId][fieldKey]` as before.
  const inputOverrides: Record<string, Record<string, unknown>> = {}

  for (const handle of metadata.inputs) {
    const wired = inputs.componentInputMap?.[handle.id]
    // In a run of a list an input takes its own wire or, below, the panel's value, never another input's.
    const value = hasRow ? wired : wired ??
      inputs[handle.fieldKey as keyof FrontendResolvedInputs] ??
      (handle.type === "image" ? inputs.imageUrl : undefined) ??
      (handle.type === "video" ? inputs.videoUrl : undefined) ??
      (handle.type === "audio" ? inputs.audioUrl : undefined) ??
      (handle.type === "text" ? inputs.prompt : undefined)

    if (value !== undefined) {
      applyHandleInputOverride(inputOverrides, handle, value)
    }
  }

  // Pick up config-panel input values (stored in exposedSettings as "nodeId:fieldKey")
  // for input handles that weren't supplied by wired connections above.
  for (const handle of metadata.inputs) {
    if (isHandleInputWired(inputOverrides, handle)) continue
    const settingKey = `${handle.id}:${handle.fieldKey}`
    const settingVal = exposedSettings[settingKey]
    if (settingVal !== undefined && settingVal !== "") {
      applyHandleInputOverride(inputOverrides, handle, settingVal)
    }
  }

  const merged = mergeExposedSettings(inputOverrides, exposedSettings, metadata)

  // Mark running — keep previous results for history
  updateNodeData(node.id, {
    ...RUN_START_RESET,
  })

  // Hoisted so the catch block can honor the abandon guard (the job id isn't
  // known until the create call resolves; undefined before then).
  let createdJobId: string | undefined

  try {
    // Get current workflow ID for job tagging
    const workflowId = useWorkflowStore.getState().workflowId

    const { jobId } = await executeComponentApi({
      appSlug: data.appSlug,
      inputOverrides: merged,
      pinnedVersion: data.pinnedVersion || undefined,
      workflowId: workflowId || undefined,
    })
    createdJobId = jobId

    if (ctx.signal?.aborted) {
      // Run discarded/aborted while the create-job request was in flight. Don't
      // re-attach currentJobId or start polling — that would defeat the discard
      // and paint the result over the existing one. Cancel phase-aware (pre-call
      // cancels+refunds; in-flight finishes → My Library), then bail. This is an
      // async function → return "" (mirrors the shouldAbandonNode abandon-branch
      // below; returning without throwing skips the catch-block failure write).
      cancelJob(jobId).catch(() => {})
      return ""
    }

    // Store job ID so cancel + resume-after-refresh can find it
    updateNodeData(node.id, { currentJobId: jobId })

    // Poll wrapper job — for 30 minutes, or as long as the server allows when
    // the run renders something long inside (ComponentWaitDeadline). The time
    // the wrapper job is seen waiting for a free slot (`queued`) does not count.
    const startTime = Date.now()
    const deadline = new ComponentWaitDeadline(jobId)
    const queued = new QueuedPollClock(startTime)
    let lastProgress = -1
    let pollFailures = 0

    while (!(await deadline.reached(queued.countedMs(startTime)))) {
      if (ctx.isWorkflowStale()) throw new Error("Workflow changed during execution")

      // A check that cannot reach the server is not the component failing: it
      // used to be, on the FIRST network blip. The shared rule ends the wait
      // only for a job the server says is gone (poll-connection.ts).
      let job: Awaited<ReturnType<typeof getJobStatusLean>>
      try {
        job = await getJobStatusLean(jobId)
      } catch (err) {
        queued.observe(undefined)
        pollFailures++
        if (shouldStopPolling(err, pollFailures, { nodeId: node.id, jobId })) {
          throw new Error(jobGoneMessage(), { cause: err })
        }
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
        continue
      }
      pollFailures = 0
      queued.observe(job.status)
      // The queue badge, as getJobStatusLeanForNode keeps it for the other loops.
      updateQueueInfoIfChanged(node.id, jobId, job, useWorkflowStore.getState())
      clearJobConnectionLost({ nodeId: node.id, jobId })

      if (
        (job.status === "completed" || job.status === "failed") &&
        shouldAbandonNode(node.id, jobId)
      ) {
        // Run discarded/replaced — the job still lands in My Library, but we
        // must not write its result/error onto the canvas. Bail without
        // touching node data (returning early skips the catch-block failure
        // write too, since we don't throw).
        return ""
      }

      if (job.status === "completed") {
        const outputData = (job.output_data ?? {}) as Record<string, string>
        const outputResults: Record<string, string> = {}

        for (const handle of metadata.outputs) {
          if (outputData[handle.id]) {
            outputResults[handle.id] = outputData[handle.id]
          }
        }

        // Prepend new result to history (like generate-image)
        const firstOutput = Object.values(outputResults)[0]
        const existingResults = (data.generatedResults ?? []) as GeneratedResult[]
        const newResults = firstOutput
          ? [{ url: firstOutput, timestamp: new Date().toISOString(), jobId }, ...existingResults]
          : existingResults

        updateNodeData(node.id, {
          executionStatus: "completed",
          outputResults,
          generatedResults: newResults,
          activeResultIndex: 0,
          currentJobId: undefined,
          currentJobProgress: 100,
        })

        return firstOutput ?? ""
      }

      if (job.status === "failed") {
        // A step a deployment's wallet declined: the error carries the job's hint, which the catch's
        // offer (offerNodeWalletStep) and the node's strip tell; its message is the job's own.
        throw failedJobError(executionErrorText(job.error_message) ?? "Component execution failed", job)
      }

      // A wrapper job parked in `pending_review` is waiting on a HUMAN, and a
      // review routinely outlives this wait. Break out now and say
      // so, instead of burning the budget and then reporting a timeout that
      // never happened. (Freezing the budget for the held interval — so the
      // component simply resumes on approve — is deferred with the rest of the
      // orchestrator clock work; spec §17.10.)
      if (job.status === "pending_review") {
        throw new Error(tx("run.jobAwaitingReview", { label: data.appSlug ?? "Component" }))
      }

      // Update progress from job progress field
      const progress = typeof job.progress === "number" ? job.progress : 0
      if (progress !== lastProgress) {
        updateNodeData(node.id, { currentJobProgress: progress })
        lastProgress = progress
      }

      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
    }

    throw new Error("Component execution timed out")
  } catch (err) {
    if (createdJobId !== undefined && shouldAbandonNode(node.id, createdJobId)) {
      // Run discarded/replaced — don't write a failure onto the canvas. The
      // wrapper job still completes into My Library.
      return ""
    }
    updateNodeData(node.id, {
      executionStatus: "failed",
      errorMessage: err instanceof Error ? err.message : "Unknown error",
      ...caughtErrorWords(err),
      currentJobId: undefined,
      currentJobProgress: undefined,
      jobConnectionLost: undefined,
    })
    // A start refused for a credits shortfall opens the not-enough-credits dialog.
    promptCreditsShortfall(err, ctx)
    // A deployment's wallet that declined it (or a step of its run) with a next step: offered here,
    // the one toast a component's failure makes.
    offerNodeWalletStep(node, err, runId)
    throw err
  }
}
