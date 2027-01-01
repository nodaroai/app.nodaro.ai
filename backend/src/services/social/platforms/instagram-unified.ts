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

/**
 * The Meta user ids the login's token names, for the data deletion callback.
 *
 * Meta signs a deletion (or deauthorize) request with the app-scoped id of the
 * PERSON who logged in, while `/me` on this token is the business's system
 * user (kept as `root_internal_id`, to group one login's accounts). So the
 * token is also read with `debug_token`, under this app's own app token, and
 * the `user_id` it names is kept with the connection (metadata
 * `meta_user_ids`); routes/meta-callbacks.ts matches a request against it.
 *
 * Best effort and never throws: an empty list when the app is not configured
 * or Meta refuses, and the connect goes on.
 */
export async function fetchLoginUserIds(accessToken: string): Promise<string[]> {
  const appId = process.env.NODARO_CHAT_APP_ID
  const appSecret = process.env.NODARO_CHAT_APP_SECRET
  if (!appId || !appSecret) return []
  try {
    const res = await fetch(`${UNIFIED_GRAPH}/debug_token?input_token=${encodeURIComponent(accessToken)}`, {
      headers: { Authorization: `Bearer ${appId}|${appSecret}` },
    })
    if (!res.ok) return []
    const data = ((await readJson(res)) as { data?: { user_id?: unknown; is_valid?: unknown } } | null)?.data
    if (!data || data.is_valid === false) return []
    return typeof data.user_id === "string" && data.user_id.length > 0 ? [data.user_id] : []
  } catch {
    return []
  }
}
