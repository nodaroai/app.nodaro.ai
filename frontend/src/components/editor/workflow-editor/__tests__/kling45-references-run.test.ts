// @test-watches backend/src/providers/kie/__tests__/fixtures/kling45-reference-graphs.json
/**
 * The canvas Run of a Kling 4.5 Preview video node with reference pictures
 * (decided 2026-12-27), on real graphs through the editor's own input
 * resolver: uploads on the frame and reference handles, and a Character or a
 * Location on the Assets handle, whose picture the run attaches as a reference
 * picture too. Each graph and the request it must send are one fixture that
 * the workflow run's test reads as well (backend
 * kling45-references-paths.test.ts), so the editor's Run and a workflow run of
 * the same wiring are held to the same lane, frames and picture list.
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act } from "@testing-library/react"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))

const api = vi.hoisted(() => ({ generateVideo: vi.fn(), textToVideo: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  generateVideo: api.generateVideo,
  textToVideo: api.textToVideo,
}))

import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { executeNode } from "../execute-node"
import { seedanceRefQuoteRequest } from "@/lib/seedance-ref-quote"
import { countVideoReferencePictureWires } from "@nodaro/shared/models"

interface Expected { lane: "image" | "text"; startFrame: string | null; endFrame: string | null; referenceImages: string[] }
interface Graph { name: string; node: "image-to-video" | "generate-video" | "text-to-video"; start: boolean; end: boolean; references: number; character: boolean; location: boolean; prompt: string; expect: Expected }
const FIXTURE = JSON.parse(readFileSync(resolve(__dirname, "../../../../../../backend/src/providers/kie/__tests__/fixtures/kling45-reference-graphs.json"), "utf8")) as {
  urls: { start: string; end: string; character: string; location: string; references: string[] }
  graphs: Graph[]
}
const URLS = FIXTURE.urls

const ctx = {
  userId: "u1",
  projectId: "p1",
  trackInterval: (i: unknown) => i,
  untrackInterval: (i: unknown) => clearInterval(i as ReturnType<typeof setInterval>),
  save: vi.fn(),
  setIsRunning: vi.fn(),
  isWorkflowStale: () => false,
  isStorageError: () => false,
  setShowStorageExceeded: vi.fn(),
  setStorageExceededData: vi.fn(),
  setShowInsufficientCredits: vi.fn(),
} as never

interface SentRequest { provider?: string; startFrameUrl?: string; imageUrl?: string; endFrameUrl?: string; referenceImageUrls?: string[] }

/** The fixture's graph as the canvas holds it. */
function canvas(g: Graph): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  const unified = g.node === "generate-video"
  const nodes: unknown[] = [{ id: "vid", type: g.node, position: { x: 0, y: 0 }, data: { label: "Clip", provider: "kling-4-5-preview", duration: 5, resolution: "1080p", prompt: g.prompt } }]
  const edges: unknown[] = []
  const upload = (id: string, url: string, targetHandle: string) => {
    nodes.push({ id, type: "upload-image", position: { x: 0, y: 0 }, data: { label: id, url } })
    edges.push({ id: `${id}->vid`, source: id, target: "vid", sourceHandle: null, targetHandle })
  }
  if (g.start) upload("start", URLS.start, unified ? "startFrame" : "image")
  if (g.end) upload("end", URLS.end, "endFrame")
  for (let i = 0; i < g.references; i++) upload(`r${i + 1}`, URLS.references[i]!, unified ? "imageReferences" : "references")
  if (g.character) {
    nodes.push({ id: "maya", type: "character", position: { x: 0, y: 0 }, data: { label: "Maya", characterName: "Maya", defaultAssetUrl: URLS.character, canonicalDescription: "Short silver hair, green coat" } })
    edges.push({ id: "maya->vid", source: "maya", target: "vid", sourceHandle: "characterRef", targetHandle: "assets" })
  }
  if (g.location) {
    nodes.push({ id: "loc", type: "location", position: { x: 0, y: 0 }, data: { label: "Old Library", locationName: "Old Library", sourceImageUrl: URLS.location } })
    edges.push({ id: "loc->vid", source: "loc", target: "vid", sourceHandle: "locationRef", targetHandle: "assets" })
  }
  return { nodes: nodes as WorkflowNode[], edges: edges as WorkflowEdge[] }
}

/** Run the graph's video node; resolves with the lane its Run takes and what that lane sends. */
async function run(g: Graph): Promise<Expected | { refused: true }> {
  act(() => useWorkflowStore.setState(canvas(g) as never))
  const p = executeNode(useWorkflowStore.getState().nodes[0]!, ctx).catch(() => undefined)
  await vi.advanceTimersByTimeAsync(2_100)
  await p
  const calls = api.generateVideo.mock.calls.length + api.textToVideo.mock.calls.length
  if (calls === 0) return { refused: true }
  expect(calls).toBe(1)
  if (api.generateVideo.mock.calls.length === 1) {
    const sent = api.generateVideo.mock.calls[0]![0] as SentRequest
    expect(sent.provider).toBe("kling-4-5-preview")
    return { lane: "image", startFrame: (sent.startFrameUrl ?? sent.imageUrl) || null, endFrame: sent.endFrameUrl || null, referenceImages: sent.referenceImageUrls ?? [] }
  }
  // textToVideo(prompt, provider, userId, options): the text lane sends no frame.
  const [, provider, , options] = api.textToVideo.mock.calls[0]! as [string, string, string, SentRequest]
  expect(provider).toBe("kling-4-5-preview")
  return { lane: "text", startFrame: null, endFrame: null, referenceImages: options.referenceImageUrls ?? [] }
}

beforeEach(() => {
  vi.useFakeTimers()
  for (const fn of [api.generateVideo, api.textToVideo]) {
    fn.mockReset()
    fn.mockRejectedValue(new Error("sent-sentinel"))
  }
})
afterEach(() => {
  vi.useRealTimers()
})

describe("a Kling 4.5 Preview Run sends what a workflow run of the same wiring sends", () => {
  it.each(FIXTURE.graphs.map((g) => [`${g.node}: ${g.name}`, g] as const))("%s", async (_name, g) => {
    expect(await run(g)).toEqual(g.expect)
  })
})

// The price the Run button asks the server for: the request it quotes carries
// the pictures the Run sends, a wired Character's or Location's included, so a
// routed model's run with pictures is quoted at the price it is held at.
describe("the Run's quote carries the pictures the Run sends", () => {
  it.each(FIXTURE.graphs.map((g) => [`${g.node}: ${g.name}`, g] as const))("%s", (_name, g) => {
    const { nodes, edges } = canvas(g)
    const quote = seedanceRefQuoteRequest(nodes[0]!, nodes, edges, new Set(), true)?.runQuote
    expect(quote).toBeDefined()
    expect(quote!.type).toBe(g.expect.lane === "image" ? "generate-video" : "text-to-video")
    expect((quote!.params.referenceImageUrls as string[] | undefined) ?? []).toEqual(g.expect.referenceImages)
  })
})

// What the panel's levers and prompt counter read: any wire that brings the run a picture.
describe("the wires counted as bringing a picture agree with the Run", () => {
  it.each(FIXTURE.graphs.map((g) => [`${g.node}: ${g.name}`, g] as const))("%s", (_name, g) => {
    const { edges } = canvas(g)
    expect(countVideoReferencePictureWires("kling-4-5-preview", edges, "vid") > 0).toBe(g.expect.referenceImages.length > 0)
  })
})
