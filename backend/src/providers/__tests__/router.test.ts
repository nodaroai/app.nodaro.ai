/**
 * Provider router tests.
 *
 * router.ts is the central dispatch hub for every model call — 10 typed
 * wrappers (generateImage, editImage, imageToVideo, …, textToSpeech) all
 * delegate to the generic `routeAndExecute` engine. If routing breaks, every
 * provider call breaks.
 *
 * These tests mock the registry + config layers and verify:
 *   - typed wrapper → correct capability + executor signature
 *   - chain walking + fallback when first provider doesn't support model
 *   - empty-chain and no-support error paths
 *   - markup application and field passthrough (kieTaskId, seed, etc.)
 *   - resolveModule extracts the right submodule (image/video/audio)
 */

import { describe, it, expect, vi, beforeEach } from "vitest"
import type { ProviderCapability } from "../provider.interface.js"
import type { ProviderUsed, RoutingDecision } from "../config.js"

// ---------------------------------------------------------------------------
// Mocks — must be hoisted, since vi.mock() runs before imports.
// ---------------------------------------------------------------------------

// Self-heal probe must be deterministic and instant in tests — never a real
// DB read (it hung the no-provider-supports-the-model case for 5s+).
// Provider keys drive the "why did nothing serve this" message; pin them so
// the assertion doesn't depend on whichever keys the runner's .env happens to
// hold (it read GEMINI_API_KEY as the only unset one on a dev machine).
vi.mock("../../lib/config.js", () => ({
  config: {
    REPLICATE_API_TOKEN: "r8_test",
    KIE_API_KEY: "kie_test",
    ELEVENLABS_API_KEY: "el_test",
    ANTHROPIC_API_KEY: "an_test",
    GEMINI_API_KEY: "gm_test",
    FAL_KEY: "fal_test",
    HEYGEN_API_KEY: "hg_test",
    BEEBLE_API_KEY: "bb_test",
    APIFY_API_TOKEN: "ap_test",
  },
}))

vi.mock("../nodaro/index.js", () => ({
  NODARO_PROVIDER_ID: "nodaro",
  registerNodaroCloudProviderIfConnected: vi.fn(async () => false),
  unregisterNodaroCloudProvider: nodaroMocks.unregister,
}))

// The remove-direction self-heal reads the credential before walking a chain
// that contains the cloud provider — never a real DB read in here.
vi.mock("../../lib/nodaro-connect.js", () => ({
  getNodaroCredential: nodaroMocks.getCredential,
}))

// The pasted-key half of the self-heal: a forced re-read of the encrypted
// store. Never a real DB read in here; each test that needs it says what
// the re-read found.
vi.mock("../../lib/provider-credentials.js", () => ({
  refreshProviderCredentialsNow: vi.fn(async () => false),
}))

const { nodaroMocks } = vi.hoisted(() => ({
  nodaroMocks: {
    unregister: vi.fn(),
    getCredential: vi.fn(async (): Promise<{ token: string } | null> => null),
  },
}))

const { configMocks, registryMocks } = vi.hoisted(() => {
  const configMocks = {
    buildRoutingDecision: vi.fn<
      (cap: ProviderCapability, model: string) => Promise<RoutingDecision>
    >(),
    applyMarkup: vi.fn<(cost: number | null, markup: number) => number | null>(),
    resolveMarkup: vi.fn<
      (decision: RoutingDecision, providerUsed: ProviderUsed) => number
    >(),
  }
  const registryMocks = {
    supportsModel: vi.fn<
      (providerId: string, cap: ProviderCapability, model: string) => boolean
    >(),
    getProvider: vi.fn<(providerId: string) => unknown>(),
  }
  return { configMocks, registryMocks }
})

vi.mock("../config.js", () => ({
  buildRoutingDecision: configMocks.buildRoutingDecision,
  applyMarkup: configMocks.applyMarkup,
  resolveMarkup: configMocks.resolveMarkup,
}))

