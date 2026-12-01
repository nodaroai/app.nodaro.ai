import { useQuery } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { hasAdmin, hasCredits } from "@/lib/edition"
import type { ConsentCountRow } from "./popup-rates"

/**
 * The privacy popup's counts for Admin → Site analytics
 * (backend/src/ee/routes/admin-consent-counts.ts, migration 888).
 */

export type CountsEnv = "production" | "staging"

export interface CountsRange {
  /** UTC days, `YYYY-MM-DD`, both included. */
  readonly from: string
  readonly to: string
}

export type ConsentCountsResponse =
  | { readonly unavailable: true }
  | { readonly unavailable: false; readonly from: string; readonly to: string; readonly env: CountsEnv; readonly rows: readonly ConsentCountRow[] }

async function getJson<T>(url: string, fallback: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { headers: await getAuthHeaders(), signal })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null
    throw new Error(typeof body?.error?.message === "string" ? body.error.message : fallback)
  }
  return (await res.json()) as T
}

export const consentCountKeys = {
  counts: (range: CountsRange, env: CountsEnv) => ["admin", "consent-counts", range.from, range.to, env] as const,
}

export function consentCountsPath(range: CountsRange, env: CountsEnv): string {
  const params = new URLSearchParams({ from: range.from, to: range.to, env })
  return `/v1/admin/consent/counts?${params.toString()}`
}

export function useConsentCounts(range: CountsRange, env: CountsEnv) {
  return useQuery<ConsentCountsResponse>({
    queryKey: consentCountKeys.counts(range, env),
    queryFn: ({ signal }) => getJson<ConsentCountsResponse>(consentCountsPath(range, env), "Failed to load the privacy popup's counts", signal),
    // The counts route is an admin route of Cloud (credits) alone.
    enabled: hasAdmin() && hasCredits(),
    staleTime: 60_000,
    // No placeholder: one environment's figures must never stand in for the other's.
  })
}
