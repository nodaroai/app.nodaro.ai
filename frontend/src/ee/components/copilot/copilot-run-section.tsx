/**
 * The run half of a turn: propose it, follow it, report how it ended.
 *
 * The copilot never starts a run itself — `run_workflow` is a proposal, and the
 * actual execution goes through the editor's own `handleRun` so trigger type,
 * progress streaming and reload-restore all behave exactly as a manual run.
 * This component is the bridge between the two, and the only place that reads
 * the execution's live status.
 *
 * It is rendered at PANEL level, not inside the live-turn block: the server
 * persists a turn's messages before it emits `done`, so the live block is
 * deduped away against history within a second or two — and a run outcome
 * outlives the turn that proposed it by design.
 */
import { useEffect, useMemo } from "react"
import { runFailureText } from "@/lib/execution-error-text"
import { walletRefusalOfStates } from "@/lib/wallet-refusal-copy"
import { useQuery } from "@tanstack/react-query"
import { getWorkflowExecution } from "@/lib/api"
import { executionStatusRefetchInterval } from "@/components/editor/execution-status-bar"
import { isNotFound } from "@/lib/api-errors"
import { COPILOT_KEYS as K } from "@/ee/lib/copilot/strings"
import { tx } from "@/lib/i18n"
import { useUserCredits } from "@/ee/hooks/queries/use-credits-queries"
import { spendableCredits } from "@/lib/spendable-credits"
import { useBillingSurface } from "@/hooks/use-billing-surface"
import {
  abandonRunFollow,
  askForFix,
  clearRunFollow,
  noteExecutionStarted,
  reportRunOutcome,
  skipProposedRun,
  startProposedRun,
} from "@/ee/lib/copilot/turn-engine"
import { useCopilotStore } from "@/ee/lib/copilot/turn-store"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useComponentPrices } from "@/hooks/use-component-credits"
import { useUgcRunAnswers } from "@/hooks/use-run-from-here-credits"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { AutoRunNotice, RunFailedCard, RunProposalCard, RunSucceededCard, RunningCard } from "./copilot-cards"

const TERMINAL = new Set(["completed", "failed", "cancelled", "timed_out", "discarded"])
/** A run the user stopped is not an outcome to report or to fix. */
const USER_ENDED = new Set(["cancelled", "discarded"])
const NO_NODES: WorkflowNode[] = []
const NO_EDGES: WorkflowEdge[] = []

interface CopilotRunSectionProps {
  userId: string | undefined
  nodeCount: number
  onStopRun: () => void
}

