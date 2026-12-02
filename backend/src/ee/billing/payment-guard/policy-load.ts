/**
 * Loads the deployment's purchase policy (`policy.ts`) from the private plugin
 * package's `purchase-policy` subpath, the way `lib/content-guard-load.ts`
 * loads the content guard: a tiny module of pure functions, so importing it
 * costs a process nothing.
 *
 * Unlike the content guard, a missing policy does not stop the boot. The
 * purchase lock fails open by design (an unreadable lock never refuses a
 * purchase), and with no policy nothing is judged and nothing is locked, so a
 * platform build can deploy ahead of the plugin build that ships the policy.
 * The boot says so loudly, so a policy that was meant to be there and is not
 * is seen.
 */
import { hasCredits } from "../../../lib/config.js"
import { registerPurchasePolicy, type PurchasePolicy } from "./policy.js"
import { MAX_LOOK_BACK_HOURS } from "./sanitize.js"

/** A runtime string, never a static specifier: tsc must not try to resolve a package that is not installed everywhere. */
const PURCHASE_POLICY_MODULE = "@nodaroai/cloud-plugins/purchase-policy"

export interface LoadPurchasePolicyOpts {
  /** Injectable for tests. Defaults to a real dynamic `import()`. */
  importer?: (name: string) => Promise<unknown>
}

function isPurchasePolicy(value: unknown): value is PurchasePolicy {
  if (!value || typeof value !== "object") return false
  const policy = value as Partial<PurchasePolicy>
  return (
    typeof policy.id === "string" &&
    policy.id.length > 0 &&
    typeof policy.lookBackHours === "number" &&
    Number.isFinite(policy.lookBackHours) &&
    policy.lookBackHours > 0 &&
    policy.lookBackHours <= MAX_LOOK_BACK_HOURS &&
    typeof policy.judgeAttempt === "function" &&
    typeof policy.linkedLock === "function" &&
    typeof policy.vocabulary === "function"
  )
}

/** Returns the id of the policy it registered, or null when there is none to register. */
export async function loadPurchasePolicy(opts: LoadPurchasePolicyOpts = {}): Promise<string | null> {
  if (!hasCredits()) return null
  const importer = opts.importer ?? ((name: string) => import(name))
  let raw: unknown
  try {
    raw = await importer(PURCHASE_POLICY_MODULE)
  } catch (err) {
    console.warn(`[purchase-policy] NO POLICY LOADED: purchases are never locked on this server (${err instanceof Error ? err.message : String(err)}).`)
    return null
  }
  let policy: unknown = null
  try {
    // Reading the export can throw too (a getter, an export not initialised yet): never the boot's problem.
    policy = (raw && typeof raw === "object" ? (raw as { purchasePolicy?: unknown }).purchasePolicy : undefined) ?? null
    if (!isPurchasePolicy(policy)) policy = null
  } catch {
    policy = null
  }
  if (!policy) {
    console.warn("[purchase-policy] NO POLICY LOADED: the module exports no usable purchasePolicy; purchases are never locked on this server.")
    return null
  }
  registerPurchasePolicy(policy as PurchasePolicy)
  console.info(`[purchase-policy] loaded ${(policy as PurchasePolicy).id}`)
  return (policy as PurchasePolicy).id
}
