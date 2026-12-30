import { useQuery } from "@tanstack/react-query"
import { getModelCreditCost, fetchBatchModelCreditCosts, estimateSeedanceHdCredits, estimateSeedanceRefCredits, estimateVideoProCredits } from "@/lib/api"
import { isSeedanceRefQuoteKey, parseSeedanceRefQuoteKey } from "@/lib/seedance-ref-quote-key"
import { isSeedanceHdDraftKey, isSeedanceHdQuoteKey, parseSeedanceHdDraftKey, parseSeedanceHdQuoteKey, seedanceHdQuoteKeySize } from "@/lib/seedance-hd-quote-key"
import { isVideoProQuoteKey, parseVideoProQuoteKey } from "@/lib/video-pro-quote"
import type { SeedanceDraftFinalizeSize } from "@nodaro/shared/model-catalog"
import { hasCredits } from "@/lib/edition"
import { useReadOnlyCanvas } from "@/components/nodes/read-only-canvas-context"
import { queryClient } from "@/lib/query-client"
import { queryKeys } from "@/lib/query-keys"
import { forgetLlmPricingMode, notePricingAnswer } from "./use-llm-pricing-mode"

/**
 * Ids the server has answered are priced NOWHERE on this instance (the batch
 * endpoint's `missing`): a speech model's per-100-characters unit row while length
 * pricing is off, an unseeded admin row. Remembered for the session so an
 * estimate that runs on every graph change does not ask for them again; a
 * reader that finds no cached price quotes without it (the flat row).
 */
const unpricedModelIds = new Set<string>()

/** When each quote key that failed for a moment may be asked again (epoch ms; `QUOTE_RETRY_BACKOFF_MS`). */
const quoteRetryAt = new Map<string, number>()

/** The server reported `model` priced nowhere this session. */
export function isModelUnpriced(model: string): boolean {
  return unpricedModelIds.has(model)
}

/** Remember the ids a batch answer reported `missing`. */
export function rememberUnpricedModels(models: readonly string[] | undefined): void {
  for (const model of models ?? []) unpricedModelIds.add(model)
}

/** Tests only: forget every remembered unpriced id, and every quote key's back-off (`QUOTE_RETRY_BACKOFF_MS`). */
export function forgetUnpricedModels(): void {
  unpricedModelIds.clear()
  quoteRetryAt.clear()
}

/**
 * Ids the server answered with an ESTIMATE (the batch's `estimates`, the GET's
 * `estimate: true`): a metered LLM call's price key, charged its actual usage
 * after the run. Every surface shows such a figure with a leading `≈`. Only the
 * server marks one — under the tier-pricing rollback no metered key is priced,
 * so nothing lands here and every surface looks exactly as before.
 */
const estimateModelIds = new Set<string>()

/** The server priced `model` as an estimate this session. */
export function isModelEstimate(model: string): boolean {
  return estimateModelIds.has(model)
}

/** Remember the ids an answer marked as estimates. */
export function rememberEstimateModels(models: readonly string[] | undefined): void {
  for (const model of models ?? []) estimateModelIds.add(model)
}

/**
 * Metered price keys the server REFUSES to price (`errorCodes` —
 * `llm_model_unpriced`): a run on that model would be refused, so no price is
 * shown for it (and it is never quoted at another key's price). Each with the
 * server's own sentence, the one the run's refusal says.
 */
const refusedModelIds = new Map<string, string | undefined>()

/** The server refused to price `model` (a metered model with no rate). */
export function isModelRefused(model: string): boolean {
  return refusedModelIds.has(model)
}

/** Why the server refused to price `model` — its `llm_model_unpriced` message — when it did and said so. */
export function refusedModelMessage(model: string): string | undefined {
  return refusedModelIds.get(model)
}

/** Remember the metered keys an answer refused to price (`errorCodes`), each with its message when the answer gave one. */
export function rememberRefusedModels(
  models: readonly string[] | undefined,
  messages?: Readonly<Record<string, { readonly message?: string }>>,
): void {
  for (const model of models ?? []) refusedModelIds.set(model, messages?.[model]?.message ?? refusedModelIds.get(model))
}

