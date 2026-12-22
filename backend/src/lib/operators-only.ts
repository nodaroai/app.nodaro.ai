import { roleIsAdmin } from "./admin-check.js"
import { hasCredits } from "./config.js"
import { deploymentPayerActive } from "./deployment-payer.js"
import { surfaceSsoOnly } from "./surface-profile.js"

/**
 * Whether only the platform's operators, and not every admin, may add credits,
 * change prices and move accounts between plans and roles here
 * (ee/middleware/require-platform-operator.ts holds the routes to it).
 *
 * True where the people who sign in are a customer's own: under a deployment
 * payer (whose money it is), and on a deployment whose only sign-in is the
 * customer's identity provider, which can name any admin it likes (where credits
 * are sold at all: an edition without them has nothing here to guard). On the
 * second kind the host may open it to every admin with
 * `ADMINS_MANAGE_BILLING=true`. Under a payer that setting changes nothing.
 *
 * Read fresh from process.env, not from config: see `platformOperatorEmails`.
 */
export function moneyIsOperatorsOnly(): boolean {
  return deploymentPayerActive() || customerSignInIsOperatorsOnly()
}

/** The second half alone, for a caller that already knows whether there is a payer. */
export function customerSignInIsOperatorsOnly(): boolean {
  return surfaceSsoOnly() && hasCredits() && process.env.ADMINS_MANAGE_BILLING?.trim().toLowerCase() !== "true"
}

/**
 * Whether this session is a platform operator's own, let in where sign-in is
 * SSO only although it carries no SSO mark (middleware/auth.ts).
 *
 * The operator routes refuse every account the identity provider vouches for,
 * so an operator must sign in without it, and a deployment with no payer has no
 * other account that may. All three are needed, and none can be had from inside
 * the product or by registering: the address is named in
 * `PLATFORM_OPERATOR_EMAILS` on the host (never the owner fallback), the
 * account has confirmed it, and it is already an admin.
 */
export function isOperatorSession(user: { readonly email?: string | null; readonly email_confirmed_at?: string | null }, role: string | null | undefined): boolean {
  const email = user.email?.trim().toLowerCase()
  if (!email || !user.email_confirmed_at || !roleIsAdmin(role)) return false
  return (process.env.PLATFORM_OPERATOR_EMAILS ?? "").split(",").some((named) => named.trim().toLowerCase() === email)
}
