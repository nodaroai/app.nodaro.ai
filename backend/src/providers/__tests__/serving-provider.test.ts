/**
 * Who runs a model on the platform's own chain (providers/serving-provider.ts),
 * answered without running anything, for a screen that names that provider
 * (`tk.providers.defaultFor`). It must be the router's own pick in every
 * process: the video worker, whose registry holds every provider with a key,
 * and the API server, whose registry may hold none (there the providers'
 * declarations answer, providers/declared.ts, under the key rule registration
 * follows).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

// The chain's app settings (no Nodaro Cloud preferences); everything else of the module as it is.
vi.mock("@/lib/app-settings.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/app-settings.js")>()),
  getAppSettings: vi.fn(async () => ({ ai_provider: "kie", cost_markup_percent: 0, nodaro_provider_prefs: null })),
}))
// Never a database read for the keys store: the keys are set below, per test.
vi.mock("@/lib/provider-credentials.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/provider-credentials.js")>()),
  loadProviderCredentials: vi.fn(async () => undefined),
  refreshProviderCredentialsIfStale: vi.fn(async () => false),
  refreshProviderCredentialsNow: vi.fn(async () => false),
}))

import type { ProviderCapability, ProviderInfo } from "../provider.interface.js"
import { baseProviderChain } from "../base-chain.js"
import { buildRoutingDecision } from "../config.js"
import { DECLARED_PROVIDER_INFO, providerInfoInForce } from "../declared.js"
import { reconcileProviders } from "../index.js"
import { providerRegistry } from "../registry.js"
import { textToVideo } from "../router.js"
import { defaultProviderOf } from "../serving-provider.js"
import {
  _resetProviderKeysRuntimeForTests, PROVIDER_KEY_IDS, setEnvProviderKeys, setProviderKeyOverrides, type ProviderKeyId,
} from "../../lib/provider-keys-runtime.js"

/** Every capability: a declaration's `supportedModels` is a record over all of them. */
const CAPABILITIES = Object.keys(DECLARED_PROVIDER_INFO.kie.supportedModels) as ProviderCapability[]

/** Every provider a capability's own chain asks (the Nodaro Cloud connection joins only where it is registered). */
const CHAIN_IDS = [...new Set(CAPABILITIES.flatMap((c) => baseProviderChain(c)))].filter((id) => id !== "nodaro")

const asKeyId = (id: string): ProviderKeyId => {
  expect(PROVIDER_KEY_IDS as readonly string[], `${id} is a chain provider with no key id`).toContain(id)
  return id as ProviderKeyId
}

/** A key in force for every chain provider. */
const allKeys = () => Object.fromEntries(CHAIN_IDS.map((id) => [asKeyId(id), `${id}-key`])) as Partial<Record<ProviderKeyId, string>>

/** The chain providers' declarations, as the API server answers them (keys set, nothing registered). */
const declared = (): ProviderInfo[] => CHAIN_IDS.map((id) => providerInfoInForce(id)!)

/** A provider instance whose every text-to-video call says which provider ran it. */
const fakeInstance = (id: string) => ({ video: { textToVideo: async () => ({ url: `https://cdn.test/${id}.mp4`, cost: 0 }) } })

/** The worker: every chain provider registered. */
function registerAll(): void {
  for (const info of declared()) providerRegistry.register(info, fakeInstance(info.id))
}

/** The API server before any key change: nothing registered. */
function unregisterAll(): void {
  for (const id of CHAIN_IDS) providerRegistry.unregister(id)
}

/** Every (capability, model) a chain provider declares. */
function everyDeclaredModel(): Array<[ProviderCapability, string]> {
  const out = new Map<string, [ProviderCapability, string]>()
  for (const info of declared()) {
    for (const [capability, models] of Object.entries(info.supportedModels) as Array<[ProviderCapability, readonly string[]]>) {
      for (const model of models) out.set(`${capability} ${model}`, [capability, model])
    }
  }
  return [...out.values()]
}

const idOf = async (capability: ProviderCapability, model: string) => (await defaultProviderOf(capability, model))?.id ?? null

