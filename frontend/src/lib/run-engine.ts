/**
 * Which run a price is for. Every price and default size the editor shows is
 * asked with the ids of the nodes its run executes (`rerunIds`), and the set
 * says which engine runs them too: a node's own Run is the browser's, every
 * other run the server's. The two read a canvas alike, but the server keeps
 * nothing of a Teleport or a Preview that its run leaves out. Whoever prices the
 * run says which it is. The number of its nodes does not: a toolbar's run may
 * have one node to execute as well.
 */
import type { RunGroup, VideoRunStart } from "@nodaro/render-rules"
import type { WorkflowNode } from "@/types/nodes"
import { RUN_WAITS_FOR_INPUT_KEY } from "@nodaro/shared/workflow"

export type RunEngine = "browser" | "server"

/** The ids of a run the browser makes. */
class BrowserRunIds extends Set<string> {}

/** No upstream node re-runs: a single-node estimate (a node's pill, its Run button). */
export const NO_RERUNS: ReadonlySet<string> = new BrowserRunIds()

/** The ids of the nodes a run executes, made by `engine`. */
export function runIdsOf(executable: readonly WorkflowNode[], engine: RunEngine): ReadonlySet<string> {
  const ids = executable.map((node) => node.id)
  return engine === "browser" ? new BrowserRunIds(ids) : new Set(ids)
}

/** Whether the browser makes this run. With no ids it is a node's own price: of its own Run. */
export const runsInBrowser = (rerunIds: ReadonlySet<string>): boolean => rerunIds.size === 0 || rerunIds instanceof BrowserRunIds

/**
 * Set to true on a node of a PRICED VIEW of an app's graph, never stored or
 * sent: an input still empty, which the app's page waits for before it lets
 * the run start. The run will have it, so it is priced as filled.
 */
export const RUN_WAITS_FOR_INPUT = RUN_WAITS_FOR_INPUT_KEY

/** One of the runs of a node: the row it is on, where a list makes the runs, and what a video starts from in it. */
export interface PricedRun {
  readonly row: number | undefined
  readonly start: VideoRunStart | undefined
  /** The pictures a video sends in it (`RunGroup.sent`). */
  readonly sent?: RunGroup["sent"]
  /** It stands for the runs that are not told apart: what a long list brings them is not known. */
  readonly isRest?: boolean
}

/**
 * Set on a node of a PRICED VIEW of a graph, never stored or sent: the price is
 * for this one of its runs, which get other inputs than the rest (`priced-groups.ts`).
 */
export const PRICED_AS_RUN = "__pricedAsRun"

export const runPricedOf = ({ data }: Pick<WorkflowNode, "data">): PricedRun | undefined =>
  (data as Readonly<Record<string, unknown>> | undefined)?.[PRICED_AS_RUN] as PricedRun | undefined
