// @reads-none it loads a module, it reads no repo file
/**
 * Loads the deployment's purchase policy into this process, beside the
 * content guard, wherever credits can be reserved (an automatic top-up asks
 * the purchase lock): the API server and every worker. Cloud only; the
 * loader lives under `ee/` and is imported only there.
 */
import { hasCredits } from "./config.js"

export async function loadPurchasePolicyIfCloud(): Promise<void> {
  if (!hasCredits()) return
  const { loadPurchasePolicy } = await import("../ee/billing/payment-guard/policy-load.js")
  await loadPurchasePolicy()
}
