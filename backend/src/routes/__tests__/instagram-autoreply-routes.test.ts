import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const store = vi.hoisted(() => ({
  connectionsWithRules: vi.fn(),
  countOwnedRules: vi.fn(),
  dmsSentThisMonth: vi.fn(),
  ownedConnection: vi.fn(),
  ownedConnections: vi.fn(),
  ownedRule: vi.fn(),
  ownedRules: vi.fn(),
}))
const gates = vi.hoisted(() => ({ enabled: vi.fn(), allowance: vi.fn() }))
const inserted = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }))

const pages = vi.hoisted(() => ({ linkedPage: vi.fn(), ownedPages: vi.fn(), usablePageToken: vi.fn() }))
const pageGraph = vi.hoisted(() => ({ subscribePageWebhooks: vi.fn() }))

vi.mock("../../services/instagram-autoreply/store.js", () => store)
vi.mock("../../services/instagram-autoreply/page-store.js", () => pages)
vi.mock("../../services/instagram-autoreply/page-graph.js", () => pageGraph)
vi.mock("../../services/instagram-autoreply/config.js", () => ({
  AUTOREPLY_PLATFORM: "instagram-standalone",
  autoreplyEnabledFor: gates.enabled,
  autoreplyMode: () => "testers",
}))
vi.mock("../../services/instagram-autoreply/limits.js", () => ({
  autoreplyAllowance: gates.allowance,
  monthStart: () => new Date("2026-12-01T00:00:00Z"),
}))
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserted.rows = [...inserted.rows, row]
        return {
          select: () => ({
            single: async () => ({
              data: {
                id: "rule-1", user_id: row.user_id, connection_id: row.connection_id, name: row.name, trigger: row.trigger,
                keywords: row.keywords ?? [], match_mode: row.match_mode ?? "contains", media_ids: row.media_ids ?? [],
                public_reply: row.public_reply ?? null, dm_text: row.dm_text, dm_button_title: row.dm_button_title ?? null,
                dm_button_url: row.dm_button_url ?? null, active: row.active ?? true, created_at: "t", updated_at: "t",
              },
              error: null,
            }),
          }),
        }
      },
    }),
  },
}))

import { setAutoreplyFacebookReadyForTests } from "../../lib/autoreply-facebook-column.js"
import { dryRun, instagramAutoreplyRoutes } from "../instagram-autoreply.js"

const CONN = "11111111-1111-4111-8111-111111111111"
let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  inserted.rows = []
  gates.enabled.mockResolvedValue(true)
  gates.allowance.mockResolvedValue({ monthlyDms: 500, accounts: 1, rules: 3 })
  store.dmsSentThisMonth.mockResolvedValue(120)
  store.ownedConnection.mockResolvedValue({ id: CONN, user_id: "user-1", platform_user_id: "ig-1" })
  store.countOwnedRules.mockResolvedValue(0)
  store.connectionsWithRules.mockResolvedValue(new Set())
  pages.linkedPage.mockResolvedValue(null)
  pages.ownedPages.mockResolvedValue([])
  setAutoreplyFacebookReadyForTests(true)
  app = Fastify({ logger: false })
  app.decorateRequest("userId", undefined)
  app.addHook("onRequest", async (req) => {
    ;(req as unknown as { userId?: string }).userId = req.headers["x-user"] as string | undefined
  })
  await app.register(instagramAutoreplyRoutes)
  await app.ready()
})
afterEach(async () => app.close())

const asUser = { "x-user": "user-1" }

describe("instagram auto-reply routes", () => {
  it("status tells the client whether to show the feature, with the month's use", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/instagram/autoreply/status", headers: asUser })
    expect(res.json()).toEqual({
      enabled: true, mode: "testers", allowance: { monthlyDms: 500, accounts: 1, rules: 3 },
      usage: { dmsThisMonth: 120, periodStart: "2026-12-01T00:00:00.000Z" }, paused: false, pagesAvailable: false,
    })
  })

  it("refuses everything else while the feature is off for the account", async () => {
    gates.enabled.mockResolvedValue(false)
    const res = await app.inject({ method: "GET", url: "/v1/instagram/autoreply/rules", headers: asUser })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("feature_disabled")
  })

  it("requires sign-in", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/instagram/autoreply/status" })
    expect(res.statusCode).toBe(401)
  })

  it("creates a rule with lower-cased keywords", async () => {
    const res = await app.inject({
      method: "POST", url: "/v1/instagram/autoreply/rules", headers: asUser,
      payload: { connectionId: CONN, name: "Guide", trigger: "comment", keywords: ["Guide", "guide"], dmText: "Here", dmButton: { title: "Open", url: "https://example.com" } },
    })
    expect(res.statusCode).toBe(201)
    expect(inserted.rows[0]).toMatchObject({ user_id: "user-1", connection_id: CONN, keywords: ["guide"], dm_button_title: "Open" })
    expect(res.json().rule).toMatchObject({ trigger: "comment", keywords: ["guide"], dmButton: { title: "Open", url: "https://example.com" } })
  })

  it("refuses a rule past the plan's limits", async () => {
    store.countOwnedRules.mockResolvedValue(3)
    const res = await app.inject({ method: "POST", url: "/v1/instagram/autoreply/rules", headers: asUser, payload: { connectionId: CONN, name: "x", trigger: "dm", dmText: "y" } })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("plan_limit")
    store.countOwnedRules.mockResolvedValue(0)
    store.connectionsWithRules.mockResolvedValue(new Set(["other-connection"]))
    const second = await app.inject({ method: "POST", url: "/v1/instagram/autoreply/rules", headers: asUser, payload: { connectionId: CONN, name: "x", trigger: "dm", dmText: "y" } })
    expect(second.statusCode).toBe(403)
  })

  it("refuses an http button link and a message too long for Instagram", async () => {
    const http = await app.inject({ method: "POST", url: "/v1/instagram/autoreply/rules", headers: asUser, payload: { connectionId: CONN, name: "x", trigger: "dm", dmText: "y", dmButton: { title: "a", url: "http://example.com" } } })
    expect(http.statusCode).toBe(400)
    const long = await app.inject({ method: "POST", url: "/v1/instagram/autoreply/rules", headers: asUser, payload: { connectionId: CONN, name: "x", trigger: "dm", dmText: "ש".repeat(600) } })
    expect(long.statusCode).toBe(400)
  })
})

