/**
 * A request the server got twice, on each route that answers with its result
 * itself (the SDK's list, `packages/client/src/result-routes.ts`): the call
 * resolves to what one request would have given, and the work is done once.
 *
 * The SDK's own core sends each request here to the real route, through the
 * real credit guard, job insert and job read, over a jobs table; only what is
 * behind a route (a model, a scraper, a social network) is a double. Sent
 * once, the answer is the route's own. Sent twice under the call's key, the
 * second copy is answered with the first one's job, and the SDK makes the
 * answer from what that job keeps: a route that answers something its job
 * does not keep, or keeps it under another name, fails here.
 *
 * All of it twice, because the language model routes end their jobs in two
 * ways: with credits they record the result and then settle its cost, without
 * them they complete the job in one write.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from "vitest"
import Fastify, { type FastifyInstance, type InjectOptions } from "fastify"
import { memorySupabase, type MemoryDb, type Row } from "../test/memory-tables.js"

const h = vi.hoisted(() => ({
  credits: false,
  from: vi.fn(),
  reserve: vi.fn(),
  queue: vi.fn(),
  // What is behind the routes.
  text: vi.fn(),
  structured: vi.fn(),
  feed: vi.fn(),
  ads: vi.fn(),
  posts: vi.fn(),
  boost: vi.fn(),
  voice: vi.fn(),
  publish: vi.fn(),
}))

vi.mock("../lib/supabase.js", () => ({
  supabase: {
    from: h.from,
    // No database function here, as on a database that does not have it yet: each caller has its own way then.
    rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }),
  },
}))
vi.mock("../lib/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/config.js")>()
  const credits = () => h.credits
  return {
    ...actual,
    config: { ...actual.config, KIE_API_KEY: "kie", ANTHROPIC_API_KEY: "anthropic", APIFY_API_TOKEN: "apify" },
    isCloud: credits,
    hasCredits: credits,
    hasAdmin: credits,
    llmMeteredPricing: credits,
    isBusiness: () => false,
    isCommunity: () => !h.credits,
  }
})
vi.mock("../ee/lib/credit-guard-impl.js", () => ({ creditGuardImpl: () => async () => {}, reserveCreditsForJobImpl: h.reserve }))
vi.mock("../ee/billing/credits.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ee/billing/credits.js")>()),
  CreditsService: {
    commitCredits: async (_usageLogId: string, credits = 1) => ({ charged: credits, shortfall: 0 }),
    refundCredits: async () => undefined,
  },
}))
vi.mock("../lib/app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/app-settings.js")>()),
  getAppSettings: async () => ({ ai_provider: "kie", cost_markup_percent: 10 }),
}))
vi.mock("../lib/queue.js", () => ({ videoQueue: { add: h.queue }, renderQueue: { add: h.queue }, redis: {}, tryRemoveFromQueue: vi.fn() }))
vi.mock("../middleware/rate-limit.js", () => ({ rateLimiter: () => async () => {} }))
vi.mock("../lib/mcp/flows/hydrate.js", () => ({ hydrateFlowNodeForJob: async () => undefined }))

vi.mock("../lib/llm-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/llm-client.js")>()),
  llmComplete: h.text,
  llmStream: h.text,
  llmCompleteStructured: h.structured,
  llmStreamStructured: h.structured,
}))
vi.mock("../lib/llm/anthropic-availability.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/llm/anthropic-availability.js")>()),
  claudeLaneConfigured: () => true,
}))
vi.mock("../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/safe-fetch.js")>()),
  safeFetch: async () => { throw new Error("offline") },
}))
vi.mock("../lib/anthropic-image.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/anthropic-image.js")>()),
  prefetchAsBase64: async (url: string) => ({ type: "image", url }),
}))
vi.mock("../lib/scene-graph-validator.js", () => ({ validateSceneGraph: () => ({ valid: true, sceneGraph: { tracks: [] }, errors: [], autoFixed: ["a track"] }) }))
vi.mock("../lib/after-effects-validator.js", () => ({ validateAfterEffectsPlan: () => ({ valid: true, plan: { effects: [] }, errors: [], autoFixed: ["an effect"] }) }))
vi.mock("../lib/lottie-overlay-validator.js", () => ({ validateLottieOverlayPlan: () => ({ valid: true, plan: { overlays: [] }, errors: [], autoFixed: ["an overlay"] }) }))
vi.mock("../lib/three-d-title-validator.js", () => ({ validateThreeDTitlePlan: () => ({ valid: true, plan: { title: "NODARO" }, errors: [], autoFixed: ["a title"] }) }))

vi.mock("../providers/rss/parser.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../providers/rss/parser.js")>()),
  fetchRssItems: h.feed,
}))
vi.mock("../providers/apify/meta-ads.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../providers/apify/meta-ads.js")>()),
  runMetaAdsScrape: h.ads,
}))
vi.mock("../providers/kie/suno-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../providers/kie/suno-client.js")>()),
  sunoStyleBoost: h.boost,
  sunoVoiceGenerate: h.voice,
}))
vi.mock("../services/social/telegram-channel.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/social/telegram-channel.js")>()),
  fetchChannelPosts: h.posts,
}))
vi.mock("../services/social/execute-publish.js", () => ({
  executePublish: h.publish,
  NotConnectedError: class NotConnectedError extends Error {},
  UnknownOutcomeError: class UnknownOutcomeError extends Error {},
}))

import { createClient, StaticTokenAuth } from "../../../packages/client/src/index.js"
import { RESULT_ROUTES } from "../../../packages/client/src/result-routes.js"
import { afterEffectsAIRoutes } from "../routes/after-effects-ai.js"
import { aiWriterRoutes } from "../routes/ai-writer.js"
import { describeToPickerRoutes } from "../routes/describe-to-picker.js"
import { imageCriticRoutes } from "../routes/image-critic.js"
import { imageOverlayPlacementRoutes } from "../routes/image-overlay-placement.js"
import { imageToTextRoutes } from "../routes/image-to-text.js"
import { jobRoutes } from "../routes/jobs.js"
import { llmChatRoutes } from "../routes/llm-chat.js"
import { llmStructuredRoutes } from "../routes/llm-structured.js"
import { llmSuggestDescriptionRoutes } from "../routes/llm-suggest-description.js"
import { lottieOverlayAIRoutes } from "../routes/lottie-overlay-ai.js"
import { metaAdsScrapeRoutes } from "../routes/meta-ads-scrape.js"
import { motionGraphicsAIRoutes } from "../routes/motion-graphics-ai.js"
import { promptHelperRoutes } from "../routes/prompt-helper.js"
import { qaCheckRoutes } from "../routes/qa-check.js"
import { sceneGraphAIRoutes } from "../routes/scene-graph-ai.js"
import { socialPublishRoutes } from "../routes/social-publish.js"
import { sunoRoutes } from "../routes/suno.js"
import { telegramChannelRoutes } from "../routes/telegram-channel.js"
import { textToPickerRoutes } from "../routes/text-to-picker.js"
import { threeDTitleAIRoutes } from "../routes/three-d-title-ai.js"
import { webScrapeRoutes } from "../routes/web-scrape.js"

const REGISTER = [
  afterEffectsAIRoutes, aiWriterRoutes, describeToPickerRoutes, imageCriticRoutes, imageOverlayPlacementRoutes, imageToTextRoutes,
  jobRoutes, llmChatRoutes, llmStructuredRoutes, llmSuggestDescriptionRoutes, lottieOverlayAIRoutes, metaAdsScrapeRoutes,
  motionGraphicsAIRoutes, promptHelperRoutes, qaCheckRoutes, sceneGraphAIRoutes, socialPublishRoutes, sunoRoutes,
  telegramChannelRoutes, textToPickerRoutes, threeDTitleAIRoutes, webScrapeRoutes,
]

const USER = "00000000-0000-4000-8000-000000000001"
/** The five plan routes take it in the body too. */
const FOR_USER = { userId: USER }
const IMAGE = "https://e.com/i.jpg"
const VIDEO = "https://e.com/v.mp4"

