import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { hasAdmin, hasCredits } from "@/lib/edition"
import { ApiError, apiError, saidOnScreen } from "./errors"
import type { Words } from "./language"
import type { AtRiskPage, ExperimentSettings, MonthAmount, NumbersResponse, OrganizationLine, OrganizationView, RunRow, SourcesValueResponse } from "./types"

/**
 * The customer numbers' reads and writes (backend/src/ee/routes/
 * admin-analytics.ts, admin-organization-view.ts). Cloud only: they are worked
 * out from credits and payments. Under ["admin", "numbers"].
 */

const BASE = "/v1/admin/analytics"

/** `tried` is what it says of a refusal the server has no words for. */
export async function readData<T>(url: string, tried: Words, init: RequestInit = {}): Promise<T> {
  const headers = { ...(await getAuthHeaders()), ...(init.body ? { "Content-Type": "application/json" } : {}) }
  const res = await fetch(url, { ...init, headers })
  if (!res.ok) throw await apiError(res, tried)
  return ((await res.json()) as { data: T }).data
}

export const numbersOn = (): boolean => hasAdmin() && hasCredits()

export const numbersKeys = {
  all: ["admin", "numbers"] as const,
  numbers: ["admin", "numbers", "company"] as const,
  sources: ["admin", "numbers", "sources"] as const,
  atRisk: (search: string) => ["admin", "numbers", "at-risk", search] as const,
  amounts: (book: AmountBook) => ["admin", "numbers", "amounts", book] as const,
  organizations: ["admin", "numbers", "organizations"] as const,
  organization: (id: string) => ["admin", "numbers", "organizations", id] as const,
  keys: ["admin", "numbers", "keys"] as const,
}

const HOUR_MS = 3_600_000
const WATCH_MS = 10_000

/** A run is under way; one that says so for over an hour was cut short or takes that long, and the server knows which. */
export const isRunning = (runs: readonly RunRow[] | undefined, now: number = Date.now()): boolean =>
  (runs ?? []).some((r) => r.status === "running" && now - Date.parse(r.started_at) < HOUR_MS)

/** Asks again while a run is under way, so its end shows by itself. */
export function useNumbers() {
  return useQuery<NumbersResponse>({
    queryKey: numbersKeys.numbers,
    queryFn: ({ signal }) => readData(`${BASE}/numbers`, { en: "Failed to load the numbers", he: "לא ניתן לטעון את המספרים." }, { signal }),
    enabled: numbersOn(),
    staleTime: 60_000,
    refetchInterval: (query) => (isRunning(query.state.data?.runs) ? WATCH_MS : false),
  })
}

/** What each source is worth, and who of it is still here. */
export function useSourcesValue(enabled = true) {
  return useQuery<SourcesValueResponse>({
    queryKey: numbersKeys.sources,
    queryFn: ({ signal }) => readData(`${BASE}/sources`, { en: "Failed to load what the sources are worth", he: "לא ניתן לטעון כמה שווה כל ערוץ." }, { signal }),
    enabled: enabled && numbersOn(),
    staleTime: 5 * 60_000,
  })
}

export interface AtRiskQuery {
  readonly search: string
  readonly from: string | null
  readonly to: string | null
  readonly source: string | null
  readonly page: number
  readonly pageSize: number
}

export function atRiskSearch(q: AtRiskQuery): string {
  const params = new URLSearchParams()
  if (q.search) params.set("search", q.search)
  if (q.from) params.set("from", q.from)
  if (q.to) params.set("to", q.to)
  if (q.source) params.set("source", q.source)
  params.set("page", String(q.page))
  params.set("pageSize", String(q.pageSize))
  return params.toString()
}

/** Null asks nothing: the list is off. */
export function useAtRisk(q: AtRiskQuery | null) {
  const search = q ? atRiskSearch(q) : ""
  return useQuery<AtRiskPage>({
    queryKey: numbersKeys.atRisk(search),
    queryFn: ({ signal }) => readData(`${BASE}/at-risk?${search}`, { en: "Failed to load who is at risk", he: "לא ניתן לטעון מי בסיכון לעזוב." }, { signal }),
    enabled: q !== null && numbersOn(),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })
}

export type AmountBook = "ad-spend" | "provider-invoices"

