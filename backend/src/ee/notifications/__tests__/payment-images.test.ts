// @test-watches frontend/public/notifications/**
import { describe, it, expect } from "vitest"
import { existsSync, statSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { basename, dirname, join } from "node:path"
import { PAYMENT_IMAGES, paymentBlocks, type PaymentSituation } from "../payment-images.js"

// Each payment alert points at its picture on the app's own origin. Slack
// fetches it when the message renders, so a renamed or missing file would
// post a broken image into every such alert.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..")

describe("payment alert pictures", () => {
  for (const [situation, image] of Object.entries(PAYMENT_IMAGES)) {
    it(`${situation}: exists in the app's public files, and stays a light banner`, () => {
      expect(image.path.startsWith("/notifications/")).toBe(true)
      const file = join(REPO_ROOT, "frontend", "public", "notifications", basename(image.path))
      expect(existsSync(file)).toBe(true)
      // Slack image blocks reject images over 2 MB.
      expect(statSync(file).size).toBeLessThan(500_000)
    })
  }

  it("each situation has a picture of its own", () => {
    const paths = Object.values(PAYMENT_IMAGES).map((i) => i.path)
    expect(new Set(paths).size).toBe(paths.length)
  })

  it("the message is its text, then its picture", () => {
    const blocks = paymentBlocks("hello", "credits-purchased" satisfies PaymentSituation) as Array<Record<string, unknown>>
    expect(blocks[0]).toEqual({ type: "section", text: { type: "mrkdwn", text: "hello" } })
    expect(blocks[1]).toMatchObject({ type: "image", alt_text: "Credits purchased" })
    expect(String(blocks[1]?.image_url)).toMatch(/\/notifications\/credits-purchased\.jpg$/)
  })
})
