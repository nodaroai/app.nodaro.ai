import { autoreplyFacebookReady } from "../../lib/autoreply-facebook-column.js"
import { PAGES_CONFIG_ENV } from "../social/providers/instagram-standalone-pages.js"
import { listManagedPages, subscribePageWebhooks, type ManagedPage } from "./page-graph.js"
import { savePage } from "./page-store.js"
import { ownedConnections } from "./store.js"

/**
 * "Connect Facebook Page": the second login of Nodaro Chat, on the same Meta
 * app and the same redirect URI as the Instagram login, with the Pages login
 * configuration (NODARO_CHAT_PAGES_CONFIG_ID) instead.
 *
 * An Instagram professional account that is linked to a Facebook Page gets its
 * messages through the Page, so the app must also be subscribed on the Page,
 * with the Page's own token. Each Page the person shared whose Instagram
 * account is one they connected here is linked to that account (rules keep
 * working as they are), and subscribed to the Page webhooks. A Page whose
 * Instagram account is not connected here is left out and named.
 */

export { PAGES_CONFIG_ENV }

export const NO_PAGE_SHARED_MSG =
  "No Facebook Page was shared with Nodaro. Connect again and choose your Facebook Page when Facebook asks."

export function noLinkedPageMessage(pages: readonly ManagedPage[]): string {
  const names = pages.map((p) => p.name).join(", ")
  return `None of the Facebook Pages you shared (${names}) is linked to an Instagram account connected to Nodaro Chat. Connect the Instagram account first, or link it to the Page in Meta Business Suite.`
}

export interface PagesConnectResult {
  readonly label: string
}

export async function connectFacebookPages(
  userId: string,
  tokens: { readonly accessToken: string; readonly expiresIn?: number },
): Promise<PagesConnectResult> {
  if (!autoreplyFacebookReady()) throw new Error("Facebook Pages are not available yet. Try again later.")
  const pages = await listManagedPages(tokens.accessToken)
  if (pages.length === 0) throw new Error(NO_PAGE_SHARED_MSG)

  const accounts = await ownedConnections(userId)
  const byInstagramId = new Map(accounts.map((a) => [a.platform_user_id, a]))
  const linked = pages.filter((p) => p.instagramId !== undefined && byInstagramId.has(p.instagramId))
  if (linked.length === 0) throw new Error(noLinkedPageMessage(pages))

  const expiresAt = tokens.expiresIn ? new Date(Date.now() + tokens.expiresIn * 1000) : null
  const saved: string[] = []
  const problems: string[] = []
  for (const page of linked) {
    const account = byInstagramId.get(page.instagramId!)!
    if (!page.accessToken) {
      problems.push(`${page.name}: Facebook did not give Nodaro access to this Page's messages.`)
      continue
    }
    await savePage({
      userId,
      connectionId: account.id,
      pageId: page.id,
      pageName: page.name,
      instagramAccountId: page.instagramId!,
      pageToken: page.accessToken,
      expiresAt,
    })
    saved.push(page.name)
    try {
      await subscribePageWebhooks(page.id, page.accessToken)
    } catch (err) {
      problems.push(`${page.name}: ${err instanceof Error ? err.message : "the Page could not be subscribed."}`)
    }
  }
  if (problems.length > 0) {
    const prefix = saved.length > 0 ? `Connected ${saved.join(", ")}, but: ` : ""
    throw new Error(`${prefix}${problems.join(" ")}`)
  }
  return { label: saved.join(", ") }
}