/** Tests only: forget every remembered estimate and refused id, and the pricing mode they showed. */
export function forgetEstimateModels(): void {
  estimateModelIds.clear()
  refusedModelIds.clear()
  forgetLlmPricingMode()
}

/** The one query every reader of a price shares, so a price any of them fetched
 *  is already cached for the others. */
export function modelCreditCostQuery(model: string) {
  return {
    queryKey: queryKeys.credits.modelCost(model),
    queryFn: async () => {
      const { data } = await getModelCreditCost(model)
      if (data.estimate === true) rememberEstimateModels([model])
      // The pricing mode this answer shows: an estimate is per-model pricing; a
      // metered key priced at a plain figure, the tier rollback.
      notePricingAnswer(data.estimate === true ? { estimates: [model] } : { missing: [model] })
      return data.creditCost
    },
    staleTime: Infinity,
  }
}

/** A Seedance 2 reference-video quote (the server probes the clips). */
export interface SeedanceRefQuote {
  readonly credits: number
  readonly min: number
  readonly exact: boolean
}

/** The one query a quote key is fetched through — by the node's pill and by
 *  the run estimate's prefetch alike, so either one's answer serves both. */
function seedanceRefQuoteQuery(quoteKey: string) {
  return {
    queryKey: queryKeys.credits.seedanceRef(quoteKey),
    queryFn: async (): Promise<SeedanceRefQuote> => {
      const request = parseSeedanceRefQuoteKey(quoteKey)
      if (!request) throw new Error("not a Seedance reference-video quote key")
      return estimateSeedanceRefCredits(request)
    },
    // Routing and prices can change while a node keeps its inputs.
    staleTime: 30_000,
    retry: false,
  }
}

/**
 * The one query a Seedance 2.5 HD finalize of a draft not made yet is fetched
 * through (`seedance-hd-quote-key.ts`): the server prices the finalize of the
 * planned draft at the length its run reserves for, at the size the key names
 * (4K asked as such; a 1080p key asks what it always asked).
 */
function seedanceHdQuoteQuery(quoteKey: string) {
  return {
    queryKey: queryKeys.credits.seedanceHdPlan(quoteKey),
    queryFn: async (): Promise<number> => {
      const plannedDraft = parseSeedanceHdQuoteKey(quoteKey)
      if (!plannedDraft) throw new Error("not a Seedance 2.5 HD quote key")
      const size = seedanceHdQuoteKeySize(quoteKey)
      return (await estimateSeedanceHdCredits(size === "4k" ? { plannedDraft, targetResolution: size } : { plannedDraft })).credits
    },
    // A key names the draft's clips by URL: a new clip is a new key.
    staleTime: Infinity,
    retry: false,
  }
}

/**
 * The one query the exact finalize price of an existing Seedance draft is
 * fetched through, by its provider task id and the size it is finished at
 * (1080p unless 4K is asked): the Seedance 2.5 HD node's pill
 * (`useSeedanceHdDraftCredits`) and a run estimate that only finalizes that
 * draft (`seedanceHdDraftKey`) read the same answer, fetched once per draft
 * and size.
 */
export function seedanceHdDraftQuery(draftTaskId: string, size?: SeedanceDraftFinalizeSize) {
  return {
    queryKey: queryKeys.credits.seedanceHdDraft(draftTaskId, size),
    queryFn: () => estimateSeedanceHdCredits(size === "4k" ? { taskId: draftTaskId, targetResolution: size } : { taskId: draftTaskId }),
    staleTime: Infinity,
    // A refusal is the draft's state (not ready, not a draft) — asking again
    // will not change it; a new draft is a new key.
    retry: false,
  }
}

/**
 * The one query a Generate Video Pro run's price is fetched through
 * (`lib/video-pro-quote.ts`): by the node's own Run button and by the run
 * estimate's prefetch alike, so a node that is not drawn is priced too.
 */
export function videoProQuoteQuery(quoteKey: string) {
  return {
    queryKey: queryKeys.credits.videoPro(quoteKey),
    queryFn: async () => {
      const request = parseVideoProQuoteKey(quoteKey)
      if (!request) throw new Error("not a Generate Video Pro quote key")
      return estimateVideoProCredits(request)
    },
    // Routing and prices can change while a node keeps its settings.
    staleTime: 30_000,
  }
}

