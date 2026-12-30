// @test-units-by-name it runs and prices the nodes of the case file, a node unit among them as any other
/**
 * A node that lists run several times is priced at the sum of its runs: each at
 * what that run holds, with the row it is on. Held is read off the real runs:
 * the engine plans them, resolves the inputs of each and executes the node,
 * which is stopped at its reservation. Files are read from their names
 * (`<width>x<height>-<seconds>s.mp4`); any other is one of eight seconds.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ input: null as Record<string, unknown> | null, jobType: null as string | null }))

vi.mock("@/lib/config.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/config.js")>()),
  hasCredits: () => true, isCommunity: () => false, isBusiness: () => false, isCloud: () => true, hasAdmin: () => true,
}))
vi.mock("@/lib/supabase.js", () => {
  const profile = {
    role: "user", tier: "standard", subscription_tier: "standard", subscription_credits: 1e7, topup_credits: 0,
    daily_spent_credits: 0, last_daily_reset: null, storage_used_bytes: 0, storage_limit_bytes: 1e12,
  }
  const chain = (table: string): unknown => {
    const answer = table === "model_pricing" ? { data: [], error: null } : { data: table === "profiles" ? profile : null, error: null }
    const one = table === "model_pricing"
      ? { data: null, error: { code: "PGRST116", message: "no rows" } }
      : table === "jobs" ? undefined : answer
    const link: unknown = new Proxy(function () {}, {
      get(_t, key) {
        if (key === "then") return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(answer).then(res, rej)
        if (key === "single" || key === "maybeSingle") {
          return async () => one ?? { data: { id: "job-1", input_data: h.input, job_type: h.jobType, parent_job_id: null }, error: null }
        }
        if (key === "update") {
          return (row: Record<string, unknown>) => {
            if (table === "jobs" && row.input_data) {
              h.input = row.input_data as Record<string, unknown>
              if (row.job_type) h.jobType = row.job_type as string
            }
            return link
          }
        }
        return () => link
      },
      apply: () => link,
    })
    return link
  }
  return {
    supabase: {
      from: (table: string) => chain(table),
      rpc: async () => ({ data: null, error: null }),
      auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    },
  }
})
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn(async () => ({ id: "q" })) }, redis: {} }))
vi.mock("@/lib/render-queue.js", () => ({ renderQueue: { add: vi.fn(async () => ({ id: "q" })) } }))
vi.mock("@/workers/shared.js", () => ({ refundJobCredits: vi.fn(async () => undefined) }))
vi.mock("@/lib/app-settings.js", async (orig) => ({ ...(await orig<Record<string, unknown>>()), getAppSettings: async () => ({ cost_markup_percent: 10 }) }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn(async () => false) }))

const probes = vi.hoisted(() => {
  const secondsOf = (url: unknown): number => {
    const named = /-(\d+(?:\.\d+)?)s\./.exec(String(url))
    return named ? Number(named[1]) : 8
  }
  return {
    secondsOf,
    sizedVideo: (url: unknown) => {
      const size = /(\d+)x(\d+)-/.exec(String(url))
      return { width: Number(size?.[1] ?? 1280), height: Number(size?.[2] ?? 720), durationSeconds: secondsOf(url) }
    },
  }
})
vi.mock("@/providers/video/ffmpeg-utils.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  probeMediaDuration: vi.fn(async (url: unknown) => probes.secondsOf(url)),
  probeMediaFormatAndDuration: vi.fn(async (url: unknown) => ({
    formatNames: String(url).endsWith(".mp3") ? ["mp3"] : ["mov", "mp4", "m4a", "3gp", "3g2", "mj2"],
    durationSec: probes.secondsOf(url),
  })),
  probeVideoSource: vi.fn(async (url: unknown) => probes.sizedVideo(url)),
}))
vi.mock("@/lib/video-utility-probe.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  probeSoundLengthSec: vi.fn(async (url: unknown) => probes.secondsOf(url)),
  probeClipLengthSec: vi.fn(async (url: unknown) => probes.secondsOf(url)),
}))
vi.mock("@/lib/url-validator.js", async () => ({ safeUrlSchema: (await import("zod")).z.string().url() }))

import { bypassTeleports, carriedFieldMappings } from "@nodaro/render-rules"
import { withWiredSettings } from "@nodaro/shared/nodes"
import { decodeProviderItem, planFanOut } from "@nodaro/shared/workflow"
import { address, batch, field, LIST_RUN_CASES, node, RUN, table, upload, wire, type ListRunNode, type ListRunWire } from "../../../../../packages/render-rules/fixtures/list-run-cases.js"
import { randomStartGraph, VIDEO_ID } from "../../../../../packages/render-rules/fixtures/video-start-graphs.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { getListFanOutForNode, resolveNodeInputs } from "../../../services/workflow-engine/input-resolver.js"
import { executeNode } from "../../../services/workflow-engine/node-executor.js"
import { heldOutputOf } from "../../../services/workflow-engine/output-extractor.js"
import { seededFromSavedData } from "../../../services/workflow-engine/saved-data.js"
import type { NodeExecutionState, OrchestratorContext, SimpleEdge, SimpleNode } from "../../../services/workflow-engine/types.js"
import review from "../../../services/workflow-engine/__tests__/fixtures/edit-plan-review.json"
import { resolveFanOutIterationInputs } from "../../../workers/fan-out-inputs.js"
import { CreditsService, getModelCreditCostFromDB, type EstimateEdge, type EstimateNode } from "../credits.js"

const reserved: unknown[][] = []
/** The price id of each run of the last canvas asked, for a message. */
const ids: unknown[] = []

