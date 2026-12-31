import { usableAccessToken } from "../social/connection-token.js"
import { getProvider } from "../social/providers/registry.js"
import { AUTOREPLY_PLATFORM, autoreplyEnabledFor } from "./config.js"
import { isFacebookEvent, type AutoreplyEvent } from "./delivery.js"
import type { CommentEvent, InstagramEvent, MessageEvent } from "./events.js"
import { handleFacebookEvent } from "./facebook-engine.js"
import { replyToComment, sendDirectMessage, sendPrivateReply, type SendOutcome } from "./graph.js"
import { firstMatchingRule, ruleMatchesComment, ruleMatchesMessage } from "./match.js"
import { sendPageMessage, sendPagePrivateReply } from "./page-graph.js"
import { linkedPage, pagesForPageId, usablePageToken } from "./page-store.js"
import type { Rule } from "./rules.js"
import { capReason, DAY_MS, PRIVATE_REPLY_WINDOW_MS, statusOf, type EventOutcome } from "./send-guards.js"
import {
  alreadySentForComment,
  connectionsByIds,
  connectionsForIgAccount,
  recordSend,
  ruleAnsweredRecently,
  rulesForConnection,
  touchContact,
  type AutoreplyConnection,
} from "./store.js"

export type { EventOutcome } from "./send-guards.js"

/**
 * What one Instagram event gets back. The rules Instagram sets, held here:
 *
 *   - A comment gets at most ONE private reply, within 7 days of the comment
 *     (checked against the stored history and a unique index, so a repeated
 *     delivery never sends twice), and optionally one public reply under it.
 *   - A direct message is answered only inside the 24-hour window after the
 *     person's own last message, and a DM rule answers one person at most
 *     once a day. No message tag is ever used.
 *   - The account's own comments and messages (and echoes of our replies) are
 *     never answered.
 *   - At most PRIVATE_REPLIES_PER_HOUR replies per account per hour, and the
 *     plan's monthly allowance; past either, the reply is skipped and recorded.
 *
 * An account linked to a Facebook Page (page-store.ts) gets its messages
 * through the Page, so its private replies and messages are sent FROM the Page
 * with the Page token (page-graph.ts); public replies under comments stay on
 * the Instagram path. Only the account's `instagram` rules answer here; its
 * `facebook` rules answer the Page's own events (facebook-engine.ts).
 */

interface Context {
  readonly connection: AutoreplyConnection
  readonly eventId: string
  readonly receivedAt: Date
  readonly now: Date
}

async function tokenFor(connection: AutoreplyConnection): Promise<string> {
  const provider = getProvider(AUTOREPLY_PLATFORM)
  if (!provider) throw new Error("The Instagram provider is not registered")
  return usableAccessToken(connection, provider)
}

/**
 * How this account's messages go out: from its linked Facebook Page with the
 * Page token when it has a usable one, else from the account itself.
 */
type Messenger = {
  readonly privateReply: (commentId: string, rule: Rule) => Promise<SendOutcome>
  readonly message: (recipientId: string, rule: Rule) => Promise<SendOutcome>
}

export async function messengerFor(connection: AutoreplyConnection, now: Date = new Date()): Promise<Messenger> {
  const page = await linkedPage(connection.id)
  const pageToken = page ? await usablePageToken(page, now) : null
  if (page && pageToken) {
    return {
      privateReply: (commentId, rule) => sendPagePrivateReply(page.page_id, pageToken, commentId, rule.dmText, rule.dmButton),
      message: (recipientId, rule) => sendPageMessage(page.page_id, pageToken, recipientId, rule.dmText, rule.dmButton),
    }
  }
  const token = await tokenFor(connection)
  return {
    privateReply: (commentId, rule) => sendPrivateReply(connection.platform_user_id, token, commentId, rule.dmText, rule.dmButton),
    message: (recipientId, rule) => sendDirectMessage(connection.platform_user_id, token, recipientId, rule.dmText, rule.dmButton),
  }
}

