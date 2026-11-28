/**
 * One account's acquisition journey, as the admin panel shows it: how the
 * account first arrived, what it searched for when the ad says so, where and
 * on what, how long it took to sign up and to pay, and every visit with its
 * pages and product steps in order. Pure: the rows come in, the view goes out.
 */

export interface SessionRow {
  readonly id: string
  readonly started_at: string
  readonly last_seen_at: string | null
  readonly site: string
  readonly landing_path: string
  readonly referrer_host: string | null
  readonly utm_source: string | null
  readonly utm_medium: string | null
  readonly utm_campaign: string | null
  readonly utm_term: string | null
  readonly gclid: string | null
  readonly click_id_kind: string | null
  readonly channel: string
  readonly source: string | null
  readonly country: string | null
  readonly device: string | null
  readonly pageview_count: number | null
}

export interface PageviewRow {
  readonly session_id: string
  readonly at: string
  readonly site: string
  readonly path: string
  readonly title: string | null
}

export interface EventRow {
  readonly session_id: string | null
  readonly at: string
  readonly name: string
  readonly props: Readonly<Record<string, unknown>> | null
}

export interface ProfileRow {
  readonly id: string
  readonly email: string | null
  readonly created_at: string
  readonly first_touch_channel: string | null
  readonly first_touch_at: string | null
  readonly last_touch_channel?: string | null
  readonly last_touch_at?: string | null
}

export type TimelineItem =
  | { readonly kind: "page"; readonly at: string; readonly site: string; readonly path: string; readonly title: string | null }
  | { readonly kind: "event"; readonly at: string; readonly name: string; readonly props: Readonly<Record<string, unknown>> }

export interface JourneyVisit {
  readonly id: string | null
  readonly startedAt: string
  readonly channel: string | null
  readonly source: string | null
  readonly campaign: string | null
  readonly site: string | null
  readonly landingPath: string | null
  readonly referrerHost: string | null
  readonly items: readonly TimelineItem[]
}

export interface JourneyArrival {
  readonly channel: string
  readonly source: string | null
  readonly medium: string | null
  readonly campaign: string | null
  readonly site: string
  readonly landingPath: string
  readonly referrerHost: string | null
  readonly clickIdKind: string | null
  readonly at: string
}

export interface UserJourney {
  readonly unavailable: false
  readonly user: {
    readonly id: string
    readonly email: string | null
    readonly createdAt: string
    readonly firstTouch: { readonly channel: string; readonly at: string | null } | null
    readonly lastTouch: { readonly channel: string; readonly at: string | null } | null
  }
  /** The account's first tracked visit; null when none was tracked (before tracking, or no consent). */
  readonly arrival: JourneyArrival | null
  /** The search term the link carried (utm_term). `fromAd` when it came with a paid search click. */
  readonly search: { readonly term: string; readonly fromAd: boolean } | null
  /** Search Console's top queries for the landing page that week, for an organic Google arrival. An estimate; null when not available. */
  readonly estimatedQueries: readonly string[] | null
  readonly where: { readonly country: string | null; readonly device: string | null } | null
  readonly timing: {
    readonly visits: number
    readonly firstVisitAt: string | null
    readonly signedUpAt: string | null
    readonly paidAt: string | null
    /** From the first visit; null when either end is unknown or the order is reversed. */
    readonly signupAfterMs: number | null
    readonly paidAfterMs: number | null
  }
  readonly paid: { readonly amount: number; readonly currency: string; readonly item: string | null } | null
  readonly visits: readonly JourneyVisit[]
  /** More rows than the panel reads: the oldest are shown. */
  readonly truncated: boolean
}

const PAID_CHANNELS: ReadonlySet<string> = new Set(["paid-search"])

const time = (iso: string): number => Date.parse(iso)

function byTime<T extends { readonly at: string }>(a: T, b: T): number {
  return time(a.at) - time(b.at)
}

function elapsed(from: string | null, to: string | null): number | null {
  if (!from || !to) return null
  const ms = time(to) - time(from)
  return Number.isFinite(ms) && ms >= 0 ? ms : null
}

function arrivalOf(s: SessionRow): JourneyArrival {
  return {
    channel: s.channel,
    source: s.source,
    medium: s.utm_medium,
    campaign: s.utm_campaign,
    site: s.site,
    landingPath: s.landing_path,
    referrerHost: s.referrer_host,
    clickIdKind: s.click_id_kind,
    at: s.started_at,
  }
}

/** The term of the first visit that carried one: exact when it came with a paid search click. */
export function searchOf(sessions: readonly SessionRow[]): UserJourney["search"] {
  const tagged = sessions.find((s) => (s.utm_term ?? "").trim() !== "")
  if (!tagged) return null
  const fromAd = PAID_CHANNELS.has(tagged.channel) || tagged.click_id_kind === "gclid" || tagged.gclid !== null
  return { term: (tagged.utm_term ?? "").trim(), fromAd }
}