export function useAmounts(book: AmountBook, enabled = true) {
  return useQuery<readonly MonthAmount[]>({
    queryKey: numbersKeys.amounts(book),
    queryFn: ({ signal }) => readData(`${BASE}/${book}`, { en: "Failed to load the amounts", he: "לא ניתן לטעון את הסכומים." }, { signal }),
    enabled: enabled && numbersOn(),
    staleTime: 60_000,
  })
}

/** A month's amount as it is sent: null takes it away. */
export interface AmountToSave {
  readonly month: string
  readonly of: string
  readonly usd: number | null
}

const NOT_SAVED: Words = { en: "Failed to save the amount", he: "לא ניתן לשמור את הסכום." }
const NOT_TAKEN_AWAY: Words = { en: "Failed to take the amount away", he: "לא ניתן למחוק את הסכום." }

export function useSaveAmount(book: AmountBook) {
  const client = useQueryClient()
  return useMutation({
    // Without a connection, or an answer, it fails and says so: the dialog stays open for as long as it goes on.
    networkMode: "always",
    mutationFn: (amount: AmountToSave) =>
      readData<{ saved: true }>(`${BASE}/${book}`, amount.usd === null ? NOT_TAKEN_AWAY : NOT_SAVED, { method: "PUT", body: JSON.stringify(amount), signal: AbortSignal.timeout(SAVE_MS) }),
    onError: saidOnScreen,
    // Also where no answer came: the list says what became of it.
    onSettled: () => void client.invalidateQueries({ queryKey: numbersKeys.amounts(book) }),
  })
}

/** An amount is saved in a moment, or not at all. */
const SAVE_MS = 30_000

export function useRunNow() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => readData<{ started: true }>(`${BASE}/run`, { en: "Failed to start a run", he: "לא ניתן להפעיל הרצה." }, { method: "POST" }),
    onError: () => {
      saidOnScreen()
      // Another is under way: the log says since when.
      void client.invalidateQueries({ queryKey: numbersKeys.numbers })
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: numbersKeys.numbers })
      // Its line in the log is written a moment after it is started.
      setTimeout(() => void client.invalidateQueries({ queryKey: numbersKeys.numbers }), 3_000)
    },
  })
}

export type ExperimentAction = "start" | "stop" | "hold-a-tenth"

export function useChangeExperiment() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (action: ExperimentAction) => readData<ExperimentSettings>(`${BASE}/experiment`, { en: "Failed to change the experiment", he: "לא ניתן לשנות את הניסוי." }, { method: "PUT", body: JSON.stringify({ action }) }),
    onError: saidOnScreen,
    onSuccess: () => void client.invalidateQueries({ queryKey: numbersKeys.numbers }),
  })
}

export function useOrganization(id: string) {
  return useQuery<OrganizationView>({
    queryKey: numbersKeys.organization(id),
    queryFn: ({ signal }) => readData(`/v1/admin/organizations/${encodeURIComponent(id)}`, { en: "Failed to load the organization", he: "לא ניתן לטעון את הארגון." }, { signal }),
    enabled: numbersOn() && id.length > 0,
    staleTime: 30_000,
    retry: (failures, err) => !(err instanceof ApiError && err.status === 404) && failures < 2,
  })
}

/** Every organization in one line, for the list's extra columns. */
export function useOrganizationLines(enabled = true) {
  return useQuery<readonly OrganizationLine[]>({
    queryKey: numbersKeys.organizations,
    queryFn: ({ signal }) => readData("/v1/admin/organizations", { en: "Failed to load the organizations", he: "לא ניתן לטעון את הארגונים." }, { signal }),
    enabled: enabled && numbersOn(),
    staleTime: 60_000,
  })
}

/** Everything the warehouse and the app know of one person, saved as a file. */
export async function downloadPersonExport(userId: string): Promise<void> {
  const res = await fetch(`${BASE}/customers/${encodeURIComponent(userId)}/export`, { headers: await getAuthHeaders() })
  if (!res.ok) throw await apiError(res, { en: "Failed to export the data", he: "לא ניתן לייצא את הנתונים." })
  const url = URL.createObjectURL(await res.blob())
  try {
    const link = document.createElement("a")
    link.href = url
    // download-site: a file the server made (a person's data), no stored result
    link.download = `customer-${userId}.json`
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}
