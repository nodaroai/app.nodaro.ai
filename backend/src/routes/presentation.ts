// @registry-enumerates prices the run by estimateWorkflowCreditsDetailed over whatever node types the workflow holds
import { executionOutcome } from "@nodaro/shared/workflow"
/**
 * Presentation mode routes.
 * POST   /v1/workflows/:id/share     — Generate share token, enable presentation
 * DELETE /v1/workflows/:id/share     — Revoke share token, disable presentation
 * GET    /v1/present/:token          — Get sanitized workflow by share token
 * POST   /v1/present/:token/run      — Run workflow with input overrides (viewer pays)
 * GET    /v1/present/:token/status/:execId — Poll execution status
 */

import crypto from "node:crypto"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { stripStudioTakeVoiceRecords } from "@nodaro/shared/pipeline"
import { supabase } from "../lib/supabase.js"
import { getRuntimeEnv } from "../lib/runtime-env.js"
import { sendInternalError } from "../lib/http-errors.js"
import { orchestrationQueue } from "../lib/orchestration-queue.js"
import { enqueueExecution } from "../lib/enqueue-execution.js"
import { describeLockedOverrides, findLockedOverrides } from "../lib/input-override-lock.js"
import { findUnitFieldOverrideRefusals, unitFieldOverrideErrorBody } from "../lib/exposed-unit-field-check.js"
import { sendCredentialUnbound, unboundCredentialUsesFor } from "../lib/credential-gate.js"
import { personalPayer, shouldRefuseDegradedRun } from "../lib/billing-context.js"
import { billingPairColumns } from "../lib/insert-job.js"
import { previewReviewRefusal } from "../lib/preview-review-gate.js"
import type { WorkflowExecutionJob } from "../services/workflow-engine/types.js"
import { importViaOf } from "../lib/import-via.js"
import { ACTIVE_EXECUTION_STATUSES } from "../lib/request-helpers.js"
import { estimateWorkflowCreditsDetailed, type EstimateNode, type EstimateEdge } from "../ee/billing/credits.js"
import { existingDraftsFor } from "../ee/billing/existing-drafts-option.js"
import { refuseIfRunUnpriced } from "../lib/llm-unpriced-refusal.js"
import { describeEstimate } from "../lib/estimate-refusal.js"
import { usecaseViewerEstimateFor } from "../lib/use-case/inner-availability.js"
import { exposedTextCaps, exposedVideoLinkNodeIds } from "../lib/exposed-text-caps.js"
import { ugcPublishedGraph } from "../lib/ugc-composed-graph.js"
import { resolveCanvasResultIds } from "../lib/canvas-result-ids.js"
import { UGC_APP_PHOTO_REQUIRED, ugcRunMissesPhoto } from "../lib/ugc-app-run.js"
import { cloneRunRefusal } from "../lib/clone-app-run.js"
import { runStatesNeedReaderRelation, runStatesProviderWords, savedNodesProviderWords } from "../lib/provider-words.js"
import { readerCreatedWorkflow } from "../lib/provider-words-readers.js"
import { withoutProviderNames } from "../lib/provider-names.js"

const workflowIdParams = z.object({
  id: z.string().uuid(),
})

const shareTokenParams = z.object({
  token: z.string().min(1),
})

const statusParams = z.object({
  token: z.string().min(1),
  execId: z.string().uuid(),
})

const runBody = z.object({
  inputOverrides: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  runTarget: z.enum(["workflow", "sub-workflow", "route"]).optional(),
  subWorkflowNodeId: z.string().optional(),
  selectedRouteId: z.string().optional(),
})

/** A wire as the UGC strip and the photo check read it. */
type UgcStripEdge = { source?: string; target?: string; sourceHandle?: string | null; targetHandle?: string | null }

/**
 * Public presentation links — deliberately OUTSIDE the workflow access rule.
 *
 * Two halves, both left as they are on purpose when the by-id workflow routes
 * moved onto `workflowAccess`, and both easy to mistake for something that was
 * forgotten:
 *
 * 1. **The `share_token` reads** (`GET /v1/present/:token`, `POST
 *    /v1/present/:token/run`) load a workflow with the service-role client and
 *    no access check at all. That is what a share link IS: it is read by
 *    someone who is not signed in and has no access level to consult. The
 *    unguessable token is the credential. Converting these to `workflowAccess`
 *    would break every public share link in the product.
 *
 * 2. **The owner-side `POST`/`DELETE /v1/workflows/:id/share`** stay
 *    creator-only. Enabling a public link is a disclosure decision, not an
 *    edit — the same class of lever as `visibility` — and the row policy that
 *    governs it in the browser (`check_workflows_update_allowed`, migration
 *    338) pins `share_token` and `is_presentation_enabled` to the creator or a
 *    workspace admin. Widening these routes to `edit` would make the API
 *    strictly more permissive than the database underneath it. Creator-only is
 *    narrower than both and therefore safe; adding the workspace-admin half is
 *    a deliberate decision to take with the visibility rule, not a side effect
 *    of a scoping pass.
 */
