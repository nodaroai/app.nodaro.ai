import { readAll } from "../analytics/paged-read.js"
import { readVerifiedPeriod, related, type Sale } from "../journey/payment-period.js"
import { isInternalAccount } from "../lib/internal-accounts.js"

type Variant = "A" | "B"
type Observation = {
  revision: number
  variant: Variant
  participant: string
  user_id: string | null
  step: string
  at: string
  subscriber_at_view: boolean
}
type Profile = { id: string; role: string; email: string; created_at: string }
type Refund = {
  user_id: string
  amount_usd: number
  created_at: string
  stripe_transaction_id: string
  status: string
}
const day = 86400000

function summary(sales: Sale[]) {
  const paid = sales.filter((s) => s.kind !== "refund")
  return {
    buyers: new Set(paid.map((s) => s.userId)).size,
    payments: paid.length,
    firstSubscribers: paid.filter((s) => s.kind === "first").length,
    cents: sales.reduce((n, s) => n + s.cents, 0),
    refunds: sales.length - paid.length,
  }
}

function breakdown(sales: Sale[]) {
  const group = (kind: Sale["kind"]) => summary(sales.filter((s) => s.kind === kind))
  return {
    total: summary(sales),
    first: group("first"),
    change: group("change"),
    repeat: group("repeat"),
    topup: group("topup"),
    refund: group("refund"),
  }
}

// Keep payment-date totals independent of exposure. Only a real first view
// in the selected range opens a seven-day window. Never invent a view from a sale.
export function reconcilePricing(
  from: number,
  to: number,
  observations: Observation[],
  profiles: Profile[],
  sales: Sale[],
  unverified: number,
  firstPaidAt: ReadonlyMap<string, number>
) {
  const users = new Map(profiles.map((p) => [p.id, p]))
  const valid = observations.filter((e) => {
    const profile = e.user_id && users.get(e.user_id)
    return (!e.user_id || (profile && !isInternalAccount(profile))) && Date.parse(e.at) < to
  })
  const current = valid.filter((e) => Date.parse(e.at) >= from)
  const earlier = new Set(valid.filter((e) => e.step === "shown" && Date.parse(e.at) < from).map((e) => e.user_id))
  const views = {
    A: new Map<string, Observation>(),
    B: new Map<string, Observation>(),
  }
  const byAccount = new Map<string, Observation>()
  for (const e of current
    .filter((e) => e.step === "shown")
    .sort(
      (a, b) =>
        Date.parse(a.at) - Date.parse(b.at) || Number(a.participant === a.user_id) - Number(b.participant === b.user_id)
    )) {
    const key = e.user_id ?? e.participant
    if (views.A.has(key) || views.B.has(key)) continue
    views[e.variant].set(key, e)
    if (e.user_id && !byAccount.has(e.user_id)) byAccount.set(e.user_id, e)
  }
  const buckets: Record<Variant | "earlier" | "expired" | "untracked", Sale[]> = {
    A: [],
    B: [],
    earlier: [],
    expired: [],
    untracked: [],
  }
  const period = sales.filter((s) => s.at >= from && s.at < to)
  for (const sale of period) {
    const view = byAccount.get(sale.userId)
    if (!view || Date.parse(view.at) > sale.at) buckets[earlier.has(sale.userId) ? "earlier" : "untracked"].push(sale)
    else if (sale.at >= Date.parse(view.at) + 7 * day) buckets.expired.push(sale)
    else buckets[view.variant].push(sale)
  }
  function variant(group: Variant) {
    const viewers = {
      guests: 0,
      newAccounts: 0,
      existingAccounts: 0,
      subscribers: 0,
      former: 0,
    }
    const converted = { guests: 0, newAccounts: 0, existingAccounts: 0 }
    const eligible = new Set<string>()
    const first = new Map(buckets[group].filter((s) => s.kind === "first").map((s) => [s.userId, s.cents]))
    let firstCents = 0
    for (const [key, e] of views[group]) {
      const at = Date.parse(e.at)
      const prior = e.user_id ? firstPaidAt.get(e.user_id) : undefined
      if (e.subscriber_at_view || (prior !== undefined && prior < at)) {
        if (e.subscriber_at_view) viewers.subscribers++
        else viewers.former++
        continue
      }
      eligible.add(key)
      const age = e.user_id ? at - Date.parse(users.get(e.user_id)!.created_at) : 0
      const kind =
        !e.user_id || e.participant !== e.user_id ? "guests" : age >= 0 && age <= day ? "newAccounts" : "existingAccounts"
      viewers[kind]++
      if (e.user_id && first.has(e.user_id)) {
        converted[kind]++
        firstCents += first.get(e.user_id)!
      }
    }
    const steps: Record<string, number> = {}
    const upgrades = new Set<string>()
    const counted = new Set<string>()
    for (const e of current) {
      if (e.variant !== group || !e.user_id || e.step === "shown") continue
      const view = byAccount.get(e.user_id)
      if (!view || view.variant !== group) continue
      const delay = Date.parse(e.at) - Date.parse(view.at)
      if (delay < 0 || delay >= 7 * day) continue
      if (e.step === "upgrade") {
        upgrades.add(e.user_id)
        continue
      }
      if (!eligible.has(e.user_id)) continue
      const paidAt = firstPaidAt.get(e.user_id)
      if (paidAt !== undefined && Date.parse(e.at) > paidAt) continue
      const key = e.user_id + ":" + e.step
      if (counted.has(key)) continue
      counted.add(key)
      steps[e.step] = (steps[e.step] ?? 0) + 1
    }
    const amounts = breakdown(buckets[group])
    return {
      visitors: views[group].size,
      viewers,
      steps,
      amounts,
      upgrades: upgrades.size,
      eligible: eligible.size,
      converted,
      firstCents,
      newSubscribers: converted.guests + converted.newAccounts + converted.existingAccounts,
      topUps: amounts.topup.buyers,
      revenue: amounts.total.cents / 100,
    }
  }
  const accounts = (step: string) => new Set(current.filter((e) => e.step === step && e.user_id).map((e) => e.user_id)).size
  return {
    report: { A: variant("A"), B: variant("B") },
    sales: {
      ...breakdown(period),
      unverified,
      checkout: accounts("checkout"),
      mounted: accounts("mounted"),
      upgrades: accounts("upgrade"),
      earlier: summary(buckets.earlier),
      expired: summary(buckets.expired),
      untracked: summary(buckets.untracked),
      attributed: summary([...buckets.A, ...buckets.B]),
    },
  }
}

