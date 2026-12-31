import { autoreplyFacebookReady } from "../../lib/autoreply-facebook-column.js"
import { supabase } from "../../lib/supabase.js"
import { decryptToken, encryptToken } from "../social/encryption.js"

/**
 * The Facebook Page linked to a connected Instagram account
 * (`ig_autoreply_pages`, migration 999131). Server-only table; the Page token
 * is encrypted here before it is written and decrypted only to make a call.
 * Until the migration is in the database every read answers "no Page".
 */

export interface LinkedPage {
  readonly id: string
  readonly user_id: string
  readonly connection_id: string
  readonly page_id: string
  readonly page_name: string
  readonly instagram_account_id: string
  readonly access_token_encrypted: string
  readonly token_expires_at: string | null
  readonly reconnect_needed: boolean
}

const PAGE_COLUMNS =
  "id, user_id, connection_id, page_id, page_name, instagram_account_id, access_token_encrypted, token_expires_at, reconnect_needed"

/** The Page linked to one connected account, or null. */
export async function linkedPage(connectionId: string): Promise<LinkedPage | null> {
  if (!autoreplyFacebookReady()) return null
  const { data, error } = await supabase
    .from("ig_autoreply_pages") // tenant-scope-ignore: the connection was read for its owner first
    .select(PAGE_COLUMNS)
    .eq("connection_id", connectionId)
    .maybeSingle()
  if (error) throw new Error(`the Facebook Page could not be read: ${error.message}`)
  return (data as unknown as LinkedPage | null) ?? null
}

/** Every Page linked to one owner's accounts. */
export async function ownedPages(userId: string): Promise<LinkedPage[]> {
  if (!autoreplyFacebookReady()) return []
  const { data, error } = await supabase.from("ig_autoreply_pages").select(PAGE_COLUMNS).eq("user_id", userId)
  if (error) throw new Error(`Facebook Pages could not be read: ${error.message}`)
  return (data ?? []) as unknown as LinkedPage[]
}

/** The rows of one Facebook Page, newest first (several people may have linked it). */
export async function pagesForPageId(pageId: string): Promise<LinkedPage[]> {
  if (!autoreplyFacebookReady()) return []
  const { data, error } = await supabase
    .from("ig_autoreply_pages") // tenant-scope-ignore: a webhook names the Page, and every owner of it is answered for
    .select(PAGE_COLUMNS)
    .eq("page_id", pageId)
    .order("updated_at", { ascending: false })
  if (error) throw new Error(`Facebook Pages could not be read: ${error.message}`)
  return (data ?? []) as unknown as LinkedPage[]
}

export interface PageToSave {
  readonly userId: string
  readonly connectionId: string
  readonly pageId: string
  readonly pageName: string
  readonly instagramAccountId: string
  readonly pageToken: string
  readonly expiresAt: Date | null
}

/** Link a Page to an account (replacing the account's earlier Page, if any). */
export async function savePage(page: PageToSave): Promise<void> {
  if (!autoreplyFacebookReady()) throw new Error("Facebook Pages are not available yet. Try again later.")
  const { error } = await supabase.from("ig_autoreply_pages").upsert(
    {
      user_id: page.userId,
      connection_id: page.connectionId,
      page_id: page.pageId,
      page_name: page.pageName.slice(0, 200) || page.pageId,
      instagram_account_id: page.instagramAccountId,
      access_token_encrypted: encryptToken(page.pageToken),
      token_expires_at: page.expiresAt ? page.expiresAt.toISOString() : null,
      reconnect_needed: false,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "connection_id" },
  )
  if (error) throw new Error(`the Facebook Page could not be saved: ${error.message}`)
}

export async function markPageReconnectNeeded(pageRowId: string): Promise<void> {
  await supabase
    .from("ig_autoreply_pages") // tenant-scope-ignore: the row was read for its owner first
    .update({ reconnect_needed: true, updated_at: new Date().toISOString() })
    .eq("id", pageRowId)
}

/**
 * The Page token, when it can still be used: not marked for a reconnect and
 * not past its expiry. Null otherwise (the row is then marked to connect again).
 */
export async function usablePageToken(page: LinkedPage, now: Date = new Date()): Promise<string | null> {
  if (page.reconnect_needed) return null
  if (page.token_expires_at && new Date(page.token_expires_at).getTime() <= now.getTime()) {
    await markPageReconnectNeeded(page.id)
    return null
  }
  try {
    return decryptToken(page.access_token_encrypted)
  } catch {
    await markPageReconnectNeeded(page.id)
    return null
  }
}
