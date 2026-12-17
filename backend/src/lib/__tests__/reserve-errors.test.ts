/**
 * E2/P14 W3 — the refusal vocabulary. What these pin: every 351 reserve
 * prefix maps to its stable status+code with a FIXED message that never
 * echoes the raw text; matching is ANCHORED (content merely containing a
 * prefix cannot spoof a refusal out of a real fault); and ReserveRpcError
 * carries the identity through wrapper layers where string-matching died.
 */
import { describe, expect, it } from "vitest"
import {
  ReserveRpcError,
  mapReserveError,
  reservePrefixOf,
  reserveRefusalEnvelope,
  reserveRefusalFor,
  walletRefusalFields,
  carriedWalletRefusal,
  walletRefusalOfReply,
  walletCreditsHint,
  walletRefusalOfJobHint,
  walletRefusalFieldsOfJobHint,
  walletRefusalOfFailedStates,
  walletDeclineReply,
} from "../reserve-errors.js"

const TABLE = [
  ["BUDGET_EXCEEDED", 402, "budget_exceeded"],
  ["MEMBER_CAP_EXCEEDED", 402, "member_cap_exceeded"],
  // 409/not_a_member: aligned to the platform's ONE vocabulary — the
  // frontend's stale-workspace self-heal keys on not_a_member, and
  // workspace_archived is publicly documented as 409 (P14.3 review).
  ["WORKSPACE_ARCHIVED", 409, "workspace_archived"],
  ["MEMBER_SUSPENDED", 403, "member_suspended"],
  ["MEMBER_NOT_FOUND", 403, "not_a_member"],
  ["WORKSPACE_NOT_FOUND", 404, "workspace_not_found"],
  // Track A (382): the per-user allowance vocabulary. 402 is the business
  // refusal ("your quota cannot cover this run"); 500 is the FAULT — an
  // instance that asked the RPC to enforce an allowance it never configured
  // is misconfigured, and a 402 would tell the user to go buy something that
  // would not help.
  ["USER_ALLOWANCE_EXCEEDED", 402, "user_allowance_exceeded"],
  ["ALLOWANCE_UNCONFIGURED", 500, "allowance_unconfigured"],
] as const

/**
 * The exact RAISE templates migration 382 carries (WS1b's handoff). These —
 * not the fixed messages — are what `pipelines/credits.ts:246` and
 * `scene-helper-credits.ts:90` substring-match BEFORE they ever consult the
 * map, so they are the strings the "no insufficient / not enough" rule is
 * really about.
 */
const RAW_382_TEMPLATES = [
  "USER_ALLOWANCE_EXCEEDED: granted 400000, remaining 4000, need 12000",
  "ALLOWANCE_UNCONFIGURED: enforcement requested but deployment_payer_settings names no payer",
  "ALLOWANCE_UNCONFIGURED: deployment_payer_settings names no payer",
] as const

