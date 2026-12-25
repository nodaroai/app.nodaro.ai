import { createHash } from "node:crypto"
import { supabase } from "./supabase.js"

/** Minimum length of a client-supplied Idempotency-Key. Below this we reject
 *  the header and fall back to fingerprint — short keys (empty string, "x")
 *  would collide across unrelated requests from buggy clients. 8 chars is
 *  enough to accommodate truncated UUID prefixes while excluding obvious
 *  garbage.
 *
 *  Lives here (not in middleware/credit-guard.ts) so routes that parse the
 *  header directly — workflow-execution.ts, future routes — can import it
 *  without inverting the natural middleware→routes dependency direction. */
export const MIN_IDEMPOTENCY_KEY_LENGTH = 8

/**
 * SHA-256 over the route key + stable-stringified body. The stable
 * stringifier sorts object keys recursively so two POSTs that JSON-encode
 * differently (e.g., `{a:1,b:2}` vs `{b:2,a:1}`) collide.
 *
 * `routeKey` is typically `req.url` so different endpoints with identical
 * bodies don't collide. Returns the hex digest (64 chars).
 */
export function computeFingerprint(routeKey: string, body: unknown): string {
  return createHash("sha256")
    .update(routeKey)
    .update(":")
    .update(stableStringify(body))
    .digest("hex")
}

/**
 * The job this caller already started under an Idempotency-Key, at any age:
 * what a repeat of that request is answered with (`creditGuard`). Null when
 * there is none.
 *
 * A key names its job for as long as the job keeps it: the unique index on
 * `(user_id, idempotency_key)` (migration 163) answers a repeat at the insert
 * too, and is what makes that race-proof. This read only comes first, ahead of
 * the checks whose answer the first request may itself have changed (the
 * balance it holds, a cap it used up), so a repeat is never refused by them.
 *
 * `input_data` comes along so a replay answers what the STORED job was granted
 * (a deferred settlement).
 *
 * Best effort: a read that fails is null, and the request goes on to the
 * insert.
 */
export async function findStartedJob(userId: string, key: string): Promise<{ id: string; input_data?: unknown } | null> {
  try {
    const { data } = await supabase
      .from("jobs")
      .select("id, input_data")
      .eq("user_id", userId)
      .eq("idempotency_key", key)
      .limit(1)
      .maybeSingle()
    return (data as { id: string; input_data?: unknown } | null) ?? null
  } catch {
    return null
  }
}

/** A job under an idempotency key, as a keyed route judges it: whose kind of job it is, and its run's type. */
export interface KeyedJob {
  readonly id: string
  readonly provider: string | null
  /** The run's type: what its input records (`input_data.type`), else its `job_type`. */
  readonly jobType: string | null
}

/** The columns {@link keyedJobOf} reads (a PostgREST select list). */
export const KEYED_JOB_COLUMNS = "id, provider, job_type, run_type:input_data->>type"

const named = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null)

/** A row selected with {@link KEYED_JOB_COLUMNS}, as a {@link KeyedJob}. */
export function keyedJobOf(row: { readonly id: string } & Readonly<Record<string, unknown>>): KeyedJob {
  return { id: row.id, provider: named(row.provider), jobType: named(row.run_type) ?? named(row.job_type) }
}

/**
 * The caller's job under this idempotency key, at any age, with its kind and
 * run type (null when there is none or the read fails). For a route whose own
 * checks come before the credit guard's answer to a repeat
 * ({@link findStartedJob}), or that answers a key used for another kind of job
 * differently.
 */
export async function findJobByIdempotencyKey(
  userId: string,
  key: string,
  /** Only a job of this provider answers (a key reused on another kind of job does not). */
  opts?: { readonly provider?: string },
): Promise<KeyedJob | null> {
  try {
    let query = supabase
      .from("jobs")
      .select(KEYED_JOB_COLUMNS)
      .eq("user_id", userId)
      .eq("idempotency_key", key)
    if (opts?.provider) query = query.eq("provider", opts.provider)
    const { data } = await query.limit(1).maybeSingle()
    const row = data as ({ id: string } & Record<string, unknown>) | null
    return row ? keyedJobOf(row) : null
  } catch {
    return null
  }
}

/** A job found under one of several idempotency keys. */
export interface KeyedJobRow {
  readonly id: string
  readonly status: string | null
  readonly credits: number | null
  readonly input_data: Record<string, unknown> | null
}

/**
 * The caller's jobs under any of `keys`, at any age, by key — the batch twin
 * of {@link findJobByIdempotencyKey} (a batch keys its jobs `K:0..n-1`, so the
 * guard's lookup of the bare `K` never finds them). Null when the read fails.
 */
export async function findJobsByIdempotencyKeys(
  userId: string,
  keys: readonly string[],
): Promise<Map<string, KeyedJobRow> | null> {
  if (keys.length === 0) return new Map()
  try {
    const { data, error } = await supabase
      .from("jobs")
      .select("id, status, credits, input_data, idempotency_key")
      .eq("user_id", userId)
      .in("idempotency_key", [...keys])
    if (error) return null
    const found = new Map<string, KeyedJobRow>()
    for (const row of (data ?? []) as Array<KeyedJobRow & { idempotency_key: string | null }>) {
      if (!row.idempotency_key) continue
      found.set(row.idempotency_key, {
        id: row.id,
        status: row.status ?? null,
        credits: typeof row.credits === "number" ? row.credits : null,
        input_data: row.input_data ?? null,
      })
    }
    return found
  } catch {
    return null
  }
}

/** Stable JSON stringification: object keys sorted recursively so different
 *  serialization orders produce identical output. Mirrors `safe-stable-
 *  stringify` for our purposes without pulling in a dependency. */
function stableStringify(value: unknown): string {
  if (value === undefined) return "null"
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) {
    return "[" + value.map(stableStringify).join(",") + "]"
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return (
    "{" +
    keys.map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k])).join(",") +
    "}"
  )
}
