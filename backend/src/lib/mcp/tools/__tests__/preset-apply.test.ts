import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { DEFAULT_TTS_PROVIDER, getMaxTtsChars } from "@nodaro/shared/models"
import { registerVerbs } from "../verbs.js"
import { _resetRegistry } from "../../tasks.js"
import { buildServer, callTool, executeSession, stubRoute } from "./_helpers.js"

beforeEach(() => {
  _resetRegistry()
})

/**
 * Task 4: `generate_image` accepts a `presetId` and APPLIES the preset's real
 * config server-side via `resolvePreset` (factory + custom). The behavior-bearing
 * piece of the preset-usability work — output is FAITHFUL, not the LLM guessing
 * what the preset must contain.
 *
 * The supabase mock here returns no custom preset rows AND empty mcp_preferences,
 * so these tests exercise the FACTORY path (no DB) + the catalog-default fallback.
 * The factory preset `generate-image/location-board` ships
 * `{ provider: "gpt-image-2", aspectRatio: "16:9", resolution: "2K",
 * promptPrefix: "...LOCATION BOARD...", promptSuffix: "..." }` — its doctrine is
 * PRE/POST TEXT, not a `prompt`, so the board's text wraps whatever prompt the
 * caller supplies instead of being clobbered by it.
 */
import { vi } from "vitest"

// A mutable holder for the row `resolvePreset`'s CUSTOM path reads via
// `.maybeSingle()`. Default `null` → no custom row → factory-only path (what
// all the factory-preset tests below rely on). The migrated-field precedence
// test (Task 5) sets this to a custom `node_presets` row carrying
// `provider`/`model`, then `afterEach` resets it — so a stale row can never
// leak into another test. `vi.hoisted` lets the (hoisted) `vi.mock` factory
// close over it.
const customPresetRow = vi.hoisted(() => ({
  value: null as Record<string, unknown> | null,
}))

const savedPrefs = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))

afterEach(() => {
  customPresetRow.value = null
  savedPrefs.value = {}
})

// Both resolve-preset.ts (src/lib/presets/) and user-preferences.ts
// (src/lib/mcp/) import the SAME module: src/lib/supabase.ts. From this test
// file that's three levels up (__tests__ → tools → mcp → lib).
vi.mock("../../../supabase.js", () => {
  // resolvePreset's custom path chains .eq().eq().eq().maybeSingle(); the
  // pref read chains .eq().single(). A self-returning `eq` supports both
  // arities. maybeSingle → the custom row holder (null = factory-only);
  // single → empty prefs.
  const chain: Record<string, unknown> = {
    eq: () => chain,
    maybeSingle: async () => ({ data: customPresetRow.value, error: null }),
    single: async () => ({ data: { mcp_preferences: savedPrefs.value }, error: null }),
  }
  return {
    supabase: {
      from: () => ({ select: () => chain }),
    },
  }
})

/**
 * Register generate_image against a stub /v1/generate-image and return the body
 * the handler would submit to the route (after preset application + override).
 */
async function runGenerateImage(
  args: Record<string, unknown>,
): Promise<{ result: Awaited<ReturnType<typeof callTool>>; body: Record<string, unknown> | undefined }> {
  const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-preset" })
  const server = buildServer()
  registerVerbs({ server, session: executeSession(), fastify })
  const result = await callTool(server, "generate_image", args)
  return { result, body: received.body }
}

/**
 * location-board's shipped pre/post text, read from the catalog rather than
 * re-typed — the assertions below pin the COMPOSITION, not the wording.
 */
const { getFactoryPresets } = await import("@nodaro/prompts/presets")
const locationBoard = getFactoryPresets("generate-image").find(
  (p) => p.id === "generate-image/location-board",
)!.data as Record<string, string | undefined>
const LB_PREFIX = locationBoard.promptPrefix!
const LB_SUFFIX = locationBoard.promptSuffix!
// gpt-image-2 takes no native negative prompt, so the editor folds the board's
// negative into the prompt as an "Avoid:" line, and so does a preset call.
const LB_AVOID = `\nAvoid: ${locationBoard.negativePrompt!}`

