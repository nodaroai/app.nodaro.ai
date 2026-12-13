// The walk counts before it reads: a key, or a string that would pass the file's cap if it stayed, stops it before the
// allowlist reads it, and a string longer than the allowlist reads is removed unread.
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
  }
})

import { AGENT_LEAF_MAX_CHARS } from "../address-allowlist.js"
import { withoutAddresses } from "../project-content.js"

describe("the walk's count comes before the allowlist", () => {
  it("a string that would pass the cap if it stayed stops the walk unread", () => {
    reads.texts = []
    const big = "caption ".repeat(400)
    expect(withoutAddresses({ a: "short", b: big }, { maxBytes: 1_024 })).toEqual({ overLimit: true })
    expect(reads.texts).toEqual(["a", "short", "b"])
  })

  it("a key past the cap stops the walk before the key is read", () => {
    reads.texts = []
    expect(withoutAddresses({ [`k${"x".repeat(2_000)}`]: 1 }, { maxBytes: 1_024 })).toEqual({ overLimit: true })
    expect(reads.texts).toEqual([])
  })

  it("a string longer than the allowlist reads is removed without a pattern run on it", () => {
    reads.texts = []
    const data = "A".repeat(AGENT_LEAF_MAX_CHARS + 1)
    expect(withoutAddresses({ thumb: data })).toEqual({ value: { thumb: null }, removed: 1, bytes: 14 })
    // mayStay is asked, and refuses it on its length alone (address-allowlist-cost.test.ts holds that it is instant).
    expect(reads.texts).toEqual(["thumb", data])
  })
})