// A GIF or SVG input becomes a PNG still before any provider sees it
// (lib/still-input-image.ts, its own suite): here, that the router hands the
// provider what it answers.
const stillMocks = vi.hoisted(() => ({
  stillInputImages: vi.fn(async (urls?: string[]) => urls),
  stillInputImage: vi.fn(async (url: string) => url),
}))
vi.mock("../../lib/still-input-image.js", () => stillMocks)

vi.mock("../registry.js", () => ({
  providerRegistry: {
    supportsModel: registryMocks.supportsModel,
    getProvider: registryMocks.getProvider,
  },
}))

// ---------------------------------------------------------------------------
// Import module under test (after mocks registered)
// ---------------------------------------------------------------------------

import {
  generateImage,
  editImage,
  imageToVideo,
  textToVideo,
  videoToVideo,
  motionTransfer,
  videoUpscale,
  lipSync,
  generateMusic,
  textToSpeech,
} from "../router.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function decision(opts: {
  chain?: ProviderUsed[]
  markup?: number
  active?: ProviderUsed
}): RoutingDecision {
  return {
    providerChain: opts.chain ?? ["kie"],
    markupPercent: opts.markup ?? 50,
    activeProvider: opts.active ?? "kie",
    // settings is part of RoutingDecision but only consulted by config helpers,
    // not by router.ts — empty object satisfies the structural type.
    settings: {} as RoutingDecision["settings"],
  }
}

/** Build a fake provider instance with image/video/audio submodules. The
 *  caller provides the implementations they care about. */
function makeProviderInstance(impls: {
  image?: Record<string, unknown>
  video?: Record<string, unknown>
  audio?: Record<string, unknown>
}): unknown {
  return impls
}

beforeEach(() => {
  configMocks.buildRoutingDecision.mockReset()
  configMocks.applyMarkup.mockReset()
  configMocks.resolveMarkup.mockReset()
  registryMocks.supportsModel.mockReset()
  registryMocks.getProvider.mockReset()
  nodaroMocks.unregister.mockReset()
  nodaroMocks.getCredential.mockReset()
  // Default: no credential — matches the keyless-install resting state most
  // tests model; the drop-direction tests override per case.
  nodaroMocks.getCredential.mockResolvedValue(null)

  // Default markup behavior — used by most tests.
  configMocks.applyMarkup.mockImplementation((cost, markup) =>
    cost === null ? null : cost * (1 + markup / 100),
  )
  configMocks.resolveMarkup.mockImplementation((d) => d.markupPercent)
})

// ===========================================================================
// 1) routeAndExecute core engine, exercised through generateImage
// ===========================================================================

describe("a GIF or SVG input reaches every image provider as a still", () => {
  it("generateImage sends the stills of its references; editImage the still of its source", async () => {
    const generate = vi.fn().mockResolvedValue({ url: "https://r2/out.png", cost: 0.01 })
    const edit = vi.fn().mockResolvedValue({ url: "https://r2/out.png", cost: 0.01 })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["replicate"], active: "replicate" }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(makeProviderInstance({ image: { generateImage: generate, editImage: edit } }))
    stillMocks.stillInputImages.mockResolvedValueOnce(["https://scratch/still.png", "https://cdn/b.png"])
    stillMocks.stillInputImage.mockResolvedValueOnce("https://scratch/source.png")

    await generateImage("a dog", "flux-2-pro", ["https://cdn/a.gif", "https://cdn/b.png"])
    expect(stillMocks.stillInputImages).toHaveBeenCalledWith(["https://cdn/a.gif", "https://cdn/b.png"])
    expect(generate).toHaveBeenCalledWith("a dog", ["https://scratch/still.png", "https://cdn/b.png"], "flux-2-pro", undefined, undefined)

    await editImage("https://cdn/a.svg", "recraft-upscale")
    expect(edit).toHaveBeenCalledWith("https://scratch/source.png", undefined, "recraft-upscale", undefined, undefined)
  })
})

