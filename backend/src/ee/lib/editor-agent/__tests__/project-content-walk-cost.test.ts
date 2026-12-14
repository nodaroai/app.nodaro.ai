// The walk counts before it reads: a key, or a string that would pass the file's cap if it stayed, stops it before the
// allowlist reads it; a string longer than the allowlist reads is removed unread; and what the allowlist reads is held
// to a budget, so a file of many withheld strings is not read whole.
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
import { AGENT_READ_BUDGET_FACTOR, withoutAddresses } from "../project-content.js"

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