describe("generate_image preset application", () => {
  it("applies a factory preset's config (provider + prompt) when given presetId with no explicit prompt/provider", async () => {
    const { result, body } = await runGenerateImage({
      presetId: "generate-image/location-board",
    })

    expect(result.isError).toBeUndefined()
    // Preset supplies the provider and prompt — they reach the route verbatim.
    expect(body?.provider).toBe("gpt-image-2")
    expect(body?.prompt).toContain("LOCATION BOARD")
    // With no caller prompt the core is empty, so the two affixes alone ARE the
    // prompt — byte-identical to the board's old single `prompt` field.
    expect(body?.prompt).toBe(`${LB_PREFIX} ${LB_SUFFIX}${LB_AVOID}`)
    // Folded, so not also sent natively (gpt-image-2 would drop it anyway).
    expect(body?.negativePrompt).toBeUndefined()
    // Preset's other config fields are applied too.
    expect(body?.aspectRatio).toBe("16:9")
    expect(body?.resolution).toBe("2K")
    // presetId itself must NOT leak into the route payload.
    expect(body?.presetId).toBeUndefined()
    // It is recorded as the label the route keeps on the job.
    expect(body?.sourcePresetId).toBe("generate-image/location-board")
  })

  it("lets an explicit prompt become the CORE the preset's pre/post text wraps", async () => {
    const { result, body } = await runGenerateImage({
      presetId: "generate-image/location-board",
      prompt: "my own prompt",
    })

    expect(result.isError).toBeUndefined()
    // The board carries no `prompt` to override any more — its doctrine is
    // pre/post text, so the caller's prompt lands between the two affixes.
    expect(body?.prompt).toBe(`${LB_PREFIX} my own prompt ${LB_SUFFIX}${LB_AVOID}`)
    // Non-overridden preset fields still apply.
    expect(body?.provider).toBe("gpt-image-2")
  })

  it("lets an explicit provider/model OVERRIDE the preset's provider", async () => {
    const { result, body } = await runGenerateImage({
      presetId: "generate-image/location-board",
      model: "nano-banana-2",
    })

    expect(result.isError).toBeUndefined()
    expect(body?.provider).toBe("nano-banana-2")
    // The preset's pre/post text is still applied (only model was overridden).
    expect(body?.prompt).toContain("LOCATION BOARD")
  })

  // THE critical-rule guard: a field the caller did NOT pass must keep the
  // preset's value, even though the schema lists it. (`aspect_ratio` is plain
  // .optional() with no .default(), so an absent caller value is `undefined`
  // and must lose to the preset — never silently clobber it.)
  it("does NOT let a non-caller-provided field clobber the preset value", async () => {
    const { result, body } = await runGenerateImage({
      presetId: "generate-image/cinematic-portrait", // ships aspectRatio "9:16"
    })

    expect(result.isError).toBeUndefined()
    // Caller never sent aspect_ratio → the preset's 9:16 must win (not the
    // generate_image default of 16:9).
    expect(body?.aspectRatio).toBe("9:16")
    expect(body?.provider).toBe("gpt-image-2")
  })

  it("returns isError for an unknown presetId (does not silently generate)", async () => {
    const { result, body } = await runGenerateImage({
      presetId: "generate-image/does-not-exist",
      prompt: "x",
    })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/Preset not found/i)
    // The route must NOT have been hit.
    expect(body).toBeUndefined()
  })

  // Task 4 relaxed `prompt` from required → .optional() so a preset can supply
  // it. The promptless guard therefore moved OUT of Zod (framework-enforced) and
  // INTO the handler (a hand-rolled check). These tests pin that guard so a
  // future refactor can't silently let a bare, promptless call dispatch an
  // empty generation. Guard: verbs-image.ts — `effective.prompt === undefined
  // || effective.prompt === ""` → isError, route never hit.
  it("returns isError when given neither prompt nor presetId (does not silently generate)", async () => {
    const { result, body } = await runGenerateImage({})

    expect(result.isError).toBe(true)
    // The handler's own message (not Zod's) — prompt is .optional() in the schema.
    expect((result.content[0] as { text: string }).text).toMatch(/prompt/i)
    // No preset to supply one and no caller prompt → must NOT dispatch.
    expect(body).toBeUndefined()
  })

  // The guard treats an empty-string prompt as missing too
  // (`effective.prompt === ""`), so `prompt: ""` with no presetId is guarded
  // identically — an empty prompt must never reach the provider.
  it("returns isError for an empty-string prompt with no presetId (does not silently generate)", async () => {
    const { result, body } = await runGenerateImage({ prompt: "" })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/prompt/i)
    expect(body).toBeUndefined()
  })
})

/**
 * Task 5: extend the SAME `presetId` apply mechanism to the other primary
 * generation verbs — generate_video / generate_music / generate_speech /
 * text_to_audio. Each mirrors generate_image: the preset is the BASE; only
 * caller-PROVIDED fields override it; an unknown presetId is an error (route
 * never hit); `presetId` itself never reaches the route.
 *
 * Factory presets used (real, from packages/shared/src/factory-presets/):
 *  - generate-video/slow-push-in  → provider veo3_lite, aspectRatio 16:9, duration 8, prompt "slow cinematic push-in…"
 *  - generate-music/lofi-study    → genre lofi, mood "chill, relaxed, nostalgic", instrumental true, duration 30, prompt "lo-fi hip-hop study beat…"
 *  - text-to-speech/hype          → speed 1.15, stability 0.25, similarityBoost 0.7, style 0.8 (tuning overlay; text still required)
 *  - text-to-audio/rain-ambience  → provider elevenlabs-sfx, duration 22, loop true, promptInfluence 0.4, prompt "steady gentle rain ambience…"
 */

// ── generate_video → /v1/text-to-video ──────────────────────────────────────
async function runGenerateVideo(
  args: Record<string, unknown>,
): Promise<{ result: Awaited<ReturnType<typeof callTool>>; body: Record<string, unknown> | undefined }> {
  const { fastify, received } = stubRoute("POST", "/v1/text-to-video", { jobId: "j-vid" })
  const server = buildServer()
  registerVerbs({ server, session: executeSession(), fastify })
  const result = await callTool(server, "generate_video", args)
  return { result, body: received.body }
}

describe("generate_video preset application", () => {
  it("applies a factory preset's provider + prompt (+ aspectRatio/duration) with no explicit fields", async () => {
    const { result, body } = await runGenerateVideo({ presetId: "generate-video/slow-push-in" })

    expect(result.isError).toBeUndefined()
    expect(body?.provider).toBe("veo3_lite")
    expect(body?.prompt).toContain("push-in")
    expect(body?.aspectRatio).toBe("16:9")
    expect(body?.duration).toBe(8)
    expect(body?.presetId).toBeUndefined()
  })

  // MiniMax Music follows a reference track; without one the route refuses, so
  // the tool asks for it instead of dispatching.
  it("asks for a reference track on minimax (route not hit)", async () => {
    const { result, minimaxBody } = await runGenerateMusic({ prompt: "a ballad", model: "minimax" })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/reference_audio_url/)
    expect(minimaxBody).toBeUndefined()
  })

  it("lets an explicit prompt OVERRIDE the preset's prompt", async () => {
    const { result, body } = await runGenerateVideo({
      presetId: "generate-video/slow-push-in",
      prompt: "my own video prompt",
    })

    expect(result.isError).toBeUndefined()
    expect(body?.prompt).toBe("my own video prompt")
    // Non-overridden preset fields still apply.
    expect(body?.provider).toBe("veo3_lite")
  })

  it("lets an explicit model OVERRIDE the preset's provider", async () => {
    const { result, body } = await runGenerateVideo({
      presetId: "generate-video/slow-push-in",
      model: "kling-3.0",
    })

    expect(result.isError).toBeUndefined()
    expect(body?.provider).toBe("kling-3.0")
    expect(body?.prompt).toContain("push-in")
  })

  it("returns isError for an unknown presetId (route not hit)", async () => {
    const { result, body } = await runGenerateVideo({
      presetId: "generate-video/does-not-exist",
      prompt: "x",
    })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/Preset not found/i)
    expect(body).toBeUndefined()
  })

  it("returns isError when given neither prompt nor presetId (route not hit)", async () => {
    const { result, body } = await runGenerateVideo({})

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/prompt/i)
    expect(body).toBeUndefined()
  })
})