export function CopilotRunSection({ userId, nodeCount, onStopRun }: CopilotRunSectionProps) {
  const runPhase = useCopilotStore((s) => s.runPhase)
  const proposalDismissed = useCopilotStore((s) => s.proposalDismissed)
  const proposal = useCopilotStore((s) => s.turn.proposal)
  const runMode = useCopilotStore((s) => s.runMode)
  const autoRunLimit = useCopilotStore((s) => s.autoRunLimit)
  const estimate = useCopilotStore((s) => s.bridge.creditEstimate)
  const creditHold = useCopilotStore((s) => s.bridge.creditHold)
  const estimateUnchecked = useCopilotStore((s) => s.bridge.estimateUnchecked)
  const estimateNode = useCopilotStore((s) => s.bridge.estimateNode)
  const estimateStale = useCopilotStore((s) => s.bridge.estimateStale)
  // A single-node card's UGC price, or its component's: the server's answers for that node's own run, fetched while the
  // card shows, and the card drawn again as they land (its figure is read from them through `estimateNode`).
  const proposedId = runPhase === "proposed" && !proposalDismissed ? proposal?.node?.id : undefined
  const graphNodes = useWorkflowStore((s) => (proposedId ? s.nodes : NO_NODES))
  const graphEdges = useWorkflowStore((s) => (proposedId ? s.edges : NO_EDGES))
  const proposedRun = useMemo(() => {
    const live = proposedId ? graphNodes.find((n) => n.id === proposedId) : undefined
    return live ? [live] : NO_NODES
  }, [proposedId, graphNodes])
  useUgcRunAnswers(proposedRun, graphNodes, graphEdges)
  useComponentPrices(proposedRun, graphNodes, graphEdges)
  const isRunning = useCopilotStore((s) => s.bridge.isRunning)
  const activeExecutionId = useCopilotStore((s) => s.bridge.activeExecutionId)
  const executionId = useCopilotStore((s) => s.executionId)
  const streaming = useCopilotStore((s) => s.streaming)
  const { data: balance } = useUserCredits(userId)
  // Track A (D12, ruling R-A) — what this user may actually spend, decided by
  // the same helper as the canvas precheck (`run-handlers.ts`). On a
  // deployment-payer instance `total` is the requester's FROZEN signup grant:
  // nothing debits it and nothing tops it up, so quoting it on the card the
  // user approves a run from is a number the server will not honour.
  //
  // This card DISPLAYS, it does not refuse — so it takes `displayFigure`, the
  // same number the sidebar shows. That is also the number the canvas gate
  // compares against whenever a client gate may run at all: the two differ only
  // in the pre-flip payer window, and there the gate stands down while this
  // card must still say something true. Quoting `total` there told a user with
  // 10,000 of allowance they had 1,500, and a withheld user that they had 0.
  //
  // `null` is a REAL answer and is NOT "remaining 0": it means no allowance
  // applies to this caller (they ARE the payer, whose `total` is a live
  // wallet, or the figure was unavailable). Absent behaves identically, which
  // is what keeps mainline byte-identical.
  // The surface flag only moves `gateApplies`, which this card does not read —
  // it is passed because the helper requires the caller to have ASKED the
  // question, so a card that later grows a refusal cannot inherit mainline's
  // answer by accident. Deployment-grain and long-cached: no extra request.
  const { surface } = useBillingSurface()
  const spendable = balance ? spendableCredits(balance, surface.deploymentPayer === true).displayFigure : null

  // Adopt whichever execution the editor started for us.
  useEffect(() => {
    if (activeExecutionId) noteExecutionStarted(activeExecutionId)
  }, [activeExecutionId])

  const { data: execution, error: executionError } = useQuery({
    // Shared with ExecutionStatusBar — one poll drives both. The retry policy
    // must match that observer's, or this one flips the shared query back to
    // three blind retries on a 404.
    queryKey: ["workflow-execution", executionId],
    queryFn: () => getWorkflowExecution(executionId!),
    refetchInterval: (query) => executionStatusRefetchInterval(query.state.data, query.state.error),
    retry: (failureCount, error) => !isNotFound(error) && failureCount < 3,
    enabled: Boolean(executionId),
  })

  // Polling gave up: the execution is gone. Saying so beats sitting on
  // "Running" forever — in Auto mode nobody is watching that card.
  useEffect(() => {
    if (executionId && isNotFound(executionError)) abandonRunFollow(tx(K.runVanished))
  }, [executionId, executionError])

  useEffect(() => {
    if (!executionId || !execution || !TERMINAL.has(execution.status)) return
    // The user pressing Stop is not a failure to fix — and in Auto mode
    // treating it as one would start another paid turn they did not ask for.
    if (USER_ENDED.has(execution.status)) {
      clearRunFollow()
      return
    }
    reportRunOutcome(executionId, execution.status === "completed" ? "succeeded" : "failed")
  }, [execution, executionId])

  const stop = () => {
    clearRunFollow()
    onStopRun()
  }

  if (runPhase === "proposed" && proposal && !proposalDismissed) {
    // A single-node card must show what THAT node costs and say which node it
    // is. The whole-graph number is wrong by an order of magnitude, and it is
    // the number the user is agreeing to spend.
    const node = proposal.node
    const nodeEstimate = node ? (estimateNode?.(node.id) ?? null) : null
    // What auto mode held against its limit: a node's price, or a whole run's hold (its balance check's figure).
    const limitFigure = nodeEstimate ? nodeEstimate.credits : creditHold
    return (
      <RunProposalCard
        estimate={nodeEstimate ? nodeEstimate.credits : estimate}
        estimateStale={estimateStale}
        estimateUnchecked={nodeEstimate ? nodeEstimate.unchecked : estimateUnchecked}
        nodeCount={node ? 1 : nodeCount}
        nodeLabel={node?.label}
        balance={spendable}
        overLimit={runMode === "auto" && !estimateStale && limitFigure > autoRunLimit}
        overLimitHold={!nodeEstimate && creditHold > estimate ? creditHold : undefined}
        ceiling={autoRunLimit}
        wiredAssets={proposal.wiredAssets ?? []}
        onRun={startProposedRun}
        onSkip={skipProposedRun}
        disabled={isRunning}
      />
    )
  }

  if (runPhase === "running") {
    if (!executionId) return <AutoRunNotice estimate={estimate} ceiling={autoRunLimit} stale={estimateStale} />
    return (
      <RunningCard
        completed={execution?.completedNodes ?? 0}
        total={execution?.totalNodes ?? 0}
        credits={execution?.totalCreditsUsed ?? 0}
        onStop={stop}
      />
    )
  }

  if (runPhase === "succeeded") {
    return <RunSucceededCard credits={execution?.totalCreditsUsed ?? 0} />
  }

  if (runPhase === "failed") {
    return (
      <RunFailedCard
        credits={execution?.totalCreditsUsed ?? 0}
        failedStep={execution?.completedNodes != null ? execution.completedNodes + 1 : null}
        message={runFailureText(execution?.errorMessage, execution?.nodeStates)}
        walletRefusal={walletRefusalOfStates(execution?.nodeStates)}
        onFix={askForFix}
        disabled={streaming}
      />
    )
  }

  return null
}
