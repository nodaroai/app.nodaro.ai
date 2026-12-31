import type { FastifyInstance, FastifyRequest } from "fastify"
import { enqueueIgEvent } from "../lib/ig-autoreply-queue.js"
import { autoreplyMode, webhookAppSecret, webhookVerifyToken } from "../services/instagram-autoreply/config.js"
import { eventField, parseDelivery } from "../services/instagram-autoreply/delivery.js"
import { validWebhookSignature } from "../services/instagram-autoreply/signature.js"
import { storeEvent } from "../services/instagram-autoreply/store.js"

/**
 * Meta's webhook for the Nodaro Chat app. Public: Meta calls it with no
 * session of ours. One address for both products of the app:
 *   - `object: "instagram"`: an Instagram account's comments, messages and
 *     messaging_postbacks (also the messages Meta routes through the account's
 *     linked Facebook Page);
 *   - `object: "page"`: a linked Facebook Page's feed (comments) and
 *     Messenger messages.
 *
 *   GET  answers the verification handshake: `hub.mode=subscribe` with the
 *        right `hub.verify_token` (INSTAGRAM_WEBHOOK_VERIFY_TOKEN) gets
 *        `hub.challenge` back.
 *   POST is authenticated by `X-Hub-Signature-256` (HMAC-SHA256 of the raw
 *        body with NODARO_CHAT_APP_SECRET). Each event is stored once
 *        (ig_webhook_events.event_key) and queued; Meta gets its 200 at once.
 *        With INSTAGRAM_AUTOREPLY=off nothing is stored.
 */

const rawBodyOf = (req: FastifyRequest): string | undefined => (req as unknown as { rawBody?: string }).rawBody

export async function instagramWebhookRoutes(app: FastifyInstance) {
  // The signature is over the exact bytes Meta sent, so this scope keeps them
  // (the root's tolerant JSON parser is replaced here only).
  app.removeContentTypeParser("application/json")
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    ;(req as unknown as { rawBody?: string }).rawBody = body as string
    try {
      done(null, JSON.parse(body as string))
    } catch (err) {
      done(err as Error)
    }
  })

  app.get("/v1/instagram/webhook", async (req, reply) => {
    const query = req.query as Record<string, string | undefined>
    const expected = webhookVerifyToken()
    if (expected && query["hub.mode"] === "subscribe" && query["hub.verify_token"] === expected && query["hub.challenge"]) {
      return reply.type("text/plain").send(query["hub.challenge"])
    }
    return reply.status(403).send({ error: { code: "forbidden", message: "Verification failed" } })
  })

  app.post("/v1/instagram/webhook", async (req, reply) => {
    const secret = webhookAppSecret()
    if (!secret) {
      return reply.status(503).send({ error: { code: "not_configured", message: "Instagram webhooks are not configured" } })
    }
    const raw = rawBodyOf(req)
    const signature = req.headers["x-hub-signature-256"]
    if (!raw || !validWebhookSignature(raw, typeof signature === "string" ? signature : undefined, secret)) {
      return reply.status(401).send({ error: { code: "invalid_signature", message: "Invalid signature" } })
    }
    if (autoreplyMode() === "off") return reply.send("EVENT_RECEIVED")

    const events = parseDelivery(req.body)
    for (const event of events) {
      try {
        const id = await storeEvent(event, eventField(event))
        if (id) await enqueueIgEvent(id)
      } catch (err) {
        // A failed store answers 500 so Meta delivers again; events already
        // stored are dropped as repeats on that delivery.
        req.log.error({ err: err instanceof Error ? err.message : String(err) }, "Instagram webhook event not stored")
        return reply.status(500).send({ error: { code: "internal_error", message: "Try again" } })
      }
    }
    return reply.send("EVENT_RECEIVED")
  })
}
