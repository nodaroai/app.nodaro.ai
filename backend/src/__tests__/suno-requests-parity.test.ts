// @test-watches backend/src/ee/billing/docs-price-settings.json
/**
 * Suno's requests, against a fixture recorded BEFORE Suno V4_5PLUS, V4_5ALL
 * and V4_5 had model-catalog entries and price rows of their own (decided
 * 2026-11-12: each version gets its own row, `suno-v4_5plus`, `suno-v4_5all`
 * and `suno-v4_5`, for the version-priced operations, as V5 and V6 have, at
 * the price those runs are charged today).
 *
 * The fixture (fixtures/suno-requests.ts) holds every Suno version the routes
 * accept (and none) on each of the seven Suno operations that run a version,
 * on both lanes: the `/v1/suno/*` route, and the node in a server-run
 * workflow. Each route case and each workflow case is followed into the
 * worker, up to the Suno client call (its request and the credit id it
 * egresses under). Held: the job, the credit id the run is checked and
 * charged under and the price charged for it (the server's own price rule at
 * the hosted deployment's settings), and what the Suno client is asked to send.
 *
 * Add Vocals and Add Instrumental moved to KIE's market lane on 2026-11-23
 * (they had never run: KIE asked for the song's file): their cases send the
 * song, a style and a title, and what each queues, records and asks the
 * client for is the new body (`ADD_TRACK_REQUEST_FIELDS`); their status,
 * credit ids and prices are held to the fixture like every other operation.
 *
 * Song Mashup moved to the market lane on 2026-12-05 and sings by default
 * (the two songs' own words), at a new price: what it queues, records and
 * asks the client for is compared apart (`MASHUP_FIELDS`), and so is what
 * it is charged (`MASHUP_CHARGED`); its status and credit ids are held to
 * the fixture.
 *
 * What may differ is pinned below: on generate, cover and extend, a V4_5PLUS,
 * V4_5ALL or V4_5 run is checked, charged and egressed under its version's
 * row instead of the operation's, at the same price; on every operation a job
 * on one of them records the catalog id it runs (`input_data.resolvedModel`).
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const h = vi.hoisted(() => ({
  client: [] as Array<Record<string, unknown>>,
  guards: [] as Array<{ check: unknown; runModel: unknown }>,
  inserts: [] as Array<Record<string, unknown>>,
}))

vi.mock("@/lib/supabase.js", () => {
  const eq = () => ({ eq, then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok) })
  return {
    supabase: {
      from: vi.fn(() => ({
        insert: (row: Record<string, unknown>) => {
          h.inserts.push(row)
          return { select: () => ({ single: async () => ({ data: { id: "job-1" }, error: null }) }) }
        },
        update: () => ({ eq }),
        select: () => ({ eq, single: async () => ({ data: null, error: null }) }),
      })),
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-123" } }, error: null }) },
    },
  }
})
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn().mockResolvedValue({ id: "queue-job-1" }) }, redis: {} }))
vi.mock("@/middleware/credit-guard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../middleware/credit-guard.js")>()),
  // What each route's guard checks and judges, recorded per request.
  creditGuard: (resolver: (req: unknown) => unknown, opts?: { runModel?: (req: unknown) => unknown }) => async (req: unknown) => {
    h.guards.push({ check: resolver(req), runModel: opts?.runModel?.(req) })
  },
  reserveCreditsForJob: vi.fn().mockResolvedValue({ usageLogId: "usage-1", creditsReserved: 1, watermark: false }),
}))
// The worker side: the Suno client call is recorded, then the run stops (what
// follows it — the result's download and the job's completion — reads no version).
vi.mock("@/providers/kie/suno-client.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../providers/kie/suno-client.js")>()
  const call = (fn: string) => async (params: Record<string, unknown>, opts?: { modelKey?: string }) => {
    h.client.push({ fn, params: JSON.parse(JSON.stringify(params)), egressId: opts?.modelKey })
    throw new Error("suno-parity: stop after the client call")
  }
  return {
    ...orig,
    sunoGenerate: call("sunoGenerate"),
    sunoReplaceSection: call("sunoReplaceSection"),
    sunoCover: call("sunoCover"),
    sunoExtend: call("sunoExtend"),
    sunoMidi: call("sunoMidi"), sunoAddInstrumental: call("sunoAddInstrumental"),
    sunoAddVocals: call("sunoAddVocals"),
    sunoUploadExtend: call("sunoUploadExtend"),
  }
})
vi.mock("@/providers/kie/suno-market.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../providers/kie/suno-market.js")>()
  const call = (fn: string) => async (params: Record<string, unknown>, opts?: { modelKey?: string }) => {
    h.client.push({ fn, params: JSON.parse(JSON.stringify(params)), egressId: opts?.modelKey })
    throw new Error("suno-parity: stop after the client call")
  }
  return { ...orig, sunoMidi: call("sunoMidi"), sunoAddInstrumental: call("sunoAddInstrumental"), sunoAddVocals: call("sunoAddVocals"), sunoMashup: call("sunoMashup") }
})
// A mashup's songs, as our records describe them: neither sings, so nothing is
// read from the provider or transcribed and the run sings nothing.
vi.mock("@/lib/suno-mashup-sources.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/suno-mashup-sources.js")>()),
  mashupSourcesFromRecords: vi.fn(async () => [{ sings: false }, { sings: false }]),
}))
vi.mock("@/workers/handlers/suno-cloud.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../workers/handlers/suno-cloud.js")>()),
  shouldRunSunoOnCloud: vi.fn(async () => false),
}))
vi.mock("@/lib/reconcile/persistence.js", () => ({ makeOnTaskCreated: () => undefined }))
vi.mock("@/workers/shared.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../workers/shared.js")>()),
  setJobProgress: vi.fn().mockResolvedValue(undefined),
  withProgressRamp: vi.fn(async (_job: unknown, _id: unknown, _opts: unknown, run: () => Promise<unknown>) => run()),
}))

import { sunoRoutes } from "../routes/suno.js"
import { videoQueue } from "../lib/queue.js"
import { reserveCreditsForJob } from "../middleware/credit-guard.js"
import { buildPayload } from "../services/workflow-engine/payload-builder.js"
import type { ResolvedInputs, SimpleNode } from "../services/workflow-engine/types.js"
import { sunoHandlers } from "../workers/handlers/suno.js"
import { statedPrices } from "../ee/billing/stated-prices.js"
import { SUNO_REQUESTS_BEFORE_VERSION_ROWS } from "./fixtures/suno-requests.js"

vi.mock("@/lib/safe-fetch-bytes.js", async (original) => ({
  ...(await original<typeof import("../lib/safe-fetch-bytes.js")>()),
  safeFetchBytes: async (url: string) => url.endsWith("good.mid")
    ? Buffer.from("4d546864000000060000000100604d54726b0000000400ff2f00", "hex")
    : Buffer.from("not MIDI"),
}))

const USER = "00000000-0000-4000-8000-000000000001"
const AUDIO = "https://cdn.example.com/track.mp3"
const AUDIO_2 = "https://cdn.example.com/track-2.mp3"
const ADD_TRACK_SONG = { taskId: "task-1", audioId: "track-1", uploadUrl: AUDIO, style: "soul", title: "Song" }

type Json = Record<string, unknown>

/** Every Suno version the routes accepted when the fixture was recorded (`SUNO_MODELS` then), and none. */
const VERSIONS = [undefined, "V6", "V6_WILD", "V6_MINI", "V5_5", "V5", "V4_5PLUS", "V4_5ALL", "V4_5", "V4"] as const
/** The versions that get their own row (decided 2026-11-12), with it. */
const NEW_ROWS: Readonly<Record<string, string>> = { V4_5PLUS: "suno-v4_5plus", V4_5ALL: "suno-v4_5all", V4_5: "suno-v4_5" }
const VERSION_PRICED = ["suno-generate", "suno-cover", "suno-extend"]

