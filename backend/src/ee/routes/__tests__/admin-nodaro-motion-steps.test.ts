import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * `/v1/admin/video-remake/steps` — the admin's preparation steps per Video
 * Remake engine (for direct runs), and the engine's defaults and check behind
 * the step editors.
 *
 * What must hold:
 *  - every route is admin-only;
 *  - GET answers the saved row (null until saved) with both engines named;
 *  - PUT checks each entry as a save (a known model), each problem named by
 *    its path under `steps`; empty entries are dropped; anything set is 409
 *    `engine_unsupported` while an environment's engine cannot take steps
 *    (nothing set never is); a save clears the settings cache and leaves an
 *    `admin_actions` row;
 *  - defaults asks this environment's engine (`POST /v1/cast-swap/steps`,
 *    internal only) with the engine's current public id, and answers its JSON;
 *    an engine without `castSwap.steps` is never asked (null), its 404 is
 *    null, any other refusal is a fixed 502 (never the engine's words);
 *  - check answers the platform's problems and, for an engine that takes
 *    steps, the engine's, under the same paths; nothing is saved.
 *
 * The engine route is a stub on the same app; the texts it answers are dummies.
 */
const h = vi.hoisted(() => ({
  row: null as { value: unknown; updated_at: string } | null,
  upserts: [] as unknown[],
  audits: [] as Record<string, unknown>[],
  admin: true,
  invalidated: 0,
  envs: [] as { env: string; pluginBuildId: string | null; supports: Record<string, unknown>; updatedAt: string }[],
  /** The other Video Remake settings' rows a save may read (the prompt parts, the Motion and masking settings). */
  others: {} as Record<string, { value: unknown; updated_at: string } | null>,
  /** What the engine's prompt parts route answers (its problems), and what it was asked. */
  promptProblems: [] as Array<Record<string, unknown>>,
  promptCalls: [] as Array<Record<string, unknown>>,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table === "admin_actions") {
        return { insert: async (row: Record<string, unknown>) => (h.audits.push(row), { error: null }) }
      }
      if (table !== "app_settings") throw new Error(`unexpected table ${table}`)
      let key = ""
      const chain = {
        select: () => chain,
        eq: (_c: string, k: string) => ((key = k), key === "nodaro_motion_steps" || expect(Object.keys(h.others)).toContain(key), chain),
        maybeSingle: async () => ({ data: key === "nodaro_motion_steps" ? h.row : (h.others[key] ?? null), error: null }),
        upsert: async (row: { key: string; value: unknown; updated_at: string }, opts: unknown) => {
          expect(row.key).toBe("nodaro_motion_steps")
          expect(opts).toEqual({ onConflict: "key" })
          h.upserts.push(row)
          h.row = { value: row.value, updated_at: row.updated_at }
          return { error: null }
        },
      }
      return chain
    },
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ invalidateSettingsCache: () => void h.invalidated++ }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: async () => h.admin }))
vi.mock("../../lib/engine-environments.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/engine-environments.js")>()),
  listEngineEnvironments: async () => h.envs,
}))

const { adminNodaroMotionRoutes } = await import("../admin-nodaro-motion.js")
const { NODARO_MOTION_STEPS_AUDIT_TARGET } = await import("../admin-nodaro-motion-steps.js")
const { NODARO_MOTION_MASKING_AUDIT_TARGET } = await import("../admin-nodaro-motion.js")
const { NODARO_MOTION_PROMPT_PARTS_AUDIT_TARGET } = await import("../admin-nodaro-motion-prompt-parts.js")
const { NODARO_MOTION_MOTION_AUDIT_TARGET } = await import("../admin-nodaro-motion-motion.js")
const { NODARO_MOTION_PULSE_AUDIO_AUDIT_TARGET } = await import("../admin-nodaro-motion-pulse-audio.js")
const { NODARO_MOTION_PRISM_REFERENCE_AUDIO_AUDIT_TARGET } = await import("../admin-nodaro-motion-prism-reference-audio.js")
const { _resetPluginSupportsForTests, setPluginSupports } = await import("../../../lib/private-plugins/supports-registry.js")

const SECRET = "0".repeat(64) // src/test/setup.ts
const ADMIN = "00000000-0000-4000-8000-0000000000ad"
const as = { "x-user": ADMIN }
const URL = "/v1/admin/video-remake/steps"
const CS = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p" as const], trendRun: true }
const STEPS = { castSwap: { steps: true } }
const envRow = (env: string, supports: Record<string, unknown>) => ({ env, pluginBuildId: null, supports, updatedAt: "2026-10-31T00:00:00.000Z" })
const ENGINES = [
  { id: "nodaro-prism", name: "Nodaro Prism", internal: "seedance-2-5" },
  { id: "nodaro-pulse", name: "Nodaro Pulse", internal: "kling-4" },
  { id: "nodaro-wave", name: "Nodaro Wave", internal: "happywan" },
]

const TEMPLATE = { enginePrompt: { mode: "template" } }
const llm = (model: string) => ({ mode: "llm", llm: { model, instructions: "test instructions", inputs: ["extraPrompt"], maxChars: 1000 } })

/** The engine's steps route: internal only, answering what a test sets. */
const engine = {
  calls: [] as Array<Record<string, unknown>>,
  status: 200,
  reply: {} as unknown,
}

