// @test-reads-none the settings, the environment and the engine's declaration are faked in memory
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { FastifyInstance } from "fastify"
import type { Scope } from "../../../scopes.js"
import { _resetPluginSupportsForTests, setPluginSupports } from "../../../private-plugins/supports-registry.js"
import { buildServer, callTool, listTools } from "./_helpers.js"

/**
 * `modify_video` lists Video Remake's engines offered here only
 * (lib/cast-swap-engines.ts, resolved with the sizes as the MCP server resolves
 * them): Nodaro Wave only where the engine package declares it AND the
 * `video_remake_offer` row lists this environment. A call that names Nodaro
 * Wave where it is not offered is refused as `video_remake` refuses it (503
 * `engine_unavailable`), sending nothing.
 */
const h = vi.hoisted(() => ({ offer: null as unknown }))

vi.mock("../../../supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../../../config.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../config.js")>()), hasCredits: () => true }))
vi.mock("../../user-preferences.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../user-preferences.js")>()),
  getUserMcpPreferences: vi.fn(async () => ({})),
}))
vi.mock("../../../app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../app-settings.js")>()),
  getAppSettings: async () => ({ video_remake_offer: h.offer }),
  settingsReadFailed: () => false,
}))

const { registerVideoVerbs } = await import("../verbs-video.js")
const { newSession } = await import("../../session.js")
const { resolveToolOffer } = await import("../../tool-offer.js")
const { resolveVideoRemakeSizes } = await import("../../video-remake-sizes.js")
const { __resetAvailabilityOverridesForTests, __availabilityUniverseReadyForTests } = await import("../../../availability-override.js")

/** Every engine from before Nodaro Wave, as a current package declares them; and one that also runs Nodaro Wave. */
const TODAY = { engines: ["nodaro-prism", "nodaro-pulse", "seedance-2-5", "kling-4"], engineAliases: true }
const WITH_WAVE = { ...TODAY, engines: [...TODAY.engines, "nodaro-wave", "happywan"], choices: ["nodaro-wave-prime"] }
const LISTED_HERE = { "nodaro-wave": { environments: ["staging"] } }

const QUOTE = { totalCredits: 12, expectedCredits: 9, breakdown: { base: 5, motion: 7, references: 0 }, settlesLower: false }
const ESTIMATE = "/v1/video-remake/estimate"
const CLIP = "https://cdn.example/clip.mp4"
const textOf = (res: { content: { text?: string }[] }) => res.content.map((c) => c.text ?? "").join("\n")

function stubFastify() {
  const calls: { url?: string; payload?: Record<string, unknown> }[] = []
  const fastify = {
    inject: async (opts: { url?: string; payload?: Record<string, unknown> }) => {
      calls.push(opts)
      if (opts.url === ESTIMATE) return { statusCode: 200, body: JSON.stringify({ ...QUOTE, engine: "nodaro-wave" }) }
      return { statusCode: 404, body: JSON.stringify({ message: "not found" }) }
    },
  } as unknown as FastifyInstance
  return { fastify, calls }
}

async function serverWith(fastify: FastifyInstance) {
  const server = buildServer()
  const session = newSession({ userId: "u1", scopes: ["workflows:execute"] as Scope[], clientName: "test", offer: await resolveToolOffer("u1") })
  registerVideoVerbs({ server, session, fastify, videoRemakeSizes: await resolveVideoRemakeSizes() })
  return server
}

async function modelText() {
  const def = (await listTools(await serverWith(stubFastify().fastify))).find((t) => t.name === "modify_video")!
  const model = (def.inputSchema as { properties: Record<string, { description?: string }> }).properties.model!.description ?? ""
  return { description: def.description ?? "", model }
}

const KEYS = ["RUNTIME_ENV", "RAILWAY_ENVIRONMENT_NAME"] as const
const saved: Record<string, string | undefined> = {}

beforeAll(async () => {
  await __availabilityUniverseReadyForTests()
})

beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
  process.env.RAILWAY_ENVIRONMENT_NAME = "staging"
  h.offer = null
  _resetPluginSupportsForTests()
})

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  _resetPluginSupportsForTests()
  __resetAvailabilityOverridesForTests()
})

const declare = (castSwap: unknown) => setPluginSupports({ castSwap: castSwap as never })

describe("modify_video and Nodaro Wave", () => {
  it("names Nodaro Wave nowhere where it is not offered here, and the two engines as before", async () => {
    for (const [castSwap, offer] of [
      [TODAY, LISTED_HERE],
      [WITH_WAVE, null],
      [WITH_WAVE, { "nodaro-wave": { environments: ["production"] } }],
    ] as const) {
      _resetPluginSupportsForTests()
      declare(castSwap)
      h.offer = offer
      const { description, model } = await modelText()
      expect(`${description} ${model}`).not.toMatch(/nodaro-wave|Nodaro Wave/)
      expect(description).toContain("models `nodaro-prism` / `nodaro-pulse`, Nodaro's own")
      expect(model).toContain("Options: nodaro-prism, nodaro-pulse, ")
    }
  })

  it("names it where it is offered here", async () => {
    declare(WITH_WAVE)
    h.offer = LISTED_HERE
    const { description, model } = await modelText()
    expect(description).toContain("models `nodaro-prism` / `nodaro-pulse` / `nodaro-wave`, Nodaro's own")
    expect(description).toContain("Nodaro Wave: a 2-45 s clip; no art style.")
    expect(model).toContain("Options: nodaro-prism, nodaro-pulse, nodaro-wave, ")
  })

  it("a call that names it where it is not offered is refused engine_unavailable, sending nothing", async () => {
    declare(WITH_WAVE)
    const { fastify, calls } = stubFastify()
    const res = await callTool(await serverWith(fastify), "modify_video", { prompt: "night", video_url: CLIP, model: "nodaro-wave" })
    expect(res.isError).toBe(true)
    expect(textOf(res)).toContain("engine_unavailable")
    expect(calls).toEqual([])
  })

  it("quotes Wave Precise without a model and pins the selection for confirmation, except for drafts", async () => {
    declare({ ...WITH_WAVE, waveModes: true })
    h.offer = LISTED_HERE
    const { fastify, calls } = stubFastify()
    const server = await serverWith(fastify)
    const res = await callTool(server, "modify_video", { prompt: "night", video_url: CLIP })
    expect(calls[0]!.payload).toMatchObject({ engine: "happywan", style: "precise" })
    expect(res.structuredContent).toMatchObject({ videoRemake: { arguments: { engine: "nodaro-wave", style: "precise" } } })
    await callTool(await serverWith(fastify), "modify_video", { prompt: "night", video_url: CLIP, draft: true })
    expect(calls[1]!.payload).toMatchObject({ engine: "seedance-2-5", draft: true })
    expect((await modelText()).model).toContain("nodaro-wave")
  })

  it("where offered, it is quoted through video_remake's estimate as its internal id", async () => {
    declare(WITH_WAVE)
    h.offer = LISTED_HERE
    const { fastify, calls } = stubFastify()
    const res = await callTool(await serverWith(fastify), "modify_video", { prompt: "night", video_url: CLIP, model: "nodaro-wave" })
    expect(res.isError).toBeFalsy()
    expect(calls.map((c) => c.url)).toEqual([ESTIMATE])
    expect(calls[0]!.payload).toMatchObject({ engine: "happywan", postPrompt: "night" })
  })
})
