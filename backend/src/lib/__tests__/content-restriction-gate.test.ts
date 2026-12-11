/**
 * The restriction gate (lib/content-restriction-gate.ts): every address in a
 * request's input data is read, one of ours decoded to its key, the set as
 * this server knows it now asked (never waited on), and the first restricted
 * key answered; another host's address, or no address, is nothing. The
 * decoder and the set are loaded only when an address is there to decode.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const fake = vi.hoisted(() => ({ restricted: new Set<string>(), setLoads: 0, decoderLoads: 0, asked: 0 }))

vi.mock("../content-restriction-set.js", () => {
  fake.setLoads++
  return {
    restrictedKeysNow: vi.fn(() => {
      fake.asked++
      return fake.restricted
    }),
  }
})
vi.mock("../content-restriction-address.js", () => {
  fake.decoderLoads++
  return {
    restrictedKeyOfAddress: (url: string) => (url.startsWith("https://cdn.example.test/") ? url.slice("https://cdn.example.test/".length).split("?")[0] : null),
  }
})

import { CONTENT_RESTRICTION_POLICY_ID, inputAddresses, restrictedInputKey } from "../content-restriction-gate.js"

beforeEach(() => {
  fake.restricted.clear()
  fake.asked = 0
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
})

describe("inputAddresses", () => {
  it("reads every http(s) address, nested or listed, each once, and nothing else", () => {
    expect(inputAddresses({ prompt: "a cat", n: 3, refs: [{ url: "https://a.test/1" }, "http://b.test/2"], again: "https://a.test/1", off: "ftp://c.test" }))
      .toEqual(["https://a.test/1", "http://b.test/2"])
  })
})

describe("restrictedInputKey", () => {
  it("answers nothing for no input, and loads nothing for an input with no address", async () => {
    expect(await restrictedInputKey(null)).toBeNull()
    expect(await restrictedInputKey({ prompt: "a cat" })).toBeNull()
    expect(fake.decoderLoads).toBe(0)
    expect(fake.setLoads).toBe(0)
  })

  it("asks the set only for an address of ours, and answers nothing for one that is not restricted", async () => {
    expect(await restrictedInputKey({ imageUrl: "https://elsewhere.test/a.png" })).toBeNull()
    expect(fake.asked).toBe(0)
    expect(await restrictedInputKey({ imageUrl: "https://cdn.example.test/free.png" })).toBeNull()
    expect(fake.asked).toBe(1)
  })

  it("finds a restricted address anywhere in the input, decorated or nested", async () => {
    fake.restricted.add("videos/evidence.mp4")
    expect(await restrictedInputKey({ videoUrl: "https://cdn.example.test/videos/evidence.mp4?download=1" })).toBe("videos/evidence.mp4")
    expect(await restrictedInputKey({ refs: [{ url: "https://cdn.example.test/videos/evidence.mp4" }] })).toBe("videos/evidence.mp4")
  })

  it("refuses an address under the evidence prefix whatever the set says", async () => {
    expect(await restrictedInputKey({ imageUrl: "https://cdn.example.test/evidence/r-1/videos/a.mp4" })).toBe("evidence/r-1/videos/a.mp4")
    expect(await restrictedInputKey({ imageUrl: "https://elsewhere.test/evidence/r-1/a.mp4" })).toBeNull()
  })

  it("refuses an address under the held prefix (a blocked result's files kept for review) whatever the set says", async () => {
    const held = `held/content-check/11111111-2222-4333-8444-555555555555/${"0".repeat(32)}/a.mp4`
    expect(await restrictedInputKey({ videoUrl: `https://cdn.example.test/${held}` })).toBe(held)
    expect(await restrictedInputKey({ videoUrl: `https://elsewhere.test/${held}` })).toBeNull()
  })

  it.each([
    ["%68eld/content-check/j/r/a.mp4"],
    ["held%2Fcontent-check%2Fj%2Fr%2Fa.mp4"],
    ["/held/content-check/j/r/a.mp4"],
    ["./held/content-check/j/r/a.mp4"],
    ["%65vidence/r-1/a.mp4"],
  ])("refuses the held or evidence prefix in any spelling that reads as it (%s), and never logs a held key's random part", async (key) => {
    expect(await restrictedInputKey({ videoUrl: `https://cdn.example.test/${key}` })).toBe(key)
  })

  it("logs a refused held key with its random part hidden", async () => {
    const held = `held/content-check/11111111-2222-4333-8444-555555555555/${"7".repeat(32)}/a.mp4`
    await restrictedInputKey({ videoUrl: `https://cdn.example.test/${held}` }, { userId: "u-1" })
    const lines = vi.mocked(console.warn).mock.calls.flat().join(" ")
    expect(lines).toContain("held/content-check/11111111-2222-4333-8444-555555555555/<random>/a.mp4")
    expect(lines).not.toContain("7".repeat(32))
  })

  it.each([
    [`%68eld/content-check/11111111-2222-4333-8444-555555555555/${"7".repeat(32)}/a.mp4`],
    [`held%2Fcontent-check%2F11111111-2222-4333-8444-555555555555%2F${"7".repeat(32)}%2Fa.mp4`],
    [`/held/content-check/11111111-2222-4333-8444-555555555555/${"7".repeat(32)}/a.mp4`],
    [`./held/content-check/11111111-2222-4333-8444-555555555555/${"7".repeat(32)}/a.mp4`],
    [`%65vidence/r-1/${"7".repeat(32)}.mp4`],
  ])("logs a refused reserved path in another spelling (%s) as a fixed marker, never its random part", async (key) => {
    vi.mocked(console.warn).mockClear()
    expect(await restrictedInputKey({ videoUrl: `https://cdn.example.test/${key}` })).toBe(key)
    const lines = vi.mocked(console.warn).mock.calls.flat().join(" ")
    expect(lines).toMatch(/restricted key (held|evidence)\/…/)
    expect(lines).not.toContain("7".repeat(32))
  })

  it("logs a refusal with the key and the owner, server side", async () => {
    fake.restricted.add("videos/evidence.mp4")
    await restrictedInputKey({ videoUrl: "https://cdn.example.test/videos/evidence.mp4" }, { userId: "u-9" })
    expect(vi.mocked(console.warn).mock.calls.some(([line]) => String(line).includes("videos/evidence.mp4") && String(line).includes("u-9"))).toBe(true)
  })

  it("has a policy id of its own", () => {
    expect(CONTENT_RESTRICTION_POLICY_ID).toBe("platform:content-restriction")
  })
})
