import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({ apiJson: vi.fn() }))
vi.mock("@/lib/api", () => ({ apiJson: m.apiJson }))

import { splitIntoLayersApi } from "../api"
import { definition } from "../definition.generated"

beforeEach(() => { m.apiJson.mockReset().mockResolvedValue({ jobId: "job-1" }) })

const call = (body: Record<string, unknown>) => [`/v1/${definition.type}`, { body, workflowId: true, label: "apiErr.startSplitIntoLayers" }]

describe("splitIntoLayersApi", () => {
  it("POSTs the image, Max layers, the size, the description and the user as a workflow job", async () => {
    await expect(splitIntoLayersApi({ imageUrl: "https://media.test/a.png", maxLayers: 12, size: "2K", prompt: "the logo" }, "user-1")).resolves.toEqual({ jobId: "job-1" })
    expect(m.apiJson).toHaveBeenCalledWith(...call({ imageUrl: "https://media.test/a.png", maxLayers: 12, size: "2K", prompt: "the logo", userId: "user-1" }))
  })

  it("Nano Banana 3: POSTs its provider and resolution with the image", async () => {
    await splitIntoLayersApi({ imageUrl: "https://media.test/a.png", provider: "nano-banana-3", resolution: "2K", prompt: "the logo" })
    expect(m.apiJson).toHaveBeenLastCalledWith(...call({ imageUrl: "https://media.test/a.png", provider: "nano-banana-3", resolution: "2K", prompt: "the logo" }))
  })

  it("Nano Banana 3: POSTs the aspect ratio, the layer count and the layer descriptions as the route's fields", async () => {
    await splitIntoLayersApi({ imageUrl: "https://media.test/a.png", provider: "nano-banana-3", resolution: "1K", aspectRatio: "9:16", numLayers: 3, layerPrompts: ["the room", "the lamp", "the chair"] })
    expect(m.apiJson).toHaveBeenLastCalledWith(...call({ imageUrl: "https://media.test/a.png", provider: "nano-banana-3", resolution: "1K", aspectRatio: "9:16", numLayers: 3, layerPrompts: ["the room", "the lamp", "the chair"] }))
  })

  it("leaves out an empty description (the main elements are found without one) and the user when there is none", async () => {
    await splitIntoLayersApi({ imageUrl: "https://media.test/a.png", maxLayers: 9, size: "1K" })
    expect(m.apiJson).toHaveBeenLastCalledWith(...call({ imageUrl: "https://media.test/a.png", maxLayers: 9, size: "1K" }))
    await splitIntoLayersApi({ imageUrl: "https://media.test/a.png", maxLayers: 9, size: "auto", prompt: "" })
    expect(m.apiJson).toHaveBeenLastCalledWith(...call({ imageUrl: "https://media.test/a.png", maxLayers: 9, size: "auto" }))
  })
})
