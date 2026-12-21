/**
 * The quote key of a Seedance 2.5 HD finalize of a draft not made yet —
 * `seedance-hd-quote:` plus the draft's request as JSON. The server prices it
 * (`POST /v1/credits/seedance-hd-estimate` with `plannedDraft`): a draft with
 * reference videos is finalized at a per-second rate over its clips plus its
 * take, which no single price row expresses. Kept apart from
 * `seedance-hd-quote.ts` (which reads the graph) so the price cache can
 * recognise and parse a key without importing the editor.
 *
 * A finalize renders at 1080p or 4K (decided 2026-12-19). A 1080p key is
 * exactly what it was before 4K existed; a 4K key carries the size
 * (`finishResolution: "4k"` in the JSON, `seedance-hd-draft-4k:` for a draft
 * that exists), so the two sizes never share a price.
 */
import type { SeedancePlannedDraftRequest } from "@/lib/api"
import type { SeedanceDraftFinalizeSize } from "@nodaro/shared/model-catalog"

export const SEEDANCE_HD_QUOTE_PREFIX = "seedance-hd-quote:"

/** The JSON field a 4K quote key carries its size in (never written at 1080p). */
const FINISH_SIZE_FIELD = "finishResolution"

/**
 * The planned draft as a price-cache key (stable field order). The finish's
 * size is the last field, written only at 4K: a 1080p key is unchanged.
 */
export function seedanceHdQuoteKey(draft: SeedancePlannedDraftRequest, size?: SeedanceDraftFinalizeSize): string {
  return SEEDANCE_HD_QUOTE_PREFIX + JSON.stringify({
    provider: draft.provider,
    resolution: draft.resolution,
    duration: draft.duration,
    draft: draft.draft,
    referenceTaskType: draft.referenceTaskType,
    referenceVideoUrls: draft.referenceVideoUrls,
    unknownReferenceVideos: draft.unknownReferenceVideos,
    ...(size === "4k" ? { [FINISH_SIZE_FIELD]: "4k" } : {}),
  })
}

export function isSeedanceHdQuoteKey(key: string): boolean {
  return key.startsWith(SEEDANCE_HD_QUOTE_PREFIX)
}

/** The key's JSON object, or undefined for any other id. */
function quoteKeyBody(key: string): Record<string, unknown> | undefined {
  if (!isSeedanceHdQuoteKey(key)) return undefined
  try {
    const parsed: unknown = JSON.parse(key.slice(SEEDANCE_HD_QUOTE_PREFIX.length))
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/**
 * The planned draft a quote key names — the draft's own request, without the
 * finish's size (read that with {@link seedanceHdQuoteKeySize}) — or undefined
 * for any other id.
 */
export function parseSeedanceHdQuoteKey(key: string): SeedancePlannedDraftRequest | undefined {
  const body = quoteKeyBody(key)
  if (!body || typeof body.provider !== "string" || !Array.isArray(body.referenceVideoUrls)) return undefined
  return Object.fromEntries(Object.entries(body).filter(([field]) => field !== FINISH_SIZE_FIELD)) as unknown as SeedancePlannedDraftRequest
}

/** The size the finish a quote key prices renders at: 4K when the key says so, else 1080p. */
export function seedanceHdQuoteKeySize(key: string): SeedanceDraftFinalizeSize {
  return quoteKeyBody(key)?.[FINISH_SIZE_FIELD] === "4k" ? "4k" : "1080p"
}

/**
 * The key of the exact finalize price of a draft that already exists — what a
 * run that only finalizes it is priced at (decided 2026-11-12) — named by the
 * draft's provider task id, the id the run's finalize sends. Its price is the
 * one the Seedance 2.5 HD node's pill reads (`seedanceHdDraft(taskId, size)`),
 * so the two share one request per draft and size. A 4K finish has a prefix of
 * its own; the 1080p key is unchanged.
 */
export const SEEDANCE_HD_DRAFT_PREFIX = "seedance-hd-draft:"
export const SEEDANCE_HD_DRAFT_4K_PREFIX = "seedance-hd-draft-4k:"

export function seedanceHdDraftKey(taskId: string, size?: SeedanceDraftFinalizeSize): string {
  return (size === "4k" ? SEEDANCE_HD_DRAFT_4K_PREFIX : SEEDANCE_HD_DRAFT_PREFIX) + taskId
}

/** The task id a draft key names and the size its finish renders at, or undefined for any other id. */
export function parseSeedanceHdDraftKey(key: string): { readonly taskId: string; readonly size: SeedanceDraftFinalizeSize } | undefined {
  const named = key.startsWith(SEEDANCE_HD_DRAFT_PREFIX)
    ? { prefix: SEEDANCE_HD_DRAFT_PREFIX, size: "1080p" as const }
    : key.startsWith(SEEDANCE_HD_DRAFT_4K_PREFIX)
      ? { prefix: SEEDANCE_HD_DRAFT_4K_PREFIX, size: "4k" as const }
      : undefined
  if (!named || key.length <= named.prefix.length) return undefined
  return { taskId: key.slice(named.prefix.length), size: named.size }
}

export function isSeedanceHdDraftKey(key: string): boolean {
  return parseSeedanceHdDraftKey(key) !== undefined
}
