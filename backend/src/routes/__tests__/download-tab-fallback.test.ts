/**
 * `GET /v1/download?original=1&open=1` — a Download the app opened in a new tab
 * never ends on an error body (decided 2026-12-24): a failure that is not a
 * refusal (the rate limit, a file that could not be fetched, a server error)
 * sends the tab to the address asked for, once it passes the same gates as
 * ever (our storage's allowlist, the content restrictions) and no kept original
 * beside it is restricted. A restricted file (the original included) and an
 * address off our storage stay refused, with `open=1` too, and a request
 * without `open=1` keeps every status and body it had. The file the route
 * writes itself carries the app's CORS answer, as its other answers do.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import rateLimit from "@fastify/rate-limit"
import cors from "@fastify/cors"

const m = vi.hoisted(() => ({
  target: undefined as string | undefined,
  restricted: new Set<string>(),
  targetThrows: false,
}))

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", R2_PUBLIC_URL: "https://cdn.test", R2_PUBLIC_FALLBACK_DOMAIN: "" },
}))
vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})
vi.mock("@/lib/safe-fetch.js", () => ({ safeFetch: vi.fn(), isPrivateOrReservedIP: vi.fn(() => false) }))
vi.mock("@/lib/content-restrictions.js", async () => {
  // The sibling keys come from the real key arithmetic; only the restricted set is the test's.
  const { keptOriginalKeysOf } = await import("@/lib/video-original-keys.js")
  return {
    isRestrictedAddress: vi.fn(async (url: string) => m.restricted.has(url)),
    isKeptOriginalBesideRestricted: vi.fn(async (url: string) =>
      keptOriginalKeysOf(new URL(url).pathname.slice(1)).some((key) => m.restricted.has(`https://cdn.test/${key}`)),
    ),
  }
})
vi.mock("@/lib/video-download-original.js", () => ({
  videoDownloadTargetOf: vi.fn(async (url: string) => {
    if (m.targetThrows) throw new Error("job read failed")
    const served = m.target ?? url
    return { url: served, isOriginal: /\/videos\/[^/]+-master\.[a-z0-9]+$/.test(served) }
  }),
}))

import { DOWNLOAD_RATE_LIMIT, downloadRoutes } from "../download.js"
import { safeFetch } from "../../lib/safe-fetch.js"
import { videoDownloadTargetOf } from "../../lib/video-download-original.js"

const JOB = "00000000-0000-4000-8000-0000000000aa"
const PREVIEW = `https://cdn.test/videos/${JOB}.mp4`
const ORIGINAL = `https://cdn.test/videos/${JOB}-master.mov`
const ALLOWED_ORIGIN = "https://studio.test"
/** The preview's address as a caller may spell it: the URL parser reads it as PREVIEW. */
const PREVIEW_UNNORMALIZED = `https://CDN.TEST/videos/${JOB}.mp4`

function upstream(contentType: string, text: string, status = 200): Response {
  const bytes = new TextEncoder().encode(text)
  return {
    ok: status >= 200 && status < 300,
    status,
    url: "",
    headers: new Headers({ "content-type": contentType, "content-length": String(bytes.length) }),
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    }),
  } as unknown as Response
}

/**
 * The route as app.ts serves it: the app's CORS rule (a delegator: an allowed
 * origin reflected with credentials, any other none), and the platform's
 * limiter with app.ts's own refusal body (a plain object it throws, not an Error).
 */
async function appLikeApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  await app.register(cors, {
    delegator: async (req: FastifyRequest) => {
      const base = { credentials: true, methods: ["GET", "POST", "OPTIONS"] }
      const origin = req.headers.origin
      if (!origin) return { ...base, origin: true }
      return { ...base, origin: origin === ALLOWED_ORIGIN }
    },
  })
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_req, context) => ({
      statusCode: 429,
      error: { code: "rate_limit_exceeded", message: `Too many requests. Retry in ${Math.ceil(context.ttl / 1000)}s.` },
    }),
  })
  await app.register(async (instance) => {
    await downloadRoutes(instance)
  })
  await app.ready()
  return app
}

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  m.target = undefined
  m.restricted = new Set()
  m.targetThrows = false
  app = await appLikeApp()
})

afterEach(async () => {
  await app.close()
})

const get = (address: string, query: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url: `/v1/download?url=${encodeURIComponent(address)}${query}`, headers })

/**
 * Uses up the caller's allowance of `original=1` requests (each one a redirect:
 * no original, `open=1`), then forgets the lookups those made.
 */
async function exhaustLimit(): Promise<void> {
  for (let i = 0; i < DOWNLOAD_RATE_LIMIT.max; i++) {
    const res = await get(PREVIEW, "&original=1&open=1")
    expect(res.statusCode).toBe(302)
  }
  vi.mocked(videoDownloadTargetOf).mockClear()
  vi.mocked(safeFetch).mockClear()
}