// ── generate_music → /v1/suno/generate (default) or /v1/generate-music ───────
async function runGenerateMusic(
  args: Record<string, unknown>,
): Promise<{
  result: Awaited<ReturnType<typeof callTool>>
  sunoBody: Record<string, unknown> | undefined
  minimaxBody: Record<string, unknown> | undefined
}> {
  const suno = stubRoute("POST", "/v1/suno/generate", { jobId: "j-suno" })
  // Register the minimax route on the SAME fastify instance so either path resolves.
  suno.fastify.post("/v1/generate-music", async (req) => {
    ;(suno.received as { minimax?: Record<string, unknown> }).minimax = req.body as Record<string, unknown>
    return { jobId: "j-mm" }
  })
  const server = buildServer()
  registerVerbs({ server, session: executeSession(), fastify: suno.fastify })
  const result = await callTool(server, "generate_music", args)
  return {
    result,
    sunoBody: suno.received.body,
    minimaxBody: (suno.received as { minimax?: Record<string, unknown> }).minimax,
  }
}

describe("generate_music preset application", () => {
  it("applies a factory preset's prompt + genre/mood/instrumental (default suno path) with no explicit fields", async () => {
    const { result, sunoBody } = await runGenerateMusic({ presetId: "generate-music/lofi-study" })

    expect(result.isError).toBeUndefined()
    // Default model (suno-v5-5) → suno path; genre+mood fold into `style`.
    expect(sunoBody?.prompt).toContain("lo-fi hip-hop study beat")
    expect(sunoBody?.instrumental).toBe(true)
    expect(sunoBody?.style).toContain("lofi")
    expect(sunoBody?.presetId).toBeUndefined()
  })

  it("maps preset genre/mood/duration onto the minimax route when model=minimax overrides", async () => {
    const { result, minimaxBody } = await runGenerateMusic({
      presetId: "generate-music/lofi-study",
      model: "minimax",
      reference_audio_url: "https://cdn.nodaro.ai/audio/ref.mp3",
    })

    expect(result.isError).toBeUndefined()
    expect(minimaxBody?.provider).toBe("minimax")
    expect(minimaxBody?.referenceAudioUrl).toBe("https://cdn.nodaro.ai/audio/ref.mp3")
    expect(minimaxBody?.genre).toBe("lofi")
    expect(minimaxBody?.mood).toBe("chill, relaxed, nostalgic")
    expect(minimaxBody?.duration).toBe(30)
    expect(minimaxBody?.prompt).toContain("lo-fi hip-hop study beat")
  })

  it("lets an explicit prompt OVERRIDE the preset's prompt", async () => {
    const { result, sunoBody } = await runGenerateMusic({
      presetId: "generate-music/lofi-study",
      prompt: "my own music prompt",
    })

    expect(result.isError).toBeUndefined()
    expect(sunoBody?.prompt).toBe("my own music prompt")
    expect(sunoBody?.instrumental).toBe(true)
  })

  it("returns isError for an unknown presetId (route not hit)", async () => {
    const { result, sunoBody, minimaxBody } = await runGenerateMusic({
      presetId: "generate-music/does-not-exist",
      prompt: "x",
    })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/Preset not found/i)
    expect(sunoBody).toBeUndefined()
    expect(minimaxBody).toBeUndefined()
  })

  it("returns isError when given neither prompt nor presetId (route not hit)", async () => {
    const { result, sunoBody, minimaxBody } = await runGenerateMusic({})

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/prompt/i)
    expect(sunoBody).toBeUndefined()
    expect(minimaxBody).toBeUndefined()
  })

  // ── Task 5 `.default()`→in-handler-default migration guards ────────────────
  // `model` was Zod `.default("suno-v5-5")`; Task 5 made it `.optional()` and
  // moved the default into the handler (`(effective.model ?? "suno-v5-5")`) so a
  // defaulted model can't clobber a preset's provider. These pin the exact
  // lines the migration changed (the silent-regression class).

  // 1. No presetId, no model → the IN-HANDLER default fires: model id
  // `suno-v5-5` → suno dispatch path, serialized as `model: "V5_5"` in the body.
  // Drop the `?? "suno-v5-5"` fallback and `effective.model` is undefined →
  // `modelId` undefined → isSuno false → this would route to minimax instead.
  it("dispatches the in-handler default model (suno-v6 → suno path, body model V6) with no preset and no model", async () => {
    const { result, sunoBody, minimaxBody } = await runGenerateMusic({ prompt: "x" })

    expect(result.isError).toBeUndefined()
    // The default routes to the SUNO path with the serialized version id.
    expect(sunoBody?.model).toBe("V6")
    expect(sunoBody?.prompt).toBe("x")
    // The non-default (minimax) route must NOT have been used.
    expect(minimaxBody).toBeUndefined()
  })

  // 3. Migrated-field precedence: a CUSTOM preset carrying provider=minimax must
  // survive when the caller omits `model` — the in-handler default (suno-v5-5)
  // must NOT clobber it. Exercises the real custom-preset path (supabase row →
  // resolvePreset → handler), then asserts the minimax route got the preset's
  // provider and the suno default-path route was never hit.
  it("keeps a custom preset's provider (minimax) over the in-handler default when the caller omits model", async () => {
    customPresetRow.value = {
      id: "11111111-1111-1111-1111-111111111111",
      node_type: "generate-music",
      name: "My Minimax Loop",
      description: null,
      data: { provider: "minimax", genre: "lofi", mood: "chill", duration: 20 },
    }
    const { result, sunoBody, minimaxBody } = await runGenerateMusic({
      presetId: "11111111-1111-1111-1111-111111111111",
      prompt: "x",
      reference_audio_url: "https://cdn.nodaro.ai/audio/ref.mp3",
    })

    expect(result.isError).toBeUndefined()
    // Preset's provider wins — dispatched to the minimax route, NOT defaulted to suno.
    expect(minimaxBody?.provider).toBe("minimax")
    expect(minimaxBody?.genre).toBe("lofi")
    expect(sunoBody).toBeUndefined()
  })
})

