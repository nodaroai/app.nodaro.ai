import { describe, it, expect, vi, beforeEach } from "vitest"
import type { FastifyBaseLogger } from "fastify"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/ee/lib/consent-config.js", () => ({ getConsentConfig: vi.fn() }))
// recordConsentGrant invalidates the balance cache through a lazy import.
vi.mock("@/ee/billing/balance-cache.js", () => ({ invalidateBalanceCache: vi.fn() }))

import { readEmailConsentAnswer, recordCheckboxConsentGrant, recordConsentGrant, recordConsentOptOut, recordMeasurementConsent } from "../consent-record.js"
import { supabase } from "../../../lib/supabase.js"
import { getConsentConfig } from "../consent-config.js"

const USER = "00000000-0000-4000-8000-000000000001"

const warn = vi.fn()
const log = { warn } as unknown as FastifyBaseLogger

/** user_consents answers `upsert`; any other table (the profiles mark) just succeeds. */
function mockTables(upsert: ReturnType<typeof vi.fn>) {
  vi.mocked(supabase.from).mockImplementation(((table: string) =>
    table === "user_consents"
      ? { upsert }
      : { update: () => ({ eq: () => ({ eq: () => Promise.resolve({ error: null }) }) }) }) as never)
}

const NO_COLUMN = { code: "PGRST204", message: "Could not find the 'locale' column of 'user_consents' in the schema cache" }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getConsentConfig).mockResolvedValue({ version: 4 } as never)
})

describe("recordConsentGrant", () => {
  it("records the grant with the language it was given in", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    mockTables(upsert)

    const result = await recordConsentGrant(USER, "studio", "ja", log)

    expect(result).toEqual({ error: null })
    expect(upsert).toHaveBeenCalledTimes(1)
    const [row, options] = upsert.mock.calls[0]
    expect(row).toMatchObject({
      user_id: USER,
      kind: "marketing_email",
      status: "granted",
      consent_version: 4,
      source_app: "studio",
      locale: "ja",
      loops_dirty: true,
      declined_at: null,
      withdrawn_at: null,
    })
    expect(options).toEqual({ onConflict: "user_id,kind" })
  })

  it("writes null — 'not recorded' — when the client did not say", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    mockTables(upsert)

    await recordConsentGrant(USER, null, null, log)

    // The key is present and null: a later grant with no language must not
    // leave an EARLIER consent's language standing as this one's.
    expect(upsert.mock.calls[0][0]).toHaveProperty("locale", null)
  })

  it("a later grant in another language replaces the recorded one", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    mockTables(upsert)

    await recordConsentGrant(USER, "app", "ja", log)
    await recordConsentGrant(USER, "app", "en", log)

    expect(upsert.mock.calls.map(([row]) => row.locale)).toEqual(["ja", "en"])
  })

  it.each([["PGRST204 (schema cache)", NO_COLUMN], ["42703 (undefined column)", { code: "42703", message: 'column "locale" does not exist' }]])(
    "records the grant without the language while the column has not reached this database — %s",
    async (_label, columnError) => {
      const upsert = vi.fn().mockResolvedValueOnce({ error: columnError }).mockResolvedValueOnce({ error: null })
      mockTables(upsert)

      const result = await recordConsentGrant(USER, "studio", "ja", log)

      expect(result).toEqual({ error: null })
      expect(upsert).toHaveBeenCalledTimes(2)
      expect(upsert.mock.calls[0][0]).toHaveProperty("locale", "ja")
      const retried = upsert.mock.calls[1][0]
      expect(retried).not.toHaveProperty("locale")
      expect(retried).toMatchObject({ user_id: USER, status: "granted", source_app: "studio", loops_dirty: true })
      expect(warn).toHaveBeenCalledTimes(1)
    },
  )

  it("does not retry for any other database error", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: { code: "23503", message: "violates foreign key" } })
    mockTables(upsert)

    const result = await recordConsentGrant(USER, "studio", "ja", log)

    expect(result).toEqual({ error: "violates foreign key" })
    expect(upsert).toHaveBeenCalledTimes(1)
  })

  it("returns the retry's error when the write without the language fails too", async () => {
    const upsert = vi
      .fn()
      .mockResolvedValueOnce({ error: NO_COLUMN })
      .mockResolvedValueOnce({ error: { code: "08006", message: "connection lost" } })
    mockTables(upsert)

    expect(await recordConsentGrant(USER, "studio", "ja", log)).toEqual({ error: "connection lost" })
  })
})

