// @test-units-by-name prices the node types it names (generate-video, image-to-video)
import { describe, expect, it, vi } from "vitest"

vi.mock("../../../lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq", "order", "range", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
  chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
  chain.maybeSingle = async () => ({ data: null, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return { supabase: { from: () => chain, rpc: async () => ({ data: null, error: null }) } }
})
vi.mock("../../../lib/app-settings.js", () => ({ getAppSettings: async () => ({ cost_markup_percent: 0 }) }))
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => true,
}))

import { hailuoRender, type HailuoSizedProvider } from "@nodaro/shared/models"
import { buildVideoCreditModelIdentifier, usdToCredits } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { kieCreditsUsd } from "../../../providers/kie/billed-cost.js"
import { HAILUO_KIE_CREDITS_PER_CLIP, hailuoKieCredits } from "../../../providers/kie/hailuo-cost.js"
import { CreditsService, STATIC_CREDIT_COSTS, getNodeModelIdentifier } from "../credits.js"

const IDS: readonly HailuoSizedProvider[] = ["hailuo-2.3", "hailuo-2.3-pro", "hailuo-standard"]

describe("Hailuo — one row per clip KIE bills", () => {
  const CLIPS = IDS.flatMap((id) => Object.keys(HAILUO_KIE_CREDITS_PER_CLIP[id]).map((k) => {
    const [resolution, sec] = k.split(":")
    return [id, resolution!, Number(sec)] as const
  }))

  it.each(CLIPS)("%s %s %ss: its row is the clip's rate, rounded up to the next 10", (id, resolution, sec) => {
    const clip = hailuoRender(id, { resolution, duration: sec })
    expect(clip).toEqual({ resolution, durationSec: sec })
    const row = buildVideoCreditModelIdentifier(id, sec, undefined, "image-to-video", undefined, resolution)
    expect(STATIC_CREDIT_COSTS[row], row).toBe(Math.ceil(usdToCredits(kieCreditsUsd(hailuoKieCredits(id, clip))) / 10) * 10)
  })

  it("every catalog size x length x mode, and every omission, answers a listed clip and a seeded row", () => {
    for (const id of IDS) {
      const entry = MODEL_CATALOG[id]!
      for (const resolution of [undefined, "junk", ...entry.resolutions!]) {
        for (const duration of [undefined, -1, 7, ...entry.durations!]) {
          for (const mode of ["image-to-video", "text-to-video"] as const) {
            const row = buildVideoCreditModelIdentifier(id, duration, undefined, mode, undefined, resolution)
            expect(STATIC_CREDIT_COSTS[row], row).toBeGreaterThan(0)
            const clip = hailuoRender(id, { resolution, duration, textOnly: mode === "text-to-video" })
            expect(hailuoKieCredits(id, clip), row).toBeGreaterThan(0)
          }
        }
      }
      expect(STATIC_CREDIT_COSTS[id]).toBe(STATIC_CREDIT_COSTS[`${id}:6s`])
    }
  })

  it("Hailuo 02 Pro is one price per clip", () => {
    expect(STATIC_CREDIT_COSTS.minimax).toBe(150)
    expect(buildVideoCreditModelIdentifier("minimax", 10, undefined, "image-to-video", undefined, "512P")).toBe("minimax")
  })
})

describe("Hailuo 02 Standard in a run estimate", () => {
  const still = { id: "img", type: "upload-image", data: { url: "https://cdn.example/a.png" } }
  const node = { id: "v", type: "generate-video", data: { provider: "hailuo-standard", resolution: "512P", duration: 6, prompt: "waves" } }
  const wire = (targetHandle: string) => ({ source: "img", target: "v", sourceHandle: "image", targetHandle })

  // What counts as a frame, source by source: video-frame-quote-parity.test.ts.
  it("512P given a frame; the 768P it renders from text without one", async () => {
    for (const handle of ["startFrame", "endFrame", "image"]) {
      expect(await CreditsService.estimateWorkflowCredits([still, node], [wire(handle)]), handle).toBe(30)
    }
    expect(await CreditsService.estimateWorkflowCredits([node], [])).toBe(80)
  })

  it("a graph sent without its wires is quoted at the 768P it may render, never below it", async () => {
    expect(await CreditsService.estimateWorkflowCredits([still, node])).toBe(80)
    expect(getNodeModelIdentifier(node)).toBe("hailuo-standard:6s")
    // An image-to-video node always has its image: its own size, wires or not.
    expect(await CreditsService.estimateWorkflowCredits([{ ...node, type: "image-to-video" }])).toBe(30)
  })
})