/**
 * Each event goes in its own visit when it names one, else in the last visit
 * that started before it (a payment the webhook recorded, say), else the first.
 */
function visitIndexOf(event: EventRow, sessions: readonly SessionRow[], indexById: ReadonlyMap<string, number>): number {
  if (event.session_id) {
    const own = indexById.get(event.session_id)
    if (own !== undefined) return own
  }
  const at = time(event.at)
  let found = 0
  sessions.forEach((s, i) => {
    if (time(s.started_at) <= at) found = i
  })
  return found
}

function eventItem(e: EventRow): TimelineItem {
  return { kind: "event", at: e.at, name: e.name, props: e.props ?? {} }
}

function visitOf(s: SessionRow, items: readonly TimelineItem[]): JourneyVisit {
  return {
    id: s.id,
    startedAt: s.started_at,
    channel: s.channel,
    source: s.source,
    campaign: s.utm_campaign,
    site: s.site,
    landingPath: s.landing_path,
    referrerHost: s.referrer_host,
    items: [...items].sort(byTime),
  }
}

/** The visits, each with its pages and steps in time order. */
export function visitsOf(sessions: readonly SessionRow[], pages: readonly PageviewRow[], events: readonly EventRow[]): JourneyVisit[] {
  if (sessions.length === 0) {
    if (events.length === 0) return []
    return [
      {
        id: null,
        startedAt: [...events].sort(byTime)[0]!.at,
        channel: null,
        source: null,
        campaign: null,
        site: null,
        landingPath: null,
        referrerHost: null,
        items: [...events].sort(byTime).map(eventItem),
      },
    ]
  }
  const indexById = new Map(sessions.map((s, i) => [s.id, i] as const))
  const buckets: TimelineItem[][] = sessions.map(() => [])
  for (const p of pages) {
    const i = indexById.get(p.session_id)
    if (i !== undefined) buckets[i] = [...buckets[i]!, { kind: "page", at: p.at, site: p.site, path: p.path, title: p.title }]
  }
  for (const e of events) {
    const i = visitIndexOf(e, sessions, indexById)
    buckets[i] = [...buckets[i]!, eventItem(e)]
  }
  return sessions.map((s, i) => visitOf(s, buckets[i]!))
}

function paidOf(events: readonly EventRow[]): UserJourney["paid"] {
  const first = events.find((e) => e.name === "paid")
  if (!first) return null
  const amount = Number(first.props?.amount)
  const currency = typeof first.props?.currency === "string" ? first.props.currency : "usd"
  const variant = typeof first.props?.variant === "string" ? first.props.variant : null
  const category = typeof first.props?.category === "string" ? first.props.category : null
  return { amount: Number.isFinite(amount) ? amount : 0, currency, item: variant ?? category }
}

export function buildUserJourney(input: {
  readonly profile: ProfileRow
  readonly sessions: readonly SessionRow[]
  readonly pages: readonly PageviewRow[]
  readonly events: readonly EventRow[]
  readonly estimatedQueries: readonly string[] | null
  readonly truncated: boolean
}): UserJourney {
  const sessions = [...input.sessions].sort((a, b) => time(a.started_at) - time(b.started_at))
  const events = [...input.events].sort(byTime)
  const first = sessions[0] ?? null
  const { profile } = input
  const firstVisitAt = first?.started_at ?? null
  const signedUpAt = events.find((e) => e.name === "signup")?.at ?? profile.created_at
  const paidAt = events.find((e) => e.name === "paid")?.at ?? null
  return {
    unavailable: false,
    user: {
      id: profile.id,
      email: profile.email,
      createdAt: profile.created_at,
      firstTouch: profile.first_touch_channel ? { channel: profile.first_touch_channel, at: profile.first_touch_at } : null,
      lastTouch: profile.last_touch_channel ? { channel: profile.last_touch_channel, at: profile.last_touch_at ?? null } : null,
    },
    arrival: first ? arrivalOf(first) : null,
    search: searchOf(sessions),
    estimatedQueries: input.estimatedQueries && input.estimatedQueries.length > 0 ? input.estimatedQueries : null,
    where: first ? { country: first.country, device: first.device } : null,
    timing: {
      visits: sessions.length,
      firstVisitAt,
      signedUpAt,
      paidAt,
      signupAfterMs: elapsed(firstVisitAt, signedUpAt),
      paidAfterMs: elapsed(firstVisitAt, paidAt),
    },
    paid: paidOf(events),
    visits: visitsOf(sessions, input.pages, events),
    truncated: input.truncated,
  }
}

/** Search Console is asked only for an organic Google arrival. */
export function wantsEstimatedQueries(arrival: Pick<SessionRow, "channel" | "source" | "utm_term"> | null): boolean {
  return arrival !== null && arrival.channel === "organic-search" && arrival.source === "google" && !arrival.utm_term
}
