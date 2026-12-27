import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ID = "11111111-1111-4111-8111-111111111111"
let row: Record<string, unknown> | null
const filters: Array<[string, unknown]> = []
vi.mock("../../lib/supabase.js", () => {
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters.push([column, value])
      return query
    },
    maybeSingle: async () => ({ data: row, error: null }),
  }
  return { supabase: { from: () => query } }
})
const tokenMock = vi.fn()
const markMock = vi.fn()
vi.mock("../../services/social/connection-token.js", () => ({
  markReconnectNeeded: (...args: unknown[]) => markMock(...args),
  usableAccessToken: (...args: unknown[]) => tokenMock(...args),
}))

vi.mock("../../services/social/refresh-lock.js", () => ({ withRefreshLock: (_id: string, run: () => unknown) => run() }))

const payerOf = vi.fn()
vi.mock("../../lib/billing-context.js", () => ({ requestBillingContext: (...args: unknown[]) => payerOf(...args) }))
const planProblem = vi.fn()
vi.mock("../../services/social/tiktok-plan.js", () => ({ tiktokPlanProblem: (...args: unknown[]) => planProblem(...args) }))

import { getProvider } from "../../services/social/providers/registry.js"
import { BadBodyError, NotPublishedError, RefreshTokenError } from "../../services/social/providers/types.js"
import { socialCreatorInfoRoutes } from "../social-creator-info.js"

let app: FastifyInstance
let userId: string | undefined
let workspaceId: string | undefined
const creatorInfo = vi.spyOn(getProvider("tiktok")!, "creatorInfo")

beforeEach(async () => {
  userId = "user-1"
  row = { id: ID, platform: "tiktok" }
  filters.length = 0
  tokenMock.mockReset().mockResolvedValue("tok")
  creatorInfo.mockReset()
  markMock.mockReset()
  planProblem.mockReset().mockResolvedValue(null)
  payerOf.mockReset().mockResolvedValue(undefined)
  workspaceId = undefined
  app = Fastify({ logger: false })
  app.addHook("onRequest", async (req) => {
    ;(req as { userId?: string }).userId = userId
    ;(req as { workspaceId?: string }).workspaceId = workspaceId
  })
  await app.register(socialCreatorInfoRoutes)
})
afterEach(() => app.close())

const get = (id = ID) => app.inject({ method: "GET", url: `/v1/social/connections/${id}/creator-info` })

describe("GET /v1/social/connections/:id/creator-info", () => {
  it("answers with what the owner's account may post", async () => {
    const info = {
      nickname: "The Maker", username: "maker", privacyOptions: ["public", "private"],
      commentDisabled: false, duetDisabled: false, stitchDisabled: false, maxVideoDurationSec: 180,
    }
    creatorInfo.mockResolvedValue(info)
    const res = await get()
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ creatorInfo: info })
    expect(filters).toEqual([["user_id", "user-1"], ["id", ID]])
  })

  it("401s without a user, 404s for a connection that is not the caller's", async () => {
    userId = undefined
    expect((await get()).statusCode).toBe(401)
    userId = "user-1"
    row = null
    expect((await get()).statusCode).toBe(404)
    expect((await get("nope")).statusCode).toBe(404)
  })

  it("says a free plan cannot post, without asking TikTok", async () => {
    planProblem.mockResolvedValue("needs a paid plan")
    const res = await get()
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({ code: "cannot_post", message: "needs a paid plan" })
    expect(tokenMock).not.toHaveBeenCalled()
    expect(creatorInfo).not.toHaveBeenCalled()
  })

  it("judges a workspace member by the workspace that pays", async () => {
    workspaceId = "ws-1"
    payerOf.mockResolvedValue({ payer: "workspace" })
    creatorInfo.mockResolvedValue({
      nickname: "The Maker", username: "maker", privacyOptions: ["private"],
      commentDisabled: false, duetDisabled: false, stitchDisabled: false,
    })
    expect((await get()).statusCode).toBe(200)
    expect(payerOf).toHaveBeenCalledWith(expect.objectContaining({ userId: "user-1", workspaceId: "ws-1" }))
    expect(planProblem).toHaveBeenCalledWith({ userId: "user-1", billingContext: { payer: "workspace" } })
  })

  it("400s for a network without posting limits", async () => {
    row = { id: ID, platform: "x" }
    const res = await get()
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("not_supported")
  })

  it.each([
    [new BadBodyError("daily limit"), 400, "cannot_post"],
    [new NotPublishedError("busy"), 503, "network_busy"],
    [new RefreshTokenError("reconnect"), 400, "reconnect_needed"],
  ])("types the failure: %s", async (error, status, code) => {
    creatorInfo.mockRejectedValue(error)
    const res = await get()
    expect(res.statusCode).toBe(status)
    expect(res.json().error.code).toBe(code)
    expect(markMock).toHaveBeenCalledTimes(code === "reconnect_needed" ? 1 : 0)
  })
})