interface RouteCase {
  readonly body: Record<string, unknown>
  /** The double behind the route, and what it answers. */
  readonly work: Mock
  readonly gives: unknown
  /** What the route answers and its job does not keep: a repeat is without it. */
  readonly notKept?: readonly string[]
  /** What makes it a request the route queues. */
  readonly queued?: Record<string, unknown>
  /** Refused on a server without credits. */
  readonly needsCredits?: boolean
}

const USAGE = { inputTokens: 1000, outputTokens: 500 }
const SERVED = { lane: "kie", providerCost: 0.01, creditsUsd: 0.01 }
const text = (answer: string) => ({ work: h.text, gives: { text: answer, usage: USAGE, ...SERVED } })
const structured = (output: Record<string, unknown>) => ({
  work: h.structured,
  gives: { output, ...USAGE, ...SERVED, usageComplete: true, attempts: [{ ...USAGE, ...SERVED, modelId: "gemini-3.8-flash", requestChars: 400 }] },
})
const PICKED = structured({
  person: { age: "age-early-20s" },
  gaps: { missingItems: [{ picker: "person", dimension: "hair", observed: "a silver bob" }], missingCategories: [] },
})

const CASES: Readonly<Record<string, RouteCase>> = {
  "POST /v1/3d-title/generate": { body: { ...FOR_USER, prompt: "NODARO", durationSeconds: 5 }, ...text("{}") },
  "POST /v1/after-effects/generate": { body: { ...FOR_USER, prompt: "a warm grade", inputVideoUrl: VIDEO, durationSeconds: 10 }, ...text("{}") },
  "POST /v1/ai-writer/generate": { body: { systemPrompt: "", userInput: "Say hello" }, ...text("Hello") },
  "POST /v1/describe-to-picker": { body: { imageUrl: IMAGE, targetPickers: ["person"] }, ...PICKED, notKept: ["gaps"] },
  "POST /v1/image-critic": { body: { imageUrl: IMAGE, mode: "realism" }, ...text('{"score":0.9,"feedback":"Sharpen the eyes."}') },
  "POST /v1/image-overlay/suggest-placement": { body: { imageUrl: IMAGE }, ...structured({ anchor: "top-left", x: 4, y: 4, width: 12, reason: "A calm corner." }) },
  "POST /v1/image-to-text/describe": { body: { imageUrl: IMAGE }, ...text("A cat on a mat.") },
  "POST /v1/llm-chat/generate": { body: { systemPrompt: "", userInput: "Say hello" }, ...text("Hello") },
  "POST /v1/llm-suggest-description": { body: { kind: "motion-description", context: { variant: "a slow nod" } }, ...text("She nods slowly.") },
  "POST /v1/llm/structured": {
    body: {
      system: "Name it.",
      input: "A film about a lamp",
      jsonSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false },
    },
    ...structured({ title: "The Lamp" }),
  },
  "POST /v1/lottie-overlay/generate": { body: { ...FOR_USER, prompt: "confetti", inputVideoUrl: VIDEO, durationSeconds: 10 }, ...text("{}") },
  "POST /v1/meta-ads-scrape": {
    body: { mode: "search", query: "running shoes" },
    work: h.ads,
    gives: { json: [{ adArchiveId: "1", pageName: "Acme", title: "New shoes", text: "Run.", images: [], videos: [], videoPreviews: [] }] },
    queued: { respondAsync: true },
  },
  "POST /v1/motion-graphics/generate": { body: { ...FOR_USER, prompt: "a rising bar", fps: 30, durationSeconds: 5 }, ...text("{}"), queued: { engine: "lottie" } },
  "POST /v1/prompt-helper/wizard": {
    body: { action: "analyze", nodeType: "generate-image", prompt: "a lake" },
    ...structured({ questions: [{ category: "mood", label: "Mood", options: [{ value: "calm", label: "Calm" }], selected: null, allowCustom: true }] }),
  },
  "POST /v1/qa-check": { body: { content: "A paragraph to check" }, ...text('{"score":0.9,"approved":true,"reason":"Reads well."}') },
  "POST /v1/scene-graph/generate": {
    body: { ...FOR_USER, prompt: "a montage", assets: [{ id: "a", type: "image", url: IMAGE }], durationSeconds: 10 },
    ...text("{}"),
  },
  "POST /v1/social/publish": {
    body: { platform: "telegram", action: "send-message", caption: "Hi", chatId: "123" },
    work: h.publish,
    gives: { platformPostId: "p1", platformPostUrl: "https://t.me/c/p1" },
  },
  "POST /v1/suno/style-boost": { body: { content: "soft piano" }, work: h.boost, gives: { text: "Soft felt piano, slow, intimate" } },
  "POST /v1/suno/voice/generate": {
    body: { taskId: "checked-recording", verifyUrl: "https://e.com/v.mp3" },
    work: h.voice,
    gives: { taskId: "voice-task" },
    needsCredits: true,
  },
  "POST /v1/telegram-channel/fetch": {
    body: { channel: "acme" },
    work: h.posts,
    gives: [{ id: 10, channel: "acme", postUrl: "https://t.me/acme/10", text: "First post", media: [] }],
  },
  "POST /v1/text-to-picker": { body: { text: "A woman in her early twenties", targetPickers: ["person"] }, ...PICKED, notKept: ["gaps"] },
  "POST /v1/web-scrape": {
    body: { actor: "rss", url: "https://e.com/feed.xml" },
    work: h.feed,
    gives: [{ title: "A post", link: "https://e.com/1" }],
    queued: { respondAsync: true },
  },
}

