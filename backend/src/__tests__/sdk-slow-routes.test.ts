// @test-watches backend/src/routes/** backend/src/ee/routes/** backend/src/nodes/** frontend/src/nodes/** packages/client/src/route-time-limits.ts docs/sdk-reference.md
/**
 * The SDK's list of slow routes (`packages/client/src/route-time-limits.ts`)
 * against the routes this server marks slow (`config: { slowRoute: true }`,
 * lib/slow-route.ts), on the whole app as `buildApp()` registers it.
 *
 *  - Every route the server marks slow is on the SDK's list, and every entry
 *    of the list is a route the server registers and marks (or one of the few
 *    listed below with why it is not marked here).
 *  - A route file that calls something that can keep a request waiting past a
 *    minute (a model, a media probe or download, ffmpeg, a slot wait) marks at
 *    least one of its routes slow, or says here why it answers fast anyway. A
 *    new slow route therefore cannot be missed: it fails here until it is
 *    marked, and then until the SDK lists it.
 *  - `nodes.run(type)` gets the slow limit exactly for the node types whose
 *    run route is marked.
 */
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest"
import type { FastifyInstance } from "fastify"
import { NODE_RUN_ROUTES, nodeRunRoute } from "@nodaro/shared/nodes"
import {
  HOSTED_SLOW_ROUTES,
  SLOW_ROUTES,
  SLOW_ROUTE_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  routeTimeLimitMs,
} from "../../../packages/client/src/route-time-limits.js"

const SRC = join(__dirname, "..")

/**
 * Slow routes the SDK lists that this server does not mark yet, each with why.
 * Only shrinks: an entry whose route becomes marked fails the test below.
 */
const LISTED_NOT_MARKED: Readonly<Record<string, string>> = {}

/** Route files that call a slow-looking helper and still answer fast, each with why. */
const FAST_DESPITE_SLOW_CALLS: Readonly<Record<string, string>> = {
  "ee/routes/admin-repeat-infringers.ts": "its measure* calls are date arithmetic, no I/O",
  "routes/download.ts": "streams the file: its answer starts at once",
  "routes/image-proxy.ts": "streams the image: its answer starts with the first byte",
  "routes/image-sizes.ts": "header reads held to one deadline for the whole request (IMAGE_SIZES_DEADLINE_MS, about 5 s), far inside the default limit; its own test holds the deadline",
  "routes/webhook-output.ts": "one send held to 30 s",
  "routes/mask-erase.ts": "internal only: the workflow engine calls it, never the SDK",
  "routes/mask-outline.ts": "internal only: the workflow engine calls it, never the SDK",
  "routes/video-face-mesh.ts": "internal only: the workflow engine calls it, never the SDK",
  "routes/video-scene-cuts.ts": "internal only: the workflow engine calls it, never the SDK",
}

/**
 * Routes that answer fast in a file whose other routes wait, each with why.
 * Every route of a file with a slow call is marked, listed here, or its whole
 * file is in FAST_DESPITE_SLOW_CALLS.
 */
const FAST_ROUTES_IN_SLOW_FILES: Readonly<Record<string, string>> = {
  "POST /v1/ai-writer/generate-stream": "the editor's SSE stream: the SDK does not call it, and its keepalives hold it open once its slot is taken",
  "POST /v1/llm-chat/generate-stream": "the editor's SSE stream: the SDK does not call it, and its keepalives hold it open once its slot is taken",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/accept_match_cut_break": "a flag flip on the shot, no model call",
  "POST /v1/suno/generate": "queues a job and answers with its id; the job does the work",
  "POST /v1/suno/cover": "queues a job and answers with its id; the job does the work",
  "POST /v1/suno/extend": "queues a job and answers with its id; the job does the work",
  "POST /v1/suno/lyrics": "queues a job and answers with its id; the job does the work",
  "POST /v1/suno/separate": "queues a job and answers with its id; the job does the work",
  "POST /v1/suno/music-video": "queues a job and answers with its id; the job does the work",
  "POST /v1/suno/mashup": "queues a job and answers with its id; the job does the work",
  "POST /v1/suno/replace-section": "queues a job and answers with its id; the job does the work",
  "POST /v1/suno/convert-wav": "queues a job and answers with its id; the job does the work",
  "POST /v1/suno/upload-extend": "queues a job and answers with its id; the job does the work",
  "GET /v1/suno/voice/validate-info": "one status call to the provider",
  "GET /v1/suno/voice/record-info": "one status call to the provider",
  "POST /v1/suno/voice/regenerate": "one status call to the provider",
}

/**
 * A call that can keep a request waiting past a minute: a model call, the
 * socket extension a long answer needs, a slot wait, a media probe, ffmpeg, a
 * download or outside fetch, a measure before a charge, a use case's input
 * reads.
 */
