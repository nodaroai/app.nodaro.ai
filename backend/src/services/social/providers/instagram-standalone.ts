import { instagramUnifiedPublisher } from "../platforms/instagram.js"
import {
  fetchLoginUserIds,
  fetchSystemUserId,
  listAssignedInstagramAccounts,
  subscribeInstagramWebhooks,
} from "../platforms/instagram-unified.js"
import { withMetaUserIds } from "../meta-user-ids.js"
import { facebookPagesLogin } from "./instagram-standalone-pages.js"
import { META_PHOTO_MAX_BYTES } from "../photo-limits.js"
import type { AccountChoice, PlatformUserInfo, SocialProvider } from "./types.js"

/**
 * Instagram with no Facebook needed — a SECOND way to reach Instagram,
 * alongside the Facebook-chained `instagram` provider, on its own Meta app.
 *
 * It uses Meta's "Instagram API with Unified Login": Facebook Login for
 * Business with a login configuration (NODARO_CHAT_CONFIG_ID), where the person
 * signs in with their Instagram account (or Facebook) and grants Instagram
 * professional accounts directly. No Facebook Page is created, linked or
 * chosen. The token returned is a Business Integration System User token that
 * does not expire; the accounts are listed from `/me/assigned_instagram_accounts`
 * (platforms/instagram-unified.ts) and the person picks one when there are
 * several.
 *
 * The id stays `instagram-standalone`: it is the redirect path registered in
 * the app (`/v1/social/callback/instagram-standalone`) and the value of
 * `social_connections.platform` for these accounts.
 *
 * Its `pages` login variant ("Connect Facebook Page", the Nodaro Chat Pages
 * login configuration) uses the same app and the same redirect URI: it links
 * the Facebook Page of an account connected here, so an account whose
 * messages Meta routes through its Page can be answered too
 * (services/instagram-autoreply/pages-connect.ts).
 */

const NO_ACCOUNT_MSG =
  "No Instagram professional account was shared with Nodaro. Connect again and choose your Instagram account when Instagram asks."

async function listChoices(accessToken: string): Promise<AccountChoice[]> {
  const [accounts, rootId] = await Promise.all([listAssignedInstagramAccounts(accessToken), fetchSystemUserId(accessToken)])
  return accounts.map((account) => ({
    id: account.id,
    name: `@${account.username}`,
    ...(account.avatarUrl ? { avatarUrl: account.avatarUrl } : {}),
    ...(rootId ? { rootId } : {}),
  }))
}

async function finalizeChoice(accessToken: string, accountId: string): Promise<PlatformUserInfo> {
  const [accounts, loginUserIds] = await Promise.all([listAssignedInstagramAccounts(accessToken), fetchLoginUserIds(accessToken)])
  const account = accounts.find((a) => a.id === accountId)
  if (!account) throw new Error("The chosen Instagram account is no longer available.")
  return {
    id: account.id,
    username: `@${account.username}`,
    ...(account.avatarUrl ? { avatarUrl: account.avatarUrl } : {}),
    // `instagram_user_id`: the key the Facebook-chained provider writes, so the
    // shared publisher reads one field however the account was connected.
    // `meta_user_ids`: the person behind the login, for Meta's data deletion
    // callback (root_internal_id holds the business's system user here).
    metadata: withMetaUserIds({ instagram_user_id: account.id, login: "unified" }, loginUserIds),
  }
}

export const instagramStandaloneProvider: SocialProvider = {
  id: "instagram-standalone",
  label: "Instagram (no Facebook needed)",
  connectKind: "oauth2_between_steps",
  category: "social",
  editor: "normal",
  capabilities: {
    schedule: true,
    comment: false,
    media: ["image", "video", "carousel", "story"],
    // The system user token does not expire; if Meta ever refuses it (the
    // person removed the app), the account is marked to connect again.
    refresh: "reconnect",
  },
  requiredEnv: ["NODARO_CHAT_APP_ID", "NODARO_CHAT_APP_SECRET", "NODARO_CHAT_CONFIG_ID"],
  maxConcurrentJob: 400,
  // Instagram refuses a JPEG over 8 MB; a bigger photo is re-encoded first.
  photoMaxBytes: META_PHOTO_MAX_BYTES,
  setupHint: "oauth-flow#instagram-standalone",
  oauth: {
    authUrl: "https://www.facebook.com/v25.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v25.0/oauth/access_token",
    // The login configuration carries the permissions; this list is what it
    // grants, kept here for the record (config_id replaces `scope`).
    scopes: ["instagram_basic", "instagram_content_publish", "instagram_manage_comments", "instagram_manage_messages"],
    clientId: () => process.env.NODARO_CHAT_APP_ID || "",
    clientSecret: () => process.env.NODARO_CHAT_APP_SECRET || "",
    configId: () => process.env.NODARO_CHAT_CONFIG_ID,
  },
  loginVariants: { pages: facebookPagesLogin },
  listAccounts: listChoices,
  finalizeAccount: finalizeChoice,
  noAccountsMessage: NO_ACCOUNT_MSG,
  async onConnected(accessToken, userInfo) {
    await subscribeInstagramWebhooks(userInfo.id, accessToken)
  },
  publisher: instagramUnifiedPublisher,
}