/** The voice route makes a voice only from a recording its caller had checked. */
const CHECKED_RECORDING: Row = { id: "checked", user_id: USER, status: "completed", job_type: "suno-voice-validate", provider_task_id: "checked-recording" }

let db: MemoryDb

/** The jobs the requests made. */
const madeJobs = () => db.tables.jobs!.filter((job) => job.id !== CHECKED_RECORDING.id)

function emptyTables(): void {
  let made = 0
  db = {
    tables: { jobs: [CHECKED_RECORDING] },
    unique: { jobs: ["idempotency_key"] },
    defaults: { jobs: () => ({ id: `job-${++made}`, created_at: new Date().toISOString() }) },
  }
}

/** The table's read, asked for plain columns only: it has none of a job read's renamed and embedded ones. */
function table(name: string) {
  const chain = memorySupabase(db).from(name) as { select: (columns?: string, opts?: { count?: string; head?: boolean }) => unknown }
  const select = chain.select
  chain.select = (columns, opts) => select(columns?.split(",").filter((column) => !/[:()]/.test(column)).join(","), opts)
  return chain
}

async function server(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  app.addHook("preHandler", async (req, reply) => {
    req.userId = USER
    req.raw.setTimeout = (() => req.raw) as never
    reply.raw.setTimeout = (() => reply.raw) as never
  })
  for (const register of REGISTER) await app.register(async (instance) => register(instance))
  await app.ready()
  return app
}

