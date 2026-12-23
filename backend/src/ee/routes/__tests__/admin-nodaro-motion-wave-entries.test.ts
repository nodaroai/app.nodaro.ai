import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { NODARO_MOTION_ENGINES, VIDEO_REMAKE_CHOICES } from "@nodaro/shared/models"

/**
 * Every per-engine Video Remake setting and the third engine (Nodaro Wave),
 * one row per setting. Each row either
 *  - TAKES a Wave entry: it saves through the setting's admin route, reads
 *    back through the setting's reader (the stored row parsed the way every
 *    build reads it), and leaves the Prism and Pulse entries of the same row
 *    as they were; or
 *  - REFUSES one, on purpose: the route answers 400 with the setting's own
 *    code and a plain sentence saying why, writes nothing, and still saves a
 *    Wave value that is the default (which is stored as never set).
 *
 * Why each refusal:
 *  - motion: it is the Flex setting, and Wave runs Precise only for now;
 *  - style: Wave runs Precise only for now, so there is no style to force;
 *  - precise-art-style, style-only: Wave takes no art style yet;
 *  - flash-offer: Wave has no Flash choice (its faster choice is Prime);
 *  - prompt-parts takes Wave's Precise prompt and refuses its Flex,
 *    style-only and previz prompts, for the same reasons.
 *
 * And, for every per-engine admin route, the `engines` of its GET answer is
 * the full engine list whatever engine package is loaded (a page that hid an
 * engine would erase its entry on save); the Flash offer lists exactly the
 * engines that have a Flash choice.
 */
const h = vi.hoisted(() => ({
  rows: new Map<string, { value: unknown; updated_at: string }>(),
  audits: [] as Record<string, unknown>[],
  admin: true,
  envs: [] as Record<string, unknown>[],
  promptCalls: [] as Record<string, unknown>[],
  stepsCalls: [] as Record<string, unknown>[],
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
        eq: (_c: string, k: string) => ((key = k), chain),
        maybeSingle: async () => ({ data: h.rows.get(key) ?? null, error: null }),
        upsert: async (row: { key: string; value: unknown; updated_at: string }) => {
          h.rows.set(row.key, { value: row.value, updated_at: row.updated_at })
          return { error: null }
        },
      }
      return chain
    },
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ invalidateSettingsCache: () => undefined }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: async () => h.admin }))
vi.mock("../../lib/engine-environments.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/engine-environments.js")>()),
  listEngineEnvironments: async () => h.envs,
}))

const { adminNodaroMotionRoutes } = await import("../admin-nodaro-motion.js")
const { _resetPluginSupportsForTests, setPluginSupports } = await import("../../../lib/private-plugins/supports-registry.js")
const { parseNodaroMotionMasking } = await import("../../../lib/nodaro-motion-masking.js")
const { parseNodaroMotionSteps } = await import("../../../lib/nodaro-motion-steps.js")
const { parseNodaroMotionPromptParts } = await import("../../../lib/nodaro-motion-prompt-parts.js")
const { parseNodaroMotionPromptWording } = await import("../../../lib/nodaro-motion-prompt-wording.js")
const { parseNodaroMotionFaceGrow } = await import("../../../lib/nodaro-motion-face-grow-setting.js")
const { parseNodaroMotionNoPerson } = await import("../../../lib/nodaro-motion-no-person.js")
const { parseNodaroMotionShotLock, shotLockRunTypesOf } = await import("../../../lib/nodaro-motion-shot-lock.js")
const { parseNodaroMotionFlashOffer } = await import("../../../lib/nodaro-motion-flash-offer.js")
const { parseNodaroMotionMotion } = await import("../../../lib/nodaro-motion-motion.js")
const { parseNodaroMotionStyle } = await import("../../../lib/nodaro-motion-style.js")
const { parseNodaroMotionPreciseArtStyle } = await import("../../../lib/nodaro-motion-precise-art-style.js")
const { parseNodaroMotionStyleOnly } = await import("../../../lib/nodaro-motion-style-only.js")

