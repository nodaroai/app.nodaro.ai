// @test-units-by-name looks up only the lip-sync credit rows it names
// @test-watches supabase/migrations/*_lip_sync_per_second.sql
/**
 * Volcengine lip sync and InfiniTalk: every whole second of audio a run can be
 * driven by has its own row, the row its credit identifier names (InfiniTalk's
 * at the resolution it renders).
 *
 * The figures are written out here rather than computed from the table's own
 * constants, so a slipped rate fails: base credits per second of audio, each
 * row rounded up to the next 10. Migration 999117 seeds the same rows
 * (static-costs-match-migrations.test.ts).
 */
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import { buildLipSyncCreditId, infinitalkCreditId, lipSyncFifteenSecondCreditId } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { lipSyncPerSecondStaticCosts } from "../lip-sync-per-second-pricing.js"
import { statedPrices } from "../stated-prices.js"

const MODELS = ["volcengine-lipsync", "infinitalk"] as const
const rowsOf = (id: string) => Object.keys(STATIC_CREDIT_COSTS).filter((k) => k === id || k.startsWith(`${id}:`))
/** `hundredths` of a base credit per second, for `seconds`, up to the next 10 (integers, so a float never moves a row). */
const perSecond = (hundredths: number, seconds: number) => Math.ceil((hundredths * seconds) / 1000) * 10
/** Hundredths of a base credit per second of audio: Volcengine, and InfiniTalk at each size it renders. */
const VOLCENGINE = 2000
const INFINITALK = { "480p": 750, "720p": 3000 } as const

describe("the table", () => {
  it("is the static table's, row for row, and holds nothing else of these models", () => {
    const table = lipSyncPerSecondStaticCosts()
    // 301 of Volcengine; 3 ids with no length and 15 seconds at each of two sizes of InfiniTalk.
    expect(Object.keys(table)).toHaveLength(301 + 3 + 2 * 15)
    for (const [id, credits] of Object.entries(table)) expect(STATIC_CREDIT_COSTS[id], id).toBe(credits)
    for (const id of MODELS) expect(rowsOf(id).filter((k) => !(k in table)), id).toEqual([])
  })

  it("every catalog pricing row agrees with it", () => {
    for (const id of MODELS) {
      for (const row of MODEL_CATALOG[id]!.pricing) expect(STATIC_CREDIT_COSTS[row.identifier], row.identifier).toBe(row.credits)
    }
  })
})

describe("Volcengine lip sync", () => {
  it("one row per whole second of audio, 1–300 s", () => {
    for (let seconds = 1; seconds <= 300; seconds++) {
      expect(STATIC_CREDIT_COSTS[`volcengine-lipsync:${seconds}s`], `${seconds} s`).toBe(perSecond(VOLCENGINE, seconds))
    }
    expect(rowsOf("volcengine-lipsync")).toHaveLength(301)
  })

  it.each([
    ["volcengine-lipsync:1s", 20], ["volcengine-lipsync:3s", 60], ["volcengine-lipsync:12s", 240], ["volcengine-lipsync:42s", 840], ["volcengine-lipsync:200s", 4000],
    // The lengths it was priced at before, and the id with no length: 5 minutes, the longest it takes.
    ["volcengine-lipsync:15s", 300], ["volcengine-lipsync:30s", 600], ["volcengine-lipsync:60s", 1200], ["volcengine-lipsync:120s", 2400], ["volcengine-lipsync:300s", 6000],
    ["volcengine-lipsync", 6000],
  ] as const)("%s is %i", (id, credits) => {
    expect(STATIC_CREDIT_COSTS[id]).toBe(credits)
  })

  it("every audio length names a row; one that is not known, the longest", () => {
    for (let tenths = 1; tenths <= 3100; tenths++) {
      const creditId = buildLipSyncCreditId("volcengine-lipsync", tenths / 10)
      expect(creditId).toBe(`volcengine-lipsync:${Math.min(300, Math.ceil(tenths / 10))}s`)
      expect(STATIC_CREDIT_COSTS[creditId], creditId).toBeTypeOf("number")
    }
    expect(STATIC_CREDIT_COSTS[buildLipSyncCreditId("volcengine-lipsync", undefined)]).toBe(STATIC_CREDIT_COSTS["volcengine-lipsync"])
  })
})

