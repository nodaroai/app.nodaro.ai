/**
 * `GET /v1/library` states no stored-file size of its own (decided
 * 2026-12-29). A size inside a row's `metadata` is whatever the row was saved
 * with: a saved result's caller writes it, and a row can be relabelled as an
 * upload later (an admin taking a file out of the shared Library keeps its
 * metadata). The size of a Library picture is asked of
 * `POST /v1/uploads/image-sizes`, which reads the file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const db = vi.hoisted(() => ({
  table: "",
  selects: [] as string[],
  rows: [] as Array<Record<string, unknown>>,
}))

vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  const proxy: unknown = new Proxy(chain, {
    get(_t, prop) {
      if (prop === "then") {
        return (resolve: (v: unknown) => void) => {
          // The listing's own query (the one that embeds the job) answers the rows; every other read is empty.
          const last = db.selects[db.selects.length - 1] ?? ""
          const rows = db.table === "assets" && (last.includes("job:jobs!job_id(") || last.endsWith("created_at, job_id")) ? db.rows : []
          resolve({ data: rows, error: null, count: rows.length })
        }
      }
      if (prop === "single" || prop === "maybeSingle") return async () => ({ data: null, error: null })
      return (...args: unknown[]) => {
        if (prop === "select") db.selects.push(String(args[0]))
        return proxy
      }
    },
  })
  return { supabase: { from: (table: string) => { db.table = table; return proxy } } }
})
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", R2_PUBLIC_URL: "https://pub-test.r2.dev" },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))

const { libraryRoutes } = await import("../library.js")
const { setTitleColumnPresentForTests } = await import("../../lib/jobs-title-column.js")

const USER = "11111111-1111-4111-8111-111111111111"

function asset(id: string, over: Record<string, unknown>) {
  return {
    id,
    user_id: USER,
    type: "image",
    filename: `${id}.png`,
    mime_type: "image/png",
    size_bytes: 10,
    r2_key: `k/${id}`,
    r2_url: `https://pub-test.r2.dev/k/${id}`,
    metadata: {},
    is_library_item: false,
    upload_source: "generated",
    source: "web",
    source_detail: null,
    created_at: "2026-11-09T00:00:00+00:00",
    job_id: null,
    ...over,
  }
}

let app: FastifyInstance

beforeEach(async () => {
  db.selects = []
  db.rows = []
  setTitleColumnPresentForTests(true)
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = USER
  })
  await app.register(async (i) => libraryRoutes(i))
  await app.ready()
})
afterEach(async () => app.close())

const record = (id: string, over: Record<string, unknown> = {}) => ({ url: `https://pub-test.r2.dev/k/${id}`, width: 3840, height: 2160, ...over })

describe("GET /v1/library: a picture's stored-file size", () => {
  it("is answered for no row, whatever its source and whatever its metadata holds", async () => {
    db.rows = [
      asset("up", { upload_source: "manual_upload", metadata: { width: 320, height: 180, storedImage: record("up") } }),
      // A file an admin took out of the shared Library: relabelled as an upload, its metadata kept as it was written.
      asset("demoted", { upload_source: "manual_upload", metadata: { storedImage: record("demoted", { width: 64, height: 64 }), demoted_at: "2026-12-01T00:00:00Z" } }),
      asset("shared", { upload_source: "manual_upload", is_library_item: true, metadata: { storedImage: record("shared", { width: 64, height: 64 }) } }),
      asset("made", { upload_source: "generated", metadata: { storedImage: record("made") } }),
      asset("nosource", { upload_source: null, metadata: { storedImage: record("nosource") } }),
    ]
    const res = await app.inject({ method: "GET", url: "/v1/library?owned=true" })
    expect(res.statusCode).toBe(200)
    const data = (res.json() as { data: Array<Record<string, unknown>> }).data
    expect(data.map((a) => a.id)).toEqual(["up", "demoted", "shared", "made", "nosource"])
    for (const item of data) expect("storedImage" in item, String(item.id)).toBe(false)
  })
})
