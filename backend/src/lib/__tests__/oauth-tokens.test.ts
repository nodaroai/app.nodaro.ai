import { describe, it, expect, vi, beforeEach } from "vitest"
import { createHash } from "node:crypto"

// The two Supabase calls minting makes, recorded so the test can assert what
// was written rather than only what came back.
const calls = vi.hoisted(() => ({
  upsert: [] as unknown[][],
  insert: [] as unknown[],
  upsertResult: { data: { id: "auth-1" } as { id: string } | null, error: null as unknown },
  insertResult: { error: null as unknown },
  /** Answers for the next inserts, in order; once used up, `insertResult`. */
  insertResults: [] as Array<{ error: unknown }>,
}))

vi.mock("../supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table === "developer_app_authorizations") {
        return {
          upsert: (...args: unknown[]) => {
            calls.upsert.push(args)
            return { select: () => ({ single: async () => calls.upsertResult }) }
          },
        }
      }
      if (table === "developer_app_tokens") {
        return {
          insert: async (row: unknown) => {
            calls.insert.push(row)
            return calls.insertResults.shift() ?? calls.insertResult
          },
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
  },
}))

import { ACCESS_TOKEN_TTL_DAYS, CONSENT_GRANT_TYPE, hashToken, mintAppAccessToken } from "../oauth-tokens.js"

const INPUT = { appId: "dapp-1", userId: "user-1", scopes: ["jobs:read", "assets:read"] }

beforeEach(() => {
  calls.upsert.length = 0
  calls.insert.length = 0
  calls.upsertResult = { data: { id: "auth-1" }, error: null }
  calls.insertResult = { error: null }
  calls.insertResults.length = 0
})

/**
 * How the database refuses the consent mark while it still has migration
 * 651's check (supabase/tests/developer-app-tokens-consent-mark.behavior.sql
 * proves the SQLSTATE and the quoted constraint name). Its details carry the
 * refused row, the token's hash included.
 */
const refusedBy = (constraint: string, row: Record<string, string>) => ({
  error: {
    code: "23514",
    message: `new row for relation "developer_app_tokens" violates check constraint "${constraint}"`,
    details: `Failing row contains (${row.authorization_id}, ${row.token_hash}, ${row.token_prefix}, authorization_code).`,
  },
})

describe("mintAppAccessToken", () => {
  it("revives the app↔user authorization and stores only the token's hash", async () => {
    const result = await mintAppAccessToken(INPUT)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.accessToken).toMatch(/^ndr_app_[0-9a-f]{64}$/)
    expect(result.tokenType).toBe("Bearer")
    expect(result.scope).toBe("jobs:read assets:read")
    expect(result.expiresIn).toBe(ACCESS_TOKEN_TTL_DAYS * 24 * 60 * 60)

    expect(calls.upsert).toHaveLength(1)
    expect(calls.upsert[0]?.[0]).toEqual({
      app_id: "dapp-1",
      user_id: "user-1",
      scopes_granted: ["jobs:read", "assets:read"],
      revoked_at: null,
    })
    expect(calls.upsert[0]?.[1]).toEqual({ onConflict: "app_id,user_id" })

    expect(calls.insert).toHaveLength(1)
    const row = calls.insert[0] as Record<string, string>
    expect(row.authorization_id).toBe("auth-1")
    expect(row.token_hash).toBe(createHash("sha256").update(result.accessToken).digest("hex"))
    expect(row.token_hash).toBe(hashToken(result.accessToken))
    expect(row.token_prefix).toBe(`${result.accessToken.slice(0, 12)}...`)
    expect(row.grant_type).toBe("authorization_code")
    expect(CONSENT_GRANT_TYPE).toBe("authorization_code")
    expect(JSON.stringify(row)).not.toContain(result.accessToken)
    const expiresAt = Date.parse(row.expires_at)
    expect(expiresAt - Date.now()).toBeGreaterThan((ACCESS_TOKEN_TTL_DAYS - 1) * 24 * 60 * 60 * 1000)
  })

  it("reports the authorization failing without touching the token table", async () => {
    calls.upsertResult = { data: null, error: { message: "boom" } }
    await expect(mintAppAccessToken(INPUT)).resolves.toEqual({ ok: false, failed: "authorization" })
    expect(calls.insert).toHaveLength(0)
  })

  it("reports the token insert failing", async () => {
    calls.insertResult = { error: { message: "boom" } }
    await expect(mintAppAccessToken(INPUT)).resolves.toEqual({ ok: false, failed: "token" })
  })

  describe("while the database still has migration 651's check (staging, until the production release)", () => {
    it("writes the token without a grant type when 651's check refuses the mark: the same row, once more", async () => {
      calls.insertResults.push(refusedBy("developer_app_tokens_grant_type_check", { authorization_id: "auth-1", token_hash: "hash-in-details", token_prefix: "ndr_app_abcd..." }))
      const consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
      try {
        const result = await mintAppAccessToken(INPUT)
        expect(result).toMatchObject({ ok: true, scope: "jobs:read assets:read" })
        const insert = calls.insert as Record<string, string>[]
        expect(insert).toHaveLength(2)
        expect(insert[0]!.grant_type).toBe("authorization_code")
        const { grant_type: _marked, ...unmarked } = insert[0]!
        expect(insert[1]).toEqual(unmarked)
        expect("grant_type" in insert[1]!).toBe(false)
        if (result.ok) expect(insert[1]!.token_hash).toBe(hashToken(result.accessToken))
        // Nothing of the refusal is logged: its details hold the token's hash and prefix.
        for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled()
      } finally {
        for (const spy of consoleSpies) spy.mockRestore()
      }
    })

    it("any other error is not that refusal: no second insert, and the mint fails without the error", async () => {
      const others: Array<{ error: Record<string, unknown> }> = [
        refusedBy("developer_app_tokens_grant_type_known", { authorization_id: "auth-1", token_hash: "h", token_prefix: "p" }),
        refusedBy("some_other_check", { authorization_id: "auth-1", token_hash: "h", token_prefix: "p" }),
        { error: { code: "23514", message: "violates check constraint developer_app_tokens_grant_type_check" } }, // not the quoted name
        { error: { code: "23505", message: 'duplicate key value violates unique constraint "developer_app_tokens_grant_type_check"' } },
        { error: { code: "PGRST204", message: "Could not find the 'grant_type' column of 'developer_app_tokens' in the schema cache" } },
        { error: { code: "42703", message: 'column "grant_type" of relation "developer_app_tokens" does not exist' } },
        { error: { message: "boom" } },
      ]
      for (const other of others) {
        calls.insert.length = 0
        calls.insertResults.push(other)
        await expect(mintAppAccessToken(INPUT), JSON.stringify(other)).resolves.toEqual({ ok: false, failed: "token" })
        expect(calls.insert, JSON.stringify(other)).toHaveLength(1)
      }
    })

    it("the fallback's own failure fails the mint", async () => {
      calls.insertResults.push(
        refusedBy("developer_app_tokens_grant_type_check", { authorization_id: "auth-1", token_hash: "h", token_prefix: "p" }),
        { error: { code: "08006", message: "connection failure" } },
      )
      await expect(mintAppAccessToken(INPUT)).resolves.toEqual({ ok: false, failed: "token" })
      expect(calls.insert).toHaveLength(2)
    })
  })

  it("mints a different token every time", async () => {
    const a = await mintAppAccessToken(INPUT)
    const b = await mintAppAccessToken(INPUT)
    expect(a.ok && b.ok && a.accessToken !== b.accessToken).toBe(true)
  })
})