beforeAll(() => {
  for (const level of ["log", "warn", "error", "info"] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  vi.stubGlobal("fetch", async () => { throw new Error("no network") })
  vi.spyOn(CreditsService, "checkCredits").mockResolvedValue({ allowed: true, watermark: false } as never)
  vi.spyOn(CreditsService, "checkCreditsWithProfile").mockResolvedValue({ allowed: true, watermark: false } as never)
  vi.spyOn(CreditsService, "checkStorageLimitWithProfile").mockReturnValue({ allowed: true, usedBytes: 0, limitBytes: 1e12 } as never)
  vi.spyOn(CreditsService, "reserveCredits").mockImplementation((async (...args: unknown[]) => {
    reserved.push(args)
    throw new Error("stopped at the reservation")
  }) as never)
})

beforeEach(() => { reserved.length = 0 })

const context = () => ({
  executionId: "exec-1", workflowId: "wf-1", userId: "00000000-0000-4000-8000-000000000001",
  triggerType: "manual", cancelled: false, isAppRun: false, onJobCreated: vi.fn(),
}) as unknown as OrchestratorContext


type Nodes = readonly (ListRunNode | SimpleNode)[]
type Wires = readonly (ListRunWire | SimpleEdge)[]

/** What each run of `asked` holds: a number, or the sentence of one that is refused before it holds anything. */
async function heldBy(saved: Nodes, drawn: Wires, asked: string = RUN): Promise<ReadonlyArray<number | string>> {
  const nodes = [...carriedFieldMappings(saved as SimpleNode[], drawn as SimpleEdge[])]
  const edges = bypassTeleports(nodes, drawn as SimpleEdge[]) as SimpleEdge[]
  const target = nodes.find(({ id }) => id === asked)!
  const states: Record<string, NodeExecutionState> = {}
  for (const n of nodes) if (n !== target && n.type !== "group" && n.type !== "collect") states[n.id] = seededFromSavedData(heldOutputOf(n))
  const plan = planFanOut(getListFanOutForNode(target, edges, states, nodes), target.type, withWiredSettings(target, nodes, edges).data)
  const held: Array<number | string> = []
  ids.length = 0
  for (let k = 0; k < (plan?.items.length ?? 1); k++) {
    const provider = plan && decodeProviderItem(plan.items[k]!)
    const run = provider ? { ...target, data: { ...target.data, provider } } : target
    reserved.length = 0
    h.input = null
    h.jobType = null
    try {
      const inputs = plan ? resolveFanOutIterationInputs(target, plan, k, edges, states, nodes) : resolveNodeInputs(target, edges, states, nodes)
      await executeNode(run, inputs, edges, nodes, states, context(), k, plan?.rows[k])
      held.push("no reservation")
    } catch (error) {
      const call = reserved[0]
      ids.push(call?.[2])
      const override = (call?.[5] as { creditOverride?: number } | undefined)?.creditOverride
      held.push(call ? override ?? (await getModelCreditCostFromDB(call[2] as string)).creditCost : (error as Error).message)
    }
  }
  return held
}
const sumOf = (held: ReadonlyArray<number | string>): number => held.reduce<number>((sum, one) => sum + (typeof one === "number" ? one : 0), 0)
/** What a run of `asked` alone is shown to cost. */
const shownFor = (nodes: Nodes, wires: Wires, asked: string = RUN): Promise<number> =>
  CreditsService.estimateWorkflowCredits(nodes as EstimateNode[], wires as unknown as EstimateEdge[], { runNodeIds: new Set([asked]) })

const [A, B, C] = ["a", "b", "c"].map((name) => address(name)) as [string, string, string]
const clip = (data: Record<string, unknown>): ListRunNode => node(RUN, "generate-video", { prompt: "a fox", ...data })

describe("a node that lists run is shown at the sum of what its runs hold", () => {
  const PICTURES = table("L", { P: ["image-url", [A, "", C]], W: ["text", ["w", "x", "y"]] })
  const WORDS = table("words", { W: ["text", ["x", "y", "z"]] })
  const words = wire("words.W", `${RUN}.prompt`)
  const row = wire("L.W", `${RUN}.prompt`)
  const start = wire("L.P", `${RUN}.startFrame`)
  const six = Array.from({ length: 6 }, (_, i) => upload(`p${i}`, address(`p${i}`)))
  const onReferences = six.map(({ id }) => wire(`${id}.image`, `${RUN}.imageReferences`))

  it.each<readonly [string, Nodes, Wires]>([
    ["a blank cell among the start frames", [PICTURES, clip({ provider: "grok-i2v" })], [row, start]],
    ["a field that one record lacks", [node("ef", "extract-field", field(A, "", C)), WORDS, clip({ provider: "grok-i2v" })], [words, wire("ef", `${RUN}.startFrame`, "each")]],
    ["a batch in which a picture failed", [node("img", "generate-image", batch(A, "", C)), WORDS, clip({ provider: "grok-i2v" })], [words, wire("img.image", `${RUN}.startFrame`, "each")]],
    ["a column of words with a link among them", [table("L", { P: ["text", [A, "a red fox", C]] }), clip({ provider: "grok-i2v" })], [wire("L.P", `${RUN}.assets`)]],
    ["a length of its own in each row", [table("L", { D: ["text", ["5", "10", "15"]], W: ["text", ["x", "y", "z"]] }), clip({ provider: "seedance-2", resolution: "720p", duration: 5 })], [row, wire("L.D", `${RUN}.field-duration`)]],
    ["a length of its own in each row, but for a blank one", [table("L", { D: ["text", ["5", "", "15"]], W: ["text", ["x", "y", "z"]] }), clip({ provider: "seedance-2", resolution: "720p", duration: 10 })], [row, wire("L.D", `${RUN}.field-duration`)]],
    ["the same through a Teleport", [table("L", { D: ["text", ["5", "10", "15"]], W: ["text", ["x", "y", "z"]] }), node("send", "teleport-send", { channel: "a" }), node("receive", "teleport-receive", { channel: "a" }), clip({ provider: "seedance-2", resolution: "720p", duration: 5 })],
      [row, wire("L.D", "send.in"), wire("send.out", "receive.in"), wire("receive.out", `${RUN}.field-duration`)]],
    ["a length that a mapping alone gives", [table("L", { D: ["text", ["5", "10", "15"]], W: ["text", ["x", "y", "z"]] }), clip({ provider: "seedance-2", resolution: "720p", fieldMappings: { duration: { sourceNodeId: "L", sourceHandle: "D" } } })], [row]],
    ["a model of its own in each row", [table("L", { M: ["text", ["grok-i2v", "minimax-h3", "wan-2.7"]], W: ["text", ["x", "y", "z"]] }), clip({ provider: "grok-i2v" })], [row, wire("L.M", `${RUN}.field-provider`)]],
    ["Repeat beside a blank cell", [PICTURES, clip({ provider: "grok-i2v", repeatCount: 2 })], [row, start]],
    ["pictures beside more than a model takes for free", [PICTURES, ...six, clip({ provider: "minimax-h3", duration: 6, resolution: "768P" })], [row, ...onReferences, wire("L.P", `${RUN}.imageReferences`)]],
    ["a picture to refer to beside a start frame, in some of the rows", [PICTURES, upload("U", B), clip({ provider: "kling-3-omni", duration: 5, resolution: "720p" })], [row, wire("U.image", `${RUN}.startFrame`), wire("L.P", `${RUN}.imageReferences`)]],
    ["the same, on a model that one row names", [table("L", { P: ["image-url", [A, "", C]], W: ["text", ["w", "x", "y"]], M: ["text", ["kling-3-omni", "kling-3-omni", "grok-i2v"]] }), upload("U", B), clip({ provider: "grok-i2v", duration: 5 })],
      [row, wire("U.image", `${RUN}.startFrame`), wire("L.P", `${RUN}.imageReferences`), wire("L.M", `${RUN}.field-provider`)]],
    ["several models on an image", [WORDS, node(RUN, "generate-image", { prompt: "a fox", provider: "nano-banana", providers: ["nano-banana", "flux-2-pro"] })], [words]],
    ["references that an image is priced by", [PICTURES, upload("U", B), node(RUN, "generate-image", { prompt: "a fox", provider: "gpt-image-2-6-flare" })], [row, wire("U.image", `${RUN}.references`), wire("L.P", `${RUN}.references`)]],
  ])("%s", async (_name, nodes, wires) => {
    const held = await heldBy(nodes, wires)
    expect(held.filter((one) => typeof one !== "number")).toEqual([])
    expect(await shownFor(nodes, wires), `${held.join(" + ")} (${ids.join(", ")})`).toBe(sumOf(held))
  })

  it("a picture in two of four rows: each run is shown as it is by itself", async () => {
    const pictures = table("L", { P: ["image-url", [A, "", C, ""]], W: ["text", ["w", "x", "y", "z"]] })
    const grok = clip({ provider: "grok-i2v" })
    const [withOne, without] = [await shownFor([upload("U", A), grok], [wire("U.image", `${RUN}.startFrame`)]), await shownFor([grok], [])]
    expect(without).toBeGreaterThan(withOne)
    expect(await shownFor([pictures, grok], [row, start])).toBe(2 * withOne + 2 * without)
  })

  const lengths = table("L", { D: ["text", ["5", "10", "15"]], M: ["text", ["grok-i2v", "wan-2.7", "minimax-h3"]] })
  const seedance = clip({ provider: "seedance-2-5", resolution: "720p", duration: 5 })
  const ITEM_3 = { outputMode: "item", itemIndex: "3" }
  const onDuration = `${RUN}.field-duration`
  const wrote = (says: string) => node("writer", "llm-chat", { generatedText: says, generatedResults: [{ text: says }] })
  it.each<readonly [string, Nodes, Wires, runs: number]>([
    ["Item 3 of a List", [lengths, seedance], [wire("L.D", onDuration, ITEM_3)], 1],
    ["a List of one row", [table("L", { D: ["text", ["15"]] }), seedance], [wire("L.D", onDuration)], 1],
    ["a List of one row that a mapping alone names", [table("L", { D: ["text", ["15"]] }), clip({ provider: "seedance-2-5", resolution: "720p", duration: 5, fieldMappings: { duration: { sourceNodeId: "L", sourceHandle: "D" } } })], [], 1],
    ["Item 3 of a List, beside a list that makes the runs", [lengths, WORDS, seedance], [words, wire("L.D", onDuration, ITEM_3)], 3],
    ["what a List shows, beside a list that makes the runs", [lengths, WORDS, seedance], [words, wire("L.D", onDuration, "last")], 3],
    ["what a Generate Text wrote", [wrote("15"), seedance], [wire("writer.text", onDuration)], 1],
    ["what a Generate Text wrote, beside a list that makes the runs", [wrote("15"), WORDS, seedance], [words, wire("writer.text", onDuration)], 3],
    ["what stands in a Text", [node("says", "text-prompt", { text: "15" }), seedance], [wire("says.prompt", onDuration)], 1],
  ])("a length from %s is the length that is priced", async (_name, nodes, wires, runs) => {
    const held = await heldBy(nodes, wires)
    const atFifteen = await shownFor([clip({ provider: "seedance-2-5", resolution: "720p", duration: 15 })], [])
    expect(atFifteen).toBeGreaterThan(await shownFor([seedance], []))
    expect(held).toEqual(Array.from({ length: runs }, () => atFifteen))
    expect(await shownFor(nodes, wires)).toBe(runs * atFifteen)
  })

  it("a model on Item 3 of a List is the model that is priced", async () => {
    const [nodes, wires] = [[lengths, clip({ provider: "grok-i2v" })], [wire("L.M", `${RUN}.field-provider`, ITEM_3)]] as const
    const held = await heldBy(nodes, wires)
    expect(ids).toEqual([expect.stringMatching(/^minimax-h3/)])
    expect(await shownFor(nodes, wires)).toBe(sumOf(held))
  })

  it("a length in a Text that a list fills in is shown at no less than its runs hold", async () => {
    const said = node("said", "text-prompt", { text: "{L}" })
    const [nodes, wires] = [[lengths, WORDS, said, seedance], [words, wire("L.D", "said.in"), wire("said.prompt", onDuration)]] as const
    const held = await heldBy(nodes, wires)
    expect(held.filter((one) => typeof one !== "number")).toEqual([])
    expect(await shownFor(nodes, wires), `${held.join(" + ")} (${ids.join(", ")})`).toBeGreaterThanOrEqual(sumOf(held))
  })

  it("a length that a Generate Text of the same run is still to write counts as the longest there is", async () => {
    const nodes = [node("writer", "llm-chat", { userInput: "how long?" }), seedance]
    const wires = [wire("writer.text", onDuration)]
    const both = await CreditsService.estimateWorkflowCredits(nodes as EstimateNode[], wires as unknown as EstimateEdge[], { runNodeIds: new Set(["writer", RUN]) })
    const longest = await shownFor([clip({ provider: "seedance-2-5", resolution: "720p", duration: 15 })], [])
    expect(both).toBeGreaterThanOrEqual(longest)
  })

  it("runs past those told apart, which name a model that is dearer with a picture, are shown at no less than they hold", async () => {
    const cheap = ["nano-banana", "nano-banana-2"].flatMap((model) => ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9", "1:4", "4:1", "1:8", "8:1", "auto", "2:1"].map((ratio) => [model, ratio] as const)).slice(0, 31)
    const rows: ReadonlyArray<readonly [string, string, string]> = [["nano-banana", "1:1", ""], ...cheap.map(([model, ratio]) => [model, ratio, A] as const), ...Array.from({ length: 100 }, () => ["flux-2-max", "1:1", A] as const)]
    const list = table("L", { W: ["text", rows.map((_, row) => `fox ${row}`)], M: ["text", rows.map(([model]) => model)], R: ["text", rows.map(([, ratio]) => ratio)], P: ["image-url", rows.map(([, , picture]) => picture)] })
    const nodes = [list, node(RUN, "generate-image", { prompt: "a fox", provider: "nano-banana", resolution: "2 MP" })]
    const wires = [row, wire("L.M", `${RUN}.field-provider`), wire("L.R", `${RUN}.field-aspectRatio`), wire("L.P", `${RUN}.references`)]
    const held = await heldBy(nodes, wires)
    expect(ids[131]).toMatch(/^flux-2-max/)
    expect(await shownFor(nodes, wires), `${held.slice(-1)} (${ids.slice(-1)})`).toBeGreaterThanOrEqual(sumOf(held))
  }, scaledTimeout(30_000))

  it("the clips a reviewer dropped from a plan are neither run nor priced", async () => {
    const { data } = review.cases.twoKept.plan
    const cut = async (clips: readonly { readonly keep: boolean }[]) => {
      const nodes = [node("plan", "edit-plan", { ...data, editedEdl: { ...data.editedEdl, clips } }), node(RUN, "apply-edl", {})]
      const wires = [wire("plan.edl", `${RUN}.edl`)]
      return { held: await heldBy(nodes, wires), shown: await shownFor(nodes, wires) }
    }
    const kept = (...rows: readonly number[]) => [0, 1, 2, 3].map((row) => ({ keep: rows.includes(row) }))
    // Clips of 59, 58, 91 and 60 seconds: the third is the only one of two started minutes.
    const [short, withLong] = [await cut(kept(0, 3)), await cut(kept(2, 3))]
    expect(short.held).toHaveLength(2)
    expect(short.shown).toBe(sumOf(short.held))
    expect(withLong.held).toHaveLength(2)
    expect(sumOf(withLong.held)).toBeGreaterThan(sumOf(short.held))
    // Two clips of one plan are shown at the length of the longer one.
    expect(withLong.shown).toBeGreaterThanOrEqual(sumOf(withLong.held))
  })

  /** Priced by the length of a wired file, which these estimates do not open: they take the longest there may be. */
  const BY_A_LENGTH_READ_LATE = /^(?:still-to-video|mask-composite|motion-transfer|sam-3|video-analysis)|-ref$/

  /** Runs refused before they hold anything cost nothing, and are shown at what they would. */
  it.each(LIST_RUN_CASES.map((one) => [one.name, one] as const))("of the case file: %s", async (_name, { nodes, edges, node: asked, refused = [] }) => {
    const held = await heldBy(nodes, edges, asked)
    const shown = await shownFor(nodes, edges, asked)
    if (refused.length > 0 || held.some((one) => typeof one !== "number") || ids.some((id) => BY_A_LENGTH_READ_LATE.test(String(id)))) expect(shown, `${held.join(" + ")} (${ids.join(", ")})`).toBeGreaterThanOrEqual(sumOf(held))
    else expect(shown, `${held.join(" + ")} (${ids.join(", ")})`).toBe(sumOf(held))
  }, scaledTimeout(30_000))
})

describe("a batch whose takes are not equally long", () => {
  const clip = (sec: number) => ({ url: `https://cdn.example.com/1280x720-${sec}s.mp4`, duration: sec })
  const batch = (shown: number, ...takes: ReturnType<typeof clip>[]) => {
    const urls = takes.map(({ url }) => url)
    return node("vid", "trim-video", { generatedVideoUrl: urls[shown], generatedResults: takes, activeResultIndex: shown, __listResults: urls, __alignedListResults: urls })
  }
  const edit = node(RUN, "video-to-video", { provider: "wan-videoedit", prompt: "x", resolution: "720p" })
  const [short, long] = [clip(5), clip(10)]

  it.each([0, 1])("shows each run at the take it gets, whichever the card shows (%i)", async (shown) => {
    const nodes = [batch(shown, short, long), edit]
    const wires = [wire("vid.video", `${RUN}.video`, "each")]
    const held = await heldBy(nodes, wires)
    expect(held).toHaveLength(2)
    expect(held[0]).not.toBe(held[1])
    expect(await shownFor(nodes, wires)).toBe(sumOf(held))
  })

  it("and a single run at the take on the card", async () => {
    const nodes = [batch(1, short, long), edit]
    const wires = [wire("vid.video", `${RUN}.video`, "last")]
    expect(await shownFor(nodes, wires)).toBe(sumOf(await heldBy(nodes, wires)))
  })
})

describe("on any graph", () => {
  /** How many graphs of each family, and where the seeds begin: each family has its own. */
  const GRAPHS = Number(process.env.LIST_PRICE_GRAPHS ?? 300)
  const FROM = Number(process.env.LIST_PRICE_FROM ?? 1)
  /** Four pictures on References, beside which each one a run gets may cost more. */
  const FOUR = ["one", "two", "three", "four"].map((name) => upload(`free-${name}`, address(`free-${name}`)))
  const FAMILIES: ReadonlyArray<readonly [string, Record<string, unknown>, readonly ListRunNode[]]> = [
    ["Grok Imagine", { provider: "grok-i2v" }, []],
    ["Seedance 2.5", { provider: "seedance-2-5", duration: 5, resolution: "720p" }, []],
    ["Wan 2.2", { provider: "wan-i2v", resolution: "1080p" }, []],
    ["MiniMax H3", { provider: "minimax-h3", duration: 6, resolution: "768P" }, FOUR],
    ["Kling 3 Omni, beside a reference picture", { provider: "kling-3-omni", duration: 5, resolution: "720p" }, FOUR.slice(0, 1)],
    ["Kling 3 Omni", { provider: "kling-3-omni", duration: 5, resolution: "720p" }, []],
    ["no model named", {}, []],
  ]
  it.each(FAMILIES)("%s is never shown below what its runs hold, and at it where every run holds something", async (_name, settings, beside) => {
    const wrong: string[] = []
    for (let seed = FROM; seed < FROM + GRAPHS; seed++) {
      const drawn = randomStartGraph(seed)
      const wires = [...drawn.wires, ...beside.map(({ id }) => wire(`${id}.image`, `${VIDEO_ID}.imageReferences`))]
      const nodes = [...drawn.nodes, ...beside].map((n) => (n.id === VIDEO_ID ? { ...n, data: { ...n.data, ...settings } } : n))
      const [held, shown] = [await heldBy(nodes, wires, VIDEO_ID), await shownFor(nodes, wires, VIDEO_ID)]
      const isWhole = held.every((one) => typeof one === "number")
      if (isWhole ? shown !== sumOf(held) : shown < sumOf(held)) wrong.push(`${seed}: shown ${shown}, held ${held.join(" + ")}`)
    }
    expect(wrong.length, wrong.slice(0, 12).join("\n")).toBe(0)
  }, scaledTimeout(120_000))

  /** Rarer shapes: an older List, a chain of Teleports left out of the run, a feed that fills a column. */
  const FOUND = [504, 1269, 1591, 2602]
  /** The same graphs into an image that is priced by the pictures it gets: every one of them is a reference. */
  it.each([["GPT Image 2.6 Flare", "gpt-image-2-6-flare"], ["Flux 2 Pro", "flux-2-pro"], ["Ideogram 4.6 Dev", "ideogram-4-6-dev"]])("an image on %s is never shown below what its runs hold", async (_name, provider) => {
    const wrong: string[] = []
    for (const seed of [...FOUND, ...Array.from({ length: GRAPHS }, (_, i) => FROM + i)]) {
      const drawn = randomStartGraph(seed)
      const wires = drawn.wires.map((one) => (one.target === VIDEO_ID && one.targetHandle !== "prompt" ? { ...one, targetHandle: "references" } : one))
      const nodes = drawn.nodes.map((n) => (n.id === VIDEO_ID ? { ...n, type: "generate-image", data: { prompt: "a fox", provider } } : n))
      const [held, shown] = [await heldBy(nodes, wires, VIDEO_ID), await shownFor(nodes, wires, VIDEO_ID)]
      if (shown < sumOf(held)) wrong.push(`${seed}: shown ${shown}, held ${held.join(" + ")}`)
    }
    expect(wrong.length, wrong.slice(0, 12).join("\n")).toBe(0)
  }, scaledTimeout(120_000))
})
