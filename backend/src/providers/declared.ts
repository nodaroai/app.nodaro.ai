/**
 * What each keyed registry provider serves, as DATA: the same `ProviderInfo`
 * its registration registers (providers/index.ts registers exactly these), with
 * no registration and no provider client attached. A question of WHO serves a
 * model reads this module only, so it never reaches a provider's own code.
 *
 * The video worker registers its providers at boot (`initProviders`). The API
 * server does not: there a provider is registered only when a key change
 * reaches it (`watchProviderCredentials` → `reconcileProviders`, e.g. a key
 * pasted on /setup), so its registry may hold none, or only some. For a
 * provider the registry here does not hold, `providerInfoInForce` answers what
 * registration would hold: its declaration, under the rule registration
 * follows (its key is in force).
 */
import type { ProviderInfo } from "./provider.interface.js"
import { providerRegistry } from "./registry.js"
import { KIE_PROVIDER_INFO } from "./kie/index.js"
import { REPLICATE_PROVIDER_INFO } from "./replicate/index.js"
import { PROVIDER_KEY_IDS, type ProviderKeyId } from "../lib/provider-keys-runtime.js"
import { providerKeyInForce } from "./key-in-force.js"

/**
 * Every keyed registry provider whose declaration is fixed, by its key id. The
 * Nodaro Cloud connection is the one keyed provider not here: its declaration
 * is read from the connection when it registers. providers/index.ts keys its
 * registrations by this map, so a provider cannot be registered without
 * being declared here.
 */
export const DECLARED_PROVIDER_INFO = {
  kie: KIE_PROVIDER_INFO,
  replicate: REPLICATE_PROVIDER_INFO,
} as const satisfies Partial<Record<ProviderKeyId, ProviderInfo>>

export type DeclaredProviderId = keyof typeof DECLARED_PROVIDER_INFO

const isDeclared = (id: string): id is DeclaredProviderId =>
  Object.hasOwn(DECLARED_PROVIDER_INFO, id) && (PROVIDER_KEY_IDS as readonly string[]).includes(id)

/**
 * What the registry holds for `providerId` in this process, or, for a
 * declared provider it does not hold, what registration would hold: the
 * declaration, when its key is in force (else nothing). Null for any other id,
 * the Nodaro Cloud connection included when it is not registered here.
 */
export function providerInfoInForce(providerId: string): ProviderInfo | null {
  const live = providerRegistry.getProviderInfo(providerId)
  if (live) return live
  return isDeclared(providerId) && providerKeyInForce(providerId) ? DECLARED_PROVIDER_INFO[providerId] : null
}
