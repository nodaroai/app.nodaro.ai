// @test-watches backend/src/**/*.ts
/**
 * What the admin trends routes serve where provider details are hidden
 * (lib/trends/served-failure-text.ts).
 *
 * What must hold:
 *  - off (unset, blank, false, 0): an answer leaves byte for byte as it came,
 *    and the rule answers the very value it was given;
 *  - hidden: every sentence an answer carries, at any depth (a draft's step
 *    failures, a run's failure text, an engine answer passed on, a list of
 *    issues), names no provider; every other field (a prompt, a name, a link)
 *    is served as it is, and nothing given is changed;
 *  - no admin trends route is registered outside the scope the hook is
 *    registered in, and it is registered there before any route.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("../../../../lib/supabase.js", () => ({ supabase: {} }))

const { failureTextShownDeep, serveTrendFailureTextWithoutProviderNames } = await import("../served-failure-text.js")

const OFF = [undefined, "", "false", "0"] as const

afterEach(() => {
  vi.unstubAllEnvs()
})

/** A draft as the admin trends routes serve it, with every kind of stored step failure. */
const draft = () => ({
  data: {
    trend: { id: "t1", slug: "kie-dance", name: { en: "The KIE dance" } },
    draft: {
      trendPrompt: "a dancer in front of a Replicate sign",
      source: { videoUrl: "https://tempfile.aiquickdraw.com/src.mp4" },
      faceMask: {
        variantJobs: [
          { jobId: "v1", emptySlots: ["dog"], error: { message: "The person mask failed: KIE task 7f3 failed.", at: "2026-12-01T00:00:00Z" } },
          { jobId: "v2", emptySlots: ["cat"] },
        ],
      },
      upscaleJobs: [{ jobId: "u1", error: { code: "media_unreadable", message: "Replicate prediction failed", at: "2026-12-01T00:00:00Z" } }],
    },
    sourceCrop: { aspect: "16:9", error: { code: "crop_failed", message: "fetch tempfile.aiquickdraw.com/x.mp4 failed" } },
    blockers: [{ code: "preview_clip_missing", message: "The clip could not be cut: KIE.ai answered 500." }],
    runs: [{ jobId: "r1", errorMessage: "KIE is slow to answer", issues: [{ path: ["slots"], message: "Replicate refused the input" }] }],
  },
})

describe("the rule, applied at every depth", () => {
  it.each(OFF)("HIDE_PROVIDER_DETAILS=%s: the very value it was given", (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    const body = draft()
    const before = JSON.stringify(body)
    expect(failureTextShownDeep(body)).toBe(body)
    expect(JSON.stringify(body)).toBe(before)
  })

  it("hidden: every sentence names no provider; every other field, and what it was given, as it was", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const body = draft()
    const before = JSON.stringify(body)
    const shown = failureTextShownDeep(body)
    expect(shown).toStrictEqual({
      data: {
        ...body.data,
        draft: {
          ...body.data.draft,
          faceMask: {
            variantJobs: [
              { jobId: "v1", emptySlots: ["dog"], error: { message: "The person mask failed: The provider task 7f3 failed.", at: "2026-12-01T00:00:00Z" } },
              body.data.draft.faceMask.variantJobs[1],
            ],
          },
          upscaleJobs: [{ jobId: "u1", error: { code: "media_unreadable", message: "The provider prediction failed", at: "2026-12-01T00:00:00Z" } }],
        },
        sourceCrop: { aspect: "16:9", error: { code: "crop_failed", message: "fetch the provider/x.mp4 failed" } },
        blockers: [{ code: "preview_clip_missing", message: "The clip could not be cut: The provider answered 500." }],
        runs: [{ jobId: "r1", errorMessage: "The provider is slow to answer", issues: [{ path: ["slots"], message: "The provider refused the input" }] }],
      },
    })
    // What is not a sentence is served as it is: a name, a prompt, a link.
    expect(shown.data.trend).toBe(body.data.trend)
    expect(shown.data.draft.trendPrompt).toBe("a dancer in front of a Replicate sign")
    expect(shown.data.draft.source).toBe(body.data.draft.source)
    // Untouched branches are the same objects; nothing given was changed.
    expect(shown.data.draft.faceMask.variantJobs[1]).toBe(body.data.draft.faceMask.variantJobs[1])
    expect(JSON.stringify(body)).toBe(before)
  })

  it("hidden: a run's typed details are served as typed (the next run copies them); a failure's details are not", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const run = {
      jobId: "r1",
      slots: [{ key: "lead", images: [] }],
      details: "Replicate her moves exactly",
      error: { code: "failed", message: "KIE task failed", details: "Replicate said no" },
    }
    const body = { data: [run], reasons: [{ code: "engine_refused", details: "fal.ai refused it" }] }
    const shown = failureTextShownDeep(body)
    expect(shown).toStrictEqual({
      data: [{ ...run, error: { code: "failed", message: "The provider task failed", details: "The provider said no" } }],
      reasons: [{ code: "engine_refused", details: "The provider refused it" }],
    })
    expect(Object.keys(shown.data[0]!)).toEqual(["jobId", "slots", "details", "error"])
    expect(shown.data[0]!.slots).toBe(run.slots)
  })

  it("hidden: an answer that names no provider is the very value it was given", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const body = { data: [{ jobId: "r1", error: { code: "failed", message: "This run didn't finish." } }], at: 3, on: true, none: null }
    expect(failureTextShownDeep(body)).toBe(body)
  })
})

