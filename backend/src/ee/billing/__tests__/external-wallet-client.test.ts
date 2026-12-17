import { afterEach, describe, expect, it, vi } from "vitest"
import { EXTERNAL_WALLET_DENY_REASONS } from "@nodaro/shared/credits"
import { mapReserveError, reserveRefusalEnvelope } from "../../../lib/reserve-errors.js"
import { ExternalWalletError, externalWalletConfig, reserveWallet, settleWallet, syncWalletDebt, readWalletBalance, type WalletOperation } from "../external-wallet-client.js"

const config = { url: "https://wallet.example.test", token: "test-only", provider: "example-sso", timeoutMs: 1000 }
const operation: WalletOperation = { usage_log_id: "00000000-0000-4000-8000-000000000001", requester_id: "00000000-0000-4000-8000-000000000002",
  job_id: null, provider: "example-sso", sso_subject: "partner-user", reserved_credits: 30, model_identifier: "test-model" }
const base = { contract: 1, unit: "nodaro_credit", operation_id: operation.usage_log_id }
function respond(body: unknown) { return vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body)))) }
afterEach(() => vi.unstubAllGlobals())

describe("external wallet protocol", () => {
  it("is dormant only when all authority settings are absent", () => {
    expect(externalWalletConfig({})).toBeNull()
    expect(() => externalWalletConfig({ DEPLOYMENT_WALLET_URL: config.url })).toThrow(/together/)
    expect(() => externalWalletConfig({ DEPLOYMENT_WALLET_URL: "http://wallet.test", DEPLOYMENT_WALLET_TOKEN: "x", DEPLOYMENT_WALLET_SSO_PROVIDER: "example-sso" })).toThrow(/HTTPS/)
  })
  it("sends a stable key, integer credit denomination and trusted identity without prompts", async () => {
    respond({ ...base, decision: "allow", reserved_credits: 30 })
    await reserveWallet(config, operation)
    const [, request] = vi.mocked(fetch).mock.calls[0]!
    expect(request).toMatchObject({ redirect: "error", headers: { "Idempotency-Key": `${operation.usage_log_id}:reserve` } })
    expect(JSON.parse(request!.body as string)).toEqual({ ...base, action: "reserve", job_id: null, user_id: operation.requester_id,
      sso_provider: "example-sso", sso_subject: "partner-user", reserved_credits: 30, model_identifier: "test-model" })
  })
  it.each([
    { ...base, decision: "allow", reserved_credits: 29 },
    { ...base, decision: "allow", reserved_credits: "30" },
    { ...base, decision: "allow", reserved_credits: 30, operation_id: operation.requester_id },
    { ...base, decision: "allow", reserved_credits: 30, unit: "tokens" },
    { decision: "allow" },
  ])("refuses a malformed or mismatched authorization %#", async body => {
    respond(body)
    await expect(reserveWallet(config, operation)).rejects.toMatchObject({ code: "external_wallet_unavailable" })
  })
  it("distinguishes denial from outage", async () => {
    respond({ ...base, decision: "deny" })
    await expect(reserveWallet(config, operation)).rejects.toMatchObject({ code: "external_wallet_denied" })
  })
  it("fails closed on network timeouts without exposing exception contents", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private account details")))
    await expect(reserveWallet(config, operation)).rejects.toMatchObject({ code: "external_wallet_unavailable" })
    await expect(reserveWallet(config, operation)).rejects.not.toThrow(/private/)
  })
  it.each([0, 12, 30])("settles exactly %i credits with the terminal idempotency key", async actual => {
    respond({ ...base, settled: true, actual_credits: actual })
    await settleWallet(config, operation, actual)
    expect(vi.mocked(fetch).mock.calls[0]![1]).toMatchObject({ headers: { "Idempotency-Key": `${operation.usage_log_id}:settle` } })
  })
  it("rejects charges above the reservation without contacting the wallet", async () => {
    respond({ ...base, settled: true, actual_credits: 31 })
    await expect(settleWallet(config, operation, 31)).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })
  it("does not accept another user's balance", async () => {
    respond({ contract: 1, unit: "nodaro_credit", sso_subject: "someone-else", available_credits: 300 })
    await expect(readWalletBalance(config, operation.requester_id, operation.sso_subject)).rejects.toThrow()
  })
  it("preserves a fractional shared balance while charges remain whole credits", async () => {
    respond({ contract: 1, unit: "nodaro_credit", sso_subject: operation.sso_subject, available_credits: 0.0155 })
    expect(await readWalletBalance(config, operation.requester_id, operation.sso_subject)).toBe(0.0155)
  })
  it("requires the routed debt capability on a routed reserve even when the original amount matches", async () => {
    for (const reply of [{ ...base }, { ...base, contract: 2 }]) {
      respond({ ...reply, decision: "allow", reserved_credits: 30 })
      await expect(reserveWallet(config, operation, true)).rejects.toThrow()
    }
    respond({ ...base, contract: 2, decision: "allow", reserved_credits: 30, capability: "routed_debt_v1" })
    await reserveWallet(config, operation, true)
    const request = vi.mocked(fetch).mock.calls[0]![1]!
    expect(JSON.parse(request.body as string)).toMatchObject({ contract: 2, capability: "routed_debt_v1", action: "reserve" })
    expect(request.headers).toMatchObject({ "Idempotency-Key": `${operation.usage_log_id}:reserve` })
  })

  const confirmation = { ...base, contract: 2, sso_provider: operation.provider, sso_subject: operation.sso_subject,
    original_shortfall: 12, after_credits: 5, receipt: { id: "topup-installment-2", credits: 3 } }
  const registered = { ...base, contract: 2, sso_provider: operation.provider, sso_subject: operation.sso_subject,
    settled: true, actual_credits: 30, original_shortfall: 12, debt_registered: true }
  it("captures the hold and registers the exact overage with the same terminal key on replay", async () => {
    respond(registered)
    await settleWallet(config, operation, 30, 12)
    const request = vi.mocked(fetch).mock.calls[0]![1]!
    expect(JSON.parse(request.body as string)).toMatchObject({ contract: 2, action: "settle", actual_credits: 30, original_shortfall: 12 })
    expect(request.headers).toMatchObject({ "Idempotency-Key": `${operation.usage_log_id}:settle` })
  })
  it.each([{ contract: 1 }, { debt_registered: false }, { original_shortfall: 11 }, { sso_subject: "other" }])(
    "requires confirmation of the matching overage before acknowledging capture %#", async patch => {
      respond({ ...registered, ...patch })
      await expect(settleWallet(config, operation, 30, 12)).rejects.toThrow()
    })
  it("reads a partial collection from the original obligation, including an unfunded wait", async () => {
    respond(confirmation)
    expect(await syncWalletDebt(config, operation, 12, 7)).toEqual(confirmation.receipt)
    const body = JSON.parse(vi.mocked(fetch).mock.calls[0]![1]!.body as string)
    expect(body).toMatchObject({ contract: 2, action: "sync_debt", original_shortfall: 12, after_credits: 5 })
    respond({ ...confirmation, receipt: null })
    expect(await syncWalletDebt(config, operation, 12, 7)).toBeNull()
  })
  it.each([
    { contract: 1 }, { operation_id: operation.requester_id }, { sso_provider: "another" }, { sso_subject: "another" },
    { after_credits: 0 }, { original_shortfall: 11 }, { receipt: { id: "", credits: 3 } },
    { receipt: { id: "over", credits: 8 } }, { receipt: { id: "zero", credits: 0 } },
    { receipt: { id: "fraction", credits: 2.5 } },
  ])("rejects a conflicting debt confirmation %#", async change => {
    respond({ ...confirmation, ...change })
    await expect(syncWalletDebt(config, operation, 12, 7)).rejects.toMatchObject({ code: "external_wallet_unavailable" })
  })
  it("bounds response size", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x".repeat(16385))))
    await expect(reserveWallet(config, operation)).rejects.toThrow()
  })
})

