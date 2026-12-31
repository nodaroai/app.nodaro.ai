import { resolveEffectiveTier } from "@nodaro/shared/credits"
import { payerCoverage } from "../../lib/deployment-payer.js"
import { supabase } from "../../lib/supabase.js"

/**
 * Instagram auto-reply allowances by plan (Cloud only; the core shim in
 * services/instagram-autoreply/limits.ts answers "no limit" elsewhere).
 *
 * `monthlyDms` counts private replies and direct messages sent in the UTC
 * calendar month; past it, auto-replies pause until the next month.
 * `accounts` is how many Instagram accounts may run rules, `rules` how many
 * rules the account may keep. null = no limit.
 */
export interface AutoreplyAllowance {
  readonly monthlyDms: number | null
  readonly accounts: number | null
  readonly rules: number | null
}

const BASIC: AutoreplyAllowance = { monthlyDms: 2_500, accounts: 1, rules: null }

export const AUTOREPLY_TIER_ALLOWANCES: Readonly<Record<string, AutoreplyAllowance>> = {
  free: { monthlyDms: 500, accounts: 1, rules: 3 },
  payg: BASIC,
  basic: BASIC,
  starter: { monthlyDms: 5_000, accounts: 1, rules: null },
  standard: { monthlyDms: 10_000, accounts: 2, rules: null },
  pro: { monthlyDms: 25_000, accounts: 3, rules: null },
  business: { monthlyDms: 100_000, accounts: 5, rules: null },
  enterprise: { monthlyDms: 100_000, accounts: 5, rules: null },
}

/** A tier missing from the table is held to Basic's allowance, never to none. */
export function allowanceForTier(tier: string): AutoreplyAllowance {
  return AUTOREPLY_TIER_ALLOWANCES[tier] ?? BASIC
}

/**
 * The account's own effective tier. Under a deployment payer the allowance
 * follows the payer account's grade (`payerCoverage`), and this is never asked.
 * A failed read holds the account to the free allowance for this call.
 */
async function ownTier(userId: string): Promise<string> {
  const { data, error } = await supabase
    .from("profiles")
    .select("tier, subscription_tier, lifetime_topup_credits")
    .eq("id", userId)
    .maybeSingle()
  if (error || !data) return "free"
  return resolveEffectiveTier({
    tier: (data.tier as string | null) ?? null,
    subscription_tier: (data.subscription_tier as string | null) ?? null,
    lifetime_topup_credits: Number(data.lifetime_topup_credits ?? 0),
  })
}

export async function autoreplyAllowanceFor(userId: string): Promise<AutoreplyAllowance> {
  const tier = payerCoverage()?.tier ?? (await ownTier(userId))
  return allowanceForTier(tier)
}
