/** A scheduled TikTok post is checked while someone is here to fix it, not at publish time. */
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ID = "11111111-1111-4111-8111-111111111111"
let platform = "tiktok"
let saved: Record<string, unknown> | undefined
const DISCLOSED = { privacy: "public", discloseContent: true, brandedContent: true }

vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const rows = () => (table === "social_connections" ? [{ id: ID, platform }] : [{ id: "sp-1", ...saved }])
      const query: Record<string, unknown> = {}
      return Object.assign(query, {
        select: () => query,
        eq: () => query,
        in: () => query,
        insert: (row: Record<string, unknown>) => { saved = row; return query },
        update: (row: Record<string, unknown>) => { saved = row; return query },
        single: async () => ({ data: saved, error: null }),
        maybeSingle: async () => ({
          data: {
            connection_id: ID, platform, action: "post-video", status: "queued",
            scheduled_at: new Date(Date.now() + 3_600_000).toISOString(),
            media: [{ type: "video", r2Key: "videos/a.mp4" }], payload: { caption: "Hi", tiktok: DISCLOSED },
          },
          error: null,
        }),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve),
      })
    },
  },
}))
vi.mock("../../services/social/media-refs.js", () => ({
  MediaRefError: class extends Error {},
  normalizeMediaInput: (media: unknown) => media,
  resolveMediaRefs: (refs: Array<{ r2Key: string }>) => refs.map((r) => ({ url: `https://media.test/${r.r2Key}` })),
}))
const planProblem = vi.fn()
vi.mock("../../services/social/tiktok-plan.js", () => ({ tiktokPlanProblem: (...args: unknown[]) => planProblem(...args) }))
vi.mock("../../lib/key-ownership.js", () => ({ keysProvablyOwnedBy: async (_user: string, keys: string[]) => new Set(keys) }))
vi.mock("../../services/social/providers/registry.js", () => ({ getProvider: () => ({}) }))

import { NotPublishedError } from "../../services/social/providers/types.js"
import { scheduledPostsRoutes } from "../scheduled-posts.js"

let app: FastifyInstance
beforeEach(async () => {
  platform = "tiktok"
  saved = undefined
  planProblem.mockReset().mockResolvedValue(null)
  app = Fastify({ logger: false })
  app.addHook("onRequest", async (req) => { (req as { userId?: string }).userId = "u1" })
  await app.register(scheduledPostsRoutes)
})
afterEach(() => app.close())

const create = (over: Record<string, unknown>) =>
  app.inject({
    method: "POST",
    url: "/v1/social/scheduled-posts",
    payload: {
      connectionId: ID, action: "post-video", scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
      media: [{ type: "video", r2Key: "videos/a.mp4" }], ...over,
    },
  })
const patch = (tiktok: Record<string, unknown>) =>
  app.inject({ method: "PATCH", url: "/v1/social/scheduled-posts/sp-1", payload: { tiktok } })

describe("scheduling a TikTok post", () => {
  it("refuses one without a visibility chosen for TikTok", async () => {
    const res = await create({ privacy: "public" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("who can see")
    expect(saved).toBeUndefined()
  })

  it("saves the choices", async () => {
    expect((await create({ tiktok: { privacy: "friends" } })).statusCode).toBe(201)
    expect(saved?.payload).toEqual({ tiktok: { privacy: "friends" } })
  })

  it("refuses a plan or a video TikTok does not allow", async () => {
    planProblem.mockResolvedValue("needs a paid plan")
    const res = await create({ tiktok: { privacy: "friends" } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toBe("needs a paid plan")
    expect(planProblem).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", mediaUrl: "https://media.test/videos/a.mp4" }),
    )
    expect(saved).toBeUndefined()
  })

  it("saves nothing and asks to try again when the plan cannot be read", async () => {
    planProblem.mockRejectedValue(new NotPublishedError("try again"))
    expect((await create({ tiktok: { privacy: "friends" } })).statusCode).toBe(503)
    expect(saved).toBeUndefined()
  })

  it("asks nothing of another network", async () => {
    platform = "youtube"
    expect((await create({ privacy: "public" })).statusCode).toBe(201)
    expect(planProblem).not.toHaveBeenCalled()
  })

  it("keeps a saved disclosure when an edit changes one choice", async () => {
    expect((await patch({ allowComment: true })).statusCode).toBe(200)
    expect(saved?.payload).toEqual({ caption: "Hi", tiktok: { ...DISCLOSED, allowComment: true } })
  })

  it("refuses an edit that contradicts a saved choice", async () => {
    expect((await patch({ privacy: "private" })).statusCode).toBe(400)
    expect(saved).toBeUndefined()
  })
})

describe("scheduling a YouTube or an X post", () => {
  it("saves what the person said about the video", async () => {
    platform = "youtube"
    const said = { aiGenerated: false, paidPromotion: true, madeForKids: true, categoryId: "27" }
    expect((await create({ action: "upload-video", ...said })).statusCode).toBe(201)
    expect(saved?.payload).toEqual(said)
  })

  it("refuses a category YouTube does not have, now and not when the post is due", async () => {
    platform = "youtube"
    expect((await create({ action: "upload-video", categoryId: "999" })).statusCode).toBe(400)
  })
})
