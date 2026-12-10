/**
 * A `job-once` reservation whose lane recorded its final (`ready`) charge.
 * Pinned to its SQL twin in `complete_job_and_settle` (migration 513) by
 * `workers/__tests__/complete-job-and-settle-migration.test.ts`. Pure, so the
 * completion funnel (`workers/shared.ts`, which re-exports it) and the content
 * check's kept charge (`lib/content-check-charge.ts`) read one rule.
 */
export function isReadyManagedReservation(metadata: Record<string, unknown> | null): boolean {
  if (metadata?.reservation_mode !== "job-once") return false
  const checkpoint = metadata.job_settlement_checkpoint as { ready?: unknown } | null | undefined
  return checkpoint?.ready === true || "job_settlement" in metadata
}