// ── generate_speech → /v1/text-to-speech ─────────────────────────────────────
async function runGenerateSpeech(
  args: Record<string, unknown>,
): Promise<{ result: Awaited<ReturnType<typeof callTool>>; body: Record<string, unknown> | undefined }> {
  const { fastify, received } = stubRoute("POST", "/v1/text-to-speech", { jobId: "j-tts" })
  const server = buildServer()
  registerVerbs({ server, session: executeSession(), fastify })
  const result = await callTool(server, "generate_speech", args)
  return { result, body: received.body }
}

describe("generate_speech — the model and its per-request cap", () => {
  it("accepts elevenlabs-v4 and dispatches it as the provider", async () => {
    const { result, body } = await runGenerateSpeech({ text: "hello", model: "elevenlabs-v4" })
    expect(result.isError).toBeUndefined()
    expect(body?.provider).toBe("elevenlabs-v4")
  })

  it("takes up to 10,000 characters on v4", async () => {
    const { result, body } = await runGenerateSpeech({ text: "a".repeat(10000), model: "elevenlabs-v4" })
    expect(result.isError).toBeUndefined()
    expect((body?.text as string).length).toBe(10000)
  })

  it("refuses text over the model's own cap with the numbers, instead of letting the route truncate it", async () => {
    // 6,000 characters fit the tool's schema but not v3's 5,000.
    const v3 = await runGenerateSpeech({ text: "a".repeat(6000), model: "elevenlabs-v3" })
    expect(v3.result.isError).toBe(true)
    expect((v3.result.content[0] as { text: string }).text).toMatch(/6000 characters; elevenlabs-v3 takes at most 5000/)
    expect(v3.body).toBeUndefined() // the route was never hit

    const v3AtCapPlusOne = await runGenerateSpeech({ text: "a".repeat(5001), model: "elevenlabs-v3" })
    expect(v3AtCapPlusOne.result.isError).toBe(true)
  })

  it("with no model, takes the default model's (v4's) full 10,000 characters — 6,000 is no longer refused", async () => {
    const { result, body } = await runGenerateSpeech({ text: "a".repeat(6000) })
    expect(result.isError).toBeUndefined()
    expect(body?.provider).toBe(DEFAULT_TTS_PROVIDER)
    expect((body?.text as string).length).toBe(6000)
    const full = await runGenerateSpeech({ text: "a".repeat(10000) })
    expect(full.result.isError).toBeUndefined()
    expect((full.body?.text as string).length).toBe(10000)
  })

  it("an explicit turbo takes its own, larger cap", async () => {
    const turbo = await runGenerateSpeech({ text: "a".repeat(9000), model: "elevenlabs-turbo" })
    expect(turbo.result.isError).toBeUndefined() // turbo takes 40,000
  })

  it("the legacy elevenlabs id is capped as the model it runs as (turbo), not as the default model", async () => {
    const legacy = await runGenerateSpeech({ text: "a".repeat(9000), model: "elevenlabs" })
    expect(legacy.result.isError).toBeUndefined()
    expect(legacy.body?.provider).toBe("elevenlabs") // the route resolves the alias; the tool still sends the id it was given
    expect((legacy.body?.text as string).length).toBe(9000)
  })

  it("accepts elevenlabs-v4-turbo, dispatches it as the provider, and refuses text over ITS cap with the numbers", async () => {
    const cap = getMaxTtsChars("elevenlabs-v4-turbo")
    const ok = await runGenerateSpeech({ text: "a".repeat(Math.min(cap, 10000)), model: "elevenlabs-v4-turbo" })
    expect(ok.result.isError).toBeUndefined()
    expect(ok.body?.provider).toBe("elevenlabs-v4-turbo")
    if (cap < 10000) {
      const over = await runGenerateSpeech({ text: "a".repeat(cap + 1), model: "elevenlabs-v4-turbo" })
      expect(over.result.isError).toBe(true)
      expect((over.result.content[0] as { text: string }).text).toMatch(new RegExp(`${cap + 1} characters; elevenlabs-v4-turbo takes at most ${cap}`))
      expect(over.body).toBeUndefined()
    }
  })

  it("still rejects past 10,000 characters at the schema, whatever the model", async () => {
    const { result } = await runGenerateSpeech({ text: "a".repeat(10001), model: "elevenlabs-turbo" })
    expect(result.isError).toBe(true)
  })
})

