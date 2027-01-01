import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Rule } from "../rules.js"

const store = vi.hoisted(() => ({
  rulesForConnection: vi.fn(),
  alreadySentForComment: vi.fn(),
  dmsSentThisMonth: vi.fn(),
  privateRepliesLastHour: vi.fn(),
  ruleAnsweredRecently: vi.fn(),
  recordSend: vi.fn(),
  touchContact: vi.fn(),
}))
const pages = vi.hoisted(() => ({ pagesForPageId: vi.fn(), usablePageToken: vi.fn(), markPageReconnectNeeded: vi.fn() }))
const pageGraph = vi.hoisted(() => ({
  sendPagePrivateReply: vi.fn(),
  sendPageMessage: vi.fn(),
  replyToPageComment: vi.fn(),
  readPageComment: vi.fn(),
  isPageAuthError: (r: { code: number | null; status: number }) => r.code === 190 || r.status === 401,
}))
const gates = vi.hoisted(() => ({ enabled: vi.fn(), allowance: vi.fn() }))

vi.mock("../store.js", () => store)
vi.mock("../page-store.js", () => pages)
vi.mock("../page-graph.js", () => pageGraph)
vi.mock("../config.js", () => ({ AUTOREPLY_PLATFORM: "instagram-standalone", autoreplyEnabledFor: gates.enabled }))
vi.mock("../limits.js", () => ({ autoreplyAllowance: gates.allowance, PRIVATE_REPLIES_PER_HOUR: 750 }))

import { handleFacebookEvent } from "../facebook-engine.js"

const PAGE_ID = "1001"
const NOW = new Date("2026-12-30T12:00:00Z")
const page = { id: "row-1", user_id: "user-1", connection_id: "conn-1", page_id: PAGE_ID, page_name: "P", instagram_account_id: "ig", access_token_encrypted: "e", token_expires_at: null, reconnect_needed: false }
const rule = (over: Partial<Rule> = {}): Rule => ({
  id: "rule-1", connectionId: "conn-1", name: "Guide", channel: "facebook", trigger: "comment", keywords: ["guide"], matchMode: "contains", mediaIds: [],
  publicReply: "Check Messenger!", dmText: "Here is the guide", dmButton: null, active: true, createdAt: "", updatedAt: "", ...over,
})
const comment = (over: Record<string, unknown> = {}) => ({
  kind: "fb_comment" as const, key: "k", pageId: PAGE_ID, commentId: "1001_5_7", postId: "1001_5", text: "guide please", fromId: "u1", fromName: "Dana", ...over,
})
const message = (over: Record<string, unknown> = {}) => ({
  kind: "fb_message" as const, key: "m", pageId: PAGE_ID, senderId: "psid-1", mid: "m.1", text: "guide", echo: false, timestampMs: NOW.getTime() - 60_000, ...over,
})
const meta = { eventId: "ev-1", receivedAt: NOW, now: NOW }

beforeEach(() => {
  vi.clearAllMocks()
  pages.pagesForPageId.mockResolvedValue([page])
  pages.usablePageToken.mockResolvedValue("page-tok")
  store.rulesForConnection.mockResolvedValue([rule()])
  store.alreadySentForComment.mockResolvedValue(false)
  store.dmsSentThisMonth.mockResolvedValue(0)
  store.privateRepliesLastHour.mockResolvedValue(0)
  store.ruleAnsweredRecently.mockResolvedValue(false)
  gates.enabled.mockResolvedValue(true)
  gates.allowance.mockResolvedValue({ monthlyDms: 500, accounts: 1, rules: 3 })
  pageGraph.sendPagePrivateReply.mockResolvedValue({ ok: true, id: "mid-1" })
  pageGraph.sendPageMessage.mockResolvedValue({ ok: true, id: "mid-2" })
  pageGraph.replyToPageComment.mockResolvedValue({ ok: true, id: "c-2" })
})