const SECRET = "0".repeat(64) // src/test/setup.ts
const ADMIN = "00000000-0000-4000-8000-0000000000ad"
const as = { "x-user": ADMIN }
const quiet = () => undefined

/** An engine package that takes every per-engine setting (and knows the three engines). */
const CAST_SWAP_ALL = {
  roleKinds: ["person"],
  fixedReferences: true,
  fullQuality: true,
  resolutions: ["720p"],
  trendRun: true,
  engines: ["nodaro-prism", "nodaro-pulse", "nodaro-wave"],
  promptParts: true,
  steps: true,
  noPersonSourceClip: true,
  promptWordings: ["current", "new"],
  shotLock: true,
  shotLockRunTypes: true,
  styleChoice: true,
  faceGrow: true,
  flashChoices: true,
  styleOnly: true,
  preciseArtStyle: true,
  faceMaskTargets: ["face", "head", "body"],
  faceMaskHideTargets: ["face", "head", "body"],
  maskFills: ["blur", "depth", "none", "solid"],
  blurStrengthPctMax: 20,
  headCovers: ["wide"],
  faceMesh: true,
  faceMeshParts: ["full", "features", "mouth"],
  depthBlur: true,
  depthFillBlur: true,
}
/** A platform that takes every key those settings carry. */
const PLATFORM_ALL = { preciseFillSolid: true, preciseBlurStrength20: true, preciseHeadCover: true, faceGrow: true }
const envRow = (env: string) => ({
  env,
  pluginBuildId: null,
  supports: { castSwap: CAST_SWAP_ALL },
  updatedAt: "2026-12-14T00:00:00.000Z",
  platformClaim: { supports: PLATFORM_ALL, at: new Date().toISOString() },
})

let app: FastifyInstance

beforeEach(async () => {
  h.rows = new Map()
  h.audits = []
  h.admin = true
  h.envs = [envRow("production"), envRow("staging")]
  h.promptCalls = []
  h.stepsCalls = []
  _resetPluginSupportsForTests()
  setPluginSupports({ castSwap: CAST_SWAP_ALL as never })
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-internal-orchestrator-secret"] === SECRET) {
      req.authKind = "internal"
      req.userId = String(req.headers["x-internal-user-id"])
      return
    }
    if (req.headers["x-user"]) req.userId = String(req.headers["x-user"])
  })
  // The engine's own routes, as the engine package answers them: no problems.
  app.post("/v1/cast-swap/prompt-parts", async (req, reply) => {
    if (req.headers["x-internal-orchestrator-secret"] !== SECRET) return reply.status(403).send({ error: { code: "forbidden", message: "Internal only" } })
    h.promptCalls.push(req.body as Record<string, unknown>)
    return reply.send({ set: "precise", parts: [], assembled: "x", length: 1, max: 20000, problems: [] })
  })
  app.post("/v1/cast-swap/steps", async (req, reply) => {
    if (req.headers["x-internal-orchestrator-secret"] !== SECRET) return reply.status(403).send({ error: { code: "forbidden", message: "Internal only" } })
    h.stepsCalls.push(req.body as Record<string, unknown>)
    return reply.send({ conditions: [], defaults: {}, problems: [] })
  })
  await app.register(adminNodaroMotionRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
  _resetPluginSupportsForTests()
})

type ByEngine = Partial<Record<(typeof NODARO_MOTION_ENGINES)[number], unknown>>

interface SettingRow {
  /** The route's path (GET and PUT). */
  path: string
  /** The PUT body's key. */
  bodyKey: string
  /** The `app_settings` row. */
  rowKey: string
  /** The row as every build reads it (null = never saved). */
  read(value: unknown): ByEngine | null
  /** Prism's and Pulse's entries, saved before and sent again with Wave's. */
  others: ByEngine
}

interface TakesRow extends SettingRow {
  wave: "takes"
  /** Wave entries to save, each read back as sent (`readBack`: as a run reads it, where the route stores a canonical form). */
  entries: unknown[]
  readBack?(read: ByEngine | null): unknown
}