describe("the prefix table", () => {
  it.each(TABLE)("%s → %i %s, raw text never echoed", (prefix, status, code) => {
    const raw = `${prefix}: allocated 5000, need 40, user 123e4567-e89b-42d3-a456-426614174000`
    const mapped = mapReserveError(new Error(raw))
    expect(mapped).toMatchObject({ status, code })
    expect(mapped!.message).not.toContain("5000")
    expect(mapped!.message).not.toContain("123e4567")
  })

  it("matching is ANCHORED — a prefix inside the message is a real fault, not a refusal", () => {
    expect(mapReserveError(new Error(`Credit reservation failed: BUDGET_EXCEEDED: allocated 5`))).toBeNull()
    expect(reservePrefixOf("deadlock detected near BUDGET_EXCEEDED:")).toBeNull()
  })

  it("the allowance prefixes survive the pipeline lane's substring pre-filter", () => {
    // pipelines/credits.ts:246 and scene-helper-credits.ts:90 classify by
    // `msg.toLowerCase().includes("insufficient" | "not enough")` BEFORE
    // calling mapReserveError. A prefix (or a fixed message) carrying either
    // word would be silently downgraded to a generic `insufficient_credits`
    // and the user would be told to buy credits they cannot buy. This is a
    // LITERAL assertion on purpose — it is the whole reason D9 rejected the
    // obvious names.
    for (const raw of RAW_382_TEMPLATES) {
      const lower = raw.toLowerCase()
      expect(lower).not.toContain("insufficient")
      expect(lower).not.toContain("not enough")
      expect(mapReserveError(new Error(raw))).not.toBeNull()
    }
    for (const [prefix] of TABLE) {
      const fixed = mapReserveError(new Error(`${prefix}: x`))!.message.toLowerCase()
      expect(fixed).not.toContain("insufficient")
      expect(fixed).not.toContain("not enough")
    }
  })

  it("USER_ALLOWANCE_EXCEEDED names the USER's quota, not the deployment's wallet", () => {
    // D9/D10: the copy the user reads must not collide with the payer-pool
    // refusal (`insufficient_credits`, "this deployment is out of credits"),
    // and the three interpolated figures stay in `.raw` for the log line.
    const raw = "USER_ALLOWANCE_EXCEEDED: granted 400000, remaining 4000, need 12000"
    const mapped = mapReserveError(new Error(raw))!
    expect(mapped.status).toBe(402)
    expect(mapped.code).toBe("user_allowance_exceeded")
    expect(mapped.message).not.toContain("4000")
    expect(new ReserveRpcError("USER_ALLOWANCE_EXCEEDED", raw).raw).toContain("400000")
  })

  it("unknown prefixes and non-errors are null — they must surface as 500s", () => {
    expect(mapReserveError(new Error("SUBSCRIPTION_REQUIRED: pool empty"))).toBeNull()
    expect(mapReserveError(new Error("deadlock detected"))).toBeNull()
    expect(mapReserveError("BUDGET_EXCEEDED: string, not Error")).toBeNull()
    expect(mapReserveError(null)).toBeNull()
  })
})

describe("ReserveRpcError — identity through the wrappers", () => {
  it("carries the prefix even when its message no longer starts with it", () => {
    const err = new ReserveRpcError("BUDGET_EXCEEDED", "BUDGET_EXCEEDED: allocated 5000, need 40")
    expect(err.message).toBe("The workspace budget cannot cover this run")
    expect(mapReserveError(err)).toMatchObject({ status: 402, code: "budget_exceeded" })
    // The raw text survives for logs only.
    expect(err.raw).toContain("5000")
  })

  it("reservePrefixOf recognizes exactly the reserve vocabulary", () => {
    expect(reservePrefixOf("MEMBER_NOT_FOUND: user x")).toBe("MEMBER_NOT_FOUND")
    expect(reservePrefixOf("RECLAIM_EXCEEDS_AVAILABLE: y")).toBeNull() // allocate-side, not reserve
    expect(reservePrefixOf(null)).toBeNull()
  })
})

