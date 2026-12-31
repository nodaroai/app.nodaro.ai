import { describe, it, expect, vi } from "vitest"
import { createClient, StaticTokenAuth, NotFoundError } from "../../index.js"
import type { InstagramAutoreplyRule, InstagramAutoreplyStatus } from "../../index.js"

function mockOk<T>(body: T, status = 200) {
  return Promise.resolve({ ok: true, status, json: async () => body } as unknown as Response)
}

function mockError(status: number, code: string, message: string) {
  return Promise.resolve({
    ok: false,
    status,
    json: async () => ({ error: { code, message } }),
    text: async () => JSON.stringify({ error: { code, message } }),
    headers: new Headers({ "content-type": "application/json" }),
  } as unknown as Response)
}

function client(fetchMock: ReturnType<typeof vi.fn>) {
  return createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock as unknown as typeof fetch })
}

function call(fetchMock: ReturnType<typeof vi.fn>, n = 0) {
  const [url, init] = fetchMock.mock.calls[n] as [string, { method: string; body?: string }]
  return { url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined }
}

const CONNECTION = "00000000-0000-4000-8000-0000000000c1"
const BASE = "https://api.example.com/v1/instagram/autoreply"

const RULE: InstagramAutoreplyRule = {
  id: "00000000-0000-4000-8000-0000000000r1",
  connectionId: CONNECTION,
  name: "Price list",
  channel: "instagram",
  trigger: "comment",
  keywords: ["price"],
  matchMode: "contains",
  mediaIds: [],
  publicReply: "Sent you a message!",
  dmText: "Here is the price list",
  dmButton: { title: "Open", url: "https://example.com/prices" },
  active: true,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
}

