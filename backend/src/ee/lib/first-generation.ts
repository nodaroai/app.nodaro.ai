import { supabase } from "../../lib/supabase.js"

/**
 * An account's FIRST GENERATION: the earliest `completed_at` among its jobs
 * whose status is `completed` (and `completed_at` is set). ONE definition,
 * read by the founder alert's first-generation poll (`notifications/founder-notify.ts`)
 * and by `GET /v1/user/credits` → `firstGenerationAt` (the shared header's
 * "first generation" event). Every job of the account counts, whatever started
 * it (a single node, a workflow run, a child job).
 *
 * LEAF: imports only the supabase client, so the balance route and the
 * notifier both reach it without loading each other.
 */

/**
 * The filter that makes a `jobs` query read completed generations only. Takes
 * and returns the PostgREST builder as it is (its `eq`/`not` return the same
 * builder); the type is left open because checking the builder against a
 * structural constraint is deeper than the compiler instantiates.
 */
export function completedGenerations<Q extends object>(query: Q): Q {
  const filterable = query as unknown as CompletedFilterable
  return filterable.eq("status", "completed").not("completed_at", "is", null) as unknown as Q
}

interface CompletedFilterable {
  eq(column: string, value: string): CompletedFilterable
  not(column: string, operator: string, value: null): CompletedFilterable
}

/**
 * The first generation never moves once it happened, so a found value is kept
 * for the life of the process and the polled balance read stops asking. Only
 * found values are kept: an account with none yet is asked again on the next
 * balance read the 15 s balance cache lets through, so its first completion
 * shows within one poll. Bounded: past the cap the oldest entries go first.
 */
const FOUND_CAP = 50_000
const found = new Map<string, string>()

function remember(userId: string, iso: string): void {
  found.set(userId, iso)
  if (found.size > FOUND_CAP) {
    const oldest = found.keys().next().value
    if (oldest !== undefined) found.delete(oldest)
  }
}

/**
 * When the account's first generation completed, as an ISO-8601 UTC string
 * (`…Z`); `null` when it has none yet; `undefined` when it could not be read
 * (the caller leaves the field out, so a failed read never looks like "none").
 *
 * One indexed read: `jobs (user_id, status)` narrows to the account's completed
 * rows, and the earliest is taken.
 */
export async function readFirstGenerationAt(userId: string): Promise<string | null | undefined> {
  const kept = found.get(userId)
  if (kept) return kept
  try {
    // trash-read: when the first generation completed is a fact of the account's history; putting that job in the Trash does not undo it.
    const { data, error } = await completedGenerations(
      supabase.from("jobs").select("completed_at").eq("user_id", userId),
    )
      .order("completed_at", { ascending: true })
      .limit(1)
    if (error) return undefined
    const row = (data as Array<{ completed_at: string | null }> | null)?.[0]
    if (!row?.completed_at) return null
    const ms = Date.parse(row.completed_at)
    if (!Number.isFinite(ms)) return undefined
    const iso = new Date(ms).toISOString()
    remember(userId, iso)
    return iso
  } catch {
    return undefined
  }
}

/** Test seam: forget every kept value. */
export function resetFirstGenerationMemo(): void {
  found.clear()
}
