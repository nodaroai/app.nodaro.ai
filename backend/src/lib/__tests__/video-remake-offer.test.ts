import { NODARO_MOTION_ENGINES, VIDEO_REMAKE_CHOICE_IDS } from "@nodaro/shared/models"
import { describe, expect, it, vi } from "vitest"
import {
  VIDEO_REMAKE_OFFER_IDS,
  VIDEO_REMAKE_OFFER_LISTED_IDS,
  VIDEO_REMAKE_OFFER_RULES,
  offeredUnderRule,
  parseVideoRemakeOffer,
  videoRemakeOfferSchema,
} from "../video-remake-offer.js"

/**
 * Where each Video Remake engine and choice is offered: one rule per id. A
 * `declared` id is offered wherever the loaded engine package declares it (as
 * every engine and Flash choice always was); a `listed` id only where the
 * package declares it AND the `video_remake_offer` row lists this
 * environment. No row, a malformed one, or a deployment with no name of its
 * own: a listed id is offered nowhere, and nothing throws.
 */
describe("VIDEO_REMAKE_OFFER_RULES", () => {
  it("states a rule for every engine and every choice, and nothing else", () => {
    expect(Object.keys(VIDEO_REMAKE_OFFER_RULES).sort()).toEqual([...NODARO_MOTION_ENGINES, ...VIDEO_REMAKE_CHOICE_IDS].sort())
    expect(VIDEO_REMAKE_OFFER_IDS).toEqual([...NODARO_MOTION_ENGINES, ...VIDEO_REMAKE_CHOICE_IDS])
  })

  it("keeps every engine and choice from before Nodaro Wave declared, and lists Nodaro Wave and its Prime choice", () => {
    expect(VIDEO_REMAKE_OFFER_RULES).toEqual({
      "nodaro-prism": "declared",
      "nodaro-pulse": "declared",
      "nodaro-wave": "listed",
      "nodaro-prism-flash": "declared",
      "nodaro-pulse-flash": "declared",
      "nodaro-wave-prime": "listed",
    })
    expect(VIDEO_REMAKE_OFFER_LISTED_IDS).toEqual(["nodaro-wave", "nodaro-wave-prime"])
  })
})

describe("offeredUnderRule", () => {
  const row = { "nodaro-wave": { environments: ["staging"] }, "nodaro-wave-prime": { environments: ["staging", "production"] } }

  it("offers a declared id wherever the package declares it, whatever the row and the environment", () => {
    for (const offer of [null, undefined, {}, row]) {
      for (const env of [undefined, "staging", "production"]) {
        expect(offeredUnderRule("nodaro-prism", true, offer, env)).toBe(true)
        expect(offeredUnderRule("nodaro-pulse-flash", true, offer, env)).toBe(true)
        expect(offeredUnderRule("nodaro-pulse", false, offer, env)).toBe(false)
      }
    }
  })

  it("offers a listed id only where the package declares it and the row lists this environment", () => {
    expect(offeredUnderRule("nodaro-wave", true, row, "staging")).toBe(true)
    expect(offeredUnderRule("nodaro-wave", true, row, "production")).toBe(false)
    expect(offeredUnderRule("nodaro-wave", false, row, "staging")).toBe(false)
    expect(offeredUnderRule("nodaro-wave-prime", true, row, "production")).toBe(true)
  })

  it("offers a listed id nowhere with no row, or on a deployment with no name of its own", () => {
    for (const offer of [null, undefined, {}]) expect(offeredUnderRule("nodaro-wave", true, offer, "staging")).toBe(false)
    expect(offeredUnderRule("nodaro-wave", true, row, undefined)).toBe(false)
    expect(offeredUnderRule("nodaro-wave-prime", true, row, undefined)).toBe(false)
  })
})

describe("parseVideoRemakeOffer", () => {
  it("reads a row of listed ids, each with its environments", () => {
    const value = { "nodaro-wave": { environments: ["staging"] }, "nodaro-wave-prime": { environments: [] } }
    expect(parseVideoRemakeOffer(value)).toEqual(value)
  })

  it("reads a malformed row as no row, with at most a warning and never a throw", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      for (const value of [null, undefined, "on", 3, ["nodaro-wave"], true]) {
        expect(() => parseVideoRemakeOffer(value)).not.toThrow()
        expect(parseVideoRemakeOffer(value)).toBeNull()
      }
    } finally {
      warn.mockRestore()
    }
  })

  it("drops an entry it cannot read, and a key that is not a listed id, keeping the rest", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      expect(parseVideoRemakeOffer({
        "nodaro-wave": { environments: "staging" },
        "nodaro-wave-prime": { environments: ["staging"] },
        "nodaro-prism": { environments: ["staging"] },
        "nodaro-future": { environments: ["staging"] },
      })).toEqual({ "nodaro-wave-prime": { environments: ["staging"] } })
      expect(parseVideoRemakeOffer({ "nodaro-wave": { environments: ["staging", 4] } })).toEqual({})
      expect(parseVideoRemakeOffer({ "nodaro-wave": { environments: ["staging"], extra: 1 } })).toEqual({ "nodaro-wave": { environments: ["staging"] } })
    } finally {
      warn.mockRestore()
    }
  })
})

describe("videoRemakeOfferSchema (what the admin route saves)", () => {
  it("takes listed ids only, each with a list of environment names", () => {
    expect(videoRemakeOfferSchema.safeParse({ "nodaro-wave": { environments: ["staging"] } }).success).toBe(true)
    expect(videoRemakeOfferSchema.safeParse({}).success).toBe(true)
    expect(videoRemakeOfferSchema.safeParse({ "nodaro-prism": { environments: ["staging"] } }).success).toBe(false)
    expect(videoRemakeOfferSchema.safeParse({ "nodaro-prism-flash": { environments: ["staging"] } }).success).toBe(false)
    expect(videoRemakeOfferSchema.safeParse({ happywan: { environments: ["staging"] } }).success).toBe(false)
    expect(videoRemakeOfferSchema.safeParse({ "nodaro-wave": { environments: ["Staging!"] } }).success).toBe(false)
    expect(videoRemakeOfferSchema.safeParse({ "nodaro-wave": { environments: ["staging"], extra: true } }).success).toBe(false)
  })
})
