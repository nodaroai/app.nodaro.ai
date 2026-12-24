import type { FastifyBaseLogger } from "fastify"
import { supabase } from "../../lib/supabase.js"
import { signupGrantsEnabled } from "./free-grant-scope.js"
import type { FreeGrantState } from "./free-grant-states.js"
import { activateSignupGrant, readClaimSignal } from "./signup-grant.js"
import { noIdentityProvider, readGrantIdentity } from "./signup-grant-identity.js"
import { withheldForProviderOnly } from "./signup-grant-policy.js"

export interface IdentityRetryOutcome {
  retried: boolean
  state: FreeGrantState
  /** This call moved the credits. */
  activated: boolean
}

const NOT_RETRIED: IdentityRetryOutcome = { retried: false, state: "withheld", activated: false }

/**
 * 'withheld' → 'granted' for an account the deployment's own identity provider
 * vouches for, when the decision that withheld it no longer stands
 * (`signup-grant-identity.ts`):
 *
 *  - the provider is the only way in: no signal decides for such an account,
 *    so whatever the earlier claim was withheld for, the answer today is
 *    "granted";
 *  - any deployment: the earlier claim was withheld only by the provider gate,
 *    which does not apply to a vouched account. Every other rule ran on that
 *    claim and found nothing.
 *
 * The earlier decision was made before the account was linked, or by a version
 * that did not read the link. The activation is the same RPC a purchase uses:
 * it moves a withheld account once, and an account an admin took the gift back
 * from is 'revoked', which this never touches.
 */
export async function retryIdentityWithhold(userId: string, log: FastifyBaseLogger): Promise<IdentityRetryOutcome> {
  if (!(await signupGrantsEnabled()) || noIdentityProvider()) return NOT_RETRIED
  const identity = await readGrantIdentity(userId, log)
  if (!identity.vouched) return NOT_RETRIED
  if (!identity.decides) {
    const signal = await readClaimSignal(userId)
    if (!withheldForProviderOnly(signal?.reasons)) return NOT_RETRIED
  }
  const out = await activateSignupGrant(userId, "Free signup grant")
  if (out.state === "granted") {
    try {
      const { error } = await supabase
        .from("signup_signals")
        .update({ decision: "granted", reasons: [], decided_at: new Date().toISOString() })
        .eq("user_id", userId)
        .eq("source", "claim")
      if (error) log.warn({ err: error, userId }, "signup grant: identity retry decision write failed")
    } catch (err) {
      log.warn({ err, userId }, "signup grant: identity retry decision write threw")
    }
  }
  log.info({ userId, activated: out.activated }, "signup grant: granted on the identity provider's word")
  return { retried: true, state: out.state, activated: out.activated }
}
