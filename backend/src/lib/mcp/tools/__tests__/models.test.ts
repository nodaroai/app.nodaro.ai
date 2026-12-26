import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify from "fastify"
import { newSession } from "../../session.js"
import type { Scope } from "../../../scopes.js"
import { buildServer, callTool, listTools } from "./_helpers.js"

/**
 * Tests assume EDITION=cloud (from `src/test/setup.ts`), so the cloud-only
 * `check_balance` and `credit_transactions` tools register when
 * `credits:read` is granted.
 */

vi.mock("../../../supabase.js", () => ({
  supabase: { from: vi.fn() },
}))

vi.mock("../../../../ee/billing/credits.js", () => ({
  STATIC_CREDIT_COSTS: {
    "nano-banana": 2,
    veo3_lite: 79,
    "elevenlabs-v3": 4,
    "combine-videos": 0,
  },
  CreditsService: {
    getBalance: vi.fn().mockResolvedValue({
      total: 250,
      subscription: 200,
      topup: 50,
      dailySpent: 12,
      dailyLimit: 50,
      monthlyAllocation: 250,
      tier: "free",
      features: {},
      periodEnd: null,
      appCreditsAllowance: 0,
    }),
  },
}))

// The prices a run is charged — the admin's, which can sit above the
// catalog's base figures. `loadChargedPrices` is the shim over the billing
// module; the pricing test below pins that list_models serves these.
const { chargedByIdentifier, llmQuotes } = vi.hoisted(() => ({
  chargedByIdentifier: new Map<string, number>([["nano-banana-2", 22], ["nano-banana-2:2K", 55]]),
  // The metered LLM keys the charged prices quote (metered pricing on): an estimate, or unpriced.
  llmQuotes: new Map<string, { kind: "estimate"; credits: number } | { kind: "unpriced" }>([
    ["llm-chat:claude-opus-5.5", { kind: "estimate", credits: 11 }],
    ["llm-chat:gemini-4-argon", { kind: "unpriced" }],
  ]),
}))
vi.mock("../../../pricing/charged-prices.js", () => ({
  loadChargedPrices: async () => ({
    credits: (identifier: string) => chargedByIdentifier.get(identifier),
    llmQuote: (identifier: string) => llmQuotes.get(identifier) ?? null,
  }),
}))

// Mutable edition flag: default matches setup.ts's EDITION=cloud; the
// pricing-stripping test flips it to model a community/business install.
let mockHasCredits = true
vi.mock("../../../config.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../../config.js")>()
  return { ...orig, hasCredits: () => mockHasCredits }
})

const { registerModels, projectModel } = await import("../models.js")
const { MODEL_CATALOG } = await import("@nodaro/shared/model-catalog")
const { supabase } = await import("../../../supabase.js")

beforeEach(() => {
  vi.clearAllMocks()
})