describe("a wallet's decline keeps what it said, on every refusal reply", () => {
  const refusal = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } as const

  it("mapReserveError carries the wallet refusal on a copy, never on the shared entry", () => {
    const mapped = mapReserveError(new ReserveRpcError("EXTERNAL_WALLET_DENIED", "external_wallet_denied", refusal))!
    expect(mapped).toEqual({ status: 402, code: "external_wallet_denied", message: "The shared wallet could not authorize this generation.", walletRefusal: refusal })
    expect(mapReserveError(new ReserveRpcError("EXTERNAL_WALLET_DENIED", "external_wallet_denied"))).not.toHaveProperty("walletRefusal")
    expect(reserveRefusalFor("EXTERNAL_WALLET_DENIED")).not.toHaveProperty("walletRefusal")
  })

  it("an empty refusal is no refusal", () => {
    expect(new ReserveRpcError("EXTERNAL_WALLET_DENIED", "x", {}).walletRefusal).toBeUndefined()
  })

  it("a route's own failure answer gives way only to a decline that says something (walletDeclineReply)", () => {
    expect(walletDeclineReply(new ReserveRpcError("EXTERNAL_WALLET_DENIED", "external_wallet_denied", refusal))).toEqual({
      status: 402,
      body: { error: { code: "external_wallet_denied", message: "The shared wallet could not authorize this generation.", ...refusal } },
    })
    // A decline that says neither, any other refusal, a plain failure and a non-error keep the route's own answer.
    expect(walletDeclineReply(new ReserveRpcError("EXTERNAL_WALLET_DENIED", "external_wallet_denied"))).toBeNull()
    expect(walletDeclineReply(new ReserveRpcError("BUDGET_EXCEEDED", "BUDGET_EXCEEDED"))).toBeNull()
    expect(walletDeclineReply(new Error("provider timed out"))).toBeNull()
    expect(walletDeclineReply(Object.assign(new Error("x"), { walletRefusal: refusal }))).toBeNull()
    expect(walletDeclineReply(null)).toBeNull()
  })

  it("the envelope adds only the kept fields, in a fixed order", () => {
    const mapped = mapReserveError(new ReserveRpcError("EXTERNAL_WALLET_DENIED", "external_wallet_denied", refusal))!
    expect(JSON.stringify(reserveRefusalEnvelope(mapped))).toBe(
      '{"error":{"code":"external_wallet_denied","message":"The shared wallet could not authorize this generation.","reason":"daily_cap","offer":"upgrade","actionUrl":"https://wallet.example.test/plans"}}',
    )
    expect(walletRefusalFields({ reason: "payg_payment" })).toEqual({ reason: "payg_payment" })
    expect(walletRefusalFields(undefined)).toEqual({})
  })

  it.each(["BUDGET_EXCEEDED", "EXTERNAL_WALLET_DENIED", "EXTERNAL_WALLET_UNAVAILABLE", "ACCOUNT_BLOCKED"])(
    "a refusal without one answers exactly as before (%s)", (prefix) => {
      const mapped = mapReserveError(new ReserveRpcError(prefix, prefix))!
      expect(JSON.stringify(reserveRefusalEnvelope(mapped))).toBe(JSON.stringify({ error: { code: mapped.code, message: mapped.message } }))
    })

  it("reads a refusal back from a thrown value or a route's reply, by the shared rules", () => {
    expect(carriedWalletRefusal(Object.assign(new Error("x"), { walletRefusal: refusal }))).toEqual(refusal)
    expect(carriedWalletRefusal(Object.assign(new Error("x"), { walletRefusal: { reason: "nope", offer: "upgrade", actionUrl: "http://a.test/" } }))).toBeUndefined()
    expect(carriedWalletRefusal(new Error("x"))).toBeUndefined()
    expect(walletRefusalOfReply({ code: "external_wallet_denied", message: "m", ...refusal })).toEqual(refusal)
    expect(walletRefusalOfReply({ code: "insufficient_credits", message: "m", ...refusal })).toBeUndefined()
    expect(walletRefusalOfReply({ code: "external_wallet_denied", message: "m" })).toBeUndefined()
  })
})

describe("a wallet's decline as a job's credits hint, and back", () => {
  const refusal = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } as const

  it("the hint is the code beside the kept fields, and reads back as the same refusal", () => {
    const hint = walletCreditsHint(refusal)
    expect(hint).toEqual({ kind: "credits", code: "external_wallet_denied", ...refusal })
    expect(walletRefusalOfJobHint(hint)).toEqual(refusal)
    expect(walletRefusalFieldsOfJobHint(hint)).toEqual({ errorCode: "external_wallet_denied", walletRefusal: refusal })
  })

  it.each([
    ["a decline that said nothing", { kind: "credits", code: "external_wallet_denied" }],
    ["another credits refusal", { kind: "credits", code: "insufficient_credits", ...refusal }],
    ["a hint of another kind", { kind: "input-refused", code: "external_wallet_denied", ...refusal }],
    ["fields with nothing kept", { kind: "credits", code: "external_wallet_denied", reason: "__proto__", offer: "constructor", actionUrl: "https://wallet.example.test/x" }],
    ["no hint", null],
  ])("%s reads as no refusal, and gives a node's error nothing", (_name, hint) => {
    expect(walletRefusalOfJobHint(hint)).toBeUndefined()
    expect(walletRefusalFieldsOfJobHint(hint)).toEqual({})
  })

  it("a failed run's refusal: the named step's first, else the first failed state that carries one", () => {
    const other = { reason: "payg_cap" } as const
    const states = {
      a: { status: "completed", walletRefusal: other },
      b: { status: "failed", errorCode: "external_wallet_denied", walletRefusal: other },
      c: { status: "failed", errorCode: "external_wallet_denied", walletRefusal: refusal },
    }
    expect(walletRefusalOfFailedStates(states, "c")).toEqual(refusal)
    expect(walletRefusalOfFailedStates(states)).toEqual(other)
    expect(walletRefusalOfFailedStates(states, "a")).toEqual(other)
    expect(walletRefusalOfFailedStates({ a: { status: "failed", error: "boom" } })).toBeUndefined()
    expect(walletRefusalOfFailedStates(null)).toBeUndefined()
  })
})
