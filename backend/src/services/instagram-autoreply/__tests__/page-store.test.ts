import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({ updates: [] as Array<Record<string, unknown>> }))
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      update: (row: Record<string, unknown>) => {
        db.updates = [...db.updates, row]
        return { eq: async () => ({ error: null }) }
      },
    }),
  },
}))
vi.mock("../../social/encryption.js", () => ({
  decryptToken: (v: string) => {
    if (v === "broken") throw new Error("bad")
    return `plain:${v}`
  },
  encryptToken: (v: string) => `enc:${v}`,
}))

import { usablePageToken, type LinkedPage } from "../page-store.js"

const NOW = new Date("2026-12-30T12:00:00Z")
const page = (over: Partial<LinkedPage> = {}): LinkedPage => ({
  id: "row", user_id: "u", connection_id: "c", page_id: "1", page_name: "P", instagram_account_id: "ig",
  access_token_encrypted: "cipher", token_expires_at: null, reconnect_needed: false, ...over,
})

beforeEach(() => {
  db.updates = []
})

describe("usablePageToken", () => {
  it("decrypts a Page token that can be used", async () => {
    expect(await usablePageToken(page(), NOW)).toBe("plain:cipher")
    expect(db.updates).toEqual([])
  })

  it("answers null for a Page marked to connect again", async () => {
    expect(await usablePageToken(page({ reconnect_needed: true }), NOW)).toBeNull()
  })

  it("marks an expired or unreadable token to connect again", async () => {
    expect(await usablePageToken(page({ token_expires_at: "2026-12-30T11:00:00Z" }), NOW)).toBeNull()
    expect(await usablePageToken(page({ access_token_encrypted: "broken" }), NOW)).toBeNull()
    expect(db.updates.map((u) => u.reconnect_needed)).toEqual([true, true])
  })
})