/**
 * One call of the SDK's, over an empty jobs table; its `POST` reaches the
 * server `copies` times, and the last copy's answer is the one that comes
 * back, as when the layers in between send a request again.
 */
async function call(app: FastifyInstance, route: string, copies: 1 | 2, body = CASES[route]!.body) {
  emptyTables()
  for (const mock of [CASES[route]!.work, h.reserve, h.queue]) mock.mockClear()
  CASES[route]!.work.mockResolvedValue(CASES[route]!.gives)
  const sent: string[] = []
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const path = new URL(url).pathname
    sent.push(`${init.method} ${path}`)
    const request = { method: init.method, url: path, headers: init.headers, payload: init.body } as InjectOptions
    let res = await app.inject(request)
    if (init.method === "POST" && copies === 2) res = await app.inject(request)
    return new Response(res.body, { status: res.statusCode, headers: { "content-type": "application/json" } })
  }
  const client = createClient({ baseUrl: "https://nodaro.test", auth: new StaticTokenAuth("t"), fetch: fetch as typeof globalThis.fetch })
  const answer = await client.request<Record<string, unknown>>("POST", route.split(" ")[1]!, { body })
  return { answer, sent, jobs: madeJobs() }
}

const only = (answer: Record<string, unknown>, fields: readonly string[]) => Object.fromEntries(fields.map((field) => [field, answer[field]]))

