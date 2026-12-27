import { describe, expect, it } from "vitest"
import { baseOfCharged, heldWithoutAddon } from "../charged-base.js"
import { applyServiceMarkup } from "../service-margin.js"

/**
 * What a run is charged once an add-on its hold was sized for was not
 * delivered (ee/billing/charged-base.ts). The hold is marked up once over the
 * whole base, so the answer must be what the run would have been held at
 * without the add-on: no part of it may stay charged, and nothing more may
 * come off.
 */
const markup = (percent: number, services: Record<string, number> = {}) => ({ cost_markup_percent: percent, service_margin_percent: services })
const ID = "kling:5s"

describe("heldWithoutAddon", () => {
  it.each([
    // [clip base, add-on base, markup %, hold, charged without the add-on]
    [200, 30, 10, 253, 220],
    [205, 25, 10, 253, 226],
    [160, 40, 10, 220, 176],
    [160, 40, 0, 200, 160],
    [14, 3, 25, 22, 18],
  ])("clip %i + add-on %i at %i %%: held %i, charged %i", (clip, addon, percent, hold, charged) => {
    const settings = markup(percent)
    expect(applyServiceMarkup(clip + addon, settings, ID)).toBe(hold)
    expect(heldWithoutAddon(hold, addon, settings, ID)).toBe(charged)
  })

  it("is what the clip alone would have been held at, for every whole price, add-on and markup", () => {
    for (const percent of [0, 1, 7, 10, 25, 33, 50, 100]) {
      const settings = markup(percent)
      for (let clip = 1; clip <= 400; clip += 7) {
        for (const addon of [1, 3, 20, 25, 30, 40, 110]) {
          const hold = applyServiceMarkup(clip + addon, settings, ID)
          const charged = heldWithoutAddon(hold, addon, settings, ID)
          if (charged !== applyServiceMarkup(clip, settings, ID)) expect.fail(`${clip} + ${addon} at ${percent} %: held ${hold}, charged ${charged}`)
          expect(charged).toBeLessThan(hold)
        }
      }
    }
  })

  it("takes the markup of the run's own price id: a service's own margin, when it has one", () => {
    const settings = markup(10, { kling: 30 })
    expect(heldWithoutAddon(applyServiceMarkup(200, settings, "kling:5s"), 40, settings, "kling:5s")).toBe(208)
    expect(heldWithoutAddon(applyServiceMarkup(200, settings, "minimax-h3:6s"), 40, settings, "minimax-h3:6s")).toBe(176)
  })

  it("never goes below 0, and a hold of 0 (a step already paid for) stays 0", () => {
    expect(heldWithoutAddon(33, 40, markup(10), ID)).toBe(0)
    expect(heldWithoutAddon(44, 40, markup(10), ID)).toBe(0)
    expect(heldWithoutAddon(0, 40, markup(10), ID)).toBe(0)
  })

  it("nothing to take off leaves the hold as it is, whatever it was marked up from", () => {
    for (const addon of [0, -5, Number.NaN]) expect(heldWithoutAddon(109, addon, markup(10), ID)).toBe(109)
  })

  it("a hold no whole price marks up to never comes back higher than it was", () => {
    // At 10 %, 12 is such a hold (10 is held at 11, 11 at 13).
    for (let hold = 1; hold <= 300; hold++) {
      expect(heldWithoutAddon(hold, 1, markup(10), ID)).toBeLessThanOrEqual(hold)
      expect(applyServiceMarkup(baseOfCharged(hold, markup(10), ID), markup(10), ID)).toBeLessThanOrEqual(hold)
    }
  })
})
