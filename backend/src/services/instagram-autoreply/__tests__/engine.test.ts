import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Rule } from "../rules.js"

const store = vi.hoisted(() => ({
  connectionsForIgAccount: vi.fn(),
  connectionsByIds: vi.fn(),
  rulesForConnection: vi.fn(),
  alreadySentForComment: vi.fn(),
  dmsSentThisMonth: vi.fn(),
  privateRepliesLastHour: vi.fn(),
  ruleAnsweredRecently: vi.fn(),
  recordSend: vi.fn(),
  touchContact: vi.fn(),
}))
const graph = vi.hoisted(() => ({ sendPrivateReply: vi.fn(), sendDirectMessage: vi.fn(), replyToComment: vi.fn() }))
const gates = vi.hoisted(() => ({ enabled: vi.fn(), allowance: vi.fn() }))
const pages = vi.hoisted(() => ({ linkedPage: vi.fn(), pagesForPageId: vi.fn(), usablePageToken: vi.fn() }))
const pageGraph = vi.hoisted(() => ({ sendPagePrivateReply: vi.fn(), sendPageMessage: vi.fn() }))
const facebook = vi.hoisted(() => ({ handleFacebookEvent: vi.fn() }))

vi.mock("../store.js", () => store)
vi.mock("../graph.js", () => graph)
vi.mock("../page-store.js", () => pages)
vi.mock("../page-graph.js", () => pageGraph)
vi.mock("../facebook-engine.js", () => facebook)
vi.mock("../config.js", () => ({ AUTOREPLY_PLATFORM: "instagram-standalone", autoreplyEnabledFor: gates.enabled }))
vi.mock("../limits.js", () => ({ autoreplyAllowance: gates.allowance, PRIVATE_REPLIES_PER_HOUR: 750 }))
vi.mock("../../social/connection-token.js", () => ({ usableAccessToken: vi.fn(async () => "tok") }))

import { handleEvent, isOwnEvent } from "../engine.js"

const IG = "ig-1"
const NOW = new Date("2026-12-30T12:00:00Z")
const connection = { id: "conn-1", user_id: "user-1", platform: "instagram-standalone", platform_user_id: IG }
const rule = (over: Partial<Rule> = {}): Rule => ({
  id: "rule-1", connectionId: "conn-1", name: "Guide", channel: "instagram", trigger: "comment", keywords: ["guide"], matchMode: "contains", mediaIds: [],
  publicReply: "Check your messages!", dmText: "Here is the guide", dmButton: null, active: true, createdAt: "", updatedAt: "", ...over,
})
const comment = (over: Record<string, unknown> = {}) => ({
  kind: "comment" as const, key: "k", igAccountId: IG, commentId: "c1", text: "guide please", fromId: "u1", fromUsername: "dana", live: false, ...over,
})
const meta = { eventId: "ev-1", receivedAt: NOW, now: NOW }

beforeEach(() => {
  vi.clearAllMocks()
  store.connectionsForIgAccount.mockResolvedValue([connection])
  store.rulesForConnection.mockResolvedValue([rule()])
  store.alreadySentForComment.mockResolvedValue(false)
  store.dmsSentThisMonth.mockResolvedValue(0)
  store.privateRepliesLastHour.mockResolvedValue(0)
  store.ruleAnsweredRecently.mockResolvedValue(false)
  gates.enabled.mockResolvedValue(true)
  gates.allowance.mockResolvedValue({ monthlyDms: 500, accounts: 1, rules: 3 })
  graph.sendPrivateReply.mockResolvedValue({ ok: true, id: "mid-1" })
  graph.sendDirectMessage.mockResolvedValue({ ok: true, id: "mid-2" })
  graph.replyToComment.mockResolvedValue({ ok: true, id: "rep-1" })
  pages.linkedPage.mockResolvedValue(null)
  pages.pagesForPageId.mockResolvedValue([])
  pages.usablePageToken.mockResolvedValue("page-tok")
  pageGraph.sendPagePrivateReply.mockResolvedValue({ ok: true, id: "mid-p1" })
  pageGraph.sendPageMessage.mockResolvedValue({ ok: true, id: "mid-p2" })
  facebook.handleFacebookEvent.mockResolvedValue("processed")
})

describe("comments", () => {
  it("sends one private reply and the public reply, and records both", async () => {
    expect(await handleEvent(comment(), meta)).toBe("processed")
    expect(graph.sendPrivateReply).toHaveBeenCalledWith(IG, "tok", "c1", "Here is the guide", null)
    expect(graph.replyToComment).toHaveBeenCalledWith("c1", "tok", "Check your messages!")
    expect(store.recordSend.mock.calls.map((c) => [c[0].kind, c[0].status])).toEqual([["private_reply", "sent"], ["public_reply", "sent"]])
  })

  it("never answers the account's own comment", async () => {
    expect(await handleEvent(comment({ fromId: IG }), meta)).toBe("ignored")
    expect(graph.sendPrivateReply).not.toHaveBeenCalled()
  })

  it("sends nothing twice for the same comment", async () => {
    store.alreadySentForComment.mockResolvedValue(true)
    await handleEvent(comment(), meta)
    expect(graph.sendPrivateReply).not.toHaveBeenCalled()
  })

  it("pauses past the monthly allowance and records why", async () => {
    store.dmsSentThisMonth.mockResolvedValue(500)
    await handleEvent(comment(), meta)
    expect(graph.sendPrivateReply).not.toHaveBeenCalled()
    expect(store.recordSend).toHaveBeenCalledWith(expect.objectContaining({ status: "skipped", reason: "monthly_allowance" }))
  })

  it("holds to the hourly cap", async () => {
    store.privateRepliesLastHour.mockResolvedValue(750)
    await handleEvent(comment(), meta)
    expect(store.recordSend).toHaveBeenCalledWith(expect.objectContaining({ status: "skipped", reason: "hourly_cap" }))
  })

  it("skips a comment older than 7 days", async () => {
    await handleEvent(comment(), { ...meta, receivedAt: new Date(NOW.getTime() - 8 * 86_400_000) })
    expect(store.recordSend).toHaveBeenCalledWith(expect.objectContaining({ status: "skipped", reason: "older_than_7_days" }))
  })

  it("does not reply publicly under a reply or a live comment", async () => {
    await handleEvent(comment({ parentId: "c0" }), meta)
    await handleEvent(comment({ live: true }), meta)
    expect(graph.replyToComment).not.toHaveBeenCalled()
  })

  it("ignores everything for an owner the rollout does not include", async () => {
    gates.enabled.mockResolvedValue(false)
    expect(await handleEvent(comment(), meta)).toBe("ignored")
    expect(graph.sendPrivateReply).not.toHaveBeenCalled()
  })

  it("is ignored when no rule matches", async () => {
    expect(await handleEvent(comment({ text: "nice photo" }), meta)).toBe("ignored")
  })
})