export async function readPricingSales(env: string, since: string | null, until: string) {
  const read = (source: string) =>
    readAll({
      source,
      select: "revision,variant,participant,user_id,step,at,subscriber_at_view",
      order: ["at", "revision", "participant", "step"],
      until,
      only: { column: "runtime_env", values: [env] },
    })
  // The shared database receives migrations on main, after staging verification.
  const observations = (await read("pricing_history").catch((error: unknown) => {
    if (env !== "production" && error instanceof Error && /schema cache|does not exist/i.test(error.message)) {
      return read("pricing_observations")
    }
    throw error
  })) as unknown as Observation[]
  const from = since ?? new Date(0).toISOString()
  // Live payments are shared between installs. Never match them to staging impressions.
  const live = env === "production"
  const [paid, refunds] = await Promise.all([
    live
      ? readVerifiedPeriod({ from, to: until })
      : {
          sales: [] as Sale[],
          firstPaidAt: new Map<string, number>(),
          totals: { unverified: 0 },
        },
    live
      ? (readAll({
          source: "transactions",
          select: "user_id,amount_usd,created_at,stripe_transaction_id,status",
          order: ["created_at", "id"],
          since: from,
          until,
          only: { column: "type", values: ["refund"] },
        }) as unknown as Promise<Refund[]>)
      : [],
  ])
  const ids = [...observations, ...refunds].flatMap((e) => (e.user_id ? [e.user_id] : []))
  const profiles = await related<Profile>("profiles", "id,created_at,role,email", "id", ids)
  const external = new Set(profiles.filter((p) => !isInternalAccount(p)).map((p) => p.id))
  const seen = new Set<string>()
  for (const r of refunds) {
    const id = r.stripe_transaction_id
    if (
      !id ||
      seen.has(id) ||
      /^(cs_test_|test[_-]|fake_)/i.test(id) ||
      r.status !== "completed" ||
      !external.has(r.user_id) ||
      !Number(r.amount_usd)
    )
      continue
    seen.add(id)
    paid.sales.push({
      userId: r.user_id,
      at: Date.parse(r.created_at),
      kind: "refund",
      cents: -Math.round(Math.abs(Number(r.amount_usd)) * 100),
    })
  }
  const result = reconcilePricing(
    Date.parse(from),
    Date.parse(until),
    observations,
    profiles,
    paid.sales,
    paid.totals.unverified,
    paid.firstPaidAt
  )
  return {
    ...result,
    trackingSince: observations.find((e) => e.step === "shown")?.at ?? null,
    sales: live ? result.sales : null,
  }
}
