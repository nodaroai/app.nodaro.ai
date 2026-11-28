/**
 * The admin funnel's view, from what journey_funnel() and
 * journey_channel_mix() (migration 796) answer: the steps in order, the step
 * that loses the most people, and three cards on the channels. Pure.
 */

export const FUNNEL_STEPS = [
  "visitors",
  "signed_up",
  "credits_claimed",
  "first_generation",
  "checkout_started",
  "paid",
] as const

export type FunnelStepKey = (typeof FUNNEL_STEPS)[number]

export interface FunnelRpcAnswer {
  readonly visitors?: number | null
  readonly signed_up?: number | null
  readonly credits_claimed?: number | null
  readonly first_generation?: number | null
  readonly checkout_started?: number | null
  readonly paid?: number | null
  readonly revenue?: ReadonlyArray<{ readonly currency?: string | null; readonly amount?: number | string | null }> | null
  readonly sources?: readonly string[] | null
  readonly campaigns?: readonly string[] | null
  readonly landings?: readonly string[] | null
}

export interface ChannelMixRow {
  readonly channel: string
  readonly visitors: number | string
  readonly paid: number | string
}

export interface FunnelStep {
  readonly key: FunnelStepKey
  readonly count: number
}

export interface FunnelDrop {
  readonly from: FunnelStepKey
  readonly to: FunnelStepKey
  /** People who reached `from` and not `to`. */
  readonly lost: number
  /** 0–1: the share of `from` that reached `to`. */
  readonly rate: number
}

export interface FunnelCards {
  readonly bestPaying: { readonly channel: string; readonly visitors: number; readonly paid: number; readonly rate: number } | null
  readonly mostVisitors: { readonly channel: string; readonly visitors: number; readonly share: number } | null
  readonly fastestGrowing: { readonly channel: string; readonly current: number; readonly previous: number; readonly ratio: number } | null
}

export interface FunnelView {
  readonly unavailable: false
  readonly range: { readonly from: string; readonly to: string; readonly previousFrom: string }
  readonly steps: readonly FunnelStep[]
  readonly revenue: ReadonlyArray<{ readonly currency: string; readonly amount: number }>
  readonly biggestDrop: FunnelDrop | null
  readonly cards: FunnelCards
  readonly options: { readonly sources: readonly string[]; readonly campaigns: readonly string[]; readonly landings: readonly string[] }
}

/** A channel needs this many visitors in the range before a card can name it. */
export const CARD_MIN_VISITORS = 10

const count = (value: unknown): number => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

export function stepsOf(answer: FunnelRpcAnswer): FunnelStep[] {
  return FUNNEL_STEPS.map((key) => ({ key, count: count(answer[key]) }))
}

/** The step to the next that loses the most people; null when nobody is lost. */
export function biggestDropOf(steps: readonly FunnelStep[]): FunnelDrop | null {
  const drops = steps.slice(1).map((step, i) => {
    const prev = steps[i]!
    return {
      from: prev.key,
      to: step.key,
      lost: Math.max(0, prev.count - step.count),
      rate: prev.count > 0 ? Math.min(1, step.count / prev.count) : 0,
    }
  })
  const worst = drops.reduce<FunnelDrop | null>((best, d) => (d.lost > (best?.lost ?? 0) ? d : best), null)
  return worst
}

function mixOf(rows: readonly ChannelMixRow[]): Array<{ channel: string; visitors: number; paid: number }> {
  return rows.map((r) => ({ channel: r.channel, visitors: count(r.visitors), paid: count(r.paid) }))
}

export function cardsOf(current: readonly ChannelMixRow[], previous: readonly ChannelMixRow[]): FunnelCards {
  const now = mixOf(current)
  const before = new Map(mixOf(previous).map((r) => [r.channel, r.visitors] as const))
  const total = now.reduce((sum, r) => sum + r.visitors, 0)
  const eligible = now.filter((r) => r.visitors >= CARD_MIN_VISITORS)

  const paying = eligible
    .filter((r) => r.paid > 0)
    .map((r) => ({ ...r, rate: r.paid / r.visitors }))
    .sort((a, b) => b.rate - a.rate || b.paid - a.paid)[0]

  const most = [...now].sort((a, b) => b.visitors - a.visitors)[0]

  const growing = eligible
    .map((r) => ({ channel: r.channel, current: r.visitors, previous: before.get(r.channel) ?? 0 }))
    .filter((r) => r.previous > 0 && r.current > r.previous)
    .map((r) => ({ ...r, ratio: r.current / r.previous }))
    .sort((a, b) => b.ratio - a.ratio || b.current - a.current)[0]

  return {
    bestPaying: paying ?? null,
    mostVisitors: most && most.visitors > 0 ? { channel: most.channel, visitors: most.visitors, share: most.visitors / total } : null,
    fastestGrowing: growing ?? null,
  }
}

const strings = (list: readonly string[] | null | undefined): string[] =>
  (list ?? []).filter((v): v is string => typeof v === "string" && v.length > 0)

export function buildFunnelView(input: {
  readonly answer: FunnelRpcAnswer
  readonly current: readonly ChannelMixRow[]
  readonly previous: readonly ChannelMixRow[]
  readonly range: FunnelView["range"]
}): FunnelView {
  const steps = stepsOf(input.answer)
  return {
    unavailable: false,
    range: input.range,
    steps,
    revenue: (input.answer.revenue ?? [])
      .map((r) => ({ currency: (r.currency ?? "usd").toLowerCase(), amount: Number(r.amount) || 0 }))
      .filter((r) => r.amount !== 0),
    biggestDrop: biggestDropOf(steps),
    cards: cardsOf(input.current, input.previous),
    options: {
      sources: strings(input.answer.sources),
      campaigns: strings(input.answer.campaigns),
      landings: strings(input.answer.landings),
    },
  }
}