describe("list_models tool (always available)", () => {
  it("returns the static catalog reshaped as a list", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({
        userId: "u1",
        scopes: [] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_models", {})
    expect(result.isError).toBeUndefined()
    // Use a non-hidden image model — nano-banana is now mcpHidden.
    expect(result.content[0]?.text).toContain("\"nano-banana-2\"")
    expect(result.content[0]?.text).toContain("\"image\"")
  })

  it("filters by kind", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({
        userId: "u1",
        scopes: [] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_models", { kind: "video" })
    expect(result.isError).toBeUndefined()
    const text = result.content[0]?.text ?? ""
    expect(text).toContain("\"veo3_lite\"")
    expect(text).not.toContain("\"nano-banana-2\"")
  })

  it("mode v2v lists the models that edit a clip, never Wan 2.6's reference-to-video ones", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const listed = async (args: Record<string, unknown>) => {
      const result = await callTool(server, "list_models", args)
      expect(result.isError).toBeUndefined()
      const body = JSON.parse(result.content[0]?.text ?? "") as {
        sections: Array<{ families: Array<{ models: Array<{ id: string; modes: string[] }> }> }>
      }
      return body.sections.flatMap((s) => s.families.flatMap((f) => f.models))
    }
    const edits = (await listed({ mode: "v2v" })).map((m) => m.id)
    expect(edits).toEqual(expect.arrayContaining(["happyhorse-edit", "luma-modify", "runway-aleph", "seedance-2-5", "seedance-2-5-flash", "wan-videoedit"]))
    expect(edits).not.toContain("wan")
    expect(edits).not.toContain("wan-flash")
    // Both are still listed: Wan 2.6 as a text-to-video model, its fast tier with no mode.
    const video = await listed({ kind: "video" })
    expect(video.find((m) => m.id === "wan")?.modes).toEqual(["t2v"])
    expect(video.find((m) => m.id === "wan-flash")?.modes).toEqual([])
    expect((await listed({ mode: "t2v" })).map((m) => m.id)).toContain("wan")
  })

  it("attaches promptTips for providers with a prompting doctrine", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_models", { kind: "video" })
    expect(result.isError).toBeUndefined()
    const text = result.content[0]?.text ?? ""
    expect(text).toContain("\"promptTips\"")
    expect(text).toContain("integer-second timestamps") // distinctive seedance tip (2.0-vs-2.5 split)
  })

  it("names each model's maker, and carries no logo address (an agent has no use for one)", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_models", { kind: "video" })
    const text = result.content[0]?.text ?? ""
    const body = JSON.parse(text) as {
      sections: Array<{ families: Array<{ models: Array<{ id: string; maker: { id: string; name: string } }> }> }>
    }
    const models = body.sections.flatMap((s) => s.families.flatMap((f) => f.models))
    expect(models.find((m) => m.id === "veo3_lite")?.maker).toEqual({ id: "google", name: "Google" })
    expect(models.find((m) => m.id === "kling-3.0")?.maker).toEqual({ id: "kuaishou", name: "Kuaishou" })
    // Every model but one offered under the deployment's own label, which names none.
    const named = models.filter((m) => MODEL_CATALOG[m.id]?.ownLabel !== true)
    expect(named.every((m) => typeof m.maker?.id === "string" && typeof m.maker?.name === "string")).toBe(true)
    expect(models.filter((m) => MODEL_CATALOG[m.id]?.ownLabel === true).every((m) => m.maker === undefined)).toBe(true)
    expect(text).not.toContain("logoUrl")
  })

  it("lists a model offered under the deployment's own label with no maker and no mark, and does not log it as a fault", async () => {
    const { loadChargedPrices } = await import("../../../pricing/charged-prices.js")
    const prices = await loadChargedPrices()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const entry = { ...MODEL_CATALOG["veo3_lite"]!, maker: undefined, ownLabel: true as const, id: "house-model" }
    const listed = projectModel(entry, prices, { logos: new Map([["google", "https://cdn.example/google.svg"]]), hiddenChoices: {} })
    expect(listed).not.toHaveProperty("maker")
    expect(listed.logoUrl).toBeNull()
    expect(warn).not.toHaveBeenCalled()
    // One built at run time that is marked ownLabel AND names a maker is still listed with none.
    const both = { ...entry, id: "house-model-with-maker", maker: "google" } as never
    const listedBoth = projectModel(both, prices, { logos: new Map([["google", "https://cdn.example/google.svg"]]), hiddenChoices: {} })
    expect(listedBoth).not.toHaveProperty("maker")
    expect(listedBoth.logoUrl).toBeNull()
    expect(warn).not.toHaveBeenCalled()
    // An entry that names neither (built at run time) is listed without one and logged.
    projectModel({ ...entry, id: "broken-model", ownLabel: undefined } as never, prices, { logos: "omit", hiddenChoices: {} })
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it("lists a model without the choices it is not offered right now (lib/route-choices.ts), and every choice with none hidden", async () => {
    const { loadChargedPrices } = await import("../../../pricing/charged-prices.js")
    const prices = await loadChargedPrices()
    const entry = MODEL_CATALOG["seedance-2-5"]!
    const all = projectModel(entry, prices, { logos: "omit", hiddenChoices: {} })
    // No hidden choices: the projection is the one it always was.
    expect(all.resolutions).toEqual(entry.resolutions)
    expect(all.durations).toEqual(entry.durations)
    expect(all.features).toEqual(entry.features)
    const hidden = projectModel(entry, prices, {
      logos: "omit",
      hiddenChoices: { "seedance-2-5": { resolution: ["1080p", "4k"], duration: ["30", "auto"], sound: ["on"], input: ["reference-video"], referenceTaskType: ["edit"], mode: ["v2v"] } },
    })
    expect(hidden.resolutions).toEqual(["480p", "720p"])
    expect(hidden.durations).not.toContain(30)
    expect(hidden.autoDuration).toBeUndefined()
    expect(hidden.features).not.toContain("audio")
    expect(hidden.features).not.toContain("video-reference")
    expect(hidden.referenceTaskTypes).toEqual(["reference", "extend"])
    expect(hidden.modes).toEqual(["i2v", "t2v"])
    // The pricing rows of a hidden size, length or reference video are not listed either.
    const ids = (hidden.pricing as Array<{ identifier: string }>).map((r) => r.identifier)
    expect(ids.some((id) => /1080p|4k|:30s:|-ref/.test(id))).toBe(false)
    expect(ids).toContain("seedance-2-5:8s:720p")
    // Another model is untouched.
    expect(projectModel(MODEL_CATALOG["veo3_lite"]!, prices, { logos: "omit", hiddenChoices: { "seedance-2-5": { resolution: ["1080p"] } } })).toEqual(
      projectModel(MODEL_CATALOG["veo3_lite"]!, prices, { logos: "omit", hiddenChoices: {} }),
    )
  })

  it("carries the size rules as GET /v1/models does: the sizes a ratio renders, the transparent size", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_models", { kind: "image" })
    const body = JSON.parse(result.content[0]?.text ?? "") as {
      sections: Array<{ families: Array<{ models: Array<Record<string, unknown> & { id: string }> }> }>
    }
    const models = body.sections.flatMap((s) => s.families.flatMap((f) => f.models))
    const flare25 = models.find((m) => m.id === "gpt-image-2-5-flare")
    expect(flare25?.resolutionsByAspectRatio).toEqual({ "27:16": ["1K"], "16:27": ["1K"], "9:8": ["1K"], "8:9": ["1K"] })
    expect(flare25?.transparentResolution).toBe("1K")
    expect(flare25?.backgroundOnlyAtTransparentResolution).toBe(true)
    const flare26 = models.find((m) => m.id === "gpt-image-2-6-flare")
    expect(flare26?.transparentResolution).toBe("1K")
    expect(flare26).not.toHaveProperty("resolutionsByAspectRatio")
    expect(models.find((m) => m.id === "nano-banana-2")).not.toHaveProperty("transparentResolution")
  })

  it("carries a model's declared default size as GET /v1/models does, only where the catalog declares one", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_models", { kind: "image" })
    const body = JSON.parse(result.content[0]?.text ?? "") as {
      sections: Array<{ families: Array<{ models: Array<Record<string, unknown> & { id: string }> }> }>
    }
    const models = body.sections.flatMap((s) => s.families.flatMap((f) => f.models))
    expect(models.find((m) => m.id === "flux-3-klein")?.defaultResolution).toBe("1K")
    expect(models.find((m) => m.id === "seedream-5-5")?.defaultResolution).toBe("2K")
    expect(models.find((m) => m.id === "minimax-h3-image-i2i")?.defaultResolution).toBe("2K")
    expect(models.find((m) => m.id === "nano-banana-pro")).not.toHaveProperty("defaultResolution")
  })

  it("lists the reference task types a model takes, only on the models that take one", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_models", { kind: "video" })
    const body = JSON.parse(result.content[0]?.text ?? "") as {
      sections: Array<{ families: Array<{ models: Array<Record<string, unknown> & { id: string }> }> }>
    }
    const models = body.sections.flatMap((s) => s.families.flatMap((f) => f.models))
    expect(models.find((m) => m.id === "seedance-2-5")?.referenceTaskTypes).toEqual(["reference", "edit", "extend"])
    expect(models.find((m) => m.id === "seedance-2")).toBeDefined()
    expect(models.find((m) => m.id === "seedance-2")).not.toHaveProperty("referenceTaskTypes")
  })

  it("lists the files a model writes, with a GIF's and an SVG's options, only where it writes them", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_models", { kind: "image" })
    const body = JSON.parse(result.content[0]?.text ?? "") as {
      sections: Array<{ families: Array<{ models: Array<Record<string, unknown> & { id: string }> }> }>
    }
    const models = body.sections.flatMap((s) => s.families.flatMap((f) => f.models))
    for (const id of ["gpt-image-2-6-flare", "gpt-image-2-6-sunburst-i2i"]) {
      const m = models.find((x) => x.id === id)
      expect(m?.outputFormats).toEqual(["png", "jpeg", "webp", "gif", "svg"])
      expect(m?.gifFrameSize).toBe(512)
      expect(m?.gifFrames).toEqual({ min: 2, max: 16, default: 9 })
      expect(m?.gifFrameDurationMs).toEqual({ min: 20, max: 2000, step: 10, default: 200 })
      expect(m?.svgLevels).toEqual(["standard", "detailed", "max"])
    }
    for (const id of ["nano-banana-2", "gpt-image-2-5-flare"]) {
      const m = models.find((x) => x.id === id)
      expect(m).toBeDefined()
      for (const key of ["outputFormats", "gifFrames", "gifFrameDurationMs", "gifFrameSize", "svgLevels"]) expect(m).not.toHaveProperty(key)
    }
    // GPT Image 2 renders every ratio it offers at every size: no rule to carry.
    for (const id of ["gpt-image-2", "gpt-image-2-i2i"]) {
      expect(models.find((m) => m.id === id), id).not.toHaveProperty("resolutionsByAspectRatio")
    }
  })

  it("lists an entry that names no known maker without one, instead of failing the call", async () => {
    const { MODEL_CATALOG } = await import("@nodaro/shared/model-catalog")
    MODEL_CATALOG["no-maker-probe"] = { ...MODEL_CATALOG["veo3_lite"]!, id: "no-maker-probe", maker: "acme" as never }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const server = buildServer()
      registerModels({
        server,
        session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
        fastify: Fastify(),
      })
      const result = await callTool(server, "list_models", { kind: "video" })
      expect(result.isError).toBeUndefined()
      const body = JSON.parse(result.content[0]?.text ?? "{}") as {
        sections: Array<{ families: Array<{ models: Array<{ id: string; maker?: unknown }> }> }>
      }
      const probe = body.sections.flatMap((s) => s.families.flatMap((f) => f.models)).find((m) => m.id === "no-maker-probe")
      expect(probe).toBeDefined()
      expect(probe).not.toHaveProperty("maker")
    } finally {
      delete MODEL_CATALOG["no-maker-probe"]
      warn.mockRestore()
    }
  })

  it("serves per-variant credit pricing on the cloud edition", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_models", { kind: "image" })
    expect(result.content[0]?.text ?? "").toContain("\"pricing\"")
  })

  it("lists each variant at the credits a run is charged, not the catalog's base price", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_models", { kind: "image" })
    const body = JSON.parse(result.content[0]?.text ?? "{}") as {
      sections: Array<{ families: Array<{ models: Array<{ id: string; pricing: Array<{ identifier: string; credits: number }> }> }> }>
    }
    const model = body.sections.flatMap((s) => s.families.flatMap((f) => f.models)).find((m) => m.id === "nano-banana-2")
    const credits = Object.fromEntries((model?.pricing ?? []).map((p) => [p.identifier, p.credits]))
    // The catalog says 20 / 50 / 50; the charged prices say 22 and 55.
    expect(credits["nano-banana-2"]).toBe(22)
    expect(credits["nano-banana-2:2K"]).toBe(55)
    // A variant with no charged price keeps its catalog figure.
    expect(credits["nano-banana-2:4K"]).toBe(50)
  })

  it("omits pricing entirely on editions without credits (same principle as /v1/nodes creditCost)", async () => {
    mockHasCredits = false
    try {
      const server = buildServer()
      registerModels({
        server,
        session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }),
        fastify: Fastify(),
      })
      const result = await callTool(server, "list_models", {})
      expect(result.isError).toBeUndefined()
      const text = result.content[0]?.text ?? ""
      expect(text).toContain("\"nano-banana-2\"") // catalog still served
      expect(text).not.toContain("\"pricing\"")
    } finally {
      mockHasCredits = true
    }
  })
})

