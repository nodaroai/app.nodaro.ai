/**
 * What a deployment's external wallet said when it declined a node's run, on
 * the node while the session lasts (`walletRefusal`: run state a save never
 * keeps; the node's strip, `NodePolicyOverlay`, tells its reason under the
 * card's own sentence).
 *
 * Written in one place for every single run of a node, whoever started it (a
 * Run click, auto-execute, the AI writer, a Sub-Workflow's child): where that
 * run's promise rejects, in `executeNode` (execute-node.ts). No executor and
 * no caller writes it for itself. A list batch writes its node's from its rows
 * as it ends (list-execution.ts), and a failed job's poll writes it with the
 * failure (poll-job.ts).
 *
 * Forgotten as a run starts: here for a direct call, and by the one merge for
 * every write that sets a node pending or running (lib/node-data-merge.ts),
 * so an earlier run's refusal never stands over a later, unrelated failure.
 *
 * The node's store is handed in (`NodeRunStore`), never imported: the store
 * loads the editor's executors, so importing it here would pull this module
 * into their import cycle.
 */
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import { walletRefusalOf } from "@/lib/wallet-refusal-copy"

/** The node data a run reads and writes, as `executeNode` hands it in (the workflow store). */
export interface NodeRunStore {
  dataOf(nodeId: string): Readonly<Record<string, unknown>> | undefined
  updateNodeData(nodeId: string, patch: { readonly walletRefusal: ExternalWalletRefusal | undefined }): void
}

/** A run of the node starts: what a wallet said about an earlier one no longer stands. Nothing when the node holds none. */
export function forgetNodeWalletRefusal(store: NodeRunStore, nodeId: string): void {
  if (store.dataOf(nodeId)?.walletRefusal === undefined) return
  store.updateNodeData(nodeId, { walletRefusal: undefined })
}

/**
 * A run of the node rejected with `carrier`. When a deployment's wallet declined it with something
 * kept, and the run left the node failed (or in its own optimistic "pending", which its caller
 * turns to "failed"), the node holds the refusal. Nothing for any other failure, for a node the
 * run no longer owns (a Stop, a later run moved it on), or for one that holds it already (a poll
 * wrote it with the failure).
 */
export function tellNodeWalletRefusal(store: NodeRunStore, nodeId: string, carrier: unknown): void {
  const walletRefusal = walletRefusalOf(carrier)
  if (walletRefusal === undefined) return
  const data = store.dataOf(nodeId)
  const status = data?.executionStatus
  if ((status !== "failed" && status !== "pending") || data?.walletRefusal !== undefined) return
  store.updateNodeData(nodeId, { walletRefusal })
}