interface RefusesRow extends SettingRow {
  wave: "refuses"
  /** Wave entries the route refuses, each with the code and the sentence. */
  refused: Array<{ entry: unknown; code: string; message: string }>
  /** A Wave value that is the default: saved, and stored as never set. */
  defaultEntry: unknown
  why: string
}

const WAVE_NO_FLEX = "Nodaro Wave runs Precise only for now, so it takes no Flex settings."
const WAVE_NO_FORCED_STYLE = "Nodaro Wave runs Precise only for now, so its style cannot be forced."
const WAVE_NO_PRECISE_ART_STYLE = "Nodaro Wave takes no art style yet, so it has no Precise art-style setting."
const WAVE_NO_STYLE_ONLY = "Nodaro Wave takes no art style yet, so it runs no style-only runs."
const WAVE_NO_PREVIZ = "Nodaro Wave takes no 3D previz clip yet, so it has no previz prompt."
const WAVE_NO_FLASH = "Nodaro Wave has no Flash choice, so it has no Offer Flash."

const ROWS: Array<TakesRow | RefusesRow> = [
  {
    path: "/v1/admin/video-remake/masking",
    bodyKey: "masking",
    rowKey: "nodaro_motion_masking",
    read: (v) => parseNodaroMotionMasking(v, quiet),
    others: { "nodaro-prism": { mode: "always", target: "head", fill: "blur" }, "nodaro-pulse": { mode: "auto", target: "face" } },
    wave: "takes",
    entries: [
      // The built-in default's shape: the whole head under a solid fill, the head covered wide.
      { mode: "always", target: "head", fill: "solid", headCover: "wide" },
      // A blur fill with face lines, a stronger blur.
      { mode: "always", target: "head", fill: "blur", blurStrengthPct: 12, faceMesh: true, faceMeshParts: "features" },
      // The depth fill, blurred.
      { mode: "always", target: "head", fill: "depth", depthBlur: 12 },
    ],
  },
  {
    path: "/v1/admin/video-remake/steps",
    bodyKey: "steps",
    rowKey: "nodaro_motion_steps",
    read: (v) => parseNodaroMotionSteps(v, quiet),
    others: { "nodaro-prism": { enginePrompt: { mode: "template" } }, "nodaro-pulse": { enginePrompt: { mode: "template" } } },
    wave: "takes",
    entries: [{ enginePrompt: { mode: "template" } }],
  },
  {
    path: "/v1/admin/video-remake/prompt-parts",
    bodyKey: "promptParts",
    rowKey: "nodaro_motion_prompt_parts",
    read: (v) => parseNodaroMotionPromptParts(v, quiet),
    others: { "nodaro-prism": { precise: { opener: "Prism's opener." } }, "nodaro-pulse": { precise: { opener: "Pulse's opener." } } },
    wave: "takes",
    entries: [{ precise: { opener: "Wave's opener." } }],
  },
  {
    path: "/v1/admin/video-remake/prompt-wording",
    bodyKey: "promptWording",
    rowKey: "nodaro_motion_prompt_wording",
    read: (v) => parseNodaroMotionPromptWording(v, quiet),
    others: { "nodaro-prism": "new", "nodaro-pulse": "new" },
    wave: "takes",
    entries: ["new"],
  },
  {
    path: "/v1/admin/video-remake/face-grow",
    bodyKey: "faceGrow",
    rowKey: "nodaro_motion_face_grow",
    read: (v) => parseNodaroMotionFaceGrow(v, quiet),
    others: { "nodaro-prism": 4, "nodaro-pulse": 6 },
    wave: "takes",
    entries: [8],
  },
  {
    path: "/v1/admin/video-remake/no-person",
    bodyKey: "noPerson",
    rowKey: "nodaro_motion_no_person",
    read: (v) => parseNodaroMotionNoPerson(v, quiet),
    others: { "nodaro-prism": { sourceClip: false }, "nodaro-pulse": { sourceClip: false } },
    wave: "takes",
    entries: [{ sourceClip: false }],
  },
  {
    path: "/v1/admin/video-remake/shot-lock",
    bodyKey: "shotLock",
    rowKey: "nodaro_motion_shot_lock",
    read: (v) => parseNodaroMotionShotLock(v, quiet),
    others: { "nodaro-prism": { ordinary: "on", styleWithRoles: "on" }, "nodaro-pulse": { ordinary: "on" } },
    wave: "takes",
    // Wave takes no art style: its entry says `ordinary` alone (as Pulse's does).
    entries: [{ ordinary: "on" }],
    readBack: (read) => shotLockRunTypesOf(read as never, "nodaro-wave").ordinary,
  },
  {
    path: "/v1/admin/video-remake/flash-offer",
    bodyKey: "flashOffer",
    rowKey: "nodaro_motion_flash_offer",
    read: (v) => parseNodaroMotionFlashOffer(v, quiet),
    others: { "nodaro-prism": "on", "nodaro-pulse": "on" },
    wave: "refuses",
    why: "Wave has no Flash choice (its faster choice is Prime)",
    refused: [{ entry: "on", code: "flash_offer_engine", message: WAVE_NO_FLASH }],
    defaultEntry: "off",
  },
  {
    path: "/v1/admin/video-remake/motion",
    bodyKey: "motion",
    rowKey: "nodaro_motion_motion",
    read: (v) => parseNodaroMotionMotion(v, quiet),
    others: { "nodaro-prism": { promptStyle: "precise" }, "nodaro-pulse": { promptStyle: "flexible" } },
    wave: "refuses",
    why: "it is the Flex setting, and Wave runs Precise only for now",
    refused: [
      { entry: { promptStyle: "flexible" }, code: "flex_engine", message: WAVE_NO_FLEX },
      { entry: { masking: { mode: "always" } }, code: "flex_engine", message: WAVE_NO_FLEX },
    ],
    defaultEntry: {},
  },
  {
    path: "/v1/admin/video-remake/style",
    bodyKey: "style",
    rowKey: "nodaro_motion_style",
    read: (v) => parseNodaroMotionStyle(v, quiet),
    others: { "nodaro-prism": "precise", "nodaro-pulse": "flex" },
    wave: "refuses",
    why: "Wave runs Precise only for now, so there is no style to force",
    refused: [
      { entry: "precise", code: "style_engine", message: WAVE_NO_FORCED_STYLE },
      { entry: "flex", code: "style_engine", message: WAVE_NO_FORCED_STYLE },
    ],
    defaultEntry: "user",
  },
  {
    path: "/v1/admin/video-remake/precise-art-style",
    bodyKey: "preciseArtStyle",
    rowKey: "nodaro_motion_precise_art_style",
    read: (v) => parseNodaroMotionPreciseArtStyle(v, quiet),
    others: { "nodaro-prism": { opener: "edit" } },
    wave: "refuses",
    why: "Wave takes no art style yet",
    refused: [{ entry: { opener: "edit" }, code: "precise_art_style_engine", message: WAVE_NO_PRECISE_ART_STYLE }],
    defaultEntry: { opener: "restyle" },
  },
  {
    path: "/v1/admin/video-remake/style-only",
    bodyKey: "styleOnly",
    rowKey: "nodaro_motion_style_only",
    read: (v) => parseNodaroMotionStyleOnly(v, quiet),
    others: { "nodaro-prism": { path: "flex" } },
    wave: "refuses",
    why: "Wave takes no art style yet",
    refused: [{ entry: { path: "flex" }, code: "style_only_engine", message: WAVE_NO_STYLE_ONLY }],
    defaultEntry: {},
  },
]

