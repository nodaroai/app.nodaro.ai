// @test-watches tools/fixtures/per-second-price-cases.json
// @test-units-by-name prices only the node types its fixture names (video-to-video, generate-video, lip-sync, upload-video, upload-audio)
/**
 * A run that is charged for its seconds has ONE figure. The shared fixture
 * (tools/fixtures/per-second-price-cases.json) names, for several lengths of
 * each such model, the row and the credits the run is charged; here every
 * server lane that says a price for it is held to both: the estimate of a
 * workflow, an app's and a component's listing, the model-cost answers, the
 * estimate the editor asks for, POST /v1/quote and the hold of the run itself.
 * One exception, stated by the fixture: an estimate counts a recording's hair
 * past a whole second that the quote and the hold forgive (`estimated`).
 * The editor's half is
 * frontend/src/components/editor/workflow-editor/__tests__/per-second-price-parity.test.ts.
 *
 * The real routes, credit guard and price table; only the edges are stubbed:
 * the database (each row at its seeded price), the reservation, the queue and
 * the reading of the clip or the recording.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest"
import Fastify from "fastify"
import { z } from "zod"

interface Case {
  readonly name: string
  readonly type: string
  readonly data: Record<string, unknown>
  /** The file wired into `handle`; a run that is given none has neither. */
  readonly source?: { readonly kind: "video" | "audio"; readonly seconds: number }
  readonly handle?: string
  readonly run: { readonly type: string; readonly params: Record<string, unknown> }
  readonly creditId: string
  readonly credits: number
  /** What an estimate shows before the file is measured, where that is not the run's own figure. */
  readonly estimated?: { readonly creditId: string; readonly credits: number }
  /** The id the run's hold is filed under, where it is not the row itself. */
  readonly heldUnder?: string
  /** What the editor asks the server for the price of a run whose clip only the server can measure. */
  readonly asked?: Record<string, unknown>
}
const F = JSON.parse(readFileSync(join(__dirname, "../../../../../tools/fixtures/per-second-price-cases.json"), "utf8")) as {
  readonly chargePercent: number
  readonly cases: readonly Case[]
}

/** What the server reads of the file a case's run is given, in seconds. */
const read = vi.hoisted(() => ({ seconds: 0 }))
vi.mock("../../../lib/video-utility-probe.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/video-utility-probe.js")>()),
  probeClipLengthSec: vi.fn(async () => read.seconds),
}))
vi.mock("../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: vi.fn(async () => {
    if (Number.isNaN(read.seconds)) throw new Error("ffprobe: Invalid data found when processing input")
    return read.seconds
  }),
  // A recording is downloaded and decoded: the file is empty, the decode below says how long it plays.
  downloadFile: vi.fn(async (_url: string, path: string) => (await import("node:fs/promises")).writeFile(path, "")),
}))
vi.mock("../../../providers/video/decoded-audio-length.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/decoded-audio-length.js")>()),
  // As the real one: it stops at the most the model takes.
  measureDecodedAudio: vi.fn(async (_path: string, options: { capSec: number }) =>
    read.seconds > options.capSec ? { overCap: true } : { overCap: false, samples: Math.round(read.seconds * 44_100), seconds: read.seconds }),
}))
vi.mock("../../../lib/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/config.js")>()
  return { ...actual, hasCredits: () => true, isCommunity: () => false, isBusiness: () => false, isCloud: () => true, hasAdmin: () => true }
})
vi.mock("../../../lib/admin-check.js", () => ({ warmAdminCache: vi.fn() }))
vi.mock("../../../lib/app-settings.js", () => ({ getAppSettings: vi.fn(async () => ({ cost_markup_percent: F.chargePercent })) }))
vi.mock("../../../lib/url-validator.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/url-validator.js")>()),
  safeUrlSchema: z.string().url(),
}))
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: vi.fn(async () => ({ id: "queue-1" })) } }))

/** Every price row at its seeded price, as a deployment that changed none of them has it. */
const rows = vi.hoisted(() => ({ of: (_id: string): number | undefined => undefined, all: (): Array<{ model_identifier: string; credit_cost: number }> => [] }))
const PROFILE = {
  role: "user", tier: "standard", subscription_tier: "standard", subscription_credits: 100000, topup_credits: 0,
  daily_spent_credits: 0, last_daily_reset: null, storage_used_bytes: 0, storage_limit_bytes: 1e10,
}
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table === "profiles") return { select: () => ({ eq: () => ({ single: async () => ({ data: PROFILE, error: null }) }) }) }
      if (table === "jobs") {
        return {
          insert: () => ({ select: () => ({ single: async () => ({ data: { id: "job-1" }, error: null }) }) }),
          upsert: () => ({ select: async () => ({ data: [{ id: "job-1" }], error: null }) }),
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
          delete: () => ({ eq: async () => ({ data: null, error: null }) }),
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
        }
      }
      if (table === "model_pricing") {
        const query = {
          id: "",
          select: () => query,
          order: () => query,
          eq: (_column: string, id: string) => ((query.id = id), query),
          single: async () => {
            const cost = rows.of(query.id)
            return cost === undefined
              ? { data: null, error: { code: "PGRST116" } }
              : { data: { credit_cost: cost, is_enabled: true, tier_restriction: null }, error: null }
          },
          range: async (from: number, to: number) => ({ data: rows.all().slice(from, to + 1), error: null }),
        }
        return query
      }
      return {}
    },
  },
}))

