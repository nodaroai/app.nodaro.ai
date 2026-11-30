import { createHash } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"

interface Row { id: string; owner_id: string; key_hash: string; ends_with: string; created_at: string; last_used_at: string | null }

const h = vi.hoisted(() => ({ rows: [] as Row[], profiles: [] as { id: string; email: string | null }[], error: null as { message: string } | null, selected: [] as string[] }))

vi.mock("@/lib/supabase.js", () => {
  const table = (name: string) => {
    let filter: (r: Record<string, unknown>) => boolean = () => true
    let change: Partial<Row> | null = null
    let deleting = false
    let inserting: Partial<Row> | null = null
    let counting = false
    const all = () => (name === "numbers_keys" ? h.rows : h.profiles) as unknown as Record<string, unknown>[]
    const done = () => {
      if (h.error) return { data: null, count: null, error: h.error }
      const found = all().filter(filter)
      if (change) for (const r of found) Object.assign(r, change)
      if (deleting) h.rows = h.rows.filter((r) => !found.includes(r as unknown as Record<string, unknown>))
      if (inserting) {
        const row = { id: `k${h.rows.length + 1}`, created_at: "2026-11-29T10:00:00Z", last_used_at: null, ...inserting } as Row
        h.rows = [...h.rows, row]
        return { data: row, count: null, error: null }
      }
      return { data: counting ? null : found, count: found.length, error: null }
    }
    const chain: Record<string, unknown> = {
      select: (columns: string, options?: { count?: string }) => { h.selected.push(columns); counting = options?.count !== undefined; return chain },
      eq: (column: string, value: unknown) => { const was = filter; filter = (r) => was(r) && r[column] === value; return chain },
      in: (column: string, values: unknown[]) => { filter = (r) => values.includes(r[column]); return chain },
      order: () => chain,
      limit: () => chain,
      update: (over: Partial<Row>) => { change = over; return chain },
      delete: () => { deleting = true; return chain },
      insert: (row: Partial<Row>) => { inserting = row; return chain },
      single: async () => done(),
      maybeSingle: async () => { const { data, error } = done(); return { data: Array.isArray(data) ? (data[0] ?? null) : data, error } },
      then: (resolve: (v: unknown) => unknown) => resolve(done()),
    }
    return chain
  }
  return { supabase: { from: table } }
})

const { listKeys, makeKey, MAX_KEYS_EACH, NUMBERS_KEY_PREFIX, ownerOfKey, removeKey } = await import("../keys.js")

beforeEach(() => {
  h.rows = []
  h.profiles = [{ id: "admin-1", email: "one@example.com" }, { id: "admin-2", email: "two@example.com" }]
  h.error = null
  h.selected = []
})

describe("a numbers key", () => {
  it("is told once and kept as its hash", async () => {
    const made = (await makeKey("admin-1"))!
    expect(made.key).toMatch(/^ndr_num_[0-9a-f]{64}$/)
    expect(made.key.startsWith(NUMBERS_KEY_PREFIX)).toBe(true)
    expect(h.rows[0]).toMatchObject({ owner_id: "admin-1", key_hash: createHash("sha256").update(made.key).digest("hex"), ends_with: made.key.slice(-4) })
    expect(JSON.stringify(h.rows)).not.toContain(made.key)
    expect((await makeKey("admin-1"))!.key).not.toBe(made.key)
  })

  it("is its owner's, and nobody's when it is anything else", async () => {
    const { key } = (await makeKey("admin-1"))!
    expect(await ownerOfKey(key)).toEqual({ key: "k1", owner: "admin-1" })
    const asked = h.selected.length
    for (const other of ["", "ndr_num_", "ndr_abc", `${key}0`, key.toUpperCase(), key.slice(0, -1), `x${key}`, "eyJhbGciOi"]) expect(await ownerOfKey(other), other).toBeNull()
    // Nothing is looked up that cannot be one.
    expect(h.selected.length).toBe(asked)
    expect(await ownerOfKey(`ndr_num_${"0".repeat(64)}`)).toBeNull()
  })

  it("says when it was used, every few minutes at most, and works when that cannot be said", async () => {
    const { key } = (await makeKey("admin-1"))!
    const now = Date.parse("2026-11-29T12:00:00Z")
    await ownerOfKey(key, now)
    expect(h.rows[0]!.last_used_at).toBe("2026-11-29T12:00:00.000Z")
    await ownerOfKey(key, now + 60_000)
    expect(h.rows[0]!.last_used_at).toBe("2026-11-29T12:00:00.000Z")
    await ownerOfKey(key, now + 6 * 60_000)
    expect(h.rows[0]!.last_used_at).toBe("2026-11-29T12:06:00.000Z")
  })

  it("stops at once when it is taken away", async () => {
    const { id, key } = (await makeKey("admin-1"))!
    expect(await removeKey(id)).toBe(true)
    expect(await ownerOfKey(key)).toBeNull()
    expect(await removeKey(id)).toBe(false)
  })

  it("is one of a few each", async () => {
    for (let i = 0; i < MAX_KEYS_EACH; i++) expect(await makeKey("admin-1")).not.toBeNull()
    expect(await makeKey("admin-1")).toBeNull()
    expect(await makeKey("admin-2")).not.toBeNull()
  })

  it("is one of a few each also when several are asked for at once: who comes after the last place gives theirs back", async () => {
    for (let i = 1; i < MAX_KEYS_EACH; i++) await makeKey("admin-1")
    const both = await Promise.all([makeKey("admin-1"), makeKey("admin-1"), makeKey("admin-1")])
    expect(both.filter((k) => k !== null).length).toBeLessThanOrEqual(1)
    expect(h.rows.length).toBeLessThanOrEqual(MAX_KEYS_EACH)
    for (const made of both) if (made) expect(await ownerOfKey(made.key)).not.toBeNull()
  })

  it("is listed for every admin, by its last letters and never itself", async () => {
    const { key } = (await makeKey("admin-1"))!
    await makeKey("gone")
    h.selected = []
    const keys = await listKeys("admin-1")
    expect(keys).toEqual([
      { id: "k1", email: "one@example.com", mine: true, endsWith: key.slice(-4), createdAt: "2026-11-29T10:00:00Z", lastUsedAt: null },
      { id: "k2", email: null, mine: false, endsWith: expect.stringMatching(/^[0-9a-f]{4}$/), createdAt: "2026-11-29T10:00:00Z", lastUsedAt: null },
    ])
    expect(h.selected.join(" ")).not.toContain("key_hash")
  })

  it("is none while the database cannot say", async () => {
    const { key } = (await makeKey("admin-1"))!
    h.error = { message: "relation numbers_keys" }
    await expect(ownerOfKey(key)).rejects.toThrow(/could not be looked up/)
    await expect(makeKey("admin-1")).rejects.toThrow(/could not be counted/)
    await expect(listKeys("admin-1")).rejects.toThrow(/could not be read/)
    await expect(removeKey("k1")).rejects.toThrow(/could not be taken away/)
  })
})
