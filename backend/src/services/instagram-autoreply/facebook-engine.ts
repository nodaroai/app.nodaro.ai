import { autoreplyEnabledFor } from "./config.js"
import type { FacebookCommentEvent, FacebookEvent, FacebookMessageEvent } from "./facebook-events.js"
import { isOwnFacebookEvent } from "./facebook-events.js"
import { firstMatchingRule, ruleMatchesComment, ruleMatchesMessage } from "./match.js"
import { isPageAuthError, readPageComment, replyToPageComment, sendPageMessage, sendPagePrivateReply } from "./page-graph.js"
import { markPageReconnectNeeded, pagesForPageId, usablePageToken, type LinkedPage } from "./page-store.js"
import type { Rule } from "./rules.js"
import { capReason, DAY_MS, PRIVATE_REPLY_WINDOW_MS, statusOf, type EventOutcome } from "./send-guards.js"
import { alreadySentForComment, recordSend, ruleAnsweredRecently, rulesForConnection, touchContact } from "./store.js"

/**
 * What one Facebook Page event gets back: the `facebook` rules of the
 * Instagram account the Page is linked to. Meta's Messenger rules, held here
 * as on Instagram:
 *
 *   - A comment on the Page's posts gets at most ONE private reply, within 7
 *     days (stored history + the unique index), and optionally one public
 *     reply under it (a top-level comment only).
 *   - A Messenger message is answered only inside the 24-hour window, and a
 *     rule answers one person at most once a day. No message tag is used.
 *   - The Page's own comments and messages are never answered.
 *   - A comment that came without its words (or author) is read from Graph
 *     with the Page token before it is matched (completeComment).
 *
 * Every reply is sent with the Page's own token; one that can no longer be
 * used is recorded as failed (`page_reconnect_needed`) and the Page is marked
 * to connect again.
 */

interface Context {
  readonly page: LinkedPage
  readonly eventId: string
  readonly receivedAt: Date
  readonly now: Date
}

const connectionOf = (page: LinkedPage) => ({ id: page.connection_id, user_id: page.user_id })

async function answerComment(ctx: Context, rule: Rule, event: FacebookCommentEvent): Promise<void> {
  const { page, eventId, now } = ctx
  const base = {
    userId: page.user_id,
    connectionId: page.connection_id,
    channel: "facebook" as const,
    ruleId: rule.id,
    eventId,
    recipientId: event.fromId,
    recipientUsername: event.fromName ?? null,
    commentId: event.commentId,
  }
  if (now.getTime() - ctx.receivedAt.getTime() > PRIVATE_REPLY_WINDOW_MS) {
    await recordSend({ ...base, kind: "private_reply", status: "skipped", reason: "older_than_7_days" })
    return
  }
  if (await alreadySentForComment(page.connection_id, event.commentId, "private_reply")) return
  const capped = await capReason(connectionOf(page), now)
  if (capped) {
    await recordSend({ ...base, kind: "private_reply", status: "skipped", reason: capped })
    return
  }
  const token = await usablePageToken(page, now)
  if (!token) {
    await recordSend({ ...base, kind: "private_reply", status: "failed", reason: "page_reconnect_needed" })
    return
  }
  const dm = await sendPagePrivateReply(page.page_id, token, event.commentId, rule.dmText, rule.dmButton)
  await recordSend({ ...base, kind: "private_reply", status: statusOf(dm), reason: dm.ok ? null : dm.error, messageId: dm.ok ? dm.id : null })

  if (rule.publicReply && !event.parentId && !(await alreadySentForComment(page.connection_id, event.commentId, "public_reply"))) {
    const pub = await replyToPageComment(event.commentId, token, rule.publicReply)
    await recordSend({ ...base, kind: "public_reply", status: statusOf(pub), reason: pub.ok ? null : pub.error, messageId: pub.ok ? pub.id : null })
  }
}

async function answerMessage(ctx: Context, rule: Rule, event: FacebookMessageEvent): Promise<void> {
  const { page, eventId, now } = ctx
  const base = {
    userId: page.user_id,
    connectionId: page.connection_id,
    channel: "facebook" as const,
    ruleId: rule.id,
    eventId,
    recipientId: event.senderId,
  }
  if (now.getTime() - event.timestampMs > DAY_MS) {
    await recordSend({ ...base, kind: "dm", status: "skipped", reason: "outside_24_hours" })
    return
  }
  if (await ruleAnsweredRecently(rule.id, event.senderId, now)) return
  const capped = await capReason(connectionOf(page), now)
  if (capped) {
    await recordSend({ ...base, kind: "dm", status: "skipped", reason: capped })
    return
  }
  const token = await usablePageToken(page, now)
  if (!token) {
    await recordSend({ ...base, kind: "dm", status: "failed", reason: "page_reconnect_needed" })
    return
  }
  const dm = await sendPageMessage(page.page_id, token, event.senderId, rule.dmText, rule.dmButton)
  await recordSend({ ...base, kind: "dm", status: statusOf(dm), reason: dm.ok ? null : dm.error, messageId: dm.ok ? dm.id : null })
  if (dm.ok) await touchContact(page.user_id, page.connection_id, event.senderId, { outboundAt: now })
}

