import { resolveProviderKey, type ProviderKeyId } from "../lib/provider-keys-runtime.js"

/**
 * Whether `id` has a key in force: the rule a keyed registry provider is
 * registered by (providers/index.ts `reconcileProviders`), and the one a
 * question of who serves a model follows (providers/declared.ts).
 */
export function providerKeyInForce(id: ProviderKeyId): boolean {
  return resolveProviderKey(id) !== null
}
