import { createHash, randomBytes } from "node:crypto"
import { supabase } from "../../../lib/supabase.js"

/**
 * The keys an admin makes for their assistant (migration 872). A key opens the
 * customer numbers over MCP and nothing else: everywhere else it is a key nobody
 * knows. It is made and taken away by an admin signed in to the app, shown once
 * and kept as its hash, and works only while whoever made it is an admin
 * (middleware/require-numbers-key.ts): it goes with the role (migration 872).
 */

export const NUMBERS_KEY_PREFIX = "ndr_num_"
const KEY = /^ndr_num_[0-9a-f]{64}$/
const RANDOM_BYTES = 32
const LAST_LETTERS = 4
/** At once: one for each computer, and one while another is replaced. */
export const MAX_KEYS_EACH = 5
/** A key in use says so this often at most. */
const TOUCH_MS = 5 * 60_000

const hashOf = (key: string): string => createHash("sha256").update(key).digest("hex")

export interface NumbersKey {
  readonly id: string
  /** Whose it is, as an admin of the screen knows them. */
  readonly email: string | null
  readonly mine: boolean
  readonly endsWith: string
  readonly createdAt: string
  readonly lastUsedAt: string | null
}

interface KeyRow {
  readonly id: string
  readonly owner_id: string
  readonly ends_with: string
  readonly created_at: string
  readonly last_used_at: string | null
}

const failed = (what: string, message: string) => new Error(`[assistant] ${what}: ${message}`)

async function emailsOf(ids: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await supabase.from("profiles").select("id, email").in("id", [...ids])
  if (error) throw failed("whose the keys are could not be read", error.message)
  return new Map(((data ?? []) as { id: string; email: string | null }[]).map((p) => [p.id, p.email]))
}

/** Every key there is, the newest first; never the key itself. Any admin may take any of them away. */
export async function listKeys(viewerId: string): Promise<readonly NumbersKey[]> {
  const { data, error } = await supabase.from("numbers_keys").select("id, owner_id, ends_with, created_at, last_used_at").order("created_at", { ascending: false }).limit(100)
  if (error) throw failed("the keys could not be read", error.message)
  const rows = (data ?? []) as KeyRow[]
  const emails = await emailsOf([...new Set(rows.map((r) => r.owner_id))])
  return rows.map((r) => ({
    id: r.id, email: emails.get(r.owner_id) ?? null, mine: r.owner_id === viewerId, endsWith: r.ends_with, createdAt: r.created_at, lastUsedAt: r.last_used_at,
  }))
}

export interface MadeKey {
  readonly id: string
  /** Told here and never again. */
  readonly key: string
}

async function countKeys(ownerId: string): Promise<number> {
  const { count, error } = await supabase.from("numbers_keys").select("id", { count: "exact", head: true }).eq("owner_id", ownerId)
  if (error) throw failed("the keys could not be counted", error.message)
  return count ?? 0
}

/** A new key; null when the admin has as many as one may. */
export async function makeKey(ownerId: string): Promise<MadeKey | null> {
  if ((await countKeys(ownerId)) >= MAX_KEYS_EACH) return null
  const key = `${NUMBERS_KEY_PREFIX}${randomBytes(RANDOM_BYTES).toString("hex")}`
  const { data, error } = await supabase.from("numbers_keys").insert({ owner_id: ownerId, key_hash: hashOf(key), ends_with: key.slice(-LAST_LETTERS) }).select("id").single()
  if (error) throw failed("the key could not be made", error.message)
  const { id } = data as { id: string }
  // Several that were asked for at once may all have found room: one too many is given back before it is told.
  if ((await countKeys(ownerId)) > MAX_KEYS_EACH) {
    await removeKey(id)
    return null
  }
  return { id, key }
}

/** Takes a key away, whoever's it is; false when there is none. It stops at once: it is looked up on every request. */
export async function removeKey(id: string): Promise<boolean> {
  const { data, error } = await supabase.from("numbers_keys").delete().eq("id", id).select("id")
  if (error) throw failed("the key could not be taken away", error.message)
  return (data ?? []).length > 0
}

/** Says that a key was used; that it could not be said stops nobody. */
async function touch(id: string, now: number): Promise<void> {
  const { error } = await supabase.from("numbers_keys").update({ last_used_at: new Date(now).toISOString() }).eq("id", id)
  if (error) console.warn(`[assistant] that a key was used could not be kept: ${error.message}`)
}

export interface KeyOwner {
  /** The key's id. */
  readonly key: string
  readonly owner: string
}

/** Whose a key is; null of anything that is none. */
export async function ownerOfKey(key: string, now: number = Date.now()): Promise<KeyOwner | null> {
  if (!KEY.test(key)) return null
  const { data, error } = await supabase.from("numbers_keys").select("id, owner_id, last_used_at").eq("key_hash", hashOf(key)).maybeSingle()
  if (error) throw failed("the key could not be looked up", error.message)
  const row = data as { id: string; owner_id: string; last_used_at: string | null } | null
  if (!row) return null
  if (row.last_used_at === null || now - Date.parse(row.last_used_at) >= TOUCH_MS) void touch(row.id, now)
  return { key: row.id, owner: row.owner_id }
}