const put = (row: SettingRow, value: unknown) => app.inject({ method: "PUT", url: row.path, headers: as, payload: { [row.bodyKey]: value } })

/** The row saved with Prism's and Pulse's entries, as an admin left it before Wave existed. */
async function seed(row: SettingRow) {
  const res = await put(row, row.others)
  expect(res.statusCode, `${row.path}: ${res.body}`).toBe(200)
  return row.read(h.rows.get(row.rowKey)?.value)
}

describe.each(ROWS.filter((r): r is TakesRow => r.wave === "takes"))("$path takes a Wave entry", (row) => {
  it.each(row.entries.map((entry) => [JSON.stringify(entry), entry]))("saves %s and reads it back, Prism's and Pulse's entries untouched", async (_, entry) => {
    const before = await seed(row)
    const res = await put(row, { ...row.others, "nodaro-wave": entry })
    expect(res.statusCode, res.body).toBe(200)
    const read = row.read(h.rows.get(row.rowKey)?.value)
    expect(read?.["nodaro-prism"]).toEqual(before?.["nodaro-prism"])
    expect(read?.["nodaro-pulse"]).toEqual(before?.["nodaro-pulse"])
    if (row.readBack) {
      // Stored in the route's canonical form: read as a run reads it.
      expect(row.readBack(read)).toEqual(row.readBack({ "nodaro-wave": entry }))
      expect(row.readBack(row.read(res.json().data[row.bodyKey]))).toEqual(row.readBack({ "nodaro-wave": entry }))
    } else {
      expect(read?.["nodaro-wave"]).toEqual(entry)
      // The route's own answer holds it too.
      expect(res.json().data[row.bodyKey]["nodaro-wave"]).toEqual(entry)
    }
  })
})

