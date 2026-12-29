/**
 * A Webhook Output behind a list sends one request per item, and every wire into
 * it goes by that item's row: also one on which nothing is set, as in a workflow run.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }))
vi.mock("../poll-job", async (importOriginal) => ({ ...(await importOriginal<typeof import("../poll-job")>()) }))

import { browserRunsOf } from "./list-run-requests"

const PICTURES = ["a", "b", "c"].map((name) => `https://cdn.example.com/${name}.png`)
const nodes = [
  { id: "stories", type: "list", data: { columns: [{ id: "c", name: "Items", handleId: "col_c", type: "text" }], rows: [["one"], ["two"], ["three"]] } },
  { id: "made", type: "generate-image", data: { generatedImageUrl: PICTURES[2], generatedResults: PICTURES.map((url, k) => ({ url, jobId: `job-${k}`, timestamp: k })), activeResultIndex: 2 } },
  { id: "run", type: "webhook-output", data: { url: "https://hooks.example.com/in", params: [{ id: "story", name: "story", type: "text" }, { id: "picture", name: "picture", type: "image" }] } },
]
const wires = (picture?: Record<string, unknown>) => [
  { id: "e1", source: "stories", sourceHandle: "col_c", target: "run", targetHandle: "story", data: { outputMode: "each" } },
  { id: "e2", source: "made", sourceHandle: "image", target: "run", targetHandle: "picture", ...(picture && { data: picture }) },
]
const payloads = async (edges: ReturnType<typeof wires>) => (await browserRunsOf({ nodes, edges }, "run")).map(({ body }) => body?.payload)

describe("a Webhook Output behind a list", () => {
  it("sends each item with the picture of its row", async () => {
    expect(await payloads(wires())).toEqual([
      { story: "one", picture: PICTURES[0] },
      { story: "two", picture: PICTURES[1] },
      { story: "three", picture: PICTURES[2] },
    ])
  })

  it("sends the item its wire names with every request", async () => {
    expect((await payloads(wires({ outputMode: "item", itemIndex: "2" }))).map((payload) => (payload as { picture: string }).picture)).toEqual([PICTURES[1], PICTURES[1], PICTURES[1]])
  })
})
