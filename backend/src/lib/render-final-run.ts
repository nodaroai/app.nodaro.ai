// @registry-enumerates prices the run by estimateRunSetCredits over whatever node types the graph holds
/**
 * Render final for agents (decided 2026-10-06): the SERVER derives what a
 * Render final runs, so an agent never assembles the set itself. One request
 * field, `renderFinal: { renderNodeId }`, on POST /v1/workflows/:id/run (the
 * SDK's `workflows.renderFinal` and MCP `render_final` send it), and its quote
 * (POST /v1/workflows/:id/render-final/estimate) read the saved graph through
 * the rule the editor's Render final runs — `renderFinalRunSet` and
 * `renderRunOverrides` from `@nodaro/render-rules` — so the two sets cannot
 * drift (parity: `routes/__tests__/render-final-run-set-parity.test.ts`).
 *
 * A Render final for an agent always CONTINUES an earlier execution
 * (`continueFromExecutionId`, A6.2): the nodes outside the set hand on what
 * that run produced. It sends nothing else: the server names the nodes and
 * the one override (the render at Final, for this run only).
 */
import { usecaseViewerEstimateFor } from "./use-case/inner-availability.js"
import { z } from "zod"
import { PREVIEW_RENDER_NODE_TYPES, RENDER_FINAL_NODE_NOT_FOUND, RENDER_FINAL_NOT_A_RENDER, withRunOverrides } from "@nodaro/shared/nodes"
import { isUseCaseNodeType, renderFinalRunSet, renderRunOverrides } from "@nodaro/render-rules"
import { hasCredits } from "./config.js"
import type { BillingContext } from "./billing-context.js"
import type { ContinuationSource } from "../services/workflow-engine/run-continuation.js"
import type { HandedOn } from "../services/workflow-engine/video-run-start.js"

/** The request field: which render to finalize. */
export const renderFinalRequestSchema = z.object({ renderNodeId: z.string().min(1) }).strict()

/** What the run executes and the override it runs with. */
export interface RenderFinalRun {
  readonly renderNodeId: string
  /** The nodes the run executes, in canvas order. */
  readonly nodeIds: string[]
  /** `{ [renderNodeId]: { quality: "final" } }` — a one-shot override. */
  readonly inputOverrides: Record<string, Record<string, unknown>>
}

export interface RenderFinalRefusal {
  readonly status: 400
  readonly code: string
  readonly message: string
}

type GraphNode = { readonly id: string; readonly type?: string | null; readonly data?: unknown; readonly parentId?: string | null }
type GraphEdge = { readonly source: string; readonly target: string; readonly sourceHandle?: string | null; readonly targetHandle?: string | null; readonly data?: unknown }

const validation = (message: string): RenderFinalRefusal => ({ status: 400, code: "validation_error", message })

/**
 * Check a run body that carries `renderFinal`: it may not also name the nodes
 * or send overrides (the server derives both), and it continues an execution.
 * Returns the render's id, or the refusal. Pure.
 */
export function parseRenderFinalBody(body: Readonly<Record<string, unknown>>): { renderNodeId: string } | RenderFinalRefusal {
  const parsed = renderFinalRequestSchema.safeParse(body.renderFinal)
  if (!parsed.success) return validation("renderFinal must be { renderNodeId: <the render node's id> }")
  if (body.nodeIds !== undefined && body.nodeIds !== null) {
    return validation("renderFinal derives the nodes the run executes: do not send nodeIds with it")
  }
  if (body.inputOverrides !== undefined && body.inputOverrides !== null) {
    return validation("renderFinal sets the render to Final for this run: do not send inputOverrides with it")
  }
  if (body.continueFromExecutionId === undefined || body.continueFromExecutionId === null) {
    return validation("renderFinal continues an earlier execution: send continueFromExecutionId (the run that stopped at the preview)")
  }
  return { renderNodeId: parsed.data.renderNodeId }
}

/** The Render final of `renderNodeId` on the saved graph, or why it cannot run. Pure. */
export function deriveRenderFinalRun(
  renderNodeId: string,
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
): RenderFinalRun | RenderFinalRefusal {
  const render = nodes.find((n) => n.id === renderNodeId)
  if (!render) {
    return { status: 400, code: RENDER_FINAL_NODE_NOT_FOUND, message: `The workflow has no node "${renderNodeId}".` }
  }
  if (!PREVIEW_RENDER_NODE_TYPES.has(render.type ?? "")) {
    return {
      status: 400,
      code: RENDER_FINAL_NOT_A_RENDER,
      message: `Node "${renderNodeId}" is not a render: Render final runs an Apply EDL render.`,
    }
  }
  const set = renderFinalRunSet(renderNodeId, nodes, edges)
  return {
    renderNodeId,
    nodeIds: nodes.filter((n) => set.has(n.id)).map((n) => n.id),
    inputOverrides: renderRunOverrides(renderNodeId, "final", set),
  }
}

export function isRenderFinalRefusal(value: unknown): value is RenderFinalRefusal {
  return typeof value === "object" && value !== null && "code" in value && "status" in value
}

