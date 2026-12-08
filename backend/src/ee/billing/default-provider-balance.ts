/**
 * `tk.providers.balance` (lib/private-plugins/types.ts `PluginProviderBalance`):
 * the default provider's account balance as last read, for a plugin's admin
 * panel. The hourly cron records KIE's balance (cleanup-cron.ts,
 * `recordKieCreditSnapshot`); this answers this environment's newest reading
 * (kie-credit-snapshots.ts; else the newest of any environment, and says so),
 * in KIE credits and in US dollars at the rate every other figure of this app
 * prices KIE's credits at (`KIE_CREDIT_USD`), named as the provider
 * declarations name KIE. Cloud only: the toolkit reaches it through a dynamic
 * import, where credits exist.
 */
import type { PluginProviderBalance } from "../../lib/private-plugins/types.js"
import { DECLARED_PROVIDER_INFO } from "../../providers/declared.js"
import { KIE_CREDIT_USD } from "../../providers/kie/models.js"
import { latestKieCreditSnapshot } from "./kie-credit-snapshots.js"

/** The newest reading, or null when none was ever kept. Throws when the readings cannot be read. */
export async function defaultProviderBalance(): Promise<PluginProviderBalance | null> {
  const snapshot = await latestKieCreditSnapshot()
  if (!snapshot) return null
  const kie = DECLARED_PROVIDER_INFO.kie
  return {
    provider: { id: kie.id, label: kie.name },
    credits: snapshot.credits,
    usd: snapshot.credits * KIE_CREDIT_USD,
    at: snapshot.recordedAt,
    sameEnvironment: snapshot.sameEnvironment,
  }
}