describe("list_models serves an image model's video reference (decided 2026-12-23)", () => {
  it("Nano Banana 3 lists its one video, its limits and its refusal beside a mask; Nano Banana 2 lists none", async () => {
    const server = buildServer()
    registerModels({ server, session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }), fastify: Fastify() })
    const result = await callTool(server, "list_models", { kind: "image" })
    expect(result.isError).toBeUndefined()
    const body = JSON.parse(result.content[0]?.text ?? "") as {
      sections: Array<{ families: Array<{ models: Array<{ id: string; videoReference?: unknown }> }> }>
    }
    const models = body.sections.flatMap((s) => s.families.flatMap((f) => f.models))
    expect(models.find((m) => m.id === "nano-banana-3")?.videoReference).toEqual({
      maxVideos: 1, maxBytes: 100_000_000, maxSec: 600, formats: ["mp4", "mov", "webm"], noMask: true,
    })
    expect(models.find((m) => m.id === "nano-banana-2")).not.toHaveProperty("videoReference")
  })
})

describe("list_models price lookup (priceIds)", () => {
  const lookup = async (priceIds: string[]) => {
    const server = buildServer()
    registerModels({ server, session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }), fastify: Fastify() })
    return callTool(server, "list_models", { priceIds })
  }

  it("quotes an LLM call on any model by its `<feature>:<model>` key, as an estimate; a fixed id at its charged price", async () => {
    const result = await lookup(["llm-chat:claude-opus-5.5", "nano-banana-2:2K", "llm-chat:gemini-4-argon", "no-such-id"])
    expect(result.isError).toBeUndefined()
    const { prices } = JSON.parse(result.content[0]?.text ?? "{}") as { prices: Record<string, unknown> }
    expect(prices).toEqual({
      "llm-chat:claude-opus-5.5": { credits: 11, estimate: true },
      "nano-banana-2:2K": { credits: 55 },
      // A model with no rate on its lane: a run on it is refused, so it has no price — never 0.
      "llm-chat:gemini-4-argon": { error: "llm_model_unpriced" },
      "no-such-id": { error: "not_priced" },
    })
  })

  it("is refused on an edition without credits", async () => {
    mockHasCredits = false
    try {
      const result = await lookup(["llm-chat:claude-opus-5.5"])
      expect(result.isError).toBe(true)
      expect(result.content[0]?.text).toContain("no_credit_system")
    } finally {
      mockHasCredits = true
    }
  })
})

