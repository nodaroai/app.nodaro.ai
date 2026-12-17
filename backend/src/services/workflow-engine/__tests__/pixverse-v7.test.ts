import { expect, it } from "vitest"
import { buildPayload } from "../payload-builder.js"
import type { ResolvedInputs } from "../types.js"

const provider = "pixverse-v7"
function run(inputs: ResolvedInputs, options = {}) {
  const node = { id: "video", type: "generate-video", data: { provider, prompt: "a boat at sea", ...options } }
  return buildPayload(node, "job", inputs, undefined, { nodes: [node], edges: [], nodeStates: {} })
}

it("matches text and image route defaults", () => {
  for (const inputs of [{}, { imageUrl: "https://cdn.example/boat.png" }]) {
    const job = run(inputs)
    expect(job.modelIdentifier).toBe("pixverse-v7:10s:1080p")
    expect(job.payload).toMatchObject({ provider, duration: 10, resolution: "1080p" })
  }
})
it("keeps all Fusion references on the workflow payload for probing and billing", () => {
  const inputs = {
    referenceImageUrls: Array.from({ length: 30 }, (_, i) => `https://cdn.example/${i}.png`),
    referenceVideoUrls: Array.from({ length: 5 }, (_, i) => `https://cdn.example/${i}.mov`),
    referenceAudioUrls: Array.from({ length: 5 }, (_, i) => `https://cdn.example/${i}.wav`),
  }
  const job = run(inputs, { duration: 60, resolution: "2k", sound: false })
  expect(job.payload).toMatchObject({ ...inputs, provider, duration: 60, resolution: "2k", sound: false })
})
