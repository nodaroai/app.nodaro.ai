// @test-watches backend/src/ee/billing/docs-price-settings.json
// @test-units-by-name names no node type: it reads routable video models' price rows by id
import { describe, expect, it } from "vitest"
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { defaultSendChargeRowId, defaultSendHdrAddonRowId, defaultSendPriceId, minimaxH3ReferenceBase, referenceInputPartRowId } from "../default-send-charge.js"
import { CANONICAL_DEFAULT_SENDS } from "../default-send-canonical.js"
import { applyMarkupPercent } from "../service-margin.js"
import { loadDocsPriceSettings } from "../docs-pricing.js"
import { DEFAULT_SEND_COST, defaultSendCostUsd } from "../../../providers/kie/default-send-cost.js"

/** The hosted deployment's markup (the settings every stated price is held to). */
const priceSettings = loadDocsPriceSettings()

/**
 * Every price row a routable model's plain default send is charged at (no
 * reference video), held to what the default provider bills for that send
 * (providers/kie/default-send-cost.ts): at the hosted markup, a row charged
 * below its send's cost is one the default send's cost check
 * (lib/default-run-gate.ts) stops. Such rows are listed here by name, on the
 * owner's word: since migration 913, every Wan 3.0 row (2-30 s, 480p / 720p /
 * 1080p), and every Seedance 2.5 row without a reference video (4-30 s at
 * 480p, 720p and 1080p, and its 480p draft) — 195 in all. Their runs go to
 * the default provider only where its price covers them.
 */
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

const APPROVED_BELOW_COST: readonly string[] = [
  ...["480p", "720p", "1080p"].flatMap((res) => range(2, 30).map((s) => `wan-3:${s}s:${res}`)),
  ...["480p", "720p", "1080p"].flatMap((res) => range(4, 30).map((s) => `seedance-2-5:${s}s:${res}`)),
  ...range(4, 30).map((s) => `seedance-2-5:${s}s:480p (draft)`),
]

interface Send {
  readonly provider: string
  readonly body: Readonly<Record<string, unknown>>
}

/** Each model's plain sends: every length and resolution, a draft where there is one, and an Auto length (the one canonical list). */
const BASE_SENDS: readonly Send[] = CANONICAL_DEFAULT_SENDS

/**
 * Every shape a runner sends a plain run in: each send above as it is, with
 * sound off, from a start frame (image-to-video), and with its length as a
 * string. (Every runner sends a resolution, so a body without one is not a
 * shape any of them sends.)
 */
const SENDS: readonly Send[] = BASE_SENDS.flatMap((s) => [
  s,
  { provider: s.provider, body: { ...s.body, [s.provider === "pixverse-v7" ? "generate_audio_switch" : "generate_audio"]: false } },
  s.provider === "pixverse-v7"
    ? { provider: s.provider, body: { ...s.body, image_urls: ["https://cdn.example/frame.png"] } }
    : { provider: s.provider, body: { ...s.body, first_frame_url: "https://cdn.example/frame.png" } },
  { provider: s.provider, body: { ...s.body, duration: String(s.body.duration) } },
])

function chargedOf(send: Send): { priceId: string; charged: number } | null {
  const priceId = defaultSendPriceId(send.provider, send.body)
  const base = priceId === null ? undefined : STATIC_CREDIT_COSTS[priceId]
  return priceId === null || base === undefined ? null : { priceId, charged: applyMarkupPercent(base, priceSettings.cost_markup_percent) }
}

