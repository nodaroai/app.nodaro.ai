/**
 * The pricing page's models (pricing-page/models.ts): the cards' rows in the
 * admin's order, the full table, and the counts — always the plan's (or the
 * pack's) credits over the charged price, rounded down, and 0 on a plan the
 * model is held back from.
 */
import { describe, expect, it } from "vitest"
import type { ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { PRICING_PAGE_LOCALES } from "@nodaro/shared/pricing-page"
import type { PricingPageRow } from "../content.js"
import { cardModels, listedCatalog, planRunsEveryModel, requestsOf, tableModels, tableRequestsOf, textOf, type ModelsContext, type PriceRowFacts } from "../models.js"

const entry = (over: Partial<ModelCatalogEntry> & Pick<ModelCatalogEntry, "id" | "kind" | "modes" | "label" | "pricing">) =>
  ({ maker: "google", ...over }) as ModelCatalogEntry

const VID = entry({
  id: "vid",
  kind: "video",
  modes: ["t2v"],
  label: "Vid One",
  // The bare id is what a request with no setting is charged: 8 s at 720p here.
  defaultDuration: 8,
  defaultResolution: "720p",
  pricing: [
    { identifier: "vid", credits: 100 },
    { identifier: "vid:8s:720p", credits: 100 },
    { identifier: "vid:8s:1080p", credits: 300 },
    { identifier: "vid:5s:gif-2", credits: 10 },
    { identifier: "other-addon:5s", credits: 50 },
  ],
})
const IMG = entry({ id: "img", kind: "image", modes: ["t2i"], label: "Img", maker: "openai", pricing: [{ identifier: "img", credits: 20 }, { identifier: "img:2K", credits: 40 }] })
const TTS = entry({ id: "tts", kind: "audio", modes: ["tts"], label: "Talk", pricing: [{ identifier: "tts", credits: 30 }, { identifier: "tts:per-100-chars", credits: 4 }] })
const MUSIC = entry({ id: "song", kind: "audio", modes: ["music"], label: "Song", pricing: [{ identifier: "song", credits: 20 }] })

const CHARGED: Record<string, number> = {
  vid: 110,
  "vid:8s:720p": 110,
  "vid:8s:1080p": 330,
  "vid:5s:gif-2": 11,
  "vid:4s:480p": 55,
  img: 22,
  "img:2K": 44,
  tts: 33,
  "tts:per-100-chars": 5,
  song: 22,
}

function ctx(over: Partial<ModelsContext> = {}): ModelsContext {
  return {
    catalog: [IMG, VID, TTS, MUSIC],
    priceRows: new Map<string, PriceRowFacts>([
      ["vid:4s:480p", { isEnabled: true, tierRestriction: null }],
      ["img:2K", { isEnabled: true, tierRestriction: "pro" }],
    ]),
    chargedOf: (id) => CHARGED[id] ?? null,
    plans: [
      { id: "basic", credits: 4500 },
      { id: "pro", credits: 23000 },
    ],
    packs: [{ id: "topup-10", credits: 3300 }],
    logos: new Map([["google", "https://cdn.example/google.svg"]]),
    ...over,
  }
}

const row = (key: string, modelId: string, priceId: string, over: Partial<PricingPageRow> = {}): PricingPageRow => ({
  key,
  modelId,
  priceId,
  shown: true,
  name: "",
  note: "",
  names: {},
  notes: {},
  ...over,
})

describe("cardModels", () => {
  it("keeps the admin's order: the first is the plan card's big number, the next three show, the rest are under more", () => {
    const rows = [
      row("a", "vid", "vid:8s:720p"),
      row("b", "img", "img"),
      row("c", "song", "song"),
      row("d", "tts", "tts"),
      row("e", "vid", "vid:8s:1080p"),
      row("f", "img", "img:2K"),
      row("g", "vid", "vid"),
    ]
    const cards = cardModels(rows, ctx())
    expect(cards.map((c) => c.priceId)).toEqual(["vid:8s:720p", "img", "song", "tts", "vid:8s:1080p", "img:2K", "vid"])
    // A plan card shows four (its big number first), as a pack card does.
    expect(cards.map((c) => c.planPlace)).toEqual(["headline", "shown", "shown", "shown", "more", "more", "more"])
    expect(cards.map((c) => c.packPlace)).toEqual(["shown", "shown", "shown", "shown", "more", "more", "more"])
  })

  it("leaves out a hidden row, a model that is gone, a request that is gone, one switched off and one that cannot be priced, without holding a place", () => {
    const rows = [
      row("hidden", "vid", "vid", { shown: false }),
      row("gone", "nope", "nope"),
      row("noreq", "img", "img:8K"),
      row("off", "vid", "vid:4s:480p"),
      row("unpriced", "song", "song"),
      row("ok", "img", "img"),
    ]
    const priceRows = new Map<string, PriceRowFacts>([["vid:4s:480p", { isEnabled: false, tierRestriction: null }]])
    const cards = cardModels(rows, ctx({ priceRows, chargedOf: (id) => (id === "song" ? null : (CHARGED[id] ?? null)) }))
    expect(cards.map((c) => c.priceId)).toEqual(["img"])
    expect(cards[0]!.planPlace).toBe("headline")
  })

  it("counts each plan and pack as its credits over the charged price, rounded down", () => {
    const [card] = cardModels([row("a", "vid", "vid:8s:720p")], ctx())
    expect(card).toMatchObject({ credits: 110, perPlan: { basic: 40, pro: 209 }, perPack: { "topup-10": 30 } })
  })

  it("counts 0 on a plan the model is held back from by its tier restriction", () => {
    const [card] = cardModels([row("a", "img", "img:2K")], ctx())
    expect(card!.perPlan).toEqual({ basic: 0, pro: 522 })
    // A pack is credits held with no plan: a model only a plan runs counts 0 there too.
    expect(card!.perPack).toEqual({ "topup-10": 0 })
  })

  it("leaves out a row whose request has a part the page cannot word, rather than state another request", () => {
    const cards = cardModels([row("gif", "vid", "vid:5s:gif-2"), row("ok", "vid", "vid:8s:720p")], ctx())
    expect(cards.map((c) => c.priceId)).toEqual(["vid:8s:720p"])
  })

  it("words a row by language: the language's own, else the one written for all, else the model's name", () => {
    const [card] = cardModels([row("a", "vid", "vid", { name: "Video", names: { he: "וידאו" }, note: "", notes: { de: "mit Ton" } })], ctx())
    expect(card!.name).toEqual({ default: "Video", byLocale: { he: "וידאו" } })
    expect(card!.note).toEqual({ default: "", byLocale: { de: "mit Ton" } })
    const [plain] = cardModels([row("a", "vid", "vid")], ctx())
    expect(plain!.name).toEqual({ default: "Vid One", byLocale: {} })
  })

  it("names the maker and its published mark", () => {
    const [video, image] = cardModels([row("a", "vid", "vid"), row("b", "img", "img")], ctx())
    expect(video).toMatchObject({ maker: { id: "google", name: "Google" }, logoUrl: "https://cdn.example/google.svg", kind: "video" })
    expect(image).toMatchObject({ maker: { id: "openai", name: "OpenAI" }, logoUrl: null, kind: "image" })
  })
})

describe("the full table", () => {
  it("lists each model at its catalog requests read whole, priced and switched on, never another model's id", () => {
    const ids = tableRequestsOf(VID, ctx()).map((r) => r.priceId)
    expect(ids).toEqual(["vid:8s:1080p", "vid:8s:720p"].sort())
    expect(ids).not.toContain("vid:5s:gif-2")
    expect(ids).not.toContain("other-addon:5s")
    // A price-list row named after the model but not in its catalog prices is offered to the admin, not listed in the table.
    expect(requestsOf(VID, ctx()).map((r) => r.priceId)).toContain("vid:4s:480p")
  })

  it("keeps the bare id where no other row states the same request", () => {
    expect(tableRequestsOf(IMG, ctx()).map((r) => r.priceId)).toEqual(["img", "img:2K"])
  })

  it("leaves the bare id out where a row states the same request more exactly, at the same price", () => {
    const seed = entry({ id: "seed", kind: "video", modes: ["t2v"], label: "Seed", defaultDuration: 8, pricing: [{ identifier: "seed", credits: 1 }, { identifier: "seed:8s:480p", credits: 1 }, { identifier: "seed:8s:720p", credits: 2 }] })
    const charged: Record<string, number> = { seed: 50, "seed:8s:480p": 50, "seed:8s:720p": 90 }
    expect(tableRequestsOf(seed, ctx({ chargedOf: (id) => charged[id] ?? null })).map((r) => r.priceId)).toEqual(["seed:8s:480p", "seed:8s:720p"])
    // At another price the bare id states a request of its own, and stays.
    expect(tableRequestsOf(seed, ctx({ chargedOf: (id) => ({ ...charged, seed: 60 })[id] ?? null })).map((r) => r.priceId)).toContain("seed")
  })

  it("leaves the bare id out for a model priced by a rate", () => {
    expect(tableRequestsOf(TTS, ctx()).map((r) => r.priceId)).toEqual(["tts:per-100-chars"])
    expect(tableRequestsOf(TTS, ctx({ chargedOf: (id) => (id === "tts:per-100-chars" ? null : (CHARGED[id] ?? null)) })).map((r) => r.priceId)).toEqual(["tts"])
  })

  it("leaves out the models an admin hid, and groups by kind in the catalog's order", () => {
    const rows = tableModels(new Set(["song"]), ctx())
    expect(rows.map((r) => r.kind)).toEqual(["video", "video", "image", "image", "voice"])
    expect(rows.some((r) => r.modelId === "song")).toBe(false)
    expect(rows.every((r) => r.note.default === "" && Object.keys(r.note.byLocale).length === 0)).toBe(true)
  })
})

describe("textOf", () => {
  it("sends the wording for all, and a language's own only where it differs", () => {
    expect(textOf("x", "")).toEqual({ default: "x", byLocale: {} })
    // A language's own wording is sent only where it differs from the one for all.
    expect(textOf("x", "All", { he: "All", de: " Alle ", es: "" })).toEqual({ default: "All", byLocale: { de: "Alle" } })
    expect(PRICING_PAGE_LOCALES).toContain("he")
  })
})

describe("planRunsEveryModel", () => {
  const rows = new Map<string, PriceRowFacts>([
    ["a", { isEnabled: true, tierRestriction: "standard" }],
    ["b", { isEnabled: false, tierRestriction: "business" }],
  ])
  it("is false for a plan below a switched-on row's tier restriction", () => {
    expect(planRunsEveryModel("basic", false, rows)).toBe(false)
    expect(planRunsEveryModel("standard", false, rows)).toBe(true)
  })
  it("ignores a row that is switched off", () => {
    expect(planRunsEveryModel("pro", false, rows)).toBe(true)
  })
})

describe("only what a customer can run today", () => {
  it("leaves out a request of a choice the model is not offered right now", () => {
    const hiddenOf = (id: string) => (id === "vid" ? { resolution: ["1080p"] } : null)
    expect(requestsOf(VID, ctx({ hiddenOf })).map((r) => r.priceId)).not.toContain("vid:8s:1080p")
    expect(tableRequestsOf(VID, ctx({ hiddenOf })).map((r) => r.priceId)).toEqual(["vid:8s:720p"])
    expect(cardModels([row("a", "vid", "vid:8s:1080p")], ctx({ hiddenOf }))).toEqual([])
  })

  it("leaves out an old spelling of an id (a retired model's id, priced as the model it runs as)", () => {
    const old = entry({ id: "seedance-2-extend", kind: "video", modes: ["extend"], label: "Old", pricing: [{ identifier: "seedance-2-extend:8s:720p", credits: 1 }] })
    expect(requestsOf(old, ctx({ chargedOf: () => 10 }))).toEqual([])
  })

  it("lists no retired model", () => {
    expect(listedCatalog(() => false).some((m) => m.id === "seedance" || m.id === "seedance-2-extend")).toBe(false)
  })

  it("lists a price id once, and a row a customer would read the same as one before it once", () => {
    const twin = entry({ id: "img-copy", kind: "image", modes: ["t2i"], label: "Img", maker: "openai", pricing: [{ identifier: "img-copy:2K", credits: 40 }, { identifier: "img:2K", credits: 40 }] })
    const rows = tableModels(new Set(["song", "tts", "vid"]), ctx({ catalog: [IMG, twin], chargedOf: (id) => ({ ...CHARGED, "img-copy:2K": 44 })[id] ?? null }))
    expect(rows.map((r) => r.priceId)).toEqual(["img", "img:2K"])
  })
})

describe("what a tool's row makes", () => {
  const UPSCALE = entry({
    id: "up",
    kind: "image",
    modes: ["upscale"],
    label: "Upscaler",
    pricing: [{ identifier: "up:4K", credits: 20 }],
  })
  const TRANSCRIBE = entry({ id: "stt-x", kind: "audio", modes: ["stt"], label: "Transcriber", pricing: [{ identifier: "stt-x", credits: 5 }] })

  it("is stated on a tool's row, with the size it makes in its setting; null where it is none of the three", () => {
    const c = ctx({ catalog: [VID, UPSCALE, TRANSCRIBE], priceRows: new Map([["vid:8s:720p", { isEnabled: true, tierRestriction: null }], ["up:4K", { isEnabled: true, tierRestriction: null }], ["stt-x", { isEnabled: true, tierRestriction: null }]]), chargedOf: (id) => ({ "vid:8s:720p": 100, "up:4K": 20, "stt-x": 5 })[id] ?? null })
    const rows = tableModels(new Set(), c)
    const up = rows.find((r) => r.modelId === "up")!
    expect(up).toMatchObject({ kind: "other", resultKind: "image", setting: { resolution: "4K" } })
    expect(rows.find((r) => r.modelId === "stt-x")).toMatchObject({ kind: "other", resultKind: null })
    // A model that makes what its kind says carries no such field.
    expect("resultKind" in rows.find((r) => r.modelId === "vid")!).toBe(false)
  })
})
