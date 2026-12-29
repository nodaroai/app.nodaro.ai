import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { hasAdmin } from "@/lib/edition"
import type {
  AccountChainFilters,
  AccountChainResponse,
  AccountFunnelFilters,
  AccountFunnelResponse,
  FunnelFilters,
  FunnelResponse,
  SiteStepsDays,
  SiteStepsResponse,
  TouchesResponse,
  UserJourneyResponse,
} from "./types"

/** The server's own sentence when it has one. */
async function errorFrom(res: Response, fallback: string): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null
  return new Error(typeof body?.error?.message === "string" ? body.error.message : fallback)
}

async function getJson<T>(url: string, fallback: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { headers: await getAuthHeaders(), signal })
  if (!res.ok) throw await errorFrom(res, fallback)
  return (await res.json()) as T
}

/** The query string of the funnel's filters; an empty filter is left out. */
export function funnelSearch(filters: FunnelFilters): string {
  const params = new URLSearchParams({ from: filters.from, to: filters.to })
  if (filters.channels.length > 0) params.set("channel", filters.channels.join(","))
  if (filters.source) params.set("source", filters.source)
  if (filters.campaign) params.set("campaign", filters.campaign)
  if (filters.landing) params.set("landing", filters.landing)
  return params.toString()
}

/** Under ["admin", "users"], so what refreshes the users list refreshes these too. */
export const journeyKeys = {
  user: (id: string) => ["admin", "users", "journey", id] as const,
  touches: (ids: readonly string[]) => ["admin", "users", "journey-touches", [...ids].sort().join(",")] as const,
}

export function useUserJourney(userId: string) {
  return useQuery<UserJourneyResponse>({
    queryKey: journeyKeys.user(userId),
    queryFn: ({ signal }) =>
      getJson<UserJourneyResponse>(`/v1/admin/users/${encodeURIComponent(userId)}/journey`, "Failed to load the journey", signal),
    enabled: hasAdmin() && userId.length > 0,
    staleTime: 60_000,
  })
}

export function useJourneyTouches(ids: readonly string[], enabled: boolean) {
  return useQuery<TouchesResponse>({
    queryKey: journeyKeys.touches(ids),
    queryFn: ({ signal }) =>
      getJson<TouchesResponse>(`/v1/admin/journey/touches?ids=${encodeURIComponent(ids.join(","))}`, "Failed to load the channels", signal),
    enabled: enabled && hasAdmin() && ids.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

/** Null filters (a range that runs backwards) ask nothing; the last answer stays on screen. */
export function useJourneyFunnel(filters: FunnelFilters | null) {
  const search = filters ? funnelSearch(filters) : ""
  return useQuery<FunnelResponse>({
    queryKey: ["admin", "journey", "funnel", search] as const,
    queryFn: ({ signal }) => getJson<FunnelResponse>(`/v1/admin/journey/funnel?${search}`, "Failed to load the funnel", signal),
    enabled: hasAdmin() && filters !== null,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

/** The query string of the account funnel's filters; no product is every product. */
export function accountFunnelSearch(filters: AccountFunnelFilters): string {
  const params = new URLSearchParams({ from: filters.from, to: filters.to, window: String(filters.window) })
  if (filters.product) params.set("product", filters.product)
  return params.toString()
}

/** Every account that signed up in the range; null filters ask nothing and the last answer stays on screen. */
export function useAccountFunnel(filters: AccountFunnelFilters | null) {
  const search = filters ? accountFunnelSearch(filters) : ""
  return useQuery<AccountFunnelResponse>({
    queryKey: ["admin", "journey", "accounts", search] as const,
    queryFn: ({ signal }) => getJson<AccountFunnelResponse>(`/v1/admin/journey/accounts?${search}`, "Failed to load the account funnel", signal),
    enabled: hasAdmin() && filters !== null,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

const chainSearch = (filters: AccountChainFilters): string =>
  `${accountFunnelSearch(filters)}${filters.asOf ? `&asOf=${encodeURIComponent(filters.asOf)}` : ""}`

const chainQuery = (search: string, enabled: boolean) => ({
  queryKey: ["admin", "journey", "chain", search] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => getJson<AccountChainResponse>(`/v1/admin/journey/chain?${search}`, "Failed to load the account chain", signal),
  enabled,
  staleTime: 60_000,
})

const siteStepsQuery = (search: string, enabled: boolean) => ({
  queryKey: ["admin", "journey", "site-steps", search] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => getJson<SiteStepsResponse>(`/v1/admin/journey/site-steps?${search}`, "Failed to load the visitor steps", signal),
  enabled,
  staleTime: 60_000,
})

/** Several readings of the chain at once (the same days earlier), in the order asked. */
export function useAccountChains(filters: readonly AccountChainFilters[]) {
  return useQueries({ queries: filters.map((f) => chainQuery(chainSearch(f), hasAdmin())) })
}

/** The visitor steps of several ranges of days at once, in the order asked. */
export function useSiteStepsOf(days: readonly SiteStepsDays[]) {
  return useQueries({ queries: days.map((d) => siteStepsQuery(new URLSearchParams({ from: d.fromDay, to: d.toDay }).toString(), hasAdmin())) })
}

/** The account funnel as one chain, in order; null filters ask nothing and the last answer stays on screen. */
export function useAccountChain(filters: AccountChainFilters | null) {
  return useQuery<AccountChainResponse>({ ...chainQuery(filters ? chainSearch(filters) : "", hasAdmin() && filters !== null), placeholderData: keepPreviousData })
}

/** Every visitor's steps over UTC days; null days ask nothing and the last answer stays on screen. */
export function useSiteSteps(days: SiteStepsDays | null) {
  const search = days ? new URLSearchParams({ from: days.fromDay, to: days.toDay }).toString() : ""
  return useQuery<SiteStepsResponse>({ ...siteStepsQuery(search, hasAdmin() && days !== null), placeholderData: keepPreviousData })
}

interface PaymentPeriod {
  firstSubscribers: number
  earlierSignups: number
  recentSignups: number
  repeatPayments: number
  topUps: number
  unverified: number
}

/** Never display a previous range's sales while the new dates load. */
export function usePaymentPeriod(range: { from: string; to: string }) {
  const search = new URLSearchParams(range).toString()
  return useQuery({
    queryKey: ["admin", "journey", "payments", search],
    enabled: hasAdmin(),
    queryFn: ({ signal }) => getJson<PaymentPeriod>(`/v1/admin/journey/payments?${search}`, "Failed to load payments", signal),
    refetchInterval: 60_000,
  })
}
