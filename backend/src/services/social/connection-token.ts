import { supabase } from "../../lib/supabase.js"
import { decryptToken, encryptToken } from "./encryption.js"
import { refreshAccessToken } from "./oauth.js"
import type { SocialProvider } from "./providers/types.js"
import { RefreshTokenError } from "./providers/types.js"
import { withRefreshLock } from "./refresh-lock.js"

/** The columns a usable access token is resolved from. */
/** The social_connections columns a TokenBearingConnection is read from, for a select list. */
export const TOKEN_COLUMNS = "access_token_encrypted, refresh_token_encrypted, token_expires_at"

export interface TokenBearingConnection {
  id: string
  platform: string
  access_token_encrypted: string
  refresh_token_encrypted: string | null
  token_expires_at: string | null
}

type RefreshedTokens = Awaited<ReturnType<typeof refreshAccessToken>>

export async function markReconnectNeeded(connectionId: string, needed: boolean): Promise<void> {
  await supabase
    .from("social_connections")
    .update({ reconnect_needed: needed, updated_at: new Date().toISOString() })
    .eq("id", connectionId)
}

function isExpired(connection: Pick<TokenBearingConnection, "token_expires_at">): boolean {
  return Boolean(connection.token_expires_at && new Date(connection.token_expires_at) <= new Date())
}

/** Refreshed this long before it expires: one publish can run for up to 9 minutes. */
const REFRESH_MARGIN_MS = 10 * 60_000
/** A large video takes YouTube up to 45 minutes, and its thumbnail is set after it. Renewing its token costs nothing. */
const YOUTUBE_REFRESH_MARGIN_MS = 50 * 60_000

/** Expired, or about to be on a connection that can renew itself. */
function needsRefresh(connection: TokenBearingConnection): boolean {
  if (!connection.token_expires_at) return false
  const renewable = connection.platform === "youtube" ? YOUTUBE_REFRESH_MARGIN_MS : REFRESH_MARGIN_MS
  const margin = connection.refresh_token_encrypted ? renewable : 0
  return new Date(connection.token_expires_at).getTime() <= Date.now() + margin
}

function refreshError(message: string, code: "token_expired" | "refresh_failed"): RefreshTokenError {
  return Object.assign(new RefreshTokenError(message), { code })
}

async function currentRow(connection: TokenBearingConnection): Promise<TokenBearingConnection> {
  const { data } = await supabase
    .from("social_connections") // tenant-scope-ignore: the id comes from a row already read for its owner
    .select("*")
    .eq("id", connection.id)
  return (data as TokenBearingConnection[] | null)?.[0] ?? connection
}

/** Save the new tokens. A lost save means a reconnect later, so it is tried twice and never silent. */
async function saveTokens(connectionId: string, refreshed: RefreshedTokens): Promise<void> {
  const patch = {
    access_token_encrypted: encryptToken(refreshed.accessToken),
    reconnect_needed: false,
    updated_at: new Date().toISOString(),
    ...(refreshed.refreshToken ? { refresh_token_encrypted: encryptToken(refreshed.refreshToken) } : {}),
    ...(refreshed.expiresIn
      ? { token_expires_at: new Date(Date.now() + refreshed.expiresIn * 1000).toISOString() }
      : {}),
  }
  const save = () => supabase.from("social_connections").update(patch).eq("id", connectionId)
  const { error } = await save()
  if (!error) return
  const { error: again } = await save()
  if (again) console.error(`[social] could not save refreshed tokens for connection ${connectionId}:`, again.message)
}

async function refreshAndSave(stale: TokenBearingConnection, provider: SocialProvider): Promise<string> {
  // Another call may have refreshed while this one waited for its turn.
  const connection = await currentRow(stale)
  if (!needsRefresh(connection)) return decryptToken(connection.access_token_encrypted)

  let refreshed: RefreshedTokens
  try {
    refreshed = await refreshAccessToken(provider, decryptToken(connection.refresh_token_encrypted ?? ""))
  } catch {
    const now = await currentRow(connection)
    if (!isExpired(now)) return decryptToken(now.access_token_encrypted)
    if (provider.capabilities.refresh === "reconnect") await markReconnectNeeded(connection.id, true)
    throw refreshError(`Failed to refresh ${connection.platform} token. Please reconnect.`, "refresh_failed")
  }
  await saveTokens(connection.id, refreshed)
  return refreshed.accessToken
}

/** The connection's access token, refreshed and saved first when it has expired or is about to. */
export async function usableAccessToken(
  connection: TokenBearingConnection,
  provider: SocialProvider,
): Promise<string> {
  if (!needsRefresh(connection)) return decryptToken(connection.access_token_encrypted)

  if (!connection.refresh_token_encrypted || !provider.oauth) {
    if (!isExpired(connection)) return decryptToken(connection.access_token_encrypted)
    if (provider.capabilities.refresh === "reconnect") await markReconnectNeeded(connection.id, true)
    throw refreshError(`Your ${connection.platform} connection has expired. Please reconnect.`, "token_expired")
  }
  return withRefreshLock(connection.id, () => refreshAndSave(connection, provider))
}
