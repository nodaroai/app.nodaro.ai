import { autoreplyEnabledFor } from "./config.js"
import type { FacebookCommentEvent, FacebookEvent, FacebookMessageEvent } from "./facebook-events.js"
import { isOwnFacebookEvent } from "./facebook-events.js"
import { firstMatchingRule, ruleMatchesComment, ruleMatchesMessage } from "./match.js"
import { replyToPageComment, sendPageMessage, sendPagePrivateReply } from "./page-graph.js"
import { pagesForPageId, usablePageToken, type LinkedPage } from "./page-store.js"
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

/**
 * Handle one stored Page event for every account the Page is linked to. The
 * first (newest) with a matching `facebook` rule answers; the others stay
 * silent, so a Page linked by two people is not answered twice.
 */
export async function handleFacebookEvent(
  event: FacebookEvent,
  meta: { eventId: string; receivedAt: Date; now?: Date },
): Promise<EventOutcome> {
  if (isOwnFacebookEvent(event)) return "ignored"
  const now = meta.now ?? new Date()
  for (const page of await pagesForPageId(event.pageId)) {
    if (!(await autoreplyEnabledFor(page.user_id))) continue
    const ctx: Context = { page, eventId: meta.eventId, receivedAt: meta.receivedAt, now }
    if (event.kind === "fb_message") {
      await touchContact(page.user_id, page.connection_id, event.senderId, { inboundAt: new Date(event.timestampMs) })
    }
    const rules = (await rulesForConnection(page.connection_id, true)).filter((r) => r.channel === "facebook")
    if (event.kind === "fb_comment") {
      const rule = firstMatchingRule(rules, { text: event.text, mediaId: event.postId }, ruleMatchesComment)
      if (!rule) continue
      await answerComment(ctx, rule, event)
      return "processed"
    }
    const rule = firstMatchingRule(rules, event, ruleMatchesMessage)
    if (!rule) continue
    await answerMessage(ctx, rule, event)
    return "processed"
  }
  return "ignored"
}
