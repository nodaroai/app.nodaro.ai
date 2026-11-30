import { describe, expect, it } from "vitest"
import { isInternalAccount } from "../internal-accounts.js"

describe("an account of the company", () => {
  it.each([
    [{ role: "admin", email: "a@example.com" }, true],
    [{ role: "super_admin", email: null }, true],
    [{ role: "user", email: "Someone@Nodaro.ai " }, true],
    [{ role: "user", email: "a@example.com" }, false],
    [{ role: null, email: null }, false],
    [{ role: "", email: "nodaro.ai@example.com" }, false],
    [{}, false],
  ])("%j is %s", (account, internal) => {
    expect(isInternalAccount(account)).toBe(internal)
  })
})
