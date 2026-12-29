import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route import
// ---------------------------------------------------------------------------

vi.mock("@/lib/supabase.js", () => {
  const mockFrom = vi.fn()
  return {
    supabase: {
      from: mockFrom,
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-123" } },
          error: null,
        }),
      },
    },
  }
})

vi.mock("@/lib/config.js", () => ({
  config: {
    EDITION: "cloud",
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test",
    R2_PUBLIC_URL: "https://pub-test.r2.dev",
  },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(false),
}))

vi.mock("@/middleware/credit-guard.js", () => ({
  creditGuard: () => async () => {},
  reserveCreditsForJob: vi.fn().mockResolvedValue({
    usageLogId: "usage-1",
    creditsReserved: 1,
    watermark: false,
  }),
}))

vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})

// download now fetches via safeFetch (DNS-aware SSRF gate). Stubbing
// globalThis.fetch wouldn't intercept undici's internal fetch, so we mock
// the module directly and configure per-test responses.
vi.mock("@/lib/safe-fetch.js", () => ({
  safeFetch: vi.fn(),
  isPrivateOrReservedIP: vi.fn(() => false),
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { downloadRoutes } from "../download.js"
import { safeFetch } from "../../lib/safe-fetch.js"

// ---------------------------------------------------------------------------
// Test app setup
// ---------------------------------------------------------------------------

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()

  app = Fastify({ logger: false })

  await app.register(async (instance) => {
    await downloadRoutes(instance)
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
})

// ---------------------------------------------------------------------------
// Tests — GET /v1/download
// ---------------------------------------------------------------------------

describe("GET /v1/download", () => {
  it("returns 400 when url query param is missing", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/download",
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
    expect(body.error.message).toContain("url")
  })

  it("returns 403 for non-R2 domain URL", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/download?url=https://evil.example.com/malicious.png",
    })

    expect(res.statusCode).toBe(403)
    const body = res.json()
    expect(body.error.code).toBe("forbidden")
    expect(body.error.message).toContain("R2 bucket")
  })

  it("returns file content with attachment header on success", async () => {
    const fileContent = Buffer.from("fake-image-data")
    // download now STREAMS the body (no full-buffer in memory) — mock a web
    // ReadableStream body rather than arrayBuffer().
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(fileContent))
        controller.close()
      },
    })

    vi.mocked(safeFetch).mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "image/png", "content-length": String(fileContent.length) }),
      body,
    } as unknown as Response)

    const res = await app.inject({
      method: "GET",
      url: "/v1/download?url=https://pub-test.r2.dev/images/test.png",
    })

    expect(res.statusCode).toBe(200)
    expect(res.headers["content-type"]).toBe("image/png")
    expect(res.headers["content-disposition"]).toContain("attachment")
    expect(res.headers["content-disposition"]).toContain("test.png")
    expect(res.body).toContain("fake-image-data")
    expect(vi.mocked(safeFetch)).toHaveBeenCalledWith(
      "https://pub-test.r2.dev/images/test.png",
      expect.objectContaining({ method: "GET", timeoutMs: 120_000, signal: expect.any(AbortSignal) }),
    )
  })

  it("returns 502 when R2 fetch fails", async () => {
    vi.mocked(safeFetch).mockResolvedValue({
      ok: false,
      status: 500,
      headers: new Headers(),
    } as unknown as Response)

    const res = await app.inject({
      method: "GET",
      url: "/v1/download?url=https://pub-test.r2.dev/images/broken.png",
    })

    expect(res.statusCode).toBe(502)
    const body = res.json()
    expect(body.error.code).toBe("proxy_error")
    expect(body.error.message).toContain("500")
  })

  it("returns 502 instead of leaking an uncaught 500 when upstream fetch throws", async () => {
    vi.mocked(safeFetch).mockRejectedValue(new Error("connect ENETUNREACH"))

    const res = await app.inject({
      method: "GET",
      url: "/v1/download?url=https://pub-test.r2.dev/images/test.png",
    })

    expect(res.statusCode).toBe(502)
    expect(res.json()).toEqual({
      error: {
        code: "proxy_error",
        message: "Failed to fetch upstream file",
      },
    })
  })

  // ─────────────────────────────────────────────────────────────────────────
  // Prefix-spoofing regression — `rawUrl.startsWith(R2_PUBLIC_URL)` (the
  // previous check) with `R2_PUBLIC_URL=https://assets.nodaro.ai` (no
  // trailing slash, as env.example ships) passed `assets.nodaro.ai.evil.com`
  // and turned /v1/download (public) into a phishing download proxy under
  // app.nodaro.ai. The fix compares parsed origin, not string prefix.
  // ─────────────────────────────────────────────────────────────────────────

  it("rejects a look-alike hostname that shares a string prefix with R2_PUBLIC_URL", async () => {
    const res = await app.inject({
      method: "GET",
      // Prefix matches "https://pub-test.r2.dev"
      // but hostname is attacker-controlled. Must 403.
      url: "/v1/download?url=https://pub-test.r2.dev.evil.com/payload.exe",
    })

    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("forbidden")
    expect(vi.mocked(safeFetch)).not.toHaveBeenCalled()
  })

  it("rejects a URL whose query string embeds the R2 origin", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/download?url=https://evil.example.com/?x=https://pub-test.r2.dev/images",
    })

    expect(res.statusCode).toBe(403)
    expect(vi.mocked(safeFetch)).not.toHaveBeenCalled()
  })
})