let app: FastifyInstance

function build(withEngineRoute = true) {
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-internal-orchestrator-secret"] === SECRET) {
      req.userId = String(req.headers["x-internal-user-id"])
      return
    }
    if (req.headers["x-user"]) req.userId = String(req.headers["x-user"])
  })
  if (withEngineRoute) {
    app.post("/v1/cast-swap/steps", async (req, reply) => {
      if (req.headers["x-internal-orchestrator-secret"] !== SECRET) return reply.status(403).send({ error: { code: "forbidden", message: "Internal only" } })
      engine.calls.push(req.body as Record<string, unknown>)
      return reply.status(engine.status).send(engine.reply)
    })
    app.post("/v1/cast-swap/prompt-parts", async (req, reply) => {
      if (req.headers["x-internal-orchestrator-secret"] !== SECRET) return reply.status(403).send({ error: { code: "forbidden", message: "Internal only" } })
      h.promptCalls.push(req.body as Record<string, unknown>)
      return reply.send({ set: "precise", parts: [], assembled: "x", length: 1, max: 8000, problems: h.promptProblems })
    })
  }
  return app
}

beforeEach(async () => {
  h.row = null
  h.upserts = []
  h.audits = []
  h.admin = true
  h.invalidated = 0
  h.envs = [envRow("production", STEPS), envRow("staging", STEPS)]
  h.others = {}
  h.promptProblems = []
  h.promptCalls = []
  engine.calls = []
  engine.status = 200
  engine.reply = { conditions: ["head-body"], defaults: { labeller: { instructions: "test instructions" } }, problems: [] }
  _resetPluginSupportsForTests()
  setPluginSupports({ castSwap: { ...CS, steps: true } })
  build()
  await app.register(adminNodaroMotionRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
  _resetPluginSupportsForTests()
})

const put = (steps: unknown, headers: Record<string, string> = as) => app.inject({ method: "PUT", url: URL, headers, payload: { steps } })
const check = (body: unknown, headers: Record<string, string> = as) => app.inject({ method: "POST", url: `${URL}/check`, headers, payload: body as object })
const defaults = (engineId: string, headers: Record<string, string> = as) =>
  app.inject({ method: "GET", url: `${URL}/defaults?engine=${encodeURIComponent(engineId)}`, headers })

describe("admin only", () => {
  it("refuses a guest (401) and a non-admin (403) on every route, and asks the engine nothing", async () => {
    const calls = [
      () => app.inject({ method: "GET", url: URL, headers: {} }),
      () => put(TEMPLATE, {}),
      () => defaults("nodaro-prism", {}),
      () => check({ engine: "nodaro-prism", steps: TEMPLATE }, {}),
    ]
    for (const c of calls) expect((await c()).statusCode).toBe(401)
    h.admin = false
    const asUser = [
      () => app.inject({ method: "GET", url: URL, headers: as }),
      () => put({ "nodaro-prism": TEMPLATE }),
      () => defaults("nodaro-prism"),
      () => check({ engine: "nodaro-prism", steps: TEMPLATE }),
    ]
    for (const c of asUser) expect((await c()).statusCode).toBe(403)
    expect(h.upserts).toEqual([])
    expect(engine.calls).toEqual([])
  })
})

describe("GET /v1/admin/video-remake/steps", () => {
  it("answers null until saved, with both engines named", async () => {
    const res = await app.inject({ method: "GET", url: URL, headers: as })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { steps: null, updatedAt: null, engines: ENGINES } })
  })

  it("answers the saved row (an earlier key read as the current one)", async () => {
    h.row = { value: { "motion-lite": TEMPLATE }, updated_at: "2026-10-31T10:00:00.000Z" }
    const res = await app.inject({ method: "GET", url: URL, headers: as })
    expect(res.json().data).toEqual({ steps: { "nodaro-pulse": TEMPLATE }, updatedAt: "2026-10-31T10:00:00.000Z", engines: ENGINES })
  })
})