export interface FacebookEventMeta {
  readonly eventId: string
  readonly receivedAt: Date
  readonly now?: Date
  /** Told what went wrong without failing the event (stored as the event's error). */
  readonly onProblem?: (message: string) => void
}

/**
 * The comment with its words and author. Meta's `feed` webhook sometimes
 * leaves `message` (and `from`) out, e.g. for a comment under a Page reel;
 * those are read from Graph with the Page token here, before any rule is
 * matched. A read that fails leaves the comment as it came (no words) and
 * says why; a token Meta no longer accepts marks the Page to connect again.
 */
async function completeComment(
  event: FacebookCommentEvent,
  page: LinkedPage,
  now: Date,
  onProblem?: (message: string) => void,
): Promise<{ readonly event: FacebookCommentEvent; readonly read: boolean }> {
  if (event.text.trim().length > 0 && event.fromId) return { event, read: true }
  const token = await usablePageToken(page, now)
  if (!token) {
    onProblem?.("comment text not read: page_reconnect_needed")
    return { event, read: false }
  }
  const read = await readPageComment(event.commentId, token)
  if (!read.ok) {
    if (isPageAuthError(read)) await markPageReconnectNeeded(page.id)
    onProblem?.(`comment text could not be read: ${read.error}`)
    return { event, read: false }
  }
  const fromName = event.fromName ?? read.fromName
  return {
    event: {
      ...event,
      text: event.text.trim().length > 0 ? event.text : read.message,
      fromId: event.fromId || read.fromId || "",
      ...(fromName ? { fromName } : {}),
    },
    read: true,
  }
}

/**
 * A Page comment, for every account the Page is linked to. Its words are
 * read first when the webhook left them out (once, with the first usable
 * Page token). A comment whose author is still unknown, or is the Page, is
 * never answered.
 */
async function handleComment(event: FacebookCommentEvent, meta: FacebookEventMeta, now: Date): Promise<EventOutcome> {
  let comment = event
  let complete = event.text.trim().length > 0 && Boolean(event.fromId)
  for (const page of await pagesForPageId(event.pageId)) {
    if (!(await autoreplyEnabledFor(page.user_id))) continue
    const rules = (await rulesForConnection(page.connection_id, true)).filter((r) => r.channel === "facebook" && r.trigger === "comment")
    if (rules.length === 0) continue
    if (!complete) {
      const done = await completeComment(comment, page, now, meta.onProblem)
      comment = done.event
      complete = done.read
    }
    if (!comment.fromId) {
      meta.onProblem?.("comment author unknown")
      return "ignored"
    }
    if (isOwnFacebookEvent(comment)) return "ignored"
    const rule = firstMatchingRule(rules, { text: comment.text, mediaId: comment.postId }, ruleMatchesComment)
    if (!rule) continue
    await answerComment({ page, eventId: meta.eventId, receivedAt: meta.receivedAt, now }, rule, comment)
    return "processed"
  }
  return "ignored"
}

/**
 * Handle one stored Page event for every account the Page is linked to. The
 * first (newest) with a matching `facebook` rule answers; the others stay
 * silent, so a Page linked by two people is not answered twice.
 */
export async function handleFacebookEvent(event: FacebookEvent, meta: FacebookEventMeta): Promise<EventOutcome> {
  if (isOwnFacebookEvent(event)) return "ignored"
  const now = meta.now ?? new Date()
  if (event.kind === "fb_comment") return handleComment(event, meta, now)
  for (const page of await pagesForPageId(event.pageId)) {
    if (!(await autoreplyEnabledFor(page.user_id))) continue
    await touchContact(page.user_id, page.connection_id, event.senderId, { inboundAt: new Date(event.timestampMs) })
    const rules = (await rulesForConnection(page.connection_id, true)).filter((r) => r.channel === "facebook")
    const rule = firstMatchingRule(rules, event, ruleMatchesMessage)
    if (!rule) continue
    await answerMessage({ page, eventId: meta.eventId, receivedAt: meta.receivedAt, now }, rule, event)
    return "processed"
  }
  return "ignored"
}
