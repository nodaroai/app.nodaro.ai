// @reads-none calls the Facebook Graph API over the network; reads no file
import { META_SIGNED_OUT_CODE } from "../social/platforms/graph-error.js"
import { UNIFIED_GRAPH } from "../social/platforms/instagram-unified.js"
import { postGraph, sendInstagramMessage, type ReplyButton, type SendOutcome } from "./graph.js"

/**
 * The Facebook Page calls of Nodaro Chat. The Page login (the "Nodaro Chat
 * Pages" login configuration) returns a Business Integration System User
 * token; each Page shared with it has its own Page access token, read here,
 * and every Page call is made with that Page token:
 *
 *   list Pages        GET  /me/accounts (fields id,name,access_token,instagram_business_account)
 *                     falling back to /me/assigned_pages + GET /{page-id} for the token
 *   subscribe         POST /{page-id}/subscribed_apps  subscribed_fields=messages,messaging_postbacks,feed
 *   private reply     POST /{page-id}/messages  recipient { comment_id }  (one per comment, within 7 days)
 *   message           POST /{page-id}/messages  recipient { id: PSID or IGSID }, messaging_type RESPONSE
 *   public reply      POST /{comment-id}/comments  message
 *   read comment      GET  /{comment-id}?fields=message,from  (a feed webhook may leave the words out)
 *
 * The same /{page-id}/messages call answers Instagram messages of an account
 * linked to the Page (Instagram Messaging through the Messenger Platform):
 * the recipient is then the person's Instagram-scoped id.
 */

/** The webhook fields a Page is subscribed to. */
export const PAGE_WEBHOOK_FIELDS = ["messages", "messaging_postbacks", "feed"] as const

export interface ManagedPage {
  readonly id: string
  readonly name: string
  readonly accessToken?: string
  readonly instagramId?: string
  readonly instagramUsername?: string
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined)
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)

const PAGE_FIELDS = "id,name,access_token,instagram_business_account{id,username}"

async function getJson(url: string, token: string): Promise<{ ok: boolean; status: number; body: Obj | null }> {
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    let body: Obj | null = null
    try {
      body = obj(await res.json()) ?? null
    } catch {
      body = null
    }
    return { ok: res.ok, status: res.status, body }
  } catch {
    return { ok: false, status: 0, body: null }
  }
}

function graphMessage(body: Obj | null, fallback: string): string {
  const message = str(obj(body?.error)?.message)
  return message ? message.slice(0, 300) : fallback
}

/** One Page row of a Graph answer, or null when it has no id. */
export function pageOf(row: unknown): ManagedPage | null {
  const page = obj(row)
  const id = str(page?.id)
  if (!page || !id) return null
  const ig = obj(page.instagram_business_account)
  const accessToken = str(page.access_token)
  const instagramId = str(ig?.id)
  const instagramUsername = str(ig?.username)
  return {
    id,
    name: str(page.name) ?? id,
    ...(accessToken ? { accessToken } : {}),
    ...(instagramId ? { instagramId } : {}),
    ...(instagramUsername ? { instagramUsername } : {}),
  }
}

const pagesOf = (body: Obj | null): ManagedPage[] =>
  (Array.isArray(body?.data) ? body.data : []).map(pageOf).filter((p): p is ManagedPage => p !== null)

/** A Page read on its own, for its token and its Instagram account. */
async function readPage(pageId: string, token: string): Promise<ManagedPage | null> {
  const res = await getJson(`${UNIFIED_GRAPH}/${encodeURIComponent(pageId)}?fields=${encodeURIComponent(PAGE_FIELDS)}`, token)
  return res.ok ? pageOf(res.body) : null
}

/**
 * The Pages this login was given, each with its Page token when Meta returns
 * one. `/me/accounts` is asked first; a system user whose Pages it does not
 * list is asked `/me/assigned_pages`, and each Page is then read for its token.
 */