describe("PUT /v1/admin/video-remake/steps", () => {
  it("saves and audits", async () => {
    const res = await put({ "nodaro-prism": TEMPLATE, "nodaro-pulse": {} })
    expect(res.statusCode).toBe(200)
    expect(h.upserts).toEqual([
      { key: "nodaro_motion_steps", value: { "nodaro-prism": TEMPLATE, "motion-prism": TEMPLATE, "motion-pro": TEMPLATE }, updated_at: expect.any(String), updated_by: ADMIN },
    ])
    expect(h.invalidated).toBe(1)
    expect(res.json().data).toEqual({ steps: { "nodaro-prism": TEMPLATE }, updatedAt: expect.any(String), engines: ENGINES })
    expect(h.audits).toEqual([
      {
        admin_user_id: ADMIN,
        action: "update_nodaro_motion_steps",
        target_type: "app_setting",
        target_id: NODARO_MOTION_STEPS_AUDIT_TARGET,
        payload: { key: "nodaro_motion_steps", before: null, after: { "nodaro-prism": TEMPLATE } },
      },
    ])
  })

  it("409s naming the environment without the capability, and saves nothing", async () => {
    for (const [envs, blocked] of [
      [[envRow("production", STEPS), envRow("staging", {})], ["staging"]],
      [[envRow("staging", STEPS)], ["production"]],
      [[], ["staging", "production"]],
    ] as const) {
      h.envs = [...envs]
      const res = await put({ "nodaro-pulse": TEMPLATE })
      expect(res.statusCode, JSON.stringify(envs)).toBe(409)
      expect(res.json().error).toEqual({ code: "engine_unsupported", envs: blocked, message: expect.stringMatching(/cannot take preparation steps/) })
    }
    expect(h.upserts).toEqual([])
    expect(h.audits).toEqual([])
  })

  it("saves Body from the clip once every environment's engine declares clipBodySheet", async () => {
    const CLIP_BODY = { castSwap: { steps: true, clipBodySheet: true } }
    h.envs = [envRow("production", CLIP_BODY), envRow("staging", CLIP_BODY)]
    const off = { clipBody: { mode: "off" } }
    const res = await put({ "nodaro-pulse": off })
    expect(res.statusCode).toBe(200)
    expect(h.upserts[0]).toMatchObject({ value: { "nodaro-pulse": off, "motion-pulse": off, "motion-lite": off } })
  })

  it("409s a setting with Body from the clip while an environment's engine lacks clipBodySheet, and saves nothing", async () => {
    const CLIP_BODY = { castSwap: { steps: true, clipBodySheet: true } }
    h.envs = [envRow("production", STEPS), envRow("staging", CLIP_BODY)]
    const res = await put({ "nodaro-prism": { enginePrompt: { mode: "template" }, clipBody: { mode: "on", prompt: "A test prompt." } } })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toEqual({ code: "engine_unsupported", envs: ["production"], message: expect.stringMatching(/Body from the clip/) })
    expect(h.upserts).toEqual([])
    // The other steps alone still save there.
    expect((await put({ "nodaro-prism": TEMPLATE })).statusCode).toBe(200)
  })

  it("409s a shot list away from its defaults while an environment's engine lacks castSwap.shotList; the defaults save anywhere", async () => {
    const SHOT_LIST = { castSwap: { steps: true, shotList: true } }
    h.envs = [envRow("production", STEPS), envRow("staging", SHOT_LIST)]
    const on = await put({ "nodaro-prism": { shotList: { precise: { mode: "on" } } } })
    expect(on.statusCode).toBe(409)
    expect(on.json().error).toEqual({ code: "engine_unsupported", envs: ["production"], message: expect.stringMatching(/shot list/) })
    expect(h.upserts).toEqual([])
    // The defaults (Precise off, Flex on) mean the same on every engine.
    h.envs = []
    const defaults = { shotList: { precise: { mode: "off" }, flex: { mode: "on" } } }
    expect((await put({ "nodaro-prism": defaults })).statusCode).toBe(200)
    // Flex off is refused with its path and code.
    const off = await put({ "nodaro-prism": { shotList: { flex: { mode: "off" } } } })
    expect(off.statusCode).toBe(400)
    expect(off.json().error.issues).toEqual([{ path: "steps.nodaro-prism.shotList.flex.mode", code: "shot_list_flex_always_on", message: expect.any(String) }])
    // Every environment with it: saved.
    h.envs = [envRow("production", SHOT_LIST), envRow("staging", SHOT_LIST)]
    h.upserts = []
    expect((await put({ "nodaro-prism": { shotList: { precise: { mode: "on" } } } })).statusCode).toBe(200)
    expect(h.upserts[0]).toMatchObject({ value: { "nodaro-prism": { shotList: { precise: { mode: "on" } } } } })
  })

  it("409s Style the role pictures On while an environment's engine lacks castSwap.styleRefs; Off saves anywhere, kept as it is", async () => {
    const STYLE_REFS = { castSwap: { steps: true, styleRefs: true } }
    h.envs = [envRow("production", STEPS), envRow("staging", STYLE_REFS)]
    const on = await put({ "nodaro-prism": { styleRefs: { mode: "on", send: "styled" } } })
    expect(on.statusCode).toBe(409)
    expect(on.json().error).toEqual({ code: "engine_unsupported", envs: ["production"], message: expect.stringMatching(/Style the role pictures/) })
    expect(h.upserts).toEqual([])
    // Off (the default on every engine) needs nothing, and is stored as set: never trimmed to a default.
    for (const envs of [[envRow("production", STEPS), envRow("staging", {})], []]) {
      h.envs = envs
      h.upserts = []
      const off = { styleRefs: { mode: "off", send: "styled-and-original" } }
      const res = await put({ "nodaro-prism": off })
      expect(res.statusCode, JSON.stringify(envs)).toBe(200)
      expect(h.upserts[0]).toMatchObject({ value: { "nodaro-prism": off, "motion-prism": off, "motion-pro": off } })
    }
    // Every environment with it: On saved.
    h.envs = [envRow("production", STYLE_REFS), envRow("staging", STYLE_REFS)]
    h.upserts = []
    const set = { styleRefs: { mode: "on", send: "styled", prompt: "Redraw the person in the style." } }
    expect((await put({ "nodaro-pulse": set })).statusCode).toBe(200)
    expect(h.upserts[0]).toMatchObject({ value: { "nodaro-pulse": set } })
  })

  it("refuses an unknown send and an empty prompt for Style the role pictures, with their paths", async () => {
    const res = await put({ "nodaro-prism": { styleRefs: { mode: "on", send: "original", prompt: " " } } })
    expect(res.statusCode).toBe(400)
    const paths = (res.json().error.issues as Array<{ path: string }>).map((i) => i.path)
    expect(paths).toEqual(expect.arrayContaining(["steps.nodaro-prism.styleRefs.send", "steps.nodaro-prism.styleRefs.prompt"]))
    expect(h.upserts).toEqual([])
  })

  it("turning an engine's Precise shot list on re-checks its saved Precise prompt overrides, and refuses the save when they no longer fit", async () => {
    const SHOT_LIST = { castSwap: { steps: true, shotList: true } }
    h.envs = [envRow("production", SHOT_LIST), envRow("staging", SHOT_LIST)]
    setPluginSupports({ castSwap: { ...CS, steps: true, shotList: true, promptParts: true } })
    h.others = {
      nodaro_motion_prompt_parts: { value: { "nodaro-prism": { precise: { face: "Keep every face." } } }, updated_at: "2026-11-01T00:00:00.000Z" },
      nodaro_motion_motion: null,
      nodaro_motion_masking: null,
    }
    h.promptProblems = [{ code: "prompt_too_long", message: "The prompt is too long." }]
    const on = { "nodaro-prism": { shotList: { precise: { mode: "on" } } } }
    const res = await put(on)
    expect(res.statusCode).toBe(422)
    expect(res.json().error).toMatchObject({ code: "prompt_parts_invalid", message: expect.stringMatching(/Precise shot list on/) })
    expect(h.promptCalls).toEqual([expect.objectContaining({ style: "precise", shotList: true, overrides: { face: "Keep every face." } })])
    expect(h.upserts).toEqual([])
    // Once they fit, it saves; an engine whose list was already on is not asked again.
    h.promptProblems = []
    expect((await put(on)).statusCode).toBe(200)
    h.promptCalls = []
    expect((await put(on)).statusCode).toBe(200)
    expect(h.promptCalls).toEqual([])
  })

  it("saves Off whatever the environments declare (an engine without the step has it stripped)", async () => {
    for (const envs of [[envRow("production", STEPS), envRow("staging", {})], []]) {
      h.envs = envs
      h.upserts = []
      const res = await put({ "nodaro-prism": { clipBody: { mode: "off" } }, "nodaro-pulse": { clipBody: { mode: "on" } } })
      expect(res.statusCode, JSON.stringify(envs)).toBe(200)
      expect(h.upserts[0]).toMatchObject({ value: { "nodaro-prism": { clipBody: { mode: "off" } } } })
    }
    // Beside another step, the steps' own rule still holds.
    h.envs = [envRow("production", STEPS)]
    expect((await put({ "nodaro-prism": { ...TEMPLATE, clipBody: { mode: "off" } } })).statusCode).toBe(409)
  })

  it("refuses an image prompt naming a placeholder the engine does not fill, and saves nothing", async () => {
    const res = await put({ "nodaro-pulse": { clipBody: { mode: "on", prompt: "Draw {constructor}." } } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.issues).toEqual([{ path: "steps.nodaro-pulse.clipBody.prompt", code: "clip_body_placeholder", message: expect.stringMatching(/\{constructor\}/) }])
    expect(h.upserts).toEqual([])
  })

  it("refuses an image prompt over 4000 characters with its path", async () => {
    const res = await put({ "nodaro-prism": { clipBody: { mode: "on", prompt: "x".repeat(4001) } } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.issues).toEqual([{ path: "steps.nodaro-prism.clipBody.prompt", code: "too_big", message: expect.any(String) }])
    expect(h.upserts).toEqual([])
  })

  it("refuses an unknown model with its path, and saves nothing", async () => {
    const res = await put({ "nodaro-prism": { enginePrompt: llm("no-such-model") } })
    expect(res.statusCode).toBe(400)
    const error = res.json().error
    expect(error.code).toBe("validation_error")
    expect(error.issues).toEqual([{ path: "steps.nodaro-prism.enginePrompt.llm.model", code: "unknown_model", message: expect.any(String) }])
    expect(error.message).toMatch(/^steps\.nodaro-prism\.enginePrompt\.llm\.model: /)
    expect(h.upserts).toEqual([])
  })

  it("refuses an engine it does not know and an extra key", async () => {
    expect((await put({ "motion-max": TEMPLATE })).statusCode).toBe(400)
    expect((await app.inject({ method: "PUT", url: URL, headers: as, payload: { steps: {}, engine: "nodaro-prism" } })).statusCode).toBe(400)
    expect((await app.inject({ method: "PUT", url: URL, headers: as, payload: {} })).statusCode).toBe(400)
    expect(h.upserts).toEqual([])
  })

  it("with only empty entries saves without the 409", async () => {
    h.envs = []
    const res = await put({ "nodaro-prism": {}, "nodaro-pulse": {} })
    expect(res.statusCode).toBe(200)
    expect(h.upserts).toEqual([{ key: "nodaro_motion_steps", value: {}, updated_at: expect.any(String), updated_by: ADMIN }])
    expect(h.audits[0]).toMatchObject({ action: "update_nodaro_motion_steps", payload: { key: "nodaro_motion_steps", before: null, after: {} } })
  })

  it("files its audit rows under an id of its own", () => {
    expect(
      new Set([
        NODARO_MOTION_STEPS_AUDIT_TARGET,
        NODARO_MOTION_MASKING_AUDIT_TARGET,
        NODARO_MOTION_PROMPT_PARTS_AUDIT_TARGET,
        NODARO_MOTION_MOTION_AUDIT_TARGET,
        NODARO_MOTION_PULSE_AUDIO_AUDIT_TARGET,
        NODARO_MOTION_PRISM_REFERENCE_AUDIO_AUDIT_TARGET,
      ]).size,
    ).toBe(6)
  })
})

describe("GET /v1/admin/video-remake/steps/defaults", () => {
  it("answers null when the engine lacks castSwap.steps (no call)", async () => {
    setPluginSupports({ castSwap: { ...CS } })
    const res = await defaults("nodaro-prism")
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: null })
    expect(engine.calls).toEqual([])
  })

  it("forwards the engine id this engine knows, whatever form was asked, and answers the engine's JSON", async () => {
    // An engine that does not list the current ids takes the ones before them.
    for (const [asked, sent] of [
      ["nodaro-prism", "motion-prism"],
      ["motion-prism", "motion-prism"],
      ["motion-pro", "motion-prism"],
      ["seedance-2-5", "motion-prism"],
      ["nodaro-pulse", "motion-pulse"],
      ["motion-pulse", "motion-pulse"],
      ["motion-lite", "motion-pulse"],
      ["kling-4", "motion-pulse"],
    ] as const) {
      engine.calls = []
      const res = await defaults(asked)
      expect(res.statusCode, asked).toBe(200)
      expect(res.json(), asked).toEqual({ data: engine.reply })
      expect(engine.calls, asked).toEqual([{ engine: sent }])
    }
    // One that lists them takes the current ids.
    setPluginSupports({ castSwap: { ...CS, ...STEPS.castSwap, engines: ["nodaro-prism", "nodaro-pulse", "seedance-2-5", "kling-4"] } })
    for (const [asked, sent] of [
      ["nodaro-prism", "nodaro-prism"],
      ["motion-prism", "nodaro-prism"],
      ["kling-4", "nodaro-pulse"],
    ] as const) {
      engine.calls = []
      const res = await defaults(asked)
      expect(res.statusCode, asked).toBe(200)
      expect(engine.calls, asked).toEqual([{ engine: sent }])
    }
  })

  it("reads an answer wrapped in data the same", async () => {
    engine.reply = { data: { conditions: ["unclear"], problems: [] } }
    expect((await defaults("nodaro-pulse")).json()).toEqual({ data: { conditions: ["unclear"], problems: [] } })
  })

  it("answers null when the engine has no such route (404)", async () => {
    await app.close()
    build(false)
    await app.register(adminNodaroMotionRoutes)
    await app.ready()
    const res = await defaults("nodaro-prism")
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: null })
  })

  it("answers a fixed error for any other refusal, never the engine's words", async () => {
    engine.status = 500
    engine.reply = { error: { code: "boom", message: "provider secret detail" } }
    const res = await defaults("nodaro-prism")
    expect(res.statusCode).toBe(502)
    expect(res.json()).toEqual({ error: { code: "engine_error", message: "Video Remake answered unexpectedly." } })
    expect(res.body).not.toContain("provider secret detail")
  })

  it("refuses an engine id it does not know", async () => {
    expect((await defaults("motion-max")).statusCode).toBe(400)
    expect((await app.inject({ method: "GET", url: `${URL}/defaults`, headers: as })).statusCode).toBe(400)
    expect(engine.calls).toEqual([])
  })
})