describe("GET /v1/download with open=1: past the rate limit", () => {
  it("sends the tab to the address asked for, uncached, and never fetches or looks up its original", async () => {
    await exhaustLimit()
    m.target = ORIGINAL
    const res = await get(PREVIEW, "&original=1&open=1")
    expect(res.statusCode).toBe(302)
    expect(res.headers.location).toBe(PREVIEW)
    expect(res.headers["cache-control"]).toBe("private, no-store")
    expect(vi.mocked(safeFetch)).not.toHaveBeenCalled()
    expect(vi.mocked(videoDownloadTargetOf)).not.toHaveBeenCalled()
  })

  it("a restricted original beside an unrestricted preview stays refused: 429, never its preview", async () => {
    await exhaustLimit()
    for (const ext of ["mov", "mp4", "webm", "mkv"]) {
      m.restricted = new Set([`https://cdn.test/videos/${JOB}-master.${ext}`])
      const res = await get(PREVIEW, "&original=1&open=1")
      expect(res.statusCode).toBe(429)
      expect(res.headers.location).toBeUndefined()
    }
    expect(vi.mocked(videoDownloadTargetOf)).not.toHaveBeenCalled()
  })

  it("keeps the original limited: an address that is itself an original is pointed at storage, never streamed", async () => {
    await exhaustLimit()
    const res = await get(ORIGINAL, "&original=1&open=1")
    expect(res.statusCode).toBe(302)
    expect(res.headers.location).toBe(ORIGINAL)
    expect(vi.mocked(safeFetch)).not.toHaveBeenCalled()
  })

  it("without open=1 the limiter's 429 is the answer it always was", async () => {
    await exhaustLimit()
    const res = await get(PREVIEW, "&original=1")
    expect(res.statusCode).toBe(429)
    expect(res.headers["cache-control"]).toBe("private, no-store")
    expect(res.headers.location).toBeUndefined()
  })

  it("a 429 to an allowed origin can be read by its page: allow-origin, and Retry-After exposed with the wait in seconds", async () => {
    await exhaustLimit()
    const res = await get(PREVIEW, "&original=1", { origin: ALLOWED_ORIGIN })
    expect(res.statusCode).toBe(429)
    expect(res.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN)
    expect(res.headers["access-control-allow-credentials"]).toBe("true")
    const exposed = String(res.headers["access-control-expose-headers"]).split(",").map((n) => n.trim().toLowerCase())
    expect(exposed).toEqual(["retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset"])
    const wait = Number(res.headers["retry-after"])
    expect(Number.isInteger(wait)).toBe(true)
    expect(wait).toBeGreaterThan(0)
    expect(wait).toBeLessThanOrEqual(60)
    expect(res.json().error.code).toBe("rate_limit_exceeded")
  })

  it("a 429 to an origin the app does not allow carries no allow-origin and exposes nothing", async () => {
    await exhaustLimit()
    const res = await get(PREVIEW, "&original=1", { origin: "https://elsewhere.test" })
    expect(res.statusCode).toBe(429)
    expect(res.headers["access-control-allow-origin"]).toBeUndefined()
    expect(res.headers["access-control-expose-headers"]).toBeUndefined()
  })

  it("a file answer to an allowed origin is as before, with the wait headers exposed; a refused origin's exposes nothing", async () => {
    m.target = ORIGINAL
    vi.mocked(safeFetch).mockResolvedValue(upstream("video/quicktime", "original-bytes"))
    const res = await get(PREVIEW, "&original=1", { origin: ALLOWED_ORIGIN })
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe("original-bytes")
    expect(res.headers["content-type"]).toBe("video/quicktime")
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="${JOB}-original.mov"`)
    expect(res.headers["cache-control"]).toBe("private, no-store")
    expect(res.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN)
    expect(res.headers["access-control-expose-headers"]).toBe("Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset")
    vi.mocked(safeFetch).mockResolvedValue(upstream("video/quicktime", "original-bytes"))
    const refused = await get(PREVIEW, "&original=1", { origin: "https://elsewhere.test" })
    expect(refused.headers["access-control-allow-origin"]).toBeUndefined()
    expect(refused.headers["access-control-expose-headers"]).toBeUndefined()
  })

  it("a restricted address stays refused: 429, never a redirect", async () => {
    await exhaustLimit()
    m.restricted = new Set([PREVIEW])
    const res = await get(PREVIEW, "&original=1&open=1")
    expect(res.statusCode).toBe(429)
    expect(res.headers.location).toBeUndefined()
  })

  it("an address off our storage stays refused: 429, never a redirect (no open redirect)", async () => {
    await exhaustLimit()
    for (const address of ["https://evil.test/videos/a.mp4", "https://cdn.test.evil.test/videos/a.mp4"]) {
      const res = await get(address, "&original=1&open=1")
      expect(res.statusCode).toBe(429)
      expect(res.headers.location).toBeUndefined()
    }
  })

  it("a mode value other than 1 is no tab Download: 429", async () => {
    await exhaustLimit()
    const res = await get(PREVIEW, "&original=yes&open=1")
    expect(res.statusCode).toBe(429)
    expect(res.headers.location).toBeUndefined()
  })
})

describe("GET /v1/download with open=1: a file that cannot be fetched", () => {
  it("an original, then the address asked for, that both fail to fetch: 302 to the address asked for; 502 without open=1", async () => {
    m.target = ORIGINAL
    for (const [query, status] of [["&original=1&open=1", 302], ["&original=1", 502]] as const) {
      vi.mocked(safeFetch).mockReset()
      vi.mocked(safeFetch).mockRejectedValueOnce(new Error("connect ECONNRESET")).mockRejectedValueOnce(new Error("connect ECONNRESET"))
      const res = await get(PREVIEW, query)
      expect(res.statusCode).toBe(status)
      if (status === 302) expect(res.headers.location).toBe(PREVIEW)
      else expect(res.json()).toEqual({ error: { code: "proxy_error", message: "Failed to fetch upstream file" } })
    }
  })

  it("an original storage refuses (403): 302 to the address asked for; 502 without open=1", async () => {
    m.target = ORIGINAL
    for (const [query, status] of [["&original=1&open=1", 302], ["&original=1", 502]] as const) {
      vi.mocked(safeFetch).mockReset()
      vi.mocked(safeFetch).mockResolvedValueOnce(upstream("application/xml", "denied", 403))
      const res = await get(PREVIEW, query)
      expect(res.statusCode).toBe(status)
      if (status === 302) expect(res.headers.location).toBe(PREVIEW)
      else expect(res.json().error.code).toBe("proxy_error")
    }
  })

  it("the address asked for failing after its original was missing: 302 to it; 502 without open=1", async () => {
    m.target = ORIGINAL
    for (const [query, status] of [["&original=1&open=1", 302], ["&original=1", 502]] as const) {
      vi.mocked(safeFetch).mockReset()
      vi.mocked(safeFetch).mockResolvedValueOnce(upstream("application/xml", "gone", 404)).mockResolvedValueOnce(upstream("application/xml", "down", 503))
      const res = await get(PREVIEW, query)
      expect(res.statusCode).toBe(status)
      if (status === 302) expect(res.headers.location).toBe(PREVIEW)
      else expect(res.json().error.message).toBe("Upstream returned 503")
    }
  })

  it("an address that is itself an original whose fetch fails: 302 to it; 502 without open=1", async () => {
    for (const [query, status] of [["&original=1&open=1", 302], ["&original=1", 502]] as const) {
      vi.mocked(safeFetch).mockReset()
      vi.mocked(safeFetch).mockRejectedValueOnce(new Error("timeout"))
      const res = await get(ORIGINAL, query)
      expect(res.statusCode).toBe(status)
      if (status === 302) expect(res.headers.location).toBe(ORIGINAL)
    }
  })

  it("the plain route (no original=1) keeps its 502, open=1 or not", async () => {
    for (const query of ["", "&open=1"]) {
      vi.mocked(safeFetch).mockReset()
      vi.mocked(safeFetch).mockRejectedValueOnce(new Error("connect ENETUNREACH"))
      const res = await get(PREVIEW, query)
      expect(res.statusCode).toBe(502)
      expect(res.headers.location).toBeUndefined()
    }
  })
})

describe("GET /v1/download with open=1: a server error", () => {
  it("a throw inside the route sends the tab to the address asked for; without open=1 it is the error it was", async () => {
    m.targetThrows = true
    const tab = await get(PREVIEW, "&original=1&open=1")
    expect(tab.statusCode).toBe(302)
    expect(tab.headers.location).toBe(PREVIEW)
    const api = await get(PREVIEW, "&original=1")
    expect(api.statusCode).toBe(500)
    expect(api.headers.location).toBeUndefined()
  })

  it("a restricted original beside the preview keeps the error: 500, never its preview", async () => {
    m.targetThrows = true
    m.restricted = new Set([ORIGINAL])
    const res = await get(PREVIEW, "&original=1&open=1")
    expect(res.statusCode).toBe(500)
    expect(res.headers.location).toBeUndefined()
  })
})

describe("GET /v1/download with open=1: every redirect names the parsed address", () => {
  it("the no-original redirect, a failed fetch and the rate limit all send the tab to the address as the URL parser writes it", async () => {
    const noOriginal = await get(PREVIEW_UNNORMALIZED, "&original=1&open=1")
    expect(noOriginal.statusCode).toBe(302)
    expect(noOriginal.headers.location).toBe(PREVIEW)

    m.target = ORIGINAL
    vi.mocked(safeFetch).mockRejectedValueOnce(new Error("connect ECONNRESET")).mockRejectedValueOnce(new Error("connect ECONNRESET"))
    const failed = await get(PREVIEW_UNNORMALIZED, "&original=1&open=1")
    expect(failed.statusCode).toBe(302)
    expect(failed.headers.location).toBe(PREVIEW)

    m.target = undefined
    await exhaustLimit()
    const limited = await get(PREVIEW_UNNORMALIZED, "&original=1&open=1")
    expect(limited.statusCode).toBe(302)
    expect(limited.headers.location).toBe(PREVIEW)
  })
})

const WITH_AND_WITHOUT_OPEN = ["&original=1&open=1", "&original=1"] as const

describe("GET /v1/download: refusals stay refusals, with open=1 or without", () => {
  it("a restricted address asked for: 451, never a redirect", async () => {
    m.restricted = new Set([PREVIEW])
    for (const query of WITH_AND_WITHOUT_OPEN) {
      const res = await get(PREVIEW, query)
      expect(res.statusCode).toBe(451)
      expect(res.json().error.code).toBe("content_restricted")
      expect(res.headers.location).toBeUndefined()
    }
  })

  it("a restricted original beside an unrestricted preview: 451, never a redirect around it", async () => {
    m.target = ORIGINAL
    m.restricted = new Set([ORIGINAL])
    for (const query of WITH_AND_WITHOUT_OPEN) {
      const res = await get(PREVIEW, query)
      expect(res.statusCode).toBe(451)
      expect(res.json().error.code).toBe("content_restricted")
      expect(res.headers.location).toBeUndefined()
    }
    expect(vi.mocked(safeFetch)).not.toHaveBeenCalled()
  })

  it("an original off our storage: 403, never a redirect", async () => {
    m.target = `https://evil.test/videos/${JOB}-master.mov`
    for (const query of WITH_AND_WITHOUT_OPEN) {
      const res = await get(PREVIEW, query)
      expect(res.statusCode).toBe(403)
      expect(res.headers.location).toBeUndefined()
    }
  })

  it("an address off our storage: 403; no address at all: 400", async () => {
    for (const query of WITH_AND_WITHOUT_OPEN) {
      const off = await get("https://evil.test/videos/a.mp4", query)
      expect(off.statusCode).toBe(403)
      expect(off.headers.location).toBeUndefined()
      const none = await app.inject({ method: "GET", url: `/v1/download?${query.slice(1)}` })
      expect(none.statusCode).toBe(400)
      expect(none.headers.location).toBeUndefined()
    }
  })
})

