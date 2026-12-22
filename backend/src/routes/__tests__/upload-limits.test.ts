/**
 * GET /v1/uploads/limits: the deployment's upload limits as clients read them.
 * Signed-in only; its exact shape (the next clients build on it); the direct
 * limits follow `UPLOAD_DIRECT_MAX_MB`; the large lane reads as closed while an
 * upload policy is registered; cacheable for five minutes; in the OpenAPI document.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

// Credentials-shaped values, so part addresses can be signed offline (as the lane's own storage test does).
vi.mock("../../lib/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/config.js")>()
  return {
    ...actual,
    config: {
      ...actual.config,
      R2_ACCOUNT_ID: "acct",
      R2_ACCESS_KEY_ID: "AKIDEXAMPLE",
      R2_SECRET_ACCESS_KEY: "secret-example",
      R2_BUCKET_NAME: "media",
      R2_ENDPOINT: "",
    },
  }
})
import Fastify, { type FastifyInstance } from "fastify"
import { uploadLimitsRoutes } from "../upload-limits.js"
import { config } from "../../lib/config.js"
import { clearUploadPolicies, registerUploadPolicy } from "../../lib/upload-policy.js"
import { generateOpenApiDoc } from "../../lib/openapi-registry.js"
import { presignLargeUploadParts } from "../../lib/large-upload-storage.js"
import { EXTENSION_MIME, MIME_ALIASES, UNINFORMATIVE_MIME_TYPES } from "../../utils/file-validation.js"

const MB = 1024 * 1024
const USER = "00000000-0000-4000-8000-000000000001"

let app: FastifyInstance
const saved = config.UPLOAD_DIRECT_MAX_MB
const savedAuto = config.LARGE_UPLOAD_AUTO

beforeAll(async () => {
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-test-user"]) req.userId = USER
  })
  await app.register(uploadLimitsRoutes)
  await app.ready()
})
afterAll(async () => { await app.close() })
afterEach(() => {
  config.UPLOAD_DIRECT_MAX_MB = saved
  config.LARGE_UPLOAD_AUTO = savedAuto
  clearUploadPolicies()
})

const get = (signedIn = true) =>
  app.inject({ method: "GET", url: "/v1/uploads/limits", headers: signedIn ? { "x-test-user": "1" } : {} })

describe("GET /v1/uploads/limits", () => {
  it("refuses a caller who is not signed in", async () => {
    const res = await get(false)
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({ error: { code: "unauthorized", message: "Authentication required" } })
  })

  it("answers each kind's direct limit and types, and the large lane, in exactly this shape", async () => {
    config.UPLOAD_DIRECT_MAX_MB = 95
    const res = await get()
    expect(res.statusCode).toBe(200)
    expect(res.headers["cache-control"]).toBe("private, max-age=300")
    const body = res.json()
    expect(Object.keys(body)).toEqual(["data"])
    expect(Object.keys(body.data)).toEqual(["direct", "typeResolution", "large"])
    expect(Object.keys(body.data.direct)).toEqual(["image", "audio", "video", "document"])
    expect(body.data.direct.image).toEqual({ maxBytes: 25 * MB, mimeTypes: ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/heic", "image/heif"] })
    expect(body.data.direct.audio.maxBytes).toBe(50 * MB)
    expect(body.data.direct.audio.mimeTypes).toContain("audio/mpeg")
    expect(body.data.direct.video).toEqual({ maxBytes: 95 * MB, mimeTypes: ["video/mp4", "video/webm", "video/quicktime", "video/x-msvideo"] })
    expect(body.data.direct.document).toEqual({ maxBytes: 25 * MB, mimeTypes: ["application/pdf"] })
    expect(body.data.typeResolution).toEqual({
      aliases: MIME_ALIASES,
      uninformative: [...UNINFORMATIVE_MIME_TYPES],
      extensions: EXTENSION_MIME,
    })
    expect(body.data.typeResolution.aliases["audio/x-aac"]).toBe("audio/aac")
    expect(body.data.typeResolution.extensions.mov).toBe("video/quicktime")
    expect(body.data.typeResolution.uninformative).toContain("application/octet-stream")
    expect(body.data.large).toEqual({
      available: true,
      kinds: ["video", "audio"],
      maxBytes: 10 * 1024 * MB,
      maxDurationSeconds: 30 * 60,
      thresholdBytes: null,
      uploadOrigin: expect.any(String),
    })
  })

  it("answers the origin real part addresses point at: scheme and host only, nothing signed; null while the lane is closed", async () => {
    const [part] = await presignLargeUploadParts("uploads/video/u/x.mp4", "upload-1", 20 * MB, 16 * MB)
    const origin = (await get()).json().data.large.uploadOrigin
    expect(origin).toBe(new URL(part!).origin)
    expect(origin).toMatch(/^https:\/\/[^/?#]+$/)
    registerUploadPolicy({ id: "test", check: () => ({ allow: true }) })
    expect((await get()).json().data.large).toMatchObject({ available: false, uploadOrigin: null })
  })

  it("advertises the size above which clients use the lane on their own only while LARGE_UPLOAD_AUTO is on and the lane is open", async () => {
    expect((await get()).json().data.large.thresholdBytes).toBeNull()
    config.LARGE_UPLOAD_AUTO = "on"
    expect((await get()).json().data.large.thresholdBytes).toBe(64 * MB)
    registerUploadPolicy({ id: "test", check: () => ({ allow: true }) })
    expect((await get()).json().data.large).toMatchObject({ available: false, thresholdBytes: null })
  })

  it("at the default, the direct limits are each kind's own", async () => {
    const body = (await get()).json()
    expect(body.data.direct.video.maxBytes).toBe(500 * MB)
    expect(body.data.direct.audio.maxBytes).toBe(50 * MB)
  })

  it("the large lane reads as closed while an upload policy is registered", async () => {
    registerUploadPolicy({ id: "test", check: () => ({ allow: true }) })
    expect((await get()).json().data.large.available).toBe(false)
  })

  it("is in the OpenAPI document, with a bearer and its response schema", () => {
    const doc = generateOpenApiDoc() as unknown as { paths: Record<string, Record<string, { security?: unknown; responses: Record<string, unknown> }>> }
    const op = doc.paths["/v1/uploads/limits"]?.get
    expect(op).toBeDefined()
    expect(op?.security).toEqual([{ bearerAuth: [] }])
    expect(JSON.stringify(op?.responses["200"])).toContain("maxDurationSeconds")
  })
})