const SLOW_CALL =
  /\b(llmComplete\w*|llmStream\w*|callLLM|streamAnalysis|extendSocketTimeout|holdRouteForWork|laneGuard|withConcurrencySlot|acquireFfmpegSlot|probe[A-Z]\w*|runFfmpeg\w*|runFfprobe\w*|runYtDlp\w*|downloadFile\w*|downloadTo\w*|safeFetch\w*|measure[A-Z]\w*|prepareUseCase)\s*\(|\(await import\([^)]*\)\)\s*\.(run[A-Z]\w*)\s*\(/

const h = vi.hoisted(() => {
  const routes: Array<{ key: string; file: string; slow: boolean }> = []
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(() => {}, {
      get(_t, prop) {
        if (prop === "then") return (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok)
        if (prop === "single" || prop === "maybeSingle") return async () => ({ data: null, error: null })
        return () => proxy
      },
    })
    return proxy
  }
  return {
    routes,
    supabase: { from: () => chain(), rpc: () => chain(), auth: { getUser: async () => ({ data: { user: null }, error: null }) } },
  }
})

vi.mock("@/lib/overlay/load.js", () => ({ loadOverlay: async () => ({ loaded: null }) }))
vi.mock("@/lib/supabase.js", () => ({ supabase: h.supabase }))
vi.mock("fastify", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fastify")>()
  const make = ((...args: unknown[]) => {
    const app = (actual.default as unknown as (...a: unknown[]) => FastifyInstance)(...args)
    app.addHook("onRoute", (r) => {
      // The file that registered the route: the first frame under backend/src outside the tests.
      const frames = (new Error().stack ?? "").split("\n")
      const file = frames
        .map((line) => /\/backend\/src\/([^:)]+\.ts)/.exec(line)?.[1])
        .find((f) => f !== undefined && !f.includes("__tests__")) ?? "?"
      for (const m of Array.isArray(r.method) ? r.method : [r.method]) {
        if (m === "HEAD" || m === "OPTIONS") continue
        h.routes.push({ key: `${m} ${r.url}`, file, slow: r.config?.slowRoute === true })
      }
    })
    return app
  }) as unknown as typeof actual.default
  return { ...actual, default: make }
})

let app: FastifyInstance

beforeAll(async () => {
  const { buildApp } = await import("@/app.js")
  app = await buildApp()
  await app.ready()
}, 120_000)

afterAll(async () => {
  await app?.close()
})

const registered = () => new Set(h.routes.map((r) => r.key))
const marked = () => new Set(h.routes.filter((r) => r.slow).map((r) => r.key))

describe("the SDK's slow routes", () => {
  it("wait longer than the default", () => {
    expect(SLOW_ROUTE_TIMEOUT_MS).toBeGreaterThan(DEFAULT_TIMEOUT_MS)
  })

  it("list every route this server marks slow", () => {
    const missing = [...marked()].filter((k) => !SLOW_ROUTES.includes(k)).sort()
    expect(missing, "marked slow on the server but missing from SLOW_ROUTES (packages/client/src/route-time-limits.ts)").toEqual([])
  })

  it("list only routes this server registers and marks", () => {
    const routes = registered()
    const slow = marked()
    const unregistered = SLOW_ROUTES.filter((k) => !routes.has(k))
    expect(unregistered, "in SLOW_ROUTES but not a route of this server").toEqual([])
    const unmarked = SLOW_ROUTES.filter((k) => !slow.has(k) && !(k in LISTED_NOT_MARKED))
    expect(unmarked, "in SLOW_ROUTES but the route is not marked `config: { slowRoute: true }`").toEqual([])
    const nowMarked = Object.keys(LISTED_NOT_MARKED).filter((k) => slow.has(k))
    expect(nowMarked, "marked now: drop them from LISTED_NOT_MARKED").toEqual([])
  })

  it("keep the hosted list to routes this server does not serve", () => {
    const routes = registered()
    expect(HOSTED_SLOW_ROUTES.filter((k) => routes.has(k))).toEqual([])
    expect(HOSTED_SLOW_ROUTES.filter((k) => SLOW_ROUTES.includes(k))).toEqual([])
  })
})

describe("the lists' shape and the public docs", () => {
  /** A route key as the lookup reads it: a method, then `/v1/…` segments, each a literal or a `:param`. */
  const ROUTE_KEY = /^(GET|POST|PUT|PATCH|DELETE) \/v1(\/(?:[a-z0-9][a-z0-9._-]*|:[A-Za-z][A-Za-z0-9_]*))+$/

  it("every entry of both lists is a well-formed route key, listed once", () => {
    const all = [...SLOW_ROUTES, ...HOSTED_SLOW_ROUTES]
    expect(all.filter((k) => !ROUTE_KEY.test(k)), "not METHOD /v1/segment/:param").toEqual([])
    expect(all.filter((k, i) => all.indexOf(k) !== i), "listed twice").toEqual([])
  })

  it("the shape check refuses a malformed key (control)", () => {
    for (const bad of ["POST v1/x", "post /v1/x", "POST /v1/x/", "POST /v1//x", "POST /v1/x y", "POST /v1/:"]) expect(ROUTE_KEY.test(bad), bad).toBe(false)
    expect(ROUTE_KEY.test("GET /v1/studio/productions/:id/export-plan")).toBe(true)
  })

  it("docs/sdk-reference.md lists exactly the SDK's slow routes, in its order, at its limit", () => {
    const docs = readFileSync(join(SRC, "..", "..", "docs", "sdk-reference.md"), "utf8")
    const head = "| Route | Default limit |\n|-------|---------------|\n"
    const start = docs.indexOf(head)
    expect(start, "the slow-route table").toBeGreaterThan(-1)
    const rows = docs.slice(start + head.length).split("\n")
    const table = rows.slice(0, rows.findIndex((r) => !r.startsWith("|")))
    const limit = `${SLOW_ROUTE_TIMEOUT_MS / 1000} s`
    expect(table).toEqual([...SLOW_ROUTES, ...HOSTED_SLOW_ROUTES].map((k) => `| \`${k}\` | ${limit} |`))
  })
})

