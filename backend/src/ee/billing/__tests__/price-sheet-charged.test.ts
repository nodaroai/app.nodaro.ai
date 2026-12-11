/**
 * The admin price sheet in charged prices (ee/billing/price-sheet-charged.ts
 * `chargedSheetOf`), which is served only where the deployment hides its
 * provider details: what each row prices names its model as discovery text,
 * so a catalog label that says where a model runs ("Runway (via KIE)") names
 * no provider there. Everything else each row's `what` says is served as it
 * was, and the sheet read is never changed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChargedPricing } from "../charged-price-entry.js"
import type { PriceSheet } from "../price-sheet-read.js"
import type { PriceSheetRow } from "../price-sheet.js"
import type { PriceSheetWhat } from "../price-sheet-what.js"

vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))

const { chargedSheetOf } = await import("../price-sheet-charged.js")

/** What a price id prices, its model named `modelName`. */
const what = (modelId: string, modelName: string): PriceSheetWhat => ({
  modelId,
  modelName,
  kind: "video",
  seconds: 5,
  resolution: "720p",
  quality: null,
  withReference: false,
  withAudio: false,
  unit: { kind: "result" },
  clean: true,
})

const row = (id: string, priced: PriceSheetWhat | null): PriceSheetRow => ({
  id,
  category: "video",
  what: priced,
  isEnabled: true,
  baseCredits: 30,
  chargedCredits: 33,
  routed: false,
  routeBaseCredits: null,
  seededBaseCredits: 30,
  adminLocked: false,
  floorCredits: null,
  yields: { standard: 333 },
})

const VIA = what("runway-kie", "Runway (via KIE)")
const PLAIN = what("kling-3.0", "Kling 3.0")
const SHEET: PriceSheet = {
  plans: [{ id: "standard", name: "Standard", monthlyCredits: 11000 }],
  plansFrom: "on-sale",
  rows: [row("runway-kie", VIA), row("kling-3.0:5s", PLAIN), row("unknown:id", null)],
}

/** Charged at the stored price, every price typed here. */
const PRICING: ChargedPricing = {
  charged: (_id, base) => base,
  editable: () => true,
  entryFor: () => ({ kind: "fixed" }),
}

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("chargedSheetOf: what each row prices", () => {
  it("names a model whose catalog label says where it runs without the provider", () => {
    const served = chargedSheetOf(SHEET, PRICING)
    expect(served.rows[0]!.what).toStrictEqual({ ...VIA, modelName: "Runway" })
  })

  it("serves every other part of what a row prices as read: a label naming no provider is the same object, and none stays none", () => {
    const served = chargedSheetOf(SHEET, PRICING)
    expect(served.rows[1]!.what).toBe(PLAIN)
    expect(served.rows[2]!.what).toBeNull()
    expect(served.rows.map((r) => r.id)).toEqual(["runway-kie", "kling-3.0:5s", "unknown:id"])
  })

  it("leaves the sheet it was given as it was", () => {
    const before = JSON.stringify(SHEET)
    chargedSheetOf(SHEET, PRICING)
    expect(JSON.stringify(SHEET)).toBe(before)
    expect(VIA.modelName).toBe("Runway (via KIE)")
  })
})