describe("instagram auto-reply routes: the linked Facebook Page", () => {
  const PAGE = {
    id: "p-row", user_id: "user-1", connection_id: CONN, page_id: "4242", page_name: "My Page", instagram_account_id: "ig-1",
    access_token_encrypted: "enc", token_expires_at: null, reconnect_needed: false,
  }
  const fbRule = { connectionId: CONN, name: "FB", channel: "facebook", trigger: "comment", dmText: "Hi" }

  afterEach(() => {
    delete process.env.NODARO_CHAT_PAGES_CONFIG_ID
  })

  it("lists each account with its linked Page, or none", async () => {
    store.ownedConnections.mockResolvedValue([
      { id: CONN, platform_user_id: "ig-1", platform_username: "@a", platform_avatar_url: null, reconnect_needed: false },
      { id: "other", platform_user_id: "ig-2", platform_username: "@b", platform_avatar_url: null, reconnect_needed: false },
    ])
    pages.ownedPages.mockResolvedValue([PAGE])
    const res = await app.inject({ method: "GET", url: "/v1/instagram/autoreply/accounts", headers: asUser })
    const [first, second] = res.json().accounts
    expect(first.facebookPage).toEqual({ pageId: "4242", name: "My Page", reconnectNeeded: false })
    expect(second.facebookPage).toBeNull()
    expect(JSON.stringify(res.json())).not.toContain("enc")
  })

  it("offers the Page connect only with its login configuration and the migration in place", async () => {
    const off = await app.inject({ method: "GET", url: "/v1/instagram/autoreply/status", headers: asUser })
    expect(off.json().pagesAvailable).toBe(false)
    process.env.NODARO_CHAT_PAGES_CONFIG_ID = "cfg"
    const env = { NODARO_CHAT_APP_ID: process.env.NODARO_CHAT_APP_ID, NODARO_CHAT_APP_SECRET: process.env.NODARO_CHAT_APP_SECRET, NODARO_CHAT_CONFIG_ID: process.env.NODARO_CHAT_CONFIG_ID }
    process.env.NODARO_CHAT_APP_ID = "a"
    process.env.NODARO_CHAT_APP_SECRET = "b"
    process.env.NODARO_CHAT_CONFIG_ID = "c"
    try {
      const on = await app.inject({ method: "GET", url: "/v1/instagram/autoreply/status", headers: asUser })
      expect(on.json().pagesAvailable).toBe(true)
      setAutoreplyFacebookReadyForTests(false)
      const early = await app.inject({ method: "GET", url: "/v1/instagram/autoreply/status", headers: asUser })
      expect(early.json().pagesAvailable).toBe(false)
    } finally {
      for (const [key, value] of Object.entries(env)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  it("refuses a Facebook rule until the account's Page is connected", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/instagram/autoreply/rules", headers: asUser, payload: fbRule })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("page_not_connected")
    expect(inserted.rows).toHaveLength(0)
  })

  it("saves a Facebook rule on the account once its Page is connected", async () => {
    pages.linkedPage.mockResolvedValue(PAGE)
    const res = await app.inject({ method: "POST", url: "/v1/instagram/autoreply/rules", headers: asUser, payload: fbRule })
    expect(res.statusCode).toBe(201)
    expect(inserted.rows[0]).toMatchObject({ connection_id: CONN, channel: "facebook" })
  })

  it("refuses an unknown channel", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/instagram/autoreply/rules", headers: asUser, payload: { ...fbRule, channel: "groups" } })
    expect(res.statusCode).toBe(400)
  })

  it("moving a rule to Facebook needs the Page too", async () => {
    store.ownedRule.mockResolvedValue({ id: "r1", connectionId: CONN, trigger: "comment", channel: "instagram" })
    const res = await app.inject({ method: "PATCH", url: "/v1/instagram/autoreply/rules/11111111-1111-4111-8111-222222222222", headers: asUser, payload: { channel: "facebook" } })
    expect(res.statusCode).toBe(409)
  })
})

describe("dryRun", () => {
  const rule = {
    id: "r", connectionId: CONN, name: "n", channel: "instagram" as const, trigger: "comment" as const, keywords: ["guide"], matchMode: "contains" as const, mediaIds: ["m1"],
    publicReply: "pub", dmText: "dm", dmButton: null, active: false, createdAt: "", updatedAt: "",
  }
  it("says what would be sent, and why not", () => {
    expect(dryRun(rule, "the guide", "m1")).toMatchObject({ matched: true, would: { publicReply: "pub", dm: { text: "dm", button: null } } })
    expect(dryRun(rule, "the guide", "m1").reason).toMatch(/off/)
    expect(dryRun(rule, "the guide", "m2")).toMatchObject({ matched: false, would: { dm: null } })
    expect(dryRun(rule, "hello", "m1").reason).toMatch(/keyword/)
  })
})