describe("POST /v1/admin/video-remake/steps/check", () => {
  it("merges the platform's and the engine's problems", async () => {
    engine.reply = {
      problems: [
        { path: "enginePrompt.llm.model", code: "unknown_model", message: "engine says unknown" },
        { path: "sheets.rules", code: "invalid_value", message: "engine rule" },
      ],
    }
    const steps = { enginePrompt: llm("no-such-model") }
    const res = await check({ engine: "kling-4", steps })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      data: {
        problems: [
          { path: "steps.enginePrompt.llm.model", code: "unknown_model", message: expect.any(String) },
          { path: "steps.sheets.rules", code: "invalid_value", message: "engine rule" },
        ],
      },
    })
    expect(res.json().data.problems[0].message).not.toBe("engine says unknown")
    expect(engine.calls).toEqual([{ engine: "motion-pulse", steps }])
    expect(h.upserts).toEqual([])
  })

  it("answers no problems for a clean setting", async () => {
    engine.reply = { problems: [] }
    const res = await check({ engine: "nodaro-prism", steps: TEMPLATE })
    expect(res.json()).toEqual({ data: { problems: [] } })
  })

  it("answers the platform's problems alone for an engine without castSwap.steps (no call)", async () => {
    setPluginSupports({ castSwap: { ...CS } })
    const res = await check({ engine: "nodaro-prism", steps: { enginePrompt: llm("no-such-model") } })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.problems).toEqual([{ path: "steps.enginePrompt.llm.model", code: "unknown_model", message: expect.any(String) }])
    expect(engine.calls).toEqual([])
  })

  it("never forwards clipBody to an engine without castSwap.clipBodySheet; the platform still checks it", async () => {
    engine.reply = { problems: [] }
    const steps = { enginePrompt: { mode: "template" }, clipBody: { mode: "on", prompt: "x".repeat(4001) } }
    const res = await check({ engine: "nodaro-prism", steps })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.problems).toEqual([{ path: "steps.clipBody.prompt", code: "too_big", message: expect.any(String) }])
    expect(engine.calls).toEqual([{ engine: "motion-prism", steps: { enginePrompt: { mode: "template" } } }])

    engine.calls = []
    setPluginSupports({ castSwap: { ...CS, steps: true, clipBodySheet: true } })
    const ok = { clipBody: { mode: "off" } }
    await check({ engine: "nodaro-prism", steps: ok })
    expect(engine.calls).toEqual([{ engine: "motion-prism", steps: ok }])
  })

  it("never forwards shotList to an engine without castSwap.shotList", async () => {
    engine.reply = { problems: [] }
    setPluginSupports({ castSwap: { ...CS, steps: true } })
    const steps = { enginePrompt: { mode: "template" }, shotList: { precise: { mode: "on" } } }
    await check({ engine: "nodaro-prism", steps })
    expect(engine.calls).toEqual([{ engine: "motion-prism", steps: { enginePrompt: { mode: "template" } } }])
    engine.calls = []
    setPluginSupports({ castSwap: { ...CS, steps: true, shotList: true } })
    await check({ engine: "nodaro-prism", steps })
    expect(engine.calls).toEqual([{ engine: "motion-prism", steps }])
  })

  it("never forwards styleRefs to an engine without castSwap.styleRefs", async () => {
    engine.reply = { problems: [] }
    setPluginSupports({ castSwap: { ...CS, steps: true, shotList: true } })
    const steps = { enginePrompt: { mode: "template" }, styleRefs: { mode: "on" } }
    await check({ engine: "nodaro-prism", steps })
    expect(engine.calls).toEqual([{ engine: "motion-prism", steps: { enginePrompt: { mode: "template" } } }])
    engine.calls = []
    setPluginSupports({ castSwap: { ...CS, steps: true, styleRefs: true } })
    await check({ engine: "nodaro-prism", steps })
    expect(engine.calls).toEqual([{ engine: "motion-prism", steps }])
  })

  it("relays the engine's styleRefs defaults as they are", async () => {
    setPluginSupports({ castSwap: { ...CS, steps: true, styleRefs: true } })
    engine.reply = { defaults: { styleRefs: { mode: "off", send: "styled-and-original", prompt: "Redraw {subject}." } }, problems: [] }
    const res = await defaults("nodaro-prism")
    expect(res.statusCode).toBe(200)
    expect(res.json().data.defaults.styleRefs).toEqual({ mode: "off", send: "styled-and-original", prompt: "Redraw {subject}." })
  })

  it("answers a fixed error when the engine refuses, never the engine's words", async () => {
    engine.status = 400
    engine.reply = { error: { code: "validation_error", message: "provider secret detail" } }
    const res = await check({ engine: "nodaro-prism", steps: TEMPLATE })
    expect(res.statusCode).toBe(502)
    expect(res.body).not.toContain("provider secret detail")
  })

  it("refuses a body without a known engine", async () => {
    expect((await check({ engine: "motion-max", steps: TEMPLATE })).statusCode).toBe(400)
    expect((await check({ steps: TEMPLATE })).statusCode).toBe(400)
    expect(engine.calls).toEqual([])
  })
})