describe("the default send's cost check against every plain price row of a routable model", () => {
  it("covers every model with a cost entry, in every shape", () => {
    expect([...new Set(SENDS.map((s) => s.provider))].sort()).toEqual(Object.keys(DEFAULT_SEND_COST).sort())
    // Wan 3.0 and Prime: 2 × (29 lengths + Auto) × 3 sizes = 180; HappyWan and Prime: 2 × (44 lengths + Auto) × 3 sizes = 270;
    // Seedance 2.5: (27 + Auto) × (4 sizes + a draft) = 140; Flash: (27 + Auto) × 2 sizes = 56; MiniMax H3: 12 lengths × 2 sizes = 24.
    // PixVerse V7: 58 lengths × 4 sizes = 232. Kling 4.5 Preview: 43 lengths × 2 sizes = 86.
    // HappyWan Prime at 4K (decided 2026-12-19): 44 lengths + Auto = 45.
    // Muse Video 2.0: 27 lengths + Auto at 720p = 28.
    // 1061 plain sends, each in 4 shapes.
    expect(BASE_SENDS.length).toBe(1061)
    expect(SENDS.length).toBe(4244)
  })

  it("every send prices on a row and has a cost", () => {
    const missing = SENDS.filter((s) => chargedOf(s) === null || defaultSendCostUsd(s.provider, s.body) === null)
    expect(missing.map((s) => `${s.provider} ${JSON.stringify(s.body)}`)).toEqual([])
  })

  it("no row is charged below its send's cost, but the ones approved by name", () => {
    const below = new Set<string>()
    for (const send of SENDS) {
      const priced = chargedOf(send)!
      const cost = defaultSendCostUsd(send.provider, send.body)!
      if (priced.charged * CREDIT_BASE_USD + 1e-9 < cost) below.add(`${priced.priceId}${send.body.draft === true ? " (draft)" : ""}`)
    }
    expect([...below].sort()).toEqual([...APPROVED_BELOW_COST].sort())
  })
})

/**
 * HappyWan Prime's HDR sends (4K only, decided 2026-12-19): charged the clip's
 * 4K row and the HDR add-on's row on the same output seconds, marked up once
 * at the send's own price id, as the run is held (`withVideoHdrAddon`). Every
 * length and Auto, from words and from a start frame, is held to its cost.
 */
describe("the default send's cost check against HappyWan Prime's HDR sends", () => {
  const HDR_SENDS: readonly Send[] = [...range(2, 45), -1].flatMap((duration) => [
    { provider: "happywan-prime", body: { prompt: "p", duration, resolution: "4K", dynamic_range: "hdr" } },
    { provider: "happywan-prime", body: { prompt: "p", duration, resolution: "4K", dynamic_range: "hdr", first_frame_url: "https://cdn.example/frame.png" } },
  ])

  it("prices the add-on on the output seconds (Auto: the 45 s held), and an SDR or smaller send has none", () => {
    expect(defaultSendHdrAddonRowId("happywan-prime", { duration: 8, resolution: "4K", dynamic_range: "hdr" })).toBe("happywan-prime-hdr:8s:4k")
    expect(defaultSendHdrAddonRowId("happywan-prime", { duration: -1, resolution: "4K", dynamic_range: "hdr" })).toBe("happywan-prime-hdr:45s:4k")
    expect(defaultSendHdrAddonRowId("happywan-prime", { duration: 8, resolution: "4K", dynamic_range: "sdr" })).toBeUndefined()
    expect(defaultSendHdrAddonRowId("happywan-prime", { duration: 8, resolution: "1080P", dynamic_range: "hdr" })).toBeUndefined()
    expect(defaultSendHdrAddonRowId("happywan", { duration: 8, resolution: "1080P", dynamic_range: "hdr" })).toBeUndefined()
  })

  it("no HDR send is charged below its cost", () => {
    const below: string[] = []
    for (const send of HDR_SENDS) {
      const priceId = defaultSendPriceId(send.provider, send.body)!
      const hdrId = defaultSendHdrAddonRowId(send.provider, send.body)!
      expect(STATIC_CREDIT_COSTS[priceId], priceId).toBeDefined()
      expect(STATIC_CREDIT_COSTS[hdrId], hdrId).toBeDefined()
      const charged = applyMarkupPercent(STATIC_CREDIT_COSTS[priceId]! + STATIC_CREDIT_COSTS[hdrId]!, priceSettings.cost_markup_percent)
      const cost = defaultSendCostUsd(send.provider, send.body)
      expect(cost, JSON.stringify(send.body)).not.toBeNull()
      if (charged * CREDIT_BASE_USD + 1e-9 < cost!) below.push(`${priceId} + ${hdrId}`)
      // HDR costs more than the same SDR send: the add-on is never free on the provider.
      expect(cost!).toBeGreaterThan(defaultSendCostUsd(send.provider, { ...send.body, dynamic_range: "sdr" })!)
    }
    expect(below).toEqual([])
  })
})