/** A quote key priced by its own endpoint, for a signed-in person, never by the model-cost batch. */
export const isQuoteKey = (key: string): boolean => isSeedanceRefQuoteKey(key) || isSeedanceHdQuoteKey(key) || isSeedanceHdDraftKey(key) || isVideoProQuoteKey(key)

/** The machine-readable code an API refusal carries, when it carries one. */
const refusalCode = (err: unknown): string | undefined => {
  const code = err instanceof Error ? (err as { code?: unknown }).code : undefined
  return typeof code === "string" ? code : undefined
}

/**
 * Whether a failed Seedance 2.5 HD quote is the server's lasting answer for
 * its key, so the key is not asked again this session: a planned draft whose
 * clip its run would refuse (`video_too_long`), or an existing draft the
 * finalize's gate refuses for good. Never a rate limit, a sign-in or network
 * failure, or a draft still rendering: those are asked again on the next
 * estimate.
 */
const HD_PLAN_LASTING_REFUSALS: ReadonlySet<string> = new Set(["video_too_long"])
const HD_DRAFT_LASTING_REFUSALS: ReadonlySet<string> = new Set([
  "forbidden", "draft_not_found", "not_a_draft", "not_a_seedance_draft", "draft_not_finalizable", "invalid_media_duration",
])

/**
 * The failures of a quote that say nothing about the request: a rate limit, a
 * server or network failure (no code at all). Asked again on the next read,
 * and meanwhile a figure that does not need the answer stands. Every other
 * failure is the server's answer for the request (a refusal the run gives too).
 */
const TRANSIENT_QUOTE_FAILURES: ReadonlySet<string> = new Set(["rate_limit_exceeded", "internal_error", "dedup_race_winner_unresolvable"])

/** Whether a failed quote failed for a moment rather than refusing its request (`TRANSIENT_QUOTE_FAILURES`). */
export function isTransientQuoteFailure(err: unknown): boolean {
  const code = refusalCode(err)
  return code === undefined || TRANSIENT_QUOTE_FAILURES.has(code)
}

/**
 * How long a quote key that failed for a moment (`isTransientQuoteFailure`) is
 * left alone before it is asked again. The run estimate runs on every graph
 * change — every keystroke in a prompt — and asking a rate-limited key on each
 * one kept the user rate-limited. Never remembered past it: once the window has
 * passed the key is asked again, once, and an answer clears it.
 */
export const QUOTE_RETRY_BACKOFF_MS = 15_000

/** The key failed for a moment and its back-off has not passed yet. */
function quoteBackingOff(key: string): boolean {
  const at = quoteRetryAt.get(key)
  if (at === undefined) return false
  if (Date.now() < at) return true
  quoteRetryAt.delete(key)
  return false
}

/**
 * How long until every one of these keys that failed for a moment may be asked
 * again (ms); undefined when none of them did, so that asking again is no use.
 */
function quoteRetryIn(keys: readonly string[]): number | undefined {
  const waiting = keys.filter((key) => getCachedModelCredits(key) === undefined).flatMap((key) => quoteRetryAt.get(key) ?? [])
  return waiting.length > 0 ? Math.max(0, Math.max(...waiting) - Date.now()) : undefined
}

/** A reference-video quote as a price display reads it. */
export interface SeedanceRefQuoteState {
  /** The answer for this key (a refetch that failed keeps the key's own earlier answer). */
  readonly quote: SeedanceRefQuote | undefined
  /** Why there is no answer: it failed for a moment (`isTransientQuoteFailure`), or the server refused the request. */
  readonly failure: "transient" | "refused" | undefined
}

/**
 * The quote for a Seedance 2 run with reference video(s), and why there is
 * none — undefined both while it loads and with no key. `exact: false` while
 * a clip is not produced yet: `credits` is then the most the run can reserve
 * and `min` the least. Only the key's own answer is ever returned, never one
 * for other settings.
 */
