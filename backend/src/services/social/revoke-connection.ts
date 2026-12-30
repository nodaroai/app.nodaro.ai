import { supabase } from "../../lib/supabase.js"
import { decryptToken } from "./encryption.js"
import { getProvider } from "./providers/registry.js"

/** What a deleted connection leaves behind for giving its access back. */
export interface RemovedConnection {
  platform: string
  platform_user_id: string
  access_token_encrypted: string
  refresh_token_encrypted: string | null
}

export const REMOVED_CONNECTION_COLUMNS =
  "id, platform, platform_user_id, access_token_encrypted, refresh_token_encrypted"

/** Another connection of the same account still needs the access: a network's revoke ends all of them. */
async function stillConnectedElsewhere(removed: RemovedConnection): Promise<boolean> {
  const { data, error } = await supabase
    .from("social_connections") // tenant-scope-ignore: asks only whether any other connection of this account exists
    .select("id")
    .eq("platform", removed.platform)
    .eq("platform_user_id", removed.platform_user_id)
    .limit(1)
  if (error) throw new Error(error.message)
  return Boolean(data?.length)
}

/**
 * Give the access back at the network itself, after the connection is deleted
 * here. The user is already disconnected, so a network that does not answer is
 * logged and never fails the disconnect.
 */
export async function revokeRemovedConnection(removed: RemovedConnection): Promise<void> {
  const revoke = getProvider(removed.platform)?.revokeAccess
  if (!revoke) return
  try {
    if (await stillConnectedElsewhere(removed)) return
    await revoke(decryptToken(removed.refresh_token_encrypted ?? removed.access_token_encrypted))
  } catch (error) {
    console.error(`[social] could not revoke ${removed.platform} access:`, error instanceof Error ? error.message : "unknown error")
  }
}