describe("Facebook Page comments", () => {
  it("sends one private reply from the Page and the public reply, both recorded on Facebook", async () => {
    expect(await handleFacebookEvent(comment(), meta)).toBe("processed")
    expect(pageGraph.sendPagePrivateReply).toHaveBeenCalledWith(PAGE_ID, "page-tok", "1001_5_7", "Here is the guide", null)
    expect(pageGraph.replyToPageComment).toHaveBeenCalledWith("1001_5_7", "page-tok", "Check Messenger!")
    expect(store.recordSend.mock.calls.map((c) => [c[0].kind, c[0].status, c[0].channel, c[0].connectionId])).toEqual([
      ["private_reply", "sent", "facebook", "conn-1"],
      ["public_reply", "sent", "facebook", "conn-1"],
    ])
  })

  it("never answers the Page's own comment", async () => {
    expect(await handleFacebookEvent(comment({ fromId: PAGE_ID }), meta)).toBe("ignored")
    expect(pageGraph.sendPagePrivateReply).not.toHaveBeenCalled()
  })

  it("answers only with the account's Facebook rules", async () => {
    store.rulesForConnection.mockResolvedValue([rule({ channel: "instagram" })])
    expect(await handleFacebookEvent(comment(), meta)).toBe("ignored")
  })

  it("holds a post-limited rule to its posts", async () => {
    store.rulesForConnection.mockResolvedValue([rule({ mediaIds: ["1001_9"] })])
    expect(await handleFacebookEvent(comment(), meta)).toBe("ignored")
    store.rulesForConnection.mockResolvedValue([rule({ mediaIds: ["1001_5"] })])
    expect(await handleFacebookEvent(comment(), meta)).toBe("processed")
  })

  it("sends nothing twice for one comment, and nothing after 7 days", async () => {
    store.alreadySentForComment.mockResolvedValue(true)
    await handleFacebookEvent(comment(), meta)
    expect(pageGraph.sendPagePrivateReply).not.toHaveBeenCalled()
    store.alreadySentForComment.mockResolvedValue(false)
    await handleFacebookEvent(comment(), { ...meta, receivedAt: new Date(NOW.getTime() - 8 * 86_400_000) })
    expect(store.recordSend).toHaveBeenCalledWith(expect.objectContaining({ status: "skipped", reason: "older_than_7_days", channel: "facebook" }))
  })

  it("does not reply publicly under a reply to another comment", async () => {
    await handleFacebookEvent(comment({ parentId: "1001_5_1" }), meta)
    expect(pageGraph.sendPagePrivateReply).toHaveBeenCalled()
    expect(pageGraph.replyToPageComment).not.toHaveBeenCalled()
  })

  it("records a failure when the Page token can no longer be used", async () => {
    pages.usablePageToken.mockResolvedValue(null)
    await handleFacebookEvent(comment(), meta)
    expect(pageGraph.sendPagePrivateReply).not.toHaveBeenCalled()
    expect(store.recordSend).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", reason: "page_reconnect_needed" }))
  })

  it("holds to the plan's monthly allowance", async () => {
    store.dmsSentThisMonth.mockResolvedValue(500)
    await handleFacebookEvent(comment(), meta)
    expect(store.recordSend).toHaveBeenCalledWith(expect.objectContaining({ status: "skipped", reason: "monthly_allowance" }))
  })

  it("is silent for an owner the rollout does not include, and for a Page linked to no account", async () => {
    gates.enabled.mockResolvedValue(false)
    expect(await handleFacebookEvent(comment(), meta)).toBe("ignored")
    gates.enabled.mockResolvedValue(true)
    pages.pagesForPageId.mockResolvedValue([])
    expect(await handleFacebookEvent(comment(), meta)).toBe("ignored")
  })
})

