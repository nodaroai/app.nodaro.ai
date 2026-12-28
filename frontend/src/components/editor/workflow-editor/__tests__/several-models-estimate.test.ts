import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"

// use-workflow-store imports @xyflow/react; mock the change-appliers it uses.
vi.mock("@xyflow/react", () => ({
  applyNodeChanges: (_c: unknown, n: unknown) => n,
  applyEdgeChanges: (_c: unknown, e: unknown) => e,
  addEdge: (c: Record<string, unknown>, e: unknown[]) => [...e, { ...c, id: "e1" }],
}))

import { withWiredSettings } from "@nodaro/shared/nodes"
import { decodeProviderItem, planFanOut } from "@nodaro/shared/workflow"

import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { useSeveralModelsPriceIds } from "@/hooks/use-several-models-price-ids"
import { useWiredSettings } from "@/hooks/use-wired-settings"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

import { carriedEdges } from "../carried-edges"
import { estimateRunCreditLines, runModelIds } from "../estimate-run-credits"
import { getListFanOutForNode } from "../node-input-resolver"
import { nodeRunCount } from "../node-run-count"

/**
 * An image node that names several models runs once on each. A list of more than
 * one item runs it once per item instead, on its own model, and a Provider wired
 * into its Settings, straight or through a Teleport pair, leaves that one. A
 * Provider mapped onto its model leaves a run per model named, each on the
 * mapped one. The figure of a run, the prices asked for it and the figure on the
 * node's own button all follow the run's plan.
 */
const IMAGE = "image"
const [OWN, OTHER, WIRED] = ["nano-banana", "nano-banana-pro", "seedream"]

const node = (id: string, type: string, data: Record<string, unknown>) => ({ id, type, position: { x: 0, y: 0 }, data }) as WorkflowNode
const edge = (source: string, sourceHandle: string, targetHandle: string) => ({ id: `${source}-${targetHandle}`, source, sourceHandle, target: IMAGE, targetHandle }) as WorkflowEdge

/** A List of these rows, the first cell of each in the column that is wired. */
const listOf = (rows: readonly (readonly string[])[]) => node("prompts", "list", { columns: [{ handleId: "c1", type: "text" }, { handleId: "c2", type: "text" }], rows })
const list = (items: number) => listOf(Array.from({ length: items }, (_, i) => [`prompt ${i + 1}`]))
const image = (data: Record<string, unknown> = {}) => node(IMAGE, "generate-image", { prompt: "a fox", provider: OWN, providers: [OWN, OTHER], ...data })
const fromList = edge("prompts", "c1", "prompt")
const settings = node("model", "provider", { provider: WIRED })
const fromSettings = edge("model", "out", "settings")
const pair = [node("send", "teleport-send", {}), node("receive", "teleport-receive", {})]
const throughPair = [
  { ...edge("model", "out", "in"), target: "send" },
  { ...edge("send", "out", "in"), target: "receive", data: { teleporter: true } },
  edge("receive", "out", "settings"),
] as WorkflowEdge[]
const mapped = { fieldMappings: { provider: { sourceNodeId: "model" } } }

const CASES = [
  { name: "no list: each model", nodes: [image()], edges: [], runs: [OWN, OTHER] },
  { name: "a Repeat count: each model that often", nodes: [image({ repeatCount: 2 })], edges: [], runs: [OWN, OWN, OTHER, OTHER] },
  { name: "a List of one item: each model", nodes: [list(1), image()], edges: [fromList], runs: [OWN, OTHER] },
  { name: "a List of three items: its own model for each", nodes: [list(3), image()], edges: [fromList], runs: [OWN, OWN, OWN] },
  { name: "a List of one item and a blank row: each model", nodes: [listOf([["a fox"], [" "]]), image()], edges: [fromList], runs: [OWN, OTHER] },
  { name: "a List of two items and two blank rows: its own model for each item", nodes: [listOf([["a fox"], [""], ["a hare"], [""]]), image()], edges: [fromList], runs: [OWN, OWN] },
  { name: "a List whose other column is the longer one: each model", nodes: [listOf([["a fox", "red"], ["", "green"], ["", "blue"]]), image()], edges: [fromList], runs: [OWN, OTHER] },
  { name: "a List of blank rows: each model", nodes: [listOf([[""], [""], [""]]), image()], edges: [fromList], runs: [OWN, OTHER] },
  { name: "a List of three items and a Repeat count", nodes: [list(3), image({ repeatCount: 2 })], edges: [fromList], runs: Array(6).fill(OWN) as string[] },
  { name: "a Provider wired into Settings: the one it names", nodes: [settings, image()], edges: [fromSettings], runs: [WIRED] },
  { name: "the same Provider through a Teleport pair: the one it names", nodes: [settings, ...pair, image()], edges: throughPair, runs: [WIRED] },
  { name: "a Provider mapped onto the model: a picture per model named, each on the mapped one", nodes: [settings, image(mapped)], edges: [], runs: [WIRED, WIRED] },
  { name: "a Provider mapped onto the model, behind a List of three items", nodes: [settings, list(3), image(mapped)], edges: [fromList], runs: [WIRED, WIRED, WIRED] },
]

