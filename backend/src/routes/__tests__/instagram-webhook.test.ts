import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createHmac } from "node:crypto"
import Fastify, { type FastifyInstance } from "fastify"

const storeEvent = vi.hoisted(() => vi.fn())
const enqueueIgEvent = vi.hoisted(() => vi.fn())
vi.mock("../../services/instagram-autoreply/store.js", () => ({ storeEvent }))
vi.mock("../../lib/ig-autoreply-queue.js", () => ({ enqueueIgEvent }))

import { instagramWebhookRoutes } from "../instagram-webhook.js"

const SECRET = "nodaro-chat-secret-fixture" // gitleaks:allow — fake fixture
const ENVS = ["NODARO_CHAT_APP_SECRET", "INSTAGRAM_WEBHOOK_VERIFY_TOKEN", "INSTAGRAM_AUTOREPLY"] as const
const saved: Record<string, string | undefined> = {}
let app: FastifyInstance

const delivery = JSON.stringify({
  object: "instagram",
  entry: [{ id: "ig-1", changes: [{ field: "comments", value: { id: "c1", text: "guide", from: { id: "u1" } } }] }],
})
const signed = (body: string, secret = SECRET) => ({
  "content-type": "application/json",
  "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
})

beforeEach(async () => {
  for (const k of ENVS) saved[k] = process.env[k]
  process.env.NODARO_CHAT_APP_SECRET = SECRET
  process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN = "verify-me"
  process.env.INSTAGRAM_AUTOREPLY = "testers"
  storeEvent.mockReset().mockResolvedValue("event-1")
  enqueueIgEvent.mockReset().mockResolvedValue(undefined)
  app = Fastify({ logger: false })
  await app.register(instagramWebhookRoutes)
  await app.ready()
})
afterEach(async () => {
  await app.close()
  for (const k of ENVS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

describe("GET /v1/instagram/webhook", () => {
  it("answers the challenge for the right verify token only", async () => {
    const ok = await app.inject({ method: "GET", url: "/v1/instagram/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345" })
    expect(ok.statusCode).toBe(200)
    expect(ok.body).toBe("12345")
    const bad = await app.inject({ method: "GET", url: "/v1/instagram/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=12345" })
    expect(bad.statusCode).toBe(403)
  })
})

describe("POST /v1/instagram/webhook", () => {
  it("stores and queues each event of a signed delivery", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/instagram/webhook", payload: delivery, headers: signed(delivery) })
    expect(res.statusCode).toBe(200)
    expect(storeEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: "comment", commentId: "c1" }), "comments")
    expect(enqueueIgEvent).toHaveBeenCalledWith("event-1")
  })

  it("does not queue a repeated delivery", async () => {
    storeEvent.mockResolvedValue(null)
    await app.inject({ method: "POST", url: "/v1/instagram/webhook", payload: delivery, headers: signed(delivery) })
    expect(enqueueIgEvent).not.toHaveBeenCalled()
  })

  it("refuses a delivery not signed with the app secret", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/instagram/webhook", payload: delivery, headers: signed(delivery, "other") })
    expect(res.statusCode).toBe(401)
    expect(storeEvent).not.toHaveBeenCalled()
  })

  it("stores nothing while auto-replies are off", async () => {
    process.env.INSTAGRAM_AUTOREPLY = "off"
    const res = await app.inject({ method: "POST", url: "/v1/instagram/webhook", payload: delivery, headers: signed(delivery) })
    expect(res.statusCode).toBe(200)
    expect(storeEvent).not.toHaveBeenCalled()
  })

  it("asks Meta to deliver again when an event cannot be stored", async () => {
    storeEvent.mockRejectedValue(new Error("db down"))
    const res = await app.inject({ method: "POST", url: "/v1/instagram/webhook", payload: delivery, headers: signed(delivery) })
    expect(res.statusCode).toBe(500)
  })

  it("stores a Facebook Page delivery signed with the same app secret", async () => {
    const page = JSON.stringify({
      object: "page",
      entry: [{
        id: "1001",
        changes: [{ field: "feed", value: { item: "comment", verb: "add", comment_id: "1001_5_7", post_id: "1001_5", parent_id: "1001_5", message: "guide", from: { id: "u1", name: "Dana" } } }],
        messaging: [{ sender: { id: "psid" }, recipient: { id: "1001" }, timestamp: 1, message: { mid: "m.1", text: "hi" } }],
      }],
    })
    const res = await app.inject({ method: "POST", url: "/v1/instagram/webhook", payload: page, headers: signed(page) })
    expect(res.statusCode).toBe(200)
    expect(storeEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: "fb_comment", pageId: "1001", commentId: "1001_5_7" }), "feed")
    expect(storeEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: "fb_message", senderId: "psid" }), "messages")
    const unsigned = await app.inject({ method: "POST", url: "/v1/instagram/webhook", payload: page, headers: signed(page, "other") })
    expect(unsigned.statusCode).toBe(401)
  })
})