export function useSeedanceRefQuoteState(quoteKey: string | undefined): SeedanceRefQuoteState {
  // Nothing runs on a view-only canvas, so it asks no price.
  const readOnly = useReadOnlyCanvas()
  // The app's one client, named explicitly: the run estimate reads this cache
  // through `getCachedModelCredits`, which has no React context either.
  const { data, isError, error } = useQuery({
    ...seedanceRefQuoteQuery(quoteKey ?? ""),
    enabled: !readOnly && !!quoteKey && hasCredits(),
    gcTime: 30 * 60_000,
  }, queryClient)
  if (!quoteKey) return { quote: undefined, failure: undefined }
  return { quote: data, failure: isError && !data ? (isTransientQuoteFailure(error) ? "transient" : "refused") : undefined }
}

/** {@link useSeedanceRefQuoteState}'s quote: `undefined` while it loads, when it failed, or with no key. */
export function useSeedanceRefQuote(quoteKey: string | undefined): SeedanceRefQuote | undefined {
  return useSeedanceRefQuoteState(quoteKey).quote
}

/** Public model-cost metadata; community builds never request billing data. */
export function useModelCreditCost(model: string | undefined) {
  // Nothing runs on a view-only canvas, so it quotes no price.
  const readOnly = useReadOnlyCanvas()
  return useQuery({
    ...modelCreditCostQuery(model ?? ""),
    // A quote key is not a model id: `useSeedanceRefQuote`, or the run estimate's prefetch.
    enabled: !readOnly && !!model && hasCredits() && !isQuoteKey(model),
    gcTime: 30 * 60_000,
  })
}

export function useModelCredits(model: string | undefined, fallback = 0): number {
  const { data } = useModelCreditCost(model)
  return hasCredits() ? data ?? fallback : 0
}

/**
 * The same price outside React, for a message raised by the run executor.
 * `undefined` when there is no price to quote: a build without credits, or a
 * lookup that failed. The caller then words its message without a figure
 * rather than quoting a guess.
 */
export async function fetchModelCredits(model: string): Promise<number | undefined> {
  if (!hasCredits()) return undefined
  try {
    return await queryClient.fetchQuery(modelCreditCostQuery(model))
  } catch {
    return undefined
  }
}

/**
 * The cached price of a model id, outside React and without a fetch:
 * undefined until some reader fetched it. The same cache `useModelCredits`
 * fills, so a price any node's button fetched is already here for an estimate.
 */
export function getCachedModelCredits(model: string): number | undefined {
  // A reference-video quote key: what that run reserves (or, with a clip not
  // produced yet, the most it can) — `seedance-ref-quote-key.ts`.
  if (isSeedanceRefQuoteKey(model)) return queryClient.getQueryData<SeedanceRefQuote>(queryKeys.credits.seedanceRef(model))?.credits
  // A Generate Video Pro run: the server's price of the whole video.
  if (isVideoProQuoteKey(model)) return queryClient.getQueryData<{ credits: number }>(queryKeys.credits.videoPro(model))?.credits
  // A Seedance 2.5 HD finalize of a draft not made yet: the server's price of it.
  if (isSeedanceHdQuoteKey(model)) return queryClient.getQueryData<number>(queryKeys.credits.seedanceHdPlan(model))
  // …and of a draft that exists: its exact price at its size, the pill's own answer.
  const draft = parseSeedanceHdDraftKey(model)
  if (draft !== undefined) return queryClient.getQueryData<{ credits: number }>(queryKeys.credits.seedanceHdDraft(draft.taskId, draft.size))?.credits
  return queryClient.getQueryData<number>(queryKeys.credits.modelCost(model))
}

/**
 * Fetch these model ids' prices into that cache — one batch request, falling
 * back to one request per id. Ids already cached, and ids the server has
 * reported priced nowhere, are skipped; a build without credits fetches nothing.
 * Answers with how long to wait before asking again for the quotes that failed for
 * a moment (`quoteRetryIn`).
 */
