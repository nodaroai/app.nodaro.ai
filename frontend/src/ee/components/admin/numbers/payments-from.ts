/** A run's numbers come some minutes after the payments it read. */
const A_RUN_MS = 3 * 3_600_000

/** When the payments were read last, where the numbers are of a later run than they are; null where they are the run's own. */
export function paymentsFrom(computedAt: string | null | undefined, until: string | null | undefined): string | null {
  if (!until || !computedAt) return null
  return Date.parse(computedAt) - Date.parse(until) > A_RUN_MS ? until : null
}