// The shot list's speech (decided 2026-11-18): `shotList.<style>.speech` "off" | "who" | "words". "off" is never stored
// (absent is the same); "who" / "words" are held first while any environment's PLATFORM does not claim it (422: an older
// platform refuses the key, and with it the engine's whole entry, when it reads the shared row), then while any
// environment's ENGINE does not declare `castSwap.shotListSpeech` (409).
describe("the shot list's speech", () => {
  const SPEECH_ENGINE = { steps: true, shotList: true, shotListSpeech: true }
  const claimed = (env: string, castSwap: Record<string, unknown>, platform: Record<string, unknown> | null) => ({
    ...envRow(env, { castSwap }),
    ...(platform ? { platformClaim: { supports: platform, at: new Date().toISOString() } } : {}),
  })
  const everywhere = () => [claimed("production", SPEECH_ENGINE, { shotListSpeech: true }), claimed("staging", SPEECH_ENGINE, { shotListSpeech: true })]
  const words = { shotList: { flex: { mode: "on", speech: "words" } } }

  it("saves who / words once every environment's platform and engine take it, stored as set", async () => {
    h.envs = everywhere()
    for (const speech of ["who", "words"]) {
      h.upserts = []
      const entry = { shotList: { precise: { mode: "on", speech }, flex: { mode: "on", speech } } }
      const res = await put({ "nodaro-prism": entry })
      expect(res.statusCode, speech).toBe(200)
      expect(h.upserts[0]).toMatchObject({ value: { "nodaro-prism": entry } })
    }
  })

  it('"off" is never stored: the setting saved exactly as without it, whatever the environments', async () => {
    h.envs = []
    const res = await put({ "nodaro-prism": { shotList: { precise: { mode: "off", speech: "off" }, flex: { mode: "on", speech: "off" } } } })
    expect(res.statusCode).toBe(200)
    expect(h.upserts[0]).toMatchObject({ value: { "nodaro-prism": { shotList: { precise: { mode: "off" }, flex: { mode: "on" } } } } })
    expect(JSON.stringify(h.upserts[0])).not.toContain("speech")
  })

  it("422 platform_unsupported while an environment's platform does not claim it (held before the engine), and saves nothing", async () => {
    for (const [envs, lacking] of [
      [[claimed("production", SPEECH_ENGINE, { shotListSpeech: true }), claimed("staging", SPEECH_ENGINE, null)], ["staging"]],
      [[claimed("production", SPEECH_ENGINE, {}), claimed("staging", SPEECH_ENGINE, { faceMeshLayers: true })], ["staging", "production"]],
      // Its engine lacking too: the platform hold is said first.
      [[claimed("production", { steps: true, shotList: true }, null), claimed("staging", SPEECH_ENGINE, { shotListSpeech: true })], ["production"]],
    ] as const) {
      h.envs = [...envs]
      const res = await put({ "nodaro-pulse": words })
      expect(res.statusCode, JSON.stringify(envs)).toBe(422)
      expect(res.json().error).toEqual({ code: "platform_unsupported", envs: lacking, message: expect.stringMatching(/does not take Speech in the script/) })
    }
    expect(h.upserts).toEqual([])
  })

  it("409 engine_unsupported while an environment's engine does not declare castSwap.shotListSpeech, and saves nothing", async () => {
    h.envs = [claimed("production", { steps: true, shotList: true }, { shotListSpeech: true }), claimed("staging", SPEECH_ENGINE, { shotListSpeech: true })]
    const res = await put({ "nodaro-pulse": words })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toEqual({ code: "engine_unsupported", envs: ["production"], message: expect.stringMatching(/cannot write who speaks/) })
    expect(h.upserts).toEqual([])
  })

  it("the other mouths: stored only with speech on and off its default, held as speech is", async () => {
    h.envs = everywhere()
    const none = { shotList: { flex: { mode: "on", speech: "who", speechMouth: "none" } } }
    expect((await put({ "nodaro-prism": none })).statusCode).toBe(200)
    expect(h.upserts.at(-1)).toMatchObject({ value: { "nodaro-prism": none } })
    expect((await put({ "nodaro-prism": { shotList: { flex: { mode: "on", speech: "who", speechMouth: "spoken" } } } })).statusCode).toBe(200)
    expect(h.upserts.at(-1)).toMatchObject({ value: { "nodaro-prism": { shotList: { flex: { mode: "on", speech: "who" } } } } })
    expect(JSON.stringify(h.upserts.at(-1))).not.toContain("speechMouth")
    // With speech Off it is never stored, and needs nothing.
    h.envs = []
    expect((await put({ "nodaro-prism": { shotList: { flex: { mode: "on", speech: "off", speechMouth: "none" } } } })).statusCode).toBe(200)
    expect(JSON.stringify(h.upserts.at(-1))).not.toContain("speech")
    // With speech on, held as speech is.
    expect((await put({ "nodaro-prism": none })).statusCode).toBe(422)
  })

  it("Gemini 4 Hydrogen on the shot list is held 422 while a platform lacks the claim, on presence; saved once every one has it", async () => {
    const hydrogen = { shotList: { flex: { mode: "on", llm: { model: "gemini-4-hydrogen", inputs: ["clip", "rolePhotos"], maxChars: 4000 } } } }
    h.envs = [claimed("production", SPEECH_ENGINE, { shotListSpeech: true }), claimed("staging", SPEECH_ENGINE, null)]
    const res = await put({ "nodaro-prism": hydrogen })
    expect(res.statusCode).toBe(422)
    expect(res.json().error).toEqual({
      code: "platform_unsupported",
      envs: ["staging"],
      message: "The platform in staging does not take Gemini 4 Hydrogen for the shot list yet, and this setting is shared by every environment: choose another model, or wait until staging is updated.",
    })
    expect(h.upserts).toEqual([])
    // Another model, or Hydrogen not shown the clip, is not held.
    const carbon = { shotList: { flex: { mode: "on", llm: { model: "gemini-4-carbon", inputs: ["clip", "rolePhotos"], maxChars: 4000 } } } }
    expect((await put({ "nodaro-prism": carbon })).statusCode).toBe(200)
    h.envs = everywhere()
    expect((await put({ "nodaro-prism": hydrogen })).statusCode).toBe(200)
    expect(h.upserts.at(-1)).toMatchObject({ value: { "nodaro-prism": hydrogen } })
  })

  it("speech on a style turned off is never stored, nor held", async () => {
    h.envs = [claimed("production", { steps: true, shotList: true }, null), claimed("staging", { steps: true, shotList: true }, null)]
    const res = await put({ "nodaro-prism": { shotList: { precise: { mode: "off", speech: "who", speechMouth: "none" } } } })
    expect(res.statusCode).toBe(200)
    expect(JSON.stringify(h.upserts.at(-1))).not.toContain("speech")
  })

  it("refuses a value it does not know, with its path", async () => {
    h.envs = everywhere()
    const res = await put({ "nodaro-prism": { shotList: { flex: { mode: "on", speech: "lips" } } } })
    expect(res.statusCode).toBe(400)
    expect((res.json().error.issues as Array<{ path: string }>).map((i) => i.path)).toEqual(["steps.nodaro-prism.shotList.flex.speech"])
  })

  it("the check never forwards speech to an engine without castSwap.shotListSpeech: the rest of the shot list is", async () => {
    engine.reply = { problems: [] }
    setPluginSupports({ castSwap: { ...CS, steps: true, shotList: true } })
    const steps = { shotList: { precise: { mode: "on", speech: "who", speechMouth: "none" }, flex: { mode: "on", speech: "words" } } }
    await check({ engine: "nodaro-prism", steps })
    expect(engine.calls).toEqual([{ engine: "motion-prism", steps: { shotList: { precise: { mode: "on" }, flex: { mode: "on" } } } }])
    engine.calls = []
    setPluginSupports({ castSwap: { ...CS, ...SPEECH_ENGINE } })
    await check({ engine: "nodaro-prism", steps })
    expect(engine.calls).toEqual([{ engine: "motion-prism", steps }])
  })
})

