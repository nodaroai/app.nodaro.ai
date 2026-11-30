/**
 * `GET /v1/library` never answers a row's companions (lib/asset-companions.ts):
 * the keys and sizes of its job's secondary files, kept on the row for its
 * delete and refund, in its server-only `companions` column (migration 864) or
 * in `metadata` on a row from before it. Every other metadata key is answered
 * as stored, from both of the listing's sources: the `assets` table, and the
 * favorites function (`?favorited=`, migration 688, which answers every
 * column, the `companions` column included).
 *
 * A real query builder (test/capturing-supabase.ts) answers the rows, so the
 * route is read end to end, the serialized answer included.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const cap = vi.hoisted(() => ({ pageRows: [] as Array<Record<string, unknown>>, paths: [] as string[] }))

vi.mock("../../lib/supabase.js", async () => {
  const { capturingSupabase } = await import("../../test/capturing-supabase.js")
  const { client } = capturingSupabase((req) => {
    const path = req.url.pathname
    cap.paths.push(`${req.method} ${path}`)
    if (req.method === "HEAD") return { count: cap.pageRows.length }
    if (path.endsWith("/rpc/library_assets_by_favorite") || path.endsWith("/assets")) return { body: cap.pageRows }
    return { body: [] }
  })
  return { supabase: client }
})
vi.mock("../../lib/config.js", () => ({
  config: { EDITION: "cloud", R2_PUBLIC_URL: "https://pub-test.r2.dev" },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("../../lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))
vi.mock("../../lib/render-label-fill.js", () => ({ fillAssetRenderQuality: async (rows: readonly unknown[]) => [...rows] }))

const { libraryRoutes } = await import("../library.js")
const { setFavoritesTablesPresentForTests } = await import("../../lib/favorites-tables.js")

const USER = "11111111-1111-4111-8111-111111111111"
const JOB = "33333333-3333-4333-8333-333333333333"
const ENGINE_KEY = `videos/${JOB}-engine.mp4`
const PART_KEY = `videos/${JOB}-part-0.mp4`

/** Every metadata key a caller is answered, as stored. */
const SHOWN = { thumbnail_url: "https://pub-test.r2.dev/thumbs/v.jpg", name: "My clip", quality: "full", width: 1080 }

function row(id: string, metadata: Record<string, unknown> | null) {
  return {
    id,
    user_id: USER,
    type: "video",
    filename: `${id}.mp4`,
    mime_type: "video/mp4",
    size_bytes: 10,
    r2_key: `videos/${JOB}.mp4`,
    r2_url: `https://pub-test.r2.dev/videos/${JOB}.mp4`,
    metadata,
    is_library_item: false,
    in_library: true,
    upload_source: "generated",
    source: "web",
    source_detail: null,
    created_at: "2026-11-20T00:00:00+00:00",
    job_id: JOB,
    restricted_at: null,
  }
}

const WITH = "00000000-0000-4000-8000-000000000001"
const WITHOUT = "00000000-0000-4000-8000-000000000002"
const NONE = "00000000-0000-4000-8000-000000000003"
const COLUMN = "00000000-0000-4000-8000-000000000004"

let app: FastifyInstance
beforeEach(async () => {
  cap.paths = []
  cap.pageRows = [
    row(WITH, { ...SHOWN, companions: [{ key: ENGINE_KEY, sizeBytes: 4096 }, { key: PART_KEY, sizeBytes: 0, uncounted: true }] }),
    row(WITHOUT, { ...SHOWN }),
    row(NONE, null),
    // A row of a migrated database: its companions in their own column.
    { ...row(COLUMN, { ...SHOWN }), companions: [{ key: ENGINE_KEY, sizeBytes: 4096 }, { key: PART_KEY, sizeBytes: 0, uncounted: true }] },
  ]
  setFavoritesTablesPresentForTests(true)
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = USER
  })
  await app.register(async (i) => libraryRoutes(i))
  await app.ready()
})
afterEach(async () => app.close())

describe("GET /v1/library answers no row's companions", () => {
  for (const [source, qs, page] of [
    ["the assets table", "", "GET /rest/v1/assets"],
    ["the favorites function", "&favorited=true", "POST /rest/v1/rpc/library_assets_by_favorite"],
    ["the favorites function's other side", "&favorited=false", "POST /rest/v1/rpc/library_assets_by_favorite"],
  ] as const) {
    it(`from ${source}: every other key as stored, and no companion's key anywhere in the answer`, async () => {
      const res = await app.inject({ method: "GET", url: `/v1/library?owned=true${qs}` })
      expect(res.statusCode).toBe(200)
      // The page was read from that source.
      expect(cap.paths).toContain(page)
      const byId = new Map((res.json().data as Array<{ id: string; metadata: unknown }>).map((a) => [a.id, a.metadata]))
      expect(byId.get(WITH)).toEqual(SHOWN)
      expect(byId.get(WITHOUT)).toEqual(SHOWN)
      // A row with no metadata answers an empty object, as it always has.
      expect(byId.get(NONE)).toEqual({})
      expect(byId.get(COLUMN)).toEqual(SHOWN)
      expect(res.body).not.toContain("companions")
      expect(res.body).not.toContain(ENGINE_KEY)
      expect(res.body).not.toContain(PART_KEY)
    })
  }
})
