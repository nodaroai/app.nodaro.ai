// @registry-lookup reads the charged price and the seeded base of the price ids it is asked for
/**
 * `tk.adminPricing` (lib/private-plugins/types.ts `PluginAdminPricingToolkit`):
 * a private plugin's admin page reads and saves the price list and its
 * markups, and reads the offers on sale, through the functions the admin's own
 * pages use, so the two always show one figure:
 *
 *   - prices: the charged price table's default path (credits.ts
 *     `getChargedPriceTable`) and the one save of a price-list row
 *     (model-pricing-save.ts, as Admin → Models);
 *   - markups: the markup in force (service-margin.ts `markupInForce`) and the
 *     admin's own rule for a markup setting (`markupSettingError`), saved in
 *     the same app settings Admin → Settings edits;
 *   - offers: the plans and packs checkout sells (plans.ts `readBillingPlans`);
 *   - the sheet: the admin price sheet's own read (price-sheet-read.ts), the
 *     one `GET /v1/admin/model-pricing/sheet` answers with.
 *
 * Every save names the admin it is for and passes the admin routes' gate on
 * that account (`isPlatformOperator`); a refusal is a sendable
 * `PluginHttpError`. Reached from the toolkit through a dynamic import (core
 * never imports `ee/` statically), only where credits exist.
 */
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { getAppSettings, invalidateSettingsCache, settingsReadFailed } from "../../lib/app-settings.js"
import { priceMarginKey } from "../../lib/speech-credits.js"
import { pricedAsId } from "../../lib/retired-price-id.js"
import { PluginHttpError } from "../../lib/private-plugins/types.js"
import { isPlatformOperator } from "../middleware/require-platform-operator.js"
import { STATIC_CREDIT_COSTS, getChargedPriceTable } from "./credits.js"
import { canonicalSendOf } from "./default-send-canonical.js"
import { defaultSendCostUsd } from "../../providers/kie/default-send-cost.js"
import { GLOBAL_MARKUP_KEY, SERVICE_MARGIN_KEY, markupInForce, markupSettingError } from "./service-margin.js"
import { modelPricingUpdateSchema, updateModelPricing } from "./model-pricing-save.js"
import { readBillingPlans } from "./plans.js"
import { readPriceSheet, type PriceSheet } from "./price-sheet-read.js"

const MAX_IDS = 1000
const MAX_CHANGES = 500
const priceIdSchema = z.string().min(1).max(200)

/** The `admin_actions.action` of a markup saved through the toolkit. */
export const MARKUP_AUDIT_ACTION = "markup_update"

function invalid(message: string): PluginHttpError {
  return new PluginHttpError(400, { error: { code: "validation_error", message } }, null)
}

/** The admin routes' gate on the account a save is made for. */
async function assertOperator(actorUserId: unknown, act: string): Promise<string> {
  const actor = typeof actorUserId === "string" ? actorUserId : ""
  if (!(await isPlatformOperator(actor, act))) {
    throw new PluginHttpError(403, { error: { code: "forbidden", message: "Admin access required" } }, null)
  }
  return actor
}

/** The settings in force; a read that failed is never answered with its fallback (a markup of 0). */
async function settingsInForce(): Promise<Awaited<ReturnType<typeof getAppSettings>>> {
  const settings = await getAppSettings()
  if (settingsReadFailed(settings)) throw new Error("tk.adminPricing: the app settings could not be read")
  return settings
}

/**
 * What the default provider bills for the send a price id prices, in USD: the
 * figure the default send's check holds that send to
 * (providers/kie/default-send-cost.ts), for the canonical send the id names
 * (default-send-canonical.ts); undefined for an id no canonical send builds.
 *
 * ADMIN SCREENS ONLY: it is what a send costs the platform, never a figure for
 * a customer. `get` names no caller, so the plugin route that serves it must
 * be one a platform administrator alone can reach (the supplier router's panel
 * checks `tk.auth.isPlatformAdmin` on every request).
 */
export function defaultCostUsdOf(priceId: string): number | undefined {
  const send = canonicalSendOf(pricedAsId(priceId))
  const usd = send ? defaultSendCostUsd(send.provider, send.body) : null
  return typeof usd === "number" ? usd : undefined
}

/**
 * `get`: base and charged credits of each id on the default path, and the base
 * the platform's own price list seeds the id with (`STATIC_CREDIT_COSTS`, held
 * to the latest seed migration), which an admin's edit of the row never moves;
 * and, where it is told, what the default provider bills for the send the id
 * prices (`defaultCostUsd`). An id priced nowhere is left out.
 */