/** Each operation: its route body and its node's data (and the inputs wired to it). */
const SUNO_CASE_INPUTS: Readonly<Record<string, { route: Json; node: Json; inputs?: Json }>> = {
  "suno-generate": { route: { prompt: "an upbeat song about the sea" }, node: { prompt: "an upbeat song about the sea" } },
  "suno-cover": { route: { prompt: "a slow acoustic cover", uploadUrl: AUDIO }, node: { prompt: "a slow acoustic cover", uploadUrl: AUDIO } },
  "suno-extend": { route: { audioId: "track-1", prompt: "keep going", continueAt: 30 }, node: { audioId: "track-1", prompt: "keep going", continueAt: 30 } },
  "suno-mashup": { route: { uploadUrlList: [AUDIO, AUDIO_2] }, node: {}, inputs: { audioUrl: AUDIO, audioUrl2: AUDIO_2 } },
  "suno-upload-extend": { route: { uploadUrl: AUDIO, continueAt: 30 }, node: { uploadUrl: AUDIO, continueAt: 30 } },
  "suno-add-instrumental": { route: { ...ADD_TRACK_SONG }, node: { ...ADD_TRACK_SONG } },
  "suno-add-vocals": { route: { ...ADD_TRACK_SONG }, node: { ...ADD_TRACK_SONG } },
}