/**
 * Wan 3.0 sends WITH reference clips (decided 2026-12-08): the customer is
 * charged the row of ceil(output + clips) seconds, marked up at the send's own
 * price id, and the provider bills those same seconds. Every legal shape —
 * each output length, each resolution, one clip and two, whole and
 * fractional clip lengths, up to the 15 s clip total and the 30 s cap — is
 * held to its cost: none is charged below it.
 */
describe("the default send's cost check against Wan 3.0 sends with reference clips", () => {
  // A null is a clip whose length is not known: held, charged and costed at the most it can be (15 s).
  const clipSets: ReadonlyArray<ReadonlyArray<number | null>> = [[1], [3.2], [5], [9.99], [15], [4, 4.5], [7.5, 7.5], [null], [4, null], [null, null]]
  const knownSec = (clips: ReadonlyArray<number | null>) => clips.reduce<number>((a, b) => a + (b ?? 0), 0)
  const REF_SENDS = ["wan-3", "wan-3-prime"].flatMap((provider) =>
    range(2, 29).flatMap((duration) => ["480P", "720P", "1080P"].flatMap((resolution) =>
      clipSets
        .filter((clips) => duration + knownSec(clips) <= 30)
        .map((clips) => ({
          provider,
          body: { prompt: "p", duration, resolution, reference_video_urls: clips.map((_, i) => `https://cdn.example/r${i}.mp4`) },
          facts: { referenceVideoSec: clips },
        })))))

  const chargedWithClips = (send: (typeof REF_SENDS)[number]) => {
    const priceId = defaultSendPriceId(send.provider, send.body)!
    const rowId = defaultSendChargeRowId(send.provider, send.body, send.facts)!
    // Marked up once at the send's own price id, as its run is held.
    return { rowId, charged: applyMarkupPercent(STATIC_CREDIT_COSTS[rowId]!, priceSettings.cost_markup_percent), priceId }
  }

  it("covers both models, every length and size, with clips", () => {
    expect(new Set(REF_SENDS.map((s) => s.provider))).toEqual(new Set(["wan-3", "wan-3-prime"]))
    expect(REF_SENDS.length).toBeGreaterThan(800)
  })

  it("charges the row of ceil(output + clips) seconds, never the output's row", () => {
    const send = REF_SENDS.find((s) => s.provider === "wan-3" && s.body.duration === 5 && s.body.resolution === "720P" && s.facts.referenceVideoSec[0] === 3.2)!
    expect(chargedWithClips(send)).toMatchObject({ priceId: "wan-3:5s:720p", rowId: "wan-3:9s:720p" })
  })

  // The rule: a send with clips is charged and costed for the SAME billed seconds (the row of ceil(output + clips)),
  // so it is below its cost exactly when that row's own plain send is — and only a row approved above by name may be.
  // Since migration 913 that is every Wan 3.0 row; Wan 3.0 Prime's rows are never below.
  it("no send is charged below its cost, but where it is charged at a row approved by name above", () => {
    const approved = new Set(APPROVED_BELOW_COST)
    const below: Array<{ rowId: string; at: string }> = []
    for (const send of REF_SENDS) {
      const { rowId, charged } = chargedWithClips(send)
      const cost = defaultSendCostUsd(send.provider, send.body, send.facts)
      expect(cost, `${send.provider} ${JSON.stringify(send.body)}`).not.toBeNull()
      if (charged * CREDIT_BASE_USD + 1e-9 < cost!) below.push({ rowId, at: `${rowId} for ${JSON.stringify(send.facts.referenceVideoSec)}` })
    }
    expect(below.filter((b) => !approved.has(b.rowId)).map((b) => b.at)).toEqual([])
    expect(below.every((b) => b.rowId.startsWith("wan-3:"))).toBe(true)
    // And every such send is one of the approved rows' plain sends billed longer: the same row, below by the same rule.
    expect(below.length).toBeGreaterThan(0)
  })

  it("MiniMax H3 prices its plain sends at its own rows, 2K without a size segment", () => {
    expect(defaultSendPriceId("minimax-h3", { prompt: "p", duration: 8, resolution: "2K" })).toBe("minimax-h3:8s")
    expect(defaultSendPriceId("minimax-h3", { prompt: "p", duration: 8, resolution: "768P" })).toBe("minimax-h3:8s:768p")
  })

  it("a clip whose length is not known is still checked: charged at the row it is held at, costed at the most it can cost", () => {
    const body = { prompt: "p", duration: 5, resolution: "720P", reference_video_urls: ["https://cdn.example/r.mp4"] }
    for (const facts of [{ referenceVideoSec: [null] }, {}]) {
      expect(defaultSendChargeRowId("wan-3", body, facts)).toBe("wan-3:20s:720p")
      expect(defaultSendCostUsd("wan-3", body, facts)).not.toBeNull()
    }
    // Past 30 s with the worst case: the 30 s row, never a row that does not exist.
    expect(defaultSendChargeRowId("wan-3", { ...body, duration: 25 }, {})).toBe("wan-3:30s:720p")
  })
})

