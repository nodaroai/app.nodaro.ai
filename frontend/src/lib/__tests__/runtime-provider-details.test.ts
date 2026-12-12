// @test-watches frontend/public/config.js
/**
 * Whether the deployment hides its provider details, as /config.js answers it
 * from the first render (`runtimeProviderDetailsHidden`): hidden where the
 * file says so, shown where it was written at boot without saying so, and no
 * answer where there is no written file to ask (none at all, or the empty
 * stand-in a dev server or a plain build serves), so the callers wait for the
 * surface.
 */
import { afterEach, describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { runInNewContext } from "node:vm"
import { runtimeProviderDetailsHidden } from "../runtime-config"

const STAND_IN = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "public", "config.js")

afterEach(() => {
  delete window.__NODARO_RUNTIME__
})

describe("runtimeProviderDetailsHidden", () => {
  it("is true where /config.js says the provider details are hidden", () => {
    window.__NODARO_RUNTIME__ = { apiUrl: "https://app.example.com", supabaseAnonKey: "anon", providerDetailsHidden: true }
    expect(runtimeProviderDetailsHidden()).toBe(true)
    window.__NODARO_RUNTIME__ = { providerDetailsHidden: true }
    expect(runtimeProviderDetailsHidden()).toBe(true)
  })

  it("is false where /config.js was written at boot without saying so", () => {
    window.__NODARO_RUNTIME__ = { apiUrl: "https://app.example.com", supabaseAnonKey: "anon" }
    expect(runtimeProviderDetailsHidden()).toBe(false)
  })

  it("gives no answer where there is no written /config.js: none at all, or an empty one", () => {
    expect(runtimeProviderDetailsHidden()).toBeUndefined()
    window.__NODARO_RUNTIME__ = {}
    expect(runtimeProviderDetailsHidden()).toBeUndefined()
  })

  it("gives no answer for a value other than true", () => {
    for (const value of [false, "true", 1, null, {}]) {
      window.__NODARO_RUNTIME__ = { apiUrl: "https://app.example.com", providerDetailsHidden: value as never }
      expect(runtimeProviderDetailsHidden(), JSON.stringify(value)).toBeUndefined()
    }
  })

  it("reads the stand-in that a dev server or a plain build serves as no answer", () => {
    const page: { __NODARO_RUNTIME__?: unknown } = {}
    runInNewContext(readFileSync(STAND_IN, "utf8"), { window: page })
    window.__NODARO_RUNTIME__ = page.__NODARO_RUNTIME__ as typeof window.__NODARO_RUNTIME__
    expect(runtimeProviderDetailsHidden()).toBeUndefined()
  })
})