export async function presentationRoutes(app: FastifyInstance) {
  // --- Enable sharing (generate token) ---
  app.post("/v1/workflows/:id/share", async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = workflowIdParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid workflow ID" },
      })
    }

    const { id: workflowId } = parsed.data

    // Verify ownership
    const { data: workflow, error: wfError } = await supabase
      .from("workflows")
      .select("id, user_id, share_token, nodes, edges")
      .eq("id", workflowId)
      .eq("user_id", req.userId)
      .single()

    if (wfError || !workflow) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Workflow not found" },
      })
    }

    // Share-for-run lets viewers run the LIVE graph: a Webhook Output that
    // sends with a stored credential must be locked to its address first
    // (plan D3). Checked before the existing-token shortcut too — the
    // credential may have been attached after the workflow was first shared.
    const unboundUses = await unboundCredentialUsesFor(
      workflow.nodes as Array<{ id: string; type?: string; data?: Record<string, unknown> }> | null,
      req.userId,
      workflow.edges as Array<{ target?: unknown; targetHandle?: unknown }> | null,
    )
    if (unboundUses.length > 0) return sendCredentialUnbound(reply, unboundUses)

    // If already shared, return existing token
    if (workflow.share_token) {
      return reply.send({
        shareToken: workflow.share_token,
        isPresentation: true,
      })
    }

    // Generate new 32-byte hex token
    const shareToken = crypto.randomBytes(32).toString("hex")

    const { error: updateError } = await supabase
      .from("workflows")
      .update({
        share_token: shareToken,
        is_presentation_enabled: true,
      })
      .eq("id", workflowId)
      .eq("user_id", req.userId)

    if (updateError) {
      return sendInternalError(reply, req, updateError, "Failed to enable sharing")
    }

    return reply.send({
      shareToken,
      isPresentation: true,
    })
  })

  // --- Disable sharing (revoke token) ---
  app.delete("/v1/workflows/:id/share", async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = workflowIdParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid workflow ID" },
      })
    }

    const { id: workflowId } = parsed.data

    const { error: updateError } = await supabase
      .from("workflows")
      .update({
        share_token: null,
        is_presentation_enabled: false,
      })
      .eq("id", workflowId)
      .eq("user_id", req.userId)

    if (updateError) {
      return sendInternalError(reply, req, updateError, "Failed to disable sharing")
    }

    return reply.send({ success: true })
  })

  // --- Get shared workflow (public — auth optional for isOwner check) ---
  app.get("/v1/present/:token", async (req, reply) => {
    const parsed = shareTokenParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid share token" },
      })
    }

    const { token } = parsed.data

    // Use service-role supabase to bypass RLS (share_token lookup)
    const { data: workflow, error: wfError } = await supabase
      .from("workflows")
      // workspace_id is LOAD-BEARING for the P14 degraded-refusal below —
      // removing it from this list silently restores a fail-open path.
      .select("id, name, nodes, edges, settings, user_id, workspace_id, is_presentation_enabled")
      .eq("share_token", token)
      .eq("is_presentation_enabled", true)
      .single()

    if (wfError || !workflow) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Shared workflow not found" },
      })
    }

    // isOwner only if user is authenticated and owns the workflow
    const isOwner = !!req.userId && workflow.user_id === req.userId

    // Saved result ids resolved by the owner's jobs (canvas-result-ids.ts), so
    // a viewer's output cards label an older Preview render as the editor does.
    const nodes = await resolveCanvasResultIds(workflow.nodes, workflow.user_id, { settings: workflow.settings })

    // Anyone but the owner receives the graph through the one funnel (ugc-composed-graph.ts), as a
    // published app's runner does: every UGC node, everything made from the video, and every value
    // that can flow into a UGC Creator's photo input — read with the sub-workflows it references —
    // empty: never the author's photo or renders. That is the graph a viewer's run executes (the
    // run below marks it), so it is the graph priced here too.
    const shown = isOwner
      ? ((nodes ?? []) as EstimateNode[])
      : (await ugcPublishedGraph((nodes ?? []) as EstimateNode[], (workflow.edges ?? []) as UgcStripEdge[], workflow.user_id)).nodes

    // Estimate credit cost from executable nodes. This describes the app
    // BEFORE its user types, so an exposed speech text is priced at its input's
    // character limit (or the model's cap), never the author's placeholder.
    const wfEstimateEdges = (workflow.edges ?? []) as EstimateEdge[]
    // An estimate's refusal — a metered LLM model with no price (R51), a routed video node its route cannot
    // take — never fails the page: its cost is omitted and `estimatedCostUnpriced` says why, in the run's own
    // words (lib/estimate-refusal.ts); the run is what is refused (POST …/run).
    const { estimate, unpriced: estimatedCostUnpriced } = await describeEstimate(
      async () =>
        estimateWorkflowCreditsDetailed(shown, wfEstimateEdges, {
          speechTextCaps: exposedTextCaps(workflow.settings as Record<string, unknown> | null, shown),
          // A use-case node is priced on the recordings and framing source the viewer's run reads (decided 2026-10-19/20).
          ...(await usecaseViewerEstimateFor(shown, req.userId)),
          // A finalize of a Seedance draft the viewer already has: its exact price; an anonymous viewer has none (decided 2026-11-13).
          ...existingDraftsFor(req.userId),
        }),
      "GET /v1/present/:token",
    )

    // Extract presentation settings from workflow settings
    const settings = (workflow.settings ?? {}) as Record<string, unknown>
    const presentationSettings = settings.presentationSettings as { runTarget: string; subWorkflowNodeId?: string } | undefined

    // The provider's words the creator's editor saved with a failed result are
    // the creator's: the page carries them for the creator (and an admin) only,
    // where the deployment lets them (lib/provider-words.ts, decided 2026-11-11).
    const pageReader = { isAdmin: req.userRole === "admin" || req.userRole === "super_admin", canRead: isOwner }

    return reply.send({
      workflowId: workflow.id,
      name: workflow.name,
      // A take's voice record is the owner's (studio ruling T42); so are a UGC video's runs and photo.
      nodes: savedNodesProviderWords(isOwner ? nodes : stripStudioTakeVoiceRecords(shown), pageReader),
      edges: workflow.edges,
      isOwner,
      ...(estimate ? { estimatedCost: estimate.credits } : {}),
      // A metered LLM line makes the figure an estimate (`≈`, spec §8.5); present only then.
      ...(estimate?.estimate ? { estimatedCostIsEstimate: true } : {}),
      ...(estimatedCostUnpriced ? { estimatedCostUnpriced } : {}),
      presentationSettings: presentationSettings ?? { runTarget: "workflow" },
    })
  })

  // --- Run shared workflow (viewer pays) ---
  app.post("/v1/present/:token/run", async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = shareTokenParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid share token" },
      })
    }

    const bodyParsed = runBody.safeParse(req.body ?? {})
    if (!bodyParsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid request body" },
      })
    }

    const { token } = paramsParsed.data
    const { inputOverrides, runTarget, subWorkflowNodeId, selectedRouteId } = bodyParsed.data

    // Look up workflow by share token
    const { data: workflow, error: wfError } = await supabase
      .from("workflows")
      .select("id, user_id, nodes, edges, settings, is_presentation_enabled")
      .eq("share_token", token)
      .eq("is_presentation_enabled", true)
      .single()

    if (wfError || !workflow) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Shared workflow not found" },
      })
    }

    // The viewer runs the owner's LIVE graph with the viewer's override map;
    // it may not re-point an outbound node (issue #1555). The orchestrator's
    // merge refuses too.
    const lockedOverrides = findLockedOverrides(
      (workflow.nodes as ReadonlyArray<{ id: string; type?: string }> | null) ?? [],
      inputOverrides,
      // Only a Video URL node the presentation exposes may be pointed at the viewer's link.
      exposedVideoLinkNodeIds(
        workflow.settings as Record<string, unknown> | null,
        workflow.nodes as ReadonlyArray<{ id?: string; type?: string }> | null,
      ),
    )
    if (lockedOverrides.length > 0) {
      return reply.status(400).send({
        error: { code: "locked_field", message: describeLockedOverrides(lockedOverrides) },
      })
    }
    // A node unit's app fields (unit.json appFields) take only the values they declare, on any key this
    // request sets, exposed or not (lib/exposed-unit-field-check.ts); the orchestrator's merge refuses too.
    const unitRefusals = findUnitFieldOverrideRefusals((workflow.nodes as ReadonlyArray<{ id: string; type?: string }> | null) ?? [], inputOverrides)
    if (unitRefusals.length > 0) return reply.status(400).send({ error: unitFieldOverrideErrorBody(unitRefusals) })

    // Enforce read-only for non-owners
    const wfSettings = (workflow.settings ?? {}) as Record<string, unknown>
    const presSettings = wfSettings.presentationSettings as { shareReadOnly?: boolean } | undefined
    if (presSettings?.shareReadOnly && workflow.user_id !== req.userId) {
      return reply.status(403).send({
        error: { code: "read_only", message: "This shared workflow is in read-only mode" },
      })
    }

    // Check for already-running execution by this viewer
    const { data: activeExec } = await supabase
      .from("workflow_executions")
      .select("id")
      .eq("workflow_id", workflow.id)
      .eq("user_id", req.userId)
      .in("status", ACTIVE_EXECUTION_STATUSES as unknown as string[])
      .limit(1)

    if (activeExec && activeExec.length > 0) {
      return reply.status(409).send({
        error: {
          code: "already_running",
          message: "You already have an active execution for this workflow",
        },
        executionId: activeExec[0].id,
      })
    }

    // P14: a DEGRADED resolve on WORKSPACE-HOMED work refuses rather than
    // billing the viewer's pocket for class work. Retryable. The home comes
    // off the row this route already loaded — no second query, no probe to
    // fail open.
    if (req.billingContext && shouldRefuseDegradedRun(req.billingContext, (workflow as { workspace_id?: string | null }).workspace_id)) {
      return reply.status(503).send({
        error: { code: "billing_unavailable", message: "Billing is temporarily unavailable for workspace runs. Try again shortly." },
      })
    }
    // Compute nodeIds if targeting a specific sub-workflow node
    let nodeIds: string[] | undefined
    if (runTarget === "sub-workflow" && subWorkflowNodeId) {
      nodeIds = [subWorkflowNodeId]
    } else if (runTarget === "route" && selectedRouteId) {
      const { getRouteReachableNodeIds } = await import("@nodaro/shared/workflow")
      const wfNodes = (workflow.nodes ?? []) as Array<{ id: string; type?: string; data: Record<string, unknown> }>
      const wfEdges = (workflow.edges ?? []) as Array<{ source: string; target: string }>
      const reachable = getRouteReachableNodeIds(wfNodes, wfEdges, selectedRouteId)
      if (reachable.size > 0) {
        nodeIds = [...reachable]
      }
      // If empty (stale routeId), fall through with nodeIds=undefined → runs entire workflow
    }

    // A viewer runs the owner's graph as an app's runner runs its snapshot (the orchestrator
    // strips it through the same funnel for `shareLinkViewer`). So a UGC Creator set to "My photo"
    // needs the VIEWER's own photo — a value the viewer gives to a node whose value can flow into
    // that creator's photo input, read with the sub-workflows the run executes, or the creator's
    // own photo — and a run with none is refused before anything is written, priced or spent, as
    // the app runner refuses it. The owner's own run through the link is theirs. A collaborator
    // who is not the owner is a viewer here.
    const sharedViewer = workflow.user_id !== req.userId
    if (sharedViewer) {
      if (
        await ugcRunMissesPhoto(
          (workflow.nodes ?? []) as Array<{ id: string; type?: string; data?: Record<string, unknown> }>,
          (workflow.edges ?? []) as UgcStripEdge[],
          inputOverrides,
          nodeIds,
          workflow.user_id as string,
        )
      ) {
        return reply.status(400).send({ error: { ...UGC_APP_PHOTO_REQUIRED } })
      }
      // A one-off voice clone: the viewer's own recordings and consent, never the owner's (decided
      // 2026-11-13), or refused before anything is written (lib/clone-app-run.ts).
      const cloneRefusal = await cloneRunRefusal(
        (workflow.nodes ?? []) as Array<{ id: string; type?: string; data?: Record<string, unknown> }>,
        (workflow.edges ?? []) as UgcStripEdge[],
        inputOverrides,
        nodeIds,
        workflow.user_id as string,
        req.userId!,
      )
      if (cloneRefusal) return reply.status(cloneRefusal.status).send({ error: cloneRefusal.error })
    }

    // A present-link viewer runs the owner's live graph with no Render final
    // path: a run of a Preview render is refused before any row exists.
    {
      const refusal = previewReviewRefusal(
        (workflow.nodes ?? []) as ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }>,
        (workflow.edges ?? []) as ReadonlyArray<{ source: string; target: string }>,
        { triggerType: "manual", nodeIds, inputOverrides },
      )
      if (refusal) return reply.status(400).send({ error: refusal })
    }

    // A metered LLM call on a model with no price (R51): refused before any row exists, so no fixed
    // node runs and is charged ahead of the call the run would refuse mid-graph.
    if (await refuseIfRunUnpriced(reply, (workflow.nodes ?? []) as Array<{ id: string; type?: string; data?: unknown }>, (workflow.edges ?? []) as Array<{ source: string; target: string }>, { runNodeIds: nodeIds, overrides: inputOverrides })) return reply

    // Create execution under the VIEWER's userId (viewer pays credits)
    const { data: execution, error: execError } = await supabase
      .from("workflow_executions")
      .insert({
        workflow_id: workflow.id,
        user_id: req.userId,
        status: "pending",
        trigger_type: "manual",
        runtime_env: getRuntimeEnv(),
        // P14/W7: the hook-resolved payer's pair (personal adds nothing).
        ...billingPairColumns(req.billingContext),
      })
      .select("id")
      .single()

    if (execError || !execution) {
      return sendInternalError(reply, req, execError, "Failed to create execution")
    }

    // Enqueue orchestration job
    const jobData: WorkflowExecutionJob = {
      executionId: execution.id,
      workflowId: workflow.id,
      userId: req.userId,
      triggerType: "manual",
      ...(importViaOf(req) ? { importVia: importViaOf(req) as "session" | "api" | "app" | "mcp" } : {}),
      inputOverrides,
      nodeIds,
      // P14: the viewer's authenticated context (a shared-workflow run —
      // the VIEWER pays; share-token runs have no member and stay personal).
      billingContext: req.billingContext ?? personalPayer(req.userId),
      // A present-link viewer has no Render final path.
      reviewerPresent: false,
      // The orchestrator runs a viewer's run on the graph a viewer is shown (ugc-composed-graph.ts).
      ...(sharedViewer ? { shareLinkViewer: true } : {}),
    }

    // A queue that refuses the run fails it from `pending` and answers 500
    // (lib/enqueue-execution.ts); nothing is held before this point.
    await enqueueExecution(req, reply, execution.id, () =>
      orchestrationQueue.add("workflow-execution", jobData, { jobId: execution.id }),
    )
    if (reply.sent) return

    return reply.status(202).send({
      executionId: execution.id,
      status: "pending",
    })
  })

  // --- Poll execution status (for shared workflow viewer) ---
  app.get("/v1/present/:token/status/:execId", async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = statusParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Invalid parameters" },
      })
    }

    const { execId } = parsed.data

    // Verify execution belongs to the viewer. `workflow_id` is read for the
    // provider-words rule below only; it is never sent.
    const { data: read, error: execError } = await supabase
      .from("workflow_executions")
      .select("id, status, node_states, total_nodes, completed_nodes, failed_nodes, total_credits_used, error_message, completed_at, workflow_id")
      .eq("id", execId)
      .eq("user_id", req.userId)
      .single()

    if (execError || !read) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Execution not found" },
      })
    }
    const { workflow_id: runWorkflowId, ...execution } = read

    // A failed node's provider words can quote the shared workflow's prompt, so
    // they are its creator's: a person running someone else's share link never
    // receives them on their run, as a published app's runner does not
    // (decided 2026-11-11). The creator is asked only when a failed node carries
    // words a non-admin reader could be shown.
    const isAdmin = req.userRole === "admin" || req.userRole === "super_admin"
    const reader = {
      isAdmin,
      canRead: runStatesNeedReaderRelation(execution.node_states, isAdmin) ? await readerCreatedWorkflow(req.userId, runWorkflowId) : true,
    }

    return reply.send({
      ...execution,
      // Same key, same place in the answer: the run's failure without the
      // provider's names where the deployment hides them (lib/provider-names.ts).
      error_message: withoutProviderNames(execution.error_message),
      // Same key, same place in the answer.
      node_states: runStatesProviderWords(execution.node_states, reader),
      outcome: executionOutcome(execution.status, execution.node_states as Record<string, { status?: unknown; skipReason?: unknown }> | null),
    })
  })
}
