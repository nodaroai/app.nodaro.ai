// @test-units-by-name prices the steps after a plan and after a picture run, none a unit
/**
 * A run that goes on from an earlier one is priced on what that run left the
 * nodes it does not make: a render per clip its plan kept, a video per picture
 * it made. The saved graph need not say so (an app, or a use-case run, keeps no
 * result on its nodes), and may hold a later run's. The counts themselves are
 * held to the server's plan in `run-counter-continued.test.ts`; here, that each
 * price asks for them. The real estimate at the code's own prices, on an
 * account that can pay.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/config.js", async (orig) => ({ ...(await orig<typeof import("@/lib/config.js")>()), hasCredits: () => true }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => ({ cost_markup_percent: 0, service_margin_percent: {} }) }))
// No price rows of a database, and a funded profile.
vi.mock("@/lib/supabase.js", () => {
  const from = (table: string) => {
    const chain: Record<string, unknown> = {}
    for (const m of ["select", "eq", "order", "range", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
    chain.single = async () => (table === "profiles" ? { data: { tier: "pro", subscription_tier: "pro", lifetime_topup_credits: 0, subscription_credits: 1_000_000, topup_credits: 0 }, error: null } : { data: null, error: { code: "PGRST116" } })
    chain.maybeSingle = async () => ({ data: null, error: null })
    chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null })
    return chain
  }
  return { supabase: { from, rpc: async () => ({ data: null, error: null }) } }
})
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn() }, redis: {} }))

import { appRunResumeCredits } from "../../ee/lib/app-run-resume-price.js"
import { continuationSeeds, type ContinuationSource } from "../../services/workflow-engine/run-continuation.js"
import type { NodeExecutionState } from "../../services/workflow-engine/types.js"
import { renderFinalCredits } from "../render-final-run.js"
import { fromFailedCover } from "../use-case/continue-credits.js"

const USER = "00000000-0000-4000-8000-000000000001"
const source = (nodeStates: Readonly<Record<string, NodeExecutionState>>): ContinuationSource => ({ id: "earlier", userId: USER, workflowId: "w", status: "failed", appVersionId: null, nodeStates })

interface Step { readonly id: string; readonly type: string; readonly data: Record<string, unknown> }
interface Wire { readonly source: string; readonly target: string; readonly sourceHandle: string; readonly targetHandle: string; readonly data?: Record<string, unknown> }
interface Continued {
  readonly nodes: Step[]
  readonly edges: Wire[]
  /** The step that is run. */
  readonly runs: string
  /** What the earlier run left the node before it. */
  readonly left: Readonly<Record<string, NodeExecutionState>>
}

const picture = (i: number) => `https://cdn.example/${i}.png`
const clips = [1, 2, 3].map((i) => ({ version: 1, segments: [{ sourceId: "s", inMs: 0, outMs: i * 1000 }] }))
const HELD_BY_NODE = { generatedImageUrl: picture(8), generatedResults: [8, 9].map((i) => ({ url: picture(i) })), __listResults: [8, 9].map(picture) }

const THREE_PICTURES: Continued = {
  nodes: [{ id: "image", type: "generate-image", data: HELD_BY_NODE }, { id: "video", type: "image-to-video", data: {} }],
  edges: [{ source: "image", target: "video", sourceHandle: "image", targetHandle: "image", data: { outputMode: "each" } }],
  runs: "video",
  left: { image: { status: "completed", output: { imageUrl: picture(3), listResults: [1, 2, 3].map(picture) } } },
}
const THREE_CLIPS: Continued = {
  nodes: [{ id: "plan", type: "edit-plan", data: { mode: "clips", count: 8 } }, { id: "render", type: "apply-edl", data: {} }],
  edges: [{ source: "plan", target: "render", sourceHandle: "edl", targetHandle: "edl" }],
  runs: "render",
  left: { plan: { status: "completed", output: { json: clips, listResults: clips.map((clip) => JSON.stringify(clip)) } } },
}

type Price = (run: Continued, left?: Continued["left"]) => Promise<number>
/** Each price of a continued run. `left`: what it goes on from, none for a run that starts from the graph. */
const PRICES: Readonly<Record<string, Price>> = {
  "a Render final's, and a continued run's": async ({ nodes, edges, runs }, left) =>
    (await renderFinalCredits({ userId: USER, nodes, edges, runNodeIds: [runs], overrides: undefined, surface: {}, ...(left && { continuation: { source: async () => source(left), sentOverrides: undefined } }) }))!.estimatedCredits,
  "an app's Retry": async ({ nodes, edges, runs }, left) => {
    const runNodeIds = new Set([runs])
    return (await appRunResumeCredits({ caller: { userId: USER }, nodes, edges, runNodeIds, sourceStates: {}, runKey: "earlier", ...(left && { handedOn: continuationSeeds(nodes, source(left), runNodeIds) }) })).credits
  },
  "a use-case run's, from the step that failed": async ({ nodes, edges, runs }, left = {}) => {
    const graph = { nodes, edges: edges.map((edge, i) => ({ id: `e${i}`, ...edge })) } as unknown as Parameters<typeof fromFailedCover>[0]["graph"]
    const cover = await fromFailedCover({ userId: USER, graph, nodeIds: [runs], source: source(left), overrides: undefined, feeCredits: 0, webFreeMode: false })
    if (!cover?.ok) throw new Error("not covered")
    return cover.totalCredits
  },
}

/** The same step on a wire that hands on one result. */
const once = (run: Continued): Continued => ({ ...run, edges: run.edges.map((edge) => ({ ...edge, data: { outputMode: "last" } })) })

describe.each(Object.keys(PRICES))("%s price", (surface) => {
  const priced = PRICES[surface]!

  it.each([["a video per picture the earlier run made", THREE_PICTURES], ["a render per clip its plan kept", THREE_CLIPS]] as const)("counts %s", async (_, run) => {
    const one = await priced(once(run), {})
    expect(one).toBeGreaterThan(0)
    expect(await priced(run, run.left)).toBe(3 * one)
  })
})

describe("a run that goes on from nothing it can read", () => {
  const priced = PRICES["a Render final's, and a continued run's"]!
  const quote = (from: () => Promise<ContinuationSource | null>) =>
    renderFinalCredits({ userId: USER, nodes: THREE_PICTURES.nodes, edges: THREE_PICTURES.edges, runNodeIds: ["video"], overrides: undefined, surface: {}, continuation: { source: from, sentOverrides: undefined } })
  let fromGraph = 0
  beforeEach(async () => {
    fromGraph = await priced(THREE_PICTURES)
  })

  it("is priced on what the nodes hold", async () => {
    expect(fromGraph).toBe(2 * (await priced(once(THREE_PICTURES))))
    expect((await quote(async () => null))!.estimatedCredits).toBe(fromGraph)
    expect((await quote(async () => { throw new Error("gone") }))!.estimatedCredits).toBe(fromGraph)
  })
})