describe("generate_speech — a one-off clone (replica, decided 2026-11-13)", () => {
  const replica = { source_audio_url: "https://media.example/s.wav", consent_audio_url: "https://media.example/c.wav", consent: true }
  it("on 3.8 Flash the recordings and the user's consent reach the route under its names", async () => {
    const { result, body } = await runGenerateSpeech({ text: "Hi.", model: "gemini-3-8-flash-tts", replica })
    expect(result.isError).toBeUndefined()
    expect(body?.replica).toEqual({ sourceAudioUrl: replica.source_audio_url, consentAudioUrl: replica.consent_audio_url, consent: true })
  })

  it("a clone without the user's consent is refused before the route", async () => {
    const { result, body } = await runGenerateSpeech({ text: "Hi.", model: "gemini-3-8-flash-tts", replica: { ...replica, consent: false } })
    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/^replica\.consent must be true/)
    expect(body).toBeUndefined()
  })

  it("a model that does not clone refuses it before the route", async () => {
    const { result, body } = await runGenerateSpeech({ text: "Hi.", model: "gemini-3-8-flash-lite-tts", replica })
    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toBe("gemini-3-8-flash-lite-tts does not clone a voice; a one-off clone runs on gemini-3-8-flash-tts")
    expect(body).toBeUndefined()
  })
})

describe("generate_speech on a Gemini model (decided 2026-11-13)", () => {
  it("refuses 3.8 text whose tag rewrite grows past the cap, with the numbers (the route is never hit)", async () => {
    const { result, body } = await runGenerateSpeech({ text: " [pause]".repeat(1250), model: "gemini-3-8-flash-tts" })
    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/17499 characters; gemini-3-8-flash-tts takes at most 10000/)
    expect(body).toBeUndefined()
    // 3.1 sends [square] tags as written: the same text fits.
    const ok = await runGenerateSpeech({ text: " [pause]".repeat(1250), model: "gemini-3-1-flash-tts" })
    expect(ok.result.isError).toBeUndefined()
  })

  it("a preset's ElevenLabs voice with a Gemini model the caller names moves onto the model's default voice", async () => {
    customPresetRow.value = {
      id: "33333333-3333-3333-3333-333333333333",
      node_type: "text-to-speech",
      name: "Narrator",
      description: null,
      data: { provider: "elevenlabs-v4", voice: "Rachel", voiceType: "library" },
    }
    const { result, body } = await runGenerateSpeech({ presetId: "33333333-3333-3333-3333-333333333333", text: "Hi", model: "gemini-3-8-flash-tts" })
    expect(result.isError).toBeUndefined()
    expect(body).toMatchObject({ provider: "gemini-3-8-flash-tts", voice: "Fola", voiceType: "premade" })
  })

  it("a voice the caller names stays theirs (the route judges it)", async () => {
    customPresetRow.value = {
      id: "44444444-4444-4444-4444-444444444444",
      node_type: "text-to-speech",
      name: "Narrator",
      description: null,
      data: { provider: "elevenlabs-v4", voice: "Rachel" },
    }
    const { body } = await runGenerateSpeech({ presetId: "44444444-4444-4444-4444-444444444444", text: "Hi", model: "gemini-3-8-flash-tts", voice_id: "Zephyr" })
    expect(body?.voice).toBe("Zephyr")
  })
})

describe("generate_speech preset application", () => {
  it("applies a factory preset's tuning (speed/stability/style) as an overlay; caller supplies text", async () => {
    const { result, body } = await runGenerateSpeech({
      presetId: "text-to-speech/hype",
      text: "Hello there",
    })

    expect(result.isError).toBeUndefined()
    expect(body?.text).toBe("Hello there")
    expect(body?.speed).toBe(1.15)
    expect(body?.stability).toBe(0.25)
    expect(body?.style).toBe(0.8)
    expect(body?.similarityBoost).toBe(0.7)
    // The verb's default model is preserved (the factory preset sets no provider).
    expect(body?.provider).toBe(DEFAULT_TTS_PROVIDER)
    expect(body?.presetId).toBeUndefined()
  })

  it("lets an explicit tuning field OVERRIDE the preset (stability)", async () => {
    const { result, body } = await runGenerateSpeech({
      presetId: "text-to-speech/hype",
      text: "Hello",
      stability: 0.9,
    })

    expect(result.isError).toBeUndefined()
    expect(body?.stability).toBe(0.9)
    // Non-overridden preset fields still apply.
    expect(body?.speed).toBe(1.15)
  })

  it("returns isError for an unknown presetId (route not hit)", async () => {
    const { result, body } = await runGenerateSpeech({
      presetId: "text-to-speech/does-not-exist",
      text: "x",
    })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/Preset not found/i)
    expect(body).toBeUndefined()
  })

  // ── Task 5 `.default()`→in-handler-default migration guards ────────────────
  // `model` was Zod `.default("elevenlabs-v3")`; Task 5 made it `.optional()`
  // and moved the default into the handler (`effective.model ?? DEFAULT_TTS_PROVIDER`)
  // so a defaulted model can't clobber a custom preset's provider.

  // 2. No presetId, no model → the IN-HANDLER default fires: the dispatched
  // payload's provider is the default speech model (v4 since the default flip).
  // Drop the `?? DEFAULT_TTS_PROVIDER` fallback and `provider` would go out as
  // `undefined`.
  it("dispatches the in-handler default provider (ElevenLabs v4) with no preset and no model", async () => {
    const { result, body } = await runGenerateSpeech({ text: "x" })

    expect(result.isError).toBeUndefined()
    expect(DEFAULT_TTS_PROVIDER).toBe("elevenlabs-v4")
    expect(body?.provider).toBe(DEFAULT_TTS_PROVIDER)
    expect(body?.text).toBe("x")
  })

  // 4. `text` stays Zod-required (the tuning-overlay presets supply no text), so
  // a preset can never satisfy it — a presetId with no text must reject at the
  // SDK input-validation boundary (isError) and never hit the route.
  it("returns isError for a presetId with no text (text is Zod-required; route not hit)", async () => {
    const { result, body } = await runGenerateSpeech({ presetId: "text-to-speech/hype" })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/text/i)
    expect(body).toBeUndefined()
  })

  it("a custom preset's previousText / nextText apply like its other fields, and a caller's own value wins", async () => {
    customPresetRow.value = {
      id: "22222222-2222-2222-2222-222222222222",
      node_type: "text-to-speech",
      name: "Chapter voice",
      description: null,
      data: { provider: "elevenlabs-v4", previousText: "Preset before.", nextText: "Preset after." },
    }
    const { result, body } = await runGenerateSpeech({
      presetId: "22222222-2222-2222-2222-222222222222",
      text: "Middle.",
      next_text: "Caller after.",
    })
    expect(result.isError).toBeUndefined()
    expect(body?.provider).toBe("elevenlabs-v4")
    expect(body?.previousText).toBe("Preset before.") // from the preset
    expect(body?.nextText).toBe("Caller after.") // the caller's value wins
  })

  it("a preset's neighbour text over the cap is normalised like the funnel does (previous keeps its end, next its start), so the route never 400s a caller who passed nothing", async () => {
    const long = `${"a".repeat(300)}${"b".repeat(1000)}`
    customPresetRow.value = {
      id: "33333333-3333-3333-3333-333333333333",
      node_type: "text-to-speech",
      name: "Long context",
      description: null,
      data: { provider: "elevenlabs-v4", previousText: `  ${long}  `, nextText: `${"c".repeat(1000)}${"d".repeat(300)}`, },
    }
    const { result, body } = await runGenerateSpeech({ presetId: "33333333-3333-3333-3333-333333333333", text: "Middle." })
    expect(result.isError).toBeUndefined()
    expect(body?.previousText).toBe("b".repeat(1000))
    expect(body?.nextText).toBe("c".repeat(1000))
  })

  it("the factory presets carry no neighbour text, so none is sent", async () => {
    const { body } = await runGenerateSpeech({ presetId: "text-to-speech/hype", text: "Hello" })
    expect(body).not.toHaveProperty("previousText")
    expect(body).not.toHaveProperty("nextText")
  })
})