describe("recordConsentOptOut", () => {
  it("records a decline with the language it was answered in", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    mockTables(upsert)

    const result = await recordConsentOptOut(USER, "declined", "ko", log)

    expect(result).toEqual({ error: null })
    expect(upsert.mock.calls[0][0]).toMatchObject({
      user_id: USER,
      kind: "marketing_email",
      status: "declined",
      locale: "ko",
      loops_dirty: true,
      declined_at: expect.any(String),
    })
    expect(upsert.mock.calls[0][0]).not.toHaveProperty("withdrawn_at")
  })

  it("records a withdrawal with the language it was answered in", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    mockTables(upsert)

    await recordConsentOptOut(USER, "withdrawn", "he", log)

    expect(upsert.mock.calls[0][0]).toMatchObject({ status: "withdrawn", locale: "he", withdrawn_at: expect.any(String) })
    expect(upsert.mock.calls[0][0]).not.toHaveProperty("declined_at")
  })

  it("leaves the recorded language alone when the client names none", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    mockTables(upsert)

    await recordConsentOptOut(USER, "withdrawn", null, log)

    // No `locale` key at all: an opt-out from an older client must not erase
    // the language the grant it is withdrawing was given in.
    expect(upsert.mock.calls[0][0]).not.toHaveProperty("locale")
  })

  it("writes again without the language while the column has not reached this database", async () => {
    const upsert = vi.fn().mockResolvedValueOnce({ error: NO_COLUMN }).mockResolvedValueOnce({ error: null })
    mockTables(upsert)

    const result = await recordConsentOptOut(USER, "declined", "ko", log)

    expect(result).toEqual({ error: null })
    expect(upsert.mock.calls[1][0]).not.toHaveProperty("locale")
    expect(upsert.mock.calls[1][0]).toMatchObject({ status: "declined", loops_dirty: true })
  })

  it("does not retry an opt-out that named no language — there is nothing to leave out", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: NO_COLUMN })
    mockTables(upsert)

    const result = await recordConsentOptOut(USER, "declined", null, log)

    expect(result.error).toBe(NO_COLUMN.message)
    expect(upsert).toHaveBeenCalledTimes(1)
  })
})

describe("recordMeasurementConsent: the privacy popup's version", () => {
  it("keeps the version of the popup the choice was made in", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    mockTables(upsert)

    const result = await recordMeasurementConsent(USER, true, "tools", "de", log, 2)

    expect(result).toEqual({ error: null })
    expect(upsert.mock.calls[0][0]).toMatchObject({ user_id: USER, kind: "measurement_cookies", status: "granted", consent_version: 2, locale: "de" })
  })

  it("writes null for a choice made anywhere else, so an earlier popup's version never stands for it", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    mockTables(upsert)

    await recordMeasurementConsent(USER, false, "tools", null, log)

    expect(upsert.mock.calls[0][0]).toMatchObject({ kind: "measurement_cookies", status: "withdrawn", consent_version: null })
  })
})

