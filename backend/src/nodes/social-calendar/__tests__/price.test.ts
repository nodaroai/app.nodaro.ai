import { describe, expect, it } from "vitest"
import { price } from "../price.ee.js"

describe("social-calendar price", () => {
  it("is free: a post is charged when it is published", () => {
    expect(price.staticCosts).toEqual({ "social-calendar": 0 })
  })
})
