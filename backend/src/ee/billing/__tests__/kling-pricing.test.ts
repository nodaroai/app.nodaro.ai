// @test-units-by-name looks up only the kling credit rows it names
// @test-watches supabase/migrations/*_kling_reprice.sql supabase/migrations/*_kling_3_omni_frame_refs.sql supabase/migrations/*_kling_3_omni_prices.sql
/**
 * Kling 2.5 Turbo Pro, Kling 2.6, Kling AI Avatar (and Pro) and Kling 3 Omni:
 * every length × resolution × sound a run can render has its own row, the row
 * its credit identifier names, at the provider's rate for exactly that render.
 * Kling 3 Omni has them twice: a run with frames and reference images together
 * is a render of its own, `kling-3-omni:frame-refs:…`.
 *
 * The figures are written out here rather than computed from the table's own
 * constants, so a slipped rate fails: base credits per second of output (or of
 * audio), each row rounded up to the next 10. Migrations 999012, 999118 and
 * 999132 seed the same rows (static-costs-match-migrations.test.ts).
 */
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import { buildLipSyncCreditId, buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { STATIC_CREDIT_COSTS, getNodeModelIdentifier } from "../credits.js"
import { klingStaticCosts } from "../kling-pricing.js"
import { statedPrices } from "../stated-prices.js"

const rowsOf = (id: string) => Object.keys(STATIC_CREDIT_COSTS).filter((k) => k === id || k.startsWith(`${id}:`))
/** `hundredths` of a base credit per second, for `seconds`, up to the next 10 (integers, so a float never moves a row). */
const perSecond = (hundredths: number, seconds: number) => Math.ceil((hundredths * seconds) / 1000) * 10

describe("the table", () => {
  it("is the static table's, row for row, and holds nothing else of these models", () => {
    const table = klingStaticCosts()
    // 3 of Turbo, 5 of Kling 2.6, 301 of each avatar; of Omni 4 older ids, 52 rows and 52 for a run with frames and reference images together.
    expect(Object.keys(table)).toHaveLength(3 + 5 + 2 * 301 + 4 + 2 * 13 * 4)
    for (const [id, credits] of Object.entries(table)) expect(STATIC_CREDIT_COSTS[id], id).toBe(credits)
    for (const id of ["kling-turbo", "kling", "kling-avatar", "kling-avatar-pro", "kling-3-omni"]) {
      expect(rowsOf(id).filter((k) => !(k in table)), id).toEqual([])
    }
  })

  it("every catalog pricing row agrees with it", () => {
    for (const id of ["kling-turbo", "kling", "kling-avatar", "kling-avatar-pro", "kling-3-omni"]) {
      for (const row of MODEL_CATALOG[id]!.pricing) expect(STATIC_CREDIT_COSTS[row.identifier], row.identifier).toBe(row.credits)
    }
  })
})

describe("Kling 2.5 Turbo Pro and Kling 2.6", () => {
  it.each([
    ["kling-turbo", 160], ["kling-turbo:5s", 160], ["kling-turbo:10s", 320],
    ["kling", 160], ["kling:5s", 160], ["kling:10s", 320], ["kling:5s:audio", 320], ["kling:10s:audio", 630],
  ] as const)("%s is %i", (id, credits) => {
    expect(STATIC_CREDIT_COSTS[id]).toBe(credits)
  })

  it("a run is priced at the length it renders, and Kling 2.6 at its sound: `sound` alone, silent when unset", () => {
    for (const mode of ["image-to-video", "text-to-video"] as const) {
      // Both render 5 or 10 s, the nearest to what is asked; 5 s when nothing is.
      for (const [asked, seconds] of [[undefined, 5], [3, 5], [5, 5], ["5", 5], [7, 5], [8, 10], [10, 10], ["10", 10], [15, 10]] as const) {
        for (const sound of [undefined, false, true]) {
          for (const generateAudio of [undefined, false, true]) {
            const audio = { sound, generateAudio }
            const turbo = buildVideoCreditModelIdentifier("kling-turbo", asked, audio, mode)
            expect(STATIC_CREDIT_COSTS[turbo], `${turbo} (${String(asked)})`).toBe(seconds === 5 ? 160 : 320)
            const kling = buildVideoCreditModelIdentifier("kling", asked, audio, mode)
            const silent = seconds === 5 ? 160 : 320
            expect(STATIC_CREDIT_COSTS[kling], `${kling} (${String(asked)}, ${JSON.stringify(audio)})`).toBe(sound === true ? { 160: 320, 320: 630 }[silent] : silent)
          }
        }
      }
    }
  })
})

describe("Kling AI Avatar and Avatar Pro", () => {
  it("one row per whole second of audio, 1–300 s", () => {
    for (let seconds = 1; seconds <= 300; seconds++) {
      expect(STATIC_CREDIT_COSTS[`kling-avatar:${seconds}s`], `${seconds} s`).toBe(perSecond(2525, seconds))
      expect(STATIC_CREDIT_COSTS[`kling-avatar-pro:${seconds}s`], `${seconds} s, Pro`).toBe(perSecond(5050, seconds))
    }
    expect(rowsOf("kling-avatar")).toHaveLength(301)
    expect(rowsOf("kling-avatar-pro")).toHaveLength(301)
  })

  it.each([
    ["kling-avatar", 380], ["kling-avatar:1s", 30], ["kling-avatar:5s", 130], ["kling-avatar:15s", 380], ["kling-avatar:60s", 1520], ["kling-avatar:300s", 7580],
    ["kling-avatar-pro", 760], ["kling-avatar-pro:1s", 60], ["kling-avatar-pro:5s", 260], ["kling-avatar-pro:15s", 760], ["kling-avatar-pro:60s", 3030], ["kling-avatar-pro:300s", 15150],
  ] as const)("%s is %i", (id, credits) => {
    expect(STATIC_CREDIT_COSTS[id]).toBe(credits)
  })

  it("every audio length names a row; one that is not known, the longest", () => {
    for (const id of ["kling-avatar", "kling-avatar-pro"]) {
      for (let tenths = 1; tenths <= 3100; tenths++) {
        const creditId = buildLipSyncCreditId(id, tenths / 10)
        expect(creditId).toBe(`${id}:${Math.min(300, Math.ceil(tenths / 10))}s`)
        expect(STATIC_CREDIT_COSTS[creditId], creditId).toBeTypeOf("number")
      }
      expect(buildLipSyncCreditId(id, undefined)).toBe(`${id}:300s`)
    }
  })
})

describe("Kling 3 Omni", () => {
  const SECONDS = Array.from({ length: 13 }, (_, i) => i + 3)
  /** Hundredths of a base credit per second, by resolution and sound: a run from its frames or from its reference images, and one from both together. */
  const RATE = { "720p": { silent: 3775, audio: 5050 }, "1080p": { silent: 5050, audio: 6300 } } as const
  const RATE_FRAME_REFS = { "720p": { silent: 8400, audio: 11200 }, "1080p": { silent: 11200, audio: 14000 } } as const

  it("one row per second, 3–15 s, at each resolution, with and without sound; and the same for frames with reference images", () => {
    for (const [head, rate] of [["kling-3-omni", RATE], ["kling-3-omni:frame-refs", RATE_FRAME_REFS]] as const) {
      for (const seconds of SECONDS) {
        for (const resolution of ["720p", "1080p"] as const) {
          const id = `${head}:${seconds}s:${resolution}`
          expect(STATIC_CREDIT_COSTS[id], id).toBe(perSecond(rate[resolution].silent, seconds))
          expect(STATIC_CREDIT_COSTS[`${id}:audio`], `${id}:audio`).toBe(perSecond(rate[resolution].audio, seconds))
        }
      }
    }
  })

  it.each([
    ["kling-3-omni", 260], ["kling-3-omni:5s", 260], ["kling-3-omni:10s", 510], ["kling-3-omni:15s", 760],
    ["kling-3-omni:3s:720p", 120], ["kling-3-omni:5s:720p", 190], ["kling-3-omni:5s:720p:audio", 260],
    ["kling-3-omni:5s:1080p", 260], ["kling-3-omni:5s:1080p:audio", 320], ["kling-3-omni:10s:1080p:audio", 630], ["kling-3-omni:15s:1080p:audio", 950],
    ["kling-3-omni:frame-refs:3s:720p", 260], ["kling-3-omni:frame-refs:5s:720p", 420], ["kling-3-omni:frame-refs:5s:720p:audio", 560],
    ["kling-3-omni:frame-refs:5s:1080p", 560], ["kling-3-omni:frame-refs:5s:1080p:audio", 700], ["kling-3-omni:frame-refs:15s:1080p:audio", 2100],
  ] as const)("%s is %i", (id, credits) => {
    expect(STATIC_CREDIT_COSTS[id]).toBe(credits)
  })

  it("a run is priced at the length, resolution and sound it renders, and at the default for a setting it leaves out", () => {
    for (const mode of ["image-to-video", "text-to-video"] as const) {
      for (const [asked, seconds] of [[undefined, 5], [1, 3], ...SECONDS.map((s) => [s, s] as const), ["7", 7], [30, 15]] as const) {
        for (const [resolution, renders] of [[undefined, "720p"], ["720p", "720p"], ["720P", "720p"], ["1080p", "1080p"], ["1080P", "1080p"], ["480p", "720p"], ["4K", "720p"]] as const) {
          for (const sound of [undefined, false, true]) {
            for (const generateAudio of [undefined, false, true]) {
              // `generateAudio` is the model's own switch, then `sound`; on when neither is set.
              const withAudio = generateAudio ?? sound ?? true
              for (const both of [false, true]) {
                const id = buildVideoCreditModelIdentifier("kling-3-omni", asked, { sound, generateAudio }, mode, undefined, resolution, false, both)
                expect(id).toBe(`kling-3-omni:${both ? "frame-refs:" : ""}${seconds}s:${renders}${withAudio ? ":audio" : ""}`)
                expect(STATIC_CREDIT_COSTS[id], id).toBeTypeOf("number")
              }
            }
          }
        }
      }
    }
  })

  it("the bare id and the 5 / 10 / 15 s ids an older client still builds are the default render: 720p with sound", () => {
    expect(STATIC_CREDIT_COSTS["kling-3-omni"]).toBe(STATIC_CREDIT_COSTS["kling-3-omni:5s:720p:audio"])
    for (const seconds of [5, 10, 15]) {
      expect(STATIC_CREDIT_COSTS[`kling-3-omni:${seconds}s`]).toBe(STATIC_CREDIT_COSTS[`kling-3-omni:${seconds}s:720p:audio`])
    }
  })
})

const MIGRATIONS = join(__dirname, "../../../../../supabase/migrations")
const migration = (suffix: string) => readFileSync(join(MIGRATIONS, readdirSync(MIGRATIONS).find((f) => f.endsWith(suffix))!), "utf8")
/** Each new row of a migration: its id, its price, and the row it takes its switches from. */
const newRows = (sql: string) => [...sql.matchAll(/^ {2}\('([^']+)', (\d+), '([^']+)'\)/gm)].map(([, id, credits, earlier]) => ({ id: id!, credits: Number(credits), earlier: earlier! }))
/** A Kling 3 Omni id of a run with frames and reference images together, from the id of the same clip without one of them. */
const withFrameRefs = (id: string) => id.replace("kling-3-omni:", "kling-3-omni:frame-refs:")

describe("the new rows of migration 999012", () => {
  it("each take their switches from the tier that priced the same run before (supabase/tests/kling-reprice.behavior.sql proves it on a database)", () => {
    const rows = newRows(migration("_kling_reprice.sql"))
    expect(rows).toHaveLength(2 * 295 + 13 * 4)
    for (const { id, credits, earlier } of rows) {
      const [model, length] = id.split(":")
      const omni = model === "kling-3-omni"
      const tier = (omni ? [5, 10, 15] : [15, 30, 60, 120, 300]).find((seconds) => Number.parseInt(length!, 10) <= seconds)
      expect(earlier, id).toBe(`${model}:${tier}s`)
      // What it seeded on Kling 3 Omni is now the price of a run with frames and reference images together.
      expect(STATIC_CREDIT_COSTS[omni ? withFrameRefs(id) : id], id).toBe(credits)
    }
  })
})

describe("migration 999132, Kling 3 Omni from its frames or from its reference images", () => {
  const sql = migration("_kling_3_omni_prices.sql")

  it("moves every row of such a run, and only from the price it was seeded at (supabase/tests/kling-3-omni-prices.behavior.sql proves it on a database)", () => {
    const seededBefore = new Map([
      ...newRows(migration("_kling_reprice.sql")).map(({ id, credits }) => [id, credits] as const),
      ...[...migration("_kling_reprice.sql").matchAll(/seed_model_price\('([^']+)', (\d+), \d+\)/g)].map(([, id, credits]) => [id!, Number(credits)] as const),
    ])
    const moves = [...sql.matchAll(/^SELECT public\.seed_model_price\('([^']+)', (\d+), (\d+)\);$/gm)]
    expect(moves.map(([, id]) => id).sort()).toEqual(rowsOf("kling-3-omni").filter((id) => !id.includes(":frame-refs:")).sort())
    for (const [, id, credits, from] of moves) {
      expect(STATIC_CREDIT_COSTS[id!], id).toBe(Number(credits))
      expect(seededBefore.get(id!), id).toBe(Number(from))
    }
  })
})

describe("migration 999118, Kling 3 Omni from frames and reference images together", () => {
  const sql = migration("_kling_3_omni_frame_refs.sql")

  it("adds a row for each clip from both together, with the switches and the price that clip had (supabase/tests/kling-3-omni-frame-refs.behavior.sql proves it on a database)", () => {
    const rows = newRows(sql)
    expect(rows.map(({ id }) => id).sort()).toEqual(rowsOf("kling-3-omni").filter((id) => id.includes(":frame-refs:")).sort())
    const before = new Map(newRows(migration("_kling_reprice.sql")).map(({ id, credits }) => [id, credits] as const))
    for (const { id, credits, earlier } of rows) {
      expect(id).toBe(withFrameRefs(earlier))
      expect(STATIC_CREDIT_COSTS[id], id).toBe(credits)
      expect(before.get(earlier), id).toBe(credits)
    }
  })
})

describe("a workflow estimate names the row its run is priced at", () => {
  it.each([
    [{ provider: "kling-turbo", duration: 10 }, "kling-turbo:10s"],
    [{ provider: "kling" }, "kling:5s"],
    [{ provider: "kling", duration: 10, sound: true }, "kling:10s:audio"],
    [{ provider: "kling", duration: 10, kling3Sound: true }, "kling:10s:audio"],
    [{ provider: "kling-3-omni" }, "kling-3-omni:5s:720p:audio"],
    [{ provider: "kling-3-omni", duration: 7, resolution: "1080p", generateAudio: false }, "kling-3-omni:7s:1080p"],
    // The switch the node shows, over a `sound` left by the model it had before.
    [{ provider: "kling-3-omni", duration: 7, resolution: "1080p", generateAudio: true, sound: false }, "kling-3-omni:7s:1080p:audio"],
  ])("%o → %s", (data, id) => {
    for (const type of ["image-to-video", "generate-video"]) expect(getNodeModelIdentifier({ type, data }), type).toBe(id)
  })
})

describe("what a run is charged", () => {
  it.each([
    ["kling-turbo:5s", 176], ["kling-turbo:10s", 352],
    ["kling:5s", 176], ["kling:10s", 352], ["kling:5s:audio", 352], ["kling:10s:audio", 693],
    ["kling-avatar:5s", 143], ["kling-avatar:10s", 286], ["kling-avatar:15s", 418], ["kling-avatar:60s", 1672], ["kling-avatar:300s", 8338],
    ["kling-avatar-pro:5s", 286], ["kling-avatar-pro:15s", 836], ["kling-avatar-pro:300s", 16665],
    ["kling-3-omni:3s:720p", 132], ["kling-3-omni:5s:720p", 209], ["kling-3-omni:5s:720p:audio", 286], ["kling-3-omni:5s:1080p", 286], ["kling-3-omni:5s:1080p:audio", 352],
    ["kling-3-omni:10s:720p:audio", 561], ["kling-3-omni:15s:1080p:audio", 1045],
    ["kling-3-omni:frame-refs:5s:720p", 462], ["kling-3-omni:frame-refs:5s:720p:audio", 616], ["kling-3-omni:frame-refs:5s:1080p", 616], ["kling-3-omni:frame-refs:5s:1080p:audio", 770],
    ["kling-3-omni:frame-refs:10s:720p:audio", 1232], ["kling-3-omni:frame-refs:15s:1080p:audio", 2310],
  ] as const)("%s is %i credits", (id, credits) => {
    expect(statedPrices().credits(id)).toBe(credits)
  })
})
