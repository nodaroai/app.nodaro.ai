/** A Scene in a run starts no job: it hands on, by pip, what its production saved on it. */
import { describe, expect, it, vi } from "vitest"
import type { OrchestratorContext, SimpleNode } from "../types.js"

vi.mock("../../../lib/supabase.js", () => {
  const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: null, error: null }) }
  return { supabase: { from: () => chain } }
})
vi.mock("../../../lib/config.js", () => ({ config: { INTERNAL_ORCHESTRATOR_SECRET: "x".repeat(40) }, hasCredits: () => true, isCloud: () => true, isBusiness: () => false, isCommunity: () => false }))
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: vi.fn() } }))
vi.mock("../../../lib/render-queue.js", () => ({ renderQueue: { add: vi.fn() } }))
vi.mock("../../../ee/billing/credits.js", () => ({ CreditsService: {} }))
vi.mock("../../../workers/shared.js", () => ({ refundJobCredits: vi.fn() }))

import { executeNode } from "../node-executor.js"

const context: OrchestratorContext = {
  executionId: "execution-1", workflowId: "workflow-1", userId: "user-1",
  triggerType: "manual", cancelled: false, billingContext: { payer: "user", userId: "user-1" },
}
const run = (data: Record<string, unknown>) => {
  const node: SimpleNode = { id: "scene-1", type: "scene", data }
  return executeNode(node, {}, [], [node], {}, context)
}

describe("a Scene in a run", () => {
  it("hands on its clip, its last frame and its sound", async () => {
    const result = await run({
      composite_video: { url: "https://media.test/scene.mp4" },
      last_frame: { url: "https://media.test/last.png" },
      scene_audio_track: { url: "https://media.test/scene.mp3" },
    })
    expect(result.output.sceneOutputs).toMatchObject({
      composite_video: "https://media.test/scene.mp4",
      last_frame: "https://media.test/last.png",
      audio_track: "https://media.test/scene.mp3",
    })
  })

  it("hands on nothing, and does not fail, before its production made anything", async () => {
    expect((await run({})).output).toEqual({})
  })
})