describe("recordConsentGrant: how the grant was given (null for any yes but the sign-in box)", () => {
  it("writes null for any other yes, so an earlier box's account never stands for a later grant", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    mockTables(upsert)

    await recordConsentGrant(USER, "app", "en", log)

    expect(upsert.mock.calls[0][0]).toMatchObject({ grant_source: null, grant_pre_ticked: null })
  })

  it("records the grant without them, keeping the language, while their columns have not reached this database", async () => {
    const missing = { code: "PGRST204", message: "Could not find the 'grant_source' column of 'user_consents' in the schema cache" }
    const upsert = vi.fn().mockResolvedValueOnce({ error: missing }).mockResolvedValueOnce({ error: null })
    mockTables(upsert)

    const result = await recordConsentGrant(USER, "tools", "ja", log)

    expect(result).toEqual({ error: null })
    const retried = upsert.mock.calls[1][0]
    expect(retried).not.toHaveProperty("grant_source")
    expect(retried).not.toHaveProperty("grant_pre_ticked")
    expect(retried).toMatchObject({ status: "granted", locale: "ja", source_app: "tools" })
  })

  it("leaves out every annotation when the database names no column, and stops there", async () => {
    const unnamed = { code: "42703", message: "undefined column" }
    const upsert = vi.fn().mockResolvedValueOnce({ error: unnamed }).mockResolvedValueOnce({ error: unnamed })
    mockTables(upsert)

    const result = await recordConsentGrant(USER, "tools", "ja", log)

    expect(upsert).toHaveBeenCalledTimes(2)
    for (const column of ["locale", "grant_source", "grant_pre_ticked"]) expect(upsert.mock.calls[1][0]).not.toHaveProperty(column)
    expect(result).toEqual({ error: "undefined column" })
  })

  it("does not retry a missing column that is not one of its annotations", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: { code: "42703", message: 'column "consent_version" does not exist' } })
    mockTables(upsert)

    expect((await recordConsentGrant(USER, "tools", "ja", log)).error).toContain("consent_version")
    expect(upsert).toHaveBeenCalledTimes(1)
  })
})

describe("readEmailConsentAnswer", () => {
  function mockRow(data: unknown, error: unknown = null) {
    const maybeSingle = vi.fn().mockResolvedValue({ data, error })
    const eq2 = vi.fn().mockReturnValue({ maybeSingle })
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 })
    const select = vi.fn().mockReturnValue({ eq: eq1 })
    vi.mocked(supabase.from).mockReturnValue({ select } as never)
    return { eq1, eq2 }
  }

  it("is none with no row, or a row never answered", async () => {
    mockRow(null)
    expect(await readEmailConsentAnswer(USER)).toBe("none")
    mockRow({ status: "pending", declined_at: null, withdrawn_at: null })
    expect(await readEmailConsentAnswer(USER)).toBe("none")
  })

  it("is refused after a decline or a withdrawal, whatever came after but a yes", async () => {
    for (const row of [
      { status: "declined", declined_at: "2026-11-01", withdrawn_at: null },
      { status: "withdrawn", declined_at: null, withdrawn_at: "2026-11-01" },
      { status: "stopped", declined_at: null, withdrawn_at: "2026-11-01" },
      { status: "pending", declined_at: "2026-11-01", withdrawn_at: null },
    ]) {
      mockRow(row)
      expect(await readEmailConsentAnswer(USER), JSON.stringify(row)).toBe("refused")
    }
  })

  it("is granted while the latest answer is yes, on the email kind", async () => {
    const { eq1, eq2 } = mockRow({ status: "granted", declined_at: null, withdrawn_at: null })
    expect(await readEmailConsentAnswer(USER)).toBe("granted")
    expect(eq1).toHaveBeenCalledWith("user_id", USER)
    expect(eq2).toHaveBeenCalledWith("kind", "marketing_email")
  })

  it("throws when the row cannot be read", async () => {
    mockRow(null, { message: "db down" })
    await expect(readEmailConsentAnswer(USER)).rejects.toThrow("db down")
  })
})

