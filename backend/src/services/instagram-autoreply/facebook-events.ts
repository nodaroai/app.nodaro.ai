/**
 * Meta's Facebook Page webhook deliveries, read into the few events Nodaro
 * Chat acts on. Pure: no I/O, so every shape is pinned by tests.
 *
 * A delivery is `{ object: "page", entry: [{ id, time, changes?, messaging? }] }`;
 * `entry[].id` is the Page.
 *   - `changes[]` with `field: "feed"` carries the Page's feed; a new comment
 *     is `value.item = "comment"`, `value.verb = "add"`, with `comment_id`,
 *     `post_id`, `parent_id` (the post for a top-level comment, another
 *     comment for a reply), `message` and `from.{id,name}`. Edits, removals,
 *     likes, posts and the rest are skipped. Meta sometimes leaves `message`
 *     (and possibly `from`) out, e.g. for a comment under a Page reel: the
 *     comment is kept with empty `text` / `fromId`, and the engine reads
 *     them from Graph before matching (facebook-engine.ts).
 *   - `messaging[]` carries Messenger messages: `sender.id` (a Page-scoped
 *     id), `recipient.id`, `timestamp`, `message.{mid,text,is_echo}`.
 */

export interface FacebookCommentEvent {
  readonly kind: "fb_comment"
  readonly key: string
  readonly pageId: string
  readonly commentId: string
  readonly postId?: string
  /** Set on a reply to another comment (not on a comment straight under the post). */
  readonly parentId?: string
  /** Empty when the webhook left the words out: read from Graph before matching. */
  readonly text: string
  /** Empty when the webhook left the author out: read from Graph before answering. */
  readonly fromId: string
  readonly fromName?: string
}

export interface FacebookMessageEvent {
  readonly kind: "fb_message"
  readonly key: string
  readonly pageId: string
  readonly senderId: string
  readonly mid: string
  readonly text: string
  /** Sent BY the Page (our own reply, or one typed in Meta Business Suite). */
  readonly echo: boolean
  readonly timestampMs: number
}

export type FacebookEvent = FacebookCommentEvent | FacebookMessageEvent

type Obj = Record<string, unknown>

const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined)
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : typeof v === "number" ? String(v) : undefined)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

export function feedCommentOf(pageId: string, value: Obj): FacebookCommentEvent | null {
  if (value.item !== "comment" || value.verb !== "add") return null
  const commentId = str(value.comment_id)
  const from = obj(value.from)
  const fromId = str(from?.id)
  if (!commentId) return null
  const postId = str(value.post_id)
  const rawParent = str(value.parent_id)
  const parentId = rawParent && rawParent !== postId ? rawParent : undefined
  const fromName = str(from?.name)
  return {
    kind: "fb_comment",
    key: `fb_comment:${pageId}:${commentId}`,
    pageId,
    commentId,
    ...(postId ? { postId } : {}),
    ...(parentId ? { parentId } : {}),
    text: typeof value.message === "string" ? value.message : "",
    fromId: fromId ?? "",
    ...(fromName ? { fromName } : {}),
  }
}

export function messengerMessageOf(pageId: string, item: Obj): FacebookMessageEvent | null {
  const senderId = str(obj(item.sender)?.id)
  const message = obj(item.message)
  if (!senderId || !message) return null
  const mid = str(message.mid)
  if (!mid || message.is_deleted === true) return null
  return {
    kind: "fb_message",
    key: `fb_message:${mid}`,
    pageId,
    senderId,
    mid,
    text: typeof message.text === "string" ? message.text : "",
    echo: message.is_echo === true,
    timestampMs: typeof item.timestamp === "number" ? item.timestamp : Date.now(),
  }
}

/** Every event in one Page delivery that Nodaro Chat may act on. */
export function parseFacebookDelivery(body: unknown): FacebookEvent[] {
  const root = obj(body)
  if (!root || root.object !== "page") return []
  const events: FacebookEvent[] = []
  for (const rawEntry of list(root.entry)) {
    const entry = obj(rawEntry)
    const pageId = str(entry?.id)
    if (!entry || !pageId) continue
    for (const rawChange of list(entry.changes)) {
      const change = obj(rawChange)
      const value = obj(change?.value)
      if (change?.field !== "feed" || !value) continue
      const event = feedCommentOf(pageId, value)
      if (event) events.push(event)
    }
    for (const rawItem of list(entry.messaging)) {
      const item = obj(rawItem)
      const event = item ? messengerMessageOf(pageId, item) : null
      if (event) events.push(event)
    }
  }
  return events
}

/** The Page's own comment, or a message it sent: never answered. */
export function isOwnFacebookEvent(event: FacebookEvent): boolean {
  if (event.kind === "fb_comment") return event.fromId === event.pageId
  return event.echo || event.senderId === event.pageId
}