describe("GET /v1/download: the file carries the app's CORS answer", () => {
  it("an allowed origin is answered on the streamed file and on a HEAD, as on the route's other answers", async () => {
    vi.mocked(safeFetch).mockResolvedValue(upstream("image/png", "png-bytes"))
    const res = await get("https://cdn.test/images/a.png", "", { origin: ALLOWED_ORIGIN })
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe("png-bytes")
    expect(res.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN)
    expect(res.headers["access-control-allow-credentials"]).toBe("true")
    expect(res.headers.vary).toContain("Origin")
    expect(res.headers["cache-control"]).toBe("public, max-age=3600")

    vi.mocked(safeFetch).mockResolvedValue({ ok: true, status: 200, url: "", headers: new Headers({ "content-type": "video/quicktime" }), body: null } as unknown as Response)
    m.target = ORIGINAL
    const head = await app.inject({ method: "HEAD", url: `/v1/download?url=${encodeURIComponent(PREVIEW)}&original=1`, headers: { origin: ALLOWED_ORIGIN } })
    expect(head.statusCode).toBe(200)
    expect(head.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN)
  })

  it("an origin the rule does not allow gets no CORS answer on the file", async () => {
    vi.mocked(safeFetch).mockResolvedValue(upstream("image/png", "png-bytes"))
    const res = await get("https://cdn.test/images/a.png", "", { origin: "https://elsewhere.test" })
    expect(res.statusCode).toBe(200)
    expect(res.headers["access-control-allow-origin"]).toBeUndefined()
    expect(res.headers.vary).toContain("Origin")
  })

  it("nothing else of the reply rides on the file: no limiter count on an original=1 file", async () => {
    vi.mocked(safeFetch).mockResolvedValue(upstream("video/mp4", "preview-bytes"))
    const res = await get(PREVIEW, "&original=1", { origin: ALLOWED_ORIGIN })
    expect(res.statusCode).toBe(200)
    expect(Object.keys(res.headers).filter((h) => h.startsWith("x-ratelimit"))).toEqual([])
    expect(res.headers["cache-control"]).toBe("private, no-store")
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="${JOB}.mp4"`)
  })
})
