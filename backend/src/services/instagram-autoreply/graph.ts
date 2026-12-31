import { UNIFIED_GRAPH } from "../social/platforms/instagram-unified.js"
import { BUTTON_TEXT_MAX } from "./rules.js"

/**
 * The Instagram calls auto-replies make, through Unified Login: graph.facebook.com
 * with the account's id in the path and its system user token.
 *
 *   private reply  POST /{ig-id}/messages  recipient { comment_id }  (one per comment, within 7 days)
 *   message        POST /{ig-id}/messages  recipient { id: IGSID }   (within 24 hours of their last message)
 *   public reply   POST /{comment-id}/replies  message
 *
 * An account linked to a Facebook Page sends its messages from the Page
 * instead (page-graph.ts): the same calls with the Page id in the path and
 * the Page token.
 *
 * No message tag is ever sent (never HUMAN_AGENT): the engine only answers
 * inside the standard windows.
 */

/** Instagram's limit on a text message: 1000 bytes of UTF-8. */
export const MESSAGE_TEXT_MAX_BYTES = 1000

export type SendOutcome =
  | { readonly ok: true; readonly id: string | null }
  | { readonly ok: false; readonly error: string; readonly code: number | null; readonly status: number }

export interface ReplyButton {
  readonly title: string
  readonly url: string
}

export type Recipient = { readonly comment_id: string } | { readonly id: string }

/** Cut to at most `maxBytes` of UTF-8 without splitting a character. */
export function clipUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text
  let out = ""
  for (const ch of text) {
    if (Buffer.byteLength(out + ch, "utf8") > maxBytes) break
    out += ch
  }
  return out
}

/** The text form: the link, when there is one, on its own line after the words. */
export function textMessage(text: string, button: ReplyButton | null): { text: string } {
  if (!button) return { text: clipUtf8(text, MESSAGE_TEXT_MAX_BYTES) }
  const tail = `\n\n${button.url}`
  const room = MESSAGE_TEXT_MAX_BYTES - Buffer.byteLength(tail, "utf8")
  return { text: `${clipUtf8(text, Math.max(0, room))}${tail}` }
}

/** The button form, when the words fit Instagram's button template. */
export function buttonMessage(text: string, button: ReplyButton): Record<string, unknown> | null {
  if ([...text].length > BUTTON_TEXT_MAX) return null
  return {
    attachment: {
      type: "template",
      payload: {
        template_type: "button",
        text,
        buttons: [{ type: "web_url", url: button.url, title: button.title }],
      },
    },
  }
}

export async function postGraph(url: string, token: string, body: Record<string, unknown>): Promise<SendOutcome> {
  let res: Response
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  } catch (err) {
    return { ok: false, error: `Network error: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300), code: null, status: 0 }
  }
  let parsed: Record<string, unknown> | null = null
  try {
    parsed = (await res.json()) as Record<string, unknown>
  } catch {
    parsed = null
  }
  if (res.ok) {
    const id = typeof parsed?.message_id === "string" ? parsed.message_id : typeof parsed?.id === "string" ? parsed.id : null
    return { ok: true, id }
  }
  const error = (parsed?.error ?? {}) as { message?: unknown; code?: unknown }
  return {
    ok: false,
    error: (typeof error.message === "string" ? error.message : `HTTP ${res.status}`).slice(0, 300),
    code: typeof error.code === "number" ? error.code : null,
    status: res.status,
  }
}

/**
 * Send one message from `senderId` (the Instagram account, or the Facebook
 * Page that carries its messages). With a button, the button template is tried first; if
 * Instagram refuses it (4xx — templates are not documented for every
 * recipient kind), the same words go as text with the link after them. A
 * refused template sent nothing, so the second try cannot double the reply.
 */
export async function sendInstagramMessage(
  senderId: string,
  token: string,
  recipient: Recipient,
  text: string,
  button: ReplyButton | null,
  extra: Readonly<Record<string, unknown>> = {},
): Promise<SendOutcome> {
  const url = `${UNIFIED_GRAPH}/${encodeURIComponent(senderId)}/messages`
  const templated = button ? buttonMessage(text, button) : null
  if (templated) {
    const first = await postGraph(url, token, { ...extra, recipient, message: templated })
    if (first.ok || first.status === 0 || first.status >= 500) return first
  }
  return postGraph(url, token, { ...extra, recipient, message: textMessage(text, button) })
}

export function sendPrivateReply(igAccountId: string, token: string, commentId: string, text: string, button: ReplyButton | null): Promise<SendOutcome> {
  return sendInstagramMessage(igAccountId, token, { comment_id: commentId }, text, button)
}

export function sendDirectMessage(igAccountId: string, token: string, igsid: string, text: string, button: ReplyButton | null): Promise<SendOutcome> {
  return sendInstagramMessage(igAccountId, token, { id: igsid }, text, button)
}

export function replyToComment(commentId: string, token: string, text: string): Promise<SendOutcome> {
  return postGraph(`${UNIFIED_GRAPH}/${encodeURIComponent(commentId)}/replies`, token, { message: text })
}