/** A scope served through the hook, its routes answering what each test sets. */
async function scope(answer: { status: number; type: string; body: string }): Promise<FastifyInstance> {
  const app = Fastify()
  await app.register(async (trends) => {
    serveTrendFailureTextWithoutProviderNames(trends)
    trends.get("/v1/admin/trends/x", async (_req, reply) => reply.status(answer.status).type(answer.type).send(answer.body))
  })
  // A route outside the scope never serves through it.
  app.get("/v1/admin/other", async (_req, reply) => reply.type("application/json").send(answer.body))
  await app.ready()
  return app
}

/** Spaced as no serializer writes it, so an answer parsed and written again would show. */
const SPACED = '{ "data": { "draft": { "upscaleJobs": [ { "error": { "code": "x", "message": "Replicate prediction failed" } } ] }, "videoUrl": "https://tempfile.aiquickdraw.com/a.mp4" } }'

describe("the hook", () => {
  it.each(OFF)("HIDE_PROVIDER_DETAILS=%s: the answer leaves byte for byte as it came", async (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    const app = await scope({ status: 200, type: "application/json; charset=utf-8", body: SPACED })
    const res = await app.inject({ method: "GET", url: "/v1/admin/trends/x" })
    expect(res.body).toBe(SPACED)
    expect(Number(res.headers["content-length"])).toBe(Buffer.byteLength(SPACED))
    await app.close()
  })

  it("hidden: the answer's sentences name no provider, its length counted again, its links kept", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const app = await scope({ status: 200, type: "application/json; charset=utf-8", body: SPACED })
    const res = await app.inject({ method: "GET", url: "/v1/admin/trends/x" })
    expect(res.json()).toStrictEqual({
      data: { draft: { upscaleJobs: [{ error: { code: "x", message: "The provider prediction failed" } }] }, videoUrl: "https://tempfile.aiquickdraw.com/a.mp4" },
    })
    expect(Number(res.headers["content-length"])).toBe(Buffer.byteLength(res.body))
    // Outside the scope: as it came.
    expect((await app.inject({ method: "GET", url: "/v1/admin/other" })).body).toBe(SPACED)
    await app.close()
  })

  it("hidden: a refusal's nested sentences too", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const body = JSON.stringify({ error: { code: "publish_blocked", reasons: [{ code: "preview_clip_missing", message: "KIE task failed" }] } })
    const app = await scope({ status: 409, type: "application/json; charset=utf-8", body })
    const res = await app.inject({ method: "GET", url: "/v1/admin/trends/x" })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toStrictEqual({ error: { code: "publish_blocked", reasons: [{ code: "preview_clip_missing", message: "The provider task failed" }] } })
    await app.close()
  })

  it("hidden: an answer that is not JSON, or names no provider, leaves as it came", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const text = await scope({ status: 200, type: "text/plain; charset=utf-8", body: '{ "message": "KIE failed" }' })
    expect((await text.inject({ method: "GET", url: "/v1/admin/trends/x" })).body).toBe('{ "message": "KIE failed" }')
    await text.close()
    const clean = '{ "data": { "message": "This run didn\'t finish." } }'
    const plain = await scope({ status: 200, type: "application/json", body: clean })
    expect((await plain.inject({ method: "GET", url: "/v1/admin/trends/x" })).body).toBe(clean)
    await plain.close()
  })
})

// ── no admin trends route outside the hook's scope ─────────────────────────

const HERE = fileURLToPath(new URL(".", import.meta.url))
const SRC = resolve(HERE, "../../../..")
const PLUGIN_FILE = join(SRC, "ee/routes/admin-trends.ts")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sourceFiles(path)
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : []
  })
}

/** Every admin trends route a source file declares: `METHOD /v1/admin/trends…`. */
function declaredRoutes(): Map<string, string> {
  const declared = new Map<string, string>()
  const ROUTE = /\.(get|post|put|patch|delete)\(\s*["'`](\/v1\/admin\/trends[^"'`]*)["'`]/g
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, "utf8")
    for (const match of text.matchAll(ROUTE)) declared.set(`${match[1]!.toUpperCase()} ${match[2]}`, relative(SRC, file))
  }
  return declared
}

describe("the admin trends routes' scope", () => {
  it("registers the hook before any route", () => {
    const text = readFileSync(PLUGIN_FILE, "utf8")
    const start = text.indexOf("export async function adminTrendsRoutes(app: FastifyInstance) {")
    expect(start, "adminTrendsRoutes is where admin-trends.ts says").toBeGreaterThan(-1)
    const firstStatement = text
      .slice(start)
      .split("\n")
      .slice(1)
      .map((line) => line.trim())
      .find((line) => line !== "" && !line.startsWith("//"))
    expect(firstStatement).toBe("serveTrendFailureTextWithoutProviderNames(app)")
  })

  it("holds every admin trends route any source file declares", async () => {
    const declared = declaredRoutes()
    // The scan finds them: every file that serves a part of the trend builder.
    expect(declared.size).toBeGreaterThan(30)
    const { adminTrendsRoutes } = await import("../../../routes/admin-trends.js")
    const registered = new Set<string>()
    const app = Fastify()
    app.addHook("onRoute", (route) => {
      for (const method of [route.method].flat()) registered.add(`${method} ${route.url}`)
    })
    await app.register(adminTrendsRoutes)
    await app.ready()
    await app.close()
    const outside = [...declared].filter(([route]) => !registered.has(route)).map(([route, file]) => `${route} (${file})`)
    expect(outside, "register it from a register*Routes function adminTrendsRoutes calls, so it serves through the hook").toEqual([])
  })
})
