// @test-reads-none the settings, the environment and the engine's declaration are faked in memory
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { newSession } from "../../session.js"
import { _resetPluginSupportsForTests, setPluginSupports } from "../../../private-plugins/supports-registry.js"
import { buildServer, callTool, listTools } from "./_helpers.js"

/**
 * `video_remake` names and runs only the engines and choices this deployment
 * offers (lib/cast-swap-engines.ts `offeredVideoRemakeEngines` /
 * `offeredVideoRemakeChoices`): Nodaro Wave and its Prime choice only where the
 * engine package declares them AND the `video_remake_offer` row lists this
 * environment. Its `engine` argument lists only the ids offered here (the
 * generated docs: the ids from before Nodaro Wave), yet takes every id, so the
 * call refuses one not offered here with 503 `engine_unavailable`, sending
 * nothing. With nothing listed, every word and every listed id of the tool is
 * what it was before Nodaro Wave.
 */
const h = vi.hoisted(() => ({ offer: null as unknown, mcpStart: null as unknown }))

vi.mock("../../../supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../../../config.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../config.js")>()), hasCredits: () => true }))
vi.mock("../../../app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../app-settings.js")>()),
  getAppSettings: async () => ({ video_remake_offer: h.offer, video_remake_mcp_start: h.mcpStart, video_remake_api_start: { engine: "nodaro-prism", style: "precise" } }),
  settingsReadFailed: () => false,
}))

const { registerCastSwapTools } = await import("../cast-swap.js")
const { resolveVideoRemakeSizes } = await import("../../video-remake-sizes.js")

/** Every engine and choice from before Nodaro Wave, as a current package declares them. */
const TODAY = { engines: ["nodaro-prism", "nodaro-pulse", "nodaro-prism-flash", "nodaro-pulse-flash", "seedance-2-5", "kling-4"], flashChoices: true }
/** A package that also runs Nodaro Wave and its Prime choice. */
const WITH_WAVE = { ...TODAY, engines: [...TODAY.engines, "nodaro-wave", "happywan"], choices: ["nodaro-wave-prime"] }
const LISTED_HERE = { "nodaro-wave": { environments: ["staging"] }, "nodaro-wave-prime": { environments: ["staging"] } }

/** The words from before Nodaro Wave, verbatim. */
const ENGINE_SENTENCE_BEFORE = 'engine picks the engine: "nodaro-prism" (Nodaro Prism, the default) or "nodaro-pulse" (Nodaro Pulse; no draft); '
const ENGINE_ARG_BEFORE =
  'Uses the configured MCP default where offered, otherwise "nodaro-prism" (Nodaro Prism). "nodaro-pulse" (Nodaro Pulse): no draft, no Full Quality. Where offered, at a lower price (else flash_not_offered): "nodaro-prism-flash" (at most 10 images) and "nodaro-pulse-flash" (at most 20 s); neither has a draft or Full Quality. Their sizes: see resolution.'

const QUOTE = { totalCredits: 12, breakdown: { castSwap: 5, seedance: 7, references: 0 }, settlesLower: false }
const ARGS = { video_url: "https://cdn.example/clip.mp4", roles: [], post_prompt: "make it night" }

const KEYS = ["RUNTIME_ENV", "RAILWAY_ENVIRONMENT_NAME"] as const
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
  process.env.RAILWAY_ENVIRONMENT_NAME = "staging"
  h.offer = null
  h.mcpStart = null
  _resetPluginSupportsForTests()
})

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  _resetPluginSupportsForTests()
})

const declare = (castSwap: unknown) => setPluginSupports({ castSwap: castSwap as never })

function stubFastify() {
  const calls: { url?: string; payload?: unknown }[] = []
  const fastify = {
    inject: async (opts: { url?: string; payload?: unknown }) => {
      calls.push(opts)
      if (opts.url === "/v1/video-remake/estimate") return { statusCode: 200, body: JSON.stringify(QUOTE) }
      return { statusCode: 404, body: JSON.stringify({ message: "not found" }) }
    },
  } as unknown as FastifyInstance
  return { fastify, calls }
}

/** The tool as a session of this deployment lists it (its sizes and offer resolved as the MCP server resolves them). */
async function tool(fastify: FastifyInstance = stubFastify().fastify) {
  const server = buildServer()
  const videoRemakeSizes = await resolveVideoRemakeSizes()
  registerCastSwapTools({ server, session: newSession({ userId: "u1", scopes: ["workflows:execute"], clientName: "test" }), fastify, videoRemakeSizes })
  const listed = (await listTools(server)).find((t) => t.name === "video_remake")!
  const engine = (listed.inputSchema as { properties: Record<string, { description?: string; enum?: string[] }> }).properties.engine!
  return { server, description: listed.description ?? "", engine }
}