/**
 * Add Vocals / Add Instrumental (decided 2026-11-23): the song, a style and a
 * title, so neither lane needs a job-row lookup; their request fields are new
 * and are compared apart from the fixture.
 */
const ADD_TRACK_OPS: readonly string[] = ["suno-add-instrumental", "suno-add-vocals"]
const ADD_TRACK_REQUEST_FIELDS = (r: Json): Json => ({
  ...r,
  queued: undefined,
  inputData: undefined,
  payload: undefined,
  client: r.client === undefined ? undefined : { ...(r.client as Json), params: undefined },
})

/** Song Mashup (decided 2026-12-05): its request fields and its charged price are new, compared apart from the fixture. */
const MASHUP_OP = "suno-mashup"
const MASHUP_CHARGED = 72
const MASHUP_FIELDS = (r: Json): Json => ({
  ...ADD_TRACK_REQUEST_FIELDS(r),
  checkCharged: undefined,
  debitCharged: undefined,
  charged: undefined,
})
const fieldsViewOf = (op: string): ((r: Json) => Json) =>
  op === MASHUP_OP ? MASHUP_FIELDS : ADD_TRACK_OPS.includes(op) ? ADD_TRACK_REQUEST_FIELDS : (r) => r

const caseName = (op: string, version: string | undefined) => `${op} @ ${version ?? "(no version)"}`
const CASES = Object.keys(SUNO_CASE_INPUTS).flatMap((op) => VERSIONS.map((version) => ({ name: caseName(op, version), op, version })))

/** The price a run is charged for an id: the server's own price rule at the hosted deployment's settings. */
const charged = (id: unknown) => (typeof id === "string" ? statedPrices().credits(id) : undefined)

let app: FastifyInstance

beforeAll(async () => {
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const body = req.body as Json | undefined
    if (typeof body?.userId === "string") req.userId = body.userId
  })
  await app.register(async (instance) => sunoRoutes(instance))
  await app.ready()
})

afterAll(async () => {
  await app?.close()
})

beforeEach(() => {
  h.client.length = 0
  h.guards.length = 0
  h.inserts.length = 0
})

/** What the Suno client is asked for when the worker runs this job. */
async function clientCallOf(jobName: string, payload: Json): Promise<Json> {
  h.client.length = 0
  const ctx = { jobId: "job-1", jobUserId: USER, usageLogId: "usage-1", shouldWatermark: false }
  await expect(
    sunoHandlers[jobName]!({ name: jobName, data: { ...payload, jobId: "job-1" }, id: "bull-1", updateProgress: vi.fn(), updateData: vi.fn() } as never, ctx as never),
  ).rejects.toThrow("suno-parity: stop after the client call")
  expect(h.client).toHaveLength(1)
  return h.client[0]!
}

