/**
 * The admin's promote and demote (`POST /v1/admin/assets/:id/promote-to-library`,
 * `…/demote-from-library`) answer the row they wrote without its companions
 * (lib/asset-companions.ts), every other metadata key as written — while the
 * row itself keeps them: the merge writes the stored companions back, so a
 * later permanent delete still releases those files and refunds their bytes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(true) }))
vi.mock("@/ee/middleware/require-admin.js", () => ({ requireAdmin: async () => {} }))

import { adminRoutes } from "../admin.js"
import { supabase } from "../../../lib/supabase.js"

const ADMIN = "00000000-0000-4000-8000-000000000001"
const ASSET = "00000000-0000-4000-8000-000000000030"
const JOB = "33333333-3333-4333-8333-333333333333"
const ENGINE_KEY = `videos/${JOB}-engine.mp4`
const COMPANIONS = [{ key: ENGINE_KEY, sizeBytes: 4096 }]

let app: FastifyInstance
beforeEach(async () => {
  vi.clearAllMocks()
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = ADMIN
  })
  await app.register(async (i) => adminRoutes(i))
  await app.ready()
})
afterEach(async () => app.close())

/** The stored row read for the merge, then the update that answers the row it wrote (as the database would: the payload's metadata). */
function stored(metadata: Record<string, unknown>) {
  const fetchSingle = vi.fn().mockResolvedValue({ data: { id: ASSET, metadata }, error: null })
  const fetchSelect = vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: fetchSingle }) })
  let written: Record<string, unknown> | undefined
  const update = vi.fn((payload: Record<string, unknown>) => {
    written = payload
    return {
      eq: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn(async () => ({ data: { id: ASSET, user_id: "owner", ...written }, error: null })),
        }),
      }),
    }
  })
  vi.mocked(supabase.from)
    .mockReturnValueOnce({ select: fetchSelect } as never)
    .mockReturnValueOnce({ update } as never)
  return { written: () => written }
}

describe("the admin's promote and demote answer no row's companions, and keep them on the row", () => {
  for (const [route, kept] of [
    ["promote-to-library", { custom: "keep", promoted_by: ADMIN }],
    ["demote-from-library", { custom: "keep", demoted_by: ADMIN }],
  ] as const) {
    it(route, async () => {
      const db = stored({ custom: "keep", companions: COMPANIONS })
      const res = await app.inject({ method: "POST", url: `/v1/admin/assets/${ASSET}/${route}` })
      expect(res.statusCode).toBe(200)
      // The row as written keeps its companions, so its delete still releases them.
      expect(db.written()?.metadata).toMatchObject({ companions: COMPANIONS })
      // The answer: the row as written, every other key kept, the companions apart.
      const answered = res.json().data as { id: string; metadata: Record<string, unknown> }
      expect(answered.id).toBe(ASSET)
      expect(answered.metadata).toMatchObject(kept)
      expect(answered.metadata).not.toHaveProperty("companions")
      expect(res.body).not.toContain(ENGINE_KEY)
    })
  }
})
