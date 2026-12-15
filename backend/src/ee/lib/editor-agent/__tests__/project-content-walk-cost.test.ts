// The walk counts before it reads: a key, or a string that would pass the file's cap if it stayed, stops it before the
// allowlist reads it; a string longer than the allowlist reads is removed unread; and what the allowlist reads is held
// to a budget, so a file of many withheld strings is not read whole. One read has one budget: the media list's ids,
// names and asset ids count toward it with the file's keys and strings.
import { describe, expect, it, vi } from "vitest"

const reads = vi.hoisted(() => ({ texts: [] as string[] }))
vi.mock("@/ee/lib/editor-agent/address-allowlist.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../address-allowlist.js")>()
  return {
    ...real,
    mayStay: (text: string) => {
      reads.texts.push(text)
      return real.mayStay(text)
    },
    keyMayStay: (key: string) => {
      reads.texts.push(`key:${key}`)
      return real.keyMayStay(key)
    },
  }
})

import { AGENT_LEAF_MAX_CHARS } from "../address-allowlist.js"
import { AGENT_READ_BUDGET_FACTOR, agentProjectContent, withoutAddresses } from "../project-content.js"

/** The characters the allowlist was given to read (a key's without the mark this file adds to it). */
const readChars = () => reads.texts.reduce((n, t) => n + (t.startsWith("key:") ? t.length - 4 : t.length), 0)

describe("the walk's count comes before the allowlist", () => {
  it("a string that would pass the cap if it stayed stops the walk unread", () => {
    reads.texts = []
    const big = "caption ".repeat(400)
    expect(withoutAddresses({ a: "short", b: big }, { maxBytes: 1_024 })).toEqual({ overLimit: true })
    expect(reads.texts).toEqual(["key:a", "short", "key:b"])
  })

  it("a key past the cap stops the walk before the key is read", () => {
    reads.texts = []
    expect(withoutAddresses({ [`k${"x".repeat(2_000)}`]: 1 }, { maxBytes: 1_024 })).toEqual({ overLimit: true })
    expect(reads.texts).toEqual([])
  })

  it("a string longer than the allowlist reads is removed without the allowlist reading it", () => {
    reads.texts = []
    const data = "A".repeat(AGENT_LEAF_MAX_CHARS + 1)
    expect(withoutAddresses({ thumb: data })).toEqual({ value: { thumb: null }, removed: 1, bytes: 14 })
    expect(reads.texts).toEqual(["key:thumb"])
  })

  it("what the allowlist reads is held to its budget: a file of many withheld strings stops early, without reading them all", () => {
    reads.texts = []
    // 20,000 different withheld strings of 245 characters (4.9 MB), each costing the copy only its null.
    const withheld = Array.from({ length: 20_000 }, (_, n) => `https://cdn.example.com/${String(n).padStart(6, "0")}/${"a".repeat(200)}`)
    const started = performance.now()
    expect(withoutAddresses(withheld, { maxBytes: 96 * 1024 })).toEqual({ overLimit: true })
    expect(performance.now() - started).toBeLessThan(2_000)
    const readChars = reads.texts.reduce((n, t) => n + t.length, 0)
    expect(readChars).toBeLessThanOrEqual(96 * 1024 * AGENT_READ_BUDGET_FACTOR + 300)
    expect(reads.texts.length).toBeLessThan(2_000)
  })
})

describe("one read has one bound: the media list and the file together", () => {
  const withheld = (count: number, length: number) => Array.from({ length: count }, (_, n) => `https://cdn.example.com/${String(n).padStart(6, "0")}/${"a".repeat(length)}`)

  it("what the allowlist reads for the media list and the file is held to the read's budget", () => {
    reads.texts = []
    // 60 media items named in 4,000 characters each, and a file of 20,000 withheld strings.
    const media = Object.fromEntries(
      Array.from({ length: 60 }, (_, n) => [`m${n}`, { ref: "r", name: `${"clip name ".repeat(400)}${n}.mp4`, type: "video/mp4", assetUrl: "x", assetId: `asset-${n}` }]),
    )
    const content = agentProjectContent({ format: 1, projectJson: withheld(20_000, 200), media }, { withFile: true, fileMaxBytes: 96 * 1024 })
    expect(content.fileTooLarge).toEqual({ limit: 96 * 1024 })
    expect(content.media).toHaveLength(50)
    expect(readChars()).toBeLessThanOrEqual(96 * 1024 * AGENT_READ_BUDGET_FACTOR)
  })

  it("once the media list spends the budget, the media not read are counted unread, and the file is given only what is left", () => {
    const name = (n: number) => `${"take ".repeat(600)}${n}.mp4`
    const media = Object.fromEntries(Array.from({ length: 5 }, (_, n) => [`m${n}`, { ref: "r", name: name(n), type: "video/mp4", assetUrl: "x" }]))
    const file = withheld(3, 1_000)
    const budget = 2_048 * AGENT_READ_BUDGET_FACTOR
    // Alone, the file fits the read's budget.
    reads.texts = []
    expect(agentProjectContent({ format: 1, projectJson: file, media: {} }, { withFile: true, fileMaxBytes: 2_048 })).toEqual({ media: [], file: [null, null, null], removedAddresses: 3 })
    // Two named items fit: the third is read past the budget, so it and the two after it are counted, unread.
    reads.texts = []
    const content = agentProjectContent({ format: 1, projectJson: file, media }, { withFile: true, fileMaxBytes: 2_048 })
    expect(content.media?.map((m) => m.mediaId)).toEqual(["m0", "m1"])
    expect(content.mediaMore).toBe(3)
    expect(content.fileTooLarge).toEqual({ limit: 2_048 })
    expect(readChars()).toBeLessThanOrEqual(budget)
    expect(reads.texts).not.toContain(name(2))
    // A read without the file answers the same media.
    expect(agentProjectContent({ format: 1, projectJson: file, media }, { withFile: false, fileMaxBytes: 2_048 })).toEqual({ media: content.media, mediaMore: 3 })
  })
})