// ── text_to_audio → /v1/text-to-audio ────────────────────────────────────────
async function runTextToAudio(
  args: Record<string, unknown>,
): Promise<{ result: Awaited<ReturnType<typeof callTool>>; body: Record<string, unknown> | undefined }> {
  const { fastify, received } = stubRoute("POST", "/v1/text-to-audio", { jobId: "j-sfx" })
  const server = buildServer()
  registerVerbs({ server, session: executeSession(), fastify })
  const result = await callTool(server, "text_to_audio", args)
  return { result, body: received.body }
}

describe("text_to_audio preset application", () => {
  it("applies a factory preset's prompt + duration/loop/promptInfluence with no explicit fields", async () => {
    const { result, body } = await runTextToAudio({ presetId: "text-to-audio/rain-ambience" })

    expect(result.isError).toBeUndefined()
    expect(body?.prompt).toContain("rain")
    expect(body?.duration).toBe(22)
    expect(body?.loop).toBe(true)
    expect(body?.promptInfluence).toBe(0.4)
    expect(body?.presetId).toBeUndefined()
  })

  it("always names the default engine (elevenlabs-sfx) on the route call", async () => {
    const { result, body } = await runTextToAudio({ prompt: "door slam" })
    expect(result.isError).toBeUndefined()
    expect(body?.provider).toBe("elevenlabs-sfx")
  })

  it("lets an explicit prompt OVERRIDE the preset's prompt", async () => {
    const { result, body } = await runTextToAudio({
      presetId: "text-to-audio/rain-ambience",
      prompt: "glass shattering",
    })

    expect(result.isError).toBeUndefined()
    expect(body?.prompt).toBe("glass shattering")
    // Non-overridden preset fields still apply.
    expect(body?.duration).toBe(22)
  })

  it("returns isError for an unknown presetId (route not hit)", async () => {
    const { result, body } = await runTextToAudio({
      presetId: "text-to-audio/does-not-exist",
      prompt: "x",
    })

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/Preset not found/i)
    expect(body).toBeUndefined()
  })

  it("returns isError when given neither prompt nor presetId (route not hit)", async () => {
    const { result, body } = await runTextToAudio({})

    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toMatch(/prompt/i)
    expect(body).toBeUndefined()
  })
})

/**
 * Guard: each annotated verb's nodeType actually has factory presets, so the
 * mechanism has something to resolve. Mirrors the per-verb→nodeType map in the
 * handlers (a typo'd nodeType would make every preset a "not found").
 */
describe("Task 5 verb→nodeType factory-preset coverage", () => {
  it.each([
    ["generate-video"],
    ["generate-music"],
    ["text-to-speech"],
    ["text-to-audio"],
  ])("%s has at least one factory preset", async (nodeType) => {
    const { getFactoryPresets } = await import("@nodaro/prompts/presets")
    expect(getFactoryPresets(nodeType).length).toBeGreaterThan(0)
  })
})

/**
 * Task 9: a preset's pre/post text (`promptPrefix` / `promptSuffix`) composes
 * around whichever prompt won the caller-vs-preset merge, BEFORE the "prompt is
 * required" guard — so an affixes-only preset is itself a valid prompt (the
 * empty-core rule, spec §4.1/§7). No graph here → empty refMap, so a `{Label}`
 * inside an affix stays verbatim.
 */