describe("an engine the loaded engine package does not run", () => {
  const WAVE_UNAVAILABLE = { error: { code: "engine_unavailable", message: "The engine package here does not run Nodaro Wave yet." } }
  const PRISM_AND_PULSE = ["nodaro-prism", "nodaro-pulse", "seedance-2-5", "kling-4"] as const
  const enginesAsked = () => engine.calls.map((c) => c.engine)

  /** Defaults and check for `asked`: each status, and the engine ids the package was asked with. */
  async function ask(asked: string) {
    engine.calls = []
    const d = await defaults(asked)
    const c = await check({ engine: asked, steps: TEMPLATE })
    return { defaults: d, check: c, sent: enginesAsked() }
  }

  it("refuses Wave's defaults and check on a package that declares Prism and Pulse only, and never asks it", async () => {
    setPluginSupports({ castSwap: { ...CS, steps: true, engines: PRISM_AND_PULSE } })
    for (const asked of ["nodaro-wave", "happywan"]) {
      const r = await ask(asked)
      expect(r.defaults.statusCode, asked).toBe(503)
      expect(r.defaults.json(), asked).toEqual(WAVE_UNAVAILABLE)
      expect(r.check.statusCode, asked).toBe(503)
      expect(r.check.json(), asked).toEqual(WAVE_UNAVAILABLE)
      expect(r.sent, asked).toEqual([])
    }
    // Prism and Pulse: asked exactly as before, by the ids this package knows.
    for (const [asked, sent] of [["nodaro-prism", "nodaro-prism"], ["nodaro-pulse", "nodaro-pulse"]] as const) {
      const r = await ask(asked)
      expect([r.defaults.statusCode, r.check.statusCode], asked).toEqual([200, 200])
      expect(r.defaults.json(), asked).toEqual({ data: engine.reply })
      expect(r.sent, asked).toEqual([sent, sent])
    }
  })

  it("refuses Wave on a package from before the engine lists (none declared); Prism and Pulse by their earlier ids, as before", async () => {
    for (const asked of ["nodaro-wave", "happywan"]) {
      const r = await ask(asked)
      expect([r.defaults.statusCode, r.check.statusCode], asked).toEqual([503, 503])
      expect(r.check.json(), asked).toEqual(WAVE_UNAVAILABLE)
      expect(r.sent, asked).toEqual([])
    }
    for (const [asked, sent] of [["nodaro-prism", "motion-prism"], ["nodaro-pulse", "motion-pulse"]] as const) {
      const r = await ask(asked)
      expect([r.defaults.statusCode, r.check.statusCode], asked).toEqual([200, 200])
      expect(r.sent, asked).toEqual([sent, sent])
    }
  })

  it("asks a package that runs Wave with nodaro-wave, whatever form was asked; Prism and Pulse unchanged", async () => {
    setPluginSupports({ castSwap: { ...CS, steps: true, engines: [...PRISM_AND_PULSE, "nodaro-wave", "happywan"] } as never })
    for (const [asked, sent] of [["nodaro-wave", "nodaro-wave"], ["happywan", "nodaro-wave"], ["nodaro-prism", "nodaro-prism"], ["nodaro-pulse", "nodaro-pulse"]] as const) {
      const r = await ask(asked)
      expect([r.defaults.statusCode, r.check.statusCode], asked).toEqual([200, 200])
      expect(r.defaults.json(), asked).toEqual({ data: engine.reply })
      expect(r.sent, asked).toEqual([sent, sent])
    }
  })

  it("a package that takes no steps is never asked, for any engine, exactly as before (defaults null)", async () => {
    setPluginSupports({ castSwap: { ...CS } })
    for (const asked of ["nodaro-prism", "nodaro-pulse", "nodaro-wave"]) {
      const r = await ask(asked)
      expect(r.defaults.json(), asked).toEqual({ data: null })
      expect(r.check.statusCode, asked).toBe(200)
      expect(r.sent, asked).toEqual([])
    }
  })
})