/** What a Render final will be charged, and whether its payer can cover it. */
export interface RenderFinalCredits {
  readonly estimatedCredits: number
  /** `estimatedCredits` includes a metered LLM call's ESTIMATE (charged its actual usage): shown `≈N`. Absent for a fixed price. */
  readonly estimate?: true
  /**
   * What the run holds while it renders (each UGC clip at its hold): the figure `sufficient` was
   * checked against, never below `estimatedCredits`. A refusal names it.
   */
  readonly holdCredits: number
  readonly sufficient: boolean
  /** What the payer can spend; `null` when it is not the caller's to see (a deployment payer) or not what pays (a workspace budget). */
  readonly available: number | null
  /** Why it cannot be covered; only when `sufficient` is false. */
  readonly message?: string
  /**
   * Refused on a web surface where a pay-as-you-go account spends its free pool
   * only (`checkRunSetCredits`): `available` is that pool alone. Only present
   * (true) on such a refusal.
   */
  readonly subscriptionRequired?: true
}

/** A continued run's seeding: what the nodes it does not run hand on, and the failed attempt a use-case node resumes (lib/use-case/resume-credits.ts). */
export interface ContinuationPricing {
  /** The execution the run is seeded from, with its states (loaded on demand: a run that no other node hands anything on to needs none). */
  readonly source: () => Promise<ContinuationSource | null>
  /** The overrides SENT with the run (the orchestrator seeds from them). */
  readonly sentOverrides: Readonly<Record<string, Record<string, unknown>>> | undefined
}

/**
 * The price of a continuation of a saved workflow — a Render final, a run of
 * named nodes, a continue-from-failed — and the payer's verdict on it: ONE
 * funnel for the quote and the run, so the run is refused (402, before any
 * execution row exists) on exactly the figures the quote read. Priced on the
 * graph the run executes: `overrides` is the merged map the orchestrator
 * applies (the earlier run's pin with the sent overrides over it), and only
 * the nodes the run executes count. With `continuation`, a use-case node that
 * will resume a failed attempt is priced at what that resume charges, the
 * engine's own rule (resume-credits.ts); every other one as a fresh run. The
 * verdict is balance-only (`checkRunSetCredits`), against what the run holds
 * while it renders (a UGC clip at its hold; the quote shows the price); model availability, daily
 * caps and allowances stay with each node's own preflight. `null` in an
 * edition without credits.
 */
export async function renderFinalCredits(input: {
  readonly userId: string
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
  readonly runNodeIds: readonly string[]
  readonly overrides: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined
  readonly surface: { readonly billingContext?: BillingContext; readonly webFreeMode?: boolean }
  readonly continuation?: ContinuationPricing
}): Promise<RenderFinalCredits | null> {
  if (!hasCredits()) return null
  const { estimateRunSetFigures, checkRunSetCredits, runHoldsMeteredLlmEstimate } = await import("../ee/billing/credits.js")
  const { existingDraftFinalizePricer } = await import("../ee/billing/seedance-draft-finalize-credits.js")
  const priced = withRunOverrides(input.nodes as Array<GraphNode & { type?: string }>, input.overrides)
  // The continuation's source is read at most once, by whichever price needs it.
  const continuation = input.continuation && { ...input.continuation, source: once(input.continuation.source) }
  const resumed = await resumedCredits({ ...input, continuation })
  const stateTaskIdOf = await continuationTaskIdOf(priced, input.runNodeIds, continuation)
  const handedOn = await continuationHandedOn(priced, input.edges, input.runNodeIds, continuation)
  // The figure's own lines: a part priced elsewhere (a UGC video's, from its quote) says itself whether it is an estimate.
  const lines: Array<{ readonly credits: number; readonly estimate: boolean }> = []
  const figures = await estimateRunSetFigures(
    priced as unknown as Parameters<typeof estimateRunSetFigures>[0],
    input.edges as unknown as Parameters<typeof estimateRunSetFigures>[1],
    new Set(input.runNodeIds),
    new Set(resumed.keys()),
    // A use-case node reads the recordings and framing source its user's run reads: priced as it runs.
    await usecaseViewerEstimateFor(priced as unknown as Parameters<typeof estimateRunSetFigures>[0], input.userId),
    (_nodeId, credits, estimate) => lines.push({ credits, estimate }),
    // A finalize of a Seedance draft that already exists: priced exactly, as its gate prices that draft —
    // the task the run finalizes, which a continued run takes from the states it is seeded from.
    { priceOf: existingDraftFinalizePricer(input.userId), ...(stateTaskIdOf ? { stateTaskIdOf } : {}) },
    handedOn,
  )
  const resumedTotal = [...resumed.values()].reduce((sum, credits) => sum + credits, 0)
  const estimatedCredits = figures.credits + resumedTotal
  // What the run holds while it renders (each UGC clip at its hold): the figure the balance is checked
  // against, so a check never passes a run whose reservation would then fail. The quote shows the price.
  const holdCredits = figures.hold + resumedTotal
  // An LLM node the run executes is charged its actual usage after it — as is a UGC part its
  // quote flags (the creator check): the figure is an estimate (`≈N`).
  const estimate = runHoldsMeteredLlmEstimate(
    priced as unknown as Parameters<typeof runHoldsMeteredLlmEstimate>[0],
    input.edges as unknown as Parameters<typeof runHoldsMeteredLlmEstimate>[1],
    new Set(input.runNodeIds),
    lines,
  )
  const check = await checkRunSetCredits(input.userId, holdCredits, {
    billingContext: input.surface.billingContext,
    webFreeMode: input.surface.webFreeMode ?? false,
  })
  // A run that costs nothing is never refused for credits, whatever the
  // balance reads (an overdrawn pool, a deployment's empty one).
  const sufficient = check.sufficient || holdCredits <= 0
  return {
    estimatedCredits,
    holdCredits,
    // An LLM node in the run is charged its actual usage: the figure is an estimate (`≈N`).
    ...(estimate ? { estimate: true as const } : {}),
    sufficient,
    available: check.available,
    ...(!sufficient && check.message !== undefined ? { message: check.message } : {}),
    ...(!sufficient && check.subscriptionRequired ? { subscriptionRequired: true as const } : {}),
  }
}