describe.each(ROWS.filter((r): r is RefusesRow => r.wave === "refuses"))("$path refuses a Wave entry ($why)", (row) => {
  it.each(row.refused.map((r) => [JSON.stringify(r.entry), r]))("refuses %s with its own sentence and writes nothing", async (_, refused) => {
    await seed(row)
    const seeded = h.rows.get(row.rowKey)
    const audits = h.audits.length
    const res = await put(row, { ...row.others, "nodaro-wave": refused.entry })
    expect(res.statusCode, res.body).toBe(400)
    expect(res.json().error).toEqual({ code: refused.code, message: refused.message })
    expect(h.rows.get(row.rowKey)).toBe(seeded)
    expect(h.audits).toHaveLength(audits)
  })

  it("saves Wave's default, which sets nothing, Prism's and Pulse's entries untouched", async () => {
    const before = await seed(row)
    const res = await put(row, { ...row.others, "nodaro-wave": row.defaultEntry })
    expect(res.statusCode, res.body).toBe(200)
    const read = row.read(h.rows.get(row.rowKey)?.value)
    expect(read?.["nodaro-prism"]).toEqual(before?.["nodaro-prism"])
    expect(read?.["nodaro-pulse"]).toEqual(before?.["nodaro-pulse"])
    // Left out, as never set; the Motion setting keeps an empty entry as sent (as it does for every engine), which sets nothing.
    expect(read?.["nodaro-wave"] ?? {}).toEqual({})
  })
})

describe("Wave modes on a capable package", () => {
  beforeEach(() => setPluginSupports({ castSwap: { ...CAST_SWAP_ALL, waveModes: true } as never }))

  it.each([
    ["motion", { promptStyle: "flexible" }],
    ["style", "flex"],
    ["precise-art-style", { opener: "edit" }],
    ["style-only", { path: "flex" }],
    ["shot-lock", { styleAlone: "on" }],
  ] as const)("saves and reads Wave %s", async (path, entry) => {
    const row = ROWS.find((r) => r.path.endsWith("/" + path))!
    const res = await put(row, { ...row.others, "nodaro-wave": entry })
    expect(res.statusCode, res.body).toBe(200)
    expect(row.read(h.rows.get(row.rowKey)?.value)?.["nodaro-wave"]).toEqual(entry)
  })

  it.each(["motion", "styleOnly"])("previews Wave %s prompts", async (style) => {
    const res = await app.inject({ method: "POST", url: "/v1/admin/video-remake/prompt-parts/preview", headers: as, payload: { engine: "nodaro-wave", style } })
    expect(res.statusCode, res.body).toBe(200)
    expect(h.promptCalls.at(-1)).toMatchObject({ engine: "happywan", style: "motion", ...(style === "styleOnly" ? { styleOnly: true } : {}) })
  })
})

