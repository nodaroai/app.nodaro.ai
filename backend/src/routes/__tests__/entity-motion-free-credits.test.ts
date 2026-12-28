/**
 * Free credits on the four entity motion routes, through the real credit guard
 * and the real credit check.
 *
 * None of these routes has a resolution setting, and Location and Character
 * motion have no length either: the clip renders the model's own. The limits
 * judge that clip, so a body that names a setting the route ignores is refused
 * as one that does not, and the refusal never asks for a setting that is not
 * there.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const h = vi.hoisted(() => ({
  tables: new Map<string, unknown>(),
  limits: { enabled: true, maxSeconds: 4 },
}))

vi.mock("@/lib/supabase.js", () => {
  const chainFor = (table: string) => {
    const answer = () => h.tables.get(table) ?? { data: null, error: { code: "PGRST116" } }
    const chain: Record<string, unknown> = {}
    for (const m of ["select", "eq", "neq", "is", "in", "order", "limit", "range", "gt", "gte", "lt", "lte", "or", "not", "filter", "insert", "update", "upsert", "delete"]) chain[m] = () => chain
    chain.single = async () => answer()
    chain.maybeSingle = async () => answer()
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(answer()).then(resolve)
    return chain
  }
  return { supabase: { from: (table: string) => chainFor(table), auth: { getUser: vi.fn() }, rpc: async () => ({ data: null, error: null }) } }
})
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: vi.fn().mockResolvedValue({ cost_markup_percent: 0 }) }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config.js")>()),
  hasCredits: () => true,
  isCloud: () => true,
}))
vi.mock("@/ee/lib/free-video-config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/lib/free-video-config.js")>()),
  getFreeVideoLimits: async () => h.limits,
}))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn().mockResolvedValue({ id: "queue-1" }) }, redis: {} }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/url-validator.js", async () => ({ safeUrlSchema: (await import("zod")).z.string().url() }))
vi.mock("@/middleware/credit-guard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/middleware/credit-guard.js")>()),
  reserveCreditsForJob: vi.fn().mockResolvedValue({ usageLogId: "log-1", creditsReserved: 1, watermark: false }),
}))

import { generateObjectMotionRoutes } from "../generate-object-motion.js"
import { generateCreatureMotionRoutes } from "../generate-creature-motion.js"
import { generateLocationMotionRoutes } from "../generate-location-motion.js"
import { generateCharacterMotionRoutes } from "../generate-character-motion.js"
import { videoQueue } from "../../lib/queue.js"
import { invalidatePurchaseOnRecordCache } from "../../ee/billing/purchase-on-record.js"

const OBJECT = "/v1/generate-object-motion"
const CREATURE = "/v1/generate-creature-motion"
const LOCATION = "/v1/generate-location-motion"
const CHARACTER = "/v1/generate-character-motion"

const FREE_ACCOUNT = {
  role: "user", tier: "free", subscription_tier: null, lifetime_topup_credits: 0,
  subscription_credits: 100000, topup_credits: 0, daily_spent_credits: 0, last_daily_reset: null,
  storage_used_bytes: 0, storage_limit_bytes: 1e10,
}

async function post(url: string, extra: Record<string, unknown>) {
  const app: FastifyInstance = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => { req.userId = "00000000-0000-4000-8000-000000000001" })
  await app.register(async (instance) => {
    await generateObjectMotionRoutes(instance)
    await generateCreatureMotionRoutes(instance)
    await generateLocationMotionRoutes(instance)
    await generateCharacterMotionRoutes(instance)
  })
  const res = await app.inject({
    method: "POST",
    url,
    payload: { motionPrompt: "a slow turn", sourceImageUrl: "https://example.com/a.png", name: "Brass Compass", ...extra },
  })
  await app.close()
  return { status: res.statusCode, body: res.json() as { jobId?: string; error?: { code: string; message: string } } }
}

const refusal = (message: string) => ({ status: 402, body: { error: { code: "free_video_limit", message } } })
const NO_SIZE_SETTING = "On free credits Seedance 2 Mini runs at 480p only, and this clip has no resolution setting. Upgrade or buy credits to use it."
const TOO_LONG = "On free credits videos are at most 4 seconds. Upgrade or buy credits to use it."

beforeEach(() => {
  vi.clearAllMocks()
  invalidatePurchaseOnRecordCache()
  h.limits = { enabled: true, maxSeconds: 4 }
  h.tables.clear()
  h.tables.set("profiles", { data: FREE_ACCOUNT, error: null })
  h.tables.set("jobs", { data: { id: "job-1" }, error: null })
})

describe("an entity motion clip on free credits is judged on what the route renders", () => {
  it.each([OBJECT, CREATURE])("%s: a 4 s Seedance 2 Mini clip renders 720p, and is refused whether or not the body names 480p", async (url) => {
    const clip = { provider: "seedance-2-mini", duration: 4 }
    expect(await post(url, clip)).toEqual(refusal(NO_SIZE_SETTING))
    expect(await post(url, { ...clip, resolution: "480p" })).toEqual(refusal(NO_SIZE_SETTING))
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it.each([OBJECT, CREATURE])("%s: the length is a setting there, so the one the clip renders is judged", async (url) => {
    expect(await post(url, { provider: "seedance-2-mini", duration: 8, resolution: "480p" })).toEqual(refusal(TOO_LONG))
    // None named: the 8 s the model renders.
    expect(await post(url, { provider: "seedance-2-mini", resolution: "480p" })).toEqual(refusal(TOO_LONG))
  })

  it("a Location motion clip on Seedance 2 is the 8 s the model renders, whatever length and size the body names", async () => {
    expect(await post(LOCATION, { provider: "seedance-2" })).toEqual(refusal(TOO_LONG))
    expect(await post(LOCATION, { provider: "seedance-2", resolution: "480p", duration: 4 })).toEqual(refusal(TOO_LONG))
  })

  it("where the operator allows 8 s, that clip is still 720p, above the model's lowest", async () => {
    h.limits = { enabled: true, maxSeconds: 8 }
    const message = "On free credits Seedance 2 runs at 480p only, and this clip has no resolution setting. Upgrade or buy credits to use it."
    expect(await post(LOCATION, { provider: "seedance-2" })).toEqual(refusal(message))
    expect(await post(LOCATION, { provider: "seedance-2", resolution: "480p" })).toEqual(refusal(message))
  })

  it("a Character motion clip reads no length or size from the body either", async () => {
    // 6 s allowed, and the 5 s clip Wan 2.6 renders is inside it: a body's own 10 s is not judged.
    h.limits = { enabled: true, maxSeconds: 6 }
    const plain = await post(CHARACTER, { provider: "wan-i2v" })
    expect(await post(CHARACTER, { provider: "wan-i2v", duration: 10, resolution: "1080p" })).toEqual(plain)
  })

  it("a clip that renders within the limits runs, and so does any clip once the account has paid", async () => {
    // Hailuo 02 Pro: one 5 s clip, at the one size it has.
    h.limits = { enabled: true, maxSeconds: 6 }
    expect(await post(OBJECT, { provider: "minimax" })).toEqual({ status: 200, body: { jobId: "job-1" } })

    h.limits = { enabled: true, maxSeconds: 4 }
    h.tables.set("transactions", { count: 1, error: null })
    expect(await post(OBJECT, { provider: "seedance-2-mini", duration: 4 })).toEqual({ status: 200, body: { jobId: "job-1" } })
    expect(videoQueue.add).toHaveBeenCalledTimes(2)
  })
})