/**
 * A deployment that hides its provider details (`HIDE_PROVIDER_DETAILS`):
 * list_models (and GET /v1/models, through the same projectModel) names no
 * provider in a model's label, description, prompt tips or price notes, nor in
 * a recommendation, and a "via X" phrase is dropped rather than left as "via
 * the provider". Ids stay. Unset, every word is the catalog's own.
 */
describe("list_models where the deployment hides its provider details", () => {
  const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
    else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
  })

  type Listed = { id: string; label: string; description: string; promptTips?: string[]; pricing?: Array<{ note?: string }> }
  const listed = async (): Promise<{ models: Listed[]; recommendations: Array<{ intent: string; note: string }> }> => {
    const server = buildServer()
    registerModels({ server, session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }), fastify: Fastify() })
    const result = await callTool(server, "list_models", {})
    expect(result.isError).toBeUndefined()
    const body = JSON.parse(result.content[0]?.text ?? "") as {
      sections: Array<{ families: Array<{ models: Listed[] }> }>
      recommendations: Array<{ intent: string; note: string }>
    }
    return { models: body.sections.flatMap((s) => s.families.flatMap((f) => f.models)), recommendations: body.recommendations }
  }

  it("unset: every listed model's label and description is the catalog's own", async () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    const { models } = await listed()
    for (const m of models) {
      expect(m.label).toBe(MODEL_CATALOG[m.id]!.label)
      expect(m.description).toBe(MODEL_CATALOG[m.id]!.description)
    }
    expect(models.find((m) => m.id === "runway-kie")?.label).toBe("Runway (via KIE)")
  })

  it("hidden: no provider name in any word served, the phrase dropped, the id kept", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const { replaceProviderNames } = await import("../../../provider-names.js")
    const { models, recommendations } = await listed()
    const words = [
      ...models.flatMap((m) => [m.label, m.description, ...(m.promptTips ?? []), ...(m.pricing ?? []).flatMap((p) => (p.note ? [p.note] : []))]),
      ...recommendations.flatMap((r) => [r.intent, r.note]),
    ]
    for (const word of words) expect(replaceProviderNames(word), word).toBe(word)
    const runway = models.find((m) => m.id === "runway-kie")
    expect(runway).toMatchObject({ label: "Runway", description: "Runway Gen-3. 5/10s at 720p/1080p." })
    expect(models.find((m) => m.id === "kling-3-omni")?.description).toBe(
      "Kling 3 Omni — 3-15s, 720p/1080p, end frame + reference images, native audio.",
    )
  })

  it("projectModel rebuilds nothing while the variable is unset: the catalog's own strings and price rows", () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    const entry = MODEL_CATALOG["runway-kie"]!
    const prices = { credits: () => undefined } as never
    const shown = projectModel(entry, prices, { logos: "omit", hiddenChoices: {} }) as { label: string; description: string; pricing: unknown[] }
    expect(shown.label).toBe(entry.label)
    expect(shown.description).toBe(entry.description)
    expect(shown.pricing[0]).toBe(entry.pricing[0])
  })

  it("projectModel, hidden: a price row that names no provider is the catalog's own row", () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const entry = MODEL_CATALOG["runway-kie"]!
    const prices = { credits: () => undefined } as never
    const shown = projectModel(entry, prices, { logos: "omit", hiddenChoices: {} }) as { pricing: unknown[] }
    expect(shown.pricing[0]).toBe(entry.pricing[0])
  })
})

