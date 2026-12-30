/**
 * What the node's own Run sends for each of its runs, through the editor's own
 * planning, routing and request building: the requests are read where they
 * leave the page. The file that uses it mocks `poll-job` (`sendsAndEnds`), so a
 * run ends once its request is out.
 */
import { withWiredSettings } from "@nodaro/shared/nodes"
import { planFanOut } from "@nodaro/shared/workflow"
import { vi } from "vitest"

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"

import { executeNode } from "../execute-node"
import { executeNodeForList } from "../list-execution"
import { getListFanOutForNode } from "../node-input-resolver"
import { runGraph } from "../run-graph"

interface Canvas {
  readonly nodes: readonly { readonly id: string; readonly type?: string; readonly data?: Record<string, unknown>; readonly parentId?: string }[]
  readonly edges: readonly { readonly source: string; readonly target: string }[]
}

/** One run: the request it sends, or what a step without a request writes on its node, or why it is refused. */
export interface BrowserRun {
  readonly path?: string
  readonly body?: Record<string, unknown>
  readonly makes?: Record<string, unknown>
  readonly refused?: string
}

/** Requests that ask about a run and start none. */
const ASKS = /\/(?:credits|uploads|availability|settings|profile|moderate|jobs)(?:\/|$|\?)/

/** Every run of the node's own Run, in order. */
export async function browserRunsOf(canvas: Canvas, asked: string): Promise<BrowserRun[]> {
  const sent: BrowserRun[] = []
  const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 422, headers: { "Content-Type": "application/json" } })
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input instanceof Request ? input.url : input).replace(/^https?:\/\/[^/]*/, "")
    if (typeof init?.body === "string" && !ASKS.test(path)) sent.push({ path, body: JSON.parse(init.body) as Record<string, unknown> })
    return answer({ error: { code: "ends_here", message: "ends here" } })
  })
  const drawn = canvas.nodes.map((node) => ({ position: { x: 0, y: 0 }, ...node })) as unknown as WorkflowNode[]
  useWorkflowStore.setState({ nodes: drawn, edges: canvas.edges as unknown as WorkflowEdge[] })
  const { nodes, edges } = runGraph()
  const node = nodes.find(({ id }) => id === asked)!
  const before = node.data as Record<string, unknown>
  const plan = planFanOut(getListFanOutForNode(node, nodes, edges), node.type ?? "", withWiredSettings(node, nodes, edges).data as Record<string, unknown>)
  let refused: string | undefined
  // One run at a time: the first that ends in an error would stop the ones beside it.
  for (const [k, item] of (plan?.items ?? [undefined]).entries()) {
    const already = sent.length
    refused = undefined
    useWorkflowStore.setState({ nodes: drawn })
    const one = plan && { items: [item!], rows: [plan.rows[k]], targetHandle: plan.targetHandle, ...("wireIds" in plan && { wireIds: plan.wireIds }) }
    await (one ? executeNodeForList(node, one.items, executionContext(), one) : executeNode(node, executionContext())).catch((error: unknown) => { refused = error instanceof Error ? error.message : String(error) })
    if (sent.length > already) {
      sent.length = already + 1
      continue
    }
    const after = useWorkflowStore.getState().nodes.find(({ id }) => id === asked)?.data as Record<string, unknown>
    const written = Object.fromEntries(Object.entries(after).filter(([key, value]) => value !== before[key] && !/^(?:execution|error|current|__list(?!Results)|__current)/.test(key)))
    sent.push(refused === undefined ? { makes: written } : { refused })
  }
  vi.unstubAllGlobals()
  return sent
}