describe("video_remake's words name only what is offered here", () => {
  it("with nothing listed, every word on engines is what it was before Nodaro Wave (with or without Wave in the package)", async () => {
    for (const castSwap of [TODAY, WITH_WAVE]) {
      _resetPluginSupportsForTests()
      declare(castSwap)
      const { description, engine } = await tool()
      expect(description).toContain(ENGINE_SENTENCE_BEFORE)
      expect(engine.description).toBe(ENGINE_ARG_BEFORE)
      expect(`${description} ${engine.description}`).not.toMatch(/wave|prime/i)
    }
  })

  it("unresolved (the generated docs), the words before Nodaro Wave", async () => {
    const server = buildServer()
    registerCastSwapTools({ server, session: newSession({ userId: "u1", scopes: ["workflows:execute"], clientName: "test" }), fastify: stubFastify().fastify })
    const listed = (await listTools(server)).find((t) => t.name === "video_remake")!
    const engine = (listed.inputSchema as { properties: Record<string, { description?: string }> }).properties.engine!
    expect(listed.description).toContain(ENGINE_SENTENCE_BEFORE)
    expect(engine.description).toBe(ENGINE_ARG_BEFORE)
  })

  it("describes Wave modes and Prime native 4K only when supported", async () => {
    declare({ ...WITH_WAVE, waveModes: true })
    h.offer = LISTED_HERE
    const { description, engine } = await tool()
    expect(description).toContain("Precise or Flex")
    expect(engine.description).toContain("native 4K Full")
    expect(engine.description).not.toContain("no art style")
  })

  it("says which engine a 3D previz clip goes to once Wave takes one, and the words of before otherwise", async () => {
    h.offer = LISTED_HERE
    declare(WITH_WAVE)
    const before = await tool()
    expect(before.description).toContain("(Nodaro Prism; drafts and 3D previs)")
    expect(before.engine.description).toContain('Drafts and 3D previs default to "nodaro-prism".')
    _resetPluginSupportsForTests()
    declare({ ...WITH_WAVE, waveModes: true, previz: true, previzWave: true })
    const { description, engine } = await tool()
    expect(description).toContain("(Nodaro Prism; drafts, and 3D previs with pictures)")
    expect(description).toContain("(Nodaro Wave, the default; 3D previs without pictures; ")
    expect(engine.description).toContain('Drafts, and 3D previs with pictures, default to "nodaro-prism"; 3D previs without pictures to "nodaro-wave".')
  })

  it("where Nodaro Wave and its Prime choice are offered, names them, Prime by its kind (faster, at its own price; never a lower one)", async () => {
    declare(WITH_WAVE)
    h.offer = LISTED_HERE
    const { description, engine } = await tool()
    expect(description).toContain('engine picks the engine: "nodaro-prism" (Nodaro Prism; drafts and 3D previs), "nodaro-pulse" (Nodaro Pulse; no draft) or "nodaro-wave" (Nodaro Wave, the default; no draft, no art style); ')
    expect(engine.description).toContain('"nodaro-wave" (Nodaro Wave): no draft, no Full Quality, no art style or Flex.')
    expect(engine.description).toContain('Faster, at its own price: "nodaro-wave-prime" (Nodaro Wave Prime): 480p, 720p or 1080p; no draft or Full Quality.')
    // The Flash words as before, ahead of Prime's.
    expect(engine.description).toContain('Where offered, at a lower price (else flash_not_offered): "nodaro-prism-flash" (at most 10 images) and "nodaro-pulse-flash" (at most 20 s); neither has a draft or Full Quality.')
    expect(engine.description).not.toMatch(/prime[^.]*lower/i)
  })

  it("a package that runs Nodaro Prism alone: only Prism and its Flash choice are named, in the singular", async () => {
    for (const castSwap of [undefined, { engines: ["nodaro-prism", "nodaro-prism-flash", "seedance-2-5"], flashChoices: true }]) {
      _resetPluginSupportsForTests()
      if (castSwap) declare(castSwap)
      h.offer = LISTED_HERE
      const { description, engine } = await tool()
      expect(description).toContain('engine picks the engine: "nodaro-prism" (Nodaro Prism, the default); ')
      expect(engine.description).toBe(
        'Uses the configured MCP default where offered, otherwise "nodaro-prism" (Nodaro Prism). Where offered, at a lower price (else flash_not_offered): "nodaro-prism-flash" (at most 10 images); it has no draft or Full Quality. Its sizes: see resolution.',
      )
      expect(`${description} ${engine.description}`).not.toMatch(/pulse|wave|prime/i)
    }
  })

  it("Nodaro Wave offered without Prime: no word of Prime", async () => {
    declare(WITH_WAVE)
    h.offer = { "nodaro-wave": { environments: ["staging"] } }
    const { description, engine } = await tool()
    expect(description).toContain('"nodaro-wave" (Nodaro Wave, the default; no draft, no art style)')
    expect(`${description} ${engine.description}`).not.toMatch(/prime/i)
  })

  it("the argument lists only the ids offered here, as the description names them: with Wave not offered, the list from before it", async () => {
    const BEFORE = ["nodaro-prism", "nodaro-pulse", "nodaro-prism-flash", "nodaro-pulse-flash"]
    for (const [castSwap, offer, listed] of [
      [TODAY, null, BEFORE],
      [TODAY, LISTED_HERE, BEFORE],
      [WITH_WAVE, null, BEFORE],
      [WITH_WAVE, { "nodaro-wave": { environments: ["production"] }, "nodaro-wave-prime": { environments: ["production"] } }, BEFORE],
      [WITH_WAVE, { "nodaro-wave": { environments: ["staging"] } }, ["nodaro-prism", "nodaro-pulse", "nodaro-wave", "nodaro-prism-flash", "nodaro-pulse-flash"]],
      [WITH_WAVE, LISTED_HERE, ["nodaro-prism", "nodaro-pulse", "nodaro-wave", "nodaro-prism-flash", "nodaro-pulse-flash", "nodaro-wave-prime"]],
      // A package that runs Nodaro Prism alone, or none: Prism and its Flash choice, as the description names them.
      [{ engines: ["nodaro-prism", "nodaro-prism-flash", "seedance-2-5"], flashChoices: true }, LISTED_HERE, ["nodaro-prism", "nodaro-prism-flash"]],
      [undefined, LISTED_HERE, ["nodaro-prism", "nodaro-prism-flash"]],
    ] as const) {
      _resetPluginSupportsForTests()
      if (castSwap) declare(castSwap)
      h.offer = offer
      const { engine } = await tool()
      expect(engine.enum, JSON.stringify({ castSwap, offer })).toEqual(listed)
    }
  })

  it("unresolved (the generated docs), the argument lists the ids from before Nodaro Wave", async () => {
    const server = buildServer()
    registerCastSwapTools({ server, session: newSession({ userId: "u1", scopes: ["workflows:execute"], clientName: "test" }), fastify: stubFastify().fastify })
    const listed = (await listTools(server)).find((t) => t.name === "video_remake")!
    const engine = (listed.inputSchema as { properties: Record<string, { enum?: string[] }> }).properties.engine!
    expect(engine.enum).toEqual(["nodaro-prism", "nodaro-pulse", "nodaro-prism-flash", "nodaro-pulse-flash"])
  })
})