describe("generate_image preset pre/post text", () => {
  it("wraps the CALLER's prompt with the preset's promptPrefix/promptSuffix", async () => {
    customPresetRow.value = { id: "p-affix", name: "Wrap", description: null, data: { promptPrefix: "Cinematic still of", promptSuffix: ", golden hour" } }
    const { result, body } = await runGenerateImage({ presetId: "p-affix", prompt: "a cat" })
    expect(result.isError).toBeUndefined()
    expect(body?.prompt).toBe("Cinematic still of a cat, golden hour")
  })
  it("an affixes-only preset satisfies the 'prompt required' guard (empty-core rule)", async () => {
    customPresetRow.value = { id: "p-only", name: "Only", description: null, data: { promptPrefix: "PRE", promptSuffix: "POST" } }
    const { result, body } = await runGenerateImage({ presetId: "p-only" })
    expect(result.isError).toBeUndefined()
    expect(body?.prompt).toBe("PRE POST")
  })
  it("wraps the caller's prompt with a FACTORY preset's pre/post text (location-board)", async () => {
    const { result, body } = await runGenerateImage({
      presetId: "generate-image/location-board",
      prompt: "a lighthouse",
    })
    expect(result.isError).toBeUndefined()
    const prompt = body?.prompt as string
    expect(prompt.startsWith(LB_PREFIX), "prompt must open with the board's promptPrefix").toBe(true)
    expect(prompt).toContain("a lighthouse")
    expect(prompt.endsWith(`${LB_SUFFIX}${LB_AVOID}`), "the board's promptSuffix, then its Avoid line").toBe(true)
  })
  it("caller prompt still beats a preset prompt, and is then wrapped", async () => {
    customPresetRow.value = { id: "p-both", name: "Both", description: null, data: { prompt: "preset prompt", promptSuffix: "POST" } }
    const { body } = await runGenerateImage({ presetId: "p-both", prompt: "mine" })
    expect(body?.prompt).toBe("mine POST")
  })
})

/**
 * generate_speech's content param is `text` (the node's prompt field is
 * `directText`), so a text-to-speech preset's affixes wrap the SPOKEN TEXT —
 * parity with the DAG engine, where `computeNodePrompt("text-to-speech", …)`
 * wraps `directText`. Guards the one place this task's composition targets a
 * param other than `prompt`.
 */
describe("generate_speech preset pre/post text", () => {
  it("wraps the caller's text with the preset's promptPrefix/promptSuffix", async () => {
    customPresetRow.value = { id: "tts-affix", name: "Wrap", description: null, data: { promptSuffix: "Thanks for listening." } }
    const { result, body } = await runGenerateSpeech({ presetId: "tts-affix", text: "Hello there." })
    expect(result.isError).toBeUndefined()
    expect(body?.text).toBe("Hello there. Thanks for listening.")
  })
  it("leaves the text untouched for a preset with no affixes", async () => {
    customPresetRow.value = { id: "tts-plain", name: "Plain", description: null, data: { speed: 1.1 } }
    const { body } = await runGenerateSpeech({ presetId: "tts-plain", text: "Hello there." })
    expect(body?.text).toBe("Hello there.")
    expect(body?.speed).toBe(1.1)
  })
})

const { buildGenerateImagePresetBody, PresetUserDirectionError } = await import("../../../presets/apply-image-preset.js")

describe("generate_image { presetId } sends the editor's request", () => {
  const ALL = getFactoryPresets("generate-image") as unknown as Array<{ id: string; data: Record<string, unknown> }>

  it("fills a placeholder's default instead of sending the braces", async () => {
    customPresetRow.value = { id: "p-def", name: "Def", description: null, data: { prompt: "{subject || a red fox} in snow" } }
    const { body } = await runGenerateImage({ presetId: "p-def" })
    expect(body?.prompt).toBe("a red fox in snow")
  })

  it("folds the preset's style into the prompt", async () => {
    customPresetRow.value = { id: "p-style", name: "Style", description: null, data: { prompt: "a fox", style: "watercolor" } }
    const { body } = await runGenerateImage({ presetId: "p-style" })
    expect(body?.prompt).toContain("watercolor")
    expect(body?.prompt).toBe(buildGenerateImagePresetBody({ prompt: "a fox", style: "watercolor" }).prompt)
  })

  it("refuses a placeholder with no default, naming it, and runs once `variables` gives it", async () => {
    customPresetRow.value = { id: "p-brand", name: "Brand", description: null, data: { prompt: "a logo for {BRAND}" } }
    const refused = await runGenerateImage({ presetId: "p-brand" })
    expect(refused.result.isError).toBe(true)
    expect(JSON.stringify(refused.result.content)).toContain("{BRAND}")
    expect(refused.body).toBeUndefined()
    const { body } = await runGenerateImage({ presetId: "p-brand", variables: { BRAND: "Acme" } })
    expect(body?.prompt).toBe("a logo for Acme")
  })

  it("does not fill a preset's unset levers from the account's saved image defaults", async () => {
    savedPrefs.value = { image: { model: "seedream-5-pro", resolution: "4K", quality: "high", aspectRatio: "9:16" } }
    customPresetRow.value = { id: "p-bare", name: "Bare", description: null, data: { prompt: "a fox" } }
    const { body } = await runGenerateImage({ presetId: "p-bare" })
    // The editor's node defaults, as the editor runs this preset.
    expect(body?.provider).toBe("gpt-image-2")
    expect(body?.aspectRatio).toBe("16:9")
    expect(body?.resolution).toBeUndefined()
    expect(body?.quality).toBeUndefined()
  })

  // One stub route and one registered server for every case of the table
  // below, which only reads the body each call sends: registering every verb
  // costs several times the call itself, and the table has a case per factory
  // preset (hundreds). Each case clears the captured body first.
  let shared: { server: ReturnType<typeof buildServer>; received: ReturnType<typeof stubRoute>["received"] } | undefined
  async function sharedGenerateImageBody(args: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    if (!shared) {
      const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-preset" })
      const server = buildServer()
      registerVerbs({ server, session: executeSession(), fastify })
      shared = { server, received }
    }
    delete shared.received.url
    delete shared.received.body
    await callTool(shared.server, "generate_image", args)
    return shared.received.body
  }

  it.each(ALL.filter((p) => !/\{[A-Z_]+\}/.test(JSON.stringify(p.data))).map((p) => [p.id, p] as const))(
    "%s: the body is the editor-equivalent build, with only the preset's label added",
    async (_id, preset) => {
      const body = await sharedGenerateImageBody({ presetId: preset.id })
      const { mcp_client: _c, userId: _u, ...sent } = body as Record<string, unknown>
      expect(sent).toEqual({ ...buildGenerateImagePresetBody(preset.data), sourcePresetId: preset.id })
    },
  )
})