beforeEach(() => {
  _resetProviderKeysRuntimeForTests()
  setEnvProviderKeys(allKeys())
  unregisterAll()
})
afterAll(() => {
  unregisterAll()
  _resetProviderKeysRuntimeForTests()
})

describe("the declarations a process without the providers answers from", () => {
  it("every provider of every capability's chain is declared, and answers when its key is in force", () => {
    expect(CHAIN_IDS.length).toBeGreaterThan(1)
    for (const id of CHAIN_IDS) {
      expect(providerInfoInForce(id), `${id} has no declaration`).toBe(DECLARED_PROVIDER_INFO[id as keyof typeof DECLARED_PROVIDER_INFO])
    }
  })

  it("registering a provider registers exactly its declaration", async () => {
    await reconcileProviders(Object.keys(DECLARED_PROVIDER_INFO) as ProviderKeyId[])
    for (const [id, info] of Object.entries(DECLARED_PROVIDER_INFO)) expect(providerRegistry.getProviderInfo(id)).toBe(info)
  })
})

describe("defaultProviderOf, with no provider registered (the API server)", () => {
  it("names the first provider of the chain that serves the model: KIE for its own, Replicate for its own", async () => {
    expect(await defaultProviderOf("image-to-video", "minimax")).toBe(DECLARED_PROVIDER_INFO.kie)
    expect(await defaultProviderOf("video-upscale", "topaz")).toBe(DECLARED_PROVIDER_INFO.replicate)
    // Both declare Kling 3 Omni, and KIE comes first: it is asked of the model, not of one run's pictures.
    expect(await idOf("image-to-video", "kling-3-omni")).toBe("kie")
    expect((await defaultProviderOf("image-to-video", "minimax"))?.name).toBe("KIE.ai")
  })

  it("a provider whose key is not in force serves nothing, as its registration would not exist", async () => {
    setEnvProviderKeys({ kie: "kie-key" })
    expect(await idOf("video-upscale", "topaz")).toBeNull()
    expect(await idOf("image-to-video", "minimax")).toBe("kie")
    setEnvProviderKeys({ replicate: "replicate-key" })
    expect(await idOf("image-to-video", "kling-3-omni")).toBe("replicate")
    expect(await idOf("image-to-video", "minimax")).toBeNull()
    setEnvProviderKeys({ kie: "kie-key" })
    await setProviderKeyOverrides({ kie: { disabled: true } })
    expect(await idOf("image-to-video", "minimax")).toBeNull()
  })

  it("null for a model, or a capability, no provider of the chain serves", async () => {
    expect(await idOf("image-to-video", "no-such-model")).toBeNull()
    expect(await idOf("no-such-capability" as ProviderCapability, "minimax")).toBeNull()
    expect(await idOf("constructor" as ProviderCapability, "minimax")).toBeNull()
    expect(await idOf("image-to-video", "")).toBeNull()
  })
})

describe("the same answer as the router's own walk", () => {
  it("for every model a chain provider declares, the API server answers what the worker's registry answers", async () => {
    const all = everyDeclaredModel()
    expect(all.length).toBeGreaterThan(50)
    const api = await Promise.all(all.map(([c, m]) => idOf(c, m)))
    registerAll()
    const worker = await Promise.all(all.map(([c, m]) => idOf(c, m)))
    // The router's walk: the chain it builds, the first provider the registry says supports the model.
    const walked = await Promise.all(
      all.map(async ([c, m]) => (await buildRoutingDecision(c, m)).providerChain.find((id) => providerRegistry.supportsModel(id, c, m)) ?? null),
    )
    expect(api).toEqual(worker)
    expect(worker).toEqual(walked)
    // Every declared model is served by someone (the chain reaches its provider).
    expect(api.filter((id) => id === null)).toEqual([])
  })

  it("is the provider the router runs a text-to-video request on, model by model", async () => {
    registerAll()
    const models = [...new Set(declared().flatMap((info) => info.supportedModels["text-to-video"]))]
    expect(models.length).toBeGreaterThan(5)
    for (const model of models) {
      const ran = await textToVideo("a prompt", model)
      expect({ model, provider: await idOf("text-to-video", model) }).toEqual({ model, provider: ran.providerUsed })
    }
  })
})