async function answerComment(ctx: Context, rule: Rule, event: CommentEvent): Promise<void> {
  const { connection, eventId, now } = ctx
  const base = {
    userId: connection.user_id,
    connectionId: connection.id,
    ruleId: rule.id,
    eventId,
    recipientId: event.fromId,
    recipientUsername: event.fromUsername ?? null,
    commentId: event.commentId,
  }
  if (now.getTime() - ctx.receivedAt.getTime() > PRIVATE_REPLY_WINDOW_MS) {
    await recordSend({ ...base, kind: "private_reply", status: "skipped", reason: "older_than_7_days" })
    return
  }
  if (await alreadySentForComment(connection.id, event.commentId, "private_reply")) return
  const capped = await capReason(connection, now)
  if (capped) {
    await recordSend({ ...base, kind: "private_reply", status: "skipped", reason: capped })
    return
  }

  const dm = await (await messengerFor(connection, now)).privateReply(event.commentId, rule)
  await recordSend({ ...base, kind: "private_reply", status: statusOf(dm), reason: dm.ok ? null : dm.error, messageId: dm.ok ? dm.id : null })
  if (dm.ok) await touchContact(connection.user_id, connection.id, event.fromId, { outboundAt: now, ...(event.fromUsername ? { username: event.fromUsername } : {}) })

  // A public reply only under a top-level comment, never on a live broadcast.
  if (rule.publicReply && !event.parentId && !event.live && !(await alreadySentForComment(connection.id, event.commentId, "public_reply"))) {
    const pub = await replyToComment(event.commentId, await tokenFor(connection), rule.publicReply)
    await recordSend({ ...base, kind: "public_reply", status: statusOf(pub), reason: pub.ok ? null : pub.error, messageId: pub.ok ? pub.id : null })
  }
}

async function answerMessage(ctx: Context, rule: Rule, event: MessageEvent): Promise<void> {
  const { connection, eventId, now } = ctx
  const base = { userId: connection.user_id, connectionId: connection.id, ruleId: rule.id, eventId, recipientId: event.senderId }
  if (now.getTime() - event.timestampMs > DAY_MS) {
    await recordSend({ ...base, kind: "dm", status: "skipped", reason: "outside_24_hours" })
    return
  }
  if (await ruleAnsweredRecently(rule.id, event.senderId, now)) return
  const capped = await capReason(connection, now)
  if (capped) {
    await recordSend({ ...base, kind: "dm", status: "skipped", reason: capped })
    return
  }
  const dm = await (await messengerFor(connection, now)).message(event.senderId, rule)
  await recordSend({ ...base, kind: "dm", status: statusOf(dm), reason: dm.ok ? null : dm.error, messageId: dm.ok ? dm.id : null })
  if (dm.ok) await touchContact(connection.user_id, connection.id, event.senderId, { outboundAt: now })
}

/** Is this event from the account itself (its own comment, an echo of a message it sent)? */
export function isOwnEvent(event: InstagramEvent): boolean {
  if (event.kind === "comment") return event.fromId === event.igAccountId
  if (event.kind === "message") return event.echo || event.senderId === event.igAccountId
  return event.senderId === event.igAccountId
}

/**
 * The connections an Instagram event is for. Normally the entry names the
 * Instagram account; a delivery that names the linked Facebook Page instead
 * reaches the accounts that Page is linked to.
 */
async function connectionsForEvent(accountId: string): Promise<AutoreplyConnection[]> {
  const direct = await connectionsForIgAccount(accountId)
  if (direct.length > 0) return direct
  const pages = await pagesForPageId(accountId)
  return pages.length > 0 ? connectionsByIds(pages.map((p) => p.connection_id)) : []
}

/**
 * Handle one stored event: a Facebook Page event goes to the Page engine; an
 * Instagram event to every connection of its Instagram account. The
 * first connection (newest first) with a matching rule answers; the others
 * stay silent, so an account connected by two people is not answered twice.
 */
export async function handleEvent(
  event: AutoreplyEvent,
  meta: { eventId: string; receivedAt: Date; now?: Date },
): Promise<EventOutcome> {
  if (isFacebookEvent(event)) return handleFacebookEvent(event, meta)
  if (isOwnEvent(event)) return "ignored"
  const now = meta.now ?? new Date()
  const connections = await connectionsForEvent(event.igAccountId)
  let outcome: EventOutcome = "ignored"

  for (const connection of connections) {
    if (!(await autoreplyEnabledFor(connection.user_id))) continue
    const ctx: Context = { connection, eventId: meta.eventId, receivedAt: meta.receivedAt, now }

    if (event.kind === "message" || event.kind === "postback") {
      // Any message from the person opens (or keeps open) the 24-hour window.
      await touchContact(connection.user_id, connection.id, event.senderId, { inboundAt: new Date(event.timestampMs) })
    }
    if (event.kind === "postback") {
      outcome = "processed"
      continue
    }

    const rules = (await rulesForConnection(connection.id, true)).filter((r) => r.channel === "instagram")
    if (event.kind === "comment") {
      const rule = firstMatchingRule(rules, event, ruleMatchesComment)
      if (!rule) continue
      await answerComment(ctx, rule, event)
      return "processed"
    }
    const rule = firstMatchingRule(rules, event, ruleMatchesMessage)
    if (!rule) continue
    await answerMessage(ctx, rule, event)
    return "processed"
  }
  return outcome
}