describe("Facebook Page comments sent without their words", () => {
  // Seen live on a Page reel: the feed webhook had no `message`; Graph had "nodarotest".
  const bare = (over: Record<string, unknown> = {}) => comment({ text: "", ...over })

  beforeEach(() => {
    store.rulesForConnection.mockResolvedValue([rule({ keywords: ["nodarotest"] })])
    pageGraph.readPageComment.mockResolvedValue({ ok: true, message: "nodarotest", fromId: "u1", fromName: "Dana" })
  })

  it("reads the words from Graph with the Page token before matching, and answers", async () => {
    expect(await handleFacebookEvent(bare(), meta)).toBe("processed")
    expect(pageGraph.readPageComment).toHaveBeenCalledWith("1001_5_7", "page-tok")
    expect(pageGraph.sendPagePrivateReply).toHaveBeenCalledWith(PAGE_ID, "page-tok", "1001_5_7", "Here is the guide", null)
  })

  it("does not read Graph when the webhook carried the words", async () => {
    await handleFacebookEvent(comment({ text: "nodarotest" }), meta)
    expect(pageGraph.readPageComment).not.toHaveBeenCalled()
  })

  it("does not read Graph when the account has no Facebook comment rule", async () => {
    store.rulesForConnection.mockResolvedValue([rule({ channel: "instagram" })])
    expect(await handleFacebookEvent(bare(), meta)).toBe("ignored")
    expect(pageGraph.readPageComment).not.toHaveBeenCalled()
  })

  it("fills in a missing author, and never answers the Page's own comment", async () => {
    expect(await handleFacebookEvent(bare({ fromId: "", fromName: undefined }), meta)).toBe("processed")
    expect(store.recordSend).toHaveBeenCalledWith(expect.objectContaining({ recipientId: "u1", recipientUsername: "Dana" }))
    vi.clearAllMocks()
    pageGraph.readPageComment.mockResolvedValue({ ok: true, message: "nodarotest", fromId: PAGE_ID })
    expect(await handleFacebookEvent(bare({ fromId: "" }), meta)).toBe("ignored")
    expect(pageGraph.sendPagePrivateReply).not.toHaveBeenCalled()
  })

  it("does not answer when the author stays unknown", async () => {
    pageGraph.readPageComment.mockResolvedValue({ ok: true, message: "nodarotest" })
    const onProblem = vi.fn()
    expect(await handleFacebookEvent(bare({ fromId: "" }), { ...meta, onProblem })).toBe("ignored")
    expect(pageGraph.sendPagePrivateReply).not.toHaveBeenCalled()
    expect(onProblem).toHaveBeenCalledWith("comment author unknown")
  })

  it("treats a failed read as no words, and says why", async () => {
    pageGraph.readPageComment.mockResolvedValue({ ok: false, error: "Unsupported get request", code: 100, status: 400 })
    const onProblem = vi.fn()
    expect(await handleFacebookEvent(bare(), { ...meta, onProblem })).toBe("ignored")
    expect(onProblem).toHaveBeenCalledWith("comment text could not be read: Unsupported get request")
    expect(pages.markPageReconnectNeeded).not.toHaveBeenCalled()
    expect(pageGraph.sendPagePrivateReply).not.toHaveBeenCalled()
  })

  it("still answers a no-keyword rule when the read fails", async () => {
    store.rulesForConnection.mockResolvedValue([rule({ keywords: [] })])
    pageGraph.readPageComment.mockResolvedValue({ ok: false, error: "boom", code: null, status: 500 })
    expect(await handleFacebookEvent(bare(), meta)).toBe("processed")
  })

  it("marks the Page to connect again when Meta no longer accepts its token", async () => {
    pageGraph.readPageComment.mockResolvedValue({ ok: false, error: "Error validating access token", code: 190, status: 400 })
    const onProblem = vi.fn()
    expect(await handleFacebookEvent(bare(), { ...meta, onProblem })).toBe("ignored")
    expect(pages.markPageReconnectNeeded).toHaveBeenCalledWith("row-1")
    expect(onProblem).toHaveBeenCalledWith(expect.stringContaining("Error validating access token"))
  })

  it("does not read Graph with a Page token that can no longer be used", async () => {
    pages.usablePageToken.mockResolvedValue(null)
    const onProblem = vi.fn()
    expect(await handleFacebookEvent(bare(), { ...meta, onProblem })).toBe("ignored")
    expect(pageGraph.readPageComment).not.toHaveBeenCalled()
    expect(onProblem).toHaveBeenCalledWith("comment text not read: page_reconnect_needed")
  })

  it("reads once, with the next linked account's token when the first cannot be used", async () => {
    const second = { ...page, id: "row-2", user_id: "user-2", connection_id: "conn-2" }
    pages.pagesForPageId.mockResolvedValue([page, second])
    pages.usablePageToken.mockImplementation(async (p: { id: string }) => (p.id === "row-1" ? null : "tok-2"))
    store.rulesForConnection.mockImplementation(async (id: string) => [rule({ connectionId: id, keywords: id === "conn-1" ? ["other"] : ["nodarotest"] })])
    expect(await handleFacebookEvent(bare(), meta)).toBe("processed")
    expect(pageGraph.readPageComment).toHaveBeenCalledTimes(1)
    expect(pageGraph.readPageComment).toHaveBeenCalledWith("1001_5_7", "tok-2")
    expect(pageGraph.sendPagePrivateReply).toHaveBeenCalledWith(PAGE_ID, "tok-2", "1001_5_7", "Here is the guide", null)
  })
})

describe("Messenger messages", () => {
  beforeEach(() => store.rulesForConnection.mockResolvedValue([rule({ trigger: "dm", publicReply: null })]))

  it("answers inside 24 hours from the Page and records the person's message", async () => {
    expect(await handleFacebookEvent(message(), meta)).toBe("processed")
    expect(store.touchContact).toHaveBeenCalledWith("user-1", "conn-1", "psid-1", { inboundAt: new Date(NOW.getTime() - 60_000) })
    expect(pageGraph.sendPageMessage).toHaveBeenCalledWith(PAGE_ID, "page-tok", "psid-1", "Here is the guide", null)
  })

  it("does not answer outside 24 hours, echoes, or twice a day", async () => {
    await handleFacebookEvent(message({ timestampMs: NOW.getTime() - 25 * 3_600_000 }), meta)
    expect(store.recordSend).toHaveBeenCalledWith(expect.objectContaining({ status: "skipped", reason: "outside_24_hours" }))
    expect(await handleFacebookEvent(message({ echo: true }), meta)).toBe("ignored")
    store.ruleAnsweredRecently.mockResolvedValue(true)
    await handleFacebookEvent(message(), meta)
    expect(pageGraph.sendPageMessage).not.toHaveBeenCalled()
  })
})