type Reserve = (userId: string, job: string, identifier: string, a: number, b: number, options?: { creditOverride?: number }) => Promise<unknown>
const reserve = vi.fn<Reserve>(async () => ({ usageLogId: "log-1", creditsReserved: 1, watermark: false }))

beforeAll(async () => {
  const { CreditsService, STATIC_CREDIT_COSTS } = await import("../credits.js")
  rows.of = (id) => STATIC_CREDIT_COSTS[id]
  const seeded = Object.entries(STATIC_CREDIT_COSTS).map(([model_identifier, credit_cost]) => ({ model_identifier, credit_cost }))
  rows.all = () => seeded
  vi.spyOn(CreditsService, "checkStorageLimitWithProfile").mockReturnValue({ allowed: true, usedBytes: 0, limitBytes: 1e10 })
  vi.spyOn(CreditsService, "checkCreditsWithProfile").mockResolvedValue({ allowed: true, watermark: false })
  vi.spyOn(CreditsService, "reserveCredits").mockImplementation(reserve as never)
  await Promise.all([
    import("../../../routes/video-to-video.js"), import("../../../routes/generate-video.js"), import("../../../routes/text-to-video.js"),
    import("../../../routes/lip-sync.js"),
    import("../../routes/node-quote.js"), import("../../routes/credits.js"),
    import("../../../services/workflow-engine/node-executor.js"),
  ])
}, 120_000)
beforeEach(async () => {
  reserve.mockClear()
  // Every case's file is at the one URL, and an estimate keeps what it has read of a URL.
  ;(await import("../upload-clip-lengths.js")).__forgetUploadClipLengths()
})

async function app() {
  const instance = Fastify()
  instance.addHook("preHandler", async (req) => {
    ;(req as unknown as { userId: string }).userId = "00000000-0000-4000-8000-000000000001"
  })
  await (await import("../../../routes/video-to-video.js")).videoToVideoRoutes(instance)
  await (await import("../../../routes/generate-video.js")).generateVideoRoutes(instance)
  await (await import("../../../routes/text-to-video.js")).textToVideoRoutes(instance)
  await (await import("../../../routes/lip-sync.js")).lipSyncRoutes(instance)
  // Registers POST /v1/quote and the editor's estimate beside the price answers.
  await (await import("../../routes/credits.js")).creditsRoutes(instance)
  return instance
}

const CLIP = "https://m.test/clip.mp4"
const VOICE = "https://m.test/voice.mp3"

/** The case's graph: its node, and the file it is given wired into it (and read by whoever measures it). */
function graph(c: Case) {
  read.seconds = c.source?.seconds ?? 0
  const node = { id: "x", type: c.type, data: c.data }
  if (!c.source) return { nodes: [node], edges: [] }
  const { seconds } = c.source
  const source = c.source.kind === "audio"
    ? { id: "src", type: "upload-audio", data: { url: VOICE, metadata: { durationSeconds: seconds } } }
    : { id: "src", type: "upload-video", data: { url: CLIP, videoDurationSec: seconds, duration: seconds } }
  return { nodes: [node, source], edges: [{ id: "e", source: "src", target: "x", targetHandle: c.handle }] }
}

/** The file of a case in its run's request. */
const FILE_OF: Readonly<Record<string, Record<string, unknown>>> = {
  "video-to-video": { videoUrl: CLIP },
  "generate-video": { referenceVideoUrls: [CLIP] },
  "lip-sync": { audioUrl: VOICE },
}

/** The files of a case as a workflow's run hands them to the node: the ones wired in, and the face a lip sync speaks through. */
function wired(c: Case): Record<string, unknown> {
  const { videoUrl, imageUrl } = c.run.params
  return { prompt: "make it noir", ...(c.source ? FILE_OF[c.run.type] : {}), ...(videoUrl ? { videoUrl } : {}), ...(imageUrl ? { imageUrl } : {}) }
}

/** What a workflow's run of the case holds: the real executor, stopped at its reservation. */
async function workflowHold(c: Case): Promise<{ identifier: string; credits: number }> {
  const { executeNode } = await import("../../../services/workflow-engine/node-executor.js")
  const { nodes, edges } = graph(c)
  const ctx = { executionId: "run-1", workflowId: "wf-1", userId: "00000000-0000-4000-8000-000000000001", triggerType: "manual", cancelled: false, isAppRun: false, onJobCreated: () => {} }
  reserve.mockRejectedValueOnce(new Error("stopped at the reservation"))
  await expect(executeNode(nodes[0] as never, wired(c) as never, edges as never, nodes as never, {}, ctx as never)).rejects.toThrow()
  expect(reserve).toHaveBeenCalledTimes(1)
  const [, , identifier, , , options] = reserve.mock.calls[0]!
  const { getModelCreditCostFromDB } = await import("../credits.js")
  return { identifier, credits: options?.creditOverride ?? (await getModelCreditCostFromDB(identifier)).creditCost }
}

