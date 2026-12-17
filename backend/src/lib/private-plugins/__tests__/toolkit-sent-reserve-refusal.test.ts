import { afterEach, describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config.js")>()
  return { ...actual, hasCredits: vi.fn(() => false) }
})

import { hasCredits } from "@/lib/config.js"
import { reserveRefusalFor } from "../../reserve-errors.js"
import { sendReserveRefusal, sentReserveRefusalOf } from "../../sent-reserve-refusal.js"
import { buildToolkit } from "../toolkit.js"

afterEach(() => {
  vi.mocked(hasCredits).mockReturnValue(false)
})

/**
 * `tk.http.sentReserveRefusal` is ADDITIVE-OPTIONAL: the refusal a plugin's
 * reservation answered its reply with, read back by the plugin's route for
 * its own record. It is the core reader in every edition (where nothing is
 * reserved, nothing is ever noted and it answers undefined).
 */
describe("tk.http.sentReserveRefusal", () => {
  it("is the core reader, on an edition with credits and without", () => {
    vi.mocked(hasCredits).mockReturnValue(true)
    expect(buildToolkit().http.sentReserveRefusal).toBe(sentReserveRefusalOf)
    vi.mocked(hasCredits).mockReturnValue(false)
    expect(buildToolkit().http.sentReserveRefusal).toBe(sentReserveRefusalOf)
  })

  it("reads the body a refused reservation sent on the plugin's reply", () => {
    const reply = { status: () => ({ send: () => reply }) }
    const mapped = { ...reserveRefusalFor("EXTERNAL_WALLET_DENIED")!, walletRefusal: { reason: "not_in_plan" as const } }
    sendReserveRefusal(reply as never, mapped)
    expect(buildToolkit().http.sentReserveRefusal?.(reply as never)).toEqual({
      error: { code: "external_wallet_denied", message: "The shared wallet could not authorize this generation.", reason: "not_in_plan" },
    })
  })
})
