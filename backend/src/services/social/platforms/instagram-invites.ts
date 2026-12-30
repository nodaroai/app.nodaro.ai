import { instagramUsername } from "@nodaro/render-rules"
import { FACEBOOK_GRAPH_HOST } from "./instagram.js"
import { graphRefusal } from "./graph-error.js"

/**
 * Invitations to share someone else's Instagram post, received by a connected
 * account. Facebook Login only: Instagram Login has no such call.
 *
 * Instagram answers a list with the post's caption and file too. Only who
 * invited and the id needed to answer are taken from it: the post itself is
 * never kept, logged or returned.
 */

export interface InstagramInvite {
  /** The invited post's id: what an answer names. */
  readonly id: string
  /** The username of the account that sent it. */
  readonly from: string
}

const PAGE_SIZE = 50
/** 300 reads per account per day are allowed, so one listing never runs on. */
const MAX_PAGES = 4
const TIMEOUT_MS = 20_000

const INVITE_ID = /^\d{1,30}$/
export const isInviteId = (raw: string): boolean => INVITE_ID.test(raw)

interface InvitesAnswer {
  readonly data?: ReadonlyArray<{ readonly media_id?: unknown; readonly media_owner_username?: unknown }>
  readonly paging?: { readonly next?: unknown; readonly cursors?: { readonly after?: unknown } }
}

async function invitesCall(accessToken: string, account: string, method: "GET" | "POST", query: Record<string, string>): Promise<unknown> {
  const url = `${FACEBOOK_GRAPH_HOST.graph}/${encodeURIComponent(account)}/collaboration_invites?${new URLSearchParams(query)}`
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (response.ok) return response.json()
  const text = await response.text()
  if (response.status >= 500) throw new Error(`Instagram answered ${response.status} to an invitations call`)
  throw graphRefusal("Instagram", response.status, text)
}

function inviteOf(row: { readonly media_id?: unknown; readonly media_owner_username?: unknown }): InstagramInvite | null {
  const from = instagramUsername(row.media_owner_username)
  const id = String(row.media_id ?? "")
  return from && isInviteId(id) ? { id, from } : null
}

/** The invitations waiting for an answer. */
export async function listInstagramInvites(accessToken: string, account: string): Promise<InstagramInvite[]> {
  let invites: InstagramInvite[] = []
  let after: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer = (await invitesCall(accessToken, account, "GET", { limit: String(PAGE_SIZE), ...(after ? { after } : {}) })) as InvitesAnswer
    invites = [...invites, ...(answer.data ?? []).map(inviteOf).filter((invite): invite is InstagramInvite => invite !== null)]
    const next = answer.paging?.cursors?.after
    if (!answer.paging?.next || typeof next !== "string") break
    after = next
  }
  return invites
}

/** Accepts or declines one. Accepted, the post shows on this account's profile too. */
export async function answerInstagramInvite(accessToken: string, account: string, invite: string, accept: boolean): Promise<void> {
  const answer = (await invitesCall(accessToken, account, "POST", { media_id: invite, accept: String(accept) })) as { success?: unknown }
  if (answer.success !== true) throw new Error("Instagram did not confirm the answer to the invitation")
}