async function routeCase(c: { op: string; version: string | undefined }, overrides: Json = {}) {
  h.guards.length = 0
  h.inserts.length = 0
  vi.mocked(videoQueue.add).mockClear()
  vi.mocked(reserveCreditsForJob).mockClear()
  const body: Json = { ...SUNO_CASE_INPUTS[c.op]!.route, ...(c.version ? { model: c.version } : {}), ...overrides }
  const res = await app.inject({ method: "POST", url: `/v1/suno/${c.op.slice("suno-".length)}`, payload: { userId: USER, ...body } })
  const queued = vi.mocked(videoQueue.add).mock.calls.at(-1) as [string, Json] | undefined
  const debit = vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3] as string | undefined
  const guard = h.guards.at(-1)
  return {
    status: res.statusCode,
    response: res.json() as Json,
    check: guard?.check,
    checkCharged: charged(guard?.check),
    runModel: guard?.runModel,
    debit,
    debitCharged: charged(debit),
    queued: queued ? { name: queued[0], data: { ...queued[1], jobId: undefined } } : undefined,
    inputData: h.inserts.at(-1)?.input_data as Json | undefined,
    client: queued ? await clientCallOf(queued[0], queued[1]) : undefined,
  }
}

async function workflowCase(c: { op: string; version: string | undefined }, overrides: Json = {}) {
  const spec = SUNO_CASE_INPUTS[c.op]!
  const node = { id: `${c.op}-1`, type: c.op, data: { label: "Suno", ...spec.node, ...(c.version ? { model: c.version } : {}), ...overrides } } as SimpleNode
  const built = buildPayload(node, "job-1", (spec.inputs ?? {}) as ResolvedInputs, "usage-1", { nodes: [node], edges: [], nodeStates: {} } as never)
  return {
    jobName: built.jobName,
    modelIdentifier: built.modelIdentifier,
    charged: charged(built.modelIdentifier),
    payload: built.payload,
    client: await clientCallOf(built.jobName, built.payload as Json),
  }
}

type Recorded = { route: Record<string, Json>; workflow: Record<string, Json> }

async function record(): Promise<Recorded> {
  const route: Record<string, Json> = {}
  for (const c of CASES) route[c.name] = JSON.parse(JSON.stringify(await routeCase(c))) as Json
  const workflow: Record<string, Json> = {}
  for (const c of CASES) workflow[c.name] = JSON.parse(JSON.stringify(await workflowCase(c))) as Json
  return { route, workflow }
}

describe.each(["V6_1", "V6_1_WILD"])("Suno %s", (version) => {
  it.each(Object.keys(SUNO_CASE_INPUTS))("%s keeps the selected model and price on both paths", async (op) => {
    const route = await routeCase({ op, version })
    const workflow = await workflowCase({ op, version })
    const key = VERSION_PRICED.includes(op) ? `suno-${version.toLowerCase()}` : op
    expect(route.status).toBe(200)
    expect(route.debit).toBe(key)
    expect(workflow.modelIdentifier).toBe(key)
    for (const client of [route.client, workflow.client]) {
      expect(client).toMatchObject({ params: { model: version }, egressId: key })
    }
  })
})