/**
 * MiniMax H3 sends with references: the customer is charged as the run is
 * held (`minimaxH3BaseCredits`: the size's per-second rate × output + clips,
 * plus each reference image past the first five), marked up once at the send's
 * own price id, and the provider bills the same seconds and images. Every
 * length, both sizes, measured and unmeasured clips, and image counts past the
 * free five are held to their cost.
 */
describe("the default send's cost check against MiniMax H3 sends with references", () => {
  const clipSets: ReadonlyArray<ReadonlyArray<number | null>> = [[], [2], [3.2], [7.5, 7.5], [5, 5, 5], [null], [4, null], [null, null, null]]
  const SENDS_WITH_REFS = range(4, 15).flatMap((duration) => ["2K", "768P"].flatMap((resolution) =>
    clipSets.flatMap((clips) => [1, 5, 6, 9].map((images) => ({
      body: {
        prompt: "p", duration, resolution,
        reference_image_urls: Array.from({ length: images }, (_, i) => `https://cdn.example/i${i}.png`),
        ...(clips.length > 0 ? { reference_video_urls: clips.map((_, i) => `https://cdn.example/r${i}.mp4`) } : {}),
      },
      facts: { referenceVideoSec: clips },
    })))))

  it("is charged at the send's own price id and costed for every clip and image", () => {
    const below: string[] = []
    for (const send of SENDS_WITH_REFS) {
      const cost = defaultSendCostUsd("minimax-h3", send.body, send.facts)
      expect(cost, JSON.stringify(send.body)).not.toBeNull()
      const priceId = defaultSendPriceId("minimax-h3", send.body)
      expect(priceId, JSON.stringify(send.body)).toBe(defaultSendPriceId("minimax-h3", { prompt: "p", duration: send.body.duration, resolution: send.body.resolution }))
      // Charged as held (with clips or images past the free five), else at its own row; marked up once at its price id.
      const base = minimaxH3ReferenceBase("minimax-h3", send.body, send.facts) ?? STATIC_CREDIT_COSTS[priceId!]!
      const charged = applyMarkupPercent(base, priceSettings.cost_markup_percent)
      if (charged * CREDIT_BASE_USD + 1e-9 < cost!) below.push(`${priceId} ${JSON.stringify(send.facts.referenceVideoSec)} ${send.body.reference_image_urls.length} images`)
    }
    expect(below).toEqual([])
  })

  it("a send with clips or images past the free five is held at the run's own rule; a plain one at its row", () => {
    const body = { prompt: "p", duration: 6, resolution: "2K", reference_image_urls: ["https://cdn.example/i.png"], reference_video_urls: ["https://cdn.example/r.mp4"] }
    // 6 s + an unmeasured clip (15 s) at 2K's 32.5 base a second.
    expect(minimaxH3ReferenceBase("minimax-h3", body, {})).toBe(Math.ceil(32.5 * 21))
    expect(minimaxH3ReferenceBase("minimax-h3", body, { referenceVideoSec: [4] })).toBe(Math.ceil(32.5 * 10))
    expect(minimaxH3ReferenceBase("minimax-h3", { prompt: "p", duration: 6, resolution: "2K", reference_image_urls: ["https://cdn.example/i.png"] })).toBeUndefined()
    expect(minimaxH3ReferenceBase("wan-3", body)).toBeUndefined()
  })

  it("clips not measured are charged for the seconds they are costed at: 15 s together, however many there are", () => {
    const send = (clips: ReadonlyArray<number | null>) => [
      { prompt: "p", duration: 6, resolution: "2K", reference_video_urls: clips.map((_, i) => `https://cdn.example/r${i}.mp4`) },
      { referenceVideoSec: clips },
    ] as const
    for (const clips of [[null], [4, null], [null, null], [null, null, null]]) {
      expect(minimaxH3ReferenceBase("minimax-h3", ...send(clips)), JSON.stringify(clips)).toBe(Math.ceil(32.5 * 21))
      expect(defaultSendCostUsd("minimax-h3", ...send(clips)), JSON.stringify(clips)).toBe(defaultSendCostUsd("minimax-h3", ...send([15])))
    }
  })
})

