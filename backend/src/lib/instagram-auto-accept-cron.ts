import { randomUUID } from "node:crypto"
import { NotPublishedError, RefreshTokenError } from "../services/social/providers/types.js"
import { GraphRefusedError, META_SIGNED_OUT_CODE } from "../services/social/platforms/graph-error.js"
import { answerInstagramInvite, listInstagramInvites } from "../services/social/platforms/instagram-invites.js"
import { getProvider } from "../services/social/providers/registry.js"
import { markReconnectNeeded, usableAccessToken, type TokenBearingConnection } from "../services/social/connection-token.js"
import { scheduleTriggersEnabled } from "./config.js"
import { redis } from "./queue.js"
import { socialAutoAcceptReady } from "./social-auto-accept-column.js"
import { supabase } from "./supabase.js"

/**
 * Accepts invitations to a shared Instagram post from the usernames an
 * account's owner chose (`collab_accept_from`), and from nobody else.
 * Instagram tells no one about a new invitation, so they are looked up.
 *
 * An account with no names chosen is never read. One server does each round:
 * the key in Redis also keeps restarts from spending an account's daily calls.
 */
const TICK_MS = 5 * 60_000
const ROUND_MS = 30 * 60_000
const ROUND_KEY = "social:instagram-auto-accept:round"
const PAGE = 200

interface AutoAcceptAccount extends TokenBearingConnection {
  readonly platform_user_id: string
  readonly collab_accept_from: string[] | null
}

let intervalId: ReturnType<typeof setInterval> | null = null

/** The account as it is now: a round can be minutes long, and the owner may have changed the list or disconnected. */
async function accountNow(id: string): Promise<AutoAcceptAccount | null> {
  const { data, error } = await supabase
    .from("social_connections") // tenant-scope-ignore: the id comes from a row this round read
    .select("*")
    .eq("id", id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data as AutoAcceptAccount | null
}

/** Asks for a new sign-in, unless the owner already signed in again. */
async function askToReconnect(account: AutoAcceptAccount): Promise<void> {
  const now = await accountNow(account.id)
  if (now?.access_token_encrypted === account.access_token_encrypted) await markReconnectNeeded(account.id, true)
}

/** Accepts what one account's owner chose to accept; how many. */
async function acceptFor(id: string): Promise<number> {
  const account = await accountNow(id)
  const provider = account && getProvider(account.platform)
  if (!account || !provider || !account.collab_accept_from?.length) return 0
  const chosen = new Set(account.collab_accept_from)
  try {
    const token = await usableAccessToken(account, provider)
    const wanted = (await listInstagramInvites(token, account.platform_user_id)).filter((invite) => chosen.has(invite.from))
    let accepted = 0
    for (const invite of wanted) {
      if (!(await accountNow(id))?.collab_accept_from?.includes(invite.from)) continue
      try {
        await answerInstagramInvite(token, account.platform_user_id, invite.id, true)
        accepted++
      } catch (err) {
        // Out of calls, or signed out: no other would work. Else only this one failed (taken back, expired).
        if (err instanceof NotPublishedError || isSignedOut(err)) throw err
        console.error(`[instagram-auto-accept] account ${account.id}: one invitation failed:`, err instanceof Error ? err.message : "failed")
      }
    }
    return accepted
  } catch (err) {
    if (err instanceof RefreshTokenError || isSignedOut(err)) await askToReconnect(account)
    console.error(`[instagram-auto-accept] account ${account.id}:`, err instanceof Error ? err.message : "failed")
    return 0
  }
}

const isSignedOut = (err: unknown): boolean => err instanceof GraphRefusedError && err.graph.code === META_SIGNED_OUT_CODE

export async function acceptChosenInvites(): Promise<number> {
  if (!socialAutoAcceptReady()) return 0
  if ((await redis.set(ROUND_KEY, randomUUID(), "PX", ROUND_MS, "NX")) !== "OK") return 0
  let accepted = 0
  let after = ""
  for (;;) {
    const query = supabase
      .from("social_connections") // tenant-scope-ignore: every owner's accounts, each acted on with its own token
      .select("id")
      .eq("platform", "instagram")
      .not("collab_accept_from", "is", null)
      .not("reconnect_needed", "is", true)
      .order("id", { ascending: true })
      .limit(PAGE)
    const { data, error } = await (after ? query.gt("id", after) : query)
    if (error) throw new Error(error.message)
    const accounts = (data ?? []) as Array<{ id: string }>
    for (const { id } of accounts) {
      accepted += await acceptFor(id).catch((err) => {
        console.error(`[instagram-auto-accept] account ${id}:`, err instanceof Error ? err.message : "failed")
        return 0
      })
    }
    if (accounts.length < PAGE) return accepted
    after = accounts[accounts.length - 1]!.id
  }
}

export function startInstagramAutoAcceptCron(): void {
  // Staging and production share one database: only the one that publishes scheduled posts answers invitations.
  if (intervalId || !scheduleTriggersEnabled()) return
  intervalId = setInterval(() => {
    acceptChosenInvites().catch((err) => console.error("[instagram-auto-accept] round failed:", err))
  }, TICK_MS)
}

export function stopInstagramAutoAcceptCron(): void {
  if (intervalId) clearInterval(intervalId)
  intervalId = null
}
