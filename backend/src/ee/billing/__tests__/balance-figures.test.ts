// @test-units-by-name names no node type: it reads a user's balance through CreditsService.getBalance
/**
 * A cached balance is served only while its credit figures match the account's
 * row (balance-cache.ts). That holds only if the check looks at every column
 * the balance answer takes credits from, so both read them through
 * balance-figures.ts, and these tests fail a credit pool added to one alone.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ profile: {} as Record<string, unknown>, selects: [] as string[] }))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: vi.fn(),
    auth: { getUser: vi.fn() },
    from: (table: string) => {
      const answer = async () => (table === "profiles" ? { data: { ...h.profile }, error: null } : { data: null, error: { code: "PGRST116" } })
      const chain: Record<string, unknown> = { single: answer, maybeSingle: answer }
      for (const step of ["eq", "order", "limit", "update"]) chain[step] = () => chain
      chain.select = (columns: string) => {
        if (table === "profiles") h.selects.push(columns)
        return chain
      }
      return chain
    },
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: vi.fn().mockResolvedValue({ ai_provider: "kie", cost_markup_percent: 0 }) }))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud" },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

import { CreditsService } from "../credits.js"
import { getCachedBalance, invalidateBalanceCache, setCachedBalance } from "../balance-cache.js"
import { BALANCE_FIGURE_COLUMNS, balanceFiguresOf, type BalanceFigureRow } from "../balance-figures.js"

const USER = "user-balance-figures"
const columnsOf = (select: string) => select.split(",").map((column) => column.trim())
const FIGURE_COLUMNS = columnsOf(BALANCE_FIGURE_COLUMNS)
const figuresOf = async () => {
  const { total, subscription, topup, appCreditsAllowance } = await CreditsService.getBalance(USER)
  return { total, subscription, topup, appCreditsAllowance }
}

beforeEach(() => {
  invalidateBalanceCache(USER)
  h.selects.length = 0
  h.profile = {
    subscription_credits: 100,
    topup_credits: 50,
    app_credits_allowance: 20,
    tier: "free",
    subscription_tier: null,
    lifetime_topup_credits: 0,
    daily_spent_credits: 5,
    last_daily_reset: new Date().toISOString(),
    current_period_end: null,
  }
})

describe("the credit figures of a balance", () => {
  it("getBalance answers the shared figures", async () => {
    expect(await figuresOf()).toEqual({ total: 150, subscription: 100, topup: 50, appCreditsAllowance: 20 })
    expect(await figuresOf()).toEqual(balanceFiguresOf(h.profile as unknown as BalanceFigureRow))
  })

  it("getBalance takes no credit figure from a column the check does not read", async () => {
    const before = await figuresOf()
    const others = columnsOf(h.selects[0]!).filter((column) => !FIGURE_COLUMNS.includes(column))
    expect(others).toContain("daily_spent_credits")
    // A pool added to getBalance alone moves a figure here: add it to balance-figures.ts instead.
    for (const column of others.filter((name) => /credit|allowance|balance/.test(name))) h.profile[column] = 7000
    expect(await figuresOf()).toEqual(before)
  })

  it.each(FIGURE_COLUMNS)("a cached balance is dropped when %s moves", async (column) => {
    setCachedBalance(USER, await CreditsService.getBalance(USER))
    expect(await getCachedBalance(USER)).not.toBeNull()
    h.profile[column] = Number(h.profile[column]) - 1
    expect(await getCachedBalance(USER)).toBeNull()
  })
})
