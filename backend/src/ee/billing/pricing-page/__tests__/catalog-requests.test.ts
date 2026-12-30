// @test-watches frontend/src/nodes/** backend/src/nodes/**
/**
 * The full table over the whole catalog, as a customer reads it: no model has
 * two rows that read the same (the same words, whatever their case, at the
 * same price or at two), and a request that names no setting is stated at what
 * such a request is really charged, read here from the routes' and the
 * editor's own pricing functions (never a copy of the page's), and reads as
 * the request that charge is for (decided on 6 December 2026).
 */
import type { FastifyRequest } from "fastify"
import { describe, expect, it } from "vitest"
import { buildVideoCreditModelIdentifier, videoGenerationCreditId } from "@nodaro/shared/credits"
import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { applyDefaultVideoSelection } from "@nodaro/shared/models"
import { STATIC_CREDIT_COSTS, chargedCredits } from "@/ee/billing/credits.js"
import { statedPriceTable } from "@/ee/billing/stated-prices.js"
import { resolveVideoRequestNorm } from "@/lib/video-request-norm.js"
import { imageCreditIdentifierFor } from "@/routes/generate-image-credit-id.js"
import { resolveImageToImageCreditIdentifier } from "@/routes/image-to-image-credit-id.js"
import { requestsOf, tableRequestsOf, type PriceRowFacts } from "../models.js"
import { readRequest } from "../setting.js"

const table = statedPriceTable()
const ctx = {
  priceRows: new Map<string, PriceRowFacts>(Object.keys(STATIC_CREDIT_COSTS).map((id) => [id, { isEnabled: true, tierRestriction: null }])),
  chargedOf: (id: string): number | null => {
    try {
      const credits = chargedCredits(table, id)
      return typeof credits === "number" && Number.isFinite(credits) ? credits : null
    } catch {
      return null
    }
  },
}

/** What a customer reads of a request: its setting (the default flag aside) and its unit, whatever the case. */
const wordsOf = (read: ReturnType<typeof readRequest>): string => {
  const { isDefault: _isDefault, ...setting } = read.setting
  return JSON.stringify([setting, read.unit]).toLowerCase()
}

const MODELS = Object.values(MODEL_CATALOG)

type NodeType = "text-to-video" | "image-to-video"

/** The id a video route prices a request naming nothing but its model at, exactly as text-to-video.ts and generate-video.ts build it. */
function routeVideoId(provider: string, nodeType: NodeType): string {
  const sel = applyDefaultVideoSelection<number | string>({ provider, duration: undefined })
  const norm = resolveVideoRequestNorm({ provider: sel.provider, duration: sel.duration })
  return buildVideoCreditModelIdentifier(sel.provider, norm.duration ?? sel.duration, { sound: undefined, generateAudio: undefined }, nodeType, undefined, norm.resolution, false)
}

const dearestOf = (prices: ReadonlyArray<number | null>): number | null =>
  prices.some((credits) => credits === null) ? null : Math.max(...(prices as number[]))

/**
 * What a request of `entry` that names no setting is charged, each way it
 * runs: a video model's from text and from an image (each the dearer of an
 * editor node's run and an API request through the route), an image model's
 * through its route (Generate Image, or an edit with its one source image on a
 * model that only edits), any other model's its bare id.
 */
function waysOf(entry: ModelCatalogEntry): ReadonlyArray<{ readonly from?: "text" | "image"; readonly credits: number | null }> {
  if (entry.kind === "video") {
    const ways: Array<["text" | "image", NodeType]> = [
      ...(entry.modes.includes("t2v") ? [["text", "text-to-video"] as ["text", NodeType]] : []),
      ...(entry.modes.includes("i2v") || !entry.modes.includes("t2v") ? [["image", "image-to-video"] as ["image", NodeType]] : []),
    ]
    return ways.map(([from, nodeType]) => ({ from, credits: dearestOf([ctx.chargedOf(videoGenerationCreditId({ provider: entry.id, nodeType })), ctx.chargedOf(routeVideoId(entry.id, nodeType))]) }))
  }
  if (entry.kind === "image") {
    const id = entry.modes.includes("t2i")
      ? imageCreditIdentifierFor({ provider: entry.id }, undefined, undefined)
      : resolveImageToImageCreditIdentifier({ body: { provider: entry.id, imageUrl: "https://example.test/a.png" } } as unknown as FastifyRequest)
    return [{ from: entry.modes.includes("t2i") ? "text" : "image", credits: ctx.chargedOf(id) }]
  }
  return [{ credits: ctx.chargedOf(entry.id) }]
}

