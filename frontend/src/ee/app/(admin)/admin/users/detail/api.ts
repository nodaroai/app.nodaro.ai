import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { hasAdmin, hasCredits } from "@/lib/edition"
import type { OverviewResponse, ProfitPeriod, ProfitResponse, PurchasesResponse, VisitPeriod, VisitsResponse } from "./types"

/** The server's own sentence when it has one. */
async function getJson<T>(url: string, fallback: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { headers: await getAuthHeaders(), signal })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null
    throw new Error(typeof body?.error?.message === "string" ? body.error.message : fallback)
  }
  return (await res.json()) as T
}

const base = (userId: string) => `/v1/admin/users/${encodeURIComponent(userId)}`

/** Under ["admin", "users"], so what refreshes the users list refreshes these too. */
export const dashboardKeys = {
  overview: (id: string) => ["admin", "users", "dashboard", id, "overview"] as const,
  visits: (id: string, days: VisitPeriod) => ["admin", "users", "dashboard", id, "visits", days] as const,
  profit: (id: string, period: ProfitPeriod) => ["admin", "users", "dashboard", id, "profit", period] as const,
  purchases: (id: string) => ["admin", "users", "dashboard", id, "purchases"] as const,
}

export function useUserOverview(userId: string) {
  return useQuery<OverviewResponse>({
    queryKey: dashboardKeys.overview(userId),
    queryFn: ({ signal }) => getJson<OverviewResponse>(`${base(userId)}/overview`, "Failed to load the overview", signal),
    enabled: hasAdmin() && userId.length > 0,
    staleTime: 60_000,
  })
}

export function useUserVisits(userId: string, days: VisitPeriod) {
  return useQuery<VisitsResponse>({
    queryKey: dashboardKeys.visits(userId, days),
    queryFn: ({ signal }) => getJson<VisitsResponse>(`${base(userId)}/visits?days=${days}`, "Failed to load the visits", signal),
    enabled: hasAdmin() && userId.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

/** Cloud only: the money routes are not registered elsewhere. */
export function useUserProfit(userId: string, period: ProfitPeriod, enabled = true) {
  return useQuery<ProfitResponse>({
    queryKey: dashboardKeys.profit(userId, period),
    queryFn: ({ signal }) => getJson<ProfitResponse>(`${base(userId)}/profit?period=${period}`, "Failed to load the profit", signal),
    enabled: enabled && hasAdmin() && hasCredits() && userId.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

/** Cloud only, like the profit. */
export function useUserPurchases(userId: string, enabled = true) {
  return useQuery<PurchasesResponse>({
    queryKey: dashboardKeys.purchases(userId),
    queryFn: ({ signal }) => getJson<PurchasesResponse>(`${base(userId)}/purchases`, "Failed to load the purchases", signal),
    enabled: enabled && hasAdmin() && hasCredits() && userId.length > 0,
    staleTime: 60_000,
  })
}
