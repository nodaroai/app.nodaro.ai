/**
 * useProviderDetailsHidden: /config.js says the deployment hides its provider
 * details from the first render, GET /v1/billing/surface once it has loaded;
 * either is enough, and until one of them says so the details are shown.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { renderHook } from "@testing-library/react"

const surface = vi.hoisted(() => ({ hidden: false, loading: false }))
vi.mock("@/hooks/use-billing-surface", () => ({
  useBillingSurface: () => ({ surface: surface.hidden ? { providerDetailsHidden: true } : {}, isLoading: surface.loading }),
}))

import { useProviderDetailsHidden } from "../use-provider-details-hidden"

const hidden = (): boolean => renderHook(() => useProviderDetailsHidden()).result.current

beforeEach(() => {
  surface.hidden = false
  surface.loading = false
})

afterEach(() => {
  delete window.__NODARO_RUNTIME__
})

describe("useProviderDetailsHidden", () => {
  it("is true from the first render where /config.js says so, before the surface has answered", () => {
    window.__NODARO_RUNTIME__ = { apiUrl: "https://app.example.com", providerDetailsHidden: true }
    surface.loading = true
    expect(hidden()).toBe(true)
  })

  it("stays true where /config.js says so and the surface could not be read", () => {
    window.__NODARO_RUNTIME__ = { providerDetailsHidden: true }
    expect(hidden()).toBe(true)
  })

  it("follows the surface where /config.js was written without the flag, is the empty stand-in, or is missing", () => {
    const configs = [{ apiUrl: "https://app.example.com" }, {}, undefined]
    for (const config of configs) {
      window.__NODARO_RUNTIME__ = config
      surface.hidden = false
      expect(hidden(), JSON.stringify(config)).toBe(false)
      surface.hidden = true
      expect(hidden(), JSON.stringify(config)).toBe(true)
    }
  })
})