beforeEach(() => {
  h.from.mockImplementation(table)
  h.reserve.mockResolvedValue({ usageLogId: "hold-1", creditsReserved: 9, watermark: false })
  h.queue.mockResolvedValue({ id: "1" })
})

describe.each([
  ["with credits", true],
  ["without credits", false],
] as const)("a request the server got twice, %s", (_name, credits) => {
  let app: FastifyInstance

  beforeAll(async () => {
    h.credits = credits
    app = await server()
  })
  afterAll(() => app.close())

  it.each(Object.keys(CASES).filter((route) => credits || !CASES[route]!.needsCredits))("%s: resolves to the result, from work done once", async (route) => {
    const { work, notKept = [] } = CASES[route]!
    const once = await call(app, route, 1)
    expect(once.sent).toHaveLength(1)
    expect(once.answer).not.toHaveProperty("deduped")

    const twice = await call(app, route, 2)
    const [job] = twice.jobs
    expect(twice.jobs).toHaveLength(1)
    expect(work).toHaveBeenCalledTimes(1)
    expect(h.reserve).toHaveBeenCalledTimes(credits ? 1 : 0)
    expect(twice.sent).toEqual([route, `GET /v1/jobs/${job!.id}/status`])
    expect(twice.answer).toMatchObject({ jobId: job!.id, deduped: true })

    const result = Object.keys(once.answer).filter((field) => field !== "jobId")
    const kept = result.filter((field) => !notKept.includes(field))
    expect(kept.length).toBeGreaterThan(0)
    expect(only(twice.answer, kept)).toEqual(only(once.answer, kept))
    expect(result.filter((field) => !(field in twice.answer))).toEqual(notKept)
  })

  it.each(Object.keys(CASES).filter((route) => CASES[route]!.queued))("%s: a request it queues is answered with its job's id, and so is the second copy", async (route) => {
    const body = { ...CASES[route]!.body, ...CASES[route]!.queued }
    const once = await call(app, route, 1, body)
    expect(once.answer).toMatchObject({ jobId: once.jobs[0]!.id })

    const twice = await call(app, route, 2, body)
    expect(twice.jobs).toHaveLength(1)
    expect(twice.answer).toEqual({ jobId: twice.jobs[0]!.id, deduped: true })
    expect(twice.sent).toEqual([route])
    expect(h.queue).toHaveBeenCalledTimes(1)
    expect(CASES[route]!.work).not.toHaveBeenCalled()
  })
})

it("every route on the SDK's list is tried above, and both ways where it queues some of its requests", () => {
  expect(Object.keys(CASES).sort()).toEqual(Object.keys(RESULT_ROUTES).sort())
  expect(Object.keys(CASES).filter((route) => CASES[route]!.queued)).toEqual(Object.keys(RESULT_ROUTES).filter((route) => RESULT_ROUTES[route]!.queued))
})
