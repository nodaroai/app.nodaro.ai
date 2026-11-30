import { supabase } from "../../lib/supabase.js"
import type { CopyState, CopyStateStore } from "./warehouse/copy.js"
import { STRIPE_KINDS, type PullDeps, type PullState, type StripeKind } from "./stripe/pull.js"

/**
 * What the nightly run remembers between nights (`analytics_sync_state`,
 * migration 869): per table, whether its whole history was once read, when it
 * was last read and how that went. Forgetting what was copied or pulled costs one
 * full read. What is remembered of the days (`days:counted`) is not to be
 * forgotten: they would all be counted again, the old ones without what of them
 * was deleted.
 */

interface SyncRow {
  readonly name: string
  readonly shape: string | null
  readonly full_at: string | null
  readonly last_at: string | null
  readonly refused_rows: number | null
}

async function readStates(prefix: string): Promise<readonly SyncRow[]> {
  const { data, error } = await supabase.from("analytics_sync_state").select("name, shape, full_at, last_at, refused_rows").like("name", `${prefix}:%`)
  if (error) throw new Error(`[analytics] what was read before could not be read: ${error.message}`)
  return (data ?? []) as SyncRow[]
}

interface SyncNote {
  readonly name: string
  readonly ok: boolean
  readonly full: boolean
  readonly rows: number
  readonly shape?: string
  readonly problem?: string
  /** When the read began: what was written since is read by the next. Now, where it is not said. */
  readonly began?: number
  /** It was refused, and had read this many rows. */
  readonly refusedRows?: number
}

async function saveState(note: SyncNote, now: () => number): Promise<void> {
  const at = new Date(now()).toISOString()
  const { error } = await supabase.from("analytics_sync_state").upsert(
    {
      name: note.name,
      ...(note.ok ? { last_at: note.began === undefined ? at : new Date(note.began).toISOString(), last_rows: note.rows } : {}),
      refused_rows: note.refusedRows ?? null,
      ...(note.ok && note.full ? { full_at: at, ...(note.shape ? { shape: note.shape } : {}) } : {}),
      problem: note.problem?.slice(0, 500) ?? null,
      updated_at: at,
    },
    { onConflict: "name" },
  )
  if (error) throw new Error(`[analytics] how ${note.name} went could not be saved: ${error.message}`)
}

export function warehouseState(now: () => number = Date.now): CopyStateStore {
  return {
    read: async () => {
      const rows = await readStates("warehouse")
      return new Map(
        rows.map((r): [string, CopyState] => {
          const table = r.name.slice("warehouse:".length)
          return [table, { table, backfilledShape: r.shape, lastAt: r.last_at, refusedRows: r.refused_rows }]
        }),
      )
    },
    save: (result, shape, full) =>
      saveState(
        {
          name: `warehouse:${result.table}`, ok: result.status === "ok", full, rows: result.read, shape, began: result.startedAt,
          ...(result.problem ? { problem: result.problem } : {}), ...(result.refusedRows === undefined ? {} : { refusedRows: result.refusedRows }),
        },
        now,
      ),
  }
}

export function stripeState(now: () => number = Date.now): PullDeps["state"] {
  return {
    read: async () => {
      const rows = new Map((await readStates("stripe")).map((r) => [r.name, r]))
      return new Map(
        STRIPE_KINDS.map((kind): [StripeKind, PullState] => {
          const row = rows.get(`stripe:${kind}`)
          return [kind, { full: (row?.full_at ?? null) !== null, lastAt: row?.last_at ?? null }]
        }),
      )
    },
    save: (result) =>
      saveState({ name: `stripe:${result.kind}`, ok: result.status === "ok", full: result.full, rows: result.rows, began: result.startedAt, ...(result.problem ? { problem: result.problem } : {}) }, now),
  }
}

/** The tables the warehouse once had whole. */
export async function wholeWarehouseTables(): Promise<ReadonlySet<string>> {
  const rows = await readStates("warehouse")
  return new Set(rows.filter((r) => r.full_at !== null).map((r) => r.name.slice("warehouse:".length)))
}

/** How many accounts there are now of those that were there at a moment. */
export async function countAccountsFrom(moment: string): Promise<number> {
  const { count, error } = await supabase.from("profiles").select("id", { count: "exact", head: true }).lt("created_at", moment)
  if (error) throw new Error(`[analytics] the accounts could not be counted: ${error.message}`)
  return count ?? 0
}

/** Until when each kind of the payment account was read; null of one that was not once read whole. */
async function kindsReadAt(): Promise<ReadonlyMap<StripeKind, number | null>> {
  const states = await stripeState().read()
  return new Map(
    STRIPE_KINDS.map((kind): [StripeKind, number | null] => {
      const s = states.get(kind)
      return [kind, s?.full === true && s.lastAt !== null ? Date.parse(s.lastAt) : null]
    }),
  )
}

/** Until when the payment account was read: the kind that was read longest ago says. Null until every kind was once read whole: nobody's money can be told before. */
export async function moneyReadAt(): Promise<number | null> {
  const read = [...(await kindsReadAt()).values()]
  return read.some((at) => at === null) ? null : Math.min(...read.map((at) => at ?? 0))
}

/** Until when some kinds of it were: the one that was read longest ago says. Null until each was once read whole. */
export async function kindReadAt(...kinds: readonly StripeKind[]): Promise<number | null> {
  const read = await kindsReadAt()
  const at = kinds.map((kind) => read.get(kind) ?? null)
  return at.some((a) => a === null) ? null : Math.min(...at.map((a) => a ?? 0))
}

export interface DaysState {
  /** Every day was once counted from the beginning. */
  readonly full: boolean
  /** Until then: the day the count got to. */
  readonly countedTo: string | null
  /** The day they were counted last; null when they never were. */
  readonly countedOn: string | null
}

/** How far the days were once counted from the beginning (facts/refresh.ts). */
export function daysState(now: () => number = Date.now) {
  const name = "days:counted"
  return {
    read: async (): Promise<DaysState> => {
      const row = (await readStates("days")).find((r) => r.name === name)
      return { full: (row?.full_at ?? null) !== null, countedTo: row?.shape ?? null, countedOn: row?.last_at?.slice(0, 10) ?? null }
    },
    /** Days are counted here: from now on what is deleted, and of which run a step is, is kept for them (migration 870). Not told twice. */
    begin: async (): Promise<void> => {
      const { error } = await supabase.from("analytics_sync_state").upsert({ name, updated_at: new Date(now()).toISOString() }, { onConflict: "name", ignoreDuplicates: true })
      if (error) throw new Error(`[analytics] that days are counted here could not be said: ${error.message}`)
    },
    /** A first count got to a day. */
    note: async (to: string): Promise<void> => {
      const { error } = await supabase.from("analytics_sync_state").upsert({ name, shape: to, updated_at: new Date(now()).toISOString() }, { onConflict: "name" })
      if (error) throw new Error(`[analytics] how far the days were counted could not be saved: ${error.message}`)
    },
    save: (rows: number, full: boolean): Promise<void> => saveState({ name, ok: true, full, rows }, now),
  }
}

/** Writes rows keyed by their id, replacing the ones already there. */
export async function upsertById(table: string, rows: readonly Readonly<Record<string, unknown>>[]): Promise<void> {
  if (rows.length === 0) return
  const { error } = await supabase.from(table).upsert([...rows], { onConflict: "id" })
  if (error) throw new Error(`[analytics] ${table} could not be written: ${error.message}`)
}