describe("instagramAutoreply resource", () => {
  it("status() GETs the status", async () => {
    const status: InstagramAutoreplyStatus = {
      enabled: true,
      mode: "on",
      allowance: { monthlyDms: 500, accounts: 1, rules: 3 },
      usage: { dmsThisMonth: 12, periodStart: "2026-12-01T00:00:00Z" },
      paused: false,
    }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk(status))
    const out = await client(fetchMock).instagramAutoreply.status()

    expect(call(fetchMock)).toMatchObject({ url: `${BASE}/status`, method: "GET" })
    expect(out).toEqual(status)
  })

  it("accounts() unwraps the account list", async () => {
    const account = { connectionId: CONNECTION, igUserId: "1784", username: "shop", avatarUrl: null, reconnectNeeded: false }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ accounts: [account] }))
    const out = await client(fetchMock).instagramAutoreply.accounts()

    expect(call(fetchMock)).toMatchObject({ url: `${BASE}/accounts`, method: "GET" })
    expect(out).toEqual([account])
  })

  it("resubscribe() POSTs to the account's subscribe route", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ success: true }))
    await client(fetchMock).instagramAutoreply.resubscribe(CONNECTION)

    expect(call(fetchMock)).toMatchObject({ url: `${BASE}/accounts/${CONNECTION}/subscribe`, method: "POST" })
  })

  it("facebookPageConnectUrl() asks for the Pages login of the Instagram provider", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ url: "https://www.facebook.com/v25.0/dialog/oauth?config_id=p" }))
    expect(await client(fetchMock).instagramAutoreply.facebookPageConnectUrl()).toBe("https://www.facebook.com/v25.0/dialog/oauth?config_id=p")
    expect(call(fetchMock)).toMatchObject({ url: "https://api.example.com/v1/social/auth-url?platform=instagram-standalone&variant=pages", method: "GET" })
  })

  it("createRule() sends a Facebook rule's channel", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ rule: { ...RULE, channel: "facebook" } }, 201))
    const input = { connectionId: CONNECTION, name: "FB", channel: "facebook" as const, trigger: "dm" as const, dmText: "Hi" }
    const out = await client(fetchMock).instagramAutoreply.createRule(input)
    expect(call(fetchMock).body).toEqual(input)
    expect(out.channel).toBe("facebook")
  })

  it("listRules() sends connectionId only when given", async () => {
    const fetchMock = vi.fn()
      .mockReturnValueOnce(mockOk({ rules: [RULE] }))
      .mockReturnValueOnce(mockOk({ rules: [] }))
    const ig = client(fetchMock).instagramAutoreply
    expect(await ig.listRules({ connectionId: CONNECTION })).toEqual([RULE])
    expect(await ig.listRules()).toEqual([])

    expect(call(fetchMock, 0).url).toBe(`${BASE}/rules?connectionId=${CONNECTION}`)
    expect(call(fetchMock, 1).url).toBe(`${BASE}/rules`)
  })

  it("createRule() POSTs the input and returns the rule", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ rule: RULE }, 201))
    const input = { connectionId: CONNECTION, name: "Price list", trigger: "comment" as const, keywords: ["price"], dmText: "Here is the price list" }
    const out = await client(fetchMock).instagramAutoreply.createRule(input)

    expect(call(fetchMock)).toEqual({ url: `${BASE}/rules`, method: "POST", body: input })
    expect(out).toEqual(RULE)
  })

  it("updateRule() PATCHes only the fields given", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ rule: { ...RULE, active: false } }))
    const out = await client(fetchMock).instagramAutoreply.updateRule("r/1", { active: false })

    expect(call(fetchMock)).toEqual({ url: `${BASE}/rules/r%2F1`, method: "PATCH", body: { active: false } })
    expect(out.active).toBe(false)
  })

  it("deleteRule() DELETEs the rule", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ success: true }))
    await client(fetchMock).instagramAutoreply.deleteRule(RULE.id)

    expect(call(fetchMock)).toMatchObject({ url: `${BASE}/rules/${RULE.id}`, method: "DELETE" })
  })

  it("testRule() POSTs the sample text and returns the dry run", async () => {
    const result = { matched: true, reason: null, would: { publicReply: "Sent you a message!", dm: { text: "Here is the price list", button: RULE.dmButton } } }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk(result))
    const out = await client(fetchMock).instagramAutoreply.testRule(RULE.id, { text: "what's the price?", mediaId: "m1" })

    expect(call(fetchMock)).toEqual({ url: `${BASE}/rules/${RULE.id}/test`, method: "POST", body: { text: "what's the price?", mediaId: "m1" } })
    expect(out).toEqual(result)
  })

  it("listSends() passes only the filters given", async () => {
    const send = { id: "s1", ruleId: RULE.id, connectionId: CONNECTION, kind: "private_reply", status: "sent", reason: null, recipientUsername: "fan", commentId: "c1", createdAt: "2026-12-02T10:00:00Z" }
    const fetchMock = vi.fn()
      .mockReturnValueOnce(mockOk({ sends: [send] }))
      .mockReturnValueOnce(mockOk({ sends: [] }))
    const ig = client(fetchMock).instagramAutoreply
    expect(await ig.listSends({ connectionId: CONNECTION, status: "failed", limit: 10, before: "2026-12-02T10:00:00Z" })).toEqual([send])
    await ig.listSends()

    const url = new URL(call(fetchMock, 0).url)
    expect(url.pathname).toBe("/v1/instagram/autoreply/sends")
    expect(Object.fromEntries(url.searchParams)).toEqual({ connectionId: CONNECTION, status: "failed", limit: "10", before: "2026-12-02T10:00:00Z" })
    expect(call(fetchMock, 1).url).toBe(`${BASE}/sends`)
  })

  it("stats() GETs the month's counts for one account", async () => {
    const stats = { periodStart: "2026-12-01T00:00:00Z", dmsSent: 3, publicReplies: 2, failed: 0, skipped: 1, allowance: 500, remaining: 497, paused: false, byRule: [{ ruleId: RULE.id, name: RULE.name, sent: 3 }] }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk(stats))
    const out = await client(fetchMock).instagramAutoreply.stats({ connectionId: CONNECTION })

    expect(call(fetchMock)).toMatchObject({ url: `${BASE}/stats?connectionId=${CONNECTION}`, method: "GET" })
    expect(out).toEqual(stats)
  })

  it("a feature that is off for the caller surfaces as a 404 error", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockError(404, "feature_disabled", "Instagram auto-replies are not available"))
    await expect(client(fetchMock).instagramAutoreply.status()).rejects.toBeInstanceOf(NotFoundError)
  })
})