describe("a wallet's decline: its reason and its offer", () => {
  const routedBase = { ...base, contract: 2 }
  const refusalOf = async (reply: Record<string, unknown>, routed = false, cfg: typeof config & { actionHosts?: string[] } = config) => {
    respond({ ...(routed ? routedBase : base), decision: "deny", ...reply })
    const err = await reserveWallet(cfg, operation, routed).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(ExternalWalletError)
    expect(err).toMatchObject({ code: "external_wallet_denied" })
    return err as ExternalWalletError
  }
  const TODAY = JSON.stringify({ error: { code: "external_wallet_denied", message: "The shared wallet could not authorize this generation." } })

  describe.each([["contract 1", false], ["contract 2 (routed)", true]] as const)("%s", (_name, routed) => {
    it.each(EXTERNAL_WALLET_DENY_REASONS)("keeps the reason %s", async (reason) => {
      const err = await refusalOf({ reason }, routed)
      expect(err.walletRefusal).toEqual({ reason })
      const mapped = mapReserveError(err)!
      expect(mapped).toMatchObject({ status: 402, code: "external_wallet_denied", walletRefusal: { reason } })
      expect(reserveRefusalEnvelope(mapped)).toEqual({ error: { code: "external_wallet_denied", message: "The shared wallet could not authorize this generation.", reason } })
    })
    it("keeps an offer whose https link is on the wallet's own host", async () => {
      const err = await refusalOf({ reason: "daily_cap", offer: "upgrade", action_url: "https://wallet.example.test/plans?from=nodaro" }, routed)
      expect(err.walletRefusal).toEqual({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans?from=nodaro" })
    })
    it("keeps an offer whose https link is on a host DEPLOYMENT_WALLET_ACTION_HOSTS lists", async () => {
      const err = await refusalOf({ offer: "enable_payg", action_url: "https://billing.example.test:8443/payg" }, routed, { ...config, actionHosts: ["billing.example.test:8443"] })
      expect(err.walletRefusal).toEqual({ offer: "enable_payg", actionUrl: "https://billing.example.test:8443/payg" })
    })
    it.each([
      ["an http link", "http://wallet.example.test/plans"],
      ["a link to another host", "https://elsewhere.example.test/plans"],
      ["a link to the listed host on another port", "https://billing.example.test/payg"],
      ["a link with a user name and password", "https://someone:secret@wallet.example.test/plans"],
      ["a link that does not parse", "https://"],
      ["a link that is not a string", 42],
      ["a link that is too long", `https://wallet.example.test/${"x".repeat(2048)}`],
    ])("drops the offer for %s, and keeps the reason", async (_case, actionUrl) => {
      const err = await refusalOf({ reason: "payg_cap", offer: "upgrade", action_url: actionUrl }, routed, { ...config, actionHosts: ["billing.example.test:8443"] })
      expect(err.walletRefusal).toEqual({ reason: "payg_cap" })
    })
    it("drops an offer without a link, and a link without a known offer", async () => {
      expect((await refusalOf({ offer: "upgrade" }, routed)).walletRefusal).toBeUndefined()
      expect((await refusalOf({ offer: "free_month", action_url: "https://wallet.example.test/x" }, routed)).walletRefusal).toBeUndefined()
      expect((await refusalOf({ action_url: "https://wallet.example.test/x" }, routed)).walletRefusal).toBeUndefined()
    })
    it("compares a link's host as the URL writes it: an uppercase host is the wallet's own", async () => {
      const err = await refusalOf({ offer: "upgrade", action_url: "https://WALLET.Example.TEST/plans" }, routed)
      expect(err.walletRefusal).toEqual({ offer: "upgrade", actionUrl: "https://wallet.example.test/plans" })
    })
    it.each([
      ["a host with a trailing dot", "https://wallet.example.test./plans"],
      ["the wallet's host as a user name in front of another host", "https://wallet.example.test@evil.test/plans"],
    ])("drops the offer for %s", async (_case, actionUrl) => {
      expect((await refusalOf({ offer: "upgrade", action_url: actionUrl }, routed)).walletRefusal).toBeUndefined()
    })
    // A link a reader could take for one on the wallet's own host: the host is
    // checked as the URL parser reads it, so each is dropped, or kept only as
    // the link to the host that was checked, written as parsed.
    it.each([
      ["a backslash that turns the wallet's host into a path", "https://evil.test\\@wallet.example.test/plans"],
      ["a percent-encoded dot that joins another host on", "https://wallet.example.test%2Eevil.test/plans"],
      ["an embedded tab that joins another host on", "https://wallet.example.test\t.evil.test/plans"],
      ["an embedded newline that joins another host on", "https://wallet.example.test\n.evil.test/plans"],
      ["a look-alike internationalized host (a Cyrillic letter)", "https://w\u0430llet.example.test/plans"],
    ])("a link on another host than it seems: drops the offer for %s, and keeps the reason", async (_case, actionUrl) => {
      expect((await refusalOf({ reason: "daily_cap", offer: "upgrade", action_url: actionUrl }, routed)).walletRefusal).toEqual({ reason: "daily_cap" })
    })
    it.each([
      ["a backslash after the wallet's own host", "https://wallet.example.test\\@evil.test/plans", "https://wallet.example.test/@evil.test/plans"],
      ["percent-encoded dots in the wallet's own host", "https://wallet%2Eexample%2Etest/plans", "https://wallet.example.test/plans"],
      ["a percent-encoded dot-dot in the path", "https://wallet.example.test/%2E%2E/plans", "https://wallet.example.test/plans"],
      ["tabs inside the wallet's own host and path", "https://wal\tlet.example.test/pl\tans", "https://wallet.example.test/plans"],
      ["the wallet's own host in full-width letters", "https://\uff57\uff41\uff4c\uff4c\uff45\uff54.example.test/plans", "https://wallet.example.test/plans"],
      ["the wallet's own host with ideographic full stops", "https://wallet\u3002example\u3002test/plans", "https://wallet.example.test/plans"],
    ])("keeps the offer for %s only as the link to the host it checked", async (_case, actionUrl, kept) => {
      expect((await refusalOf({ offer: "upgrade", action_url: actionUrl }, routed)).walletRefusal).toEqual({ offer: "upgrade", actionUrl: kept })
    })
    it.each([
      ["an unknown reason", { reason: "too_tired" }],
      ["a reason that is not a string", { reason: { code: "daily_cap" } }],
      ["an offer that is not a string", { offer: ["upgrade"], action_url: "https://wallet.example.test/x" }],
      ["a reason named after an object member (constructor)", { reason: "constructor" }],
      ["a reason named after an object member (__proto__)", { reason: "__proto__" }],
      ["a reason named after an object member (toString)", { reason: "toString" }],
      ["an offer named after an object member (constructor)", { offer: "constructor", action_url: "https://wallet.example.test/x" }],
      ["an offer named after an object member (__proto__)", { offer: "__proto__", action_url: "https://wallet.example.test/x" }],
      ["an offer named after an object member (toString)", { offer: "toString", action_url: "https://wallet.example.test/x" }],
      ["no new field at all", {}],
    ])("is still an ordinary deny with %s: the 402 body is today's, byte for byte", async (_case, reply) => {
      const err = await refusalOf(reply, routed)
      expect(err.walletRefusal).toBeUndefined()
      const mapped = mapReserveError(err)!
      expect(mapped.status).toBe(402)
      expect(JSON.stringify(reserveRefusalEnvelope(mapped))).toBe(TODAY)
    })
  })

  it("a wallet's words never reach the error's message or raw text", async () => {
    const err = await refusalOf({ reason: "not_in_plan", offer: "upgrade", action_url: "https://wallet.example.test/plans" })
    expect(err.message).toBe("The shared wallet could not authorize this generation.")
    expect(err.raw).toBe("external_wallet_denied")
  })
})

describe("DEPLOYMENT_WALLET_ACTION_HOSTS", () => {
  const env = { DEPLOYMENT_WALLET_URL: config.url, DEPLOYMENT_WALLET_TOKEN: "x", DEPLOYMENT_WALLET_SSO_PROVIDER: "example-sso" }
  it("is optional: unset or blank leaves only the wallet's own host", () => {
    expect(externalWalletConfig(env)?.actionHosts).toEqual([])
    expect(externalWalletConfig({ ...env, DEPLOYMENT_WALLET_ACTION_HOSTS: " , " })?.actionHosts).toEqual([])
  })
  it("reads comma-separated host and host:port entries, lowercased", () => {
    expect(externalWalletConfig({ ...env, DEPLOYMENT_WALLET_ACTION_HOSTS: "Billing.Example.test, pay.example.test:8443,pay.example.test:443" })?.actionHosts)
      .toEqual(["billing.example.test", "pay.example.test:8443", "pay.example.test"])
  })
  it.each(["*.example.test", "https://pay.example.test", "pay.example.test/plans", "someone@pay.example.test", "pay example.test", "pay.example.test:0", "pay.example.test:70000", "-pay.example.test", "pay.example.test."])(
    "refuses the entry %s at config time, naming the setting and the entry", (entry) => {
      expect(() => externalWalletConfig({ ...env, DEPLOYMENT_WALLET_ACTION_HOSTS: `billing.example.test,${entry}` }))
        .toThrow(`Invalid DEPLOYMENT_WALLET_ACTION_HOSTS entry "${entry}"`)
    })
  it.each(["1.2.3.4.5", "256.1.1.1", "example.123", "123", "0x7f.1"])(
    "refuses the numeric entry %s, which the URL parser refuses or reads as another address, with the same named error", (entry) => {
      expect(() => externalWalletConfig({ ...env, DEPLOYMENT_WALLET_ACTION_HOSTS: entry })).toThrow(`Invalid DEPLOYMENT_WALLET_ACTION_HOSTS entry "${entry}"`)
    })
  it("keeps an IPv4 address entry, with or without a port", () => {
    expect(externalWalletConfig({ ...env, DEPLOYMENT_WALLET_ACTION_HOSTS: "203.0.113.7, 203.0.113.8:8443" })?.actionHosts).toEqual(["203.0.113.7", "203.0.113.8:8443"])
  })
})
