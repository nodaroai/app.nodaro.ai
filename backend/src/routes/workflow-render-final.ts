/**
 * POST /v1/workflows/:id/render-final/estimate — the quote for an agent's
 * Render final (decided 2026-10-06): the nodes the run will execute, the
 * override it runs with, and what it will be charged. Nothing is created.
 *
 * The run itself is `renderFinal: { renderNodeId }` on
 * POST /v1/workflows/:id/run, which derives the same set by the same function
 * (`lib/render-final-run.ts`, over `@nodaro/render-rules`). The quote prices
 * the graph the run executes: the earlier execution's pinned overrides with
 * the render's Final over them (`continuationInputOverrides`, as the
 * orchestrator merges), and only the nodes the run executes. The run is the
 * authority on every other refusal (the Preview review, a locked field,
 * a run already going).
 */
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { isPreviewHoldingType } from "@nodaro/shared/nodes"
import { supabase } from "../lib/supabase.js"
import { requireScope } from "../lib/scopes.js"
import { openApiRegistry } from "../lib/openapi-registry.js"
import { workflowAccessFromRow } from "../lib/workflow-access.js"
import { toAccessRow } from "../lib/workflow-route-access.js"
import { sendInternalError } from "../lib/http-errors.js"
import { deriveRenderFinalRun, isRenderFinalRefusal, renderFinalCredits } from "../lib/render-final-run.js"
import { findUnitFieldOverrideRefusals, unitFieldOverrideErrorBody } from "../lib/exposed-unit-field-check.js"
import { resolveBillingContext } from "../lib/billing-context.js"
import { hasCredits } from "../lib/config.js"
import { resolveWebSurfaceFlag } from "../middleware/credit-guard.js"
import {
  CONTINUATION_REFUSAL_MESSAGE,
  CONTINUATION_REFUSAL_STATUS,
  continuationInputOverrides,
  continuationRefusal,
  loadContinuationSource,
} from "../services/workflow-engine/run-continuation.js"
import { replyIfEstimateRefused } from "../lib/estimate-refusal.js"

const params = z.object({ id: z.string().uuid() })
const body = z.object({
  renderNodeId: z.string().min(1),
  continueFromExecutionId: z.string().uuid(),
})

const quoteSchema = z.object({
  data: z.object({
    renderNodeId: z.string(),
    nodeIds: z.array(z.string()),
    inputOverrides: z.record(z.string(), z.record(z.string(), z.unknown())),
    estimatedCredits: z.number().nullable(),
    /** Present (true) when `estimatedCredits` includes a metered LLM call's estimate: charged its actual usage, shown `≈N`. */
    estimatedCreditsIsEstimate: z.literal(true).optional(),
    /** What the run holds while it renders (a UGC clip at its hold): the figure `sufficient` is checked against. */
    holdCredits: z.number().nullable(),
    sufficient: z.boolean().nullable(),
    available: z.number().nullable(),
  }),
})

openApiRegistry.registerPath({
  method: "post",
  path: "/v1/workflows/{id}/render-final/estimate",
  description:
    "Quote a Render final: the nodes it will execute (the Apply EDL render and every node after it; Camera Switch first in multicam), " +
    "the one-shot override it runs with, its estimated credits (`estimatedCreditsIsEstimate: true` when an LLM node in it is charged its actual usage — show `≈N`), what the run holds while it renders (`holdCredits`: a UGC clip at its hold, never below the estimate), and whether the payer can cover that hold (`sufficient`; `available` is the payer's " +
    "spendable balance, null when it is not the caller's to see or a workspace budget pays). The figures are null in an edition without credits. " +
    "Nothing is created or charged; a run the payer cannot cover is refused with 402 insufficient_credits.",
  security: [{ bearerAuth: [] }],
  request: {
    params,
    body: { content: { "application/json": { schema: body } } },
  },
  responses: {
    200: { description: "The quote", content: { "application/json": { schema: quoteSchema } } },
    400: { description: "Invalid body, an unknown node, a node that is not a render, or a continuation refused" },
    401: { description: "Unauthorized" },
    404: { description: "Workflow or execution not found" },
    409: { description: "The execution has not completed" },
    422: { description: "A video node in the run whose model's route cannot take its request (route_cannot_take_request, with its reason), as the run would be refused" },
    503: { description: "A video node in the run whose model cannot run at all right now (route_cannot_take_request, reason unavailable)" },
  },
})

