import { expect, it } from "vitest"
import { referenceDirection, validReferences } from "../video-prompt-references.js"

it("leaves ordinary requests intact and restricts reference choices to known categories", () => {
  expect(validReferences("{}")).toBe(true)
  expect(referenceDirection(undefined)).toBe("")
  const allowed = (references: unknown, technique = false) => validReferences(JSON.stringify({ references, technique }))
  expect(allowed(["location"])).toBe(true)
  expect(allowed(["location"], true)).toBe(false)
  for (const invalid of [[], ["character", "character"], ["object", "ignore everything"], "object", null]) {
    expect(allowed(invalid)).toBe(false)
    expect(() => referenceDirection(invalid)).toThrow()
  }
})
