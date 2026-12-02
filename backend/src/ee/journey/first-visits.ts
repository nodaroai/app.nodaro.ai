import { supabase } from "../../lib/supabase.js"
import { isMissingTableError } from "../../lib/postgrest-errors.js"

/**
 * Where accounts first came from, for a list that names many of them
 * (Admin > Payment checks shows it beside every buyer): the country, the
 * device, the channel and the source of each account's first tracked visit.
 * The whole journey of one account is the journey route's
 * (`GET /v1/admin/users/:id/journey`).
 */

export interface FirstVisit {
  /** Two letters (ISO 3166), as the edge read it from the visitor's address; null when unknown. */
  readonly country: string | null
  readonly device: string | null
  readonly channel: string
  readonly source: string | null
}

/** The accounts read at most: the first ones asked for. */
export const MAX_FIRST_VISITS = 200
/** Reads in flight together. */
const AT_ONCE = 8

const COLUMNS = "country, device, channel, source"

class NoVisitsTable extends Error {}

async function firstVisitOf(userId: string): Promise<FirstVisit | null> {
  const { data, error } = await supabase
    .from("visitor_sessions")
    .select(COLUMNS)
    .eq("user_id", userId)
    .order("started_at", { ascending: true })
    .limit(1)
  if (error) {
    if (isMissingTableError(error)) throw new NoVisitsTable()
    throw new Error(error.message)
  }
  const row = (data ?? [])[0] as Partial<FirstVisit> | undefined
  if (!row || typeof row.channel !== "string") return null
  return { country: row.country ?? null, device: row.device ?? null, channel: row.channel, source: row.source ?? null }
}

/**
 * The first tracked visit of each account asked for, by account; an account
 * with none is left out, and so is every account past the first
 * `MAX_FIRST_VISITS`. One read per account, on the (user_id, started_at)
 * index: one read of every visit of many accounts could be cut by the API's
 * row cap before an account's first visit. An empty map before the visits
 * table exists; THROWS when a read fails.
 */
export async function firstVisitsOf(userIds: readonly string[]): Promise<Map<string, FirstVisit>> {
  const ids = [...new Set(userIds)].slice(0, MAX_FIRST_VISITS)
  const found = new Map<string, FirstVisit>()
  try {
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      const wave = ids.slice(i, i + AT_ONCE)
      const visits = await Promise.all(wave.map(firstVisitOf))
      wave.forEach((id, j) => {
        const visit = visits[j]
        if (visit) found.set(id, visit)
      })
    }
  } catch (err) {
    if (err instanceof NoVisitsTable) return new Map()
    throw err
  }
  return found
}
