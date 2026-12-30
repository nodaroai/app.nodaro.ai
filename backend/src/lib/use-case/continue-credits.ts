// @registry-enumerates prices a continuation's steps by estimateRunSetFigures over whatever node types the graph holds
/**
 * Can the payer cover a continue-from-failed of a use-case run (decided
 * 2026-10-13)? The steps it still runs, priced by the run-set estimate every
 * Render final quote reads, on the graph it executes (the earlier run's pin
 * applied), plus the fee it holds — asked before any row or hold, as the run
 * route asks it of a whole run. `null` in an edition without credits. The ee
 * billing module is reached through a dynamic import, as core must.
 */
import { continueHoldShortfallMessage, estimateShortfallMessage } from "../stated-credit-messages.js"
import { withRunOverrides } from "@nodaro/shared/nodes"
import type { StoredInlineGraph } from "@nodaro/render-rules"
import { hasCredits } from "../config.js"
import type { BillingContext } from "../billing-context.js"
import { continuationSeeds, type ContinuationSource } from "../../services/workflow-engine/run-continuation.js"
import { statedShortfall, type UseCaseShortfall } from "./credits-refusal.js"

/** Covered, with the run's price; or refused, with the message and the figures it states (credits-refusal.ts). */
export type ContinueCover = { readonly ok: true; readonly totalCredits: number } | ({ readonly ok: false } & UseCaseShortfall)

/** The steps a continue-from-failed still runs, on the graph of the run it continues. */
interface ContinuedSteps {
  readonly graph: StoredInlineGraph
  readonly nodeIds: readonly string[]
  readonly overrides: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined
  /** That run, with its states. */
  readonly source: ContinuationSource
}

/**
 * What the steps a continue-from-failed still runs are priced at: the run-set
 * estimate on the graph it executes (the earlier run's pin applied), without
 * the fee. The one figure the continue route's check and the outer run's
 * up-front check of a resumed node (resume-credits.ts) both read.
 */
export async function fromFailedStepCredits(input: ContinuedSteps): Promise<number> {
  return (await fromFailedStepFigures(input)).credits
}

/** `fromFailedStepCredits`, with what the steps hold while they render (a UGC clip at its hold): the figure a balance is checked against. */
async function fromFailedStepFigures(input: ContinuedSteps): Promise<{ credits: number; hold: number }> {
  const { estimateRunSetFigures } = await import("../../ee/billing/credits.js")
  const nodes = withRunOverrides(
    input.graph.nodes.map((n) => ({ ...n, data: { ...n.data } })),
    input.overrides,
  )
  const runNodeIds = new Set(input.nodeIds)
  return estimateRunSetFigures(
    nodes as unknown as Parameters<typeof estimateRunSetFigures>[0],
    input.graph.edges.map((e) => ({ ...e })),
    runNodeIds,
    undefined,
    undefined,
    undefined,
    undefined,
    // The steps it does not run hand on what they made: a step after them runs once on each.
    continuationSeeds(nodes, input.source, runNodeIds),
  )
}

export async function fromFailedCover(input: ContinuedSteps & {
  readonly userId: string
  readonly feeCredits: number
  readonly billingContext?: BillingContext
  readonly webFreeMode: boolean
}): Promise<ContinueCover | null> {
  if (!hasCredits()) return null
  const { CreditsService, DEPLOYMENT_OUT_OF_CREDITS } = await import("../../ee/billing/credits.js")
  const steps = await fromFailedStepFigures(input)
  const totalCredits = steps.credits + input.feeCredits
  // Checked against what the steps hold while they render (a UGC clip at its hold), the fee on top:
  // a check never passes a run whose reservation would then fail.
  const holdCredits = steps.hold + input.feeCredits
  const cover = await CreditsService.checkBalanceCovers(input.userId, holdCredits, input.billingContext, input.webFreeMode)
  if (cover.ok) return { ok: true, totalCredits }
  // A deployment's pool is the operator's: its balance is not the
  // requester's to see (no figures either), and only the operator can top it up.
  if (input.billingContext?.payer === "deployment" || "payerPool" in cover) return { ok: false, message: DEPLOYMENT_OUT_OF_CREDITS }
  // A hold above the price is said as a hold, with no figures: `required` would read as the price.
  if (holdCredits > totalCredits) return { ok: false, message: continueHoldShortfallMessage(holdCredits, cover.balance) }
  return {
    ok: false,
    ...statedShortfall(
      totalCredits,
      cover.balance,
      (required, balance) => estimateShortfallMessage("Continuing this episode is", required, balance),
      cover.subscriptionRequired === true,
    ),
  }
}
