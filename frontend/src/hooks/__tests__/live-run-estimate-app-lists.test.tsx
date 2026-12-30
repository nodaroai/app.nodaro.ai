/**
 * The price on a published app's page follows the rows its user enters in the
 * app's Lists. The page keeps them as `items`, a text per row, beside the
 * `columns` and `rows` the List was saved with: the run reads what was entered,
 * and so does the price, on the desktop page and the phone's alike (both show
 * this one figure).
 */
import { describe, expect, it, vi } from "vitest"
import { renderHook, waitFor } from "@testing-library/react"

vi.mock("@/components/editor/config-panels/helpers", () => ({
  getModelIdentifier: (n: { type?: string }) => n.type ?? "",
}))

import { getInputNodes } from "@nodaro/shared/apps"
import { makeEmptyInputs, makeSnapshotInputs } from "@/components/app-runner/types"
import { migrateListLoopNodes } from "@/lib/list-loop-migration"
import { workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import { applyRunInputValues, computeLiveRunEstimate, useLiveRunEstimate } from "../use-live-run-estimate"

type Inputs = Record<string, Record<string, unknown>>

const PRICES: Record<string, number> = { "generate-image": 10, "modify-image": 7 }
const priceOf = (id: string) => PRICES[id]
/** One row: a picture made, and that picture changed. */
const ROW = 10 + 7

const savedList = (id: string, cells: string[]) =>
  workflowNode(id, "loop", {
    presentationInput: true,
    columns: [{ id: `${id}-c`, name: id, handleId: `col_${id}`, type: "text" }],
    rows: cells.map((cell) => [cell]),
    fieldMappings: {},
  })

// The app as its page loads it: two Lists of one column, saved with three rows each.
const { nodes, edges } = migrateListLoopNodes(
  [
    savedList("subjects", ["a cat", "a dog", "a fox"]),
    savedList("places", ["a beach", "a forest", "a city"]),
    workflowNode("make", "generate-image"),
    workflowNode("change", "modify-image", { presentationOutput: true }),
  ],
  [
    workflowEdge("subjects", "make", { sourceHandle: "col_subjects", targetHandle: "prompt" }),
    workflowEdge("make", "change", { sourceHandle: "image", targetHandle: "image", data: { outputMode: "each" } }),
    workflowEdge("places", "change", { sourceHandle: "col_places", targetHandle: "prompt" }),
  ],
)
const inputNodes = getInputNodes(nodes, true)

const entered = (subjects: string[], places: string[] = subjects): Inputs => ({ subjects: { items: subjects }, places: { items: places } })
const priced = (inputValues: Inputs) => computeLiveRunEstimate({ nodes, edges, inputValues }, priceOf).total

describe("an app's live price, by the rows entered in its Lists of one column", () => {
  it("asks for both Lists", () => {
    expect(inputNodes.map((n) => [n.id, n.type])).toEqual([["subjects", "list"], ["places", "list"]])
  })

  it("the creator's own rows: as many as were saved", () => {
    expect(priced(makeSnapshotInputs(inputNodes))).toBe(3 * ROW)
  })

  it.each([
    ["one row", ["a"], 1],
    ["fewer rows than saved", ["a", "b"], 2],
    ["more rows than saved", ["a", "b", "c", "d"], 4],
  ])("%s", (_name, rows, runs) => {
    expect(priced(entered(rows))).toBe(runs * ROW)
  })

  it("a row left empty runs nothing, and is not counted", () => {
    expect(priced(entered(["a", "", "c", " "]))).toBe(2 * ROW)
  })

  it("a new run, nothing entered yet: the one row it takes to start", () => {
    expect(priced(makeEmptyInputs(inputNodes))).toBe(ROW)
    expect(priced(entered(["", "", ""]))).toBe(ROW)
  })

  it("one List filled and the other still empty: the rows of the filled one", () => {
    expect(priced(entered(["a", "b"], [""]))).toBe(2 * ROW)
  })

  it("the saved app keeps its rows", () => {
    const before = structuredClone(nodes)
    const asRun = applyRunInputValues(nodes, entered(["a"]))[0]!.data as Record<string, unknown>
    expect(asRun.rows).toEqual([["a"]])
    expect(asRun).not.toHaveProperty("items")
    priced(entered(["", ""]))
    expect(nodes).toEqual(before)
  })

  it("a table of several columns, whose card sends whole rows, is priced by those", () => {
    const table = workflowNode("t", "list", {
      presentationInput: true,
      columns: [{ id: "a", name: "A", handleId: "col_a", type: "text" }, { id: "b", name: "B", handleId: "col_b", type: "text" }],
      rows: [["1", "2"], ["3", "4"], ["5", "6"]],
      fieldMappings: {},
    })
    const app = { nodes: [table, workflowNode("make", "generate-image")], edges: [workflowEdge("t", "make", { sourceHandle: "col_a", targetHandle: "prompt" })] }
    expect(computeLiveRunEstimate({ ...app, inputValues: { t: { rows: [["1", "2"], ["3", "4"]] } } }, priceOf).total).toBe(2 * 10)
  })
})

describe("the figure both app pages show", () => {
  it("moves as rows are added and removed", async () => {
    const deps = { getCachedCredits: priceOf, prefetchModelCredits: async () => {} }
    const { result, rerender } = renderHook(({ inputValues }: { inputValues: Inputs }) => useLiveRunEstimate({ nodes, edges, inputValues, enabled: true }, deps), {
      initialProps: { inputValues: makeEmptyInputs(inputNodes) },
    })
    expect(result.current).toBe(ROW)
    rerender({ inputValues: entered(["a", "b", "c", "d"]) })
    await waitFor(() => expect(result.current).toBe(4 * ROW))
    rerender({ inputValues: entered(["a", "b"]) })
    await waitFor(() => expect(result.current).toBe(2 * ROW))
  })
})