describe("Wave's previz prompt, on a package whose Wave takes a 3D previz clip", () => {
  it("is listed and previewed, asking the engine for a Wave previz run", async () => {
    setPluginSupports({ castSwap: { ...CAST_SWAP_ALL, previz: true, previzWave: true } as never })
    const got = await app.inject({ method: "GET", url: "/v1/admin/video-remake/prompt-parts", headers: as })
    expect(got.json().data.previzEngines).toEqual(["nodaro-prism", "nodaro-wave"])
    const preview = await app.inject({ method: "POST", url: "/v1/admin/video-remake/prompt-parts/preview", headers: as, payload: { engine: "nodaro-wave", style: "previz" } })
    expect(preview.statusCode, preview.body).toBe(200)
    expect(h.promptCalls.at(-1)).toMatchObject({ engine: "happywan", clipKind: "previz" })
  })
})

describe("prompt parts without waveModes: Wave takes its Precise prompt only", () => {
  const row = ROWS.find((r) => r.path.endsWith("/prompt-parts"))!

  it.each([
    ["motion", "flex_engine", WAVE_NO_FLEX],
    ["styleOnly", "style_only_engine", WAVE_NO_STYLE_ONLY],
    ["previz", "previz_engine", WAVE_NO_PREVIZ],
  ])("refuses Wave's %s prompt with its own sentence, on save and on preview", async (key, code, message) => {
    await seed(row)
    const seeded = h.rows.get(row.rowKey)
    const res = await put(row, { ...row.others, "nodaro-wave": { [key]: { opener: "Wave's opener." } } })
    expect(res.statusCode, res.body).toBe(400)
    expect(res.json().error).toEqual({ code, message })
    expect(h.rows.get(row.rowKey)).toBe(seeded)
    const preview = await app.inject({ method: "POST", url: `${row.path}/preview`, headers: as, payload: { engine: "nodaro-wave", style: key } })
    expect(preview.statusCode, preview.body).toBe(400)
    expect(preview.json().error).toEqual({ code, message })
  })

  it("previews Wave's Precise prompt, asking the engine for a Wave run", async () => {
    const res = await app.inject({ method: "POST", url: `${row.path}/preview`, headers: as, payload: { engine: "nodaro-wave", style: "precise" } })
    expect(res.statusCode, res.body).toBe(200)
    expect(h.promptCalls.at(-1)).toMatchObject({ engine: "happywan", style: "precise" })
  })
})

describe("steps: the defaults and the check take Wave's ids (and no choice id)", () => {
  it.each(["nodaro-wave", "happywan"])("asks the engine for %s's step defaults and checks its steps, as Nodaro Wave", async (id) => {
    const defaults = await app.inject({ method: "GET", url: `/v1/admin/video-remake/steps/defaults?engine=${id}`, headers: as })
    expect(defaults.statusCode, defaults.body).toBe(200)
    const check = await app.inject({ method: "POST", url: "/v1/admin/video-remake/steps/check", headers: as, payload: { engine: id, steps: { enginePrompt: { mode: "template" } } } })
    expect(check.statusCode, check.body).toBe(200)
    expect(check.json().data).toEqual({ problems: [] })
    expect(h.stepsCalls.map((c) => c.engine)).toEqual(["nodaro-wave", "nodaro-wave"])
  })

  it("refuses a choice id: steps are per engine, and a Prime run reads Wave's", async () => {
    const defaults = await app.inject({ method: "GET", url: "/v1/admin/video-remake/steps/defaults?engine=nodaro-wave-prime", headers: as })
    expect(defaults.statusCode).toBe(400)
    const check = await app.inject({ method: "POST", url: "/v1/admin/video-remake/steps/check", headers: as, payload: { engine: "nodaro-wave-prime", steps: {} } })
    expect(check.statusCode).toBe(400)
    expect(h.stepsCalls).toEqual([])
  })
})

