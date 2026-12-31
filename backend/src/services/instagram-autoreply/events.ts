/**
 * Meta's Instagram webhook deliveries, read into the few events auto-replies
 * act on. Pure: no I/O, so every shape is pinned by tests.
 *
 * A delivery is `{ object: "instagram", entry: [{ id, time, changes?, messaging? }] }`:
 *   - `changes[]` carries `comments` / `live_comments` (`value.comment_id` or
 *     `value.id`, `value.text`, `value.from.{id,username}`, `value.media.id`,
 *     `value.parent_id` on a reply to a comment);
 *   - `messaging[]` carries messages (`sender.id`, `recipient.id`, `timestamp`,
 *     `message.{mid,text,is_echo}`) and postbacks (`postback.{mid,title,payload}`).
 * `entry[].id` is the receiving Instagram account. Anything else is skipped.
 */

export interface CommentEvent {
  readonly kind: "comment"
  readonly key: string
  readonly igAccountId: string
  readonly commentId: string
  readonly text: string
  readonly fromId: string
  readonly fromUsername?: string
  readonly mediaId?: string
  /** Set on a reply to another comment. */
  readonly parentId?: string
  /** A comment on a live broadcast: a private reply is possible only while it is live. */
  readonly live: boolean
}

export interface MessageEvent {
  readonly kind: "message"
  readonly key: string
  readonly igAccountId: string
  readonly senderId: string
  readonly recipientId: string
  readonly mid: string
  readonly text: string
  /** Sent BY the account (our own reply, or one typed in the app). */
  readonly echo: boolean
  readonly timestampMs: number
}

export interface PostbackEvent {
  readonly kind: "postback"
  readonly key: string
  readonly igAccountId: string
  readonly senderId: string
  readonly title?: string
  readonly payload?: string
  readonly timestampMs: number
}

export type InstagramEvent = CommentEvent | MessageEvent | PostbackEvent

type Obj = Record<string, unknown>

const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined)
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : typeof v === "number" ? String(v) : undefined)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

function commentOf(igAccountId: string, field: string, value: Obj): CommentEvent | null {
  const commentId = str(value.comment_id) ?? str(value.id)
  const from = obj(value.from)
  const fromId = str(from?.id)
  if (!commentId || !fromId) return null
  const fromUsername = str(from?.username)
  const mediaId = str(obj(value.media)?.id)
  const parentId = str(value.parent_id)
  return {
    kind: "comment",
    key: `comment:${igAccountId}:${commentId}`,
    igAccountId,
    commentId,
    text: typeof value.text === "string" ? value.text : "",
    fromId,
    ...(fromUsername ? { fromUsername } : {}),
    ...(mediaId ? { mediaId } : {}),
    ...(parentId ? { parentId } : {}),
    live: field === "live_comments",
  }
}

function messagingOf(igAccountId: string, item: Obj): InstagramEvent | null {
  const senderId = str(obj(item.sender)?.id)
  const recipientId = str(obj(item.recipient)?.id)
  const timestampMs = typeof item.timestamp === "number" ? item.timestamp : Date.now()
  if (!senderId || !recipientId) return null
  const message = obj(item.message)
  if (message) {
    const mid = str(message.mid)
    if (!mid || message.is_deleted === true) return null
    return {
      kind: "message",
      // By the message id alone: an account linked to a Facebook Page may get the
      // same message through the Page subscription too, and it is answered once.
      key: `message:${mid}`,
      igAccountId,
      senderId,
      recipientId,
      mid,
      text: typeof message.text === "string" ? message.text : "",
      echo: message.is_echo === true,
      timestampMs,
    }
  }
  const postback = obj(item.postback)
  if (postback) {
    const title = str(postback.title)
    const payload = str(postback.payload)
    const mid = str(postback.mid) ?? `${senderId}:${timestampMs}`
    return {
      kind: "postback",
      key: `postback:${igAccountId}:${mid}`,
      igAccountId,
      senderId,
      ...(title ? { title } : {}),
      ...(payload ? { payload } : {}),
      timestampMs,
    }
  }
  return null
}

/** Every event in one delivery that auto-replies may act on. */
export function parseWebhookDelivery(body: unknown): InstagramEvent[] {
  const root = obj(body)
  if (!root || root.object !== "instagram") return []
  const events: InstagramEvent[] = []
  for (const rawEntry of list(root.entry)) {
    const entry = obj(rawEntry)
    const igAccountId = str(entry?.id)
    if (!entry || !igAccountId) continue
    for (const rawChange of list(entry.changes)) {
      const change = obj(rawChange)
      const field = str(change?.field)
      const value = obj(change?.value)
      if (!field || !value || (field !== "comments" && field !== "live_comments")) continue
      const event = commentOf(igAccountId, field, value)
      if (event) events.push(event)
    }
    for (const rawItem of list(entry.messaging)) {
      const item = obj(rawItem)
      const event = item ? messagingOf(igAccountId, item) : null
      if (event) events.push(event)
    }
  }
  return events
}

/** The webhook field an event came in on, stored with it. */
export function fieldOf(event: InstagramEvent): string {
  if (event.kind === "comment") return event.live ? "live_comments" : "comments"
  return event.kind === "message" ? "messages" : "messaging_postbacks"
}