describe("a route file that can keep a request waiting", () => {
  it("marks every one of its routes slow, or says why that route (or the whole file) answers fast", () => {
    const files = [...new Set(h.routes.map((r) => r.file))].filter((f) => f !== "?").sort()
    const unmarked: string[] = []
    const callers = new Set<string>()
    for (const file of files) {
      // A node unit's route registers its quote.ts chain as its preHandlers: a wait in there is the route's.
      const unitQuote = /^nodes\/[^/]+\/route(\.ee)?\.ts$/.test(file) ? join(SRC, dirname(file), "quote.ts") : undefined
      const source = readFileSync(join(SRC, file), "utf8") + (unitQuote && existsSync(unitQuote) ? `\n${readFileSync(unitQuote, "utf8")}` : "")
      const call = SLOW_CALL.exec(source)
      if (!call) continue
      callers.add(file)
      if (file in FAST_DESPITE_SLOW_CALLS) continue
      for (const route of h.routes.filter((r) => r.file === file && !r.slow)) {
        if (!(route.key in FAST_ROUTES_IN_SLOW_FILES)) unmarked.push(`${route.key} in ${file} (${call[1] ?? call[2]})`)
      }
    }
    expect(unmarked, "mark the route that waits `config: { slowRoute: true }` (lib/slow-route.ts) and add it to the SDK's SLOW_ROUTES, or list it in FAST_ROUTES_IN_SLOW_FILES (or its file in FAST_DESPITE_SLOW_CALLS) with why").toEqual([])
    const slowFiles = new Set(h.routes.filter((r) => r.slow).map((r) => r.file))
    const staleFiles = Object.keys(FAST_DESPITE_SLOW_CALLS).filter((f) => !callers.has(f) || slowFiles.has(f))
    expect(staleFiles, "no longer needed in FAST_DESPITE_SLOW_CALLS (a file with a marked route lists its fast routes in FAST_ROUTES_IN_SLOW_FILES)").toEqual([])
    const byKey = new Map(h.routes.map((r) => [r.key, r]))
    const staleRoutes = Object.keys(FAST_ROUTES_IN_SLOW_FILES).filter((k) => {
      const route = byKey.get(k)
      return route === undefined || route.slow || !callers.has(route.file)
    })
    expect(staleRoutes, "no longer needed in FAST_ROUTES_IN_SLOW_FILES").toEqual([])
  })

  it("the slow-call pattern reads a dynamic import's run and a yt-dlp run (control)", () => {
    expect(SLOW_CALL.test('(await import("../ee/pipelines/llms/helpers/audit-prompt.js"))\n        .runAuditPrompt(args)')).toBe(true)
    expect(SLOW_CALL.test("await runYtDlpOptions(url, options)")).toBe(true)
    expect(SLOW_CALL.test("const budget = holdRouteForWork(req, reply)")).toBe(true)
    expect(SLOW_CALL.test("const x = await import(\"./a.js\")")).toBe(false)
  })
})

describe("nodes.run(type)", () => {
  it("waits the slow limit exactly for the types whose run route is slow", () => {
    const slow = new Set([...marked(), ...Object.keys(LISTED_NOT_MARKED), ...HOSTED_SLOW_ROUTES])
    // Every type with a listed route, and every one-segment route (`/v1/<type>`).
    const types = new Set([
      ...Object.keys(NODE_RUN_ROUTES),
      ...[...registered()].map((k) => /^POST \/v1\/([a-z0-9-]+)$/.exec(k)?.[1]).filter((t): t is string => t !== undefined),
    ])
    const wrong: string[] = []
    let slowTypes = 0
    for (const type of types) {
      const route = nodeRunRoute(type)
      if (!route) continue
      const expected = slow.has(`POST ${route}`) ? SLOW_ROUTE_TIMEOUT_MS : undefined
      if (expected) slowTypes++
      if (routeTimeLimitMs("POST", route) !== expected) wrong.push(`${type} → ${route}`)
    }
    expect(wrong).toEqual([])
    expect(slowTypes).toBeGreaterThan(30)
  })
})
