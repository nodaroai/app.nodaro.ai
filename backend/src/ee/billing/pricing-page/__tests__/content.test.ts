/**
 * The pricing page's saved content (pricing-page/content.ts): one row, read
 * back as the defaults when it is missing or does not read, saved with who
 * saved it, and never refused for what it says.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  readError: null as { message: string; code?: string } | null,
  upserts: [] as Array<{ value: Record<string, unknown>; options: unknown }>,
  writeError: null as { message: string; code?: string } | null,
  changes: [] as Array<Record<string, unknown>>,
  reads: 0,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      for (const name of ["select", "eq", "order"]) chain[name] = () => chain
      chain.maybeSingle = async () => {
        h.reads += 1
        return { data: h.row, error: h.readError }
      }
      chain.limit = async () => ({ data: table === "pricing_page_content_changes" ? h.changes : [], error: h.readError })
      chain.upsert = (value: Record<string, unknown>, options: unknown) => {
        h.upserts.push({ value, options })
        return {
          select: () => ({
            single: async () => (h.writeError ? { data: null, error: h.writeError } : { data: { content: value.content, updated_at: value.updated_at, updated_by: value.updated_by }, error: null }),
          }),
        }
      }
      return chain
    },
  },
}))

const content = await import("../content.js")
const { getRuntimeEnv } = await import("@/lib/runtime-env.js")
const { DEFAULT_PRICING_PAGE_CONTENT, contentOf, forgetPricingPageContent, pricingPageContentSchema, readPricingPageChanges, readPricingPageContent, savePricingPageContent, CONTENT_CACHE_MS } = content

const SAVED = {
  rows: [{ key: "r1", modelId: "seedance-2", priceId: "seedance-2:8s:720p", shown: true, name: "", note: "with sound", names: { he: "סידאנס" }, notes: {} }],
  tableHidden: ["veo3"],
  recommendedPlanId: "pro",
  struck: { plans: { pro: { monthly: "69", yearly: "", label: { en: "Launch price" } } }, packs: {} },
  start: { makes: "video" as const, images: 50, videos: 5 },
}

beforeEach(() => {
  h.row = null
  h.readError = null
  h.upserts = []
  h.writeError = null
  h.changes = []
  h.reads = 0
  forgetPricingPageContent()
})

describe("the content's shape", () => {
  it("takes the defaults: no rows, Pro recommended, videos 5 a month", () => {
    expect(pricingPageContentSchema.parse(DEFAULT_PRICING_PAGE_CONTENT)).toEqual(DEFAULT_PRICING_PAGE_CONTENT)
    expect(DEFAULT_PRICING_PAGE_CONTENT).toMatchObject({ rows: [], recommendedPlanId: "pro", start: { makes: "video", videos: 5 } })
  })

  it("keeps a struck price as typed, whatever it says: it is never refused for its value", () => {
    const typed = { ...SAVED, struck: { plans: { pro: { monthly: "abc", yearly: "1", label: {} } }, packs: { "topup-10": { price: "-3", label: {} } } } }
    expect(pricingPageContentSchema.safeParse(typed).success).toBe(true)
  })

  it("reads a stored value that does not read as the defaults", () => {
    expect(contentOf({ rows: "nope" })).toBe(DEFAULT_PRICING_PAGE_CONTENT)
    expect(contentOf(null)).toBe(DEFAULT_PRICING_PAGE_CONTENT)
    expect(contentOf(SAVED)).toEqual(SAVED)
  })
})

describe("readPricingPageContent", () => {
  it("reads the defaults with no saved row, and the saved row with who saved it", async () => {
    expect(await readPricingPageContent(0)).toEqual({ content: DEFAULT_PRICING_PAGE_CONTENT, saved: null })
    forgetPricingPageContent()
    h.row = { content: SAVED, updated_at: "2026-12-05T10:42:00Z", updated_by: "u1" }
    expect(await readPricingPageContent(0)).toEqual({ content: SAVED, saved: { at: "2026-12-05T10:42:00Z", by: "u1" } })
  })

  it("serves a read for a while, and a database that cannot be read as the defaults without keeping that", async () => {
    h.row = { content: SAVED, updated_at: "2026-12-05T10:42:00Z", updated_by: "u1" }
    await readPricingPageContent(0)
    await readPricingPageContent(CONTENT_CACHE_MS - 1)
    expect(h.reads).toBe(1)
    forgetPricingPageContent()
    h.readError = { message: 'relation "public.pricing_page_content" does not exist', code: "42P01" }
    expect((await readPricingPageContent(0)).content).toBe(DEFAULT_PRICING_PAGE_CONTENT)
    h.readError = null
    expect((await readPricingPageContent(1)).content).toEqual(SAVED)
  })
})

describe("savePricingPageContent", () => {
  it("writes the one row with who saved it and when, and the next read is the saved content", async () => {
    await readPricingPageContent(0)
    const at = new Date("2026-12-06T09:00:00Z")
    const saved = await savePricingPageContent(SAVED, "admin-1", { now: at })
    expect(saved).toEqual({ ok: true, value: { content: SAVED, saved: { at: at.toISOString(), by: "admin-1" } }, replaced: null })
    // This environment's own row: staging and production share the database.
    expect(h.upserts).toEqual([{ value: { runtime_env: getRuntimeEnv(), content: SAVED, updated_at: at.toISOString(), updated_by: "admin-1" }, options: { onConflict: "runtime_env" } }])
    h.row = { content: SAVED, updated_at: at.toISOString(), updated_by: "admin-1" }
    expect((await readPricingPageContent(0)).content).toEqual(SAVED)
  })

  it("says not_available on a database without the table, and failed on any other error", async () => {
    h.writeError = { message: 'relation "public.pricing_page_content" does not exist', code: "42P01" }
    expect(await savePricingPageContent(SAVED, "a")).toMatchObject({ ok: false, reason: "not_available" })
    h.writeError = { message: "boom" }
    expect(await savePricingPageContent(SAVED, "a")).toMatchObject({ ok: false, reason: "failed" })
  })
})

describe("readPricingPageChanges", () => {
  it("answers each save with who and when, before and after", async () => {
    h.changes = [{ id: "c1", old_content: null, new_content: SAVED, changed_by: "admin-1", changed_at: "2026-12-06T09:00:00Z" }]
    expect(await readPricingPageChanges(10)).toEqual({ ok: true, changes: [{ id: "c1", changedAt: "2026-12-06T09:00:00Z", changedBy: "admin-1", before: null, after: SAVED }] })
  })
})

describe("the cache never serves content older than a save", () => {
  it("does not keep a read that was in flight when a save dropped the cache", async () => {
    h.row = { content: DEFAULT_PRICING_PAGE_CONTENT, updated_at: "2026-12-05T10:00:00Z", updated_by: "a" }
    const inFlight = readPricingPageContent(0)
    // The save lands while the older read is still on its way.
    forgetPricingPageContent()
    expect((await inFlight).content).toEqual(DEFAULT_PRICING_PAGE_CONTENT)
    h.row = { content: SAVED, updated_at: "2026-12-06T09:00:00Z", updated_by: "b" }
    expect((await readPricingPageContent(1)).content).toEqual(SAVED)
  })

  it("reads the table every time when asked fresh (the admin screen)", async () => {
    h.row = { content: SAVED, updated_at: "2026-12-05T10:42:00Z", updated_by: "u1" }
    await readPricingPageContent(0)
    await readPricingPageContent(1, { fresh: true })
    await readPricingPageContent(2, { fresh: true })
    expect(h.reads).toBe(3)
  })
})

describe("the content's bounds", () => {
  it("take a page far larger than any real one: they bound abuse, never a save", () => {
    const { PRICING_PAGE_CONTENT_LIMITS: L } = content
    const big = {
      ...SAVED,
      rows: Array.from({ length: 100 }, (_, i) => ({ ...SAVED.rows[0]!, key: `r${i}`, name: "n".repeat(L.name), note: "x".repeat(L.note) })),
      struck: { plans: { pro: { monthly: "1".repeat(L.typedPrice), yearly: "", label: { en: "l".repeat(L.label) } } }, packs: {} },
    }
    expect(pricingPageContentSchema.safeParse(big).success).toBe(true)
    expect(L.rows).toBeGreaterThanOrEqual(100)
  })
})

describe("a save made meanwhile by another admin", () => {
  it("is replaced, never refused, and the answer names it", async () => {
    h.row = { content: SAVED, updated_at: "2026-12-06T08:00:00+00:00", updated_by: "other-admin" }
    const replaced = await savePricingPageContent(DEFAULT_PRICING_PAGE_CONTENT, "admin-1", { basedOn: "2026-12-05T10:00:00Z" })
    expect(replaced).toMatchObject({ ok: true, replaced: { at: "2026-12-06T08:00:00+00:00", by: "other-admin" } })
    expect(h.upserts).toHaveLength(1)
  })

  it("is not named when the screen was built on the save now stored, however the time is spelled", async () => {
    h.row = { content: SAVED, updated_at: "2026-12-06T08:00:00+00:00", updated_by: "admin-1" }
    expect(await savePricingPageContent(SAVED, "admin-1", { basedOn: "2026-12-06T08:00:00.000Z" })).toMatchObject({ ok: true, replaced: null })
  })

  it("is named when the screen started from the defaults and someone saved meanwhile", async () => {
    h.row = { content: SAVED, updated_at: "2026-12-06T08:00:00Z", updated_by: "other-admin" }
    expect(await savePricingPageContent(SAVED, "admin-1", { basedOn: null })).toMatchObject({ replaced: { by: "other-admin" } })
  })
})