export async function adminPricingGet(priceIds: readonly string[]): Promise<ReadonlyArray<{ id: string; baseCredits: number; chargedCredits: number; seededBaseCredits?: number; defaultCostUsd?: number }>> {
  const parsed = z.array(priceIdSchema).max(MAX_IDS).safeParse(priceIds)
  if (!parsed.success) throw invalid(`priceIds must be at most ${MAX_IDS} price ids`)
  await settingsInForce()
  const table = await getChargedPriceTable()
  // The default path: a model the admin put on the route lists the route's price, never this one.
  const prices = table.unrouted ?? table
  return [...new Set(parsed.data)].flatMap((id) => {
    const base = prices.base(id)
    if (base === undefined) return []
    const seeded = (STATIC_CREDIT_COSTS as Readonly<Record<string, number | undefined>>)[pricedAsId(id)]
    const cost = defaultCostUsdOf(id)
    return [{
      id,
      baseCredits: base,
      chargedCredits: prices.charge(id, base),
      ...(typeof seeded === "number" ? { seededBaseCredits: seeded } : {}),
      ...(cost !== undefined ? { defaultCostUsd: cost } : {}),
    }]
  })
}

const changesSchema = z.array(z.object({ id: priceIdSchema, baseCredits: modelPricingUpdateSchema.shape.creditCost.unwrap() }).strict()).min(1).max(MAX_CHANGES)

/** `set`: base credits saved on existing rows, one by one, through the one save Admin → Models uses. */
export async function adminPricingSet(changes: ReadonlyArray<{ id: string; baseCredits: number }>, actorUserId: string): Promise<void> {
  const actor = await assertOperator(actorUserId, "tk.adminPricing.set")
  const parsed = changesSchema.safeParse(changes)
  if (!parsed.success) throw invalid(`changes must be 1 to ${MAX_CHANGES} of { id, baseCredits: a whole number of credits, 0 or more }`)
  const ids = parsed.data.map((c) => c.id)
  if (new Set(ids).size !== ids.length) throw invalid("each price id may be changed once per save")

  // Admin → Models edits the rows the price list has; an id without one is never created here.
  const { data, error } = await supabase.from("model_pricing").select("model_identifier").in("model_identifier", ids)
  if (error) throw new Error(`tk.adminPricing.set: the price list could not be read: ${error.message}`)
  const present = new Set(((data ?? []) as Array<{ model_identifier: string }>).map((r) => r.model_identifier))
  const missing = ids.filter((id) => !present.has(id))
  if (missing.length > 0) {
    throw new PluginHttpError(404, { error: { code: "not_found", message: `No price-list row for: ${missing.join(", ")}` } }, null)
  }

  const saved: string[] = []
  for (const change of parsed.data) {
    const result = await updateModelPricing(change.id, { creditCost: change.baseCredits }, actor)
    if (!result.ok) {
      const left = ids.slice(saved.length)
      throw new Error(`tk.adminPricing.set: ${saved.length > 0 ? `${saved.join(", ")} saved; ` : ""}${left.join(", ")} not saved: ${result.error}`)
    }
    saved.push(change.id)
  }
}

/** `markupOf`: the markup the id's charge is marked up with, and where it is kept. */
export async function adminPricingMarkupOf(priceId: string): Promise<{ percent: number; key: string; source: "global" | "service" }> {
  if (!priceIdSchema.safeParse(priceId).success) throw invalid("priceId must be a price id")
  const settings = await settingsInForce()
  // The key the charge is marked up at (credits.ts `chargedPriceTableFrom`): the id it runs as, at its margin key.
  const inForce = markupInForce(settings, priceMarginKey(pricedAsId(priceId)))
  return { percent: inForce.percent, key: inForce.key, source: inForce.source }
}

/**
 * `setMarkup`: the global markup, or one service-margin prefix, saved in Admin
 * → Settings' own setting. `percent: null` removes a service-margin prefix, so
 * its ids go back to the broader markup (the global markup cannot be removed).
 */