/** What the page states where it states one figure for such a request (a card): the dearest way. */
const chargedWithNoSetting = (entry: ModelCatalogEntry): number | null => dearestOf(waysOf(entry).map((way) => way.credits))

describe("the full table over the whole catalog", () => {
  it("lists many models (the check is not vacuous)", () => {
    expect(MODELS.filter((entry) => tableRequestsOf(entry, ctx).length > 0).length).toBeGreaterThan(100)
  })

  it("never has two rows of one model that read the same, at the same price or at two", () => {
    const twice = MODELS.flatMap((entry) => {
      const seen = new Map<string, string>()
      return tableRequestsOf(entry, ctx).flatMap((request) => {
        const words = wordsOf(request.read)
        const before = seen.get(words)
        seen.set(words, `${request.priceId} at ${request.credits}`)
        return before ? [`${entry.id}: ${before} and ${request.priceId} at ${request.credits} read ${words}`] : []
      })
    })
    expect(twice).toEqual([])
  })

  it("reads a bare id as the defaults the model declares, spelled as an id's own part", () => {
    for (const entry of MODELS) {
      const setting = readRequest(entry, entry.id).setting
      expect(setting.isDefault).toBe(true)
      expect(setting.seconds, entry.id).toBe(typeof entry.defaultDuration === "number" ? entry.defaultDuration : null)
      if (typeof entry.defaultResolution !== "string") {
        expect(setting.resolution, entry.id).toBeNull()
        continue
      }
      // The declared size reads as a named id's part of that size does ("1080P" as "1080p", "2 MP" as "2MP").
      const named = readRequest(entry, `${entry.id}:${entry.defaultResolution.replace(/\s+/g, "")}`).setting.resolution
      expect(setting.resolution, entry.id).toBe(named)
    }
  })

  it("prices a default request at what a request that names no setting is charged, never less than any way it runs", () => {
    let checked = 0
    for (const entry of MODELS) {
      const bare = requestsOf(entry, ctx).find((request) => request.priceId === entry.id)
      if (!bare) continue
      checked++
      expect(bare.credits, entry.id).toBe(chargedWithNoSetting(entry))
      const shown = tableRequestsOf(entry, ctx).find((request) => request.priceId === entry.id)
      if (!shown) continue
      // No other row states that request at another price: a named row reading the same leaves the bare id out.
      const twins = tableRequestsOf(entry, ctx).filter((request) => request.priceId !== entry.id && wordsOf(request.read) === wordsOf(bare.read))
      expect(twins, entry.id).toEqual([])
    }
    expect(checked).toBeGreaterThan(100)
  })

  it("states a request that names no setting once per way of running where they are charged differently, each at its own charge", () => {
    let split = 0
    for (const entry of MODELS) {
      const ways = waysOf(entry)
      const differ = ways.length > 1 && ways.every((way) => way.credits !== null) && new Set(ways.map((way) => way.credits)).size > 1
      const rows = tableRequestsOf(entry, ctx).filter((request) => request.read.setting.from !== undefined)
      if (!differ) {
        expect(rows, entry.id).toEqual([])
        continue
      }
      split++
      for (const row of rows) expect(row.credits, `${entry.id} from ${row.read.setting.from}`).toBe(ways.find((way) => way.from === row.read.setting.from)?.credits)
    }
    expect(split).toBeGreaterThan(0)
  })

  it("never states a Seedance 2 or 2.5 request that names no setting below what the API charges it (720p, not the editor's 480p)", () => {
    for (const id of ["seedance-2", "seedance-2-fast", "seedance-2-mini", "seedance-2-5", "seedance-2-5-flash"]) {
      const route = routeVideoId(id, "text-to-video")
      expect(route, id).toBe(`${id}:8s:720p`)
      const bare = requestsOf(MODEL_CATALOG[id]!, ctx).find((request) => request.priceId === id)
      expect(bare?.credits, id).toBe(ctx.chargedOf(route))
      expect(bare?.credits, id).toBeGreaterThan(ctx.chargedOf(videoGenerationCreditId({ provider: id, nodeType: "text-to-video" }))!)
      expect(bare?.read.setting, id).toMatchObject({ seconds: 8, resolution: "720p", isDefault: true })
      // The table states it once, as the row of that request.
      const rows = tableRequestsOf(MODEL_CATALOG[id]!, ctx).filter((request) => request.read.setting.seconds === 8 && request.read.setting.resolution === "720p" && !request.read.setting.withReference && !request.read.setting.withAudio)
      expect(rows.map((request) => request.credits), id).toEqual([ctx.chargedOf(route)])
    }
  })

  it("says what a default row prices: Flux 2 at 1 MP, the size a request naming none renders and is charged at", () => {
    for (const id of ["flux-2-pro", "flux-2-max"]) {
      const bare = requestsOf(MODEL_CATALOG[id]!, ctx).find((request) => request.priceId === id)
      expect(bare?.read.setting, id).toMatchObject({ resolution: "1MP", isDefault: true })
      expect(bare?.credits, id).toBe(ctx.chargedOf(`${id}:1MP:0ref`))
    }
  })

  it("states HappyHorse's default clip at its 5-second 720p price, the id its run is charged under, not the bare id's own row", () => {
    for (const id of ["happyhorse", "happyhorse-i2v", "happyhorse-ref2v"]) {
      const nodeType = MODEL_CATALOG[id]!.modes.includes("t2v") ? "text-to-video" : "image-to-video"
      const charged = buildVideoCreditModelIdentifier(id, undefined, undefined, nodeType, undefined, undefined, false)
      expect(charged, id).toBe(`${id}:5s:720p`)
      const bare = requestsOf(MODEL_CATALOG[id]!, ctx).find((request) => request.priceId === id)
      expect(bare?.credits, id).toBe(ctx.chargedOf(charged))
      expect(bare?.credits, id).not.toBe(ctx.chargedOf(id))
    }
  })

  it("states a model whose text-to-video run has a price of its own at that price (Wan); Wan Turbo at each size it makes, a card at the dearer of its two ways", () => {
    expect(requestsOf(MODEL_CATALOG["wan"]!, ctx).find((request) => request.priceId === "wan")?.credits).toBe(ctx.chargedOf("wan-t2v"))
    const turbo = MODEL_CATALOG["wan-turbo"]!
    const card = requestsOf(turbo, ctx).find((request) => request.priceId === "wan-turbo")
    expect(card?.credits).toBe(Math.max(ctx.chargedOf("wan-turbo-t2v")!, ctx.chargedOf("wan-turbo")!))
    expect(card?.read.setting.from).toBeUndefined()
    // A size costs the same both ways, and a run naming none is made at one of the two: 480p from an image, 720p from text.
    expect(tableRequestsOf(turbo, ctx).map((request) => [request.read.setting.resolution, request.credits])).toEqual([
      ["480p", ctx.chargedOf("wan-turbo")],
      ["720p", ctx.chargedOf("wan-turbo-t2v")],
    ])
  })

  it("states a request that names no setting once from text and once from an image where no row of the model's own states it", () => {
    const turbo = MODEL_CATALOG["wan-turbo"]!
    const bareOnly = { ...turbo, pricing: turbo.pricing.filter((price) => !price.identifier.includes(":")) }
    const rows = tableRequestsOf(bareOnly, ctx).filter((request) => request.read.setting.isDefault)
    expect(rows.map((request) => [request.read.setting.from, request.priceId, request.credits])).toEqual(
      expect.arrayContaining([
        ["text", "wan-turbo-t2v:5s:720p", ctx.chargedOf("wan-turbo-t2v")],
        ["image", "wan-turbo:5s:480p", ctx.chargedOf("wan-turbo")],
      ]),
    )
    expect(rows).toHaveLength(2)
  })

  it("states a Kling 3 Omni clip at both of its prices: without a reference, and with reference images beside its frames", () => {
    const omni = MODEL_CATALOG["kling-3-omni"]!
    const clip = tableRequestsOf(omni, ctx).filter(({ read: { setting } }) => setting.seconds === 5 && setting.resolution === "720p" && setting.withAudio)
    expect(clip.map((request) => [request.priceId, request.read.setting.withReference, request.credits])).toEqual([
      ["kling-3-omni:5s:720p:audio", false, ctx.chargedOf("kling-3-omni:5s:720p:audio")],
      ["kling-3-omni:frame-refs:5s:720p:audio", true, ctx.chargedOf("kling-3-omni:frame-refs:5s:720p:audio")],
    ])
    expect(clip[1]!.credits).toBeGreaterThanOrEqual(clip[0]!.credits)
  })

  it("states the two image models on the default cards at 1K, the size their runs are sent at, at the bare id's price", () => {
    for (const id of ["nano-banana-2", "gpt-image-2"]) {
      const shown = tableRequestsOf(MODEL_CATALOG[id]!, ctx).find((request) => request.priceId === id)
      expect(shown?.read.setting, id).toMatchObject({ resolution: "1K", isDefault: true })
      expect(shown?.credits, id).toBe(ctx.chargedOf(id))
    }
  })
})