describe("routeAndExecute (via generateImage)", () => {
  it("dispatches to the first provider in the chain that supports the model", async () => {
    const generate = vi.fn().mockResolvedValue({
      url: "https://r2/img.png",
      cost: 0.02,
    })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(
      makeProviderInstance({ image: { generateImage: generate } }),
    )

    const result = await generateImage("a dog", "nano-banana")

    expect(result.url).toBe("https://r2/img.png")
    expect(result.cost).toBe(0.02)
    expect(result.providerUsed).toBe("kie")
    expect(generate).toHaveBeenCalledWith("a dog", undefined, "nano-banana", undefined, undefined)
  })

  it("walks past providers that don't support the model and uses the next one", async () => {
    const replicateGen = vi.fn().mockResolvedValue({
      url: "https://r2/replicate.png",
      cost: 0.05,
    })
    configMocks.buildRoutingDecision.mockResolvedValue(
      decision({ chain: ["kie", "replicate"] }),
    )
    // kie does NOT support, replicate DOES.
    registryMocks.supportsModel
      .mockImplementationOnce(() => false)
      .mockImplementationOnce(() => true)
    registryMocks.getProvider.mockImplementation((id) => {
      if (id === "replicate") {
        return makeProviderInstance({ image: { generateImage: replicateGen } })
      }
      return null
    })

    const result = await generateImage("a dog", "runway-only-model")

    expect(result.providerUsed).toBe("replicate")
    expect(replicateGen).toHaveBeenCalledOnce()
  })

  it("throws when the routing decision returns an empty chain", async () => {
    configMocks.buildRoutingDecision.mockResolvedValue(
      decision({ chain: [], active: "kie" }),
    )

    await expect(generateImage("a dog", "anything")).rejects.toThrow(
      /No provider available for image-generation/,
    )
  })

  // A keyless community install has NO registered providers, so an empty
  // chain is its normal state — and exactly the state in which the cloud
  // connection (registered late, or after a boot-time read failure) is the
  // only thing that could serve the job. The self-heal must run before the
  // empty-chain throw, not only after a walked chain came back null.
  it("an empty chain first tries the cloud self-heal and re-routes through it", async () => {
    const nodaroModule = await import("../nodaro/index.js")
    const selfHeal = vi.mocked(nodaroModule.registerNodaroCloudProviderIfConnected)
    // Earlier tests in this file reach the heal too; start from a clean history
    // so "registered after the heal" below keys off THIS test's call.
    selfHeal.mockClear()
    selfHeal.mockResolvedValueOnce(true)
    // The self-heal is rate-limited per process; sit outside any window an
    // earlier test in this file may have opened.
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Number.MAX_SAFE_INTEGER / 2)

    const nodaroGen = vi.fn().mockResolvedValue({ imageUrl: "https://cdn/img.png", cost: null })
    configMocks.buildRoutingDecision
      .mockResolvedValueOnce(decision({ chain: [], active: "kie" }))
      .mockResolvedValueOnce(decision({ chain: ["nodaro"], active: "kie" }))
    // Unregistered before the heal (so the heal is attempted), present after.
    registryMocks.getProvider.mockImplementation((id) =>
      id === "nodaro" && selfHeal.mock.calls.length > 0
        ? makeProviderInstance({ image: { generateImage: nodaroGen } })
        : null,
    )
    registryMocks.supportsModel.mockReturnValue(true)

    try {
      const result = await generateImage("a dog", "z-image")
      expect(selfHeal).toHaveBeenCalledOnce()
      expect(configMocks.buildRoutingDecision).toHaveBeenCalledTimes(2)
      expect(result.providerUsed).toBe("nodaro")
      expect(nodaroGen).toHaveBeenCalledOnce()
    } finally {
      nowSpy.mockRestore()
    }
  })

  // The in-app credentials promise is "paste a key on /setup, hit Run" — the
  // worker must not answer that Run with "no provider" just because its 30 s
  // poll has not come round. When the walked chain finds nothing registered,
  // the router forces one re-read of the store and re-routes through whatever
  // that registered.
  it("a chain with nothing registered re-reads the pasted keys (self-heal) and serves through the late key", async () => {
    const credentials = await import("../../lib/provider-credentials.js")
    const reread = vi.mocked(credentials.refreshProviderCredentialsNow)
    reread.mockClear()
    reread.mockResolvedValueOnce(true)
    // Sit outside any rate-limit window an earlier test opened (the previous
    // heal test pinned Date.now at MAX/2 — go later, not earlier).
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Number.MAX_SAFE_INTEGER * 0.75)

    const kieGen = vi.fn().mockResolvedValue({ imageUrl: "https://cdn/late.png", cost: 1 })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"], active: "kie" }))
    // KIE is not registered until the re-read has run (the reconcile that the
    // re-read awaits is what registers it).
    registryMocks.supportsModel.mockImplementation((id) => id === "kie" && reread.mock.calls.length > 0)
    registryMocks.getProvider.mockImplementation((id) =>
      id === "kie" && reread.mock.calls.length > 0
        ? makeProviderInstance({ image: { generateImage: kieGen } })
        : null,
    )

    try {
      const result = await generateImage("a dog", "z-image")
      expect(reread).toHaveBeenCalledOnce()
      // Rebuilt after the heal, re-walked with KIE now registered.
      expect(configMocks.buildRoutingDecision).toHaveBeenCalledTimes(2)
      expect(result.providerUsed).toBe("kie")
      expect(kieGen).toHaveBeenCalledOnce()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it("throws when no provider in the chain supports the model", async () => {
    configMocks.buildRoutingDecision.mockResolvedValue(
      decision({ chain: ["kie", "replicate"] }),
    )
    registryMocks.supportsModel.mockReturnValue(false)

    await expect(generateImage("a dog", "unknown-model")).rejects.toThrow(
      /Model "unknown-model" is not supported for image-generation by any registered provider/,
    )
  })

  it("marks the cost up only for its log line: the result carries the cost alone (the row derives display_cost, lib/job-cost-columns.ts)", async () => {
    const generate = vi.fn().mockResolvedValue({ url: "u", cost: 1 })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"], markup: 50 }))
    configMocks.resolveMarkup.mockReturnValue(40) // override
    configMocks.applyMarkup.mockImplementation((cost) => (cost === null ? null : cost * 2))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(
      makeProviderInstance({ image: { generateImage: generate } }),
    )

    const result = await generateImage("p", "m")

    expect(configMocks.resolveMarkup).toHaveBeenCalledWith(
      expect.objectContaining({ providerChain: ["kie"], markupPercent: 50 }),
      "kie",
    )
    expect(configMocks.applyMarkup).toHaveBeenCalledWith(1, 40)
    expect(result).not.toHaveProperty("displayCost")
    expect(result.cost).toBe(1)
  })

  it("preserves null cost through markup", async () => {
    const generate = vi.fn().mockResolvedValue({ url: "u", cost: null })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(
      makeProviderInstance({ image: { generateImage: generate } }),
    )

    const result = await generateImage("p", "m")

    expect(result.cost).toBeNull()
    expect(result).not.toHaveProperty("displayCost")
  })

  it("propagates passthrough fields: kieTaskId, seed, fallbackFlag, providerMs", async () => {
    const generate = vi.fn().mockResolvedValue({
      url: "u",
      cost: 0.5,
      kieTaskId: "task-abc",
      seed: 12345,
      fallbackFlag: true,
      providerMs: 4321,
    })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(
      makeProviderInstance({ image: { generateImage: generate } }),
    )

    const result = await generateImage("p", "m")

    expect(result.kieTaskId).toBe("task-abc")
    expect(result.seed).toBe(12345)
    expect(result.fallbackFlag).toBe(true)
    expect(result.providerMs).toBe(4321)
  })

  // Lane 1 of the relay cost passthrough (spec §8.2). The NodaroCloud*
  // providers set relayJobId/relayCredits on their ProviderResult, and every
  // router-lane handler reads them off the RouteResult the router hands back —
  // image-ai forwards `result` whole, video-ai spreads `resultMeta`/
  // `upscaleMeta`. A router that rebuilds the result without them makes every
  // relayed generation settle on nothing.
  it("propagates relay provenance: relayJobId and relayCredits", async () => {
    const generate = vi.fn().mockResolvedValue({
      url: "u",
      cost: null,
      relayJobId: "cloud-9",
      relayCredits: 24,
    })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(
      makeProviderInstance({ image: { generateImage: generate } }),
    )

    const result = await generateImage("p", "m")

    expect(result.relayJobId).toBe("cloud-9")
    expect(result.relayCredits).toBe(24)
  })

  it("carries relayCredits null when the far end withheld the figure", async () => {
    const generate = vi.fn().mockResolvedValue({
      url: "u",
      cost: null,
      relayJobId: "cloud-9",
      relayCredits: null,
    })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(
      makeProviderInstance({ image: { generateImage: generate } }),
    )

    const result = await generateImage("p", "m")

    expect(result.relayJobId).toBe("cloud-9")
    expect(result.relayCredits).toBeNull()
  })

  // The other direction, and the byte-identity claim this branch rests on:
  // `relayFieldsFrom` keys on the PRESENCE of relayJobId, so a vendor result
  // must not produce the key at all — an `undefined` value would be indistin-
  // guishable here but would start appearing in object spreads downstream.
  it("a vendor result yields no relay keys at all", async () => {
    const generate = vi.fn().mockResolvedValue({ url: "u", cost: 1 })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(
      makeProviderInstance({ image: { generateImage: generate } }),
    )

    const result = await generateImage("p", "m")

    expect("relayJobId" in result).toBe(false)
    expect("relayCredits" in result).toBe(false)
    expect("maskEditSourceUrl" in result).toBe(false)
  })

  // The image-to-image handler pastes the source back outside a mask only when
  // the result names it; a router that rebuilt the result without it would
  // deliver the model's redraw of the whole picture.
  it("propagates maskEditSourceUrl, the source a masked edit was sent", async () => {
    const generate = vi.fn().mockResolvedValue({ url: "u", cost: 1, maskEditSourceUrl: "https://src.png" })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(
      makeProviderInstance({ image: { generateImage: generate } }),
    )

    const result = await generateImage("p", "m")

    expect(result.maskEditSourceUrl).toBe("https://src.png")
  })

  // An alternate route's run (lib/alternate-route.ts) carries `routedVia`; the
  // video handlers then keep its own cost instead of re-deriving the default
  // upstream's. Absent on every other result, as the relay keys are.
  it("propagates routedVia, and yields no such key for any other result", async () => {
    const run = vi.fn().mockResolvedValueOnce({ url: "u", cost: 0.4, routedVia: "route-1" }).mockResolvedValueOnce({ url: "u", cost: 1 })
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(makeProviderInstance({ video: { textToVideo: run } }))

    const routed = await textToVideo("p", "m")
    expect(routed.routedVia).toBe("route-1")
    expect(routed.cost).toBe(0.4)
    expect("kieTaskId" in routed && routed.kieTaskId !== undefined).toBe(false)

    const plain = await textToVideo("p", "m")
    expect("routedVia" in plain).toBe(false)
  })

  it("throws when the resolved provider instance is missing the requested submodule", async () => {
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    // No `image` submodule → resolveModule throws.
    registryMocks.getProvider.mockReturnValue(makeProviderInstance({ video: {} }))

    await expect(generateImage("p", "m")).rejects.toThrow(
      /does not have a "image" module/,
    )
  })

  it("propagates errors from the executor (not silenced by router)", async () => {
    const generate = vi.fn().mockRejectedValue(new Error("KIE 502"))
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(
      makeProviderInstance({ image: { generateImage: generate } }),
    )

    await expect(generateImage("p", "m")).rejects.toThrow(/KIE 502/)
  })

  it("does NOT fall back to next provider on executor error (only on unsupported-model)", async () => {
    const kieGen = vi.fn().mockRejectedValue(new Error("KIE 502"))
    const replicateGen = vi.fn()
    configMocks.buildRoutingDecision.mockResolvedValue(
      decision({ chain: ["kie", "replicate"] }),
    )
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockImplementation((id) =>
      id === "kie"
        ? makeProviderInstance({ image: { generateImage: kieGen } })
        : makeProviderInstance({ image: { generateImage: replicateGen } }),
    )

    await expect(generateImage("p", "m")).rejects.toThrow(/KIE 502/)
    expect(replicateGen).not.toHaveBeenCalled()
  })
})

// ===========================================================================
// 2) Each typed wrapper hits the right capability & calls the right method
// ===========================================================================

describe("typed wrapper dispatch", () => {
  function setupSuccessfulCall(
    submodule: "image" | "video" | "audio",
    method: string,
    impl: (...args: unknown[]) => Promise<unknown>,
  ) {
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(
      makeProviderInstance({ [submodule]: { [method]: impl } }),
    )
  }

  it("editImage routes via image-editing capability + editImage method", async () => {
    const fn = vi.fn().mockResolvedValue({ url: "u", cost: 0 })
    setupSuccessfulCall("image", "editImage", fn)

    await editImage("https://input.png", "nano-banana-edit", "make it red", { foo: 1 })

    expect(configMocks.buildRoutingDecision).toHaveBeenCalledWith(
      "image-editing",
      "nano-banana-edit",
    )
    expect(fn).toHaveBeenCalledWith("https://input.png", "make it red", "nano-banana-edit", { foo: 1 }, undefined)
  })

  it("imageToVideo routes via image-to-video capability + imageToVideo method", async () => {
    const fn = vi.fn().mockResolvedValue({ url: "u", cost: 0 })
    setupSuccessfulCall("video", "imageToVideo", fn)

    await imageToVideo("img", "veo3", "prompt", 8, "endframe", { mode: "pro" })

    expect(configMocks.buildRoutingDecision).toHaveBeenCalledWith("image-to-video", "veo3")
    expect(fn).toHaveBeenCalledWith("img", "prompt", "veo3", 8, "endframe", { mode: "pro" }, undefined)
  })

  it("textToVideo routes via text-to-video capability + textToVideo method", async () => {
    const fn = vi.fn().mockResolvedValue({ url: "u", cost: 0 })
    setupSuccessfulCall("video", "textToVideo", fn)

    await textToVideo("a duck", "kling", 10, "16:9", { sound: true })

    expect(configMocks.buildRoutingDecision).toHaveBeenCalledWith("text-to-video", "kling")
    expect(fn).toHaveBeenCalledWith("a duck", "kling", 10, "16:9", { sound: true }, undefined)
  })

  it("videoToVideo routes via video-to-video capability", async () => {
    const fn = vi.fn().mockResolvedValue({ url: "u", cost: 0 })
    setupSuccessfulCall("video", "videoToVideo", fn)

    await videoToVideo("vid", "wan", "p", { aspectRatio: "16:9" })

    expect(configMocks.buildRoutingDecision).toHaveBeenCalledWith("video-to-video", "wan")
    expect(fn).toHaveBeenCalledWith("vid", "p", "wan", { aspectRatio: "16:9" }, undefined)
  })

  it("motionTransfer routes via motion-transfer capability", async () => {
    const fn = vi.fn().mockResolvedValue({ url: "u", cost: 0 })
    setupSuccessfulCall("video", "motionTransfer", fn)

    await motionTransfer("img", "vid", "kling", "p", { resolution: "720p" })

    expect(configMocks.buildRoutingDecision).toHaveBeenCalledWith("motion-transfer", "kling")
    expect(fn).toHaveBeenCalledWith("img", "vid", "p", { resolution: "720p" }, undefined)
  })

  it("videoUpscale routes via video-upscale capability", async () => {
    const fn = vi.fn().mockResolvedValue({ url: "u", cost: 0 })
    setupSuccessfulCall("video", "videoUpscale", fn)

    await videoUpscale("vid", "topaz", { targetResolution: "4k", targetFps: 60 }, { mode: "fast" })

    expect(configMocks.buildRoutingDecision).toHaveBeenCalledWith("video-upscale", "topaz")
    expect(fn).toHaveBeenCalledWith("vid", { targetResolution: "4k", targetFps: 60 }, { mode: "fast" }, undefined)
  })

  it("lipSync routes via lip-sync capability", async () => {
    const fn = vi.fn().mockResolvedValue({ url: "u", cost: 0 })
    setupSuccessfulCall("video", "lipSync", fn)

    await lipSync("img", "audio", "kling-avatar", "motion-prompt", "720p", 42)

    expect(configMocks.buildRoutingDecision).toHaveBeenCalledWith("lip-sync", "kling-avatar")
    expect(fn).toHaveBeenCalledWith("img", "audio", "motion-prompt", "kling-avatar", "720p", 42, undefined, undefined)
  })

  it("generateMusic routes via music-generation capability + audio submodule", async () => {
    const fn = vi.fn().mockResolvedValue({ url: "u", cost: 0 })
    setupSuccessfulCall("audio", "generateMusic", fn)

    await generateMusic("rock anthem", "suno-v5", 60, "lyrics here")

    expect(configMocks.buildRoutingDecision).toHaveBeenCalledWith("music-generation", "suno-v5")
    expect(fn).toHaveBeenCalledWith("rock anthem", "suno-v5", 60, "lyrics here", undefined)
  })

  it("textToSpeech routes via text-to-speech capability + audio submodule", async () => {
    const fn = vi.fn().mockResolvedValue({ url: "u", cost: 0 })
    setupSuccessfulCall("audio", "textToSpeech", fn)

    await textToSpeech("hello world", "elevenlabs-turbo", "voice-id-1", { speed: 1 })

    expect(configMocks.buildRoutingDecision).toHaveBeenCalledWith(
      "text-to-speech",
      "elevenlabs-turbo",
    )
    expect(fn).toHaveBeenCalledWith("hello world", "voice-id-1", "elevenlabs-turbo", { speed: 1 }, undefined)
  })
})

// ===========================================================================
// 3) resolveModule submodule routing — image vs video vs audio
// ===========================================================================

describe("resolveModule submodule selection", () => {
  it("image capability requires image submodule", async () => {
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    // Provider has video + audio but NOT image — should fail for image op
    registryMocks.getProvider.mockReturnValue(makeProviderInstance({ video: {}, audio: {} }))

    await expect(generateImage("p", "m")).rejects.toThrow(/does not have a "image" module/)
  })

  it("video capability requires video submodule", async () => {
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(makeProviderInstance({ image: {} }))

    await expect(textToVideo("p", "m")).rejects.toThrow(/does not have a "video" module/)
  })

  it("audio capability requires audio submodule", async () => {
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockReturnValue(makeProviderInstance({ video: {} }))

    await expect(textToSpeech("hi", "m")).rejects.toThrow(/does not have a "audio" module/)
  })
})

// ===========================================================================
// 4) Chain semantics: walks ALL providers in order
// ===========================================================================

describe("chain order is preserved", () => {
  it("uses the first provider in the chain when both support the model", async () => {
    const kieGen = vi.fn().mockResolvedValue({ url: "kie-result", cost: 0.01 })
    const replicateGen = vi.fn().mockResolvedValue({ url: "replicate-result", cost: 0.02 })
    configMocks.buildRoutingDecision.mockResolvedValue(
      decision({ chain: ["kie", "replicate"] }),
    )
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockImplementation((id) =>
      id === "kie"
        ? makeProviderInstance({ image: { generateImage: kieGen } })
        : makeProviderInstance({ image: { generateImage: replicateGen } }),
    )

    const result = await generateImage("p", "m")

    expect(result.url).toBe("kie-result")
    expect(result.providerUsed).toBe("kie")
    expect(replicateGen).not.toHaveBeenCalled()
  })

  it("supportsModel called once per provider until match (no extra polling)", async () => {
    const replicateGen = vi.fn().mockResolvedValue({ url: "u", cost: 0 })
    configMocks.buildRoutingDecision.mockResolvedValue(
      decision({ chain: ["kie", "replicate"] }),
    )
    registryMocks.supportsModel.mockImplementation((id) => id === "replicate")
    registryMocks.getProvider.mockImplementation((id) =>
      id === "replicate"
        ? makeProviderInstance({ image: { generateImage: replicateGen } })
        : null,
    )

    await generateImage("p", "m")

    expect(registryMocks.supportsModel).toHaveBeenCalledTimes(2)
    expect(registryMocks.supportsModel).toHaveBeenNthCalledWith(1, "kie", "image-generation", "m", undefined)
    expect(registryMocks.supportsModel).toHaveBeenNthCalledWith(2, "replicate", "image-generation", "m", undefined)
  })
})

describe("stale nodaro registration is dropped at selection time (#771, remove-direction self-heal)", () => {
  // The disconnect route can only unregister in the API process; routing runs
  // in the worker and orchestrator too, so the router itself must notice a
  // registered cloud provider whose credential is gone and drop it BEFORE the
  // walk — the walk has no per-provider catch, so a selected dead provider
  // would throw the raw "nodaro.ai is not connected" at the user.
  const kieGen = () => {
    const generate = vi.fn().mockResolvedValue({ url: "https://r2/img.png", cost: 0.02 })
    registryMocks.supportsModel.mockReturnValue(true)
    registryMocks.getProvider.mockImplementation((id) =>
      id === "kie" ? makeProviderInstance({ image: { generateImage: generate } }) : { stale: true },
    )
    return generate
  }

  it("credential gone -> unregisters, rebuilds the chain, and the next provider serves", async () => {
    nodaroMocks.getCredential.mockResolvedValue(null)
    kieGen()
    configMocks.buildRoutingDecision
      .mockResolvedValueOnce(decision({ chain: ["nodaro", "kie"] }))
      .mockResolvedValueOnce(decision({ chain: ["kie"] }))

    const result = await generateImage("a dog", "nano-banana")

    expect(nodaroMocks.unregister).toHaveBeenCalledTimes(1)
    expect(configMocks.buildRoutingDecision).toHaveBeenCalledTimes(2)
    expect(result.providerUsed).toBe("kie")
  })

  it("credential present -> the registration stands, no rebuild", async () => {
    nodaroMocks.getCredential.mockResolvedValue({ token: "ndr_live" })
    const generate = vi.fn().mockResolvedValue({ url: "https://r2/img.png", cost: 0.01 })
    registryMocks.supportsModel
      .mockImplementationOnce(() => false) // nodaro doesn't carry this model
      .mockImplementationOnce(() => true)
    registryMocks.getProvider.mockImplementation((id) =>
      id === "kie" ? makeProviderInstance({ image: { generateImage: generate } }) : { live: true },
    )
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["nodaro", "kie"] }))

    await generateImage("a dog", "nano-banana")

    expect(nodaroMocks.unregister).not.toHaveBeenCalled()
    expect(configMocks.buildRoutingDecision).toHaveBeenCalledTimes(1)
  })

  it("a credential read failure is UNKNOWN, not stale — never unregisters on it", async () => {
    nodaroMocks.getCredential.mockRejectedValue(new Error("settings store unreachable"))
    kieGen()
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["nodaro", "kie"] }))
    registryMocks.supportsModel.mockImplementationOnce(() => false).mockImplementationOnce(() => true)

    await generateImage("a dog", "nano-banana")

    expect(nodaroMocks.unregister).not.toHaveBeenCalled()
  })

  it("a chain without nodaro never reads the credential at all", async () => {
    kieGen()
    configMocks.buildRoutingDecision.mockResolvedValue(decision({ chain: ["kie"] }))

    await generateImage("a dog", "nano-banana")

    expect(nodaroMocks.getCredential).not.toHaveBeenCalled()
    expect(nodaroMocks.unregister).not.toHaveBeenCalled()
  })
})

