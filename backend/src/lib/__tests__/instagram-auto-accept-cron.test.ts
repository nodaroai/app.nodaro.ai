import { beforeEach, describe, expect, it, vi } from "vitest"

type Row = Record<string, unknown> & { id: string }
let rows: Row[]
const filters: unknown[][] = []
vi.mock("../supabase.js", () => ({
  supabase: {
    from: () => {
      let after = ""
      let id = ""
      const query: Record<string, unknown> = {}
      const chain = (name: string) => (...args: unknown[]) => { filters.push([name, ...args]); return query }
      return Object.assign(query, {
        select: chain("select"), eq: (column: string, value: string) => { if (column === "id") id = value; return query }, maybeSingle: async () => ({ data: rows.find((row) => row.id === id) ?? null, error: null }), not: chain("not"), order: chain("order"), limit: chain("limit"),
        gt: (_column: string, id: string) => { after = id; return query },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows.filter((row) => row.id > after).slice(0, 200), error: null }).then(resolve),
      })
    },
  },
}))
const lock = vi.fn()
vi.mock("../queue.js", () => ({ redis: { set: (...args: unknown[]) => lock(...args) } }))
const gate = { on: true }
vi.mock("../config.js", async (original) => ({ ...(await original<Record<string, unknown>>()), scheduleTriggersEnabled: () => gate.on }))
const token = vi.fn()
const signedOut = vi.fn()
vi.mock("../../services/social/connection-token.js", () => ({
  usableAccessToken: (...args: unknown[]) => token(...args),
  markReconnectNeeded: (...args: unknown[]) => signedOut(...args),
}))
const list = vi.fn()
const accept = vi.fn()
vi.mock("../../services/social/platforms/instagram-invites.js", () => ({
  listInstagramInvites: (...args: unknown[]) => list(...args),
  answerInstagramInvite: (...args: unknown[]) => accept(...args),
}))

import { graphRefusal } from "../../services/social/platforms/graph-error.js"
import { acceptChosenInvites, startInstagramAutoAcceptCron, stopInstagramAutoAcceptCron } from "../instagram-auto-accept-cron.js"
import { setSocialAutoAcceptReadyForTests } from "../social-auto-accept-column.js"

const account = (id: string, names: string[]): Row => ({ id, access_token_encrypted: "t1", platform: "instagram", platform_user_id: `ig-${id}`, collab_accept_from: names })
const refused = (code: number) => graphRefusal("Instagram", 400, JSON.stringify({ error: { message: "no", code } }))

beforeEach(() => {
  rows = [account("a", ["dana"])]
  filters.length = 0
  gate.on = true
  setSocialAutoAcceptReadyForTests(true)
  lock.mockReset().mockResolvedValue("OK")
  token.mockReset().mockResolvedValue("tok")
  signedOut.mockReset()
  list.mockReset().mockResolvedValue([{ id: "1", from: "dana" }, { id: "2", from: "stranger" }])
  accept.mockReset().mockResolvedValue(undefined)
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("accepting invitations from chosen accounts", () => {
  it("accepts the chosen username's invitation and leaves a stranger's waiting", async () => {
    expect(await acceptChosenInvites()).toBe(1)
    expect(accept.mock.calls).toEqual([["tok", "ig-a", "1", true]])
    expect(filters).toContainEqual(["not", "collab_accept_from", "is", null])
  })

  it("reads nothing for an account whose owner chose nobody", async () => {
    rows = [account("a", [])]
    await acceptChosenInvites()
    expect(list).not.toHaveBeenCalled()
  })

  it("is done by one server a round, and only once the database has the list", async () => {
    lock.mockResolvedValue(null)
    expect(await acceptChosenInvites()).toBe(0)
    setSocialAutoAcceptReadyForTests(false)
    lock.mockClear()
    expect(await acceptChosenInvites()).toBe(0)
    expect(lock).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
  })

  it("goes on past an invitation taken back, and past an account that fails", async () => {
    rows = [account("a", ["dana"]), account("b", ["dana"])]
    list.mockResolvedValueOnce([{ id: "1", from: "dana" }, { id: "3", from: "dana" }])
    accept.mockRejectedValueOnce(refused(100))
    expect(await acceptChosenInvites()).toBe(2)
    list.mockReset().mockRejectedValueOnce(new Error("down")).mockResolvedValue([{ id: "1", from: "dana" }])
    expect(await acceptChosenInvites()).toBe(1)
    expect(signedOut).not.toHaveBeenCalled()
  })

  it("a name removed, or an account disconnected, during the round is not acted on", async () => {
    list.mockImplementation(async () => { rows = [account("a", ["noam"])]; return [{ id: "1", from: "dana" }] })
    expect(await acceptChosenInvites()).toBe(0)
    rows = [account("a", ["dana"])]
    list.mockImplementation(async () => { rows = []; return [{ id: "1", from: "dana" }] })
    expect(await acceptChosenInvites()).toBe(0)
    expect(accept).not.toHaveBeenCalled()
  })

  it("one invitation Instagram fails on does not hold back the next", async () => {
    list.mockResolvedValue([{ id: "1", from: "dana" }, { id: "3", from: "dana" }])
    accept.mockRejectedValueOnce(new Error("Instagram answered 500"))
    expect(await acceptChosenInvites()).toBe(1)
  })

  it("does not ask to reconnect an account signed in again meanwhile", async () => {
    list.mockImplementation(async () => { rows = [{ ...account("a", ["dana"]), access_token_encrypted: "t2" }]; throw refused(190) })
    await acceptChosenInvites()
    expect(signedOut).not.toHaveBeenCalled()
  })

  it("stops an account at Instagram's daily limit, and marks one that was signed out", async () => {
    list.mockResolvedValue([{ id: "1", from: "dana" }, { id: "3", from: "dana" }])
    accept.mockRejectedValue(refused(4))
    await acceptChosenInvites()
    expect(accept).toHaveBeenCalledTimes(1)
    list.mockRejectedValue(refused(190))
    await acceptChosenInvites()
    expect(signedOut).toHaveBeenCalledWith("a", true)
  })

  it("reads past the first page of accounts", async () => {
    rows = Array.from({ length: 201 }, (_, n) => account(String(n).padStart(4, "0"), ["dana"]))
    expect(await acceptChosenInvites()).toBe(201)
  })

  it("never runs where scheduled posts are not published", () => {
    const timer = vi.spyOn(globalThis, "setInterval")
    gate.on = false
    startInstagramAutoAcceptCron()
    expect(timer).not.toHaveBeenCalled()
    gate.on = true
    startInstagramAutoAcceptCron()
    expect(timer).toHaveBeenCalledTimes(1)
    stopInstagramAutoAcceptCron()
  })
})
