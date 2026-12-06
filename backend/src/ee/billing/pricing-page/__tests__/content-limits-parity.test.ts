// @test-watches frontend/src/ee/lib/pricing-page-admin-types.ts
/**
 * The admin screen's fields stop at the lengths the server takes, so a save is
 * never refused for its size: the two copies of the bounds are the same.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { PRICING_PAGE_CONTENT_LIMITS } from "../content.js"

const FRONTEND_TYPES = join(__dirname, "..", "..", "..", "..", "..", "..", "frontend", "src", "ee", "lib", "pricing-page-admin-types.ts")

describe("the content's bounds, server and screen", () => {
  it("are the same numbers", () => {
    const source = readFileSync(FRONTEND_TYPES, "utf8")
    const block = /export const PRICING_PAGE_CONTENT_LIMITS = \{([\s\S]*?)\} as const/.exec(source)?.[1]
    expect(block, "frontend/src/ee/lib/pricing-page-admin-types.ts declares PRICING_PAGE_CONTENT_LIMITS").toBeDefined()
    const screen = Object.fromEntries([...block!.matchAll(/(\w+):\s*([\d_]+)/g)].map((m) => [m[1], Number(m[2]!.replace(/_/g, ""))]))
    expect(screen).toEqual({ ...PRICING_PAGE_CONTENT_LIMITS })
  })
})