export async function adminPricingSetMarkup(key: string, percent: number | null, actorUserId: string): Promise<void> {
  const actor = await assertOperator(actorUserId, "tk.adminPricing.setMarkup")
  const trimmed = typeof key === "string" ? key.trim() : ""
  if (!trimmed || trimmed !== key || trimmed.length > 200) throw invalid("key must be cost_markup_percent or a price-id prefix")
  const setting = key === GLOBAL_MARKUP_KEY ? GLOBAL_MARKUP_KEY : SERVICE_MARGIN_KEY
  if (percent === null && setting === GLOBAL_MARKUP_KEY) throw invalid("the global markup cannot be removed")

  // The row as it is now (never the cached copy): the map is written whole, so a stale or
  // failed read would drop the other prefixes.
  const { data: current, error: readError } = await supabase.from("app_settings").select("id, value").eq("key", setting).maybeSingle()
  if (readError) throw new Error(`tk.adminPricing.setMarkup: ${setting} could not be read: ${readError.message}`)
  const stored = (current as { value?: unknown } | null)?.value
  const map = setting === SERVICE_MARGIN_KEY && stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  const before = setting === GLOBAL_MARKUP_KEY ? (typeof stored === "number" ? stored : null) : (typeof map[key] === "number" ? map[key] : null)
  const { [key]: _removed, ...others } = map
  const value = setting === GLOBAL_MARKUP_KEY ? percent : percent === null ? others : { ...map, [key]: percent }
  const refusal = markupSettingError(setting, value)
  if (refusal) throw invalid(refusal)

  const { data: row, error } = await supabase
    .from("app_settings")
    .upsert({ key: setting, value, updated_at: new Date().toISOString(), updated_by: actor }, { onConflict: "key" })
    .select("id")
    .single()
  if (error) throw new Error(`tk.adminPricing.setMarkup: ${setting} could not be saved: ${error.message}`)
  invalidateSettingsCache()
  await auditMarkup(setting, key, before, percent, actor, (row as { id?: unknown } | null)?.id)
}

/** One `admin_actions` row for a markup save. Best effort, logged loudly (the save has happened). */
async function auditMarkup(setting: string, key: string, before: unknown, after: number | null, actor: string, targetId: unknown): Promise<void> {
  if (typeof targetId !== "string") {
    console.error(`[admin-pricing] the markup save of "${key}" by ${actor} was not audited: its setting row has no id`)
    return
  }
  try {
    const { error } = await supabase.from("admin_actions").insert({
      admin_user_id: actor,
      action: MARKUP_AUDIT_ACTION,
      target_type: "app_setting",
      target_id: targetId,
      payload: { setting, key, before, after },
    })
    if (error) console.error(`[admin-pricing] the markup save of "${key}" was not audited: ${error.message}`)
  } catch (err) {
    console.error(`[admin-pricing] the markup save of "${key}" was not audited: ${err instanceof Error ? err.message : String(err)}`)
  }
}

type Offer = {
  id: string
  kind: "plan" | "pack"
  interval?: "monthly" | "yearly"
  usdPerMonth?: number
  usd: number
  credits: number
  creditsPerMonth?: number
}

/** Months a yearly plan grants its monthly credits for. */
const MONTHS_PER_YEAR = 12

/** `offers`: every plan (monthly, yearly) and pack checkout sells in USD, with the credits each grants. */
export async function adminPricingOffers(): Promise<ReadonlyArray<Offer>> {
  const read = await readBillingPlans()
  if (!read.ok) throw new Error(`tk.adminPricing.offers: the plans and packs cannot be read here (${read.code})`)
  const isUsd = (money: { currency: string } | null | undefined) => money?.currency.toUpperCase() === "USD"
  const plans = read.plans.data.flatMap((plan): Offer[] => {
    if (!plan.prices) return []
    const out: Offer[] = []
    const { monthly, yearly } = plan.prices
    if (monthly && isUsd(monthly) && monthly.credits?.per === "month") {
      out.push({ id: `${plan.id}:monthly`, kind: "plan", interval: "monthly", usd: monthly.amount, usdPerMonth: monthly.amount, credits: monthly.credits.amount, creditsPerMonth: monthly.credits.amount })
    }
    if (yearly && isUsd(yearly) && yearly.credits?.per === "month" && yearly.perMonth !== null) {
      out.push({
        id: `${plan.id}:yearly`, kind: "plan", interval: "yearly", usd: yearly.amount, usdPerMonth: yearly.perMonth,
        credits: yearly.credits.amount * MONTHS_PER_YEAR, creditsPerMonth: yearly.credits.amount,
      })
    }
    return out
  })
  const packs = read.plans.topUps.flatMap((pack): Offer[] => (pack.price && isUsd(pack.price) ? [{ id: pack.id, kind: "pack", usd: pack.price.amount, credits: pack.credits }] : []))
  return [...plans, ...packs]
}

/**
 * `sheet`: the admin price sheet, from the read its admin route answers with
 * (price-sheet-read.ts), so the plugin and the sheet show one figure. The
 * database's own message is the thrown error's, for the plugin's log.
 */
export async function adminPricingSheet(): Promise<PriceSheet> {
  const read = await readPriceSheet()
  if (!read.ok) throw new Error(`tk.adminPricing.sheet: the price list could not be read (${read.message})`)
  return read.sheet
}