export async function prefetchModelCreditCosts(models: readonly string[]): Promise<number | undefined> {
  if (!hasCredits() || models.length === 0) return undefined
  // Reference-video quote keys go to their own endpoint (the server probes the
  // clips), a Pro video's to its own; one the server refuses (a clip or a
  // setting the run would refuse too) is not asked again.
  // A failure that says nothing about the request (a rate limit, a server or
  // network failure) is asked again on the first estimate after its back-off.
  // A key that failed for a moment is left alone until its back-off has passed (`QUOTE_RETRY_BACKOFF_MS`).
  const askable = (m: string) => getCachedModelCredits(m) === undefined && !unpricedModelIds.has(m) && !quoteBackingOff(m)
  const quotes = models.filter((m) => isSeedanceRefQuoteKey(m) && askable(m))
  const proQuotes = models.filter((m) => isVideoProQuoteKey(m) && askable(m))
  // So do Seedance 2.5 HD keys: a finalize of a draft not made yet, or of one
  // that exists. Only a lasting refusal is remembered (`HD_*_LASTING_REFUSALS`).
  const hdQuotes = models.filter((m) => isSeedanceHdQuoteKey(m) && askable(m))
  const hdDrafts = models.filter((m) => isSeedanceHdDraftKey(m) && askable(m))
  /** What a failed quote leaves behind: a lasting refusal is remembered, a failure of a moment backs off. */
  const failed = (key: string, lasting: (err: unknown) => boolean) => (err: unknown) => {
    if (isTransientQuoteFailure(err)) quoteRetryAt.set(key, Date.now() + QUOTE_RETRY_BACKOFF_MS)
    else if (lasting(err)) rememberUnpricedModels([key])
  }
  // A sign-in that lapsed refuses every request, and says nothing about this one.
  const refusesRequest = (err: unknown) => refusalCode(err) !== "unauthorized"
  const lastingCode = (codes: ReadonlySet<string>) => (err: unknown) => {
    const code = refusalCode(err)
    return code !== undefined && codes.has(code)
  }
  const answered = (key: string) => () => {
    quoteRetryAt.delete(key)
  }
  const quoted = Promise.allSettled([
    ...quotes.map((key) => queryClient.fetchQuery(seedanceRefQuoteQuery(key)).then(answered(key), failed(key, refusesRequest))),
    ...proQuotes.map((key) => queryClient.fetchQuery({ ...videoProQuoteQuery(key), retry: false }).then(answered(key), failed(key, refusesRequest))),
    ...hdQuotes.map((key) => queryClient.fetchQuery(seedanceHdQuoteQuery(key)).then(answered(key), failed(key, lastingCode(HD_PLAN_LASTING_REFUSALS)))),
    ...hdDrafts.map((key) => {
      const { taskId, size } = parseSeedanceHdDraftKey(key)!
      return queryClient.fetchQuery(seedanceHdDraftQuery(taskId, size)).then(answered(key), failed(key, lastingCode(HD_DRAFT_LASTING_REFUSALS)))
    }),
  ])
  const uncached = models.filter((m) => !isQuoteKey(m) && queryClient.getQueryData(queryKeys.credits.modelCost(m)) === undefined && !unpricedModelIds.has(m))
  await Promise.all([quoted, ...(uncached.length > 0 ? [prefetchRows(uncached)] : [])])
  return quoteRetryIn(models)
}

async function prefetchRows(uncached: readonly string[]): Promise<void> {
  try {
    const { data: costs, missing, estimates, errorCodes } = await fetchBatchModelCreditCosts([...uncached])
    // Marked BEFORE the prices land in the cache: a reader re-rendered by the
    // cache write already sees the id as an estimate.
    rememberEstimateModels(estimates)
    const refused = Object.keys(errorCodes ?? {})
    rememberRefusedModels(refused, errorCodes)
    // Every answer says which mode the server prices LLM calls in (the effort
    // labels follow it, a mid-session rollback included).
    notePricingAnswer({ estimates, refused, missing })
    for (const [model, cost] of Object.entries(costs)) {
      queryClient.setQueryData(queryKeys.credits.modelCost(model), cost)
    }
    // A refused key is not asked again either: its answer will not change.
    rememberUnpricedModels([...missing, ...refused])
  } catch {
    await Promise.allSettled(uncached.map((model) => queryClient.prefetchQuery(modelCreditCostQuery(model))))
  }
}