describe("recordCheckboxConsentGrant: a yes from the sign-in box never overwrites an answer", () => {
  interface Op {
    table: string
    op: string
    values?: Record<string, unknown>
    options?: unknown
    filters: unknown[][]
  }
  let ops: Op[] = []
  let results: Array<{ data?: unknown; error?: unknown }> = []
  const BOX = { source: "sign-in-checkbox" as const, preTicked: false }

  beforeEach(() => {
    ops = []
    results = []
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      const op: Op = { table, op: "", filters: [] }
      ops.push(op)
      const chain: Record<string, unknown> = {
        upsert: (values: Record<string, unknown>, options: unknown) => Object.assign(op, { op: "upsert", values, options }) && chain,
        update: (values: Record<string, unknown>) => Object.assign(op, { op: "update", values }) && chain,
        select: () => {
          if (!op.op) op.op = "select"
          return chain
        },
        eq: (...a: unknown[]) => (op.filters.push(["eq", ...a]), chain),
        not: (...a: unknown[]) => (op.filters.push(["not", ...a]), chain),
        is: (...a: unknown[]) => (op.filters.push(["is", ...a]), chain),
        maybeSingle: () => chain,
        then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
          Promise.resolve({ data: null, error: null, ...(results.shift() ?? {}) }).then(resolve, reject),
      }
      return chain
    }) as never)
  })

  const consentOps = () => ops.filter((o) => o.table === "user_consents" && o.op !== "select")

  it("a first answer is inserted only where there is no row, with how it was given", async () => {
    results.push({ data: [{ user_id: USER }] })
    const out = await recordCheckboxConsentGrant(USER, "tools", "en", BOX, log)
    expect(out).toEqual({ error: null, outcome: "recorded" })
    const [insert] = consentOps()
    expect(insert.op).toBe("upsert")
    expect(insert.options).toEqual({ onConflict: "user_id,kind", ignoreDuplicates: true })
    expect(insert.values).toMatchObject({ user_id: USER, kind: "marketing_email", status: "granted", grant_source: "sign-in-checkbox", grant_pre_ticked: false, locale: "en" })
    // The extension's consent-pending mark is cleared, as for any recorded yes.
    expect(ops.some((o) => o.table === "profiles" && o.op === "update")).toBe(true)
  })

  it("an existing row is written only while it holds no answer, in the same statement as the check", async () => {
    results.push({ data: [] }, { data: [{ user_id: USER }] })
    const out = await recordCheckboxConsentGrant(USER, "tools", "en", BOX, log)
    expect(out.outcome).toBe("recorded")
    const update = consentOps()[1]
    expect(update.op).toBe("update")
    expect(update.filters).toEqual([
      ["eq", "user_id", USER],
      ["eq", "kind", "marketing_email"],
      ["not", "status", "in", "(declined,withdrawn,granted)"],
      ["is", "declined_at", null],
      ["is", "withdrawn_at", null],
    ])
  })

  it("a decline or a withdrawal on record when it writes wins: nothing recorded", async () => {
    results.push({ data: [] }, { data: [] }, { data: { status: "declined", declined_at: "2026-11-30", withdrawn_at: null } })
    const out = await recordCheckboxConsentGrant(USER, "tools", "en", BOX, log)
    expect(out).toEqual({ error: null, outcome: "refused" })
    expect(ops.some((o) => o.table === "profiles")).toBe(false)
  })

  it("a yes already on record is kept as it was recorded", async () => {
    results.push({ data: [] }, { data: [] }, { data: { status: "granted", declined_at: null, withdrawn_at: null } })
    expect((await recordCheckboxConsentGrant(USER, "tools", "en", BOX, log)).outcome).toBe("kept")
  })

  it("writes without the columns that have not reached this database", async () => {
    const missing = { code: "PGRST204", message: "Could not find the 'grant_source' column of 'user_consents' in the schema cache" }
    results.push({ error: missing }, { data: [{ user_id: USER }] })
    expect((await recordCheckboxConsentGrant(USER, "tools", "en", BOX, log)).outcome).toBe("recorded")
    const retried = consentOps()[1]
    expect(retried.values).not.toHaveProperty("grant_source")
    expect(retried.values).toMatchObject({ status: "granted", locale: "en" })
  })

  it("returns the error and records nothing when the write fails", async () => {
    results.push({ error: { code: "08006", message: "connection lost" } })
    expect(await recordCheckboxConsentGrant(USER, "tools", "en", BOX, log)).toEqual({ error: "connection lost", outcome: null })
  })
})
