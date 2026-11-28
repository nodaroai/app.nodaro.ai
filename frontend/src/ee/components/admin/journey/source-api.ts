import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { hasAdmin } from "@/lib/edition"
import type { UserSortBy, SortDir } from "@/ee/hooks/queries/use-admin-queries"

/**
 * The Users page's reads of where the accounts came from
 * (backend/src/ee/routes/admin-journey-sources.ts, migration 797). Under
 * ["admin", "users"], so what refreshes the users list refreshes these too.
 */

export interface SignupRange {
  /** ISO; null for an open end. */
  readonly from: string | null
  readonly to: string | null
}

export interface SourceRevenue {
  readonly currency: string
  readonly amount: number
  readonly customers: number
}

export interface SourceRow {
  readonly key: string
  readonly channel: string | null
  readonly source: string | null
  readonly users: number
  readonly paid: number
  /** Signed up 30 days ago or more. */
  readonly eligible: number
  /** Of those, still visiting a live site 30 days or more after signing up. */
  readonly active: number
  readonly revenue: readonly SourceRevenue[]
}

export type SourcesResponse =
  | { readonly unavailable: true }
  | { readonly unavailable: false; readonly total: number; readonly sources: readonly SourceRow[] }

export interface FirstTouch {
  readonly channel: string
  readonly source: string | null
  readonly key: string
}

export interface FirstTouchesResponse {
  readonly unavailable: boolean
  readonly users: Readonly<Record<string, { readonly first: FirstTouch | null; readonly last: string | null }>>
}

export interface SourceMembersResponse {
  readonly unavailable: boolean
  readonly ids: readonly string[]
  readonly total: number
}

export interface SourceMembersQuery {
  readonly key: string
  readonly range: SignupRange
  readonly search: string
  readonly sortBy: UserSortBy
  readonly sortDir: SortDir
  readonly page: number
  readonly pageSize: number
}

async function getJson<T>(url: string, fallback: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { headers: await getAuthHeaders(), signal })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null
    throw new Error(typeof body?.error?.message === "string" ? body.error.message : fallback)
  }
  return (await res.json()) as T
}

/** The range's query parameters; an open end is left out. */
export function rangeParams(range: SignupRange): URLSearchParams {
  const params = new URLSearchParams()
  if (range.from) params.set("from", range.from)
  if (range.to) params.set("to", range.to)
  return params
}

export function membersSearch(q: SourceMembersQuery): string {
  const params = rangeParams(q.range)
  params.set("key", q.key)
  if (q.search) params.set("search", q.search)
  params.set("sortBy", q.sortBy)
  params.set("sortDir", q.sortDir)
  params.set("page", String(q.page))
  params.set("pageSize", String(q.pageSize))
  return params.toString()
}

export const sourceKeys = {
  sources: (range: SignupRange) => ["admin", "users", "journey-sources", range.from ?? "", range.to ?? ""] as const,
  members: (search: string) => ["admin", "users", "journey-source-members", search] as const,
  firstTouches: (ids: readonly string[]) => ["admin", "users", "journey-first-touches", [...ids].sort().join(",")] as const,
}

export function useJourneySources(range: SignupRange, enabled: boolean) {
  return useQuery<SourcesResponse>({
    queryKey: sourceKeys.sources(range),
    queryFn: ({ signal }) =>
      getJson<SourcesResponse>(`/v1/admin/journey/sources?${rangeParams(range).toString()}`, "Failed to load where the users came from", signal),
    enabled: enabled && hasAdmin(),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

/** Null asks nothing: no source is picked. */
export function useSourceMembers(q: SourceMembersQuery | null) {
  const search = q ? membersSearch(q) : ""
  return useQuery<SourceMembersResponse>({
    queryKey: sourceKeys.members(search),
    queryFn: ({ signal }) =>
      getJson<SourceMembersResponse>(`/v1/admin/journey/sources/members?${search}`, "Failed to filter the users by source", signal),
    enabled: q !== null && hasAdmin(),
    staleTime: 30_000,
    // No placeholder: the last source's rows must not stand in for the new one's.
  })
}

export function useFirstTouches(ids: readonly string[], enabled: boolean) {
  return useQuery<FirstTouchesResponse>({
    queryKey: sourceKeys.firstTouches(ids),
    queryFn: ({ signal }) =>
      getJson<FirstTouchesResponse>(
        `/v1/admin/journey/first-touches?ids=${encodeURIComponent(ids.join(","))}`,
        "Failed to load the first touches",
        signal,
      ),
    enabled: enabled && hasAdmin() && ids.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}