describe("GET /v1/download: a 3D model is saved under the name its result states", () => {
  const answer = () =>
    vi.mocked(safeFetch).mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/octet-stream" }),
      body: new ReadableStream<Uint8Array>({ start: (c) => { c.enqueue(new Uint8Array([1])); c.close() } }),
    } as unknown as Response)
  const JOB = "11111111-2222-4333-8444-555555555555"
  const named = async (file: string, name?: string) => {
    answer()
    const res = await app.inject({ method: "GET", url: `/v1/download?url=${encodeURIComponent(`https://pub-test.r2.dev/models/${file}`)}${name === undefined ? "" : `&name=${encodeURIComponent(name)}`}` })
    expect(res.statusCode).toBe(200)
    return res.headers["content-disposition"]
  }

  it("a single model file by its format, whatever name is asked", async () => {
    expect(await named(`${JOB}.glb`)).toBe('attachment; filename="model.glb"')
    expect(await named(`${JOB}.usdz`, "model.usdz")).toBe('attachment; filename="model.usdz"')
    expect(await named(`${JOB}.stl`, "model-obj.zip")).toBe('attachment; filename="model.stl"')
    expect(await named(`${JOB}.3mf`, 'x"\r\nSet-Cookie: a=b')).toBe('attachment; filename="model.3mf"')
  })

  it("a package by the format's own package name when the caller states one of them, else model.zip", async () => {
    expect(await named(`${JOB}.zip`, "model-obj.zip")).toBe('attachment; filename="model-obj.zip"')
    expect(await named(`${JOB}.zip`, "model-fbx.zip")).toBe('attachment; filename="model-fbx.zip"')
    expect(await named(`${JOB}.zip`, "model-usd.zip")).toBe('attachment; filename="model-usd.zip"')
    expect(await named(`${JOB}.zip`)).toBe('attachment; filename="model.zip"')
    for (const refused of ["model.glb", "model-glb.zip", "evil.exe", "../model-obj.zip", 'model-obj.zip"; x="y', "model-obj.zip\r\nX: y"]) {
      expect(await named(`${JOB}.zip`, refused), refused).toBe('attachment; filename="model.zip"')
    }
  })

  it("a name asked for any other file changes nothing", async () => {
    answer()
    const res = await app.inject({ method: "GET", url: "/v1/download?url=https://pub-test.r2.dev/images/test.png&name=model.glb" })
    expect(res.headers["content-disposition"]).toBe('attachment; filename="test.png"')
  })

  it("is given the long time a large file needs", async () => {
    await named(`${JOB}.glb`)
    expect(vi.mocked(safeFetch).mock.lastCall?.[1]).toMatchObject({ timeoutMs: 15 * 60_000 })
    answer()
    await app.inject({ method: "GET", url: "/v1/download?url=https://pub-test.r2.dev/images/test.png" })
    expect(vi.mocked(safeFetch).mock.lastCall?.[1]).toMatchObject({ timeoutMs: 120_000 })
  })
})
