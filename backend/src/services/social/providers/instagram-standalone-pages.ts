import type { LoginVariant } from "./types.js"

/**
 * "Connect Facebook Page": the `pages` login of the instagram-standalone
 * network. Same Meta app and redirect URI as the Instagram login, with the
 * Pages login configuration instead. Data only: what the callback does with
 * the tokens lives with Instagram auto-replies
 * (services/instagram-autoreply/pages-connect.ts), registered in
 * services/social/login-variant-completions.ts, so the provider registry does
 * not load the auto-reply engine.
 */

export const PAGES_CONFIG_ENV = "NODARO_CHAT_PAGES_CONFIG_ID"

export const facebookPagesLogin: LoginVariant = {
  label: "Facebook Page (Nodaro Chat)",
  requiredEnv: [PAGES_CONFIG_ENV],
  configId: () => process.env[PAGES_CONFIG_ENV] || undefined,
}