/**
 * HappyWan sends with reference clips: the customer is charged the output's
 * own row plus the input part's row of the clips' seconds (rounded up, at most
 * the 45 s clip total; Prime's clips at their own lower rate), marked up once
 * at the send's own price id, and the provider bills the same output and clip
 * seconds. Every length and size, measured and unmeasured clips, up to the 45 s
 * clip total, is held to its cost: none is charged below it.
 */
describe("the default send's cost check against HappyWan sends with reference clips", () => {
  const clipSets: ReadonlyArray<ReadonlyArray<number | null>> = [[2], [3.2], [9.99], [45], [20, 25], [10, 10, 10, 10, 5], [null], [4, null]]
  const REF_SENDS = ["happywan", "happywan-prime"].flatMap((provider) =>
    [...range(2, 45), -1].flatMap((duration) => ["480P", "720P", "1080P"].flatMap((resolution) =>
      clipSets.map((clips) => ({
        provider,
        body: { prompt: "p", duration, resolution, reference_video_urls: clips.map((_, i) => `https://cdn.example/r${i}.mp4`) },
        facts: { referenceVideoSec: clips },
      })))))

  it("charges the output's row plus the clips' part, never one row of their sum", () => {
    const body = { prompt: "p", duration: 5, resolution: "720P", reference_video_urls: ["https://cdn.example/r.mp4"] }
    expect(defaultSendPriceId("happywan", body)).toBe("happywan:5s:720p")
    expect(referenceInputPartRowId("happywan", body, { referenceVideoSec: [3.2] })).toBe("happywan:4s:720p")
    expect(referenceInputPartRowId("happywan-prime", body, { referenceVideoSec: [3.2] })).toBe("happywan-prime-ref-video:4s:720p")
    // A clip not measured is held at the most the model takes (45 s).
    expect(referenceInputPartRowId("happywan", body, {})).toBe("happywan:45s:720p")
    expect(referenceInputPartRowId("happywan", { prompt: "p", duration: 5, resolution: "720P" })).toBeUndefined()
    expect(referenceInputPartRowId("wan-3", body, { referenceVideoSec: [3.2] })).toBeUndefined()
  })

  it("no send is charged below its cost", () => {
    const below: string[] = []
    for (const send of REF_SENDS) {
      const priceId = defaultSendPriceId(send.provider, send.body)
      expect(priceId, `${send.provider} ${JSON.stringify(send.body)}`).not.toBeNull()
      const partId = referenceInputPartRowId(send.provider, send.body, send.facts)!
      const base = STATIC_CREDIT_COSTS[priceId!]! + STATIC_CREDIT_COSTS[partId]!
      const charged = applyMarkupPercent(base, priceSettings.cost_markup_percent)
      const cost = defaultSendCostUsd(send.provider, send.body, send.facts)
      expect(cost, `${send.provider} ${JSON.stringify(send.body)}`).not.toBeNull()
      if (charged * CREDIT_BASE_USD + 1e-9 < cost!) below.push(`${priceId} + ${partId} for ${JSON.stringify(send.facts.referenceVideoSec)}`)
    }
    expect(below).toEqual([])
  })
})
