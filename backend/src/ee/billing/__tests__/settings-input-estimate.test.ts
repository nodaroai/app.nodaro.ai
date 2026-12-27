/**
 * A node's Settings input sets its model and length at run time (the
 * orchestrator resolves it before it reserves), so the workflow estimate must
 * price the wired values too — an estimate below the reservation lets a run
 * start on a balance that cannot pay for it.
 */
import { describe, it, expect, vi } from "vitest"

// The run's own entry point prices from the code's rows here, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import { CreditsService, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"

const video: EstimateNode = { id: "v", type: "generate-video", data: { label: "Video", provider: "seedance-2-fast", duration: 4 } }
const length: EstimateNode = { id: "len", type: "duration", data: { label: "Duration", seconds: 60 } }
const veo: EstimateNode = { id: "veo", type: "provider", data: { label: "Provider", category: "video", provider: "veo3" } }
const wired: EstimateEdge[] = [
  { source: "len", target: "v", targetHandle: "settings" },
  { source: "veo", target: "v", targetHandle: "settings" },
]
const asRun: EstimateNode = { ...video, data: { ...video.data, provider: "veo3", duration: 8 } }

describe("workflow estimate — parameter nodes", () => {
  // A Provider node's data names a model; it must not be priced as a run of it.
  it("charges nothing for the settings nodes themselves", () => {
    expect(CreditsService.estimateWorkflowBaseCredits([length, veo], [])).toBe(0)
  })

  // The estimate skips every parameter type on the claim that none is ever
  // charged; a priced one would silently drop out of every estimate.
  it("no parameter node type has a price", () => {
    expect([...PARAMETER_NODE_TYPES].filter((type) => STATIC_CREDIT_COSTS[type] !== undefined)).toEqual([])
  })
})

describe("workflow estimate — Settings input", () => {
  it("prices the wired model at the length the run renders", () => {
    const quoted = CreditsService.estimateWorkflowBaseCredits([video, length, veo], wired)
    expect(quoted).toBe(CreditsService.estimateWorkflowBaseCredits([asRun], []))
    expect(quoted).not.toBe(CreditsService.estimateWorkflowBaseCredits([video], []))
  })

  it("prices a model that comes through a Teleport pair, or is mapped onto the node, as one on a wire", async () => {
    const saved: EstimateNode = { ...video, data: { ...video.data, duration: 8 } }
    const pair: EstimateNode[] = [{ id: "send", type: "teleport-send", data: {} }, { id: "receive", type: "teleport-receive", data: {} }]
    const throughPair = [
      { source: "veo", target: "send", targetHandle: "in" },
      { source: "send", target: "receive", targetHandle: "in", data: { teleporter: true } },
      { source: "receive", target: "v", targetHandle: "settings" },
    ] as EstimateEdge[]
    const mapped: EstimateNode = { ...saved, data: { ...saved.data, fieldMappings: { provider: { sourceNodeId: "veo" } } } }
    const right = await CreditsService.estimateWorkflowCredits([asRun], [])
    expect(await CreditsService.estimateWorkflowCredits([saved, veo, ...pair], throughPair)).toBe(right)
    expect(await CreditsService.estimateWorkflowCredits([mapped, veo], [])).toBe(right)
    expect(right).not.toBe(await CreditsService.estimateWorkflowCredits([saved], []))
  })

  it("an image node of three models makes one run on a wired one, and three on one mapped onto its model", () => {
    const image: EstimateNode = { id: "v", type: "generate-image", data: { label: "Image", prompt: "a fox", provider: "nano-banana", providers: ["nano-banana", "seedream", "gpt-image"] } }
    const banana: EstimateNode = { id: "model", type: "provider", data: { label: "Provider", provider: "nano-banana-pro" } }
    const one = CreditsService.estimateWorkflowBaseCredits([{ ...image, data: { ...image.data, provider: "nano-banana-pro", providers: undefined } }], [])
    expect(CreditsService.estimateWorkflowBaseCredits([image, banana], [{ source: "model", target: "v", targetHandle: "settings" }])).toBe(one)
    const mapped: EstimateNode = { ...image, data: { ...image.data, fieldMappings: { provider: { sourceNodeId: "model" } } } }
    expect(CreditsService.estimateWorkflowBaseCredits([mapped, banana], [])).toBe(3 * one)
  })

  it("prices a node as stored when the caller has no edges", () => {
    expect(CreditsService.estimateWorkflowBaseCredits([video, length, veo])).toBe(
      CreditsService.estimateWorkflowBaseCredits([video]),
    )
  })

  it("ignores a settings node wired into another input", () => {
    const elsewhere: EstimateEdge[] = [{ source: "veo", target: "v", targetHandle: "prompt" }]
    expect(CreditsService.estimateWorkflowBaseCredits([video, veo], elsewhere)).toBe(
      CreditsService.estimateWorkflowBaseCredits([video], []),
    )
  })
})
