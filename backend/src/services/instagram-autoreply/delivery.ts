import { parseFacebookDelivery, type FacebookEvent } from "./facebook-events.js"
import { fieldOf, parseWebhookDelivery, type InstagramEvent } from "./events.js"

/**
 * One webhook address receives both kinds of delivery of the Nodaro Chat app:
 * `object: "instagram"` (an Instagram account's comments and messages, also
 * when its messages come through its linked Facebook Page) and
 * `object: "page"` (a Facebook Page's feed and Messenger messages).
 */

export type AutoreplyEvent = InstagramEvent | FacebookEvent

export function parseDelivery(body: unknown): AutoreplyEvent[] {
  const object = (body as { object?: unknown } | null)?.object
  if (object === "instagram") return parseWebhookDelivery(body)
  if (object === "page") return parseFacebookDelivery(body)
  return []
}

export function isFacebookEvent(event: AutoreplyEvent): event is FacebookEvent {
  return event.kind === "fb_comment" || event.kind === "fb_message"
}

/** The webhook field an event came in on, stored with it. */
export function eventField(event: AutoreplyEvent): string {
  if (event.kind === "fb_comment") return "feed"
  if (event.kind === "fb_message") return "messages"
  return fieldOf(event)
}

/** The account an event is about: the Instagram account, or the Facebook Page. */
export function eventAccountId(event: AutoreplyEvent): string {
  return isFacebookEvent(event) ? event.pageId : event.igAccountId
}