describe("InfiniTalk", () => {
  it("one row per whole second of audio, 1–15 s, at each size it renders", () => {
    for (const size of ["480p", "720p"] as const) {
      for (let seconds = 1; seconds <= 15; seconds++) {
        expect(STATIC_CREDIT_COSTS[`infinitalk:${size}:${seconds}s`], `${size}, ${seconds} s`).toBe(perSecond(INFINITALK[size], seconds))
      }
    }
    expect(rowsOf("infinitalk")).toHaveLength(3 + 2 * 15)
  })

  it.each([
    ["infinitalk:480p:1s", 10], ["infinitalk:480p:3s", 30], ["infinitalk:480p:5s", 40], ["infinitalk:480p:8s", 60], ["infinitalk:480p:10s", 80], ["infinitalk:480p:15s", 120],
    ["infinitalk:720p:1s", 30], ["infinitalk:720p:3s", 90], ["infinitalk:720p:5s", 150], ["infinitalk:720p:8s", 240], ["infinitalk:720p:10s", 300], ["infinitalk:720p:15s", 450],
    // The ids with no length are the longest audio it takes, at their size (720p when they name none).
    ["infinitalk:480p", 120], ["infinitalk:720p", 450], ["infinitalk", 450],
  ] as const)("%s is %i", (id, credits) => {
    expect(STATIC_CREDIT_COSTS[id]).toBe(credits)
  })

  it("every audio length names a row at the size the run renders; one that is not known, the longest", () => {
    for (const [asked, size] of [["480p", "480p"], ["720p", "720p"], [undefined, "720p"], ["1080p", "720p"]] as const) {
      for (let hundredths = 5; hundredths <= 1700; hundredths += 5) {
        const creditId = buildLipSyncCreditId("infinitalk", hundredths / 100, asked)
        expect(creditId).toBe(`infinitalk:${size}:${Math.min(15, Math.ceil(hundredths / 100))}s`)
        expect(STATIC_CREDIT_COSTS[creditId], creditId).toBeTypeOf("number")
      }
      expect(STATIC_CREDIT_COSTS[buildLipSyncCreditId("infinitalk", undefined, asked)]).toBe(STATIC_CREDIT_COSTS[infinitalkCreditId(asked)])
    }
  })
})

describe("the migration's new rows", () => {
  const MIGRATIONS = join(__dirname, "../../../../../supabase/migrations")
  const SQL = readFileSync(join(MIGRATIONS, readdirSync(MIGRATIONS).find((f) => f.endsWith("_lip_sync_per_second.sql"))!), "utf8")

  it("each take their switches from the row that priced the same run before (supabase/tests/lip-sync-per-second.behavior.sql proves it on a database)", () => {
    const rows = [...SQL.matchAll(/^ {2}\('([^']+)', (\d+), '([^']+)'\)/gm)].map(([, id, credits, earlier]) => ({ id: id!, credits: Number(credits), earlier: earlier! }))
    expect(rows).toHaveLength(295 + 2 * 15)
    for (const { id, credits, earlier } of rows) {
      const seconds = Number(/:(\d+)s$/.exec(id)![1])
      // Volcengine's earlier tier; InfiniTalk's one row of that size.
      const before = id.startsWith("volcengine-lipsync:")
        ? `volcengine-lipsync:${[15, 30, 60, 120, 300].find((tier) => seconds <= tier)}s`
        : id.replace(/:\d+s$/, "")
      expect(earlier, id).toBe(before)
      expect(STATIC_CREDIT_COSTS[id], id).toBe(credits)
    }
    // Every row that was not one before is seeded, once.
    const already = new Set([...MODELS, "infinitalk:480p", "infinitalk:720p", ...[15, 30, 60, 120, 300].map((tier) => `volcengine-lipsync:${tier}s`)])
    expect(rows.map((r) => r.id).sort()).toEqual(MODELS.flatMap(rowsOf).filter((id) => !already.has(id)).sort())
  })

  it("no row that was there is repriced: each was already the price of its seconds", () => {
    expect(SQL).not.toMatch(/SELECT\s+public\.seed_model_price/i)
  })
})

describe("what a run is charged", () => {
  it.each([
    ["volcengine-lipsync:1s", 22], ["volcengine-lipsync:3s", 66], ["volcengine-lipsync:12s", 264], ["volcengine-lipsync:15s", 330], ["volcengine-lipsync:42s", 924],
    ["volcengine-lipsync:60s", 1320], ["volcengine-lipsync:200s", 4400], ["volcengine-lipsync:300s", 6600],
    ["infinitalk:480p:1s", 11], ["infinitalk:480p:3s", 33], ["infinitalk:480p:10s", 88], ["infinitalk:480p:15s", 132],
    ["infinitalk:720p:1s", 33], ["infinitalk:720p:3s", 99], ["infinitalk:720p:10s", 330], ["infinitalk:720p:15s", 495],
  ] as const)("%s is %i credits", (id, credits) => {
    expect(statedPrices().credits(id)).toBe(credits)
  })

  it("a menu's per-second figure is read from fifteen seconds of each", () => {
    expect(statedPrices().credits(lipSyncFifteenSecondCreditId("volcengine-lipsync")!)).toBe(330)
    expect(statedPrices().credits(lipSyncFifteenSecondCreditId("infinitalk")!)).toBe(495)
  })
})
