import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { hasAdmin } from "@/lib/edition"

/**
 * Deleting an account and everything it holds, for good (a GDPR erasure
 * request): the preview and the erase. Server: ee/routes/admin-account-erasure.ts.
 */

export type ErasureRefusalCode =
  | "cannot_erase_self"
  | "target_is_admin"
  | "target_protected"
  | "payer_account_protected"
  | "confirmation_mismatch"
  | "legal_hold"
  | "live_subscription"
  | "blocked_by_rows"
  | "inventory_unreadable"

export interface ErasureRefusal {
  readonly code: ErasureRefusalCode
  readonly message: string
  readonly columns?: readonly string[]
}

export type ErasurePlanKind =
  | "cascade"
  | "unlinked"
  | "delete_first"
  | "unlink_first"
  | "scrub_first"
  | "sweep_after"
  | "expected_gone"
  | "retained"
  | "blocker"

export interface ErasureDbLine {
  readonly column: string
  readonly rows: number | null
  readonly error: string | null
  readonly plan: { readonly kind: ErasurePlanKind; readonly reason?: string }
}

export interface ErasurePreview {
  readonly userId: string
  readonly state: "ready" | "refused" | "already_erased"
  readonly confirmWith: "email" | "id"
  readonly refusals: readonly ErasureRefusal[]
  readonly database: readonly ErasureDbLine[]
  readonly storage: { readonly folders: number; readonly files: number; readonly editorFiles: number; readonly keptShared: number } | null
  readonly thirdParties: {
    readonly loopsConfigured: boolean
    readonly stripeCustomerId: string | null
    readonly everPaid: boolean
    readonly socialConnections: number
    readonly trainedModels: number
    readonly providerVoices: number
    readonly visitorIds: number
  } | null
  readonly manualSteps: readonly string[]
}

export interface ErasureResult {
  readonly userId: string
  readonly status: "erased" | "erased_with_problems" | "stopped" | "refused" | "already_erased"
  readonly refusals: readonly ErasureRefusal[]
  readonly done: readonly string[]
  readonly kept: readonly string[]
  readonly problems: readonly string[]
  readonly manualSteps: readonly string[]
}

/** A refusal keeps its code and the whole result, so the dialog shows every reason, not only the first. */
export class ErasureError extends Error {
  readonly code: string | null
  readonly result: ErasureResult | null
  constructor(message: string, code: string | null, result: ErasureResult | null) {
    super(message)
    this.name = "ErasureError"
    this.code = code
    this.result = result
  }
}

const erasureKey = (userId: string) => ["admin", "erasure", userId] as const
const url = (userId: string) => `/v1/admin/users/${userId}/erasure`

async function failure(res: Response, fallback: string): Promise<ErasureError> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string }; data?: ErasureResult } | null
  return new ErasureError(body?.error?.message || fallback, body?.error?.code ?? null, body?.data ?? null)
}

export function useErasurePreview(userId: string, enabled: boolean) {
  return useQuery({
    queryKey: erasureKey(userId),
    queryFn: async () => {
      const res = await fetch(url(userId), { headers: await getAuthHeaders() })
      if (!res.ok) throw await failure(res, "Failed to read what the account holds")
      return ((await res.json()) as { data: ErasurePreview }).data
    },
    enabled: hasAdmin() && enabled && userId.length > 0,
    staleTime: 0,
    gcTime: 0,
  })
}

export function useEraseAccount() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (p: { userId: string; confirm: string }) => {
      const res = await fetch(url(p.userId), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
        body: JSON.stringify({ confirm: p.confirm }),
      })
      if (!res.ok) throw await failure(res, "Failed to delete the account")
      return ((await res.json()) as { data: ErasureResult }).data
    },
    onSettled: (_d, _e, p) => {
      void qc.invalidateQueries({ queryKey: erasureKey(p.userId) })
      void qc.invalidateQueries({ queryKey: ["admin", "users"] })
      void qc.invalidateQueries({ queryKey: ["admin", "access"] })
    },
  })
}
