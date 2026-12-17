// @vitest-environment node
/**
 * A canvas graph that leaves the editor by hand (a copy's clipboard text, the
 * graph "Import as new" writes into a new row) drops what a deployment's
 * external wallet said about a run, as every save does, and keeps the rest:
 * a graph that holds none of it is written exactly as before.
 */
import { describe, expect, it } from "vitest"
import { withListedReferenceTaskTypes } from "@nodaro/shared/nodes"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { canvasClipboardText, importedWorkflowGraph } from "../canvas-graph-hand-off"

const REFUSAL = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/plans" }

function declinedNode(): WorkflowNode {
  return {
    id: "n1",
    type: "generate-image",
    position: { x: 10, y: 20 },
    data: {
      label: "Hero",
      prompt: "a red bicycle",
      executionStatus: "failed",
      errorMessage: "The shared wallet could not authorize this generation.",
      walletRefusal: REFUSAL,
      __listWalletRefusals: [REFUSAL, null],
      __listResultStamps: [{ clip: 1, walletRefusal: REFUSAL }, { clip: 2 }],
      errorHint: { kind: "credits", code: "external_wallet_denied", ...REFUSAL },
    },
  } as unknown as WorkflowNode
}

function cleanNode(): WorkflowNode {
  return {
    id: "n2",
    type: "generate-image",
    position: { x: 0, y: 0 },
    data: { label: "Plain", prompt: "a blue kite", errorMessage: "Provider timed out" },
  } as unknown as WorkflowNode
}

const EDGES = [{ id: "n1->n2", source: "n1", target: "n2" }] as unknown as WorkflowEdge[]

describe("a canvas copy's clipboard text", () => {
  it("drops what a deployment's wallet said, and keeps the node, its words and the edges", () => {
    const parsed = JSON.parse(canvasClipboardText("My flow", [declinedNode(), cleanNode()], EDGES)) as {
      __nodaro_clipboard: boolean
      name: string
      nodes: Array<{ id: string; data: Record<string, unknown> }>
      edges: unknown
    }
    expect(parsed.__nodaro_clipboard).toBe(true)
    expect(parsed.name).toBe("My flow")
    expect(parsed.edges).toEqual(EDGES)
    const [declined, clean] = parsed.nodes
    expect(declined.data).toEqual({
      label: "Hero",
      prompt: "a red bicycle",
      executionStatus: "failed",
      errorMessage: "The shared wallet could not authorize this generation.",
      __listResultStamps: [{ clip: 1 }, { clip: 2 }],
      errorHint: { kind: "credits", code: "external_wallet_denied" },
    })
    expect(clean).toEqual(JSON.parse(JSON.stringify(cleanNode())))
  })

  it("is the text it always was for a graph no wallet declined", () => {
    const nodes = [cleanNode()]
    expect(canvasClipboardText("My flow", nodes, EDGES)).toBe(JSON.stringify({ __nodaro_clipboard: true, name: "My flow", nodes, edges: EDGES }))
  })

  it("leaves the canvas's own nodes as they are", () => {
    const node = declinedNode()
    canvasClipboardText("My flow", [node], EDGES)
    expect((node.data as Record<string, unknown>).walletRefusal).toEqual(REFUSAL)
  })
})

describe("the graph Import as new writes", () => {
  it("drops what a deployment's wallet said, and keeps the rest", () => {
    const graph = importedWorkflowGraph([declinedNode()], EDGES)
    const [node] = graph.nodes as Array<{ data: Record<string, unknown> }>
    expect(node.data.walletRefusal).toBeUndefined()
    expect(node.data.__listWalletRefusals).toBeUndefined()
    expect(node.data.errorHint).toEqual({ kind: "credits", code: "external_wallet_denied" })
    expect(node.data.__listResultStamps).toEqual([{ clip: 1 }, { clip: 2 }])
    expect(node.data.prompt).toBe("a red bicycle")
    expect(graph.edges).toEqual(EDGES)
  })

  it("is the graph it always was for one no wallet declined", () => {
    const nodes = [cleanNode()]
    expect(importedWorkflowGraph(nodes, EDGES)).toEqual({
      nodes: JSON.parse(JSON.stringify(withListedReferenceTaskTypes(nodes))),
      edges: JSON.parse(JSON.stringify(EDGES)),
    })
  })
})