describe("generate_image { presetId } keeps the tool's never-reject contract", () => {
  it("coerces a caller's lever spelling instead of sending what the route would reject", async () => {
    customPresetRow.value = { id: "p-lev", name: "Lev", description: null, data: { prompt: "a fox", provider: "gpt-image-2" } }
    const { result, body } = await runGenerateImage({ presetId: "p-lev", resolution: "2k", aspect_ratio: "16x9" })
    expect(result.isError).toBeUndefined()
    expect(body?.resolution).toBe("2K")
    expect(body?.aspectRatio).toBe("16:9")
  })

  it("folds structured fields into the preset's own prompt when the caller gives none", async () => {
    customPresetRow.value = { id: "p-st", name: "St", description: null, data: { prompt: "a fox" } }
    const { body } = await runGenerateImage({ presetId: "p-st", structured: { mood: "stormy" } })
    expect(body?.prompt).toBe(buildGenerateImagePresetBody({ prompt: "a fox" }, { structured: { mood: "stormy" } }).prompt)
    expect(body?.prompt).not.toBe(buildGenerateImagePresetBody({ prompt: "a fox" }).prompt)
  })

  it("folds the caller's subject into the preset's request instead of dropping it", async () => {
    customPresetRow.value = { id: "p-subj", name: "Subj", description: null, data: { prompt: "a fox" } }
    const subject = { heldProp: "smartphone" }
    const { body } = await runGenerateImage({ presetId: "p-subj", subject })
    expect(body?.prompt).toBe(buildGenerateImagePresetBody({ prompt: "a fox" }, { subject }).prompt)
    expect(body?.prompt).not.toBe(buildGenerateImagePresetBody({ prompt: "a fox" }).prompt)
  })

  it("the caller's subject REPLACES the preset's own subject, not merges with it", async () => {
    const presetData = { prompt: "a fox", subject: { heldProp: "smartphone" } }
    customPresetRow.value = { id: "p-own-subj", name: "OwnSubj", description: null, data: presetData }
    // A DIFFERENT key from the preset's: a merge would keep the preset's held prop.
    const caller = { material: "denim" }
    const { result, body } = await runGenerateImage({ presetId: "p-own-subj", subject: caller })
    expect(result.isError).toBeUndefined()
    const prompt = body?.prompt as string
    // Exactly the build with the caller's subject in place of the preset's…
    expect(prompt).toBe(buildGenerateImagePresetBody(presetData, { subject: caller }).prompt)
    expect(prompt).toBe(buildGenerateImagePresetBody({ prompt: "a fox", subject: caller }).prompt)
    // …and the preset's own clause is gone (it is there without the caller's).
    const presetOnly = buildGenerateImagePresetBody(presetData).prompt as string
    expect(presetOnly).toContain("smartphone")
    expect(prompt).not.toContain("smartphone")
    expect(prompt).toContain("denim")
  })
})

describe("generate_image { presetId } refuses a palette or moodboard instead of dropping it", () => {
  const PALETTE_ID = "0f9e8d7c-6b5a-4c3d-9e2f-1a2b3c4d5e6f"

  it("refuses palette_id / moodboard_id beside a preset, sending nothing", async () => {
    for (const extra of [{ palette_id: PALETTE_ID }, { moodboard_id: PALETTE_ID }]) {
      const { result, body } = await runGenerateImage({ presetId: "generate-image/location-board", prompt: "a lighthouse", ...extra })
      expect(result.isError).toBe(true)
      expect(JSON.stringify(result.content)).toContain("cannot be combined with presetId")
      expect(body).toBeUndefined()
    }
  })

  it("refuses a saved preset whose own direction names a palette, sending nothing", async () => {
    customPresetRow.value = { id: "p-pal", name: "Pal", description: null, data: { prompt: "a fox", direction: { colorLook: `palette:${PALETTE_ID}` } } }
    const { result, body } = await runGenerateImage({ presetId: "p-pal" })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain("This preset's direction.colorLook")
    expect(body).toBeUndefined()
  })

  it("the build throws for a user-owned direction (the caller's or the preset's), and only for one", () => {
    expect(() => buildGenerateImagePresetBody({ prompt: "a fox" }, { direction: { style: `moodboard:${PALETTE_ID}` } }))
      .toThrow(PresetUserDirectionError)
    const caught = (() => {
      try {
        buildGenerateImagePresetBody({ prompt: "a fox", direction: { colorLook: [`palette:${PALETTE_ID}`] } })
        return undefined
      } catch (err) {
        return err
      }
    })()
    expect(caught).toBeInstanceOf(PresetUserDirectionError)
    expect((caught as InstanceType<typeof PresetUserDirectionError>).field).toBe("direction.colorLook")
    // A catalog value is not a user-owned resource.
    expect(() => buildGenerateImagePresetBody({ prompt: "a fox", direction: { colorLook: "teal-orange" } })).not.toThrow()
  })
})
