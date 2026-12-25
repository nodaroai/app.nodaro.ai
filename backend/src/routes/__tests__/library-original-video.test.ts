import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * GET /v1/library names the kept original beside a listed video (decided
 * 2026-12-25): `originalVideoUrl`, as the job's own output names it, only to
 * the owner of the job the file's address names, when that job keeps one that
 * is not restricted. A shared item another person made names none. ONE read
 * of the caller's jobs for the page, none when no row is a job's stored video.
 */

const restricted = vi.hoisted(() => new Set<string>())

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", R2_PUBLIC_URL: "https://pub-test.r2.dev" },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("@/lib/storage.js", () => ({ deleteFromR2: vi.fn(), s3: {} }))
vi.mock("@/utils/file-validation.js", () => ({ updateStorageUsage: vi.fn() }))
vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})
vi.mock("@/lib/content-restrictions.js", () => ({ isRestrictedAddress: async (url: string) => restricted.has(url) }))
// The favorite flags have their own tests (library-favorites).
vi.mock("@/lib/asset-favorites.js", () => ({ favoriteStateOfFiles: async () => new Map(), isMissingFavoritesSchema: () => false }))

import { libraryRoutes } from "../library.js"
import { supabase } from "../../lib/supabase.js"

const USER = "00000000-0000-4000-8000-000000000001"
const CDN = "https://pub-test.r2.dev"
const jobId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const preview = (n: number) => `${CDN}/videos/${jobId(n)}.mp4`
const original = (n: number) => `${CDN}/videos/${jobId(n)}-master.mov`

type Row = Record<string, unknown>
/** The reads of `jobs` that ask for the two addresses (the render-label fill is another read, with its own tests). */
let originalReads: Array<{ ids: string[]; filters: Array<[string, unknown]> }> = []

function seed(assets: Row[], jobs: Row[]) {
  originalReads = []
  vi.mocked(supabase.from).mockImplementation((table: string) => {
    if (table === "assets") {
      const proxy: unknown = new Proxy({}, {
        get(_t, prop) {
          if (prop === "then") return (res: (v: unknown) => void) => res({ data: assets, error: null, count: assets.length })
          return () => proxy
        },
      })
      return proxy as never
    }
    if (table === "jobs") {
      const call = { select: "", ids: [] as string[], filters: [] as Array<[string, unknown]> }
      const proxy: unknown = new Proxy({}, {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => void) => {
              const asksOriginals = call.select.includes("originalVideoUrl")
              if (asksOriginals) originalReads.push(call)
              const owner = call.filters.find(([column]) => column === "user_id")?.[1]
              res({ data: asksOriginals ? jobs.filter((j) => call.ids.includes(String(j.id)) && j.user_id === owner) : [], error: null })
            }
          }
          if (prop === "select") return (s: string) => { call.select = s; return proxy }
          if (prop === "in") return (c: string, vals: string[]) => { if (c === "id") call.ids = vals; return proxy }
          if (prop === "eq" || prop === "is") return (c: string, v: unknown) => { call.filters.push([c, v]); return proxy }
          return () => proxy
        },
      })
      return proxy as never
    }
    throw new Error(`unexpected table ${table}`)
  })
}

const asset = (n: number, over: Row = {}): Row => ({
  id: `a${n}`, user_id: USER, type: "video", filename: `clip-${n}.mp4`, mime_type: "video/mp4", size_bytes: 1,
  r2_key: `videos/${jobId(n)}.mp4`, r2_url: preview(n), job_id: jobId(n),
  metadata: { quality: "final" }, is_library_item: false, upload_source: "generated",
  created_at: "2026-12-01T00:00:00Z", ...over,
})
const OTHER = "00000000-0000-4000-8000-000000000002"
const job = (n: number, keepsOriginal: boolean, owner = USER): Row => ({ id: jobId(n), user_id: owner, videoUrl: preview(n), originalVideoUrl: keepsOriginal ? original(n) : null })

let app: FastifyInstance
beforeEach(async () => {
  vi.clearAllMocks()
  restricted.clear()
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const viewer = req.headers["x-user-id"]
    req.userId = typeof viewer === "string" ? viewer : USER
  })
  await app.register(async (i) => { await libraryRoutes(i) })
  await app.ready()
})
afterEach(async () => { await app.close() })

