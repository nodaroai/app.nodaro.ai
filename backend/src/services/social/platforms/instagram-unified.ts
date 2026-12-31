// @reads-none calls the Instagram Graph API over the network; reads no file
/**
 * Instagram API with Unified Login (the `instagram-standalone` provider).
 *
 * The person logs in with Instagram (or Facebook) through Facebook Login for
 * Business with a login configuration (`config_id`). The code exchange returns
 * a Business Integration System User token that belongs to the person's
 * business, not to a Facebook user and not to a Page, so:
 *
 *   - `/me` is the system user; the Instagram accounts the person granted are
 *     listed with `/me/assigned_instagram_accounts`.
 *   - Every call goes to graph.facebook.com with the Instagram account's id in
 *     the path. graph.instagram.com and Instagram User tokens do not apply.
 *   - No Facebook Page is needed anywhere in the chain.
 */

export const UNIFIED_GRAPH = "https://graph.facebook.com/v25.0"

/** The webhook fields an account is subscribed to after it connects. */
export const INSTAGRAM_WEBHOOK_FIELDS = ["comments", "messages", "messaging_postbacks"] as const

export interface AssignedInstagramAccount {
  readonly id: string
  readonly username: string
  readonly avatarUrl?: string
}

interface GraphFailure {
  readonly error?: { readonly message?: string; readonly code?: number }
}

/** Meta's own sentence for a failed call, never the token. */
function graphMessage(body: unknown, fallback: string): string {
  const message = (body as GraphFailure | null)?.error?.message
  return typeof message === "string" && message.length > 0 ? message.slice(0, 300) : fallback
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    return null
  }
}

/** The Instagram professional accounts this login was granted. */
export async function listAssignedInstagramAccounts(accessToken: string): Promise<AssignedInstagramAccount[]> {
  const url = `${UNIFIED_GRAPH}/me/assigned_instagram_accounts?fields=id,username,profile_picture_url&limit=100`
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  const body = await readJson(res)
  if (!res.ok) throw new Error(`Instagram accounts could not be read: ${graphMessage(body, `HTTP ${res.status}`)}`)
  const rows = ((body as { data?: unknown } | null)?.data ?? []) as Array<{ id?: unknown; username?: unknown; profile_picture_url?: unknown }>
  return rows
    .filter((row): row is { id: string; username?: unknown; profile_picture_url?: unknown } => typeof row.id === "string" && row.id.length > 0)
    .map((row) => ({
      id: row.id,
      username: typeof row.username === "string" ? row.username : row.id,
      ...(typeof row.profile_picture_url === "string" ? { avatarUrl: row.profile_picture_url } : {}),
    }))
}

/** The system user behind this login: groups the accounts of one login. */
export async function fetchSystemUserId(accessToken: string): Promise<string | undefined> {
  try {
    const res = await fetch(`${UNIFIED_GRAPH}/me?fields=id`, { headers: { Authorization: `Bearer ${accessToken}` } })
    if (!res.ok) return undefined
    const body = (await readJson(res)) as { id?: unknown } | null
    return typeof body?.id === "string" ? body.id : undefined
  } catch {
    return undefined
  }
}

/**
 * Subscribe the account to this app's webhooks, so its comments and messages
 * reach `/v1/instagram/webhook`. Safe to call again: Meta keeps one
 * subscription per app and account.
 */
export async function subscribeInstagramWebhooks(igUserId: string, accessToken: string): Promise<void> {
  const params = new URLSearchParams({ subscribed_fields: INSTAGRAM_WEBHOOK_FIELDS.join(",") })
  const res = await fetch(`${UNIFIED_GRAPH}/${encodeURIComponent(igUserId)}/subscribed_apps?${params.toString()}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  const body = await readJson(res)
  if (!res.ok || (body as { success?: unknown } | null)?.success !== true) {
    throw new Error(`Instagram webhooks could not be subscribed: ${graphMessage(body, `HTTP ${res.status}`)}`)
  }
}