/** The credit id of one picture on a model. */
const idOf = (provider: string) => getModelIdentifier(image({ provider, providers: undefined }), [], [])!
const PRICES: Record<string, number> = { [idOf(OWN)]: 7, [idOf(OTHER)]: 100, [idOf(WIRED)]: 3000 }
const total = (models: readonly string[]) => models.reduce((sum, model) => sum + PRICES[idOf(model)]!, 0)

describe("an image node of two models", () => {
  it("has a price of its own on each model", () => {
    expect(Object.keys(PRICES)).toHaveLength(3)
  })

  it.each(CASES)("$name: quoted for the pictures the run makes", ({ nodes, edges, runs }) => {
    const self = nodes.find((n) => n.id === IMAGE)!
    const asRun = (data: object) => withWiredSettings({ ...self, data }, nodes, carriedEdges(nodes, edges)).data as Record<string, unknown>
    const plan = planFanOut(getListFanOutForNode(self, nodes, edges), self.type!, asRun(self.data))
    const model = (item: string) => asRun({ ...self.data, provider: decodeProviderItem(item) ?? self.data.provider }).provider
    expect((plan?.items ?? [""]).map(model)).toEqual(runs)

    const [line] = estimateRunCreditLines([self], nodes, edges, (id) => PRICES[id])
    expect(line!.credits).toBe(total(runs))
    expect(runModelIds([self], nodes, edges).filter((id) => id in PRICES).sort()).toEqual([...new Set(runs)].map(idOf).sort())
  })

  describe("the figure on its Run button", () => {
    beforeEach(() => act(() => useWorkflowStore.setState({ nodes: [], edges: [] } as never)))

    it.each(CASES)("$name", ({ nodes, edges, runs }) => {
      act(() => useWorkflowStore.setState({ nodes, edges } as never))
      const self = nodes.find((n) => n.id === IMAGE)!
      const { several, own } = renderHook(() => ({
        several: useSeveralModelsPriceIds(IMAGE),
        own: useWiredSettings(IMAGE, "generate-image", self.data as Record<string, unknown>).priced,
      })).result.current
      // One press is the models it runs, or its own; the button shows it once per item and repeat.
      const press = several.length > 0 ? several : [idOf(String(own.provider))]
      expect(press.reduce((sum, id) => sum + PRICES[id]!, 0) * nodeRunCount(self, nodes, edges)).toBe(total(runs))
    })
  })

  it("counts the pictures wired into it on each model, on the button as in the run", () => {
    const pictures = [1, 2, 3].map((n) => node(`p${n}`, "upload-image", { url: `https://cdn.example.com/${n}.png` }))
    const models = ["gpt-image-2-6-flare", "flux-2-pro", "seedream-5-pro"]
    const self = image({ provider: models[0], providers: models })
    const nodes = [...pictures, self]
    const edges = pictures.map((p) => edge(p.id, "image", "references"))
    act(() => useWorkflowStore.setState({ nodes, edges } as never))
    const ids = renderHook(() => useSeveralModelsPriceIds(IMAGE)).result.current
    expect(ids).toEqual(["gpt-image-2-6-flare-i2i:medium:1K:3ref", "flux-2-pro:1MP:3ref", "seedream-5-pro-i2i"])
    expect(runModelIds([self], nodes, edges)).toEqual(expect.arrayContaining([...ids]))
  })
})
