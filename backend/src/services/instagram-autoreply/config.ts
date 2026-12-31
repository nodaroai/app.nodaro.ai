import { checkIsAdmin } from "../../lib/admin-check.js"

/**
 * The rollout switch for Instagram auto-replies: INSTAGRAM_AUTOREPLY.
 *
 *   off      (default) nothing is answered and the routes say the feature is off.
 *   testers  only admin accounts and the user ids in INSTAGRAM_AUTOREPLY_TESTER_IDS
 *            (comma separated) may use it; events for anyone else are stored
 *            and ignored.
 *   on       everyone.
 *
 * Read from process.env at every call, so a change takes effect on restart of
 * the env alone, never from a cached copy.
 */
export type AutoreplyMode = "off" | "testers" | "on"

export function autoreplyMode(): AutoreplyMode {
  const raw = process.env.INSTAGRAM_AUTOREPLY?.trim().toLowerCase()
  return raw === "on" || raw === "testers" ? raw : "off"
}

function testerIds(): ReadonlySet<string> {
  return new Set(
    (process.env.INSTAGRAM_AUTOREPLY_TESTER_IDS ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id.length > 0),
  )
}

/** Whether this account may use auto-replies under the current mode. */
export async function autoreplyEnabledFor(userId: string): Promise<boolean> {
  const mode = autoreplyMode()
  if (mode === "on") return true
  if (mode === "off") return false
  if (testerIds().has(userId)) return true
  try {
    return await checkIsAdmin(userId)
  } catch {
    return false
  }
}

/** The secret Meta signs webhook deliveries with: the Nodaro Chat app's. */
export function webhookAppSecret(): string | undefined {
  const secret = process.env.NODARO_CHAT_APP_SECRET
  return secret && secret.length > 0 ? secret : undefined
}

/** The token Meta echoes when it verifies the webhook address. */
export function webhookVerifyToken(): string | undefined {
  const token = process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN
  return token && token.length > 0 ? token : undefined
}

/** The provider whose accounts auto-replies run on. */
export const AUTOREPLY_PLATFORM = "instagram-standalone"
