/**
 * HIDE_PROVIDER_DETAILS (lib/config.ts): whether this deployment keeps its
 * PROVIDER DETAILS away from everyone who uses it, its own admins included —
 * which provider or supplier served a generation, what a generation cost the
 * platform (provider costs, rates and balances, and the prices and figures
 * they can be read back from), and the routing between providers. For a
 * deployment whose admins are not the platform's operators. Running stays
 * exactly as it is either way: only what the deployment shows changes.
 *
 * Off (unset, blank, `false`, `0`) — every deployment until it is set: nothing
 * changes, byte for byte. On (`true`, `1`): the admin routes that exist only
 * to show those details are not registered at all (a 404, as for a route
 * that does not exist), the admin reads that carry them among other fields
 * answer without them, a failed job's provider words reach no one, and the
 * private plugins are told (`features.providerDetailsHidden`) so that theirs
 * do the same. Any other value stops the API from starting (the config
 * schema refuses it); read here anyway, it counts as on: a typo must never
 * show what it was meant to hide.
 *
 * THE ONE QUESTION: every place that decides asks `providerDetailsHidden()`
 * (`lib/__tests__/provider-details-setting.test.ts` fails another reader of
 * the variable). Read from `process.env` at call time rather than from
 * `config` — the platform-operator discipline: this module sits in the import
 * graph of many route suites that mock `lib/config.js` with partial
 * factories. A leaf with no imports.
 */

/** The variable's name, for the messages that name it. */
export const HIDE_PROVIDER_DETAILS = "HIDE_PROVIDER_DETAILS"

/**
 * The setting's value: `true` for `true` / `1`, `false` for unset, blank,
 * `false` / `0` (any case, spaces around ignored), `undefined` for anything
 * else — the value the config schema refuses.
 */
export function parseHideProviderDetails(raw: string | undefined): boolean | undefined {
  const value = (raw ?? "").trim().toLowerCase()
  if (value === "" || value === "false" || value === "0") return false
  if (value === "true" || value === "1") return true
  return undefined
}

/** Whether this deployment hides its provider details (`HIDE_PROVIDER_DETAILS`); a value that is not off counts as on. */
export function providerDetailsHidden(): boolean {
  return parseHideProviderDetails(process.env[HIDE_PROVIDER_DETAILS]) !== false
}

/**
 * The setting as STATED: `null` where the variable is unset or blank (nothing
 * was said), else what `providerDetailsHidden()` answers — so a value the
 * config would refuse counts as on here too. For the one writer that must
 * tell "unset" from "off": the database's copy (lib/provider-details-db.ts),
 * which an unset variable leaves as it was.
 */
export function hideProviderDetailsSetting(): boolean | null {
  const raw = process.env[HIDE_PROVIDER_DETAILS]
  if ((raw ?? "").trim() === "") return null
  return parseHideProviderDetails(raw) !== false
}

/**
 * Whether a reader the route treats as an admin is shown provider details:
 * an admin, on a deployment that does not hide them. For the reads that hand
 * an admin more than anyone else — a provider id, a cost — and hand them to
 * admins only.
 */
export function adminSeesProviderDetails(isAdmin: boolean): boolean {
  return isAdmin && !providerDetailsHidden()
}

/** The line a process logs at boot when the details are hidden, naming itself, else null. */
export function providerDetailsBootLine(processName: string): string | null {
  return providerDetailsHidden() ? `[provider-details] ${processName}: provider details are hidden on this deployment (${HIDE_PROVIDER_DETAILS})` : null
}