// A call that names an id the argument does not list here still reaches the tool, which refuses it with the route's
// own 503 (never a schema error), naming it by its public name.
describe("video_remake refuses an engine or choice not offered here, sending nothing", () => {
  const refused = (res: Awaited<ReturnType<typeof callTool>>) => {
    expect(res.isError).toBe(true)
    expect(res.content[0]!.text).toContain("engine_unavailable")
    expect(res.content[0]!.text).not.toMatch(/happywan/i)
  }

  it("Nodaro Wave by any id and its Prime choice, where the package declares them but the row does not list this environment", async () => {
    for (const [castSwap, offer, env] of [
      [TODAY, LISTED_HERE, "staging"],
      [WITH_WAVE, null, "staging"],
      [WITH_WAVE, { "nodaro-wave": { environments: ["production"] }, "nodaro-wave-prime": { environments: ["production"] } }, "staging"],
      [WITH_WAVE, LISTED_HERE, undefined],
    ] as const) {
      _resetPluginSupportsForTests()
      declare(castSwap)
      h.offer = offer
      if (env) process.env.RAILWAY_ENVIRONMENT_NAME = env
      else delete process.env.RAILWAY_ENVIRONMENT_NAME
      const { fastify, calls } = stubFastify()
      for (const id of ["nodaro-wave", "happywan", "nodaro-wave-prime"]) {
        for (const confirm of [undefined, true]) {
          refused(await callTool((await tool(fastify)).server, "video_remake", { ...ARGS, engine: id, ...(confirm ? { confirm } : {}) }))
        }
      }
      expect(calls, JSON.stringify({ castSwap, offer, env })).toEqual([])
    }
  })

  it("Prime where Nodaro Wave is listed but Prime is not", async () => {
    declare(WITH_WAVE)
    h.offer = { "nodaro-wave": { environments: ["staging"] } }
    const { fastify, calls } = stubFastify()
    refused(await callTool((await tool(fastify)).server, "video_remake", { ...ARGS, engine: "nodaro-wave-prime" }))
    expect(calls).toEqual([])
  })

  it("advertises and quotes an independently configured MCP selection, falling back only for unavailable defaults", async () => {
    declare({ ...WITH_WAVE, waveModes: true })
    h.mcpStart = { engine: "nodaro-pulse", style: "motion" }
    const { fastify, calls } = stubFastify()
    const { server, engine } = await tool(fastify)
    expect(engine.description).toContain('Default "nodaro-pulse" (Nodaro Pulse) in Flex.')
    await callTool(server, "video_remake", ARGS)
    expect(calls[0]?.payload).toMatchObject({ engine: "kling-4", style: "motion" })
    h.mcpStart = { engine: "nodaro-wave", style: "motion" }
    expect((await tool()).description).toContain("Nodaro Prism, the default")
  })

  it("pins offered standard Wave in quotes and sends the same style to the run without overriding explicit choices", async () => {
    declare({ ...WITH_WAVE, waveModes: true })
    h.offer = { "nodaro-wave": { environments: ["staging"] } }
    const { fastify, calls } = stubFastify()
    const { server, description, engine } = await tool(fastify)
    expect(description).not.toContain("Prime")
    expect(engine.description).toContain('Default "nodaro-wave" (Nodaro Wave) in Precise.')
    const quote = await callTool(server, "video_remake", ARGS)
    expect(quote.structuredContent).toMatchObject({ arguments: { engine: "nodaro-wave", style: "precise", confirm: true } })
    expect(calls[0]?.payload).toMatchObject({ engine: "happywan", style: "precise" })
    await callTool((await tool(fastify)).server, "video_remake", { ...ARGS, confirm: true })
    expect(calls[1]?.payload).toMatchObject({ engine: "happywan", style: "precise" })
    await callTool((await tool(fastify)).server, "video_remake", { ...ARGS, style: "motion" })
    expect(calls[2]?.payload).toMatchObject({ engine: "happywan", style: "motion" })
    await callTool((await tool(fastify)).server, "video_remake", { ...ARGS, engine: "nodaro-pulse" })
    expect(calls[3]?.payload).toMatchObject({ engine: "kling-4" })
    expect(calls[3]?.payload).not.toHaveProperty("style")
  })

  it("quotes a 45-second Prime Flex part with a custom style alone and native 4K", async () => {
    declare({ ...WITH_WAVE, waveModes: true, customStyle: true, portion: true, quality: true, deliveredResolution: true })
    h.offer = LISTED_HERE
    const { fastify, calls } = stubFastify()
    const result = await callTool((await tool(fastify)).server, "video_remake", {
      video_url: ARGS.video_url, roles: [], engine: "nodaro-wave-prime", style: "motion",
      custom_style: "Ink on paper", portion_start: 2, portion_sec: 45, resolution: "4k", quality: "full",
    })
    expect(result.isError).toBeFalsy()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.payload).toMatchObject({
      engine: "nodaro-wave-prime", style: "motion", direction: { customStyle: "Ink on paper" },
      portionStart: 2, portionSec: 45, resolution: "4k", quality: "full",
    })
  })

  it("where offered: Nodaro Wave reaches the route as its internal id, Prime as written", async () => {
    declare(WITH_WAVE)
    h.offer = LISTED_HERE
    const { fastify, calls } = stubFastify()
    const server = (await tool(fastify)).server
    for (const id of ["nodaro-wave", "happywan", "nodaro-wave-prime"]) {
      const res = await callTool(server, "video_remake", { ...ARGS, engine: id })
      expect(res.isError, id).toBeFalsy()
    }
    expect(calls.map((c) => (c.payload as { engine?: string }).engine)).toEqual(["happywan", "happywan", "nodaro-wave-prime"])
  })
})
