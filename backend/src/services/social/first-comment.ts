import { createHash } from "node:crypto"
import { supabase } from "../../lib/supabase.js"
import { FIRST_COMMENT_ACTION } from "./actions.js"

/**
 * The comment a person adds under their own post, sent by itself some time
 * after the post went out.
 *
 * It is a row of its own in `scheduled_posts`, saved once the post is out, so
 * it waits, survives a restart, can be cancelled and is retried like any
 * scheduled post. Three things keep it from ever going out as something else,
 * or twice:
 *   - its id is worked out from the post it belongs to, so saving it again
 *     changes nothing, a cancelled one included;
 *   - its words are under `commentText`, never `caption`: a server that does
 *     not know this action finds a post with no text and refuses it;
 *   - users cannot name its action (it is not in `VALID_ACTIONS`), and
 *     `executePublish` sends it only as a comment.
 */

export const FIRST_COMMENT_MAX_CHARS = 1250
/** 30 days. */
export const FIRST_COMMENT_MAX_DELAY_MINUTES = 43_200

/** Networks a post's first comment can be sent on, and whether it is charged as another post there. */
const NETWORKS: Readonly<Record<string, { readonly charged: boolean }>> = {
  x: { charged: true },
  linkedin: { charged: false },
}

export const takesFirstComment = (platform: string): boolean => Object.hasOwn(NETWORKS, platform)

/** Whether publishing this row is charged. Everything is, except a comment on a network that takes it for free. */
export const isCharged = (platform: string, action: string): boolean =>
  action !== FIRST_COMMENT_ACTION || NETWORKS[platform]?.charged !== false

/** What a comment's row holds. */
export interface FirstCommentPayload {
  readonly commentText: string
  /** The network's id of the post it goes under. */
  readonly targetPostId: string
  readonly parentPostUrl?: string
  /** The calendar row of that post. Absent when it was posted right away. */
  readonly parentPostId?: string
}

export interface PublishedPost {
  readonly userId: string
  readonly connectionId: string
  readonly platform: string
  /** What the comment's id is worked out from: the post's calendar row, else its job. */
  readonly parentId: string
  /** Set when `parentId` is a calendar row. */
  readonly parentPostId?: string
  readonly platformPostId?: string | null
  readonly platformPostUrl?: string | null
  /** When the post actually went out. */
  readonly publishedAt: Date
  readonly text?: unknown
  readonly delayMinutes?: unknown
}

/** The one id the first comment of this post can have. */
export function firstCommentId(parentId: string): string {
  const hash = createHash("sha256").update(`${FIRST_COMMENT_ACTION}:${parentId}`).digest("hex")
  const variant = ((parseInt(hash[16]!, 16) & 0x3) | 0x8).toString(16)
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

const DUPLICATE_KEY = "23505"
const NOT_SAVED = "The post is published, but its first comment could not be scheduled. Add it on the network yourself."

/**
 * Put the post's first comment on the calendar. Returns what to tell the
 * person when it could not be, else null. Never throws: the post is out.
 */
export async function saveFirstComment(post: PublishedPost): Promise<string | null> {
  const text = typeof post.text === "string" ? post.text.trim() : ""
  if (!text || !takesFirstComment(post.platform)) return null
  if (!post.platformPostId) return NOT_SAVED
  const asked = typeof post.delayMinutes === "number" && Number.isFinite(post.delayMinutes) ? post.delayMinutes : 0
  const delayMinutes = Math.min(Math.max(0, asked), FIRST_COMMENT_MAX_DELAY_MINUTES)
  const payload: FirstCommentPayload = {
    commentText: text,
    targetPostId: post.platformPostId,
    ...(post.platformPostUrl ? { parentPostUrl: post.platformPostUrl } : {}),
    ...(post.parentPostId ? { parentPostId: post.parentPostId } : {}),
  }
  try {
    const { error } = await supabase.from("scheduled_posts").insert({
      id: firstCommentId(post.parentId),
      user_id: post.userId,
      connection_id: post.connectionId,
      platform: post.platform,
      action: FIRST_COMMENT_ACTION,
      payload,
      media: [],
      scheduled_at: new Date(post.publishedAt.getTime() + delayMinutes * 60_000).toISOString(),
      status: "queued",
    })
    if (!error || error.code === DUPLICATE_KEY) return null
    console.error(`[social] could not save the first comment of ${post.parentId}: ${error.message}`)
  } catch (err) {
    console.error(`[social] could not save the first comment of ${post.parentId}:`, err instanceof Error ? err.message : err)
  }
  return NOT_SAVED
}