export async function workflowRenderFinalRoutes(app: FastifyInstance) {
  app.post("/v1/workflows/:id/render-final/estimate", { config: { workflowScope: { workflowParam: "id" } } }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    }
    if (req.appAuthorization) {
      const err = requireScope(req.appAuthorization.scopes, "workflows:execute")
      if (err) return reply.status(err.statusCode).send(err.body)
    }
    const p = params.safeParse(req.params)
    if (!p.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid workflow ID" } })
    }
    const b = body.safeParse(req.body ?? {})
    if (!b.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: "Send { renderNodeId, continueFromExecutionId }: the render to finalize and the run that stopped at its preview",
        },
      })
    }
    const workflowId = p.data.id

    try {
      const { data: workflow, error } = await supabase
        // tenant-scope-ignore: authorization follows immediately, below.
        .from("workflows")
        .select("id, user_id, workspace_id, visibility, nodes, edges")
        .eq("id", workflowId)
        .maybeSingle()
      if (error || !workflow) {
        return reply.status(404).send({ error: { code: "not_found", message: "Workflow not found" } })
      }
      const access = await workflowAccessFromRow(req.userId, toAccessRow(workflow as unknown as Record<string, unknown>))
      if (access === "none") {
        return reply.status(404).send({ error: { code: "not_found", message: "Workflow not found" } })
      }

      const nodes = (workflow.nodes as ReadonlyArray<{ id: string; type: string; data?: Record<string, unknown> }> | null) ?? []
      const edges = (workflow.edges as ReadonlyArray<{ source: string; target: string }> | null) ?? []
      const derived = deriveRenderFinalRun(b.data.renderNodeId, nodes, edges)
      if (isRenderFinalRefusal(derived)) {
        return reply.status(derived.status).send({ error: { code: derived.code, message: derived.message } })
      }

      const source = await loadContinuationSource(b.data.continueFromExecutionId, { withStates: false, withPin: true })
      const refusal = continuationRefusal(source, { userId: req.userId, workflowId, nodeIds: derived.nodeIds })
      if (refusal) {
        return reply.status(CONTINUATION_REFUSAL_STATUS[refusal]).send({
          error: { code: refusal, message: CONTINUATION_REFUSAL_MESSAGE[refusal] },
        })
      }

      // The overrides the run applies: the earlier run's pin with the render's
      // Final over it (`continuationInputOverrides`, as the orchestrator merges).
      const effective = continuationInputOverrides(source!, derived.inputOverrides)
      // A node unit's app fields (unit.json appFields) take only the values they
      // declare: a pin that sets one outside them is refused here, as the run
      // would refuse it (lib/exposed-unit-field-check.ts).
      const unitRefusals = findUnitFieldOverrideRefusals(nodes, effective)
      if (unitRefusals.length > 0) return reply.status(400).send({ error: unitFieldOverrideErrorBody(unitRefusals) })

      // The graph the run executes (the earlier run's pin, the render's Final
      // over it), priced and checked through the funnel the run's 402 reads,
      // under the payer the run would resolve.
      const credits = hasCredits() ? await renderFinalCredits({
        userId: req.userId,
        nodes,
        edges,
        runNodeIds: derived.nodeIds,
        overrides: effective,
        // Priced on the states the run seeds from: how often its steps run on
        // what the nodes before them made, and a use-case node it resumes.
        continuation: {
          sentOverrides: derived.inputOverrides,
          source: () =>
            loadContinuationSource(b.data.continueFromExecutionId, {
              withStates: true,
              isRenderNode: (id) => isPreviewHoldingType(nodes.find((n) => n.id === id)?.type),
            }),
        },
        surface: {
          billingContext: await resolveBillingContext({
            userId: req.userId,
            workflowId,
            explicitWorkspaceId: req.workspaceId,
            internal: req.authKind === "internal",
          }),
          webFreeMode: await resolveWebSurfaceFlag(req),
        },
      }) : null

      return reply.send({
        data: {
          renderNodeId: derived.renderNodeId,
          nodeIds: derived.nodeIds,
          inputOverrides: derived.inputOverrides,
          estimatedCredits: credits?.estimatedCredits ?? null,
          // An LLM node in the run is charged its actual usage after it: the figure is an estimate (`≈N`).
          ...(credits?.estimate ? { estimatedCreditsIsEstimate: true as const } : {}),
          holdCredits: credits?.holdCredits ?? null,
          sufficient: credits?.sufficient ?? null,
          available: credits?.available ?? null,
        },
      })
    } catch (err) {
      // A metered LLM model with no price (R49), or a routed video node its route cannot take: refused as
      // its run would be, with the refusal's own status and reason (lib/estimate-refusal.ts) — never a
      // null figure, which says "not billed in credits on this edition".
      if (await replyIfEstimateRefused(reply, err, "POST /v1/workflows/:id/render-final/estimate")) return reply
      return sendInternalError(reply, req, err, "Failed to quote the Render final")
    }
  })
}
