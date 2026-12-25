// @test-units-by-name prices the node types it names (generate-video, generate-video-pro, extend-video, upload-video)
import { describe, it, expect, vi } from "vitest"

/**
 * The editor keeps on a node the retired model it was saved on
 * (`__retiredChoices`, display memory for the note under its model). The run
 * estimate (what the Run button, the pre-run balance check and a published
 * app's listing quote) is the same with it as without it, whatever it holds.
 */

vi.mock("../../../lib/supabase.js", () => {
  const empty = () => {
    const chain: Record<string, unknown> = {}
    for (const m of ["select", "eq", "order", "range", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
    chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
    chain.maybeSingle = async () => ({ data: null, error: null })
    chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
    return chain
  }
  return { supabase: { from: () => empty(), rpc: async () => ({ data: null, error: null }) } }
})
vi.mock("../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  probeVideoSource: async () => ({ width: 1280, height: 720, durationSeconds: 10, videoDurationSeconds: 10 }),
}))
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: vi.fn() }, redis: {} }))
vi.mock("../../../lib/app-settings.js", () => ({ getAppSettings: async () => ({ cost_markup_percent: 40 }) }))
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => true,
}))

import { estimateWorkflowCreditsDetailed } from "../credits.js"

type Node = { id: string; type: string; data: Record<string, unknown> }

const graph = (held?: unknown): Node[] => {
  const memory = held === undefined ? {} : { __retiredChoices: held }
  return [
    { id: "src", type: "upload-video", data: { url: "https://cdn.example/source.mp4" } },
    { id: "gv", type: "generate-video", data: { provider: "veo3_lite", prompt: "a lighthouse", duration: 8, resolution: "1080p", ...memory } },
    { id: "gvr", type: "generate-video", data: { provider: "veo3.1", prompt: "a lighthouse", duration: 8, ...memory } },
    { id: "gvp", type: "generate-video-pro", data: { provider: "seedance-2-mini", prompt: "a chase", duration: 8, ...memory } },
    { id: "ext", type: "extend-video", data: { provider: "seedance-2-5-extend", prompt: "she turns", duration: 8, resolution: "720p", ...memory } },
  ]
}
const edges = [{ id: "e1", source: "src", target: "ext", sourceHandle: "video", targetHandle: "video" }]

describe("the run estimate of a node remembering a retired model", () => {
  it("is the estimate of the same node without the memory, node by node", async () => {
    const plain = await estimateWorkflowCreditsDetailed(graph(), edges)
    expect(plain.credits).toBeGreaterThan(0)
    for (const id of ["ext", "gv", "gvp", "gvr"]) expect(plain.perNode[id]?.credits, id).toBeGreaterThan(0)
    for (const held of [{ provider: "veo3.1" }, { provider: "seedance", model: "fast" }, 42, "veo3", null]) {
      const remembering = await estimateWorkflowCreditsDetailed(graph(held), edges)
      expect(remembering, JSON.stringify(held)).toEqual(plain)
    }
  })
})
