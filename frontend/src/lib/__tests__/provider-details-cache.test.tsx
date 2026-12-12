/**
 * Whether the deployment hides its provider details, read from /config.js
 * from the first render and from the billing surface the app cached: off until
 * one of them says so, followed when the surface arrives, never fetched here,
 * and harmless where a test stands a stub in for the query client or mocks
 * @tanstack/react-query without one.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { queryClient } from "@/lib/query-client"
import { BILLING_SURFACE_QUERY_KEY } from "@/lib/billing-surface"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"
import {
  providerDetailsHiddenNow,
  providerSafeCopy,
  providerSafeLabel,
  useProviderDetailsHiddenFromCache,
  useProviderSafeLabel,
} from "../provider-details-cache"

afterEach(() => {
  standProviderDetailsHidden(false)
  delete window.__NODARO_RUNTIME__
})

/** /config.js as start.sh writes it at boot. */
const WRITTEN = { apiUrl: "https://app.example.com", supabaseAnonKey: "anon" }

describe("the provider-details setting, read from the cached surface", () => {
  it("is off before the surface loads, and copy passes as it is, the same string", () => {
    expect(providerDetailsHiddenNow()).toBe(false)
    const text = "MMAudio (Replicate)"
    expect(providerSafeCopy(text)).toBe(text)
    expect(providerSafeLabel(text)).toBe(text)
  })

  it("follows the surface the app cached, both ways", () => {
    standProviderDetailsHidden(true)
    expect(providerDetailsHiddenNow()).toBe(true)
    expect(providerSafeCopy("MMAudio (Replicate)")).toBe("MMAudio")
    expect(providerSafeLabel("KIE flexible resolution, 480p–720p")).toBe("Flexible resolution, 480p–720p")
    standProviderDetailsHidden(false)
    expect(providerDetailsHiddenNow()).toBe(false)
    expect(providerSafeCopy("MMAudio (Replicate)")).toBe("MMAudio (Replicate)")
  })

  it("a setting passed in wins over the cache", () => {
    expect(providerSafeCopy("MMAudio (Replicate)", true)).toBe("MMAudio")
    standProviderDetailsHidden(true)
    expect(providerSafeLabel("Runway (via KIE)", false)).toBe("Runway (via KIE)")
  })

  it("draws its readers again when the surface arrives", () => {
    const { result } = renderHook(() => useProviderDetailsHiddenFromCache())
    expect(result.current).toBe(false)
    standProviderDetailsHidden(true)
    expect(result.current).toBe(true)
  })

  it("hands a new label function when the setting changes", () => {
    const { result } = renderHook(() => useProviderSafeLabel())
    const shown = result.current
    expect(shown("Runway (via KIE)")).toBe("Runway (via KIE)")
    standProviderDetailsHidden(true)
    expect(result.current).not.toBe(shown)
    expect(result.current("Runway (via KIE)")).toBe("Runway")
  })

  it("keeps the last answer when the surface leaves the cache (the setting is the deployment's)", () => {
    standProviderDetailsHidden(true)
    act(() => {
      queryClient.removeQueries({ queryKey: BILLING_SURFACE_QUERY_KEY, exact: true })
    })
    expect(providerDetailsHiddenNow()).toBe(true)
  })

  it("loads with the dictionary where a test mocks @tanstack/react-query without its QueryClient", async () => {
    vi.resetModules()
    vi.doMock("@tanstack/react-query", () => ({ useQuery: vi.fn() }))
    try {
      const { translate } = await import("@/lib/i18n")
      const { en } = await import("@/lib/i18n/en")
      expect(translate("en", "common.loading")).toBe(en["common.loading"])
      const fresh = await import("../provider-details-cache")
      await vi.dynamicImportSettled()
      expect(fresh.providerDetailsHiddenNow()).toBe(false)
      window.__NODARO_RUNTIME__ = { ...WRITTEN, providerDetailsHidden: true }
      expect(fresh.providerDetailsHiddenNow()).toBe(true)
    } finally {
      vi.doUnmock("@tanstack/react-query")
      vi.resetModules()
    }
  })

  it("reads a stand-in query client with no cache, as many tests mock it, as shown, without throwing", async () => {
    vi.resetModules()
    vi.doMock("@/lib/query-client", () => ({ queryClient: { getQueryData: vi.fn() } }))
    try {
      const fresh = await import("../provider-details-cache")
      expect(fresh.providerDetailsHiddenNow()).toBe(false)
      expect(fresh.providerSafeCopy("MMAudio (Replicate)")).toBe("MMAudio (Replicate)")
      await vi.dynamicImportSettled()
      expect(fresh.providerDetailsHiddenNow()).toBe(false)
    } finally {
      vi.doUnmock("@/lib/query-client")
      vi.resetModules()
    }
  })
})

describe("the provider-details setting, where /config.js says it", () => {
  it("is on from the first read where /config.js says so, before any surface, and the copy names no provider", () => {
    window.__NODARO_RUNTIME__ = { ...WRITTEN, providerDetailsHidden: true }
    expect(providerDetailsHiddenNow()).toBe(true)
    expect(providerSafeCopy("MMAudio (Replicate)")).toBe("MMAudio")
    expect(providerSafeLabel("Runway (via KIE)")).toBe("Runway")
  })

  it("stays on where the surface then says the details are shown", () => {
    window.__NODARO_RUNTIME__ = { ...WRITTEN, providerDetailsHidden: true }
    standProviderDetailsHidden(false)
    expect(providerDetailsHiddenNow()).toBe(true)
  })

  it("draws its readers hidden from their first render", () => {
    window.__NODARO_RUNTIME__ = { ...WRITTEN, providerDetailsHidden: true }
    expect(renderHook(() => useProviderDetailsHiddenFromCache()).result.current).toBe(true)
    expect(renderHook(() => useProviderSafeLabel()).result.current("Runway (via KIE)")).toBe("Runway")
  })

  it("follows the surface where /config.js was written without the flag, is the empty stand-in, or is missing", () => {
    for (const config of [WRITTEN, {}, undefined]) {
      window.__NODARO_RUNTIME__ = config
      expect(providerDetailsHiddenNow(), JSON.stringify(config)).toBe(false)
      standProviderDetailsHidden(true)
      expect(providerDetailsHiddenNow(), JSON.stringify(config)).toBe(true)
      standProviderDetailsHidden(false)
    }
  })
})
