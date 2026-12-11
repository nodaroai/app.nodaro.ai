/**
 * The text a worker's pickup judges for a job's privacy (`isPromptBlocked`,
 * `config/content-filter.ts`): the queued payload's `prompt`, else its
 * `text`. The video worker's pickup reads it, and a followed Extend Video
 * keeps it for the entry a requeue adds, so the requeued pickup judges the
 * same text (`lib/extend-sent-task.ts`, decided 2026-12-10).
 */
export function queuedPromptText(data: Record<string, unknown>): string | null {
  return (data.prompt as string) ?? (data.text as string) ?? null
}