/** `load`, called at most once: every caller shares its one answer. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let answer: Promise<T> | undefined
  return () => (answer ??= load())
}

/**
 * The provider task a node that does not run again hands on in a continued
 * run, from the states the run is seeded from (`nodeStates[id].output.kieTaskId`,
 * what the run's input resolver reads before the node's own data). Read only
 * when the run executes a Video Upscale node — a Seedance 2.5 HD finalize
 * names its draft by that task; undefined without a continuation, or when its
 * source cannot be read (the saved graph's task is read, as before).
 */
async function continuationTaskIdOf(
  nodes: ReadonlyArray<{ readonly id: string; readonly type?: string }>,
  runNodeIds: readonly string[],
  continuation: ContinuationPricing | undefined,
): Promise<((nodeId: string) => string | undefined) | undefined> {
  const run = new Set(runNodeIds)
  if (!continuation || !nodes.some((n) => run.has(n.id) && n.type === "video-upscale")) return undefined
  try {
    const states = (await continuation.source())?.nodeStates
    if (!states) return undefined
    return (nodeId) => {
      const taskId = (states[nodeId]?.output as { kieTaskId?: unknown } | undefined)?.kieTaskId
      return typeof taskId === "string" && taskId !== "" ? taskId : undefined
    }
  } catch {
    return undefined
  }
}

/**
 * What a continued run is handed by the nodes it does not run, as it is seeded
 * with it (`continuationSeeds`): a step after a plan, or after one that ran
 * several times, runs once on each result. Read only when a wire leads from
 * such a node into the run; undefined without a continuation, or when its
 * source cannot be read (what the saved graph holds is then counted).
 */
async function continuationHandedOn(
  nodes: ReadonlyArray<GraphNode>,
  edges: readonly GraphEdge[],
  runNodeIds: readonly string[],
  continuation: ContinuationPricing | undefined,
): Promise<HandedOn | undefined> {
  const run = new Set(runNodeIds)
  if (!continuation || !edges.some(({ source, target }) => run.has(target) && !run.has(source))) return undefined
  try {
    const source = await continuation.source()
    if (!source) return undefined
    const { continuationSeeds } = await import("../services/workflow-engine/run-continuation.js")
    const graph = nodes.map(({ id, type, data }) => ({ id, type: type ?? "", data: (data ?? {}) as Record<string, unknown> }))
    return continuationSeeds(graph, source, run, continuation.sentOverrides)
  } catch {
    return undefined
  }
}

/**
 * The use-case nodes of the run that resume a failed attempt, with what each
 * resume charges; none without a continuation, without such a node, or when
 * the source cannot be read (each is then priced as a fresh run). The
 * module is loaded only then: it reaches the engine, which imports this file.
 */
async function resumedCredits(input: {
  readonly userId: string
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
  readonly runNodeIds: readonly string[]
  readonly overrides: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined
  readonly continuation?: ContinuationPricing
}): Promise<ReadonlyMap<string, number>> {
  const run = new Set(input.runNodeIds)
  if (!input.continuation || !input.nodes.some((n) => run.has(n.id) && isUseCaseNodeType(n.type))) return new Map()
  // A read that fails prices every node as a fresh run (the upper bound), never a 500.
  try {
    const source = await input.continuation.source()
    if (!source?.nodeStates) return new Map()
    const { resumedUseCaseCredits } = await import("./use-case/resume-credits.js")
    return await resumedUseCaseCredits({
      userId: input.userId,
      nodes: input.nodes,
      edges: input.edges,
      runNodeIds: input.runNodeIds,
      overrides: input.overrides,
      sentOverrides: input.continuation.sentOverrides,
      source,
    })
  } catch {
    return new Map()
  }
}