describe("direct messages", () => {
  const message = (over: Record<string, unknown> = {}) => ({
    kind: "message" as const, key: "m", igAccountId: IG, senderId: "u2", recipientId: IG, mid: "x", text: "guide", echo: false, timestampMs: NOW.getTime() - 60_000, ...over,
  })

  beforeEach(() => store.rulesForConnection.mockResolvedValue([rule({ trigger: "dm", publicReply: null })]))

  it("answers inside the 24-hour window and records the person's message", async () => {
    expect(await handleEvent(message(), meta)).toBe("processed")
    expect(store.touchContact).toHaveBeenCalledWith("user-1", "conn-1", "u2", { inboundAt: new Date(NOW.getTime() - 60_000) })
    expect(graph.sendDirectMessage).toHaveBeenCalledWith(IG, "tok", "u2", "Here is the guide", null)
  })

  it("does not answer outside 24 hours, echoes, or twice a day", async () => {
    await handleEvent(message({ timestampMs: NOW.getTime() - 25 * 3_600_000 }), meta)
    expect(store.recordSend).toHaveBeenCalledWith(expect.objectContaining({ status: "skipped", reason: "outside_24_hours" }))
    expect(isOwnEvent(message({ echo: true }))).toBe(true)
    store.ruleAnsweredRecently.mockResolvedValue(true)
    await handleEvent(message(), meta)
    expect(graph.sendDirectMessage).not.toHaveBeenCalled()
  })
})

describe("an account linked to a Facebook Page", () => {
  const PAGE = { id: "row-1", connection_id: "conn-1", user_id: "user-1", page_id: "page-9", reconnect_needed: false }
  const message = { kind: "message" as const, key: "m", igAccountId: IG, senderId: "u2", recipientId: IG, mid: "x", text: "guide", echo: false, timestampMs: NOW.getTime() - 60_000 }

  it("sends its private replies from the Page with the Page token, and the public reply as before", async () => {
    pages.linkedPage.mockResolvedValue(PAGE)
    expect(await handleEvent(comment(), meta)).toBe("processed")
    expect(pageGraph.sendPagePrivateReply).toHaveBeenCalledWith("page-9", "page-tok", "c1", "Here is the guide", null)
    expect(graph.sendPrivateReply).not.toHaveBeenCalled()
    expect(graph.replyToComment).toHaveBeenCalledWith("c1", "tok", "Check your messages!")
  })

  it("answers its direct messages from the Page", async () => {
    pages.linkedPage.mockResolvedValue(PAGE)
    store.rulesForConnection.mockResolvedValue([rule({ trigger: "dm", publicReply: null })])
    await handleEvent(message, meta)
    expect(pageGraph.sendPageMessage).toHaveBeenCalledWith("page-9", "page-tok", "u2", "Here is the guide", null)
    expect(graph.sendDirectMessage).not.toHaveBeenCalled()
  })

  it("falls back to the account itself when the Page token can no longer be used", async () => {
    pages.linkedPage.mockResolvedValue(PAGE)
    pages.usablePageToken.mockResolvedValue(null)
    await handleEvent(comment(), meta)
    expect(graph.sendPrivateReply).toHaveBeenCalledWith(IG, "tok", "c1", "Here is the guide", null)
  })

  it("reaches the linked accounts when the delivery names the Page instead of the account", async () => {
    store.connectionsForIgAccount.mockResolvedValue([])
    pages.pagesForPageId.mockResolvedValue([PAGE])
    store.connectionsByIds.mockResolvedValue([connection])
    expect(await handleEvent(comment({ igAccountId: "page-9" }), meta)).toBe("processed")
    expect(store.connectionsByIds).toHaveBeenCalledWith(["conn-1"])
  })

  it("answers Instagram events only with the account's Instagram rules", async () => {
    store.rulesForConnection.mockResolvedValue([rule({ channel: "facebook" })])
    expect(await handleEvent(comment(), meta)).toBe("ignored")
    expect(graph.sendPrivateReply).not.toHaveBeenCalled()
  })

  it("hands Facebook Page events to the Page engine", async () => {
    const event = { kind: "fb_comment" as const, key: "k", pageId: "page-9", commentId: "c9", text: "guide", fromId: "u9" }
    expect(await handleEvent(event, meta)).toBe("processed")
    expect(facebook.handleFacebookEvent).toHaveBeenCalledWith(event, meta)
  })
})