async function list(viewer = USER): Promise<Row[]> {
  const res = await app.inject({ method: "GET", url: "/v1/library?type=all&limit=100", headers: { "x-user-id": viewer } })
  expect(res.statusCode).toBe(200)
  return res.json().data as Row[]
}

describe("GET /v1/library — the kept original beside a listed video", () => {
  it("a video whose job keeps an original names it as originalVideoUrl", async () => {
    seed([asset(1)], [job(1, true)])
    const [row] = await list()
    expect(row).toMatchObject({ url: preview(1), originalVideoUrl: original(1) })
  })

  it("a video whose job keeps none does not carry the field", async () => {
    seed([asset(1)], [job(1, false)])
    const [row] = await list()
    expect(row!.url).toBe(preview(1))
    expect(Object.hasOwn(row!, "originalVideoUrl")).toBe(false)
  })

  it("a video whose job is gone, in the Trash or not completed (no row answers) carries none", async () => {
    seed([asset(1)], [])
    expect(Object.hasOwn((await list())[0]!, "originalVideoUrl")).toBe(false)
  })

  it("a restricted original, or the original of a restricted file, is never named", async () => {
    seed([asset(1), asset(2), asset(3)], [job(1, true), job(2, true), job(3, true)])
    restricted.add(original(1))
    restricted.add(preview(2))
    const rows = await list()
    expect(rows.map((r) => r.originalVideoUrl)).toEqual([undefined, undefined, original(3)])
  })

  it("an image, a sound and an uploaded video are unchanged, with no read", async () => {
    const image = asset(1, { type: "image", r2_key: "images/a.png", r2_url: `${CDN}/images/a.png`, mime_type: "image/png" })
    const sound = asset(2, { type: "audio", r2_key: "audio/a.mp3", r2_url: `${CDN}/audio/a.mp3`, mime_type: "audio/mpeg" })
    const upload = asset(3, { r2_key: "uploads/u/clip.mp4", r2_url: `${CDN}/uploads/u/clip.mp4`, job_id: null, upload_source: "manual_upload" })
    // A picture stored under a video's address shape is still no video: its type decides.
    const picture = asset(4, { type: "image" })
    seed([image, sound, upload, picture], [job(4, true)])
    const rows = await list()
    expect(rows.every((r) => !Object.hasOwn(r, "originalVideoUrl"))).toBe(true)
    expect(originalReads).toHaveLength(0)
  })

  it("a shared item another person made names no original to the viewer, and still names it to its owner", async () => {
    // A library item its maker shared: listed for everyone, made by OTHER's job.
    const shared = asset(1, { user_id: OTHER, is_library_item: true })
    seed([shared, asset(2)], [job(1, true, OTHER), job(2, true)])
    const viewed = await list(USER)
    expect(viewed[0]).toMatchObject({ url: preview(1), isLibraryItem: true })
    expect(Object.hasOwn(viewed[0]!, "originalVideoUrl")).toBe(false)
    expect(viewed[1]!.originalVideoUrl).toBe(original(2))
    expect(originalReads.at(-1)!.filters[0]).toEqual(["user_id", USER])
    const owned = await list(OTHER)
    expect(owned[0]!.originalVideoUrl).toBe(original(1))
    expect(Object.hasOwn(owned[1]!, "originalVideoUrl")).toBe(false)
  })

  it("a page of 100 videos makes ONE read of their jobs", async () => {
    const assets = Array.from({ length: 100 }, (_, n) => asset(n + 1))
    seed(assets, assets.map((_, n) => job(n + 1, n % 2 === 0)))
    const rows = await list()
    expect(originalReads).toHaveLength(1)
    expect(originalReads[0]!.ids).toHaveLength(100)
    expect(originalReads[0]!.filters).toEqual([["user_id", USER], ["status", "completed"], ["deleted_at", null]])
    expect(rows.filter((r) => typeof r.originalVideoUrl === "string")).toHaveLength(50)
  })
})