export async function listManagedPages(token: string): Promise<ManagedPage[]> {
  const accounts = await getJson(`${UNIFIED_GRAPH}/me/accounts?fields=${encodeURIComponent(PAGE_FIELDS)}&limit=100`, token)
  let pages = accounts.ok ? pagesOf(accounts.body) : []
  if (pages.length === 0) {
    const assigned = await getJson(`${UNIFIED_GRAPH}/me/assigned_pages?fields=id,name&limit=100`, token)
    if (!assigned.ok && !accounts.ok) {
      throw new Error(`Facebook Pages could not be read: ${graphMessage(accounts.body, `HTTP ${accounts.status}`)}`)
    }
    pages = assigned.ok ? pagesOf(assigned.body) : []
  }
  return Promise.all(
    pages.map(async (page) => {
      if (page.accessToken && page.instagramId) return page
      const full = await readPage(page.id, token)
      return full ? { ...page, ...full } : page
    }),
  )
}

/** Subscribe the Page to this app's webhooks. Safe to call again: Meta keeps one subscription per app and Page. */
export async function subscribePageWebhooks(pageId: string, pageToken: string): Promise<void> {
  const params = new URLSearchParams({ subscribed_fields: PAGE_WEBHOOK_FIELDS.join(",") })
  let ok = false
  let status = 0
  let body: Obj | null = null
  try {
    const res = await fetch(`${UNIFIED_GRAPH}/${encodeURIComponent(pageId)}/subscribed_apps?${params.toString()}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${pageToken}` },
    })
    status = res.status
    try {
      body = obj(await res.json()) ?? null
    } catch {
      body = null
    }
    ok = res.ok && body?.success === true
  } catch {
    ok = false
  }
  if (!ok) throw new Error(`The Facebook Page could not be subscribed: ${graphMessage(body, `HTTP ${status}`)}`)
}

/** A private reply from the Page to one comment (a Facebook comment, or an Instagram one of the linked account). */
export function sendPagePrivateReply(pageId: string, pageToken: string, commentId: string, text: string, button: ReplyButton | null): Promise<SendOutcome> {
  return sendInstagramMessage(pageId, pageToken, { comment_id: commentId }, text, button)
}

/** A message from the Page inside the 24-hour window: to a Messenger PSID, or an IGSID of the linked account. */
export function sendPageMessage(pageId: string, pageToken: string, recipientId: string, text: string, button: ReplyButton | null): Promise<SendOutcome> {
  return sendInstagramMessage(pageId, pageToken, { id: recipientId }, text, button, { messaging_type: "RESPONSE" })
}

export type CommentRead =
  | { readonly ok: true; readonly message: string; readonly fromId?: string; readonly fromName?: string }
  | { readonly ok: false; readonly error: string; readonly code: number | null; readonly status: number }

/** Graph's answer to a token that can no longer be used: the Page must be connected again. */
export function isPageAuthError(read: { readonly code: number | null; readonly status: number }): boolean {
  return read.code === META_SIGNED_OUT_CODE || read.status === 401
}

/**
 * One comment on the Page, read with the Page token: its words and who wrote
 * it. Meta's `feed` webhook sometimes leaves `message` out (seen on a comment
 * under a Page reel), so the words are read here before any rule is matched.
 * Never throws.
 */
export async function readPageComment(commentId: string, pageToken: string): Promise<CommentRead> {
  const res = await getJson(`${UNIFIED_GRAPH}/${encodeURIComponent(commentId)}?fields=message,from`, pageToken)
  if (!res.ok) {
    const code = obj(res.body?.error)?.code
    return {
      ok: false,
      error: graphMessage(res.body, res.status === 0 ? "Network error" : `HTTP ${res.status}`),
      code: typeof code === "number" ? code : null,
      status: res.status,
    }
  }
  const from = obj(res.body?.from)
  const fromId = str(from?.id)
  const fromName = str(from?.name)
  return {
    ok: true,
    message: typeof res.body?.message === "string" ? res.body.message : "",
    ...(fromId ? { fromId } : {}),
    ...(fromName ? { fromName } : {}),
  }
}

/** A public reply under a Facebook comment, as the Page. */
export function replyToPageComment(commentId: string, pageToken: string, text: string): Promise<SendOutcome> {
  return postGraph(`${UNIFIED_GRAPH}/${encodeURIComponent(commentId)}/comments`, pageToken, { message: text })
}
