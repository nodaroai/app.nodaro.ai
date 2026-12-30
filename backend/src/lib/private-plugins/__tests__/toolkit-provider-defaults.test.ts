/**
 * The admin panel's read members a plugin names providers and prices with:
 *   - `tk.providers.defaultFor(capability, model)`: the provider of the
 *     platform's own chain that runs a model, named (providers/serving-provider.ts
 *     proves the pick is the router's own);
 *   - `tk.providers.balance()`: the default provider's balance as last read
 *     (ee/billing/kie-credit-snapshots.ts proves which reading), in its
 *     credits and in dollars;
 *   - `tk.adminPricing.sheet()`: the admin price sheet (the route's own read,
 *     ee/routes/__tests__/admin-price-sheet.test.ts proves the parity).
 * Each is advertised in `tk.capabilities` and runs no provider call; the two
 * Cloud ones reach ee/ only through a dynamic import, and exist only where
 * credits do.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  snapshot: null as unknown,
  sheet: { plans: [], plansFrom: "on-sale", rows: [] } as unknown,
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/app-settings.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/app-settings.js")>()),
  getAppSettings: vi.fn(async () => ({ ai_provider: "kie", cost_markup_percent: 0, nodaro_provider_prefs: null })),
}))
vi.mock("@/ee/billing/kie-credit-snapshots.js", () => ({
  latestKieCreditSnapshot: vi.fn(async () => {
    if (h.snapshot instanceof Error) throw h.snapshot
    return h.snapshot
  }),
}))
vi.mock("@/ee/billing/admin-pricing.js", async (orig) => ({
  ...(await orig<typeof import("@/ee/billing/admin-pricing.js")>()),
  adminPricingSheet: vi.fn(async () => h.sheet),
}))

import { buildToolkit } from "../toolkit.js"
import { memberLaneOf } from "../toolkit-lanes.js"
import type { PluginProviderBalance, PluginProviderRef } from "../types.js"
import { config } from "@/lib/config.js"
import { KIE_CREDIT_USD } from "@/providers/kie/models.js"
import { _resetProviderKeysRuntimeForTests, setEnvProviderKeys } from "@/lib/provider-keys-runtime.js"
import { adminPricingSheet } from "@/ee/billing/admin-pricing.js"

const REAL_EDITION = config.EDITION

beforeEach(() => {
  h.snapshot = null
  _resetProviderKeysRuntimeForTests()
  setEnvProviderKeys({ kie: "kie-key", replicate: "r8-key" })
})
afterEach(() => {
  config.EDITION = REAL_EDITION
})

describe("tk.capabilities", () => {
  it("advertises the three members, and the toolkit has them where credits exist", () => {
    const tk = buildToolkit()
    expect(tk.capabilities).toMatchObject({ providerDefaults: true, providerBalance: true, adminPriceSheet: true })
    expect(typeof tk.providers.defaultFor).toBe("function")
    expect(typeof tk.providers.balance).toBe("function")
    expect(typeof tk.adminPricing?.sheet).toBe("function")
  })

  it("without credits (Community, Business): no balance and no price sheet; defaultFor stays", async () => {
    config.EDITION = "business"
    const tk = buildToolkit()
    expect(tk.providers.balance).toBeUndefined()
    expect(tk.adminPricing).toBeUndefined()
    expect(await tk.providers.defaultFor!("image-to-video", "minimax")).toEqual({ id: "kie", label: "KIE.ai" })
  })

  it("the two provider members take no concurrency slot (no provider is called)", () => {
    const tk = buildToolkit()
    expect(memberLaneOf(tk.providers.defaultFor)).toBeUndefined()
    expect(memberLaneOf(tk.providers.balance)).toBeUndefined()
  })
})

describe("tk.providers.defaultFor", () => {
  it("names the provider of the platform's own chain that runs the model, as the host names it", async () => {
    const tk = buildToolkit()
    expect(await tk.providers.defaultFor!("image-to-video", "minimax")).toEqual({ id: "kie", label: "KIE.ai" })
    expect(await tk.providers.defaultFor!("video-upscale", "topaz")).toEqual({ id: "replicate", label: "Replicate" })
    expect(await tk.providers.defaultFor!("image-to-video", "kling-3-omni")).toEqual({ id: "kie", label: "KIE.ai" })
  })

  it("null for what no provider of the chain runs, and for a value that is not a name", async () => {
    const tk = buildToolkit()
    expect(await tk.providers.defaultFor!("image-to-video", "no-such-model")).toBeNull()
    expect(await tk.providers.defaultFor!("no-such-capability", "minimax")).toBeNull()
    expect(await tk.providers.defaultFor!("", "minimax")).toBeNull()
    expect(await tk.providers.defaultFor!(undefined as unknown as string, "minimax")).toBeNull()
    expect(await tk.providers.defaultFor!("image-to-video", 7 as unknown as string)).toBeNull()
  })

  it("answers the contract's PluginProviderRef", () => {
    expectTypeOf<Awaited<ReturnType<NonNullable<ReturnType<typeof buildToolkit>["providers"]["defaultFor"]>>>>().toEqualTypeOf<PluginProviderRef | null>()
  })
})

describe("tk.providers.balance", () => {
  it("the newest reading, in the provider's credits and in dollars at the rate its credits are priced at, and whose it is", async () => {
    h.snapshot = { credits: 2485.98, recordedAt: "2026-12-05T10:15:00.123Z", sameEnvironment: true }
    expect(await buildToolkit().providers.balance!()).toEqual({
      provider: { id: "kie", label: "KIE.ai" }, credits: 2485.98, usd: 2485.98 * KIE_CREDIT_USD, at: "2026-12-05T10:15:00.123Z", sameEnvironment: true,
    })
    h.snapshot = { credits: 10, recordedAt: "2026-12-05T10:16:00.000Z", sameEnvironment: false }
    expect(await buildToolkit().providers.balance!()).toMatchObject({ credits: 10, sameEnvironment: false })
  })

  it("null when no reading was ever kept; a failed read throws", async () => {
    expect(await buildToolkit().providers.balance!()).toBeNull()
    h.snapshot = new Error("The KIE credit snapshots could not be read: connection reset")
    await expect(buildToolkit().providers.balance!()).rejects.toThrow(/could not be read/)
  })

  it("answers the contract's PluginProviderBalance", () => {
    expectTypeOf<Awaited<ReturnType<NonNullable<ReturnType<typeof buildToolkit>["providers"]["balance"]>>>>().toEqualTypeOf<PluginProviderBalance | null>()
  })
})

describe("tk.adminPricing.sheet", () => {
  it("answers the admin price sheet's own read", async () => {
    expect(await buildToolkit().adminPricing!.sheet!()).toBe(h.sheet)
    expect(adminPricingSheet).toHaveBeenCalledTimes(1)
  })
})