describe("the save checks never ask an engine package that does not run Wave", () => {
  const WAVE_UNAVAILABLE = { code: "engine_unavailable", message: "The engine package here does not run Nodaro Wave yet." }
  /** A package that runs Prism and Pulse only (the environments' records still take every setting). */
  const prismAndPulseOnly = () => setPluginSupports({ castSwap: { ...CAST_SWAP_ALL, shotList: true, engines: ["nodaro-prism", "nodaro-pulse"] } as never })
  const SHOT_LIST_ENVS = () => {
    h.envs = h.envs.map((e) => ({ ...e, supports: { castSwap: { ...CAST_SWAP_ALL, shotList: true } } }))
  }
  const stored = (key: string, value: unknown) => h.rows.set(key, { value, updated_at: "2026-12-14T00:00:00.000Z" })
  const asked = () => h.promptCalls.map((c) => c.engine)
  const putTo = (path: string, body: Record<string, unknown>) => app.inject({ method: "PUT", url: `/v1/admin/video-remake/${path}`, headers: as, payload: body })

  it("prompt parts: keeps an unchanged Wave entry unchecked and checks Prism's and Pulse's as before", async () => {
    prismAndPulseOnly()
    stored("nodaro_motion_prompt_parts", { "nodaro-prism": { precise: { face: "Old." } }, "nodaro-wave": { precise: { face: "Wave faces." } } })
    const res = await putTo("prompt-parts", {
      promptParts: { "nodaro-prism": { precise: { face: "New." } }, "nodaro-pulse": { precise: { face: "Pulse." } }, "nodaro-wave": { precise: { face: "Wave faces." } } },
    })
    expect(res.statusCode, res.body).toBe(200)
    expect(asked()).toEqual(["seedance-2-5", "kling-4"])
    expect(parseNodaroMotionPromptParts(h.rows.get("nodaro_motion_prompt_parts")!.value, quiet)?.["nodaro-wave"]).toEqual({ precise: { face: "Wave faces." } })
  })

  it("prompt parts: refuses a new or changed Wave entry (503 engine_unavailable), asks nothing and saves nothing", async () => {
    prismAndPulseOnly()
    stored("nodaro_motion_prompt_parts", { "nodaro-wave": { precise: { face: "Wave faces." } } })
    const seeded = h.rows.get("nodaro_motion_prompt_parts")
    for (const wave of [{ precise: { face: "Changed." } }, { precise: { face: "Wave faces.", avoid: "Added." } }]) {
      const res = await putTo("prompt-parts", { promptParts: { "nodaro-prism": { precise: { face: "Prism." } }, "nodaro-wave": wave } })
      expect(res.statusCode, res.body).toBe(503)
      expect(res.json().error).toEqual(WAVE_UNAVAILABLE)
    }
    h.rows.delete("nodaro_motion_prompt_parts")
    const fresh = await putTo("prompt-parts", { promptParts: { "nodaro-wave": { precise: { face: "New." } } } })
    expect(fresh.statusCode, fresh.body).toBe(503)
    expect(asked()).toEqual([])
    expect(h.rows.get("nodaro_motion_prompt_parts")).toBeUndefined()
    expect(seeded).toBeDefined()
  })

  it("prompt parts: a package that runs Wave checks Wave's entry with its internal id", async () => {
    const res = await putTo("prompt-parts", { promptParts: { "nodaro-prism": { precise: { face: "Prism." } }, "nodaro-wave": { precise: { face: "Wave." } } } })
    expect(res.statusCode, res.body).toBe(200)
    expect(asked()).toEqual(["seedance-2-5", "happywan"])
  })

  it("steps: turning Wave's Precise shot list on with Wave's Precise prompt saved is refused, asks nothing and saves nothing; Prism's is checked as before", async () => {
    prismAndPulseOnly()
    SHOT_LIST_ENVS()
    stored("nodaro_motion_prompt_parts", { "nodaro-prism": { precise: { face: "Prism." } }, "nodaro-wave": { precise: { face: "Wave." } } })
    const res = await putTo("steps", { steps: { "nodaro-prism": { shotList: { precise: { mode: "on" } } }, "nodaro-wave": { shotList: { precise: { mode: "on" } } } } })
    expect(res.statusCode, res.body).toBe(503)
    expect(res.json().error).toEqual(WAVE_UNAVAILABLE)
    expect(asked()).toEqual([])
    expect(h.rows.get("nodaro_motion_steps")).toBeUndefined()
    const prism = await putTo("steps", { steps: { "nodaro-prism": { shotList: { precise: { mode: "on" } } } } })
    expect(prism.statusCode, prism.body).toBe(200)
    expect(asked()).toEqual(["seedance-2-5"])
  })

  it("steps: Wave's shot list with no Wave prompt saved needs no check, and saves", async () => {
    prismAndPulseOnly()
    SHOT_LIST_ENVS()
    const res = await putTo("steps", { steps: { "nodaro-wave": { shotList: { precise: { mode: "on" } } } } })
    expect(res.statusCode, res.body).toBe(200)
    expect(asked()).toEqual([])
  })

  it("motion: a Flex prompt stored for Wave by hand (Wave runs no Flex) is never checked, on any package; Prism's is checked as before", async () => {
    for (const engines of [["nodaro-prism", "nodaro-pulse"], ["nodaro-prism", "nodaro-pulse", "nodaro-wave"]]) {
      setPluginSupports({ castSwap: { ...CAST_SWAP_ALL, promptStyles: ["precise", "flexible"], engines } as never })
      stored("nodaro_motion_prompt_parts", { "nodaro-prism": { motion: { avoid: "Prism." } }, "nodaro-wave": { motion: { avoid: "By hand." } } })
      h.promptCalls = []
      const res = await putTo("motion", { motion: { "nodaro-prism": { promptStyle: "precise" } } })
      expect(res.statusCode, res.body).toBe(200)
      expect(asked(), engines.join()).toEqual(["seedance-2-5"])
    }
  })

  it("masking: a Wave masking change with Wave's prompt saved is refused, asks nothing and saves nothing; Prism's is checked as before", async () => {
    prismAndPulseOnly()
    stored("nodaro_motion_prompt_parts", { "nodaro-prism": { precise: { face: "Prism." } }, "nodaro-wave": { precise: { face: "Wave." } } })
    const res = await putTo("masking", { masking: { "nodaro-prism": { mode: "always", faceMesh: true }, "nodaro-wave": { mode: "always", faceMesh: true } } })
    expect(res.statusCode, res.body).toBe(503)
    expect(res.json().error).toEqual(WAVE_UNAVAILABLE)
    expect(asked()).toEqual([])
    expect(h.rows.get("nodaro_motion_masking")).toBeUndefined()
    const prism = await putTo("masking", { masking: { "nodaro-prism": { mode: "always", faceMesh: true } } })
    expect(prism.statusCode, prism.body).toBe(200)
    expect(asked()).toEqual(["seedance-2-5"])
    // Wave's masking left as it is (unchanged) is never asked about.
    h.promptCalls = []
    const again = await putTo("masking", { masking: { "nodaro-prism": { mode: "always" } } })
    expect(again.statusCode, again.body).toBe(200)
    expect(asked()).not.toContain("happywan")
  })
})

describe("every per-engine route's GET names every engine, whatever engine package is loaded", () => {
  const FLASH_ENGINES = [...new Set(VIDEO_REMAKE_CHOICES.filter((c) => c.kind === "flash").map((c) => c.engine))]

  it.each([
    ["a package that knows the three engines", CAST_SWAP_ALL],
    ["an older package that declares Prism alone", { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p"], trendRun: true, engines: ["seedance-2-5"] }],
    ["a package that declares no engines", { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p"], trendRun: true }],
  ])("with %s", async (_, castSwap) => {
    _resetPluginSupportsForTests()
    setPluginSupports({ castSwap: castSwap as never })
    for (const row of ROWS) {
      const res = await app.inject({ method: "GET", url: row.path, headers: as })
      expect(res.statusCode, row.path).toBe(200)
      const ids = (res.json().data.engines as Array<{ id: string }>).map((e) => e.id)
      // The Flash offer lists the engines that have a Flash choice: Wave has none, so it can hold no Wave entry to erase.
      expect(ids, row.path).toEqual(row.path.endsWith("/flash-offer") ? FLASH_ENGINES : [...NODARO_MOTION_ENGINES])
    }
  })
})
