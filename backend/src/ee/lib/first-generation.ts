import { supabase } from "../../lib/supabase.js"

/**
 * An account's FIRST GENERATION: the earliest `completed_at` among its jobs
 * whose status is `completed` (and `completed_at` is set) and that are a
 * result of their own. ONE definition, read by the founder alert's
 * first-generation poll (`notifications/founder-notify.ts`) and by
 * `GET /v1/user/credits` → `firstGenerationAt` (the shared header's "first
 * generation" event).
 *
 * A job counts whatever started it (a single node, a workflow run, a tool),
 * except a CHILD job (`parent_job_id` set): a step a run made inside itself.
 * Its owner never sees a child (the lists leave it out and a read by id
 * answers as if it did not exist, `lib/public-job-data.ts`), so it is nobody's
 * result. Its work counts when the run it belongs to completes. A run that
 * fails after some of its steps finished is therefore no generation: the
 * person received nothing (decided 2026-12-13; before, the first finished
 * step of a failed run was read as the account's first generation).
 *
 * A message to the in-app assistant is no generation either (an ASSISTANT
 * TURN, `provider_kind` `copilot-turn`): its job holds a reply to a question,
 * not a result the person made, so an account that only chatted has no first
 * generation (decided 2026-12-13; before, a finished turn was read as one).
 *
 * LEAF: imports only the supabase client, so the balance route and the
 * notifier both reach it without loading each other.
 */

/**
 * The column that makes a job a child: `CHILD_JOB_COLUMN` of
 * `lib/public-job-data.ts`. Named here and not imported, so this module stays
 * a leaf; its test holds the two to one name.
 */
const CHILD_COLUMN = "parent_job_id"

/**
 * The kind an assistant turn's job is stamped with when its model call starts
 * and keeps for good: the one member of `COPILOT_KINDS`
 * (`lib/reconcile/types.ts`). Named here and not imported, for the same
 * reason; its test holds the two together.
 */
const ASSISTANT_TURN_KIND = "copilot-turn"

/**
 * No assistant turn, as a PostgREST `or`: a job with no kind at all is kept
 * (a plain `neq` would drop it, since NULL is neither equal nor unequal).
 */
const NO_ASSISTANT_TURN = `provider_kind.is.null,provider_kind.neq.${ASSISTANT_TURN_KIND}`

/**
 * The filter that makes a `jobs` query read completed generations only:
 * completed, with a completion time, no child of another job, and no
 * assistant turn. Takes
 * and returns the PostgREST builder as it is (its `eq`/`not` return the same
 * builder); the type is left open because checking the builder against a
 * structural constraint is deeper than the compiler instantiates.
 */
export function completedGenerations<Q extends object>(query: Q): Q {
  const filterable = query as unknown as CompletedFilterable
  return filterable
    .eq("status", "completed")
    .not("completed_at", "is", null)
    .is(CHILD_COLUMN, null)
    .or(NO_ASSISTANT_TURN) as unknown as Q
}

interface CompletedFilterable {
  eq(column: string, value: string): CompletedFilterable
  not(column: string, operator: string, value: null): CompletedFilterable
  is(column: string, value: null): CompletedFilterable
  or(filters: string): CompletedFilterable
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
 * rows, and the earliest that is no child and no assistant turn is taken.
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
