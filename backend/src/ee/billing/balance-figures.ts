/**
 * LEAF module: which columns of an account's row are its credits, and what they
 * add up to. ONE place for the two readers that must agree: the balance answer
 * (`CreditsService.getBalance`) and the check of a cached answer
 * (balance-cache.ts). A new credit pool is added here, to both the column list
 * and the figures, and a cached balance is then checked against it too.
 * `__tests__/balance-figures.test.ts` holds getBalance to it.
 */
export const BALANCE_FIGURE_COLUMNS = "subscription_credits, topup_credits, app_credits_allowance"

/** The columns above, as the row holds them. */
export interface BalanceFigureRow {
  subscription_credits: number | null
  topup_credits: number | null
  app_credits_allowance: number | null
}

/** The credit figures of a balance answer: every one of them is compared before a cached answer is served. */
export interface BalanceFigures {
  total: number
  subscription: number
  topup: number
  appCreditsAllowance: number
}

export function balanceFiguresOf(row: BalanceFigureRow): BalanceFigures {
  const subscription = row.subscription_credits ?? 0
  const topup = row.topup_credits ?? 0
  return {
    total: subscription + topup,
    subscription,
    topup,
    appCreditsAllowance: row.app_credits_allowance ?? 0,
  }
}

/** Whether every credit figure of an answer is still what the row says. */
export function sameBalanceFigures(answer: BalanceFigures, now: BalanceFigures): boolean {
  return (Object.keys(now) as (keyof BalanceFigures)[]).every((figure) => answer[figure] === now[figure])
}