describe("check_balance tool (cloud + credits:read)", () => {
  it("returns the user's credit balance", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["credits:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "check_balance", {})
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toContain("\"total\": 250")
  })

  it("does NOT register without credits:read scope", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({
        userId: "u1",
        scopes: [] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("check_balance")
  })
})

describe("credit_transactions tool", () => {
  it("returns the user's transaction history", async () => {
    // Self-returning chain: the route now inserts `.is("org_id", null)`
    // between eq and order (org rows are not personal history), so a rigid
    // nested mock breaks on every wiring change — the fluent shape doesn't.
    const chainResult = {
      data: [
        {
          id: "tx-1",
          type: "subscription",
          amount_usd: 24,
          credits_granted: 475,
          tier: "basic",
          created_at: "2026-04-01T00:00:00Z",
        },
      ],
      error: null,
    }
    const chain: Record<string, unknown> = {}
    for (const m of ["select", "eq", "is", "order", "lt"]) chain[m] = vi.fn().mockReturnValue(chain)
    chain.limit = vi.fn().mockResolvedValue(chainResult)
    ;(supabase.from as unknown as ReturnType<typeof vi.fn>).mockReturnValue(chain)
    const server = buildServer()
    registerModels({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["credits:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "credit_transactions", { limit: 10 })
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toContain("\"tx-1\"")
  })

  it("also lists usage — each run's charge beside its hold — as GET /v1/credits/transactions does", async () => {
    const purchases = { data: [{ id: "tx-1", type: "topup", created_at: "2026-10-01T00:00:00Z" }], error: null }
    const usageRows = {
      data: [
        // 888 held, settled at 444; the metadata carries a key the allowlist strips.
        { id: "u-1", created_at: "2026-10-13T10:00:00Z", credits_used: 888, credits_charged: 444, action: "seedance-2-5", provider: "kie", status: "committed", metadata: { model: "seedance-2-5", display_cost: 1.23 }, workspace_id: null },
        { id: "u-2", created_at: "2026-10-13T09:00:00Z", credits_used: 300, credits_charged: null, action: "veo3", provider: "kie", status: "reserved", metadata: {}, workspace_id: "w-1" },
        { id: "u-3", created_at: "2026-10-13T08:00:00Z", credits_used: 500, credits_charged: null, action: "veo3", provider: "kie", status: "refunded", metadata: {}, workspace_id: null },
      ],
      error: null,
    }
    const chainFor = (result: unknown) => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "is", "order", "lt"]) chain[m] = vi.fn().mockReturnValue(chain)
      chain.limit = vi.fn().mockResolvedValue(result)
      return chain
    }
    ;(supabase.from as unknown as ReturnType<typeof vi.fn>).mockImplementation((table: string) =>
      chainFor(table === "usage_logs" ? usageRows : purchases),
    )
    const server = buildServer()
    registerModels({
      server,
      session: newSession({ userId: "u1", scopes: ["credits:read"] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "credit_transactions", { limit: 3 })
    expect(result.isError).toBeUndefined()
    const body = JSON.parse(result.content[0]!.text as string) as { data: unknown[]; usage: { data: Array<Record<string, unknown>>; next_cursor: string | null } }
    // Purchases unchanged.
    expect(body.data).toEqual(purchases.data)
    // Usage: the charge beside the hold, through the one reader.
    expect(body.usage.data.map((r) => [r.id, r.credits_charged, r.credits_reserved])).toEqual([
      ["u-1", 444, 888],
      ["u-2", null, 300],
      ["u-3", 0, 500],
    ])
    expect(body.usage.data[0]!.metadata).toEqual({ model: "seedance-2-5" })
    expect(body.usage.data[1]).toMatchObject({ payer: "workspace", workspaceId: "w-1" })
    expect(body.usage.data[0]).not.toHaveProperty("workspace_id")
    expect(body.usage.next_cursor).toBe("2026-10-13T08:00:00Z")
    // Row for row what the REST route lists (both read lib/usage-transactions.ts).
    const { listUsageTransactions } = await import("../../../usage-transactions.js")
    const listed = await listUsageTransactions("u1", { limit: 3 })
    expect("items" in listed && listed.items).toEqual(body.usage.data)
  })

  it("does NOT register without credits:read scope", async () => {
    const server = buildServer()
    registerModels({
      server,
      session: newSession({
        userId: "u1",
        scopes: [] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("credit_transactions")
  })

  // What a run with reference pictures renders, where it differs from what the
  // request names: listed as the catalog declares it, and left off where such
  // a run is not offered.
  it("lists a model's reference-run length and its lone end frame rule, and leaves them off where reference pictures are hidden", async () => {
    const { loadChargedPrices } = await import("../../../pricing/charged-prices.js")
    const prices = await loadChargedPrices()
    const veo = MODEL_CATALOG["veo3_lite"]!
    const listed = projectModel(veo, prices, { logos: "omit", hiddenChoices: {} })
    expect(listed.referenceRunDurationSec).toBe(8)
    expect(listed.referenceRunIgnoresLoneEndFrame).toBe(true)
    const other = projectModel(MODEL_CATALOG["seedance-2-5"]!, prices, { logos: "omit", hiddenChoices: {} })
    expect(other).not.toHaveProperty("referenceRunDurationSec")
    expect(other).not.toHaveProperty("referenceRunIgnoresLoneEndFrame")
    for (const hidden of [{ input: ["reference-image"] }, { duration: ["8"] }]) {
      const narrowed = projectModel(veo, prices, { logos: "omit", hiddenChoices: { veo3_lite: hidden as never } })
      expect(narrowed).not.toHaveProperty("referenceRunDurationSec")
      expect(narrowed).not.toHaveProperty("referenceRunIgnoresLoneEndFrame")
    }
  })
})