/** The case's run as an API request. */
const params = (c: Case) => ({ prompt: "make it noir", ...(c.source ? FILE_OF[c.run.type] : {}), ...c.run.params })

const cases = F.cases.map((c) => [c.name, c] as const)
/** The credits an estimate shows for the case. */
const shown = (c: Case) => c.estimated?.credits ?? c.credits

describe("a run charged for its seconds is one figure wherever its price is said", () => {
  it.each(cases)("%s: the estimate of a workflow", async (_name, c) => {
    const { CreditsService } = await import("../credits.js")
    const { nodes, edges } = graph(c)
    expect(await CreditsService.estimateWorkflowCredits(nodes, edges)).toBe(shown(c))
    expect(await CreditsService.estimateWorkflowCredits(nodes, edges, { runNodeIds: new Set(["x"]) })).toBe(shown(c))
  })

  it.each(cases)("%s: an app's and a component's listing", async (_name, c) => {
    const { estimateWorkflowListingCredits } = await import("../credits.js")
    const { nodes, edges } = graph(c)
    for (const publishType of ["app", "component"] as const) {
      const listed = await estimateWorkflowListingCredits(nodes, edges, { publishType, replaceableMediaNodeIds: new Set() })
      expect(listed.preview, publishType).toBe(shown(c))
    }
  })

  it.each(cases)("%s: the model-cost answers", async (_name, c) => {
    const server = await app()
    const one = await server.inject({ method: "GET", url: `/v1/credits/model-cost?model=${encodeURIComponent(c.creditId)}` })
    expect(one.json().data).toMatchObject({ model: c.creditId, creditCost: c.credits })
    const many = await server.inject({ method: "POST", url: "/v1/credits/model-costs", payload: { models: [c.creditId] } })
    expect(many.json()).toMatchObject({ data: { [c.creditId]: c.credits }, missing: [] })
    await server.close()
  })

  it.each(cases.filter(([, c]) => c.asked))("%s: the estimate the editor asks for", async (_name, c) => {
    read.seconds = c.source!.seconds
    const server = await app()
    const answer = await server.inject({ method: "POST", url: "/v1/credits/seedance-ref-estimate", payload: c.asked })
    expect(answer.json()).toEqual({ data: { credits: c.credits, min: c.credits, exact: true } })
    await server.close()
  })

  it.each(cases)("%s: the quote, and what the run holds", async (_name, c) => {
    read.seconds = c.source?.seconds ?? 0
    const server = await app()
    const quoted = await server.inject({ method: "POST", url: "/v1/quote", payload: { type: c.run.type, params: params(c) } })
    expect(quoted.statusCode, quoted.body).toBe(200)
    expect(quoted.json().data).toMatchObject({ identifier: c.heldUnder ?? c.creditId, reserve: c.credits })
    expect(reserve).not.toHaveBeenCalled()

    const run = await server.inject({ method: "POST", url: `/v1/${c.run.type}`, payload: params(c) })
    expect(run.statusCode, run.body).toBe(200)
    expect(reserve).toHaveBeenCalledTimes(1)
    const [, , identifier, , , options] = reserve.mock.calls[0]!
    const { getModelCreditCostFromDB } = await import("../credits.js")
    expect(identifier).toBe(c.heldUnder ?? c.creditId)
    expect(options?.creditOverride ?? (await getModelCreditCostFromDB(identifier)).creditCost).toBe(c.credits)
    await server.close()
  })

  it.each(cases)("%s: what a workflow's run of it holds", async (_name, c) => {
    expect(await workflowHold(c)).toEqual({ identifier: c.heldUnder ?? c.creditId, credits: c.credits })
  })

  // An edit's hold is filed under one id whatever its clip: only the credits tell the seconds it was held for.
  it.each([
    ["of 30 s, edited for its first ten", 30, {}, 253],
    ["of ten seconds and a hair", 10.04, {}, 253],
    ["of 30 s, trimmed to three seconds", 30, { videoTrimStart: 2, videoTrimEnd: 5 }, 77],
    ["that nobody could read", Number.NaN, {}, 253],
    ["that nobody could read, trimmed to three seconds", Number.NaN, { videoTrimStart: 2, videoTrimEnd: 5 }, 77],
  ])("a workflow's Gemini Omni Flash edit of a clip %s", async (_what, seconds, trim, credits) => {
    const edit = F.cases.find((c) => c.creditId === "gemini-omni-flash:vref:4s")!
    const held = await workflowHold({ ...edit, data: { ...edit.data, ...trim }, source: { kind: "video", seconds } })
    expect(held).toEqual({ identifier: "gemini-omni-flash:vref", credits })
  })
})
