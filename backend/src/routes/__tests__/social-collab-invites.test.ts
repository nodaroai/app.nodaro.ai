import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ID = "11111111-1111-4111-8111-111111111111"
let row: Record<string, unknown> | null
let saved: Record<string, unknown> | undefined
const filters: unknown[][] = []
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: () => {
      const query: Record<string, unknown> = {}
      return Object.assign(query, {
        select: () => query,
        update: (patch: Record<string, unknown>) => { saved = patch; return query },
        eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
        maybeSingle: async () => ({ data: row, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [{ id: ID }], error: null }).then(resolve),
      })
    },
  },
}))
vi.mock("../../lib/queue.js", () => ({ redis: {} }))
const signedOut = vi.fn()
vi.mock("../../services/social/connection-token.js", () => ({
  usableAccessToken: async () => "tok",
  markReconnectNeeded: (...args: unknown[]) => signedOut(...args),
}))
const list = vi.fn()
const answer = vi.fn()
vi.mock("../../services/social/platforms/instagram-invites.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listInstagramInvites: (...args: unknown[]) => list(...args),
  answerInstagramInvite: (...args: unknown[]) => answer(...args),
}))

import { setSocialAutoAcceptReadyForTests } from "../../lib/social-auto-accept-column.js"
import { graphRefusal } from "../../services/social/platforms/graph-error.js"
import { socialCollabInviteRoutes } from "../social-collab-invites.js"

let app: FastifyInstance
let caller: Record<string, unknown>
beforeEach(async () => {
  row = { id: ID, platform: "instagram", platform_user_id: "900" }
  saved = undefined
  filters.length = 0
  caller = { userId: "u1" }
  setSocialAutoAcceptReadyForTests(true)
  signedOut.mockReset()
  list.mockReset().mockResolvedValue([{ id: "17", from: "dana" }])
  answer.mockReset().mockResolvedValue(undefined)
  app = Fastify({ logger: false })
  app.addHook("onRequest", async (req) => { Object.assign(req, caller) })
  await app.register(socialCollabInviteRoutes)
})
afterEach(() => app.close())

const base = `/v1/social/connections/${ID}`
const get = () => app.inject({ method: "GET", url: `${base}/collab-invites` })
const reply = (invite: string, payload: object) => app.inject({ method: "POST", url: `${base}/collab-invites/${invite}`, payload })
const auto = (usernames: unknown) => app.inject({ method: "PUT", url: `${base}/collab-auto-accept`, payload: { usernames } })
const refusal = (code: number) => graphRefusal("Instagram", 400, JSON.stringify({ error: { message: "no", code } }))

describe("invitations to a shared Instagram post", () => {
  it("are listed for the account's owner", async () => {
    expect((await get()).json()).toEqual({ invites: [{ id: "17", from: "dana" }] })
    expect(list).toHaveBeenCalledWith("tok", "900")
    expect(filters).toEqual([["user_id", "u1"], ["id", ID]])
  })

  it("are accepted or declined", async () => {
    expect((await reply("17", { accept: false })).json()).toEqual({ data: { id: "17", accepted: false } })
    expect(answer).toHaveBeenCalledWith("tok", "900", "17", false)
    expect((await reply("17", {})).statusCode).toBe(400)
    expect((await reply("me%2Ffeed", { accept: true })).statusCode).toBe(404)
    expect(answer).toHaveBeenCalledTimes(1)
  })

  it("are refused to a stranger, a connected app, and an account that has none", async () => {
    row = null
    expect((await get()).statusCode).toBe(404)
    row = { id: ID, platform: "instagram-standalone" }
    expect((await get()).json().error.code).toBe("not_supported")
    caller = {}
    expect((await get()).statusCode).toBe(401)
    caller = { userId: "u1", appAuthorization: { id: "app" } }
    expect([(await get()).statusCode, (await reply("17", { accept: true })).statusCode, (await auto(["dana"])).statusCode]).toEqual([403, 403, 403])
    expect(answer).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
  })

  it("say what to do when Instagram refuses", async () => {
    list.mockRejectedValue(refusal(190))
    expect((await get()).json().error.code).toBe("reconnect_needed")
    expect(signedOut).toHaveBeenCalledWith(ID, true)
    list.mockRejectedValue(refusal(4))
    const busy = await get()
    expect([busy.statusCode, busy.json().error.code]).toEqual([503, "network_busy"])
    list.mockRejectedValue(refusal(100))
    expect((await get()).json().error.code).toBe("refused")
  })

  it("are accepted alone only from the usernames saved, each once; none stops it", async () => {
    expect((await auto(["@Dana", "dana", "noam_1"])).json()).toEqual({ data: { id: ID, usernames: ["dana", "noam_1"] } })
    expect(saved).toEqual({ collab_accept_from: ["dana", "noam_1"] })
    await auto([])
    expect(saved).toEqual({ collab_accept_from: null })
    expect((await auto(["two words"])).statusCode).toBe(400)
  })

  it("wait for the database to have the list", async () => {
    setSocialAutoAcceptReadyForTests(false)
    expect((await auto(["dana"])).statusCode).toBe(503)
    expect(saved).toBeUndefined()
  })
})
