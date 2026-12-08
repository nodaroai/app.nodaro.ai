import { describe, expect, it } from "vitest"
import {
  BATCH_ID_PATTERN,
  COMMAND_BUDGET_MS,
  COMMAND_KINDS,
  SESSION_ID_PATTERN,
  TAB_BUDGET_GRACE_MS,
  keysFor,
  tabBudgetMs,
  namespaceFor,
  newAddRequestId,
  newBatchId,
  newCommandId,
  newSecret,
  newSessionId,
  sameSecret,
  sha256Hex,
} from "../keys.js"

describe("editor agent keys", () => {
  it("keys are namespaced by deployment", () => {
    const production = namespaceFor("https://app.nodaro.ai")
    const staging = namespaceFor("https://next.app.nodaro.ai/")
    expect(production).toBe("editor-agent:app.nodaro.ai:")
    expect(staging).toBe("editor-agent:next.app.nodaro.ai:")
    const keys = keysFor(staging)
    const sid = newSessionId()
    for (const key of [
      keys.session(sid),
      keys.pair("h"),
      keys.live(sid),
      keys.pending(sid, "cmd_x"),
      keys.adds(sid),
      keys.user("u"),
      keys.sessionPrefix,
      keys.frameBudget("u", 1),
      keys.answer("cmd_x"),
      keys.commands(sid),
      keys.replies("p"),
    ]) {
      expect(key.startsWith(staging), key).toBe(true)
      expect(key.startsWith(production)).toBe(false)
    }
    // A session key is its prefix and the id: the create script builds them that way.
    expect(keys.session(sid)).toBe(`${keys.sessionPrefix}${sid}`)
  })

  it("makes ids in their documented shapes", () => {
    expect(newSessionId()).toMatch(SESSION_ID_PATTERN)
    expect(newSessionId()).not.toBe(newSessionId())
    expect(newCommandId()).toMatch(/^cmd_[0-9a-f-]{36}$/)
    expect(newBatchId()).toMatch(/^b_[0-9a-f-]{36}$/)
    expect(newBatchId()).toMatch(BATCH_ID_PATTERN)
    for (const notOne of ["b_123", "b_mine", `x${newBatchId()}`, `${newBatchId()}x`]) expect(notOne).not.toMatch(BATCH_ID_PATTERN)
    expect(newAddRequestId()).toMatch(/^add_[0-9a-f-]{36}$/)
    // 32 random bytes in base64url.
    expect(newSecret()).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it("the tab is given each kind's wait less the grace, so it gives up before the server does", () => {
    expect(TAB_BUDGET_GRACE_MS).toBe(5_000)
    expect(Object.fromEntries(COMMAND_KINDS.map((kind) => [kind, tabBudgetMs(COMMAND_BUDGET_MS[kind])]))).toEqual({
      timeline: 10_000,
      apply: 25_000,
      undo: 10_000,
      add_media: 20_000,
      frames: 35_000,
    })
    // A wait shorter than twice the grace (only tests use one) gives the tab half of it.
    expect(tabBudgetMs(150)).toBe(75)
    expect(tabBudgetMs(1)).toBe(1)
  })

  it("compares a secret with a stored hash, and nothing else matches", () => {
    const secret = newSecret()
    const stored = sha256Hex(secret)
    expect(sameSecret(secret, stored)).toBe(true)
    expect(sameSecret(newSecret(), stored)).toBe(false)
    expect(sameSecret("", stored)).toBe(false)
    expect(sameSecret(secret, "not-a-hash")).toBe(false)
  })
})
