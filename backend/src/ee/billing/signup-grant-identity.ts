import type { FastifyBaseLogger } from "fastify"
import { supabase } from "../../lib/supabase.js"
import { SSO_APP_METADATA_KEY } from "../../lib/sso-linking.js"
import { getSsoProvider, getSsoProviders } from "../../lib/sso-providers.js"
import { surfaceSsoOnly } from "../../lib/surface-profile.js"

/**
 * What the deployment's own identity provider says about an account, as the
 * free-credit decision reads it.
 *
 * An account that signs in through the deployment's identity provider is
 * created by the server with an address, so the sign-in service files it under
 * the same provider as a password account. What tells the two apart is the
 * mark the SSO path stamps on `app_metadata` (`sso-linking.ts`), which only the
 * service role can write — never the `user_metadata` copy, which any client can.
 * The mark counts only while it names a provider this deployment configures.
 */
export interface GrantIdentity {
  /** The account is linked to an identity provider this deployment configures. */
  vouched: boolean
  /**
   * `vouched`, on a deployment where that provider is the only way in: the
   * provider is what tells one person from another there, so the browser,
   * device, network and organisation signals do not decide.
   */
  decides: boolean
}

export const NO_GRANT_IDENTITY: GrantIdentity = { vouched: false, decides: false }

export function grantIdentityOf(appMetadata: unknown): GrantIdentity {
  const mark = (appMetadata as Record<string, unknown> | null | undefined)?.[SSO_APP_METADATA_KEY]
  if (typeof mark !== "string" || mark.length === 0 || !getSsoProvider(mark)) return NO_GRANT_IDENTITY
  return { vouched: true, decides: surfaceSsoOnly() }
}

/** No account can be vouched for here: the deployment configures no identity provider. */
export function noIdentityProvider(): boolean {
  return getSsoProviders().length === 0
}

/**
 * One account's standing, read from the sign-in service. A read that fails is
 * "not vouched": the ordinary rules then decide, as they did before.
 */
export async function readGrantIdentity(userId: string, log: FastifyBaseLogger): Promise<GrantIdentity> {
  if (noIdentityProvider()) return NO_GRANT_IDENTITY
  try {
    const { data, error } = await supabase.auth.admin.getUserById(userId)
    if (error || !data?.user) {
      log.warn({ err: error, userId }, "signup grant: identity read failed")
      return NO_GRANT_IDENTITY
    }
    return grantIdentityOf(data.user.app_metadata)
  } catch (err) {
    log.warn({ err, userId }, "signup grant: identity read threw")
    return NO_GRANT_IDENTITY
  }
}
