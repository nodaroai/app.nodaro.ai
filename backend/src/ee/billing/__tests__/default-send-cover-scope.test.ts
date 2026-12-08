// @test-watches backend/src/ee/billing/docs-price-settings.json
// @test-units-by-name names no node type: it reads routable video models' price rows by id
import { describe, expect, it } from "vitest"
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { defaultSendPriceId } from "../default-send-charge.js"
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
 * (lib/default-run-gate.ts) would stop. Such rows are listed here by name, on
 * the owner's word; with the prices as they are, none is.
 */
const APPROVED_BELOW_COST: readonly string[] = []

interface Send {
  readonly provider: string
  readonly body: Readonly<Record<string, unknown>>
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** Each model's plain sends: every length and resolution, a draft where there is one, and an Auto length. */
const BASE_SENDS: readonly Send[] = [
  ...["wan-3", "wan-3-prime"].flatMap((provider) => [
    ...range(2, 30).flatMap((duration) => ["480P", "720P", "1080P"].map((resolution) => ({ provider, body: { prompt: "p", duration, resolution } }))),
    ...["480P", "720P", "1080P"].map((resolution) => ({ provider, body: { prompt: "p", duration: -1, resolution } })),
  ]),
  ...[...range(4, 30), -1].flatMap((duration) => [
    ...["480p", "720p", "1080p", "4k"].map((resolution) => ({ provider: "seedance-2-5", body: { prompt: "p", duration, resolution } })),
    { provider: "seedance-2-5", body: { prompt: "p", duration, resolution: "480p", draft: true } },
    ...["480p", "720p"].map((resolution) => ({ provider: "seedance-2-5-flash", body: { prompt: "p", duration, resolution } })),
  ]),
]

/**
 * Every shape a runner sends a plain run in: each send above as it is, with
 * sound off, from a start frame (image-to-video), and with its length as a
 * string. (Every runner sends a resolution, so a body without one is not a
 * shape any of them sends.)
 */
const SENDS: readonly Send[] = BASE_SENDS.flatMap((s) => [
  s,
  { provider: s.provider, body: { ...s.body, generate_audio: false } },
  { provider: s.provider, body: { ...s.body, first_frame_url: "https://cdn.example/frame.png" } },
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
    // Wan 3.0 and Prime: 2 × (29 lengths + Auto) × 3 sizes = 180; Seedance 2.5: (27 + Auto) × (4 sizes + a draft) = 140;
    // Flash: (27 + Auto) × 2 sizes = 56. 376 plain sends, each in 4 shapes.
    expect(BASE_SENDS.length).toBe(376)
    expect(SENDS.length).toBe(1504)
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
