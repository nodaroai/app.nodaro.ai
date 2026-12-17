/**
 * The rows of a list run that a deployment's external wallet declined, as the
 * node keeps them (`__listWalletRefusals`, row-aligned with `__listResults`):
 * a row's refusal where the wallet said why or offered a next step, null for
 * every other row. The server stamps it on the row
 * (`listResultStamps[i].walletRefusal`); the browser's list lane reads it off
 * the item's own error. The node holds the field only when some row carries
 * one, so a run with none leaves the node exactly as it was.
 */
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import { walletOfferAction, walletRefusalCarried, walletRefusalOf } from "@/lib/wallet-refusal-copy"

/** One refusal per row, null where the row has none. */
export type ListWalletRefusals = ReadonlyArray<ExternalWalletRefusal | null>

const someRow = (rows: ListWalletRefusals): ListWalletRefusals | undefined => (rows.some((r) => r !== null) ? rows : undefined)

/** The refusals a server run's row stamps carry, row-aligned; undefined when no row carries one. */
export function listWalletRefusalsOfStamps(stamps: unknown): ListWalletRefusals | undefined {
  if (!Array.isArray(stamps)) return undefined
  return someRow(stamps.map((stamp) => (stamp !== null && typeof stamp === "object" ? walletRefusalCarried((stamp as { walletRefusal?: unknown }).walletRefusal) ?? null : null)))
}

/** The refusals a browser batch's items failed with (slot i is row i); undefined when no item carries one. */
export function listWalletRefusalsOfSettled(settled: ReadonlyArray<PromiseSettledResult<unknown>>): ListWalletRefusals | undefined {
  return someRow(settled.map((entry) => (entry.status === "rejected" ? walletRefusalOf(entry.reason) ?? null : null)))
}

/**
 * What a run writes for its refusals on the node: the rows when some row
 * carries one; an earlier run's emptied when this one has none; nothing
 * otherwise, so a node that never held one gets no new key.
 */
export function listWalletRefusalsPatch(
  refusals: ListWalletRefusals | undefined,
  current: Readonly<Record<string, unknown>> | undefined,
): { __listWalletRefusals?: ListWalletRefusals } {
  if (refusals) return { __listWalletRefusals: refusals }
  return current?.__listWalletRefusals !== undefined ? { __listWalletRefusals: undefined } : {}
}

/**
 * The node's refusals with only the rows `keep` keeps (a deleted result's row
 * goes, and its refusal with it), read again by the shared rules; undefined
 * when no kept row carries one.
 */
export function listWalletRefusalsKept(value: unknown, keep: (index: number) => boolean): ListWalletRefusals | undefined {
  if (!Array.isArray(value)) return undefined
  return someRow(value.flatMap((row, index) => (keep(index) ? [walletRefusalCarried(row) ?? null] : [])))
}

/** The refusal the node keeps for row `index`, read again by the shared rules; undefined for none. */
export function listWalletRefusalAt(value: unknown, index: number): ExternalWalletRefusal | undefined {
  return Array.isArray(value) ? walletRefusalCarried(value[index]) : undefined
}

/**
 * What a failed list run's node says on its strip, as a failed single run's does (`walletRefusal`,
 * run state never saved): its first declined row's refusal that says why, else its first declined
 * row's. Undefined when no row carries one.
 */
export function listNodeWalletRefusal(refusals: ListWalletRefusals | undefined): ExternalWalletRefusal | undefined {
  const declined = refusals?.filter((r): r is ExternalWalletRefusal => r !== null)
  return declined?.find((r) => r.reason !== undefined) ?? declined?.[0]
}

/** The first row's refusal that offers a next step — what the run's one offer carries; undefined for none. */
export function listWalletOfferRefusal(refusals: ListWalletRefusals | undefined): ExternalWalletRefusal | undefined {
  return refusals?.find((r): r is ExternalWalletRefusal => r !== null && walletOfferAction(r) !== undefined)
}

/**
 * What a node that completed with part of its work undone because a
 * deployment's wallet declined it offers its one step with, whatever lane
 * lands the node: its first declined row's that offers one, else what a Clip
 * Pack names for the clips it kept from being rendered
 * (`failedClipsWalletRefusal`, only beside a count of such clips, as every
 * take reads it: `usecaseRunShortfall`), read again by the shared rules.
 * Undefined when the run's output carries neither.
 */
export function partWalletOfferRefusal(
  output: { readonly listResultStamps?: unknown; readonly failedClips?: unknown; readonly failedClipsWalletRefusal?: unknown } | undefined,
): ExternalWalletRefusal | undefined {
  if (!output) return undefined
  const clipsUndone = typeof output.failedClips === "number" && Number.isInteger(output.failedClips) && output.failedClips > 0
  return listWalletOfferRefusal(listWalletRefusalsOfStamps(output.listResultStamps)) ?? (clipsUndone ? walletRefusalCarried(output.failedClipsWalletRefusal) : undefined)
}
