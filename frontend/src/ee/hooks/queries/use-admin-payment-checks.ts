import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { hasAdmin, hasCredits } from "@/lib/edition"
import type { LockReleased, OutcomeFilter, PaymentChecks } from "@/ee/lib/payment-checks-types"

/**
 * Admin → Payment checks: the purchases of a period with the path each payment
 * attempt took through the purchase-lock rules, and the release of a lock
 * (backend/src/ee/routes/admin-payment-checks.ts). Cloud only: there are no
 * payments without credits. Blocking the account is use-admin-access.ts's.
 */

export interface PaymentChecksFilters {
  /** The moment the period starts at, ISO; null for no start. */
  readonly from: string | null
  /** The moment the period ends at, ISO; null for no end. */
  readonly to: string | null
  readonly outcome: OutcomeFilter
  /** Part of an email, or the start of an amount. */
  readonly q: string
}

export const PAYMENT_CHECKS_KEY = ["admin", "payment-checks"] as const

/** A refusal with the server's code and status kept, so a screen can say it in its own language. */
export class PaymentChecksError extends Error {
  readonly status: number
  readonly code: string | null

  constructor(message: string, status: number, code: string | null) {
    super(message)
    this.name = "PaymentChecksError"
    this.status = status
    this.code = code
  }
}

/** The server's own sentence when it has one. */
async function refusal(res: Response, fallback: string): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown } } | null
  const message = typeof body?.error?.message === "string" && body.error.message ? body.error.message : fallback
  const code = typeof body?.error?.code === "string" ? body.error.code : null
  return new PaymentChecksError(message, res.status, code)
}

/** The filters as the route reads them; what is not set is not sent. */
export function paymentChecksSearch(filters: PaymentChecksFilters): string {
  const params = new URLSearchParams()
  if (filters.from) params.set("from", filters.from)
  if (filters.to) params.set("to", filters.to)
  params.set("outcome", filters.outcome)
  const q = filters.q.trim()
  if (q) params.set("q", q)
  return params.toString()
}

/** The list as the page reads it. A server that sends no vocabulary has no policy to say the rules in. */
async function readChecks(search: string): Promise<PaymentChecks> {
  const res = await fetch(`/v1/admin/payment-checks?${search}`, { headers: await getAuthHeaders() })
  if (!res.ok) throw await refusal(res, "Failed to load the payment checks")
  const data = ((await res.json()) as { data: PaymentChecks }).data
  return { ...data, vocabulary: data.vocabulary ?? null }
}

/** The answer to the filters before stays on screen while the next one loads. */
export function usePaymentChecks(filters: PaymentChecksFilters) {
  const search = paymentChecksSearch(filters)
  return useQuery({
    queryKey: [...PAYMENT_CHECKS_KEY, search] as const,
    queryFn: () => readChecks(search),
    enabled: hasAdmin() && hasCredits(),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  })
}

/** Reads every list of payment checks again: after a lock was released, or the account blocked. Settles when they are read. */
export function useRefreshPaymentChecks(): () => Promise<void> {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: PAYMENT_CHECKS_KEY })
}

/**
 * Ends a lock now. The list is read again whether it went through or not: a
 * lock that is "not open" any more (404) is one the list still shows as open.
 * The release counts as going on until the list is read again, so the button
 * cannot be pressed a second time on a lock the screen has not caught up with.
 */
export function useReleasePurchaseLock() {
  const refresh = useRefreshPaymentChecks()
  return useMutation({
    mutationFn: async (p: { lockId: string }): Promise<LockReleased> => {
      const res = await fetch(`/v1/admin/purchase-locks/${encodeURIComponent(p.lockId)}/release`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
        body: JSON.stringify({}),
      })
      if (!res.ok) throw await refusal(res, "Failed to release the lock")
      return ((await res.json()) as { data: LockReleased }).data
    },
    onSettled: () => refresh(),
  })
}
