import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { hasAdmin, hasCredits } from "@/lib/edition"
import { apiError, saidOnScreen } from "@/ee/components/admin/numbers/errors"
import type { Words } from "@/ee/components/admin/numbers/language"
import type { AdminPricingPage, PricingPageChange, PricingPageContent, PricingPagePreview, PricingPageSaveAnswer } from "@/ee/lib/pricing-page-admin-types"

/**
 * Admin → Pricing page (backend/src/ee/routes/admin-pricing-page.ts): the
 * content of the pricing block, the page it makes (live, also for changes not
 * saved yet), the save, and the history of saves. Cloud only. Nothing here is
 * ever refused for what the content says: the server saves what is sent.
 */

export const pricingPageKeys = {
  all: ["admin", "pricing-page"] as const,
  page: ["admin", "pricing-page", "page"] as const,
  preview: (content: string) => ["admin", "pricing-page", "preview", content] as const,
  changes: ["admin", "pricing-page", "changes"] as const,
}

export const pricingPageOn = (): boolean => hasAdmin() && hasCredits()

const PATH = "/v1/admin/pricing-page"

async function send(url: string, tried: Words, init: RequestInit = {}): Promise<Response> {
  const headers = { ...(await getAuthHeaders()), ...(init.body ? { "Content-Type": "application/json" } : {}) }
  const res = await fetch(url, { ...init, headers })
  if (!res.ok) throw await apiError(res, tried)
  return res
}

const NOT_READ: Words = { en: "Failed to load the pricing page", he: "לא ניתן לטעון את דף המחירים." }

export function useAdminPricingPage() {
  return useQuery<AdminPricingPage>({
    queryKey: pricingPageKeys.page,
    queryFn: async ({ signal }) => (await (await send(PATH, NOT_READ, { signal })).json()) as AdminPricingPage,
    enabled: pricingPageOn(),
    staleTime: 30_000,
  })
}

/** The page as `content` would make it, asked only while `content` is not the saved one. */
export function usePricingPagePreview(content: PricingPageContent | null, enabled: boolean) {
  const body = content ? JSON.stringify({ content }) : ""
  return useQuery<PricingPagePreview>({
    queryKey: pricingPageKeys.preview(body),
    queryFn: async ({ signal }) =>
      (await (await send(`${PATH}/preview`, { en: "Failed to work out the figures", he: "לא ניתן לחשב את המספרים." }, { method: "POST", body, signal })).json()) as PricingPagePreview,
    enabled: pricingPageOn() && enabled && content !== null,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    retry: false,
  })
}

/**
 * Saves the content as it is. `basedOn` is the save the screen was built on
 * (null: nothing was saved): a save another admin made meanwhile is replaced,
 * never refused, and the answer names it (`replaced`).
 */
export function useSavePricingPage() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (p: { readonly content: PricingPageContent; readonly basedOn: string | null }): Promise<PricingPageSaveAnswer> => {
      const res = await send(PATH, { en: "Failed to save", he: "השמירה לא הצליחה." }, { method: "PUT", body: JSON.stringify(p) })
      const body = (await res.json()) as Partial<PricingPageSaveAnswer> & Pick<PricingPageSaveAnswer, "content" | "saved">
      return { content: body.content, saved: body.saved, replaced: body.replaced ?? null }
    },
    onError: saidOnScreen,
    onSuccess: (answer) => {
      client.setQueryData<AdminPricingPage>(pricingPageKeys.page, (before) => (before ? { ...before, content: answer.content, saved: answer.saved, isDefault: false } : before))
    },
    onSettled: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: pricingPageKeys.page }), client.invalidateQueries({ queryKey: pricingPageKeys.changes })])
    },
  })
}

/** The saves, newest first. */
export function usePricingPageChanges() {
  return useQuery<readonly PricingPageChange[]>({
    queryKey: pricingPageKeys.changes,
    queryFn: async ({ signal }) =>
      ((await (await send(`${PATH}/changes?limit=20`, { en: "Failed to load the history", he: "לא ניתן לטעון את ההיסטוריה." }, { signal })).json()) as { data: PricingPageChange[] }).data,
    enabled: pricingPageOn(),
    staleTime: 30_000,
    retry: false,
  })
}