describe("Suno MIDI", () => {
  const midiUrl = "https://cdn.example.com/good.mid"
  it("rejects a MIDI reference with a persona before charging or queuing", async () => {
    const result = await routeCase({ op: "suno-generate", version: "V6_1" }, { midiUrl, personaId: "voice-1" })
    expect(result.status).toBe(400)
    expect(JSON.stringify(result.response)).toContain("Remove the voice persona or the MIDI reference")
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("blocks only MIDI vocals under a forced voice policy before reserving credits", async () => {
    const { registerPromptPolicy, clearPromptPolicies } = await import("../lib/prompt-policy.js")
    registerPromptPolicy({ id: "test-required-voice", apply: (a) => ({ ...a, vocalGender: "female" }) })
    const c = { op: "suno-generate", version: "V6_1" }
    try {
      const refused = await routeCase(c, { midiUrl, vocalGender: "female" })
      expect(refused.status).toBe(400)
      expect(reserveCreditsForJob).not.toHaveBeenCalled()
      expect(videoQueue.add).not.toHaveBeenCalled()
      const allowed = await routeCase(c, { midiUrl, instrumental: true })
      expect(allowed.status).toBe(200)
      expect(allowed.client?.fn).toBe("sunoMidi")
      expect((await routeCase(c)).client?.fn).toBe("sunoGenerate")
    } finally {
      clearPromptPolicies()
    }
  })
  it.each(["V6_1", "V6_1_WILD", "V6_WILD"])("keeps %s and its standard price on both paths", async (version) => {
    const c = { op: "suno-generate", version }
    const route = await routeCase(c, { midiUrl, prompt: "" })
    const workflow = await workflowCase(c, { midiUrl, prompt: "" })
    const id = "suno-" + version.toLowerCase()
    expect(route).toMatchObject({ status: 200, check: id, debit: id, debitCharged: 33 })
    expect(workflow.modelIdentifier).toBe(id)
    for (const client of [route.client, workflow.client]) {
      expect(client).toMatchObject({ fn: "sunoMidi", params: { model: version, midiUrl }, egressId: id })
    }
  })
  it.each([
    { model: "V6", midiUrl },
    { model: "V6_1", midiUrl, customMode: true },
    { model: "V6_1", midiUrl: "https://cdn.example.com/bad.mid" },
  ])("refuses invalid MIDI before a reservation", async (input) => {
    const route = await routeCase({ op: "suno-generate", version: input.model }, input)
    expect(route.status).toBe(400)
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })
})

describe("Suno Max Mode", () => {
  it.each([undefined, "V6_1"])("Replace Section preserves model %s and reserves its own Max price", async (model) => {
    const data = {
      taskId: "src", audioId: "song", infillStartS: 10, infillEndS: 25,
      prompt: "bridge", title: "Song", tags: "rock", fullLyrics: "lyrics", maxMode: true,
      ...(model ? { model } : {}),
    }
    vi.mocked(reserveCreditsForJob).mockClear()
    const res = await app.inject({ method: "POST", url: "/v1/suno/replace-section", payload: { userId: USER, ...data } })
    expect(res.statusCode).toBe(200)
    const id = "suno-replace-section:max"
    expect(h.guards.at(-1)?.check).toBe(id)
    expect(vi.mocked(reserveCreditsForJob).mock.calls.at(-1)?.[3]).toBe(id)
    expect(charged(id)).toBe(37)
    const node = { id: "section", type: "suno-replace-section", data } as SimpleNode
    const built = buildPayload(node, "job-1", {} as ResolvedInputs, "usage-1", { nodes: [node], edges: [], nodeStates: {} } as never)
    expect(built.modelIdentifier).toBe(id)
    for (const payload of [built.payload, vi.mocked(videoQueue.add).mock.calls.at(-1)?.[1]]) {
      const client = await clientCallOf("suno-replace-section", payload as Json)
      expect(client.egressId).toBe(id)
      expect((client.params as Json).model).toBe(model)
      expect((client.params as Json).maxMode).toBe(true)
    }
  })

  it("records the provider cost for each Max operation only when enabled", async () => {
    const { sunoMaxCostUsd } = await import("../providers/kie/suno-max.js")
    for (const op of Object.keys(SUNO_CASE_INPUTS)) {
      expect(sunoMaxCostUsd(op, true)).toBe(0.12)
      expect(sunoMaxCostUsd(op, false)).toBeUndefined()
    }
    expect(sunoMaxCostUsd("suno-replace-section", true)).toBe(0.05)
    expect(sunoMaxCostUsd("suno-speech", true)).toBeUndefined()
  })

  it.each(Object.keys(SUNO_CASE_INPUTS))("%s uses one Max price from guard through provider", async (op) => {
    const c = { op, version: "V6_1" }
    const options = op === "suno-generate" ? { customMode: true, maxMode: true, style: "Jazz", title: "Sea" } : { maxMode: true }
    const route = await routeCase(c, options)
    const workflow = await workflowCase(c, options)
    const id = op + ":max"
    const price = op === "suno-mashup" ? 105 : 66
    expect(route).toMatchObject({ status: 200, check: id, debit: id, checkCharged: price, debitCharged: price, inputData: { maxMode: true } })
    expect(workflow).toMatchObject({ modelIdentifier: id, charged: price })
    for (const client of [route.client, workflow.client]) {
      expect(client).toMatchObject({ params: { model: c.version, maxMode: true }, egressId: id })
    }
  })

  it.each([["V6_1", false], ["V5", true]] as const)("rejects invalid Max requests before reservation (%s, custom %s)", async (version, customMode) => {
    const c = { op: "suno-generate", version }
    const options = { customMode, maxMode: true }
    const route = await routeCase(c, options)
    expect(route.status).toBe(400)
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
    await expect(workflowCase(c, options)).rejects.toThrow(/Max Mode/)
  })
})

let before: Recorded
let now: Recorded

describe("Suno's requests are what they were before V4_5PLUS, V4_5ALL and V4_5 had rows of their own", () => {
  beforeAll(async () => {
    // Only the list of valid versions in the old Add Track refusals grew.
    // Keep the historical fixture intact and check the exact expanded message.
    before = JSON.parse(JSON.stringify(SUNO_REQUESTS_BEFORE_VERSION_ROWS, (_key, value) =>
      typeof value === "string" ? value.replace('Invalid option: expected one of "V6"|', 'Invalid option: expected one of "V6_1"|"V6_1_WILD"|"V6"|') : value,
    )) as Recorded
    now = await record()
  }, 120_000)

  it("recorded every case (the fixture and this file name the same runs)", () => {
    expect(Object.keys(now.route).sort()).toEqual(Object.keys(before.route).sort())
    expect(Object.keys(now.workflow).sort()).toEqual(Object.keys(before.workflow).sort())
    expect(Object.keys(now.route)).toHaveLength(CASES.length)
  })

  it("every case on a version that keeps its row is byte for byte what it was, on both lanes", () => {
    for (const c of CASES) {
      if (c.version && Object.hasOwn(NEW_ROWS, c.version)) continue
      const view = fieldsViewOf(c.op)
      expect(view(now.route[c.name]!), `route: ${c.name}`).toEqual(view(before.route[c.name]!))
      expect(view(now.workflow[c.name]!), `workflow: ${c.name}`).toEqual(view(before.workflow[c.name]!))
    }
  })

  it("Add Vocals / Add Instrumental ask the market-lane client for the song, the style and the title, on both lanes", () => {
    for (const c of CASES.filter((k) => ADD_TRACK_OPS.includes(k.op))) {
      for (const lane of [now.route[c.name]!, now.workflow[c.name]!]) {
        // A version these tools do not take is refused at the route: nothing is asked of the client.
        if (lane.client === undefined) continue
        const client = lane.client as Json
        expect(client.fn, c.name).toBe(c.op === "suno-add-vocals" ? "sunoAddVocals" : "sunoAddInstrumental")
        expect(client.params, c.name).toMatchObject({ uploadUrl: AUDIO, style: "soul", title: "Song", ...(c.version ? { model: c.version } : {}) })
      }
    }
  })

  it("Song Mashup asks the market-lane client for the two songs, with the songs' style and title or the fallbacks, on both lanes", () => {
    for (const c of CASES.filter((k) => k.op === MASHUP_OP)) {
      for (const lane of [now.route[c.name]!, now.workflow[c.name]!]) {
        if (lane.client === undefined) continue
        const client = lane.client as Json
        expect(client.fn, c.name).toBe("sunoMashup")
        expect(client.params, c.name).toMatchObject({ uploadUrlList: [AUDIO, AUDIO_2], ...(c.version ? { model: c.version } : {}), style: "mashup", title: "Mashup" })
        // Neither song sings (the records above): nothing to sing, so no lyrics and no voice.
        expect(client.params, c.name).not.toHaveProperty("lyrics")
        expect(client.params, c.name).not.toHaveProperty("vocalGender")
      }
    }
  })

  it("Song Mashup is charged its new price on both lanes, for every version", () => {
    for (const c of CASES.filter((k) => k.op === MASHUP_OP)) {
      const run = { route: now.route[c.name]!, workflow: now.workflow[c.name]! }
      expect(run.route.checkCharged, c.name).toBe(MASHUP_CHARGED)
      expect(run.workflow.charged, c.name).toBe(MASHUP_CHARGED)
      if (run.route.status === 200) expect(run.route.debitCharged, c.name).toBe(MASHUP_CHARGED)
    }
  })

  it("every other run is charged what it was: 33 credits, for every version on every operation", () => {
    for (const c of CASES.filter((k) => k.op !== MASHUP_OP)) {
      const was = { route: before.route[c.name]!, workflow: before.workflow[c.name]! }
      const run = { route: now.route[c.name]!, workflow: now.workflow[c.name]! }
      expect([run.route.checkCharged, run.route.debitCharged, run.workflow.charged], c.name)
        .toEqual([was.route.checkCharged, was.route.debitCharged, was.workflow.charged])
      expect(run.route.checkCharged, c.name).toBe(33)
      expect(run.workflow.charged, c.name).toBe(33)
      if (run.route.status === 200) expect(run.route.debitCharged, c.name).toBe(33)
    }
  })

  it("V4_5PLUS, V4_5ALL and V4_5 on generate, cover and extend are checked, charged and egressed under their own row", () => {
    for (const [version, row] of Object.entries(NEW_ROWS)) {
      for (const op of VERSION_PRICED) {
        const name = caseName(op, version)
        const was = { route: before.route[name]!, workflow: before.workflow[name]! }
        const run = { route: now.route[name]!, workflow: now.workflow[name]! }
        // Before: the operation's row.
        expect([was.route.check, was.route.debit, was.workflow.modelIdentifier], name).toEqual([op, op, op])
        expect([(was.route.client as Json).egressId, (was.workflow.client as Json).egressId], name).toEqual([op, op])
        // Now: the version's row, everywhere the id is read.
        expect([run.route.check, run.route.debit, run.workflow.modelIdentifier], name).toEqual([row, row, row])
        expect([(run.route.client as Json).egressId, (run.workflow.client as Json).egressId], name).toEqual([row, row])
      }
    }
  })

  it("a job on one of them records the catalog id it runs; nothing else in any request moved", () => {
    const withoutIds = (r: Json) => ({
      ...r,
      check: undefined,
      debit: undefined,
      modelIdentifier: undefined,
      runModel: undefined,
      inputData: r.inputData === undefined ? undefined : { ...(r.inputData as Json), resolvedModel: undefined },
      client: r.client === undefined ? undefined : { ...(r.client as Json), egressId: undefined },
    })
    for (const [version, catalogId] of Object.entries(NEW_ROWS)) {
      for (const op of Object.keys(SUNO_CASE_INPUTS)) {
        const name = caseName(op, version)
        const was = { route: before.route[name]!, workflow: before.workflow[name]! }
        const run = { route: now.route[name]!, workflow: now.workflow[name]! }
        const fields = fieldsViewOf(op)
        const view = (r: Json) => withoutIds(fields(r))
        expect(view(run.route), `route: ${name}`).toEqual(view(was.route))
        expect(view(run.workflow), `workflow: ${name}`).toEqual(view(was.workflow))
        // The model the route judges, and the one its job records, is the version's catalog entry.
        expect(was.route.runModel, name).toBe(version)
        expect(run.route.runModel, name).toBe(catalogId)
        if (was.route.status === 200) {
          expect((was.route.inputData as Json).resolvedModel, name).toBe(version)
          expect((run.route.inputData as Json).resolvedModel, name).toBe(catalogId)
        }
        // The flat-key operations keep their row whatever the version.
        if (!VERSION_PRICED.includes(op)) {
          expect([run.route.check, run.workflow.modelIdentifier], name).toEqual([op, op])
          expect([run.route.check, run.workflow.modelIdentifier], name).toEqual([was.route.check, was.workflow.modelIdentifier])
        }
      }
    }
  })
})
