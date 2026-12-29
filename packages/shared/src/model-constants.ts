/**
 * Model constants shared between frontend and backend.
 * Single source of truth for model capability sets and variable pricing rules.
 */
import { z } from "zod"
import { GROK_IMAGINE_RESOLUTIONS, MODEL_CATALOG, isVideoAutoAspectToken, videoAutoAspectRunsAt, videoDurationsAt, type ModelInputAdjustment } from "./model-catalog.js"
import { isAutoVideoDuration, VIDEO_DURATION_AUTO } from "./video-duration-auto.js"
import { explicitFourKOf } from "./explicit-4k.js"
import { KLING_3_PROVIDER } from "./kling3-clip.js"
import type { DeclaredSeedanceTaskType } from "./seedance-task-type.js"
import { countRefModalityEdges, type RefModalityEdge } from "./node-refs.js"
import { entityImageUrl } from "./entity-image-url.js"

/** Base USD value of 1 Nodaro credit. Used for cost→credit conversion. */
export const CREDIT_BASE_USD = 0.002

/** Max characters for the (assembled) prompt accepted by the image-generation routes
 *  (generate-image, image-to-image, edit-image). Single source of truth — the route Zod
 *  schemas and the factory-preset guard test all read this. Prompt cap ONLY (not negativePrompt). */
export const IMAGE_PROMPT_MAX = 5000

/**
 * The ONE aspect-ratio vocabulary the image routes' Zod enums are built from —
 * `/v1/generate-image`, `/v1/image-to-image` and `/v1/edit-image` all declare
 * `z.enum(IMAGE_ASPECT_RATIO_VALUES)` instead of keeping three literal lists
 * that drift.
 *
 * It is the UNION of every ratio any `kind: "image"` catalog entry declares, so
 * a value the picker offers can never 400 at the route. That gap has shipped
 * twice — Wan 2.7's ultra-wide `8:1`/`1:8` (fixed on generate-image only) and
 * Nano Banana 2 Lite's banner `4:1`/`1:4` (still open until this tuple landed).
 * `packages/shared/src/__tests__/image-pricing-catalog-coverage.test.ts` fails
 * the build if a new model declares a ratio this tuple is missing.
 *
 * This enum is a VOCABULARY BOUND, not a per-model gate: it only stops a
 * free-form string from reaching a provider as `image_size`. The per-model gate
 * is the catalog snap (`resolveNormalizedImageGen` → `normalizeModelInput`),
 * which CORRECTS an unsupported ratio and discloses it in the response's
 * `adjustments` — never rejects. So widening this tuple is always safe: it
 * defers a rejection to the correcting snap, which is the desired behaviour.
 *
 * `auto` is model-specific (GPT Image 2 / Nano Banana 2 Lite treat it as
 * "native"); it lives here for the same reason as the rest — the snap drops or
 * replaces it for models that do not declare it.
 */
export const IMAGE_ASPECT_RATIO_VALUES = [
  "auto",
  "1:1", "16:9", "9:16", "4:3", "3:4",
  "3:2", "2:3", "5:4", "4:5", "21:9",
  // Ultra-wide / ultra-tall banner ratios: Wan 2.7 + Wan 2.7 Pro (8:1, 1:8)
  // and Nano Banana 2 Lite (4:1, 1:4, 8:1, 1:8).
  "4:1", "1:4", "8:1", "1:8",
  // GPT Image 2.5 (Flare + Sunburst) additions: near-square and ultra-wide/tall
  // cinema ratios (docs.kie.ai/market/gpt/gpt-image-2-5-*).
  "27:16", "16:27", "9:8", "8:9",
  // GPT Image 2.6 additions: wide and tall ratios of its own
  // (docs.kie.ai/market/gpt/gpt-image-2-6-*).
  "2:1", "1:2", "9:21", "3:1", "1:3",
] as const

/** A ratio string the image routes accept (pre-snap vocabulary, not a per-model guarantee). */
export type ImageAspectRatio = typeof IMAGE_ASPECT_RATIO_VALUES[number]

/**
 * The K tiers of {@link IMAGE_RESOLUTION_VALUES}, smallest first. `1.5K` is
 * Seedream 5.5's middle size, `3K` its largest (decided 2026-12-19) and `8K`
 * Kling Image 4.0's largest; no other model lists any of the three, and the
 * catalog snap moves them to a size the chosen model does list.
 */
export const IMAGE_K_RESOLUTION_VALUES = ["1K", "1.5K", "2K", "3K", "4K", "8K"] as const

/**
 * The `resolution` vocabulary `/v1/generate-image` and `/v1/image-to-image`
 * accept: the K tiers ({@link IMAGE_K_RESOLUTION_VALUES}) and the Flux 2
 * megapixel tiers. Like {@link IMAGE_ASPECT_RATIO_VALUES} it is a vocabulary
 * bound, not a per-model gate — the catalog snap corrects a value the chosen
 * model does not declare. One tuple for the route Zod enums (the entity routes'
 * too) and the SDK's `ImageResolution`.
 */
export const IMAGE_RESOLUTION_VALUES = [...IMAGE_K_RESOLUTION_VALUES, "0.5 MP", "1 MP", "2 MP", "4 MP"] as const
export type ImageResolution = typeof IMAGE_RESOLUTION_VALUES[number]

/** The `quality` vocabulary of the same two routes (vocabulary bound; the catalog snap gates per model). */
export const IMAGE_QUALITY_VALUES = ["auto", "low", "medium", "high", "xhigh", "max", "basic"] as const
export type ImageQuality = typeof IMAGE_QUALITY_VALUES[number]

/** The `background` vocabulary of the same two routes (vocabulary bound; the catalog snap gates per model). */
export const IMAGE_BACKGROUND_VALUES = ["auto", "opaque", "transparent"] as const
export type ImageBackground = typeof IMAGE_BACKGROUND_VALUES[number]

/**
 * The `outputFormat` vocabulary of the same two routes: the file a run writes
 * (vocabulary bound; the catalog snap gates per model, `outputFormats`). No
 * value is PNG. `gif` is an animation of square frames, `svg` a vector drawing.
 */
export const IMAGE_OUTPUT_FORMAT_VALUES = ["png", "jpeg", "webp", "gif", "svg"] as const
export type ImageOutputFormat = typeof IMAGE_OUTPUT_FORMAT_VALUES[number]

/**
 * The output format that leaves the file to the model: Nano Banana 3 writes a
 * JPEG, or a PNG when its background is transparent. Only a model whose
 * catalog `outputFormats` lists it takes it, and there it is the default (its
 * `outputFormats` first), so a request naming no format runs as it always did
 * (decided 2026-12-19). Not a file format: what is stored is what the bytes are.
 */
export const IMAGE_OUTPUT_FORMAT_AUTO = "auto"

/**
 * The `outputFormat` a request may name on the two image routes, the SDK and
 * MCP: a file format ({@link IMAGE_OUTPUT_FORMAT_VALUES}) or
 * {@link IMAGE_OUTPUT_FORMAT_AUTO}. The catalog snap gates each per model.
 */
export const IMAGE_OUTPUT_FORMAT_REQUEST_VALUES = [IMAGE_OUTPUT_FORMAT_AUTO, ...IMAGE_OUTPUT_FORMAT_VALUES] as const
export type ImageOutputFormatRequest = typeof IMAGE_OUTPUT_FORMAT_REQUEST_VALUES[number]

/** The `svgLevel` vocabulary: how much detail an SVG is drawn with, Standard to Max. */
export const IMAGE_SVG_LEVEL_VALUES = ["standard", "detailed", "max"] as const
export type ImageSvgLevel = typeof IMAGE_SVG_LEVEL_VALUES[number]

/** The pixel size of every frame of a GIF the platform asks for (square). Declared beside the catalog rule that reads it. */
export { IMAGE_GIF_FRAME_SIZE } from "./model-catalog.js"

/** The MIME type of each output format, as it is stored and served. */
export const IMAGE_OUTPUT_FORMAT_MIME: Readonly<Record<ImageOutputFormat, string>> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
}

/** The file extension each output format is stored under. */
export const IMAGE_OUTPUT_FORMAT_EXT: Readonly<Record<ImageOutputFormat, string>> = {
  png: "png",
  jpeg: "jpg",
  webp: "webp",
  gif: "gif",
  svg: "svg",
}

/** The `renderingSpeed` vocabulary (Ideogram's speed tiers — see {@link RENDERING_SPEED_SUPPORT}). */
export const IMAGE_RENDERING_SPEED_VALUES = ["TURBO", "BALANCED", "QUALITY"] as const
export type ImageRenderingSpeed = typeof IMAGE_RENDERING_SPEED_VALUES[number]

/** `/v1/edit-image`'s `targetResolution` (the upscalers' output tier; topaz maps it to a factor). */
export const IMAGE_EDIT_TARGET_RESOLUTION_VALUES = ["2K", "4K", "8K"] as const
export type ImageEditTargetResolution = typeof IMAGE_EDIT_TARGET_RESOLUTION_VALUES[number]

/**
 * Per-provider maximum ASSEMBLED image-prompt length (chars), VERIFIED against
 * each model's official docs.kie.ai schema (2026-06). Providers absent here use
 * {@link IMAGE_PROMPT_MAX} (the documented KIE "standard" of 5000). Read via
 * {@link getMaxImagePromptChars} by the prompt assembler's truncation AND the
 * frontend over-limit warning — the data-driven replacement for the old
 * hardcoded 2000 that silently severed appended cinematography hints + the
 * `Avoid:` negative on long prompts.
 *
 * Both directions matter: some models accept FAR MORE than 5000 (nano-banana-2 /
 * gpt-image-2-i2i = 20000) and some FAR LESS (seedream-5-lite = 1000) — sending
 * 5000 to a 1000-char model is a provider-side rejection. Only list a value you
 * can quote from the official schema; the t2i / i2i / edit siblings of one family
 * genuinely differ (verified: qwen t2i 3000 vs qwen-i2i 5000 vs qwen-edit 2000),
 * so never copy a sibling's number.
 *
 * Truncation is a graceful safety net, never a hard reject — the editor warns the
 * user BEFORE submit (switch model / trim) and the assembler truncates if they
 * proceed. So the image routes stay generous (a single high ceiling) and the
 * per-model enforcement lives here.
 */
export const MAX_IMAGE_PROMPT_CHARS_BY_PROVIDER: Record<string, number> = {
  // ── higher than the 5000 default ──
  "nano-banana-2": 20000,      // docs.kie.ai/market/google/nano-banana-2
  "nano-banana-2-lite": 20000, // docs.kie.ai/market/google/nano-banana-2-lite
  "nano-banana-2-1": 20000,    // docs.kie.ai/market/google/nanobanana-2-1
  "nano-banana-3": 20000,      // docs.kie.ai/market/google/nano-banana-3
  "nano-banana-pro": 20000,    // docs.kie.ai/market/google/pro-image-to-image
  "gpt-image-2-i2i": 20000,    // docs.kie.ai/market/gpt/gpt-image-2-image-to-image
  // GPT Image 2.5 — all four lanes document a 20000-char prompt ceiling.
  "gpt-image-2-5-flare": 20000,          // docs.kie.ai/market/gpt/gpt-image-2-5-flare-text-to-image
  "gpt-image-2-5-flare-i2i": 20000,      // docs.kie.ai/market/gpt/gpt-image-2-5-flare-image-to-image
  "gpt-image-2-5-sunburst": 20000,       // docs.kie.ai/market/gpt/gpt-image-2-5-sunburst-text-to-image
  "gpt-image-2-5-sunburst-i2i": 20000,   // docs.kie.ai/market/gpt/gpt-image-2-5-sunburst-image-to-image
  // GPT Image 2.6 — Flare and Sunburst document 32000 chars, Economy 20000.
  // PROMPT_HARD_CEILING (30000) is what the routes accept, so that is the cap.
  "gpt-image-2-6-flare": 30000,          // docs.kie.ai/market/gpt/gpt-image-2-6-flare-text-to-image
  "gpt-image-2-6-flare-i2i": 30000,      // docs.kie.ai/market/gpt/gpt-image-2-6-flare-image-to-image
  "gpt-image-2-6-sunburst": 30000,       // docs.kie.ai/market/gpt/gpt-image-2-6-sunburst-text-to-image
  "gpt-image-2-6-sunburst-i2i": 30000,   // docs.kie.ai/market/gpt/gpt-image-2-6-sunburst-image-to-image
  "gpt-image-2-6-economy": 20000,        // docs.kie.ai/market/gpt/gpt-image-2-6-economy-text-to-image
  "gpt-image-2-6-economy-i2i": 20000,    // docs.kie.ai/market/gpt/gpt-image-2-6-economy-image-to-image
  // Kling Image 4.0 — one endpoint for both ids ("max 20000 characters").
  "kling-image-4": 20000,                // docs.kie.ai/market/kling-4-0/image
  "kling-image-4-i2i": 20000,            // docs.kie.ai/market/kling-4-0/image
  // ── lower than the 5000 default (over-send risk if left at default) ──
  "seedream": 3000,            // docs.kie.ai/market/seedream/4-5-text-to-image
  "seedream-edit": 3000,       // docs.kie.ai/market/seedream/4-5-edit
  "seedream-5-lite": 1000,     // docs.kie.ai/market/seedream/5-lite-text-to-image
  "seedream-5-lite-i2i": 3000, // docs.kie.ai/market/seedream-5-lite-image-to-image (NB: t2i sibling is 1000)
  "qwen": 3000,                // docs.kie.ai/market/qwen/text-to-image
  "qwen-edit": 2000,           // docs.kie.ai/market/qwen/image-edit
  // Z-Image is the SHORTEST of the family — "maxLength: 1000" in its schema
  // (docs.kie.ai/market/z-image/z-image, re-fetched 2026-09-15). It was listed
  // below as "verified == 5000", which is how three production runs on
  // 2026-09-07 sent a workflow-assembled prompt straight into KIE's
  // `{"code":500,"msg":"The text length cannot exceed the maximum limit"}`.
  "z-image": 1000,             // docs.kie.ai/market/z-image/z-image
  // verified == 5000 default (no entry needed): imagen4(-fast/-ultra), nano-banana,
  //   nano-banana-edit, flux, flux-flex, gpt-image-2, ideogram-v3/-edit/-remix,
  //   grok, qwen-i2i, seedream-5-pro, seedream-5-pro-i2i
  //   (docs.kie.ai/market/seedream/5-pro-text-to-image + 5-pro-image-to-image),
  //   seedream-5-flash, seedream-5-flash-i2i (both "4–5000 characters";
  //   docs.kie.ai/market/seedream/5-flash-text-to-image + 5-flash-image-to-image),
  //   minimax-h3-image, minimax-h3-image-i2i (both "1–5000 characters";
  //   docs.kie.ai/market/minimax-h3/text-to-image + image-edit),
  //   seedream-5-5, seedream-5-5-i2i (both "5–5000 characters"; the minimum is
  //   MIN_IMAGE_PROMPT_CHARS_BY_PROVIDER below;
  //   docs.kie.ai/market/seedream/5-5-text-to-image + 5-5-image-to-image),
  //   flux-3-klein, flux-3-klein-i2i (both "1–5000 characters";
  //   docs.kie.ai/market/flux3/klein-text-to-image + klein-edit-image),
  //   ideogram-4-6-dev, ideogram-4-6-dev-i2i (both "1–5000 characters";
  //   docs.kie.ai/market/ideogram/v4-6-dev-text-to-image + v4-6-dev-edit).
  // grok-i2i: doc states 390000 (78× its t2i sibling) — treated as a KIE schema
  //   typo and left at the 5000 default per the sanity-cap decision.
  // UNVERIFIED (no limit stated in schema) → 5000 default: flux-kontext(-max)
  //   gpt-image, gpt-image-i2i, flux-i2i, flux-pro-i2i.
}

/** Max assembled image-prompt length (chars) for a provider: its verified
 *  override from {@link MAX_IMAGE_PROMPT_CHARS_BY_PROVIDER}, else the
 *  {@link IMAGE_PROMPT_MAX} default. Single source of truth shared by the prompt
 *  assembler, the over-limit warning, and the image-route ceiling. */
export function getMaxImagePromptChars(provider: string | undefined): number {
  return (provider && MAX_IMAGE_PROMPT_CHARS_BY_PROVIDER[provider]) || IMAGE_PROMPT_MAX
}

/**
 * The fewest characters (after trimming) the prompt a provider is SENT may have,
 * where its schema states a minimum it refuses below. Unlike the maximum, a
 * short prompt cannot be fixed by the platform without writing words for the
 * person, so a run whose final prompt is shorter is refused before anything is
 * reserved (the image routes and the workflow run). Only a value quoted from
 * the provider's schema is listed; a provider absent here has no minimum.
 */
export const MIN_IMAGE_PROMPT_CHARS_BY_PROVIDER: Record<string, number> = {
  "seedream-5-5": 5,     // docs.kie.ai/market/seedream/5-5-text-to-image ("5–5000 characters")
  "seedream-5-5-i2i": 5, // docs.kie.ai/market/seedream/5-5-image-to-image
}

/** The minimum prompt length for a provider ({@link MIN_IMAGE_PROMPT_CHARS_BY_PROVIDER}), 0 when it states none. */
export function getMinImagePromptChars(provider: string | undefined): number {
  return (provider && MIN_IMAGE_PROMPT_CHARS_BY_PROVIDER[provider]) || 0
}

/**
 * Video prompt/negative cap shared by routes + editor (MCP verbs already use
 * 8000). Providers allow far more (KIE seedance-2: 20k chars) — the old
 * per-route 2500 was a false-positive blocker for legitimate multi-shot
 * Seedance prompts.
 */
export const VIDEO_PROMPT_MAX = 8000

/**
 * Suno prompt / lyrics / content ceiling — the LARGEST any Suno version accepts
 * in custom mode (V6 family and V4.5+ / V5 / V5.5 = 5000). NOT the route
 * Zod bound — the routes bind at {@link SUNO_HARD_CEILING} and clamp to the
 * per-version cap via {@link getMaxSunoPromptChars} (3000 non-custom for every
 * version; in custom mode 3000 for V4/V3.5, 5000 for V4.5+/V5/V6) before the job
 * is built. This constant is shared with the editor `maxLength` / counter
 * (warn-don't-block at the per-version cap). `style` and `title` have their
 * own caps ({@link getMaxSunoStyleChars} / {@link SUNO_TITLE_MAX}).
 */
export const SUNO_TEXT_MAX = 5000

/**
 * Absolute ceiling for every Suno text field on the route Zod schemas
 * (`prompt`, `lyrics`, `fullLyrics`, `content`, `userPrompt`).
 *
 * WARN-DON'T-BLOCK. The per-version caps ({@link getMaxSunoPromptChars} /
 * {@link getMaxSunoStyleChars}) do the real work — the routes CLAMP to them
 * before building the job. The Zod bound only exists to stop abuse, so it must
 * stay generous: until 2026-09 the routes bounded these fields at
 * {@link SUNO_TEXT_MAX} (5000), which meant a programmatically-set prompt (an
 * agent, an app run, a FieldMapping) was hard-REJECTED with a 400 before the
 * clamp could trim it — three app-report rows on 2026-08-19..31.
 *
 * DISTINCT FROM {@link PROMPT_HARD_CEILING} on purpose: that one is an
 * image/video budget pinned to MAX_IMAGE/VIDEO_PROMPT_CHARS_BY_PROVIDER by its
 * own drift guard. Coupling them would let one modality's limits move the
 * other's. This one has a single invariant, enforced in
 * `__tests__/prompt-length-limits.test.ts`: it MUST stay >= every value
 * getMaxSunoPromptChars / getMaxSunoStyleChars can return.
 */
export const SUNO_HARD_CEILING = 30000

/**
 * Absolute ceiling for the `prompt` / `negativePrompt` fields on the image and
 * video routes' Zod schemas. The PER-MODEL limits below (and the editor warning)
 * do the real work; the routes stay generous so they never hard-reject a legit
 * long prompt — the assembler/payload truncates to the model cap as a graceful
 * safety net (warn-don't-block). 30000 = the largest verified per-model image/
 * video limit (seedance-2-5; seedance-2 / nano-banana-2 / gemini-omni sit at
 * 20000). Anything past this is abuse, not a real prompt.
 *
 * This MUST stay >= the largest entry in MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER /
 * MAX_IMAGE_PROMPT_CHARS_BY_PROVIDER — otherwise the route's Zod hard-rejects a
 * prompt the model itself would have accepted, which is exactly the
 * block-instead-of-warn behaviour this ceiling exists to avoid. A drift guard in
 * `__tests__/prompt-length-limits.test.ts` enforces that relationship.
 */
export const PROMPT_HARD_CEILING = 30000

/**
 * Ceiling for LLM TEXT-generation node inputs (the "Generate Text"/llm-chat node
 * + AI Writer + Generate Script `systemPrompt`/`userInput`/`prompt` fields).
 * Distinct from PROMPT_HARD_CEILING (an image/video PROMPT budget): these inputs
 * go straight into an LLM whose context is huge (Claude 200K / GPT 128K+ /
 * Gemini 1M tokens), so the old flat 10000 was a false blocker on pasting a
 * document to summarize or rewrite. 100000 chars (~25K input tokens) covers
 * long-form inputs while still bounding abuse; the OUTPUT stays capped by each
 * route's maxTokens.
 */
export const LLM_TEXT_INPUT_MAX = 100_000

/**
 * Ceiling for the `system` prompt of the structured-output routes
 * (`POST /v1/llm/structured` and `POST /v1/llm/structured/jobs`). A client
 * that has the model write in its own vocabulary sends that vocabulary as the
 * system prompt, and it grows with the client's catalogs (Nodaro Studio's
 * production format is close to 100,000 chars), so this is twice
 * {@link LLM_TEXT_INPUT_MAX}. The routes' `input`, and every other LLM text
 * field, stay at LLM_TEXT_INPUT_MAX. 200,000 chars is roughly 50,000 to
 * 100,000 tokens, and a body at both ceilings still fits the API's 1 MB
 * request limit.
 */
export const LLM_STRUCTURED_SYSTEM_MAX = 200_000

/** Kling 4.0's prompt limit, 8000 chars on both endpoints
 *  (docs.kie.ai/market/kling/v4-reference-to-video and /v4-keyframe-to-video). */
const KLING_4_PROMPT_MAX = 8000

/**
 * The characters a Kling 4 Extend run puts around the user's prompt on its
 * way to Kling 4.0: the continuation wrapper before it, and the opening-frame
 * sentence (after a blank line) that the reference endpoint adds for the
 * source's last frame. Held to the text the run really sends by
 * `backend/src/lib/__tests__/extend-recipe.test.ts`.
 */
const KLING_4_EXTEND_PROMPT_OVERHEAD = 131

/**
 * Per-provider maximum VIDEO prompt length (chars), VERIFIED against each model's
 * official docs.kie.ai schema (2026-06). Absent → {@link VIDEO_PROMPT_MAX} (8000)
 * default (used for models whose schema states NO limit: veo3 family, kling-3.0,
 * runway-aleph). Read via {@link getMaxVideoPromptChars}.
 *
 * Most video models cap WELL BELOW the old flat 8000 (kling 2.6 = 1000!), so the
 * 8000 route value was over-sending to nearly every provider. A few accept much
 * more (seedance-2 = 20000). Mode note: where a model's t2v and i2v schemas
 * differ, the SMALLER is used so neither mode over-sends (hailuo-2.3-pro: t2v
 * 1500 / i2v 5000 → 1500).
 */
export const MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER: Record<string, number> = {
  // Kling family — our `kling`→kling-2.6 (1000), `kling-turbo`→v2.5-turbo-pro (2500)
  "kling": 1000,
  "kling-turbo": 2500,
  "kling-master": 5000,
  // Kling 3 Omni — 1-3072 chars (docs.kie.ai/market/kling/v3-omni-image-to-video).
  "kling-3-omni": 3072,
  // higher than the 8000 default
  "seedance-2": 20000,
  "seedance-2-fast": 20000,
  "seedance-2-mini": 20000,
  "seedance-2-5-extend": 20000,
  // Seedance 2.5 Flash Extend: the sibling extend's ceiling, under Flash's own
  // 20480 with room for the recipe's wrapper and the reference directives.
  "seedance-2-5-flash-extend": 20000,
  // Seedance 2.6 Flash Extend: its sibling 2.5 Flash Extend's ceiling.
  "seedance-2-6-flash-extend": 20000,
  "seedance-2-0-extend": 20000,
  // Gemini Omni Flash 1.2 Extend (fal) — 20000 chars, the endpoint's own cap;
  // its prompt is sent as written, so the whole cap is the user's.
  "gemini-omni-flash-1-2-extend": 20000,
  // HappyWan Extend (and Prime): under HappyWan's own 20000, with room for
  // the recipe's wrapper ("Continue Video1 forward by N seconds: ").
  "happywan-extend": 19900,
  "happywan-prime-extend": 19900,
  // Muse Video 2.0 Extend: the routes' ceiling, as Muse Video 2.0's own; the
  // recipe's lead and close (about 70 characters: continue the same shot
  // without any cut, same framing, same camera) still fit under the model's 32000.
  "muse-video-2-extend": PROMPT_HARD_CEILING,
  // Seedance 2.5 raises the prompt ceiling to 30000
  // (docs.kie.ai/market/bytedance/seedance-2-5).
  "seedance-2-5": 30000,
  // Seedance 2.5 Flash — 20480 chars (docs.kie.ai/market/bytedance/seedance-2-5-flash).
  "seedance-2-5-flash": 20480,
  "gemini-omni-video": 20000,
  // Gemini Omni Flash 1.1 — same 20000-char prompt surface as the pro sibling
  // (docs.kie.ai/market/google/gemini-omni-flash-1-1).
  "gemini-omni-flash": 20000,
  // (docs.kie.ai/market/google/gemini-omni-flash-1-2).
  "gemini-omni-flash-1-2": 20000,
  // Wan 3.0 / 3.0 Prime — 20000 chars, excess truncated by the provider
  // (docs.kie.ai/market/wan/3-0-video and /3-0-video-prime).
  "wan-3": 20000,
  "wan-3-prime": 20000,
  // HappyWan / Prime — 20000 chars (docs.kie.ai/market/happywan/video and /video-prime).
  "happywan": 20000,
  "happywan-prime": 20000,
  // Vidu Q4 — 20000 chars on both endpoints
  // (docs.kie.ai/market/vidu-q4/image-to-video and /reference-to-video).
  "vidu-q4": 20000,
  // Kling 4.0 — 8000 chars on both endpoints
  // (docs.kie.ai/market/kling/v4-reference-to-video and /v4-keyframe-to-video).
  "kling-4": KLING_4_PROMPT_MAX,
  "kling-4-keyframes": KLING_4_PROMPT_MAX,
  // Kling 4 Extend generates on Kling 4.0's reference endpoint, its user's
  // prompt wrapped: the room the wrapping takes is left out, so a prompt at
  // the cap (its "Avoid: …" clause last) reaches Kling 4.0 whole.
  "kling-4-extend": KLING_4_PROMPT_MAX - KLING_4_EXTEND_PROMPT_OVERHEAD,
  // Kling 4.0 Flash — 8000 chars on both endpoints
  // (docs.kie.ai/market/kling/v4-flash-reference-to-video and /v4-flash-keyframe-to-video).
  // Kling 4.5 Preview — 30000 chars on its text and frame requests. A run with
  // reference pictures is cut to KLING_45_PREVIEW_REFERENCE_PROMPT_MAX at its send.
  "kling-4-5-preview": 30000,
  "kling-4-flash": 8000,
  // PixVerse V6 Max — 1-5000 chars on both endpoints
  // (docs.kie.ai/market/pixverse/v6-max-text-to-video and /v6-max-image-to-video).
  "pixverse-v6-max": 5000,
  "pixverse-v7": 20000,
  // LTX 2.5 — 1-5000 chars on every endpoint (docs.kie.ai/market/ltx/2-5-*).
  "ltx-2.5-fast": 5000,
  "ltx-2.5-pro": 5000,
  // MAGI-2 — 1-15000 chars on every task model (docs.kie.ai MAGI-2 pages).
  "magi-2": 15000,
  // Muse Video 2.0 — KIE takes 1-32000 chars (docs.kie.ai/market/muse/video-2-0);
  // the routes stop at PROMPT_HARD_CEILING, so that is its cap here. The
  // builder keeps KIE's limit for the body, where the start-frame line fits.
  "muse-video-2": PROMPT_HARD_CEILING,
  // PixVerse V6 Extend — 3-5000 chars (docs.kie.ai/market/pixverse/extend);
  // its prompt is sent as written, so the whole cap is the user's.
  "pixverse-v6-extend": 5000,
  "bytedance-lite": 10000,
  "bytedance-pro": 10000,
  "bytedance-pro-fast": 10000,
  // MiniMax Hailuo 3 — 1-7000 chars, uniform across t2v/i2v/r2v
  // (docs.kie.ai/market/minimax-h3).
  "minimax-h3": 7000,
  // lower than the 8000 default
  "minimax": 1500,
  "hailuo-standard": 1500,
  "hailuo-2.3-pro": 1500, // t2v 1500 / i2v 5000 → smaller, safe for both modes
  "hailuo-2.3": 5000,
  "wan": 5000,
  "wan-i2v": 5000,
  "wan-turbo": 5000,
  "wan-flash": 1500,
  "wan-videoedit": 5000,
  "wan-2.7-i2v": 5000,
  "wan-2.7-t2v": 5000,
  "grok-i2v": 5000,
  "grok-imagine-video-1.5": 4096,
  "happyhorse": 5000,
  "happyhorse-i2v": 5000,
  "happyhorse-ref2v": 5000,
  "happyhorse-edit": 5000,
  "runway-kie": 1800,
  "longcat-avatar-1-6": 2000,
  // OmniHuman 2.0 (lip-sync) — "Up to 300 characters" (maxLength 300 in KIE's
  // omnihuman-2-0 schema, read 2026-11-11). Cut to it before the request.
  "omnihuman-2-0": 300,
  // NB: `wan-2.7` / `wan-2.7-pro` are IMAGE models (see the image registry), not
  //   video. The motion-transfer route's prompt is capped at the motion-control
  //   limit (2500) inside the route itself — its provider values are the shared
  // `kling` (→1000 here, safely tighter) / `kling-3.0` ids, not a "motion-*" id.
  // UNVERIFIED (schema states no limit) → 8000 default: veo3_lite
  //   kling-3.0, runway-aleph.
}

/**
 * Models whose runs that send frames TOGETHER with reference images are renders
 * apart from their others (`sendsFramesWithReferences`), and take their prompt
 * otherwise: up to {@link VIDEO_PROMPT_MAX} characters, and a negative prompt in
 * a field of its own.
 */
export const FRAMES_WITH_REFERENCES_APART_PROVIDERS: ReadonlySet<string> = new Set(["kling-3-omni"])

/** Whether a run of `provider` is one of those: `framesWithReferences` says that it sends both. */
function isApartRun(provider: string | undefined, framesWithReferences: boolean): boolean {
  return framesWithReferences && provider !== undefined && FRAMES_WITH_REFERENCES_APART_PROVIDERS.has(provider)
}

/**
 * The prompt length of a Kling 4.5 Preview run with reference pictures
 * (docs.kie.ai/market/kling/v4-5-preview-reference-to-video: 1-20000), shorter
 * than the model's text and frame requests take (30000, the model's cap
 * above). The reference request's builder cuts a longer prompt to it, the
 * sentence that names a wired frame kept (decided 2026-12-27).
 */
export const KLING_45_PREVIEW_REFERENCE_PROMPT_MAX = 20000

/**
 * The handle a Character, Location, Object or Creature is wired into: the
 * run attaches each one's picture as a reference picture, after the pictures
 * on the reference handles.
 */
export const VIDEO_ASSETS_HANDLE = "assets"

/**
 * How many wires bring a video run of `provider` its reference pictures: the
 * wires on its reference-image handles, and each Character, Location, Object
 * or Creature on its Assets handle (a picture each: what both engines'
 * input resolvers attach to the request). An asset adds none on a model that
 * takes no reference picture, nor on a `keyframes` model, whose image
 * references are its in-between frames.
 *
 * The ONE count every reader that must agree with the run takes: the
 * workflow estimate of a routed model, and the editor's levers and prompt
 * counter. A reader that counts only the reference handles prices and offers
 * a run with a wired Character as if it sent no picture.
 *
 * `nodes`: the graph's nodes, where the caller has them (the estimate, the
 * panel, the quick strip and the editor's run do). An asset then counts only
 * when it carries a picture (`wiredAssetCarriesPicture`): one with none yet
 * attaches nothing to the run, so counting it would estimate and offer a
 * reference run that is not sent. Without `nodes` every Assets wire counts.
 *
 * `runMakes`: the ids of the nodes the run executes, where the caller knows
 * them (a workflow estimate). An asset among them is made by the run before
 * the video, so it carries a picture by then and counts.
 */
export function countVideoReferencePictureWires(
  provider: string | undefined,
  edges: ReadonlyArray<RefModalityEdge & { readonly source?: string | null }> | null | undefined,
  nodeId: string | undefined,
  nodes?: ReadonlyArray<{ readonly id?: string; readonly data?: unknown }> | null,
  runMakes?: ReadonlySet<string>,
): number {
  if (!nodeId || !edges) return 0
  const onHandles = countRefModalityEdges(edges, nodeId, "image")
  const features = provider ? MODEL_CATALOG[provider]?.features : undefined
  if (!features?.includes("reference-image") || features.includes("keyframes")) return onHandles
  const assets = edges.filter((e) => e.target === nodeId && e.targetHandle === VIDEO_ASSETS_HANDLE)
  if (!nodes) return onHandles + assets.length
  const dataById = new Map(nodes.map((n) => [n.id, n.data] as const))
  return onHandles + assets.filter((e) => typeof e.source === "string" && dataById.has(e.source) && (runMakes?.has(e.source) === true || wiredAssetCarriesPicture(dataById.get(e.source)))).length
}

/**
 * Whether an asset node (Character, Location, Object, Creature) carries a
 * picture a video run can attach: the image its card shows
 * (`entityImageUrl`), or one of the fields the run's own asset step reads.
 */
export function wiredAssetCarriesPicture(data: unknown): boolean {
  if (entityImageUrl(data)) return true
  const d = (data ?? {}) as Readonly<Record<string, unknown>>
  return ["sourceImageUrl", "generatedImageUrl", "url", "referenceImageUrl"].some((f) => typeof d[f] === "string" && d[f] !== "")
}

/**
 * The prompt length a run of `provider` sends, with `referenceImages`
 * reference pictures (frames not counted): the model's cap
 * ({@link getMaxVideoPromptChars}), or the shorter one of a Kling 4.5 Preview
 * run with pictures. The editor's counter reads it, so what it shows as the
 * limit is the limit of the run that will be sent. `framesWithReferences`: as
 * in {@link getMaxVideoPromptChars}.
 */
export function getMaxVideoPromptCharsForRun(provider: string | undefined, referenceImages: number, framesWithReferences = false): number {
  const max = getMaxVideoPromptChars(provider, framesWithReferences)
  return provider === "kling-4-5-preview" && referenceImages > 0 ? Math.min(max, KLING_45_PREVIEW_REFERENCE_PROMPT_MAX) : max
}

/** Max video-prompt length (chars) for a provider: verified override, else
 *  {@link VIDEO_PROMPT_MAX}. Shared by the video routes/payload truncation and
 *  the editor over-limit warning. `framesWithReferences`: the run sends its
 *  frames together with reference images (`requestSendsFramesWithReferences`),
 *  which moves the limit of a model in
 *  {@link FRAMES_WITH_REFERENCES_APART_PROVIDERS} only. */
export function getMaxVideoPromptChars(provider: string | undefined, framesWithReferences = false): number {
  if (isApartRun(provider, framesWithReferences)) return VIDEO_PROMPT_MAX
  return (provider && MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER[provider]) || VIDEO_PROMPT_MAX
}

/** Default negative-prompt cap when a provider has no specific verified limit. */
export const NEGATIVE_PROMPT_MAX = 5000

/**
 * Per-provider native `negative_prompt` cap (chars), VERIFIED from docs.kie.ai.
 * Only matters for providers that send the negative as a NATIVE param
 * ({@link NATIVE_NEGATIVE_PROMPT_MODELS} / {@link NATIVE_NEGATIVE_VIDEO_PROVIDERS});
 * everywhere else the negative is folded into the prompt as `Avoid: …` and rides
 * the prompt cap. Absent → {@link NEGATIVE_PROMPT_MAX}.
 */
export const MAX_NEGATIVE_PROMPT_CHARS_BY_PROVIDER: Record<string, number> = {
  // image
  "imagen4": 5000, "imagen4-fast": 5000, "imagen4-ultra": 5000,
  "ideogram-v3": 500, "ideogram-remix": 5000,
  "qwen": 500, "qwen-i2i": 500, "qwen-edit": 500,
  // video (native-negative families)
  "kling-master": 500,
  "kling-turbo": 500,      // i2v 500 / t2v 2500 → smaller, safe for both modes
  "wan-2.7-i2v": 500, "wan-2.7-t2v": 500, "wan-videoedit": 500,
}

/** Max native negative-prompt length (chars) for a provider. */
export function getMaxNegativePromptChars(provider: string | undefined): number {
  return (provider && MAX_NEGATIVE_PROMPT_CHARS_BY_PROVIDER[provider]) || NEGATIVE_PROMPT_MAX
}

/** What {@link getMaxTtsChars} answers for an id with no entry of its own: the legacy `elevenlabs` alias (which runs as turbo — pass `canonicalTtsProvider(id)` to get that model's cap), a missing id and an unknown id. */
export const TTS_TEXT_MAX = 5000

/**
 * Per-model Text-to-Speech character cap (PER REQUEST). DERIVED from each
 * speech model's capability sheet (`tts.maxChars` in `MODEL_CATALOG`) — set the
 * cap there, never here. Absent → {@link TTS_TEXT_MAX}.
 */
export const MAX_TTS_CHARS_BY_PROVIDER: Record<string, number> = Object.fromEntries(
  Object.values(MODEL_CATALOG)
    .filter((m) => m.tts !== undefined)
    .map((m) => [m.id, m.tts!.maxChars]),
)

/**
 * Max TTS text length (chars) for a provider: verified override, else
 * {@link TTS_TEXT_MAX}. The legacy `elevenlabs` alias has no entry of its own
 * (callers that mean the model it runs as pass `canonicalTtsProvider(id)`), and
 * an id named like an inherited object member (`constructor`) is just unknown.
 */
export function getMaxTtsChars(provider: string | undefined): number {
  const cap = provider && Object.hasOwn(MAX_TTS_CHARS_BY_PROVIDER, provider) ? MAX_TTS_CHARS_BY_PROVIDER[provider] : undefined
  return cap || TTS_TEXT_MAX
}

/**
 * Suno per-version field caps (from docs.kie.ai/suno-api/generate-music). The
 * original flat 3000 cap was simultaneously too low for V4.5+/V5 prompts
 * (5000) and too high for `style` (1000) and `title` (80). ({@link
 * SUNO_TEXT_MAX} is 5000 today — the largest per-version prompt cap; the
 * route Zod bound is {@link SUNO_HARD_CEILING}.)
 *   - prompt / lyrics: 3000 in non-custom mode (all versions); in custom mode
 *     3000 for V4/V3.5 and 5000 for V4.5 / V4.5PLUS / V4.5ALL / V5 / V5.5 and
 *     the V6 and V6.1 families.
 *   - style: 200 for V4/V3.5, 1000 for V4.5+ and V6.
 *   - title: 80 (all versions; the extend docs quote 100 for V6 — we keep the
 *     stricter generate cap so one value is right everywhere).
 */
export const SUNO_TITLE_MAX = 80

/**
 * Max Suno `prompt` (= lyrics in custom mode) length for a model version.
 *
 * NON-CUSTOM WAS 500 UNTIL 2026-08-19 — six times under the provider's
 * documented 3000, and the route TRUNCATES to this number instead of
 * rejecting, so everything past it vanished without a trace. Field evidence:
 * a 950-character recast score brief (instruments, vocal, the source's own
 * scat syllables, the arrangement's arc) reached Suno as exactly 500
 * characters, cut mid-word.
 */
export function getMaxSunoPromptChars(model: string | undefined, customMode: boolean): number {
  if (!customMode) return 3000
  return model === "V4" || model === "V3_5" ? 3000 : 5000
}

/** Max Suno `style` length for a model version. */
export function getMaxSunoStyleChars(model: string | undefined): number {
  return model === "V4" || model === "V3_5" ? 200 : 1000
}

// Models that accept negative_prompt as a native API parameter.
// All other models get negative prompt appended to the prompt text as "Avoid: ...".
export const NATIVE_NEGATIVE_PROMPT_MODELS = new Set([
  "imagen4", "imagen4-fast", "imagen4-ultra",
  "ideogram-remix", "ideogram-v3",
  "qwen", "qwen-edit",
])

/**
 * Video providers that accept `negative_prompt` natively in their KIE.ai
 * request payload. Everywhere else, the helper below appends `Avoid: <text>`
 * to the prompt instead so the negative intent still reaches the model.
 *
 * Sourced from inline comments in `backend/src/providers/kie/video.ts`
 * (Kling family + Wan family) plus the wan-s2v speech-to-video flow.
 *
 * NOT included (KIE will silently drop the param):
 *   minimax / hailuo-* family, veo3.* family, sora2 / sora2-pro,
 *   bytedance-* family, grok / grok-i2v, seedance-* family,
 *   happyhorse-*, ltx-* family, runway-kie, kling-3-omni (its schemas have no
 *   negative prompt and take no unknown field), wan-animate-move/replace
 *   (Wan Animate is a separate model from regular Wan and doesn't take
 *    negative_prompt — verified against KIE docs 2026-05-28).
 */
export const NATIVE_NEGATIVE_VIDEO_PROVIDERS = new Set<string>([
  // Kling family
  "kling", "kling-turbo", "kling-master", "kling-3.0",
  // Wan family (regular Wan, NOT wan-animate)
  "wan", "wan-flash", "wan-videoedit",
  "wan-i2v", "wan-turbo",
  "wan-2.7-i2v", "wan-2.7-t2v",
  // Wan speech-to-video
  "wan-s2v",
])

/** Whether a run of `provider` sends its negative prompt in a field of its own ({@link NATIVE_NEGATIVE_VIDEO_PROVIDERS}); `framesWithReferences` as in {@link getMaxVideoPromptChars}. */
export function takesNativeVideoNegative(provider: string, framesWithReferences = false): boolean {
  return NATIVE_NEGATIVE_VIDEO_PROVIDERS.has(provider) || isApartRun(provider, framesWithReferences)
}

/**
 * The `[style]` section header, verbatim. A composed prompt that ends with that
 * section has NO terminator (`@nodaro/prompts`' `prompt-style-section.ts` owns
 * the shape and the reasoning), so a `"\n"`-joined `Avoid:` would read as one
 * more look clause under its header. Duplicated rather than imported because
 * `@nodaro/prompts` depends on THIS package and never the reverse; the two are
 * pinned together behaviourally by that package's
 * `__tests__/style-section-boundary.test.ts`, which runs the real composer
 * through this clamp.
 */
const STYLE_SECTION_HEADER_LINE = "[style]:\n"

/**
 * The `Avoid: …` suffix `applyVideoNegativePrompt` folds into a prompt, with the
 * separator the base prompt calls for: a blank line when the base ends INSIDE an
 * unterminated `[style]` section, a single newline otherwise.
 *
 * `base` omitted = the WIDEST form, which is what a caller reserving room before
 * the prompt exists must budget for (`effectiveVideoPromptCeiling`).
 */
export function videoNegativeSuffix(negativePrompt: string, base?: string): string {
  const gapAt = base?.lastIndexOf("\n\n") ?? -1
  const lastBlock = base === undefined ? undefined : (gapAt >= 0 ? base.slice(gapAt + 2) : base)
  const separator = lastBlock === undefined || lastBlock.startsWith(STYLE_SECTION_HEADER_LINE)
    ? "\n\n"
    : "\n"
  return `${separator}Avoid: ${negativePrompt}`
}

/**
 * Apply the negative prompt to a video-provider request.
 *
 * If the provider natively accepts `negative_prompt` (Kling / Wan families),
 * the helper returns the original prompt and the trimmed negative as
 * `nativeNegativePrompt` — the caller should forward it as the API's
 * dedicated field.
 *
 * Otherwise, the helper appends `Avoid: <negativePrompt>` to the prompt
 * (consistent with `buildImagePrompt` in `prompt-builder.ts`) so the model
 * still sees the negative intent, and returns `nativeNegativePrompt = undefined`.
 * The line is separated by {@link videoNegativeSuffix}, which closes an open
 * `[style]` section with a blank line rather than reading as a look clause.
 *
 * Empty / missing negative is a no-op. `framesWithReferences`: as in
 * {@link getMaxVideoPromptChars}.
 *
 * Naming mirrors the established image-side pattern. Keep the wording
 * identical to `prompt-builder.ts` ("Avoid: ...") so users moving between
 * image and video nodes see consistent behavior.
 */
export function applyVideoNegativePrompt(
  prompt: string | undefined,
  negativePrompt: string | undefined,
  provider: string,
  framesWithReferences = false,
): { prompt: string | undefined; nativeNegativePrompt: string | undefined } {
  // This is the universal "finalize the video prompt for the provider" chokepoint
  // (every KIE video method, the extend route, the orchestrator, and the editor
  // preview route through it). So it ALSO clamps to the model's verified caps —
  // a graceful safety net (the editor warns the user first; warn-don't-block).
  // Under-cap prompts (the common case) pass through byte-identical.
  const promptMax = getMaxVideoPromptChars(provider, framesWithReferences)
  const clamp = (p: string | undefined): string | undefined =>
    p != null && p.length > promptMax ? p.slice(0, promptMax) : p

  const neg = negativePrompt?.trim()
  if (!neg) return { prompt: clamp(prompt), nativeNegativePrompt: undefined }
  // A model that takes no negative prompt, folded or not (catalog
  // `noNegativePrompt`, LTX 2.5): the negative is dropped, never sent.
  if (MODEL_CATALOG[provider]?.noNegativePrompt === true) return { prompt: clamp(prompt), nativeNegativePrompt: undefined }
  if (takesNativeVideoNegative(provider, framesWithReferences)) {
    // Native negative rides its own param → clamp each independently.
    return { prompt: clamp(prompt), nativeNegativePrompt: neg.slice(0, getMaxNegativePromptChars(provider)) }
  }
  // Non-native: fold the negative into the prompt as "Avoid: …". Reserve room for
  // the suffix so a long base prompt can't sever the negative (mirror the image
  // assembler), then clamp the whole to the model cap.
  const base = prompt && prompt.trim().length > 0 ? prompt : ""
  if (!base) return { prompt: `Avoid: ${neg}`.slice(0, promptMax), nativeNegativePrompt: undefined }
  // The separator is decided on the WHOLE base: the clamp below can only cut the
  // tail, and a cut either leaves the `[style]` section behind or lands inside
  // it, so the suffix never needs to grow after the reservation.
  const avoid = videoNegativeSuffix(neg, base)
  const room = Math.max(0, promptMax - avoid.length)
  const injected = `${base.slice(0, room)}${avoid}`.slice(0, promptMax)
  return { prompt: injected, nativeNegativePrompt: undefined }
}

// Image providers that natively use reference images in their API.
// Used by `buildImagePrompt` to filter referenceImageUrls before sending,
// and by the frontend to warn when the user has `{image:N:label}` tokens
// in a prompt for a provider that would silently ignore them.
//
// Verified against backend/src/providers/kie/models.ts (inputType +
// imageParam) and the i2i flow in backend/src/providers/kie/image.ts.
//
// Image providers that natively use reference images in their API.
//
// Two categories included:
//  1. Direct ref support: nano-banana family (multi-ref T2I) + flux-kontext
//     (single image edit) + all i2i/edit variants.
//  2. Auto-switched: T2I models that have an i2i sibling — when the user
//     attaches refs to one of these in a generate-image node, the backend
//     route silently routes to the i2i sibling. See `T2I_TO_I2I_VARIANT`.
//     User-facing benefit: pick GPT Image / Grok / Qwen / Seedream / Flux at
//     the dropdown, attach refs, and they "just work".
//
// Excluded (no ref support and no i2i sibling — refs would be useless):
//   imagen4, imagen4-fast, imagen4-ultra, ideogram-v3, z-image
export const MODELS_WITH_REFERENCE_IMAGE_SUPPORT = new Set([
  // Multi-reference text-to-image
  "nano-banana",
  "nano-banana-pro",
  "nano-banana-2",
  "nano-banana-2-lite",
  "nano-banana-2-1",
  "nano-banana-3",
  // T2I providers that auto-route to their i2i sibling when refs are attached
  "gpt-image",
  "gpt-image-2",
  "gpt-image-2-5-flare",
  "gpt-image-2-5-sunburst",
  "gpt-image-2-6-flare",
  "gpt-image-2-6-sunburst",
  "gpt-image-2-6-economy",
  "grok",
  "grok-2",
  "qwen",
  "seedream",
  "seedream-5-lite",
  "seedream-5-pro",
  "seedream-5-flash",
  "muse-image-2",
  "minimax-h3-image",
  "seedream-5-5",
  "kling-image-4",
  "flux",
  "flux-flex",
  "flux-3-klein",
  "ideogram-4-6-dev",
  // Image editing / image-to-image (reference = source image)
  "nano-banana-edit",
  "gpt-image-i2i",
  "gpt-image-2-i2i",
  "gpt-image-2-5-flare-i2i",
  "gpt-image-2-5-sunburst-i2i",
  "gpt-image-2-6-flare-i2i",
  "gpt-image-2-6-sunburst-i2i",
  "gpt-image-2-6-economy-i2i",
  "grok-2-i2i",
  "flux-i2i",
  "flux-pro-i2i",
  "flux-kontext",
  "flux-kontext-max",
  "ideogram-edit",
  "ideogram-remix",
  "qwen-i2i",
  "qwen-edit",
  "seedream-edit",
  "seedream-5-lite-i2i",
  "seedream-5-pro-i2i",
  "seedream-5-flash-i2i",
  "muse-image-2-i2i",
  "minimax-h3-image-i2i",
  "seedream-5-5-i2i",
  "kling-image-4-i2i",
  "flux-3-klein-i2i",
  "ideogram-4-6-dev-i2i",
  "grok-i2i",
  // Upscale / background ops (source acts as the reference)
  "recraft-remove-bg",
  "recraft-upscale",
  "topaz-image-upscale",
  "nodaro-image-upscale",
  "nano-banana-3-upscale",
  // Wan 2.7 — accepts up to 9 optional ref images via input_urls (pure T2I when omitted)
  "wan-2.7",
  // Replicate "Open" (uncensored) image models
  "flux-2-klein",
  "kontext-multi",
  "flux-2-pro",
  "flux-2-max",
])

/**
 * T2I provider → i2i sibling. When a generate-image node carries reference
 * images and the chosen provider is in this map, the backend route
 * transparently routes to the i2i variant so the refs are actually used.
 *
 * The user keeps seeing the T2I name in the UI; the warning component shows
 * an info hint that the i2i variant is being used under the hood.
 */
export const T2I_TO_I2I_VARIANT: Record<string, string> = {
  "gpt-image": "gpt-image-i2i",
  "gpt-image-2": "gpt-image-2-i2i",
  "gpt-image-2-5-flare": "gpt-image-2-5-flare-i2i",
  "gpt-image-2-5-sunburst": "gpt-image-2-5-sunburst-i2i",
  "gpt-image-2-6-flare": "gpt-image-2-6-flare-i2i",
  "gpt-image-2-6-sunburst": "gpt-image-2-6-sunburst-i2i",
  "gpt-image-2-6-economy": "gpt-image-2-6-economy-i2i",
  "grok": "grok-i2i",
  // grok-2's t2i takes NO image input; its "i2i" is the segment-map(image_url)
  // → image-edit(task_id) chain in the KIE provider (single reference).
  "grok-2": "grok-2-i2i",
  "qwen": "qwen-i2i",
  "seedream": "seedream-edit",
  "seedream-5-lite": "seedream-5-lite-i2i",
  "seedream-5-pro": "seedream-5-pro-i2i",
  "seedream-5-flash": "seedream-5-flash-i2i",
  // MiniMax H3 Image: its text-to-image endpoint takes no image at all.
  "minimax-h3-image": "minimax-h3-image-i2i",
  // Seedream 5.5's text-to-image endpoint takes no image at all: its edit
  // endpoint is the only one that reads them (the provider swaps too).
  "seedream-5-5": "seedream-5-5-i2i",
  // Kling Image 4.0: one endpoint for both ids; the edit id is the one priced
  // per input item, so a run with images runs (and is priced) on it.
  "kling-image-4": "kling-image-4-i2i",
  "flux": "flux-pro-i2i",
  "flux-flex": "flux-i2i",
  // FLUX 3 Klein's text-to-image endpoint takes no image at all: its edit
  // endpoint reads them (the provider swaps too).
  "flux-3-klein": "flux-3-klein-i2i",
  // Ideogram 4.6 Dev's text-to-image endpoint takes no image either: its edit
  // endpoint edits the first and reads up to 4 more (the provider swaps too).
  "ideogram-4-6-dev": "ideogram-4-6-dev-i2i",
}

/**
 * Maximum number of reference images each provider accepts.
 * Sourced from the corresponding KIE.ai endpoint's documented input array
 * size, or from the model's natural input shape (single-source i2i = 1).
 *
 * Providers absent from this map default to `DEFAULT_REF_IMAGE_MAX` (4).
 * Providers absent from `MODELS_WITH_REFERENCE_IMAGE_SUPPORT` ignore
 * reference images entirely regardless of this value.
 */
export const REF_IMAGE_MAX_LIMITS: Record<string, number> = {
  // Multi-reference T2I (Nano Banana family is the only T2I family that
  // actually accepts ref URLs via the KIE wrapper's `image_input` param).
  "nano-banana": 8,
  "nano-banana-pro": 8,
  "nano-banana-2": 4,
  "nano-banana-2-lite": 10,
  "nano-banana-2-1": 10,
  // 14 input images (docs.kie.ai/market/google/nano-banana-3).
  "nano-banana-3": 14,
  "wan-2.7": 9,
  // grok-2 reference chain consumes exactly one image (segment-map input).
  "grok-2-i2i": 1,
  // Image-to-image (multi-source array)
  "nano-banana-edit": 8,
  "gpt-image-i2i": 16,
  "gpt-image-2-i2i": 16,
  "gpt-image-2-5-flare-i2i": 16,
  "gpt-image-2-5-sunburst-i2i": 16,
  "gpt-image-2-6-flare-i2i": 16,
  "gpt-image-2-6-sunburst-i2i": 16,
  "gpt-image-2-6-economy-i2i": 16,
  "flux-i2i": 4,
  "flux-pro-i2i": 4,
  "seedream-edit": 16,
  "seedream-5-lite-i2i": 16,
  "seedream-5-pro-i2i": 16,
  // Flash takes at most 10 `image_urls` (docs.kie.ai/market/seedream/5-flash-image-to-image) — not the family's 16.
  "seedream-5-flash-i2i": 10,
  // Muse Image 2 (served only by a route): up to 10 images, on its text id and its edit.
  "muse-image-2": 10,
  "muse-image-2-i2i": 10,
  // 1 to 16 `image_urls` (docs.kie.ai/market/minimax-h3/image-edit).
  "minimax-h3-image-i2i": 16,
  // Seedream 5.5 takes 1–10 `image_urls` (docs.kie.ai/market/seedream/5-5-image-to-image).
  "seedream-5-5-i2i": 10,
  // Kling Image 4.0 takes up to 10 `image_urls` and `elements` together (docs.kie.ai/market/kling-4-0/image).
  "kling-image-4-i2i": 10,
  // FLUX 3 Klein's edit takes 1–10 `image_urls` (docs.kie.ai/market/flux3/klein-edit-image).
  "flux-3-klein-i2i": 10,
  // Ideogram 4.6 Dev's edit takes one `image_url` and 0 to 4
  // `reference_image_urls` (docs.kie.ai/market/ideogram/v4-6-dev-edit): 5 in all.
  "ideogram-4-6-dev-i2i": 5,
  // Single-source i2i (one input image)
  "flux-kontext": 1,
  "flux-kontext-max": 1,
  "ideogram-edit": 1,
  "ideogram-remix": 1,
  "qwen-i2i": 1,
  "qwen-edit": 1,
  "grok-i2i": 1,
  "recraft-remove-bg": 1,
  "recraft-upscale": 1,
  "topaz-image-upscale": 1,
  "nodaro-image-upscale": 1,
  "nano-banana-3-upscale": 1,
  // Replicate Open models — Klein takes an optional single ref; Kontext Multi
  // (multi-image-kontext-pro) is a two-image combiner (input_image_1/2 only);
  // Flux 2 Pro up to 4; Max up to 8.
  "flux-2-klein": 1,
  "kontext-multi": 2,
  "flux-2-pro": 4,
  "flux-2-max": 8,
}

export const DEFAULT_REF_IMAGE_MAX = 4

/**
 * Maximum reference images the UI should advertise for an IMAGE model — the
 * scalar image analogue of the video side's `videoReferenceLimits` (images have
 * a single reference kind, so a scalar suffices). Studio's Framing picker reads
 * this for its "References" chip; the editor's reference-handle popover reads it
 * too (via `getHandleConnectionLimit`).
 *
 * Returns 0 when the model accepts no reference images at all (so callers can
 * hide the chip / disable the handle), else the per-model cap from
 * {@link REF_IMAGE_MAX_LIMITS} (fallback {@link DEFAULT_REF_IMAGE_MAX}).
 * Therefore `imageReferenceLimit(p) > 0` is an exact "supports references" gate.
 *
 * Two behaviors keep the count matching what a user actually gets:
 *   1. T2I → i2i resolution. Pickers list text-to-image ids (grok, gpt-image-2,
 *      seedream-5-lite, flux, …). When references are attached the generate-image
 *      route silently routes to the i2i sibling ({@link T2I_TO_I2I_VARIANT}) —
 *      the endpoint that actually consumes refs — so the advertised cap is the
 *      SIBLING's (grok→grok-i2i = 1, gpt-image-2→gpt-image-2-i2i = 16), never the
 *      t2i id's absent default. Mirrors the swap `resolveNormalizedImageGen`
 *      makes for the route and the workflow run alike.
 *   2. {@link REF_IMAGE_MAX_LIMITS} is the PRODUCT/UI cap, which may be
 *      intentionally TIGHTER than the raw provider schema (e.g. flux-2-pro = 4
 *      here though the BFL schema accepts 8; flux-2-klein = 1 though the array
 *      slices at 5). The user-facing count must reflect the product cap, so the
 *      reader reads this map verbatim — do NOT "fix" these to the schema maxima.
 */
export function imageReferenceLimit(provider: string | undefined): number {
  if (!provider || !MODELS_WITH_REFERENCE_IMAGE_SUPPORT.has(provider)) return 0
  const effective = T2I_TO_I2I_VARIANT[provider] ?? provider
  return REF_IMAGE_MAX_LIMITS[effective] ?? DEFAULT_REF_IMAGE_MAX
}

/** The most input images one request may carry, on a model with no row below. */
export const DEFAULT_REQUEST_IMAGE_LIMIT = 14

/**
 * Models whose request may carry a different number of input images than
 * {@link DEFAULT_REQUEST_IMAGE_LIMIT}. Separate from
 * {@link REF_IMAGE_MAX_LIMITS}, the cap the canvas and the assembler honour: the
 * routes have their own ceiling, and it moves per model only here. GPT Image
 * 2.6 takes more; a model whose provider takes fewer (Seedream 5.5 and FLUX 3
 * Klein: 10) is held to its own, so a request is refused before it is
 * reserved instead of failing at the provider.
 *
 * A row here is also what makes a request over the limit refused rather than
 * trimmed ({@link hasOwnRequestImageLimit}, decided 2026-11-14): the routes,
 * MCP and the editor's Run send every image such a request names, and the
 * route says how many to remove. A workflow run on such a model still sends
 * its first images up to the limit, unless its catalog entry also refuses
 * there ({@link refusesImagesOverLimit}).
 */
const REQUEST_IMAGE_LIMITS: Record<string, number> = {
  "gpt-image-2-6-flare-i2i": 16,
  "gpt-image-2-6-sunburst-i2i": 16,
  "minimax-h3-image-i2i": 16,
  "seedream-5-5-i2i": 10,
  "kling-image-4-i2i": 10,
  "flux-3-klein-i2i": 10,
  // The image it edits and up to 4 references.
  "ideogram-4-6-dev-i2i": 5,
  // 14 input images in all, a source or base image counted (one image_input list).
  "nano-banana-3": 14,
}

/** The largest per-model limit: the outer bound of the routes' array schemas. */
export const MAX_REQUEST_IMAGE_LIMIT = Math.max(DEFAULT_REQUEST_IMAGE_LIMIT, ...Object.values(REQUEST_IMAGE_LIMITS))

/**
 * The most input images one request may carry for `provider` (a text-to-image
 * id reads its edit sibling's row, the model that consumes them). `masked`:
 * the request sends an inpainting mask as the model's own (an edit with a
 * mask on a model of {@link I2I_MASK_SUPPORT}); a model whose catalog entry
 * takes fewer images then (`maskedEdit.maxInputImages`: Nano Banana 3, 13
 * against 14) is held to that.
 */
export function requestImageLimit(provider: string | undefined, opts: { readonly masked?: boolean } = {}): number {
  const effective = provider ? (T2I_TO_I2I_VARIANT[provider] ?? provider) : undefined
  const limit = (effective !== undefined ? REQUEST_IMAGE_LIMITS[effective] : undefined) ?? DEFAULT_REQUEST_IMAGE_LIMIT
  const withMask = opts.masked === true && effective !== undefined ? MODEL_CATALOG[effective]?.maskedEdit?.maxInputImages : undefined
  return withMask !== undefined ? Math.min(limit, withMask) : limit
}

/**
 * True for a model with a request image limit of its own: a row in the table
 * above, read through a text-to-image id's edit sibling as
 * {@link requestImageLimit} reads it (GPT Image 2.6 Flare and Sunburst,
 * MiniMax H3 Image, Seedream 5.5, FLUX 3 Klein). False for a model held to
 * {@link DEFAULT_REQUEST_IMAGE_LIMIT}.
 */
export function hasOwnRequestImageLimit(provider: string | undefined): boolean {
  if (provider === undefined) return false
  return Object.hasOwn(REQUEST_IMAGE_LIMITS, T2I_TO_I2I_VARIANT[provider] ?? provider)
}

/**
 * True for a model that refuses a WORKFLOW run sending more input images than
 * {@link requestImageLimit} allows, the source or base image counted, instead
 * of having some left out (its catalog entry's `refusesImagesOverLimit`:
 * FLUX 3 Klein). A request is refused on more models
 * ({@link refusesImagesOverLimitOn}). The prompt assembler never trims such a
 * model's references, so every place that refuses counts the images the run
 * would really send. False for every other model, whose workflow runs still
 * trim structured references to its reference limit
 * ({@link imageReferenceLimit}).
 */
export function refusesImagesOverLimit(provider: string | undefined): boolean {
  return provider !== undefined && MODEL_CATALOG[provider]?.refusesImagesOverLimit === true
}

/**
 * How a run was asked for, which decides what happens to images past a
 * model's limit: `"request"` is one call to a route (the API, an MCP tool,
 * the editor's Run of one node), `"workflow"` a node of a workflow run.
 */
export type ImageRunKind = "request" | "workflow"

/**
 * True when a run of this kind that would send `provider` more input images
 * than {@link requestImageLimit} allows is refused before anything is
 * reserved, saying how many to remove, rather than having the images past the
 * limit left out (decided 2026-11-14):
 *
 * - a request, on every model with a request image limit of its own
 *   ({@link hasOwnRequestImageLimit}): nothing trims it first, so the count
 *   refused is the count the request names;
 * - a workflow run, only on a model whose catalog entry carries
 *   `refusesImagesOverLimit` (FLUX 3 Klein). Every other model's workflow run
 *   keeps its rule: its first images up to the limit are sent, so a saved
 *   graph keeps running.
 *
 * False on a model held to {@link DEFAULT_REQUEST_IMAGE_LIMIT} (Nano Banana
 * Pro, Flux 2 Pro): its structured references are trimmed to its reference
 * limit on every kind of run, as before.
 */
export function refusesImagesOverLimitOn(provider: string | undefined, run: ImageRunKind): boolean {
  return refusesImagesOverLimit(provider) || (run === "request" && hasOwnRequestImageLimit(provider))
}

// Variable pricing: which setting type affects cost per provider
export const VARIABLE_PRICING_MODELS: Record<string, "quality" | "resolution" | "rendering-speed"> = {
  "gpt-image": "quality",
  "gpt-image-i2i": "quality",
  "gpt-image-2": "resolution",
  "gpt-image-2-i2i": "resolution",
  "gpt-image-2-5-flare": "resolution",
  "gpt-image-2-5-flare-i2i": "resolution",
  "gpt-image-2-5-sunburst": "resolution",
  "gpt-image-2-5-sunburst-i2i": "resolution",
  "nano-banana-pro": "resolution",
  "nano-banana-2": "resolution",
  "nano-banana-2-1": "resolution",
  "nano-banana-3": "resolution",
  "flux": "resolution",
  "flux-flex": "resolution",
  "flux-i2i": "resolution",
  "flux-pro-i2i": "resolution",
  "seedream": "quality",
  "seedream-edit": "quality",
  "seedream-5-lite": "quality",
  "seedream-5-lite-i2i": "quality",
  "seedream-5-pro": "quality",
  "seedream-5-pro-i2i": "quality",
  "seedream-5-5": "resolution",
  "seedream-5-5-i2i": "resolution",
  // Also priced per input item and, for a set, per image (`klingImage4CreditId`).
  "kling-image-4": "resolution",
  "kling-image-4-i2i": "resolution",
  "topaz-image-upscale": "resolution",
  // Priced by its target size (`targetResolution`: 2K, 4K or 8K).
  "nano-banana-3-upscale": "resolution",
  "ideogram-edit": "rendering-speed",
  "ideogram-remix": "rendering-speed",
  "ideogram-v3": "rendering-speed",
  "wan-2.7": "resolution",
  "wan-2.7-pro": "resolution",
  // Also priced per reference image on an edit (`minimaxH3ImageCreditId`).
  "minimax-h3-image": "resolution",
  "minimax-h3-image-i2i": "resolution",
  // By size alone, the same on both ids (`flux3KleinCreditId`).
  "flux-3-klein": "resolution",
  "flux-3-klein-i2i": "resolution",
  // By size alone, the same on both ids (`ideogram46DevCreditId`).
  "ideogram-4-6-dev": "resolution",
  "ideogram-4-6-dev-i2i": "resolution",
}


// Models where quality=high triggers composite credit identifier
export const HIGH_QUALITY_PROVIDERS = new Set(["gpt-image", "gpt-image-i2i", "seedream", "seedream-edit", "seedream-5-lite", "seedream-5-lite-i2i", "seedream-5-pro", "seedream-5-pro-i2i"])

// Models where resolution=2K triggers composite credit identifier
export const TWO_K_RESOLUTION_PROVIDERS = new Set(["flux", "flux-pro-i2i", "flux-flex", "flux-i2i"])

// Models of RESOLUTION_2K_4K_TIERED_PROVIDERS whose 8K is priced too, as its own composite (`<id>:8K`).
export const RESOLUTION_8K_TIERED_PROVIDERS = new Set(["nano-banana-3"])

// Models where both 2K and 4K resolutions trigger composite credit identifiers (1K is base)
export const RESOLUTION_2K_4K_TIERED_PROVIDERS = new Set([
  "nano-banana-2",
  "nano-banana-2-1",
  "nano-banana-3",
  "gpt-image-2",
  "gpt-image-2-i2i",
  "gpt-image-2-5-flare",
  "gpt-image-2-5-flare-i2i",
  "gpt-image-2-5-sunburst",
  "gpt-image-2-5-sunburst-i2i",
  "wan-2.7",
  "wan-2.7-pro",
])

// Ideogram family models with TURBO/QUALITY pricing variants
// `ideogram-reframe` (KIE `ideogram/v3-reframe`) was retired 2026-09-15: KIE no
// longer documents the model and every task — the minimal documented payload
// included — fails upstream with "[500] internal error" (#1331). Its price rows
// are removed by migration 424; re-add everywhere per the Provider Enum Sync
// table if KIE brings it back.
export const IDEOGRAM_PROVIDERS = new Set(["ideogram-edit", "ideogram-remix", "ideogram-v3"])

// =====================================================================
// Provider arrays (single source of truth for route Zod validation)
// =====================================================================

/** Text-to-image providers (no input image required) */
export const IMAGE_GEN_PROVIDERS = [
  "nano-banana",
  "flux",
  "nano-banana-pro",
  "nano-banana-2",
  "nano-banana-2-lite",
  "nano-banana-2-1",
  "nano-banana-3",
  "grok",
  "grok-2",
  "gpt-image",
  "gpt-image-2",
  "gpt-image-2-5-flare",
  "gpt-image-2-5-sunburst",
  "gpt-image-2-6-flare",
  "gpt-image-2-6-sunburst",
  "gpt-image-2-6-economy",
  "imagen4",
  "imagen4-fast",
  "imagen4-ultra",
  "ideogram-v3",
  "qwen",
  "seedream",
  "seedream-5-lite",
  "seedream-5-pro",
  "seedream-5-flash",
  // Muse Image 2: served only by a route (catalog `routeOnly`).
  "muse-image-2",
  "minimax-h3-image",
  "seedream-5-5",
  "kling-image-4",
  "flux-flex",
  "flux-kontext",
  "flux-kontext-max",
  "flux-3-klein",
  "ideogram-4-6-dev",
  "z-image",
  "wan-2.7",
  "wan-2.7-pro",
  // Replicate Open (uncensored) — runs through Replicate, not KIE
  "flux-2-klein",
  "flux-2-pro",
  "flux-2-max",
] as const

/** Image-to-image providers (require input image) */
export const IMAGE_I2I_PROVIDERS = [
  "nano-banana",
  "nano-banana-2",
  "nano-banana-2-lite",
  "nano-banana-2-1",
  "nano-banana-3",
  "nano-banana-pro",
  "grok-i2i",
  "flux-i2i",
  "flux-pro-i2i",
  "gpt-image-i2i",
  "gpt-image-2-i2i",
  "gpt-image-2-5-flare-i2i",
  "gpt-image-2-5-sunburst-i2i",
  "gpt-image-2-6-flare-i2i",
  "gpt-image-2-6-sunburst-i2i",
  "gpt-image-2-6-economy-i2i",
  "grok-2-i2i",
  "ideogram-edit",
  "ideogram-remix",
  "qwen-i2i",
  "qwen-edit",
  "seedream-edit",
  "seedream-5-lite-i2i",
  "seedream-5-pro-i2i",
  "seedream-5-flash-i2i",
  "muse-image-2-i2i",
  "minimax-h3-image-i2i",
  "seedream-5-5-i2i",
  "kling-image-4-i2i",
  "flux-kontext",
  "flux-kontext-max",
  "flux-3-klein-i2i",
  "ideogram-4-6-dev-i2i",
  // Replicate Open (uncensored) — multi-image Kontext via Replicate
  "kontext-multi",
  // BFL Flux 2 Pro — runs through Replicate
  "flux-2-pro",
  // BFL FLUX Fill Pro — dedicated masked inpainting via Replicate (white = edit area)
  "flux-fill",
  // BFL Flux 2 Max — runs through Replicate, up to 8 refs
  "flux-2-max",
  // BFL FLUX Fill Pro — dedicated inpainting via Replicate (image + mask + prompt,
  // white = edit area). Second mask-capable i2i provider alongside ideogram-edit.
  "flux-fill",
] as const

/**
 * Image editing providers (upscale, remove bg, etc.)
 *
 * `grok-upscale` was retired 2026-10-29: it never upscaled an image. The id was
 * wired to the provider's `grok-imagine/upscale`, which upscales a Grok VIDEO
 * task (its task id must be a text-to-video or image-to-video task), and the
 * provider offers no Grok image upscale at all — every run was refused
 * upstream. Its price row is removed by migration 567; the edit-image route
 * answers the id with a 400 naming the replacement. A Grok video upscale, if
 * ever offered, is a new id on the video-upscale node.
 */
export const IMAGE_EDIT_PROVIDERS = [
  "recraft-upscale",
  "recraft-remove-bg",
  "nano-banana-edit",
  // Muse Image 2's edit, served only by a route (decided 2026-12-21): the same
  // id and price as on Modify Image; a saved Edit Image node with it loads as
  // Modify Image.
  "muse-image-2-i2i",
  "topaz-image-upscale",
  // Nodaro Image Upscale: 1x to 8x, priced by the output's size.
  "nodaro-image-upscale",
  // Nano Banana 3 Upscale: one picture to a target size of 2K, 4K or 8K, no prompt.
  "nano-banana-3-upscale",
  // Grok Imagine 2 task-chained ops — a prior grok-2 generation's task_id (NOT
  // an image URL); see the edit-image route for the taskId-vs-imageUrl
  // branching. grok-2-edit: prompt edit of a prior grok-2 generation,
  // optionally region-targeted via mask indexes from grok-2-segment.
  // grok-2-segment: FREE named segment-mask map of a prior grok-2 generation.
  "grok-2-edit",
  "grok-2-segment",
] as const

/**
 * Edit providers that take a PRIOR KIE Grok generation's task id instead of
 * an image URL. Single source of truth for the taskId-vs-imageUrl branching:
 * the edit-image route requires `taskId` (imageUrl alone is rejected), the
 * worker routes `taskId` into the provider call, and the KIE model config
 * (`imageParam: "task_id"`) places it in the request body. Membership here
 * must match the KIE configs with `imageParam: "task_id"` — guarded by
 * backend/src/routes/__tests__/edit-image.test.ts.
 *
 * The ids as a tuple ({@link TaskChainedEditProvider} is its type); the Set is
 * built from it, so the two cannot disagree.
 */
export const TASK_CHAINED_EDIT_PROVIDER_IDS = [
  "grok-2-edit",
  "grok-2-segment",
] as const satisfies readonly (typeof IMAGE_EDIT_PROVIDERS)[number][]
export type TaskChainedEditProvider = typeof TASK_CHAINED_EDIT_PROVIDER_IDS[number]
export const TASK_CHAINED_EDIT_PROVIDERS: ReadonlySet<string> = new Set(TASK_CHAINED_EDIT_PROVIDER_IDS)

/** Modify image providers (I2I + edit-with-prompt) */
export const MODIFY_IMAGE_PROVIDERS = [
  ...IMAGE_I2I_PROVIDERS,
  "nano-banana-edit",
] as const
export type ModifyImageProvider = typeof MODIFY_IMAGE_PROVIDERS[number]

/** Image upscale providers */
export const UPSCALE_IMAGE_PROVIDERS = [
  "recraft-upscale",
  "topaz-image-upscale",
  "nodaro-image-upscale",
  "nano-banana-3-upscale",
] as const
export type UpscaleImageProvider = typeof UPSCALE_IMAGE_PROVIDERS[number]

// Derived types from provider arrays
export type ImageGenProvider = typeof IMAGE_GEN_PROVIDERS[number]
export type ImageI2IProvider = typeof IMAGE_I2I_PROVIDERS[number]
export type ImageEditProvider = typeof IMAGE_EDIT_PROVIDERS[number]

/** Image-to-video providers */
export const IMAGE_TO_VIDEO_PROVIDERS = [
  "minimax",
  "veo3_lite",
  "kling",
  "kling-turbo",
  "kling-3.0",
  "kling-master",
  "seedance-2",
  "seedance-2-fast",
  "seedance-2-mini",
  "seedance-2-5",
  "seedance-2-5-flash",
  // Seedance 2.6 and 2.6 Flash: served only by a route (catalog `routeOnly`).
  "seedance-2-6",
  "seedance-2-6-flash",
  "minimax-h3",
  "hailuo-2.3-pro",
  "hailuo-2.3",
  "hailuo-standard",
  "wan-i2v",
  "wan-turbo",
  "bytedance-lite",
  "bytedance-pro",
  "bytedance-pro-fast",
  "grok-i2v",
  "wan-2.7-i2v",
  "happyhorse-i2v",
  "happyhorse-ref2v",
  "runway-kie",
  "kling-3-omni",
  "gemini-omni-video",
  "gemini-omni-flash",
  "gemini-omni-flash-1-2",
  // Wan 3.0 family — one id per SKU serves BOTH modes (no t2v twin, no alias),
  // so each id is listed in this array AND in TEXT_TO_VIDEO_PROVIDERS.
  "wan-3",
  "wan-3-prime",
  // HappyWan / Prime — the same one-id-per-SKU shape as Wan 3.0: listed here
  // AND in TEXT_TO_VIDEO_PROVIDERS's main section.
  "happywan",
  "happywan-prime",
  // Vidu Q4 — one id over KIE's image-to-video and reference-to-video
  // endpoints. No text-to-video mode: also listed in TEXT_TO_VIDEO_PROVIDERS's
  // image-required section so the t2v route answers with the friendly 400.
  "vidu-q4",
  // MAGI-2 — one id over three KIE task models (text / image / reference to
  // video); listed here AND in TEXT_TO_VIDEO_PROVIDERS's main section.
  "magi-2",
  // Muse Video 2.0 — one KIE task model for text and references; a start frame
  // rides as its first-frame reference image. Listed in both arrays.
  "muse-video-2",
  // Kling 4.0 — two ids, one per KIE endpoint (reference-to-video and
  // keyframe-to-video). Each endpoint also runs with no image, so each id is
  // listed here AND in TEXT_TO_VIDEO_PROVIDERS's main section (like wan-3).
  "kling-4",
  "kling-4-keyframes",
  // Kling 4.0 Flash — one id over KIE's two Flash endpoints (picked by what is
  // wired); both run with no image, so it is listed in both arrays too.
  "kling-4-5-preview",
  "kling-4-flash",
  // PixVerse V6 Max — one id over KIE's image-to-video and text-to-video
  // endpoints (picked by whether a start frame is wired), so it is listed in
  // this array AND in TEXT_TO_VIDEO_PROVIDERS's main section.
  "pixverse-v6-max",
  "pixverse-v7",
  // LTX 2.5 — one id per tier over KIE's image-to-video and text-to-video
  // endpoints (picked by whether a start frame is wired), so each is listed in
  // this array AND in TEXT_TO_VIDEO_PROVIDERS's main section. A different
  // model from the LTX 2.3 pair below (Replicate).
  "ltx-2.5-fast",
  "ltx-2.5-pro",
  "ltx-2.3-pro",
  "ltx-2.3-fast",
  // xAI Grok Imagine Video 1.5 — KIE i2v (a start image required). Also listed in
  // TEXT_TO_VIDEO_PROVIDERS so it's offered everywhere in the unified node; the
  // t2v route guards no-image runs via VIDEO_PROVIDERS_REQUIRING_IMAGE.
  "grok-imagine-video-1.5",
  // Replicate disabled
  // "runway",
  // "pika",
  // "sora",
] as const
export type ImageToVideoProvider = typeof IMAGE_TO_VIDEO_PROVIDERS[number]

/** Text-to-video providers */
export const TEXT_TO_VIDEO_PROVIDERS = [
  "minimax",
  "veo3_lite",
  "kling",
  "kling-turbo",
  "kling-3.0",
  "grok",
  "seedance-2",
  "seedance-2-fast",
  "seedance-2-mini",
  "seedance-2-5",
  "seedance-2-5-flash",
  "seedance-2-6",
  "seedance-2-6-flash",
  "minimax-h3",
  "wan",
  "hailuo-standard",
  "bytedance-lite",
  "bytedance-pro",
  "wan-turbo",
  "wan-2.7-t2v",
  "happyhorse",
  "runway-kie",
  "gemini-omni-video",
  "gemini-omni-flash",
  "gemini-omni-flash-1-2",
  // Wan 3.0 family — REAL t2v (prompt-only runs are the documented default
  // mode), so they belong in this main section and must NOT be gated by
  // VIDEO_PROVIDERS_REQUIRING_IMAGE.
  "wan-3",
  "wan-3-prime",
  // HappyWan / Prime — real text-to-video too (a prompt alone is a mode).
  "happywan",
  "happywan-prime",
  // Kling 4.0 — both endpoints take a prompt-only run (reference-to-video with
  // no materials, keyframe-to-video with no frame).
  "kling-4",
  "kling-4-keyframes",
  "kling-4-5-preview",
  "kling-4-flash",
  // PixVerse V6 Max — a real text-to-video endpoint runs an image-less request.
  "pixverse-v6-max",
  "pixverse-v7",
  // MAGI-2 — a real text-to-video task model runs an image-less request.
  "magi-2",
  // Muse Video 2.0 — its one task model runs an image-less request.
  "muse-video-2",
  // LTX 2.5 — a real text-to-video endpoint per tier.
  "ltx-2.5-fast",
  "ltx-2.5-pro",
  "ltx-2.3-pro",
  "ltx-2.3-fast",
  // ── i2v-only providers (image required) ──────────────────────────────────
  // These have NO text-to-video mode, but the unified Generate Video node can
  // dispatch ANY of its providers down the t2v path when no image is wired.
  // They must pass this enum so /v1/text-to-video can return the clean
  // "requires an input image" 400 (VIDEO_PROVIDERS_REQUIRING_IMAGE — derived
  // from MODEL_CATALOG modes) instead of an opaque Zod validation error.
  // They never reach a provider. Guarded by the dispatch-totality test in
  // __tests__/video-mode-aliases.test.ts.
  "grok-imagine-video-1.5",
  "kling-3-omni",
  "kling-master",
  "hailuo-2.3",
  "hailuo-2.3-pro",
  "bytedance-pro-fast",
  "happyhorse-ref2v",
  "vidu-q4",
  // Replicate disabled
  // "runway",
  // "pika",
  // "sora",
] as const
export type TextToVideoProvider = typeof TEXT_TO_VIDEO_PROVIDERS[number]

/** Unified video-generation providers (image-to-video ∪ text-to-video) for the generate-video node. */
export const VIDEO_GEN_PROVIDERS = [
  ...IMAGE_TO_VIDEO_PROVIDERS,
  ...TEXT_TO_VIDEO_PROVIDERS.filter(
    (p): p is typeof TEXT_TO_VIDEO_PROVIDERS[number] =>
      !(IMAGE_TO_VIDEO_PROVIDERS as readonly string[]).includes(p),
  ),
] as const
export type VideoGenProvider = typeof VIDEO_GEN_PROVIDERS[number]

/**
 * Video models that expose DISTINCT provider ids per mode (text-to-video vs
 * image-to-video) but represent ONE user-facing model. KIE keys i2v and t2v off
 * different ids in different maps (KIE_VIDEO_MODELS vs KIE_TEXT_TO_VIDEO_MODELS),
 * so each id only resolves to a real model in its native mode.
 *
 * The unified Generate Video node shows ONE picker row (the `base` id) and
 * auto-selects the mode by whether an input image is present; execution remaps
 * base→mode id via {@link resolveVideoProviderForMode}. This registry is the
 * single source of truth shared by the picker collapse (frontend
 * `model-options.ts`), the frontend DAG executor (`execute-node.ts`), and the
 * backend orchestrator (`payload-builder.ts`) so they can't drift.
 *
 * `base` MUST be one of the group's own mode ids (kept = the i2v id, since the
 * unified picker's i2v entries win on collision). Honesty invariants are guarded
 * in `__tests__/video-mode-aliases.test.ts`.
 */
export interface VideoModeAlias {
  /** Canonical id stored on the node + shown in the unified picker. */
  base: string
  /** KIE id to use when an input image is present (image-to-video). */
  i2v: string
  /** KIE id to use for pure text-to-video. */
  t2v: string
}

export const VIDEO_MODE_ALIASES: readonly VideoModeAlias[] = [
  { base: "grok-i2v", i2v: "grok-i2v", t2v: "grok" },
  { base: "wan-i2v", i2v: "wan-i2v", t2v: "wan" },
  { base: "wan-2.7-i2v", i2v: "wan-2.7-i2v", t2v: "wan-2.7-t2v" },
  // HappyHorse: happyhorse/image-to-video + happyhorse/text-to-video are mode
  // twins of one KIE model family — previously TWO unified-picker rows, and the
  // i2v row crashed the t2v route when run without an image.
  { base: "happyhorse-i2v", i2v: "happyhorse-i2v", t2v: "happyhorse" },
] as const

/**
 * Video model ids the provider retired, each with the model it now runs as.
 * They have no catalog entry and are in no provider list: every boundary that
 * receives a stored or sent id (editor load, a run's payload and its estimate,
 * a request body, the video worker, a pipeline pin, the MCP model choice, the
 * credit id) passes it through {@link canonicalVideoProvider} first,
 * so a saved node, an app run or an API call naming one keeps working and is
 * priced as the model it runs as.
 *
 * - `seedance` (Seedance 1.5 Pro, KIE `bytedance/seedance-1.5-pro`): retired
 *   upstream 2026-10-25 (KIE answers 410). Runs as Seedance 2 Mini, the
 *   cheapest Seedance left (owner's decision 2026-10-25).
 * - `seedance-2-extend` (the one Seedance Extend Video provider, its model
 *   chosen by the deployment): split 2026-11-11 into one provider per model.
 *   Runs as `seedance-2-5-extend`, the Seedance 2.5 extend, and is priced on
 *   its rows; `seedance-2-0-extend` is the Seedance 2.0 one.
 * - `veo3.1` (VEO 3.1 Fast, KIE `veo3_fast`) and `veo3` (VEO 3.1 Quality, KIE
 *   `veo3`): KIE's VEO docs say both "are no longer available as of
 *   2026-12-09; please use veo3_lite". Both run as `veo3_lite` (VEO 3.1 Lite),
 *   the one VEO 3.1 tier KIE still serves, which takes the same lengths,
 *   ratios, sizes, end frame and audio (decided 2026-12-13).
 */
export const RETIRED_VIDEO_PROVIDERS: Readonly<Record<string, string>> = {
  seedance: "seedance-2-mini",
  "seedance-2-extend": "seedance-2-5-extend",
  "veo3.1": "veo3_lite",
  veo3: "veo3_lite",
}

/** A retired video model id becomes the id it runs as; any other value passes through unchanged. Own properties only. */
export function canonicalVideoProvider<T>(provider: T): T | string {
  // The image spelling is accepted on input. Both lanes share one picker and price ladder.
  if (provider === "kling-4-5-preview-i2i") return "kling-4-5-preview"
  return typeof provider === "string" && Object.hasOwn(RETIRED_VIDEO_PROVIDERS, provider)
    ? RETIRED_VIDEO_PROVIDERS[provider]!
    : provider
}

/**
 * VEO Extend's (`veo-extend`) tier: Lite, the one tier the provider still
 * serves. Its docs say the other two, `fast` and `quality`, "are no longer
 * available as of 2026-12-09; please use lite".
 */
export const VEO_EXTEND_TIER = "lite" as const
export type VeoExtendTier = typeof VEO_EXTEND_TIER

/**
 * The tiers an Extend Video request or node may name in its `model` field:
 * Lite, and each retired tier of {@link RETIRED_VEO_EXTEND_TIERS}. Read in any
 * letter case, trimmed ({@link readVeoExtendTier}).
 */
export const VEO_EXTEND_REQUEST_TIERS = [VEO_EXTEND_TIER, "fast", "quality"] as const
export type VeoExtendRequestTier = typeof VEO_EXTEND_REQUEST_TIERS[number]

/**
 * VEO Extend's retired tiers, each with the tier it runs as. `fast` (the
 * default before Lite) and `quality` run, and are priced, as Lite, as the
 * retired generation tiers run as VEO 3.1 Lite ({@link RETIRED_VIDEO_PROVIDERS}):
 * a saved node, an app run, a pipeline or an API call naming one keeps working,
 * is never refused for its tier and is never charged the old tier's price.
 * This map is the one place that rule lives.
 */
export const RETIRED_VEO_EXTEND_TIERS: Readonly<Record<Exclude<VeoExtendRequestTier, VeoExtendTier>, VeoExtendTier>> = {
  fast: VEO_EXTEND_TIER,
  quality: VEO_EXTEND_TIER,
}

/**
 * What a VEO Extend `model` value names, the one rule every path reads:
 * - no tier (`undefined`, `null`, or a string that is empty once trimmed):
 *   Lite;
 * - `lite`, or a retired tier ({@link RETIRED_VEO_EXTEND_TIERS}), in any letter
 *   case and trimmed: the tier it runs as, Lite;
 * - anything else (another string, a number, an object): `null`, unknown.
 *
 * A request (`POST /v1/extend-video`, its quote) refuses an unknown value
 * before anything is held, so a caller naming a tier that never existed hears
 * about it; a saved node runs it as Lite ({@link veoExtendTier}), since VEO
 * Extend has no tier to choose and the editor no longer shows one to fix.
 */
export function readVeoExtendTier(value: unknown): VeoExtendTier | null {
  if (value === undefined || value === null) return VEO_EXTEND_TIER
  if (typeof value !== "string") return null
  const named = value.trim().toLowerCase()
  if (named === "" || named === VEO_EXTEND_TIER) return VEO_EXTEND_TIER
  return Object.hasOwn(RETIRED_VEO_EXTEND_TIERS, named)
    ? RETIRED_VEO_EXTEND_TIERS[named as keyof typeof RETIRED_VEO_EXTEND_TIERS]
    : null
}

/**
 * The tier a VEO Extend run sends for the `model` its node, job or (already
 * accepted) request names: {@link readVeoExtendTier}'s answer, and Lite for an
 * unknown value, so a saved node always runs.
 */
export function veoExtendTier(requested: unknown): VeoExtendTier {
  return readVeoExtendTier(requested) ?? VEO_EXTEND_TIER
}

/**
 * A published app's allowed values for one exposed field, as the run reads
 * them: on a `provider` field each retired video model id becomes the model it
 * runs as, duplicates dropped, order kept; any other field's values come back
 * as they are. So an app restricted to a retired model offers, and accepts,
 * the model that runs instead of an empty choice.
 */
export function runningAllowedValues<T>(field: string, values: readonly T[]): T[]
export function runningAllowedValues<T>(field: string, values: readonly T[] | undefined): T[] | undefined
export function runningAllowedValues<T>(field: string, values: readonly T[] | undefined): T[] | undefined {
  if (values === undefined) return undefined
  if (field !== "provider") return [...values]
  const out: T[] = []
  for (const v of values) {
    const runsAs = canonicalVideoProvider(v) as T
    if (!out.includes(runsAs)) out.push(runsAs)
  }
  return out
}

/**
 * Resolve a (possibly base / cross-mode) video provider id to the concrete KIE
 * id for the given execution mode. Accepts any member id of an alias group
 * (base, i2v, or t2v) so existing workflows that stored either mode's id keep
 * working, and a retired id ({@link RETIRED_VIDEO_PROVIDERS}) as the model it
 * runs as. Non-aliased providers (single-id models, VEO, Replicate, etc.) pass
 * through unchanged.
 */
export function resolveVideoProviderForMode(
  rawProvider: string,
  mode: "image-to-video" | "text-to-video",
): string {
  const provider = canonicalVideoProvider(rawProvider)
  for (const g of VIDEO_MODE_ALIASES) {
    if (provider === g.base || provider === g.i2v || provider === g.t2v) {
      return mode === "image-to-video" ? g.i2v : g.t2v
    }
  }
  return provider
}

/**
 * Which execution mode a unified Generate Video run takes from what is wired.
 * Shared by the frontend DAG executor (`execute-node.ts`) and the backend
 * orchestrator (`payload-builder.ts`) so the two cannot disagree.
 *
 * A start frame is image-to-video, full stop. Reference images ALONE are the
 * nuance: most models forward refs on either path, but a split-id model
 * (VIDEO_MODE_ALIASES) can carry them on one twin only — Grok Imagine 1's
 * text-to-video endpoint has no image parameter at all, while its i2v twin
 * takes up to 7. Refs wired without a start frame used to resolve to t2v →
 * `grok` → silently dropped (#861). When refs are present and ONLY the i2v
 * twin can carry them, the run is image-to-video with the refs as its images.
 * Derived from VIDEO_REF_LIMITS_BY_PROVIDER (= the catalog's `reference-image`
 * feature), never from a provider name.
 *
 * A SINGLE-id model with no text-to-video mode is the other nuance: its t2v
 * lane is image-gated (VIDEO_PROVIDERS_REQUIRING_IMAGE), so a references-only
 * run sent there was refused even when the provider runs happily from
 * references alone (Vidu Q4, HappyHorse Ref2V). When the catalog declares the
 * `reference-to-video` capability ({@link videoProviderRunsFromReferences}),
 * such a run takes the image-to-video lane with the refs as its images —
 * exactly what `/v1/generate-video` already did for the direct API. A single-id
 * model WITH a text-to-video mode keeps the t2v lane, which carries its refs.
 */
export function resolveVideoModeForInputs(
  provider: string | undefined,
  inputs: { readonly hasStartFrame: boolean; readonly hasImageRefs: boolean },
): "image-to-video" | "text-to-video" {
  if (inputs.hasStartFrame) return "image-to-video"
  if (!provider || !inputs.hasImageRefs) return "text-to-video"
  const i2v = resolveVideoProviderForMode(provider, "image-to-video")
  const t2v = resolveVideoProviderForMode(provider, "text-to-video")
  if (i2v === t2v) {
    const entry = MODEL_CATALOG[i2v]
    const noTextMode = !!entry && !(entry.modes as readonly string[]).includes("t2v")
    return noTextMode && videoProviderRunsFromReferences(i2v) ? "image-to-video" : "text-to-video"
  }
  const carriesImageRefs = (id: string) => (VIDEO_REF_LIMITS_BY_PROVIDER[id]?.images ?? 0) > 0
  return carriesImageRefs(i2v) && !carriesImageRefs(t2v) ? "image-to-video" : "text-to-video"
}

/** The prompt syntax a video provider addresses its images in, by array order. */
export type VideoReferenceSyntax = "@image_N" | "@image(n)" | "[Image N]" | "image N" | "@ImageN"

/**
 * The syntax this video model's frame / identity binding sentences are written
 * in — the catalog's `referenceSyntax`, else the platform's `@image_N`. One
 * descriptor for the app's resolvers and for a client (the cloud plugins) that
 * cites references by ordinal.
 */
export function videoProviderReferenceSyntax(provider: string | undefined): VideoReferenceSyntax {
  return (provider ? MODEL_CATALOG[provider]?.referenceSyntax : undefined) ?? "@image_N"
}

/**
 * Reference-capable video models whose start/end frames ride a channel of
 * their OWN (separate frame parameters next to the reference list), so a frame
 * never occupies a reference seat: `kling-3-omni` (its frames have an endpoint
 * of their own, and a run with frames and references together is a render of
 * its own: frames-with-references.ts), Kling 4.0 Keyframes (KIE
 * `first_frame_url` / `last_frame_url` beside its in-between `keyframe_urls`)
 * and Grok Imagine Video 1.5 (KIE `first_frame_url` / `last_frame_url` /
 * `loop_url` beside its in-between `keyframes`).
 */
export const VIDEO_PROVIDERS_WITH_SEPARATE_FRAME_CHANNEL: ReadonlySet<string> = new Set([
  "kling-3-omni",
  "kling-4-keyframes",
  "grok-imagine-video-1.5",
])

/**
 * True when this video model puts a start (and end) frame AFTER the caller's
 * own reference images in ONE shared image list, bound in the prompt as the
 * opening / closing frame in its own syntax — the platform convention, so the
 * caller's image token N always means their Nth reference. At the image cap
 * the frames are kept and trailing caller references are dropped.
 *
 * Every reference-capable video model, except one whose frames ride a separate
 * channel ({@link VIDEO_PROVIDERS_WITH_SEPARATE_FRAME_CHANNEL}).
 */
export function videoProviderAppendsFrames(provider: string | undefined): boolean {
  if (!provider) return false
  const entry = MODEL_CATALOG[provider]
  return !!entry && entry.kind === "video" &&
    entry.features?.includes("reference-image") === true &&
    !VIDEO_PROVIDERS_WITH_SEPARATE_FRAME_CHANNEL.has(provider)
}

/**
 * How many of a reference run's image seats the wired frames take on this
 * model: the start frame, plus the end frame where the model takes one (the
 * catalog `end-frame` feature). 0 on a model whose frames do not share its
 * reference list. A caller budgeting its own references subtracts this from
 * the provider's image cap so no reference of its is dropped.
 */
export function videoProviderRefModeFrameSeats(
  provider: string | undefined,
  frames: { readonly hasStartFrame: boolean; readonly hasEndFrame: boolean },
): number {
  if (!provider) return 0
  if (!videoProviderAppendsFrames(provider)) return 0
  const start = frames.hasStartFrame ? 1 : 0
  const end = frames.hasEndFrame && videoProviderTakesEndFrame(provider) ? 1 : 0
  return start + end
}

/**
 * True when the model takes a closing frame as a frame: the catalog's
 * `end-frame` feature (the frames a reference-mode run seats,
 * `videoProviderRefModeFrameSeats`). A frame delivered as a reference image
 * (`planFrameDelivery`, @nodaro/prompts) does not read it.
 */
export function videoProviderTakesEndFrame(provider: string | undefined): boolean {
  return !!provider && MODEL_CATALOG[provider]?.features?.includes("end-frame") === true
}

/**
 * True when a wired start/end frame can be DELIVERED as a reference image (the
 * node's `frameDelivery: "reference"`) instead of as a frame. Read by the
 * dispatch step (`backend/src/lib/video-frame-dispatch.ts`) and the editor's
 * Delivery select, so the select shows exactly where the choice changes the
 * request. Three conditions:
 *   - the model takes reference images;
 *   - they are not a `keyframes` model's in-between FRAMES (a frame delivered
 *     as a reference would become one of them);
 *   - it has a frame field to move the frame out of. Muse Video 2.0 has none:
 *     its runner always seats a start frame as a reference image named the
 *     opening frame, so a reference delivery would only seat it a second way,
 *     and the run would differ from the one its route admits (decided 2026-12-20).
 *     Kling 4.5 Preview's reference request has none either: a frame beside
 *     pictures is always seated after them by its runner, and a frame alone
 *     is its exact-frame request (decided 2026-12-27).
 */
export function videoProviderTakesReferenceDelivery(provider: string | undefined): boolean {
  if (!provider) return false
  const features = MODEL_CATALOG[provider]?.features
  if (!features?.includes("reference-image") || features.includes("keyframes")) return false
  return !isMuseVideo2Provider(provider) && provider !== "kling-4-5-preview"
}

/**
 * True when the model's provider endpoint runs from reference images ALONE —
 * no start frame (the catalog's `reference-to-video` feature, declared only on
 * provider-spec evidence). The single capability every surface reads to decide
 * whether wired references satisfy "needs an image": the mode resolver above,
 * and through it the editor gate, the browser DAG and the orchestrator.
 */
export function videoProviderRunsFromReferences(provider: string | undefined): boolean {
  return !!provider && MODEL_CATALOG[provider]?.features?.includes("reference-to-video") === true
}

/**
 * t2v twin ids hidden from the unified Generate Video picker — the i2v/base
 * entry already represents both modes (execution remaps by image presence).
 * Only includes twins whose `base` is NOT the t2v id, so the surviving picker
 * entry is the base. Consumed by the frontend `VIDEO_GEN_MODELS` collapse.
 */
export const VIDEO_GEN_COLLAPSED_T2V_IDS: ReadonlySet<string> = new Set(
  VIDEO_MODE_ALIASES.filter((g) => g.t2v !== g.base).map((g) => g.t2v),
)

/** Video-to-video providers */
export const VIDEO_TO_VIDEO_PROVIDERS = [
  "wan",
  "wan-flash",
  "wan-videoedit",
  "luma-modify",
  "runway-aleph",
  "happyhorse-edit",
] as const
export type VideoToVideoProvider = typeof VIDEO_TO_VIDEO_PROVIDERS[number]

/**
 * Models the Video to Video NODE offers as a whole-clip, prompt-driven EDIT
 * ("make it black and white", "she wears @image_1") of a reference video:
 * Seedance 2.5 and Flash, and HappyWan and Prime (decided 2026-12-09). Each
 * lists `v2v` in its catalog `modes` and `edit` in its `referenceTaskTypes`
 * (`edit-source.test.ts` holds this list to those two).
 *
 * These are deliberately NOT members of {@link VIDEO_TO_VIDEO_PROVIDERS} (the
 * `/v1/video-to-video` route's own enum): neither model has a separate edit
 * endpoint — its one generation endpoint edits a REFERENCE video when the run
 * declares an edit (or, on Seedance, when the prompt reads as one). So every
 * surface (single-node run, DAG payload builder, MCP `modify_video`)
 * dispatches these through the ONE existing reference-video lane
 * (`text-to-video`), with the source clip as reference video 1 and the edit
 * shape below. Reference-clip bounds, the unit×(input+output) reservation, the
 * measured settlement, the edit-mode retry and the reconcile recovery are that
 * lane's — there is no second copy to keep in step. (The `SEEDANCE_` names
 * predate HappyWan; renaming them is churn across every surface.)
 */
export const SEEDANCE_VIDEO_EDIT_PROVIDERS = ["seedance-2-5", "seedance-2-5-flash", "seedance-2-6-flash", "happywan", "happywan-prime"] as const
export type SeedanceVideoEditProvider = typeof SEEDANCE_VIDEO_EDIT_PROVIDERS[number]

export function isSeedanceVideoEditProvider(provider: string | undefined): provider is SeedanceVideoEditProvider {
  return !!provider && (SEEDANCE_VIDEO_EDIT_PROVIDERS as readonly string[]).includes(provider)
}

/** Every model the Video to Video node can be set to: the route's own providers
 *  plus the edit models dispatched through the text-to-video lane. */
export const VIDEO_TO_VIDEO_NODE_PROVIDERS = [...VIDEO_TO_VIDEO_PROVIDERS, ...SEEDANCE_VIDEO_EDIT_PROVIDERS] as const
export type VideoToVideoNodeProvider = typeof VIDEO_TO_VIDEO_NODE_PROVIDERS[number]

/**
 * The model a Video to Video request or node that names none runs on: Seedance
 * 2.5, which edits the clip by instruction. One constant, read through
 * {@link videoToVideoProviderOf} by the route, the MCP tool, the workflow run
 * and every editor surface, so a quote, a hold and a run always name the same
 * model.
 */
export const DEFAULT_VIDEO_TO_VIDEO_PROVIDER: VideoToVideoNodeProvider = "seedance-2-5"

/**
 * The model a Video to Video request body or node runs on: the one it names,
 * else {@link DEFAULT_VIDEO_TO_VIDEO_PROVIDER}. Anything but a non-empty string
 * reads as unnamed. The ONE place the default is resolved.
 */
export function videoToVideoProviderOf(named: unknown): string {
  return typeof named === "string" && named !== "" ? named : DEFAULT_VIDEO_TO_VIDEO_PROVIDER
}

/**
 * The model of a `video-to-video` job that is ALREADY QUEUED with no provider.
 * Such a job was created while the default was Wan 2.6 and was priced as one,
 * and a Seedance edit is never a `video-to-video` job (it runs as
 * `text-to-video`), so it is by construction a Wan job. Only the worker side
 * reads this; a new request never does.
 */
export const QUEUED_VIDEO_TO_VIDEO_JOB_PROVIDER: VideoToVideoProvider = "wan"

/**
 * The request shape Seedance edit mode requires, sent UP FRONT by the Video to
 * Video node: the output takes the source clip's own ratio and length
 * (`adaptive`, and Auto = `VIDEO_DURATION_AUTO`). Camel-cased twin of the KIE
 * wire pair the provider layer resubmits with when Seedance reclassifies an
 * ordinary run as an edit.
 */
export const SEEDANCE_VIDEO_EDIT_SHAPE = { aspectRatio: "adaptive", duration: VIDEO_DURATION_AUTO } as const

/**
 * The reference task type a purpose-built Seedance video edit requests (the
 * Video to Video route and node, MCP `modify_video`): the reference video is
 * the clip to edit, said outright instead of left to the prompt. A request, not
 * a promise: `resolveSeedanceTaskType` declares it only when the edit's
 * reference videos qualify, and otherwise the edit goes out undeclared, as
 * before. Kept apart from `SEEDANCE_VIDEO_EDIT_SHAPE`, whose exact value other
 * callers spread and pin.
 */
export const SEEDANCE_VIDEO_EDIT_TASK_TYPE = "edit" as const satisfies DeclaredSeedanceTaskType

/** Face swap providers */
export const FACE_SWAP_PROVIDERS = [
  "roop",
] as const
export type FaceSwapProvider = typeof FACE_SWAP_PROVIDERS[number]

/** Video upscale providers */
export const VIDEO_UPSCALE_PROVIDERS = [
  "topaz",
  "veo-1080p",
  "veo-4k",
  // Seedance 2.5 Draft finalize: re-renders a Seedance 2.5 DRAFT (by its task
  // id) as the same take at 1080p or 4K. See seedance-draft.ts.
  "kling-4-5-preview-hd",
  "seedance-2-5-hd",
  // Nodaro Video Upscale: any clip up to 60 s / 50 MB into a 1080p, 2K or 4K
  // box, priced per second. Offered only where the deployment serves it (see
  // nodaro-video-upscale.ts).
  "nodaro-video-upscale",
  // Topaz Rhea: any clip upscaled so its short side reaches 720p, 1080p or 4K,
  // priced per second of the output by its size. Reachable by the API and by a
  // plugin's child job; the editor's Video Upscale node does not offer it.
  "topaz-rhea",
] as const
export type VideoUpscaleProvider = typeof VIDEO_UPSCALE_PROVIDERS[number]

/** Extend video providers */
export const EXTEND_VIDEO_PROVIDERS = [
  "veo-extend",
  "runway-extend",
  "ltx-2.3-pro",
  // Seedance extends ANY video, one provider per model: Seedance 2.5 (4–30 s
  // added) and Seedance 2.0 (4–15 s), each priced on its own rows
  // (`tailExtendCreditId`). The earlier single id `seedance-2-extend` is
  // retired (RETIRED_VIDEO_PROVIDERS) and runs as Seedance 2.5. Seedance 2.5
  // Flash extends the same way as Seedance 2.5 (4–30 s added, 480p / 720p),
  // generated on Seedance 2.5 Flash and priced on its own rows.
  "seedance-2-5-extend",
  "seedance-2-5-flash-extend",
  // Seedance 2.6 Flash extends the same way as Seedance 2.5 Flash (4–30 s
  // added, 720p / 1080p), generated on Seedance 2.6 Flash, which is served only
  // by a route (catalog `routeOnly`), and priced on its own rows.
  "seedance-2-6-flash-extend",
  "seedance-2-0-extend",
  // Kling 4 extends ANY video the same way (3–30 s added, 720p / 1080p, its
  // sound always on), generated on Kling 4.0 and priced on its own rows.
  "kling-4-extend",
  // Gemini Omni Flash 1.2 extends ANY 16:9 or 9:16 video from its tail (3–10 s
  // added, 360p–4K), generated on fal: the source's last 10 s go in and come
  // back with the new seconds joined on, of which only the new ones are kept.
  // Priced on its own rows, per second sent and added.
  "gemini-omni-flash-1-2-extend",
  // HappyWan (and Prime) extend ANY video the way Seedance 2.5 does: the
  // source's last 10 s declared as an extension (2–45 s added, 480p–1080p, a
  // sound switch), generated on HappyWan or HappyWan Prime and charged per
  // second sent and added on their own rows (decided 2026-12-10).
  "happywan-extend",
  "happywan-prime-extend",
  // Muse Video 2.0 extends ANY video from its tail: the source's last 10 s go
  // as the model's previous video (`previous_video`), with no start image, and
  // 4–30 s are added at 720p, the sound always on; only the new seconds are
  // joined onto the whole source. Held per second sent and added on its own
  // rows, a second sent like a second added, and charged for the seconds the
  // model returns (decided 2026-12-20).
  "muse-video-2-extend",
  // PixVerse V6 extends ANY video natively (1–15 s added, 360p–1080p, a sound
  // switch): the whole source goes in and comes back with the new seconds
  // joined on, of which only the new ones are kept. Priced on its own rows.
  "pixverse-v6-extend",
  // Grok extends only its OWN clips (a Grok Imagine text-to-video or
  // image-to-video run of the same user), named by their task: 6 or 10 s
  // added at the source's resolution, delivered as Grok returns it.
  "grok-extend",
] as const
export type ExtendVideoProvider = typeof EXTEND_VIDEO_PROVIDERS[number]

/** The Extend Video providers that run on Seedance, one per model. */
export type SeedanceExtendProvider = Extract<ExtendVideoProvider, "seedance-2-5-extend" | "seedance-2-5-flash-extend" | "seedance-2-6-flash-extend" | "seedance-2-0-extend">
const SEEDANCE_EXTEND_PROVIDERS: readonly SeedanceExtendProvider[] = ["seedance-2-5-extend", "seedance-2-5-flash-extend", "seedance-2-6-flash-extend", "seedance-2-0-extend"]

/**
 * Whether a value is one of the Seedance Extend Video providers. A retired id
 * answers false: pass it through {@link canonicalVideoProvider} first. It
 * decides the levers only Seedance has (reference images, the sound switch);
 * the length, the resolution and the price follow {@link isTailExtendProvider}.
 */
export function isSeedanceExtendProvider(p: unknown): p is SeedanceExtendProvider {
  return typeof p === "string" && (SEEDANCE_EXTEND_PROVIDERS as readonly string[]).includes(p)
}

/**
 * The Extend Video providers that run on HappyWan, one per model (HappyWan,
 * HappyWan Prime): the source's last seconds declared as an extension
 * (`reference_task_type: "extend"`), as Seedance 2.5's recipe sends them.
 */
export type HappyWanExtendProvider = Extract<ExtendVideoProvider, "happywan-extend" | "happywan-prime-extend">
const HAPPYWAN_EXTEND_PROVIDERS: readonly HappyWanExtendProvider[] = ["happywan-extend", "happywan-prime-extend"]

/** Whether a value is one of the HappyWan Extend Video providers. */
export function isHappyWanExtendProvider(p: unknown): p is HappyWanExtendProvider {
  return typeof p === "string" && (HAPPYWAN_EXTEND_PROVIDERS as readonly string[]).includes(p)
}

/**
 * Muse Video 2.0's Extend Video provider (decided 2026-12-20): the source's
 * last seconds sent as the model's previous video (`previous_video`), which
 * the model continues.
 */
export type MuseVideo2ExtendProvider = Extract<ExtendVideoProvider, "muse-video-2-extend">
export const MUSE_VIDEO_2_EXTEND_PROVIDER: MuseVideo2ExtendProvider = "muse-video-2-extend"

/** Whether a value is {@link MUSE_VIDEO_2_EXTEND_PROVIDER}. */
export function isMuseVideo2ExtendProvider(p: unknown): p is MuseVideo2ExtendProvider {
  return p === MUSE_VIDEO_2_EXTEND_PROVIDER
}

/**
 * The models withdrawn for now, each with the sentence that refuses it
 * (decided 2026-12-20). A withdrawn model keeps its code, its catalog entry
 * and its price rows, but is offered nowhere: `GET /v1/models`, MCP
 * `list_models` and every model menu leave it out, and a request, a quote, a
 * workflow run or an MCP call that names it is refused before anything is
 * held, on every install (the MCP tools' model lists leave it out as well).
 * Mark its catalog entry `docsHidden` too, so the docs and the skills leave it
 * out. Remove an entry to offer the model again. None is withdrawn today
 * (every door's refusal is tested with one withdrawn for the test:
 * backend/src/lib/__tests__/withdrawn-model.test.ts and the frontend's
 * surface-availability-withdrawn.test.ts).
 */
const WITHDRAWN_MODEL_MESSAGES: Readonly<Record<string, string>> = {}

/** Every withdrawn model id ({@link isModelWithdrawn}). */
export const WITHDRAWN_MODEL_IDS: readonly string[] = Object.keys(WITHDRAWN_MODEL_MESSAGES)

/** Whether a model id is withdrawn for now: offered nowhere and refused before anything is held. */
export function isModelWithdrawn(id: unknown): boolean {
  return typeof id === "string" && Object.hasOwn(WITHDRAWN_MODEL_MESSAGES, id)
}

/** The refusal a request naming a withdrawn model gets, or undefined for any other value. */
export function modelWithdrawnMessage(id: unknown): string | undefined {
  return isModelWithdrawn(id) ? WITHDRAWN_MODEL_MESSAGES[id as string] : undefined
}

/**
 * The Extend Video providers that continue a video from its tail: the
 * source's last frame opens the new footage and its last seconds ride as the
 * `@video_1` reference (Muse Video 2.0: as its previous video), then the two
 * are stitched into one clip. Each has its own catalog entry (its seconds
 * added and resolutions) and price rows, one per second and resolution
 * (`tailExtendCreditId`).
 */
export type TailExtendProvider = SeedanceExtendProvider | HappyWanExtendProvider | MuseVideo2ExtendProvider | Extract<ExtendVideoProvider, "kling-4-extend" | "gemini-omni-flash-1-2-extend">
const TAIL_EXTEND_PROVIDERS: readonly TailExtendProvider[] = [...SEEDANCE_EXTEND_PROVIDERS, ...HAPPYWAN_EXTEND_PROVIDERS, MUSE_VIDEO_2_EXTEND_PROVIDER, "kling-4-extend", "gemini-omni-flash-1-2-extend"]

/**
 * Whether a value is one of the tail-recipe Extend Video providers
 * ({@link TailExtendProvider}). A retired id answers false: pass it through
 * {@link canonicalVideoProvider} first.
 */
export function isTailExtendProvider(p: unknown): p is TailExtendProvider {
  return typeof p === "string" && (TAIL_EXTEND_PROVIDERS as readonly string[]).includes(p)
}

/**
 * PixVerse V6 Extend: a native extend, no tail recipe. The whole source goes
 * to PixVerse's own extend, which returns it with the new seconds joined on;
 * the run keeps the user's source and joins only the new seconds to it.
 */
export type PixverseExtendProvider = Extract<ExtendVideoProvider, "pixverse-v6-extend">
export const PIXVERSE_V6_EXTEND_PROVIDER: PixverseExtendProvider = "pixverse-v6-extend"

/** Whether a value is {@link PIXVERSE_V6_EXTEND_PROVIDER}. */
export function isPixverseExtendProvider(p: unknown): p is PixverseExtendProvider {
  return p === PIXVERSE_V6_EXTEND_PROVIDER
}

/**
 * The Extend Video providers whose levers come from their own catalog entry —
 * the seconds added (`durations`, `defaultDuration`) and the resolution
 * (`resolutions`) — and which are priced one row per second added and
 * resolution (`catalogExtendCreditId`): the tail recipes
 * ({@link TailExtendProvider}) and PixVerse V6. Each extends any video by URL.
 * A retired id answers false: pass it through {@link canonicalVideoProvider} first.
 */
export type CatalogExtendProvider = TailExtendProvider | PixverseExtendProvider

/** Whether a value is a {@link CatalogExtendProvider}. */
export function isCatalogExtendProvider(p: unknown): p is CatalogExtendProvider {
  return isTailExtendProvider(p) || isPixverseExtendProvider(p)
}

/**
 * Whether an Extend Video provider has a sound switch (`generateAudio`, on
 * unless turned off): Seedance's and HappyWan's, which continue the
 * soundtrack, and PixVerse V6's, whose sound is priced on its own rows.
 * Kling 4's and Muse Video 2.0's sound is always on.
 */
export function extendHasSoundSwitch(p: unknown): boolean {
  return isSeedanceExtendProvider(p) || isHappyWanExtendProvider(p) || isPixverseExtendProvider(p)
}

/**
 * Grok Extend: a native extend of Grok's OWN clips only — a completed Grok
 * Imagine text-to-video or image-to-video run of the same user, named by its
 * task (the upstream node hands it on, as VEO's extend takes its own). It adds
 * 6 or 10 s at the SOURCE's resolution, which is never a lever: so it is no
 * {@link CatalogExtendProvider}, and is priced by `grokExtendCreditId` on the
 * resolution the source check answers.
 */
export type GrokExtendProvider = Extract<ExtendVideoProvider, "grok-extend">
export const GROK_EXTEND_PROVIDER: GrokExtendProvider = "grok-extend"

/** Whether a value is {@link GROK_EXTEND_PROVIDER}. */
export function isGrokExtendProvider(p: unknown): p is GrokExtendProvider {
  return p === GROK_EXTEND_PROVIDER
}

/**
 * The Grok Imagine video models whose clips Grok Extend can extend: text-to-
 * video's id and image-to-video's (not Grok Imagine Video 1.5, a different
 * model on the provider's side).
 */
export const GROK_EXTEND_SOURCE_MODELS = ["grok", "grok-i2v"] as const

/** Whether a model is one of {@link GROK_EXTEND_SOURCE_MODELS}. */
export function isGrokExtendSourceModel(p: unknown): boolean {
  return typeof p === "string" && (GROK_EXTEND_SOURCE_MODELS as readonly string[]).includes(p)
}

export type GrokImagineResolution = (typeof GROK_IMAGINE_RESOLUTIONS)[number]

/**
 * The size a Grok Imagine run (`grok` / `grok-i2v`) renders at: the one it asks
 * for (any case), else its mode's default, 720p from text and 480p from an
 * image. The runner sends what this returns and the credit identifier bills it,
 * so render == billed for a request that names no size too.
 */
export function grokImagineResolution(mode: "text-to-video" | "image-to-video", resolution: unknown): GrokImagineResolution {
  const asked = typeof resolution === "string" ? resolution.trim().toLowerCase() : ""
  return GROK_IMAGINE_RESOLUTIONS.find((r) => r === asked) ?? (mode === "text-to-video" ? "720p" : "480p")
}

/**
 * The video node types whose run Grok Extend can continue, set to one of
 * {@link GROK_EXTEND_SOURCE_MODELS}: a Grok Imagine text- or image-to-video
 * node. The one list the Grok Extend quote and the result rows that carry a
 * source's task read.
 */
export const GROK_EXTEND_SOURCE_NODE_TYPES: ReadonlySet<string> = new Set(["generate-video", "text-to-video", "image-to-video"])

export { LIP_SYNC_PROVIDERS, type LipSyncProvider } from "./lip-sync-providers.js"

/**
 * Lip Sync models the platform no longer offers (retired 2026-11-12), with the
 * name each is shown by. They left every menu, the route's accepted values and
 * the MCP tool; a request, a saved or imported workflow node or an app run that
 * still names one is refused before anything is reserved, with
 * {@link retiredLipSyncProviderMessage} — never moved to another model, whose
 * inputs and price differ. The editor shows a saved node on one as retired and
 * leaves the choice of another model to the person.
 */
export const RETIRED_LIP_SYNC_PROVIDERS: Readonly<Record<string, string>> = {
  wav2lip: "Wav2Lip",
  "video-retalking": "VideoReTalking",
  sadtalker: "SadTalker",
}

/** The name of a retired Lip Sync model, or undefined for any other value. Own keys only (the value is request input). */
export function retiredLipSyncProviderName(provider: unknown): string | undefined {
  return typeof provider === "string" && Object.hasOwn(RETIRED_LIP_SYNC_PROVIDERS, provider)
    ? RETIRED_LIP_SYNC_PROVIDERS[provider]
    : undefined
}

/** The refusal a run of a retired Lip Sync model gets, or undefined for any other value. */
export function retiredLipSyncProviderMessage(provider: unknown): string | undefined {
  const name = retiredLipSyncProviderName(provider)
  return name === undefined ? undefined : `${name} is no longer available for Lip Sync. Pick another Lip Sync model.`
}

/** Multimodal video models exposed via the lip-sync surface (Seedance 2 family
 *  + MiniMax Hailuo 3). They go through the i2v provider with the audio
 *  plumbed as `reference_audio_urls` rather than a dedicated lip-sync flow.
 *  (Name kept for the Seedance-era public export.) */
export const SEEDANCE_LIP_SYNC_PROVIDERS = new Set<string>([
  "seedance-2",
  "seedance-2-fast",
  "seedance-2-mini",
  "seedance-2-5",
  "seedance-2-5-flash",
  "minimax-h3",
])

// Seedance 2.5 at 4K: only an explicit 4K is 4K (a leaf module, so the catalog can read it too).
export { EXPLICIT_4K_ONLY_VIDEO_MODELS, FOUR_K_SPELLINGS, explicitFourKOf, fourKSpellingReason, isFourKResolution, resolutionsALooseRequestMayLandOn } from "./explicit-4k.js"

/** Replicate-based lip-sync providers (video or image+audio via Replicate SDK).
 *  The retired ones ran there too (`RETIRED_LIP_SYNC_PROVIDERS`). */
export const REPLICATE_LIP_SYNC_PROVIDERS = new Set([
  "latentsync",
  "heygen-lipsync-precision",
  "lipsync-2-pro",
] as const)

/** fal.ai-based lip-sync providers (video+audio → video via the fal queue API).
 *  Routed through `falLipSync` in the worker's `handleLipSync` fal branch. */
export const FAL_LIP_SYNC_PROVIDERS = new Set([
  "sync-lipsync-v3",
] as const)

/** Lip-sync providers that require video input (not image). A retired id
 *  stays in this set and the next: a saved node on it keeps the handles its
 *  edges attach to until the person picks another model. */
export const VIDEO_INPUT_LIP_SYNC_PROVIDERS = new Set([
  "latentsync",
  "video-retalking",
  "heygen-lipsync-precision",
  "lipsync-2-pro",
  "sync-lipsync-v3",
  "volcengine-lipsync",
] as const)

/** Lip-sync providers that accept either video or image input */
export const FLEXIBLE_INPUT_LIP_SYNC_PROVIDERS = new Set([
  "wav2lip",
] as const)

/** Standard aspect ratio → pixel dimensions for composition nodes */
export const ASPECT_RATIO_DIMENSIONS: Record<string, { width: number; height: number }> = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  // Ultra-wide. 1680x720 rather than a 1920-wide pair because the Scene3D v2
  // admission bounds require even integers on both axes and 1920/(21/9) is
  // odd; 1680x720 is the pair the scene contract names as supported. Additive:
  // every consumer here is a keyed lookup with a fallback, and a node only
  // reaches this entry if its own aspect enum offers 21:9 (today, Pro 3D).
  "21:9": { width: 1680, height: 720 },
}

/** Motion transfer providers */
export const MOTION_TRANSFER_PROVIDERS = [
  "kling",
  "kling-3.0",
  "wan-animate-move",
  "wan-animate-replace",
] as const
export type MotionTransferProviderType = typeof MOTION_TRANSFER_PROVIDERS[number]

/** Text-to-speech providers */
export const TTS_PROVIDERS = [
  "elevenlabs-v3",
  "elevenlabs-v4",
  "elevenlabs-v4-turbo",
  "elevenlabs-turbo",
  "elevenlabs-multilingual",
  // Google's Gemini speech through KIE (decided 2026-11-12): named voices of
  // their own (`TtsCapabilities.voices`), never ElevenLabs'.
  "gemini-3-8-flash-lite-tts",
  "gemini-3-8-flash-tts",
  "gemini-3-1-flash-tts",
  "gemini-2-5-pro-tts",
  "elevenlabs",
] as const
export type TtsProvider = typeof TTS_PROVIDERS[number]

/**
 * The file a speech request can ask for (`outputFormat` on `/v1/text-to-speech`
 * and the `text-to-speech` node run), named as the vendor names its formats:
 * `codec_samplerate_bitrate`. Omitted ⇒ the first, which is exactly what every
 * request delivered before the field existed. The list is deliberately short:
 * the three the hosted deployment's vendor account serves (measured 2026-11-08);
 * a self-hosted install's account must serve them too, or a run asking for one
 * fails with the vendor's own message.
 */
export const TTS_OUTPUT_FORMATS = ["mp3_44100_128", "mp3_44100_192", "wav_24000"] as const
export type TtsOutputFormat = typeof TTS_OUTPUT_FORMATS[number]
export const DEFAULT_TTS_OUTPUT_FORMAT: TtsOutputFormat = "mp3_44100_128"
/** How each format is stored and served: the file extension and the MIME type. */
export const TTS_OUTPUT_FORMAT_FILES: Readonly<Record<TtsOutputFormat, { readonly ext: "mp3" | "wav"; readonly mime: "audio/mpeg" | "audio/wav" }>> = {
  mp3_44100_128: { ext: "mp3", mime: "audio/mpeg" },
  mp3_44100_192: { ext: "mp3", mime: "audio/mpeg" },
  wav_24000: { ext: "wav", mime: "audio/wav" },
}

/**
 * Text-to-dialogue models (the `provider` of `/v1/text-to-dialogue` and of the
 * Text to Dialogue node). Each IS its catalog id and its credit identifier.
 * The ElevenLabs dialogue models are dialogue-only ids, never members of
 * TTS_PROVIDERS: their dialogue endpoint is its own model. Google's Gemini
 * models take one speaker and two under ONE id, so each is in both lists,
 * priced on its one row (dialogue costs what one speaker costs per character,
 * decided 2026-11-12); `dialogue-capabilities.test.ts` pins exactly that.
 */
export const DIALOGUE_PROVIDERS = [
  "elevenlabs-dialogue",
  "elevenlabs-dialogue-v4",
  "gemini-3-8-flash-lite-tts",
  "gemini-3-8-flash-tts",
  "gemini-3-1-flash-tts",
  "gemini-2-5-pro-tts",
] as const
export type DialogueProvider = typeof DIALOGUE_PROVIDERS[number]

/**
 * Audio Separation's engines: Demucs (the default, the node's own split by mode
 * and quality) and Seed Audio 1.5 (dialogue / sound effects / music, or the
 * tracks its prompt describes; priced by the seconds of the tracks it returns).
 */
export const AUDIO_SEPARATION_PROVIDERS = ["demucs", "seed-audio-1-5-separation"] as const
export type AudioSeparationProvider = typeof AUDIO_SEPARATION_PROVIDERS[number]
export const DEFAULT_AUDIO_SEPARATION_PROVIDER: AudioSeparationProvider = "demucs"

/**
 * Video SFX's engines: MMAudio (the default) and Seed Audio 1.5 video to audio
 * (a soundtrack with speech: its prompt must quote a line to speak).
 */
export const VIDEO_SFX_PROVIDERS = ["replicate-mmaudio", "seed-audio-1-5-v2a"] as const
export type VideoSfxProvider = typeof VIDEO_SFX_PROVIDERS[number]
export const DEFAULT_VIDEO_SFX_PROVIDER: VideoSfxProvider = "replicate-mmaudio"

/**
 * Dubbing's engines: ElevenLabs (the default, the node's own projects and
 * languages) and Seed Audio 1.5 video dubbing (a video whose speech is Chinese
 * or English, into one of its 30 languages; it returns the dubbed audio, laid
 * over the video by the worker).
 */
export const DUBBING_PROVIDERS = ["elevenlabs", "seed-audio-1-5-dubbing"] as const
export type DubbingProvider = typeof DUBBING_PROVIDERS[number]
export const DEFAULT_DUBBING_PROVIDER: DubbingProvider = "elevenlabs"

/** The model a dialogue request runs on when its provider is missing or unknown: v3 dialogue (decided 2026-10-04 — v3 stays the default). */
export const DEFAULT_DIALOGUE_PROVIDER: DialogueProvider = "elevenlabs-dialogue"

/**
 * The speech model a request runs on when it names none — ElevenLabs v4 since the
 * default flip (decided 2026-10-05; v3 stays selectable). The REST route's credit
 * guard and handler, the workflow engine's text-to-speech dispatch, the worker's
 * defensive default, the MCP `generate_speech` tool, the narration pipeline, the
 * video director and the editor's new-node default all read THIS, so they can never
 * disagree about which model ran and which one was billed. A request with no model
 * also follows a length rule: text longer than this model's cap runs on turbo instead.
 * The REST route, the workflow engine, the narration pipeline and the worker apply it
 * through one backend function; the MCP tool refuses such text with the number.
 */
export const DEFAULT_TTS_PROVIDER: TtsProvider = "elevenlabs-v4"

/** Text-to-audio providers */
export const TEXT_TO_AUDIO_PROVIDERS = [
  // Replicate disabled
  // "tangoflux",
  "elevenlabs-sfx",
] as const
export type TextToAudioProvider = typeof TEXT_TO_AUDIO_PROVIDERS[number]

/**
 * The Text to Audio engine used when a request names none — the route's
 * credit reservation, the worker, the orchestrator payload and the editor's
 * node default all read THIS, so they can never disagree about which model
 * ran and which one was billed.
 */
export const DEFAULT_TEXT_TO_AUDIO_PROVIDER: TextToAudioProvider = "elevenlabs-sfx"

/** Music generation providers */
export const MUSIC_PROVIDERS = [
  // Replicate disabled
  // "musicgen",
  "minimax",
  // TODO: surface Suno V5 here for discoverability — needs backend wiring
  // through suno-client.ts (Suno uses /api/v1/generate, NOT the standard
  // /api/v1/jobs/createTask path runKieTask uses). Tracked as a separate
  // follow-up PR. Until then, Suno is reachable via the standalone
  // `suno-generate` node.
  // Replicate disabled
  // "lyria",
  // "bark",
] as const
export type MusicProvider = typeof MUSIC_PROVIDERS[number]

/** The model a Generate Music node runs when its data names none it offers. */
export const DEFAULT_MUSIC_PROVIDER: MusicProvider = "minimax"

/** Each music model's name as the node shows it. The catalog's "minimax" is the
 *  MiniMax VIDEO model, so its label cannot stand in. */
export const MUSIC_PROVIDER_LABELS: Readonly<Record<MusicProvider, string>> = {
  minimax: "MiniMax Music",
}

/**
 * The credit id every Generate Music run reserves on — the route's guard and
 * the orchestrator's payload both use it, whatever the model. The estimates
 * and the node's price read it too: the model id would price the MiniMax VIDEO
 * model that shares the name ("minimax").
 */
export const MUSIC_CREDIT_ID = "generate-music"

/**
 * The music model a Generate Music node runs: its `provider` when the node
 * offers it, else the default. Nodes saved with a model that is gone ("suno",
 * "musicgen", "lyria", "bark" — or the "suno" new nodes started on) run the
 * default instead of failing validation. Coerces rather than rejects, like
 * `normalizeModelInput`: the only model to fall back to is the one there is.
 */
export function resolveMusicProvider(value: unknown): MusicProvider {
  return (MUSIC_PROVIDERS as readonly unknown[]).includes(value) ? (value as MusicProvider) : DEFAULT_MUSIC_PROVIDER
}

/**
 * Transcription providers a caller may name — on `/v1/transcribe`, the SDK/CLI
 * and the canvas Transcribe node. All three lanes are served on cloud again
 * (the canvas picker re-offered the two Replicate lanes in #768 while this enum
 * still hid them, so a single-node Run on Whisper 400'd where the same node in a
 * workflow Run worked). `elevenlabs-stt` stays FIRST: several call sites take
 * "the first enabled word-capable provider" from this order. A new engine goes
 * at the END (Nemotron 3.5 Transcribe, 2026-11-12), so that answer never moves.
 */
export const TRANSCRIBE_PROVIDERS = [
  "elevenlabs-stt",
  "whisper",
  "incredibly-fast-whisper",
  "nemotron-3-5-transcribe",
] as const
export type TranscribeProvider = typeof TRANSCRIBE_PROVIDERS[number]

/**
 * Every transcription LANE the platform implements. Today this is the same set
 * as `TRANSCRIBE_PROVIDERS`; it stays a separate name because the two answer
 * different questions — "what may a caller name" vs "what can run" — and they
 * have diverged before (the Replicate lanes were hidden from callers for months
 * while still reached at runtime via the route default and add-captions'
 * auto-transcribe). Capability questions must be asked over THIS union.
 */
export const TRANSCRIBE_LANES = [
  "whisper",
  "incredibly-fast-whisper",
  "elevenlabs-stt",
  "nemotron-3-5-transcribe",
] as const
export type TranscribeLane = typeof TRANSCRIBE_LANES[number]

// Compile-time pin: the user-facing enum is a subset of the lanes, so every
// provider a caller can name has a capability row below.
const _TRANSCRIBE_PROVIDERS_ARE_LANES: readonly TranscribeLane[] = TRANSCRIBE_PROVIDERS
void _TRANSCRIBE_PROVIDERS_ARE_LANES

/**
 * The lanes Add Captions may transcribe on (its `transcribe_provider`, on the
 * route, MCP `add_captions` and the SDK's `media.addCaptions`). Its flat render
 * price (`add-captions:kinetic`) covers the transcription on every lane but
 * Nemotron 3.5 Transcribe, which is priced by the video's length: a caption
 * run on it holds the render plus Nemotron's per-minute price as ONE charge
 * (`add-captions:kinetic:nemotron:<N>m`, decided 2026-11-13), always with word
 * timings and never a translation. A new lane here is a pricing decision, not
 * a sync.
 */
export const CAPTION_TRANSCRIBE_LANES = [
  "whisper",
  "incredibly-fast-whisper",
  "elevenlabs-stt",
  "nemotron-3-5-transcribe",
] as const satisfies readonly TranscribeLane[]
export type CaptionTranscribeLane = typeof CAPTION_TRANSCRIBE_LANES[number]

/**
 * What each transcription lane can actually DO. Single source of truth — never
 * re-derive a capability from a provider-name check.
 *
 * `wordTimestamps`: does the lane return per-word start/end times?
 *  - `whisper` (Replicate `openai/whisper`) — NO. Its input schema has no
 *    `word_timestamps` field in ANY published version, so Replicate silently
 *    drops the key and the segments come back without `words`. Asking this lane
 *    for word timings yields an empty array, never an error.
 *  - `incredibly-fast-whisper` — yes, via `timestamp: "word"`.
 *  - `elevenlabs-stt` (direct Scribe) — always word-level, flag or not.
 *  - `nemotron-3-5-transcribe` (KIE) — yes, with a speaker per word, via
 *    `timestamps: true` (transcription only: never with a translation).
 *
 * `translation`: can the lane translate the speech instead of transcribing it
 * (`targetLanguage`)? Only Nemotron 3.5 Transcribe, to or from English, and
 * never together with word timings (KIE refuses the pair).
 */
export const TRANSCRIBE_PROVIDER_CAPABILITIES: Record<TranscribeLane, { wordTimestamps: boolean; translation: boolean }> = {
  "whisper": { wordTimestamps: false, translation: false },
  "incredibly-fast-whisper": { wordTimestamps: true, translation: false },
  "elevenlabs-stt": { wordTimestamps: true, translation: false },
  "nemotron-3-5-transcribe": { wordTimestamps: true, translation: true },
}

/**
 * The languages Nemotron 3.5 Transcribe translates INTO (KIE's
 * `target_language` enum, ISO 639-1). Translation is supported to or from
 * English: other speech into `en`, or English speech into any other listed
 * language. Fewer than the 40 it transcribes.
 */
export const TRANSCRIBE_TARGET_LANGUAGES = [
  "en", "zh", "ja", "ko", "fr", "de", "es", "pt", "it", "ru", "nl", "pl", "cs", "sk", "hi", "bg",
  "hr", "da", "et", "fi", "hu", "lv", "lt", "ro", "sl", "sv", "th", "uk", "ar", "el", "he", "mt",
] as const
export type TranscribeTargetLanguage = typeof TRANSCRIBE_TARGET_LANGUAGES[number]

/** The lanes that can translate, in declaration order. */
export function transcribeProvidersWithTranslation(): TranscribeLane[] {
  return TRANSCRIBE_LANES.filter((p) => TRANSCRIBE_PROVIDER_CAPABILITIES[p].translation)
}

/**
 * Capability question for a lane id from UNTRUSTED data (node data, an
 * imported workflow, a wire body): an unknown lane answers `false`.
 */
export function transcribeLaneSupportsTranslation(lane: string | null | undefined): boolean {
  if (!lane) return false
  return TRANSCRIBE_PROVIDER_CAPABILITIES[lane as TranscribeLane]?.translation === true
}

/** The lanes that can honour a word-timestamps request, in declaration order. */
export function transcribeProvidersWithWordTimestamps(): TranscribeLane[] {
  return TRANSCRIBE_LANES.filter((p) => TRANSCRIBE_PROVIDER_CAPABILITIES[p].wordTimestamps)
}

/**
 * Capability question for a lane id that came from UNTRUSTED data — node data,
 * an imported workflow, a wire body — where the string may be anything at all.
 * An unknown lane answers `false`: we cannot promise word timings from a lane
 * we know nothing about, and "false" is always the safe answer (it suppresses
 * an INFERRED request, and turns an EXPLICIT one into the honest refusal in
 * `transcribe()` instead of a `Cannot read properties of undefined` TypeError).
 */
export function transcribeLaneSupportsWordTimestamps(lane: string | null | undefined): boolean {
  if (!lane) return false
  return TRANSCRIBE_PROVIDER_CAPABILITIES[lane as TranscribeLane]?.wordTimestamps === true
}

/**
 * The lane an absent `provider` resolves to — the historical `/v1/transcribe`
 * default, kept as-is because the credit guard reserves on the provider id
 * (changing it would silently change what bills).
 */
export const DEFAULT_TRANSCRIBE_PROVIDER: TranscribeLane = "whisper"

/**
 * The lane a transcribe NODE with no `provider` in its data resolves to —
 * deliberately NOT `DEFAULT_TRANSCRIBE_PROVIDER`. The route's default is the
 * legacy whisper lane and exists only so a pre-existing REST caller keeps
 * billing the same id; a node authored/imported without a provider is a fresh
 * request, and the canvas picker's own default is this one. Single-sourced so
 * the backend DAG (`payload-builder.ts`) and the frontend run
 * (`execute-node.ts`) cannot drift into sending different engines for the same
 * node — they did, and the frontend's silent whisper fallback started 400ing
 * once the Replicate lanes left `TRANSCRIBE_PROVIDERS`.
 */
export const DEFAULT_TRANSCRIBE_NODE_PROVIDER: TranscribeLane = "elevenlabs-stt"

/** Script generation providers */
export const SCRIPT_PROVIDERS = [
  "gemini",
  "claude",
  "gpt",
] as const
export type ScriptProvider = typeof SCRIPT_PROVIDERS[number]

/** AI writer providers */
export const AI_WRITER_PROVIDERS = [
  "claude",
] as const
export type AiWriterProvider = typeof AI_WRITER_PROVIDERS[number]

/** QA check providers */
export const QA_CHECK_PROVIDERS = [
  "claude",
  "gpt",
] as const
export type QaCheckProvider = typeof QA_CHECK_PROVIDERS[number]

/**
 * The current Suno generation (docs.kie.ai/suno-api/generate-music, 2026-12).
 * New music nodes select V6_1. Omitted music requests still use V6.
 *
 *   - V6      — flagship: greater musical expression, more natural vocals, richer details.
 *   - V6_WILD — bolder, more distinctive, less predictable output for exploration.
 *   - V6_MINI — lightweight and fast; quality/speed balance.
 *
 * This is also the set that honours `duration` ({@link SUNO_DURATION_MODELS}).
 */
export const SUNO_ACTIVE_MODELS = ["V6_1", "V6_1_WILD", "V6", "V6_WILD", "V6_MINI"] as const
export type SunoActiveModel = typeof SUNO_ACTIVE_MODELS[number]

/**
 * The earlier Suno generations. Still offered in every picker as ordinary
 * choices (users report each has its own character), still accepted by every
 * route, and confirmed generating on 2026-09-11. KIE's docs tag them
 * "Discontinued"; if KIE ever stops serving one, coerce it to
 * {@link DEFAULT_SUNO_MODEL} at the provider send seam — never remove it from
 * {@link SUNO_MODELS}, which would 400 every saved music workflow.
 */
export const SUNO_LEGACY_MODELS = [
  "V5_5",
  "V5",
  "V4_5PLUS",
  "V4_5ALL",
  "V4_5",
  "V4",
] as const
export type SunoLegacyModel = typeof SUNO_LEGACY_MODELS[number]

/**
 * Every Suno model version — the picker order, the route / MCP Zod enum and
 * the `data.model` type on Suno nodes. Current generation first (V6.1 for new music nodes, V6 for omissions),
 * then the earlier generations newest-first.
 */
export const SUNO_MODELS = [...SUNO_ACTIVE_MODELS, ...SUNO_LEGACY_MODELS] as const
export type SunoModel = typeof SUNO_MODELS[number]

/** The Suno version used when a caller omits `model` — KIE's own default. */
export const DEFAULT_SUNO_MODEL = "V6" satisfies SunoActiveModel

export function isLegacySunoModel(model: string | undefined): model is SunoLegacyModel {
  return (SUNO_LEGACY_MODELS as readonly string[]).includes(model ?? "")
}

/**
 * Suno versions that HONOUR `duration` (custom mode only). Per the generate /
 * extend docs the field "will only take effect when the model is V6, V6_MINI,
 * or V6_WILD" — V5_5 was struck from that sentence when V6 shipped. The
 * provider client's send-gate (`sunoGenerate` in suno-client.ts) is the single
 * chokepoint that consults this set; the editor uses it only to decide whether
 * to SHOW the duration field.
 */
export const SUNO_DURATION_MODELS: ReadonlySet<string> = new Set<SunoModel>(SUNO_ACTIVE_MODELS)

export function sunoModelHonoursDuration(model: string | undefined): boolean {
  return SUNO_DURATION_MODELS.has(model ?? "")
}

/**
 * Suno models accepted by add-instrumental / add-vocals (docs enum: the V6
 * family plus V4_5PLUS / V5 / V5_5). Same current-then-earlier order as
 * {@link SUNO_MODELS}.
 */
export const SUNO_ADD_TRACK_MODELS = [...SUNO_ACTIVE_MODELS, "V4_5PLUS", "V5", "V5_5"] as const
export type SunoAddTrackModel = typeof SUNO_ADD_TRACK_MODELS[number]

/**
 * The person's direction on Add Vocals / Add Instrumental, at the limits KIE's
 * schema states for both (docs.kie.ai/suno-api/add-vocals, read 2026-11-23):
 * `prompt` (the lyrics or the vocal direction, Add Vocals only) up to 5000
 * characters, `style` up to 1000 (sent as `tags` on Add Instrumental),
 * `negative_tags` up to 200, `vocal_gender` m / f, and three weights from 0 to
 * 1 in steps of 0.01. The title is held to {@link SUNO_TITLE_MAX}, as every
 * Suno title is (the add-track schema states no limit of its own).
 */
export const SUNO_ADD_TRACK_PROMPT_MAX = 5000
export const SUNO_ADD_TRACK_STYLE_MAX = 1000
export const SUNO_ADD_TRACK_NEGATIVE_MAX = 200

/**
 * Song Mashup on KIE's market lane (`ai-music-api/mashup`,
 * docs.kie.ai/suno-api/generate-mashup, read 2026-12-05): `lyrics` up to 5000
 * characters, `style` up to 1000. The provider sings only the lyrics it is
 * sent, and with none it sings nothing (no run without lyrics in the
 * 2026-12-05 tests came back with a voice; with one song's lyrics only that
 * song's words were heard), so the Vocals choice decides which lyrics go: the
 * two songs' own (`songs`, the default), the first song's or the second's
 * only (`song1` / `song2`), none (`music-only`), or the person's own
 * (`lyrics`).
 */
export const SUNO_MASHUP_LYRICS_MAX = 5000
export const SUNO_MASHUP_STYLE_MAX = 1000
export const SUNO_MASHUP_VOCALS = ["songs", "song1", "song2", "music-only", "lyrics"] as const
export type SunoMashupVocals = typeof SUNO_MASHUP_VOCALS[number]
export const DEFAULT_SUNO_MASHUP_VOCALS: SunoMashupVocals = "songs"

/** A node's stored Vocals choice, read as the default when it is missing or not one of the five (a node from before the choice). */
export function sunoMashupVocalsOf(value: unknown): SunoMashupVocals {
  return (SUNO_MASHUP_VOCALS as readonly unknown[]).includes(value) ? (value as SunoMashupVocals) : DEFAULT_SUNO_MASHUP_VOCALS
}

/**
 * Why a node's stored Vocals value cannot run, or undefined when it can. A
 * missing or empty value is a node from before the choice and runs as the
 * default; a value that is set and is none of the five (written into the
 * workflow by hand or by an agent) is refused, never run as the default: the
 * default sings, and transcribes the songs, which may be the opposite of what
 * was asked.
 */
export function sunoMashupVocalsRefusal(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined
  if ((SUNO_MASHUP_VOCALS as readonly unknown[]).includes(value)) return undefined
  return `Suno Mashup: Vocals "${String(value)}" is not one of ${SUNO_MASHUP_VOCALS.join(", ")}`
}

/**
 * The Vocals choice of a mashup request: `vocals` when it names one, else
 * the older spellings it stands for (`lyrics` given: the person's own;
 * `instrumental: true`: music only), else the two songs' own words.
 */
export function sunoMashupVocalsRequested(req: {
  readonly vocals?: unknown
  readonly instrumental?: boolean
  readonly lyrics?: string
}): SunoMashupVocals {
  if ((SUNO_MASHUP_VOCALS as readonly unknown[]).includes(req.vocals)) return req.vocals as SunoMashupVocals
  if (req.lyrics?.trim()) return "lyrics"
  return req.instrumental === true ? "music-only" : DEFAULT_SUNO_MASHUP_VOCALS
}

/** The one song whose words a choice sings (0 or 1), or undefined when it is not one song's. */
export function sunoMashupSongOf(vocals: SunoMashupVocals): 0 | 1 | undefined {
  return vocals === "song1" ? 0 : vocals === "song2" ? 1 : undefined
}

/**
 * How many lines each song sings before the other takes over (decided
 * 2026-12-05, an advanced setting, 4 by default), where a song's words are
 * not divided into sections of their own: a block of more than eight lines
 * written without headers or blank lines, or words read from the recording.
 * A song's own sections of up to eight lines are kept whole. Only the two
 * songs' own words (`songs`) take turns, so the other choices ignore it.
 */
export const SUNO_MASHUP_LINES_PER_TURN = [2, 4, 8] as const
export type SunoMashupLinesPerTurn = typeof SUNO_MASHUP_LINES_PER_TURN[number]
export const DEFAULT_SUNO_MASHUP_LINES_PER_TURN: SunoMashupLinesPerTurn = 4

/** The number a stored or sent value names (`4` or `"4"`), or undefined when it names none of the three. */
function linesPerTurnNamed(value: unknown): SunoMashupLinesPerTurn | undefined {
  const n = typeof value === "string" && /^\s*\d+\s*$/.test(value) ? Number(value) : value
  return (SUNO_MASHUP_LINES_PER_TURN as readonly unknown[]).includes(n) ? (n as SunoMashupLinesPerTurn) : undefined
}

/** A node's or request's lines per turn, read as the default when it is missing or not one of the three. */
export function sunoMashupLinesPerTurnOf(value: unknown): SunoMashupLinesPerTurn {
  return linesPerTurnNamed(value) ?? DEFAULT_SUNO_MASHUP_LINES_PER_TURN
}

/**
 * Why a stored lines-per-turn value cannot run, or undefined when it can. A
 * missing or empty value runs as the default; a value that is set and is
 * none of the three (written into a workflow by hand or by an agent) is
 * refused, never run as the default.
 */
export function sunoMashupLinesPerTurnRefusal(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined
  if (linesPerTurnNamed(value) !== undefined) return undefined
  return `Suno Mashup: lines per turn "${String(value)}" is not one of ${SUNO_MASHUP_LINES_PER_TURN.join(", ")}`
}

/** Voice design models */
export const VOICE_DESIGN_MODELS = [
  "eleven_ttv_v3",
  "eleven_multilingual_ttv_v2",
] as const
export type VoiceDesignModel = typeof VOICE_DESIGN_MODELS[number]

/**
 * ElevenLabs' newest text-to-voice model (all languages) — the default when
 * a voice-design caller omits `model`. Single-sourced here so the route
 * (`backend/src/routes/voice-design.ts`) and the direct-API provider
 * (`backend/src/providers/elevenlabs/voice-design.ts`) can't drift.
 */
export const DEFAULT_VOICE_DESIGN_MODEL: VoiceDesignModel = "eleven_ttv_v3"

/**
 * I2I providers that take an inpainting mask (`maskUrl`, white = the area to
 * change, black = keep) as the model's own mask. The provider converts the
 * mask into the form its model reads. Every catalog entry listing the
 * `"mask"` feature (`/v1/models`, MCP `list_models`) is one of these. Nano
 * Banana 3 is one id for generation and editing: its edit (`/v1/image-to-image`,
 * Modify Image) sends the mask as the model's own, within what its catalog
 * entry's `maskedEdit` declares; Generate Image's inpaint keeps its
 * {@link IMAGE_MASK_MODE} tier.
 */
export const I2I_MASK_SUPPORT = new Set([
  "ideogram-edit",
  "flux-fill",
  "gpt-image-2-6-flare-i2i",
  "gpt-image-2-6-sunburst-i2i",
  "nano-banana-3",
])

/**
 * Mask edit tier per image-gen provider for Generate Image's inpaint (single
 * source of truth there). A model's own mask on an edit is
 * {@link I2I_MASK_SUPPORT}, read by Modify Image and `/v1/image-to-image`.
 * - "native"    → provider takes a real mask param on the inpaint (none today)
 * - "prompt"    → strong instruction editor; inject a region descriptor into the prompt
 * - "composite" → rely on the always-on server-side composite floor only
 * Floor (B·(1−M)+E·M) applies to EVERY tier, so any provider is correct.
 */
export type ImageMaskMode = "native" | "prompt" | "composite"

export const IMAGE_MASK_MODE: Record<ImageGenProvider, ImageMaskMode> = {
  "nano-banana": "prompt",
  "nano-banana-pro": "prompt",
  "nano-banana-2": "prompt",
  "nano-banana-2-lite": "prompt",
  "nano-banana-2-1": "prompt",
  "nano-banana-3": "prompt",
  "gpt-image": "prompt",
  "gpt-image-2": "prompt",
  "gpt-image-2-5-flare": "prompt",
  "gpt-image-2-5-sunburst": "prompt",
  "gpt-image-2-6-flare": "prompt",
  "gpt-image-2-6-sunburst": "prompt",
  "gpt-image-2-6-economy": "prompt",
  "seedream": "prompt",
  "seedream-5-lite": "prompt",
  "seedream-5-pro": "prompt",
  "seedream-5-flash": "prompt",
  // Served only by a route, whose lanes take no mask: a masked run is refused before anything is held.
  "muse-image-2": "composite",
  "minimax-h3-image": "prompt",
  "seedream-5-5": "prompt",
  "kling-image-4": "prompt",
  "flux-3-klein": "prompt",
  "ideogram-4-6-dev": "prompt",
  "qwen": "prompt",
  "flux-kontext": "prompt",
  "flux-kontext-max": "prompt",
  "flux": "composite",
  "flux-flex": "composite",
  "grok": "composite",
  "grok-2": "composite",
  "imagen4": "composite",
  "imagen4-fast": "composite",
  "imagen4-ultra": "composite",
  "ideogram-v3": "composite",
  "z-image": "composite",
  "wan-2.7": "composite",
  "wan-2.7-pro": "composite",
  "flux-2-klein": "composite",
  "flux-2-pro": "composite",
  "flux-2-max": "composite",
}

/** I2I providers that support a strength/denoising parameter */
export const I2I_STRENGTH_SUPPORT: Record<string, { min: number; max: number; step: number; default: number }> = {
  "ideogram-remix": { min: 0.01, max: 1, step: 0.01, default: 0.8 },
  "qwen-i2i": { min: 0, max: 1, step: 0.01, default: 0.8 },
}

/** Models that accept a seed parameter for reproducible generation */
export const SEED_SUPPORT = new Set([
  "ideogram-remix", "ideogram-v3",
  "qwen", "qwen-i2i", "qwen-edit",
  "flux", "flux-flex", "flux-i2i", "flux-pro-i2i", "flux-kontext", "flux-kontext-max",
  "flux-2-klein", "kontext-multi",
  "minimax-h3-image", "minimax-h3-image-i2i",
  "flux-3-klein", "flux-3-klein-i2i",
  "ideogram-4-6-dev", "ideogram-4-6-dev-i2i",
])

/** Ideogram models that support rendering_speed selection (TURBO/BALANCED/QUALITY) */
export const RENDERING_SPEED_SUPPORT = new Set([
  "ideogram-remix", "ideogram-v3",
])

/** Models that accept guidance_scale for controlling prompt adherence */
export const GUIDANCE_SCALE_SUPPORT: Record<string, { min: number; max: number; step: number; default: number }> = {
  "qwen-i2i": { min: 1, max: 20, step: 0.5, default: 7 },
  "qwen-edit": { min: 1, max: 20, step: 0.5, default: 7 },
}

// =====================================================================
// Video variable pricing — duration-based and audio-addon pricing
// =====================================================================

/**
 * Video models where credit cost varies by duration.
 * Maps provider key → duration tier breakpoints.
 * Values are verified by the pricing verification script (backend/scripts/verify-kie-pricing.ts).
 * TODO: Run verification script and update costs after confirming actual KIE pricing.
 */
export const DURATION_PRICED_PROVIDERS = new Set([
  "kling-3.0",
  "kling-3-omni",
  "kling",
  "kling-turbo",
  "kling-master",
  "grok-i2v",
  "wan-i2v",
  "wan",
  "hailuo-2.3-pro",
  "hailuo-2.3",
  "hailuo-standard",
  "seedance-2",
  "seedance-2-fast",
  "seedance-2-mini",
  "seedance-2-5",
  "seedance-2-5-flash",
  "seedance-2-6",
  "seedance-2-6-flash",
  "minimax-h3",
  "grok-imagine-video-1.5",
  "happyhorse",
  "happyhorse-i2v",
  "happyhorse-ref2v",
  // Wan 2.7 — per-second billing at two resolution rates, the same on both ids.
  "wan-2.7-i2v",
  "wan-2.7-t2v",
  // Wan 3.0 family — per-second billing at three resolution rates. NOTE:
  // gemini-omni-flash is deliberately ABSENT (like gemini-omni-video): the
  // Gemini Omni branch in buildVideoCreditModelIdentifier early-returns before
  // this gate is consulted.
  "wan-3",
  "wan-3-prime",
  // HappyWan / Prime — per-second billing at three resolution rates, with
  // sound on or off.
  "happywan",
  "happywan-prime",
  // Vidu Q4 — per-second billing at five resolution rates, identical on both
  // endpoints and with audio on or off.
  "vidu-q4",
  // MAGI-2 — per-second billing at 1080p, one rate on all three task models,
  // with or without sound and whatever references it carries.
  "magi-2",
  // Muse Video 2.0 — per-second billing at 720p, its one size, whatever
  // references it carries.
  "muse-video-2",
  // Kling 4.0 — per-second billing at two resolution rates (plus a reference-
  // video rate on `kling-4`, see VIDEO_REF_RATE_PROVIDERS).
  "kling-4",
  "kling-4-keyframes",
  // Kling 4.0 Flash — per-second billing at 720p, the same rate on both
  // endpoints, plus a reference-video rate (VIDEO_REF_RATE_PROVIDERS).
  "kling-4-5-preview",
  "kling-4-flash",
  // LTX 2.5 — per-second billing at each resolution, the same rate on both
  // endpoints and at every frame rate.
  "ltx-2.5-fast",
  "ltx-2.5-pro",
  // Gemini Omni Flash 1.2 — per-second billing at four resolution rates. The
  // only Omni SKU here: the per-clip SKUs price in their own branch of
  // buildVideoCreditModelIdentifier.
  "gemini-omni-flash-1-2",
  // PixVerse V6 Max — per-second billing at four quality rates, each with and
  // without native audio (the `:audio` rows, AUDIO_ADDON_PROVIDERS).
  "pixverse-v6-max",
  "pixverse-v7",
  // Seedance v1 (Lite / Pro / Pro Fast) — 5 or 10 s at each resolution.
  "bytedance-lite",
  "bytedance-pro",
  "bytedance-pro-fast",
])

/**
 * Seedance 2.0 family — shared across UI gating, payload building, and pricing.
 * Expanded whenever a new Seedance 2.x variant ships.
 */
export const SEEDANCE_2_PROVIDERS = new Set<string>([
  "seedance-2",
  "seedance-2-fast",
  "seedance-2-mini",
  // Seedance 2.5 — a later generation, but it shares the whole 2.0 capability
  // surface this set gates (frames + image/video/audio refs, adaptive aspect,
  // per-second resolution × video-ref pricing), so it belongs here. Where it
  // DIFFERS (30s ceiling, no 1080p/4K, wider ref caps) the difference is
  // carried by the per-provider maps, never by branching on this set.
  "seedance-2-5",
  // Seedance 2.5 Flash — the fast tier of 2.5, same capability surface. Its
  // own facts (480p/720p, 10/5/5 references, WAV/MP3 reference audio, no
  // draft) live in the per-provider maps, as 2.5's do.
  "seedance-2-5-flash",
  // Seedance 2.6 and 2.6 Flash — served only by a route (catalog `routeOnly`),
  // the same capability surface (frames + image/video/audio refs, adaptive
  // aspect, per-second resolution × video-ref pricing); their own facts (sizes,
  // reference caps, no draft, the 5/3 billed floor) live in the per-provider maps.
  "seedance-2-6",
  "seedance-2-6-flash",
])

export function isSeedance2Provider(provider: string | undefined): boolean {
  return !!provider && SEEDANCE_2_PROVIDERS.has(provider)
}

/**
 * Seedance models Edit Video Pro does not offer, although they are members of
 * the family it is drawn from (decided 2026-11-16: Seedance 2.5 Flash ships on
 * Generate Video, Generate Video Pro, Edit Video and Lip Sync; Edit Video Pro
 * is a separate decision). Read through {@link isEditVideoProProvider}.
 */
export const EDIT_VIDEO_PRO_HELD_BACK_PROVIDERS: ReadonlySet<string> = new Set<string>(["seedance-2-5-flash", "seedance-2-6", "seedance-2-6-flash"])

/** Whether Edit Video Pro offers this model: a Seedance 2 family member it has not held back. */
export function isEditVideoProProvider(provider: string | undefined): boolean {
  return isSeedance2Provider(provider) && !EDIT_VIDEO_PRO_HELD_BACK_PROVIDERS.has(provider!)
}

/**
 * The refusal for an Edit Video Pro run on a model it does not offer
 * ({@link isEditVideoProProvider}), or undefined: refused before anything is
 * priced or held, on the route's pricing and the workflow run alike (a stored,
 * imported or MCP-written node too). A run that names no model runs on the
 * default one, and a retired id is judged as the model it runs as.
 */
export function editVideoProProviderRefusal(provider: string | undefined): string | undefined {
  return provider !== undefined && !isEditVideoProProvider(canonicalVideoProvider(provider))
    ? `${provider} is not offered on Edit Video Pro. Pick another Edit Video Pro model.`
    : undefined
}

/**
 * MiniMax Hailuo 3 family — the KIE "minimax-h3" market model. One Nodaro id
 * covers three KIE endpoints (text-to-video / image-to-video /
 * reference-to-video); the provider layer swaps the endpoint by which inputs
 * are present. Mirrors the Seedance 2 multimodal surface (frames + image/video/
 * audio references) with a two-rate resolution lever (2K default / 768P,
 * added 2026-08-03) and per-second pricing at the selected resolution's rate.
 * Exact-membership set — NEVER match on a "minimax" prefix (the unrelated
 * Hailuo 02 id "minimax" would collide).
 */
export const MINIMAX_H3_PROVIDERS = new Set<string>([
  "minimax-h3",
])

export function isMinimaxH3Provider(provider: string | undefined): boolean {
  return !!provider && MINIMAX_H3_PROVIDERS.has(provider)
}

/** MiniMax Hailuo 3 resolution the model renders when the param is omitted or
 *  unknown — the KIE-side default. */
export const MINIMAX_H3_DEFAULT_RESOLUTION = "2K"

/**
 * SINGLE normalization for the MiniMax Hailuo 3 resolution lever (KIE wire
 * enum "768P" | "2K", default 2K) — shared by billing (credit-identifier
 * suffix, r2v compute hook, GVP per-second anchor) and the provider layer's
 * KIE forwarding. Only a case-insensitive "768p" selects the cheaper tier;
 * ANYTHING else (undefined, a stale Seedance "720p", garbage) collapses to
 * "2K" — exactly what KIE renders when the param is omitted/unknown, so the
 * billed tier can never undercut the rendered one.
 */
export function normalizeMinimaxH3Resolution(resolution: string | undefined): "768P" | "2K" {
  return resolution?.trim().toLowerCase() === "768p" ? "768P" : MINIMAX_H3_DEFAULT_RESOLUTION
}

/**
 * Wan 3.0 family — the KIE "wan/3-0-video" market model and its high-speed
 * "wan/3-0-video-prime" sibling. The two share a BYTE-IDENTICAL input schema
 * (first/last frame OR an all-purpose reference mode with images/videos/audio,
 * native `audio` boolean, 2-30s, 480P/720P/1080P, six aspect ratios with
 * `adaptive` as the default); only the per-second rate differs. Prime is the
 * FASTER tier at a higher rate — never describe it as "higher quality".
 *
 * Exact-membership set — NEVER match on a "wan" prefix: "wan", "wan-i2v",
 * "wan-turbo", "wan-flash", "wan-videoedit" and the "wan-2.7-*" ids are
 * unrelated 2.x models with a different surface (and a different reference
 * token format — see WAN_3_DOCTRINE in @nodaro/prompts).
 */
export const WAN_3_PROVIDERS = new Set<string>([
  "wan-3",
  "wan-3-prime",
])

export function isWan3Provider(provider: string | undefined): boolean {
  return !!provider && WAN_3_PROVIDERS.has(provider)
}

/**
 * HappyWan — the KIE "happywan/video" market model and its "happywan/video-prime"
 * tier: a DIFFERENT model from Wan 3.0 (never a member of
 * {@link WAN_3_PROVIDERS}). The two tiers share one input schema; only the
 * per-second rates differ (Prime also bills reference-video seconds at an input
 * rate of its own, {@link REF_VIDEO_INPUT_PRICE_HEAD}). Against Wan 3.0 it takes
 * 2-45 s or a length the model picks (`-1`, catalog `autoDuration`), 21:9, a lone
 * last frame, wider reference caps, and no seed.
 *
 * Exact-membership set — never a "wan" substring match.
 */
export const HAPPYWAN_PROVIDERS = new Set<string>([
  "happywan",
  "happywan-prime",
])

export function isHappyWanProvider(provider: string | undefined): boolean {
  return !!provider && HAPPYWAN_PROVIDERS.has(provider)
}

/**
 * Models whose KIE request is the Wan 3.0 SHAPE — built by one builder
 * (backend `providers/kie/wan-3.ts`, run by `runWan3`): an integer
 * `duration`, an uppercase `resolution` (480P / 720P / 1080P, through
 * {@link normalizeWan3Resolution}), the boolean `audio` lever, `adaptive` as the
 * default shape, and frames or reference lists (never both). Wan 3.0 / Prime
 * and HappyWan / Prime. What differs per model (lengths, the automatic length,
 * reference caps, the seed, a lone last frame, how reference seconds are
 * billed) is read from the model's own entries, never from this set.
 */
export function speaksWan3Request(provider: string | undefined): boolean {
  return isWan3Provider(provider) || isHappyWanProvider(provider)
}

/** Wan 3.0 resolution the PLATFORM renders when the param is omitted or unknown.
 *  Deliberately NOT KIE's own default (1080P): 720p is the tier the bare credit
 *  identifier prices, so the provider layer pins it to keep render == billed. */
export const WAN_3_DEFAULT_RESOLUTION = "720P"

/**
 * SINGLE normalization for the Wan 3.0 resolution lever (KIE wire enum
 * "480P" | "720P" | "1080P"). Everything INTERNAL — the catalog, QUALITY_MAP,
 * dropdowns, RESOLUTION_DURATION_PRICING keys and every emitted credit
 * identifier — stays LOWERCASE; this helper is the ONE place the uppercase wire
 * form is produced (backend KIE payload build), the twin of
 * {@link normalizeMinimaxH3Resolution}.
 *
 * Case-insensitive. Anything else (undefined, garbage, a stale "4k") collapses
 * to {@link WAN_3_DEFAULT_RESOLUTION} — the tier the default credit identifier
 * reserves — so the billed tier can never undercut the rendered one.
 */
export function normalizeWan3Resolution(resolution: string | undefined, modelKey?: string): "480P" | "720P" | "1080P" | "4K" {
  // 4K only on a model whose catalog lists it (HappyWan Prime, decided
  // 2026-12-19; any 4K spelling on it, `explicitFourKOf`): everywhere else a
  // 4K request still collapses to the default tier, as it always has.
  if (modelKey !== undefined && (MODEL_CATALOG[modelKey]?.resolutions ?? []).includes("4k")
    && (explicitFourKOf(modelKey, resolution) ?? resolution?.trim().toLowerCase()) === "4k") return "4K"
  switch (resolution?.trim().toLowerCase()) {
    case "480p": return "480P"
    case "1080p": return "1080P"
    case "720p": return "720P"
    default: return WAN_3_DEFAULT_RESOLUTION
  }
}

/**
 * Vidu Q4 family — the KIE "vidu-q4" market model. One Nodaro id covers two KIE
 * endpoints (image-to-video / reference-to-video); the provider layer picks the
 * endpoint by which inputs are wired. Exact-membership set, like the other
 * family predicates.
 */
export const VIDU_Q4_PROVIDERS = new Set<string>([
  "vidu-q4",
])

export function isViduQ4Provider(provider: string | undefined): boolean {
  return !!provider && VIDU_Q4_PROVIDERS.has(provider)
}

/** Vidu Q4 resolution the platform renders when the param is omitted or
 *  unknown — the tier the bare credit identifier prices (also KIE's own
 *  default). Never `resolutions[0]`, which is the cheaper 540p. */
export const VIDU_Q4_DEFAULT_RESOLUTION = "720p"

/**
 * SINGLE normalization for the Vidu Q4 resolution lever. The KIE wire enum is
 * LOWERCASE ("540p" | "720p" | "1080p" | "2k" | "4k") — the same spelling as
 * the catalog and every credit identifier — so this only folds case and
 * collapses anything else (undefined, garbage, a stale "480p") to
 * {@link VIDU_Q4_DEFAULT_RESOLUTION}. The provider layer sends what this
 * returns and the credit identifier bills what this returns, so the two can
 * never disagree.
 */
export function normalizeViduQ4Resolution(resolution: string | undefined): "540p" | "720p" | "1080p" | "2k" | "4k" {
  switch (resolution?.trim().toLowerCase()) {
    case "540p": return "540p"
    case "1080p": return "1080p"
    case "2k": return "2k"
    case "4k": return "4k"
    case "720p": return "720p"
    default: return VIDU_Q4_DEFAULT_RESOLUTION
  }
}

/**
 * MAGI-2 family — Sand AI's model on KIE. One Nodaro id covers three KIE task
 * models (`magi-2/text-to-video`, `magi-2/image-to-video`,
 * `magi-2/reference-to-video`); the provider layer picks one by what is wired.
 * Exact-membership set, like the other family predicates.
 */
export const MAGI_2_PROVIDERS = new Set<string>([
  "magi-2",
])

export function isMagi2Provider(provider: string | undefined): boolean {
  return !!provider && MAGI_2_PROVIDERS.has(provider)
}

/** The one resolution MAGI-2 renders, on every task model (schema enum `1080p`). */
export const MAGI_2_RESOLUTION = "1080p"

/**
 * Muse Video 2.0 — Meta's model on KIE (`muse/video-2-0`): one task model for
 * text and references (up to 20 images, 5 videos, 5 audio clips), no frame
 * fields. A start frame rides as a reference image named in the prompt as the
 * opening frame. Exact-membership set, like the other family predicates.
 */
export const MUSE_VIDEO_2_PROVIDERS = new Set<string>([
  "muse-video-2",
])

export function isMuseVideo2Provider(provider: string | undefined): boolean {
  return !!provider && MUSE_VIDEO_2_PROVIDERS.has(provider)
}

/** The one resolution Muse Video 2.0 renders (schema enum `720p`). */
export const MUSE_VIDEO_2_RESOLUTION = "720p"

/**
 * Kling 4.0 family — two Nodaro ids over KIE's two Kling 4.0 endpoints:
 * `kling-4` → `kling-4.0/reference-to-video`, `kling-4-keyframes` →
 * `kling-4.0/keyframe-to-video`. Exact-membership set.
 */
export const KLING_4_PROVIDERS = new Set<string>([
  "kling-4",
  "kling-4-keyframes",
])

export function isKling4Provider(provider: string | undefined): provider is "kling-4" | "kling-4-keyframes" {
  return !!provider && KLING_4_PROVIDERS.has(provider)
}

/** Kling 4.0 resolution rendered when the param is omitted or unknown — KIE's
 *  own default and the tier the bare credit identifier prices. */
export const KLING_4_DEFAULT_RESOLUTION = "720p"

/**
 * SINGLE normalization for the Kling 4.0 resolution lever. The KIE wire enum is
 * lowercase ("720p" | "1080p" | "4k"), the same spelling as the catalog and
 * the credit identifiers; this folds case and collapses anything else to
 * {@link KLING_4_DEFAULT_RESOLUTION}. The runner sends what this returns and
 * the credit identifier bills what this returns. `4k` renders and bills 4K
 * (decided 2026-11-22; it used to collapse to 720p).
 */
export function normalizeKling4Resolution(resolution: string | undefined): "720p" | "1080p" | "4k" {
  switch (resolution?.trim().toLowerCase()) {
    case "1080p": return "1080p"
    case "4k": return "4k"
    default: return KLING_4_DEFAULT_RESOLUTION
  }
}

/** Wan 2.7 image-to-video and text-to-video (KIE `wan/2-7-image-to-video`, `wan/2-7-text-to-video`). Exact ids: the Wan 2.7 image models are not members. */
export const WAN_27_VIDEO_PROVIDERS = new Set<string>(["wan-2.7-i2v", "wan-2.7-t2v"])

export function isWan27VideoProvider(provider: string | undefined): boolean {
  return !!provider && WAN_27_VIDEO_PROVIDERS.has(provider)
}

/** What Wan 2.7 renders when `resolution` is omitted: KIE's own default on all three video schemas. */
export const WAN_27_VIDEO_DEFAULT_RESOLUTION = "1080p"

/**
 * The resolution a Wan 2.7 video run (image-to-video, text-to-video, VideoEdit)
 * renders at: 720p when it asks for it (any case), else 1080p, the model's own
 * default. The runner always sends what this returns and the credit identifier
 * reads it, so render == billed.
 */
export function normalizeWan27VideoResolution(resolution: unknown): "720p" | "1080p" {
  return typeof resolution === "string" && resolution.trim().toLowerCase() === "720p" ? "720p" : WAN_27_VIDEO_DEFAULT_RESOLUTION
}

// Kling 3.0's id, and the clip its run renders (a leaf module, so the length readers the catalog is built on can read it too).
export { KLING_3_PROVIDER, kling3Clip, kling3SettingsAsRun, type Kling3Clip, type Kling3ClipSettings } from "./kling3-clip.js"

/** Whether a provider id is {@link KLING_3_PROVIDER}. */
export function isKling3Provider(provider: string | undefined): provider is "kling-3.0" {
  return provider === KLING_3_PROVIDER
}

/** KIE's `mode` for Kling 3.0: std = 720p, pro = 1080p, 4K. */
export type Kling3Mode = "std" | "pro" | "4K"

/**
 * The mode a Kling 3.0 run renders at: the run's own `mode` when it names one
 * (std / pro / 4K, any case), else the resolution it asks for (720p → std,
 * 1080p → pro, 4K), else pro (1080p, the model's default). The runner sends
 * what this returns and the credit identifier bills it
 * ({@link kling3PricedResolution}), so render == billed. A Generate Video
 * node or a request that sets only `resolution: "720P"` renders 720p (it
 * rendered 1080p until 2026-12-02 whatever it asked).
 */
export function kling3RenderMode(mode: unknown, resolution: unknown): Kling3Mode {
  const fromMode = typeof mode === "string" ? mode.trim().toLowerCase() : ""
  if (fromMode === "std") return "std"
  if (fromMode === "pro") return "pro"
  if (fromMode === "4k") return "4K"
  const fromRes = typeof resolution === "string" ? resolution.trim().toLowerCase() : ""
  if (fromRes === "720p") return "std"
  if (fromRes === "4k" || fromRes === "2160p" || fromRes === "uhd") return "4K"
  return "pro"
}

/** The resolution a Kling 3.0 run is priced at: its {@link kling3RenderMode}, as a price tier. */
export function kling3PricedResolution(mode: unknown, resolution: unknown): "720p" | "1080p" | "4k" {
  const m = kling3RenderMode(mode, resolution)
  return m === "std" ? "720p" : m === "4K" ? "4k" : "1080p"
}

/** Seedance v1 on KIE: Lite and Pro (text or image to video) and Pro Fast (image to video only). */
export const SEEDANCE_V1_PROVIDERS = ["bytedance-lite", "bytedance-pro", "bytedance-pro-fast"] as const
export type SeedanceV1Provider = (typeof SEEDANCE_V1_PROVIDERS)[number]
export type SeedanceV1Resolution = "480p" | "720p" | "1080p"

/** Whether a provider id is one of {@link SEEDANCE_V1_PROVIDERS}. */
export function isSeedanceV1Provider(provider: string | undefined): provider is SeedanceV1Provider {
  return (SEEDANCE_V1_PROVIDERS as readonly (string | undefined)[]).includes(provider)
}

/**
 * The resolution a Seedance v1 run renders at: the one it names (any case) when
 * the model has it, else the default of its way of running — Lite and Pro
 * render 480p from an image and 720p from text; Pro Fast renders 720p. The
 * runner sends what this returns and the credit identifier bills it, so the
 * price is always the price of the clip that is made.
 */
export function seedanceV1RenderResolution(
  provider: SeedanceV1Provider,
  nodeType: "image-to-video" | "text-to-video" | undefined,
  resolution: unknown,
): SeedanceV1Resolution {
  const asked = typeof resolution === "string" ? resolution.trim().toLowerCase() : ""
  const proFast = provider === "bytedance-pro-fast"
  if (asked === "1080p" || asked === "720p") return asked
  if (asked === "480p" && !proFast) return asked
  return proFast || nodeType === "text-to-video" ? "720p" : "480p"
}

/** The size a Hailuo run that names none renders ({@link hailuoRender}). */
export const HAILUO_DEFAULT_RESOLUTION = "768P"

/** The Hailuo models with a resolution setting, each priced per clip by length and resolution. */
export type HailuoSizedProvider = "hailuo-2.3" | "hailuo-2.3-pro" | "hailuo-standard"

/** Whether a provider id is a {@link HailuoSizedProvider}. Exact ids: `minimax` (Hailuo 02 Pro) has one size, `minimax-h3` its own rule. */
export function isHailuoSizedProvider(provider: string | undefined): provider is HailuoSizedProvider {
  return provider === "hailuo-2.3" || provider === "hailuo-2.3-pro" || provider === "hailuo-standard"
}

/**
 * The clip a Hailuo 2.3, 2.3 Pro or 02 Standard run renders. The KIE runner
 * sends what this returns and the credit identifier bills it, so render ==
 * billed:
 *  - resolution: the one asked when the model lists it (any case), else 768P,
 *    also when none is named. Hailuo 02 Standard from text is always 768P: its
 *    text-to-video endpoint takes no resolution.
 *  - seconds: 6 or 10 (6 when none is named); 6 at 1080P, whatever was asked
 *    (catalog `longClipLimit`).
 */
export function hailuoRender(
  provider: HailuoSizedProvider,
  run: { readonly resolution?: unknown; readonly duration?: number | string; readonly textOnly?: boolean },
): { resolution: string; durationSec: number } {
  const asked = typeof run.resolution === "string" ? run.resolution.trim().toUpperCase() : undefined
  const listed = provider === "hailuo-standard" && run.textOnly === true
    ? undefined
    : MODEL_CATALOG[provider]?.resolutions?.find((r) => r === asked)
  const resolution = listed ?? HAILUO_DEFAULT_RESOLUTION
  return {
    resolution,
    durationSec: videoDurationCappedAt(provider, pricedOutputDurationSec(provider, run.duration), { resolution }),
  }
}

/**
 * Kling 3 Omni (KIE `kling-3.0-omni/image-to-video` from its frames,
 * `kling-3.0-omni/reference-to-video` from reference images; the two together
 * run on Replicate, `kwaivgi/kling-v3-omni-video`: frames-with-references.ts).
 */
export const KLING_3_OMNI_PROVIDER = "kling-3-omni"

/** Whether a provider id is {@link KLING_3_OMNI_PROVIDER}. */
export function isKling3OmniProvider(provider: string | undefined): provider is "kling-3-omni" {
  return provider === KLING_3_OMNI_PROVIDER
}

/**
 * The resolution a Kling 3 Omni run renders at: 1080p when asked for (any
 * case), else 720p. Both runners send this resolution and the credit
 * identifier prices it, so the two cannot differ.
 */
export function kling3OmniResolution(resolution: unknown): "720p" | "1080p" {
  return typeof resolution === "string" && resolution.trim().toLowerCase() === "1080p" ? "1080p" : "720p"
}

/** Most in-between frames Kling 4.0 Keyframes takes (`keyframe_urls`). */
export const KLING_4_MAX_MIDDLE_FRAMES = 8

/**
 * How many frames IN ALL (start + in-between + end) Kling 4.0 Keyframes
 * accepts for a clip of `durationSec` seconds — KIE's own table
 * (docs.kie.ai/market/kling/v4-keyframe-to-video): 3s → 4, 4s → 5 … 8s → 9,
 * 9s or longer → 10. Live-verified 2026-10-23: 5 frames at 3s is a 422
 * "duration 3s allows at most 4 frames (first + keyframes + last), got 5".
 */
export function kling4KeyframeFrameCap(durationSec: number | string | undefined): number {
  // The length the run renders: the catalog's default when unset, else the
  // nearest legal second — the same funnel the price reads.
  const d = pricedOutputDurationSec("kling-4-keyframes", Number.isFinite(Number(durationSec)) ? durationSec : undefined)
  return Math.min(10, d + 1)
}

/**
 * Kling 4.0 Flash — ONE Nodaro id over KIE's two Flash endpoints
 * (`kling-4.0/flash-reference-to-video` and `kling-4.0/flash-keyframe-to-video`),
 * picked by what is wired: a start frame alone runs on the keyframe endpoint,
 * everything else on the reference endpoint (backend `kling4.ts`).
 *
 * Deliberately NOT a member of {@link KLING_4_PROVIDERS}: that set's branches
 * carry Kling 4.0's 1080p tier, its `voices` array, its Keyframes frame table
 * and its materials rule, none of which Flash has. Every place Flash shares
 * with Kling 4.0 opts in explicitly ({@link isKling4RunnerProvider}).
 */
export const KLING_4_FLASH_PROVIDER = "kling-4-flash"

export function isKling4FlashProvider(provider: string | undefined): provider is "kling-4-flash" {
  return provider === KLING_4_FLASH_PROVIDER
}

/** The one resolution Kling 4.0 Flash renders (both schemas: `720p` only). */
export const KLING_4_FLASH_RESOLUTION = "720p"

/**
 * Every id the bespoke Kling 4.0 runner serves — Kling 4.0, its Keyframes twin
 * and Flash. Read only where the three behave the same: the provider dispatch,
 * the image normalization, the editor's UI defaults (aspect `auto`, 720p, 5s).
 * Anything about resolutions, frames, voices or the materials budget asks
 * {@link isKling4Provider} or {@link isKling4FlashProvider} instead.
 */
export function isKling4RunnerProvider(provider: string | undefined): provider is "kling-4" | "kling-4-keyframes" | "kling-4-flash" {
  return isKling4Provider(provider) || isKling4FlashProvider(provider)
}

/**
 * Grok Imagine Video 1.5 — KIE `grok-imagine-video-1-5-preview`
 * (docs.kie.ai/market/grok-imagine/1-5-preview), built by the backend's bespoke
 * runner (`kie/grok-video-15.ts`). Image to video: the start frame is the exact
 * first frame, an end frame the exact last frame (one picture wired as both is
 * a seamless loop), and the Image References are up to
 * {@link GROK_VIDEO_15_MAX_MIDDLE_FRAMES} in-between frames, each placed at a
 * whole second inside the clip.
 */
export const GROK_VIDEO_15_PROVIDER = "grok-imagine-video-1.5"

export function isGrokVideo15Provider(provider: string | undefined): provider is "grok-imagine-video-1.5" {
  return provider === GROK_VIDEO_15_PROVIDER
}

/** Grok Imagine Video 1.5 resolution rendered when the param is omitted or
 *  unknown — KIE's own default and the tier the bare credit identifier prices. */
export const GROK_VIDEO_15_DEFAULT_RESOLUTION = "480p"

/**
 * SINGLE normalization for the Grok Imagine Video 1.5 resolution lever. The KIE
 * wire enum is lowercase (`480p` | `720p` | `1080p`), the same spelling as the
 * catalog and the credit identifiers; this folds case and collapses anything
 * else to {@link GROK_VIDEO_15_DEFAULT_RESOLUTION}. The runner sends what this
 * returns and the credit identifier bills what this returns.
 */
export function normalizeGrokVideo15Resolution(resolution: string | undefined): "480p" | "720p" | "1080p" {
  const r = resolution?.trim().toLowerCase()
  return r === "720p" || r === "1080p" ? r : GROK_VIDEO_15_DEFAULT_RESOLUTION
}

/** Most in-between frames Grok Imagine Video 1.5 takes (KIE `keyframes`). */
export const GROK_VIDEO_15_MAX_MIDDLE_FRAMES = 4

/**
 * PixVerse V6 Max — ONE Nodaro id over KIE's two V6 Max endpoints
 * (`pixverse-v6-max/image-to-video` with a start frame,
 * `pixverse-v6-max/text-to-video` without one), built by the backend's bespoke
 * runner (`kie/pixverse-v6-max.ts`).
 */
export const PIXVERSE_V6_MAX_PROVIDER = "pixverse-v6-max"

export function isPixverseV6MaxProvider(provider: string | undefined): provider is "pixverse-v6-max" {
  return provider === PIXVERSE_V6_MAX_PROVIDER
}

/** PixVerse V6 Max quality rendered when the param is omitted or unknown — the
 *  tier the bare credit identifier prices. Never `resolutions[0]`, the 360p
 *  preview tier. (KIE requires a quality; it has no default of its own.) */
export const PIXVERSE_V6_MAX_DEFAULT_QUALITY = "720p"

/**
 * SINGLE normalization for the PixVerse V6 Max quality lever (KIE `quality`,
 * the platform's `resolution`). The wire enum is lowercase (`360p` | `540p` |
 * `720p` | `1080p`), the same spelling as the catalog and the credit
 * identifiers; this folds case and collapses anything else to
 * {@link PIXVERSE_V6_MAX_DEFAULT_QUALITY}. The runner sends what this returns
 * and the credit identifier bills what this returns.
 */
export function normalizePixverseV6MaxQuality(resolution: string | undefined): "360p" | "540p" | "720p" | "1080p" {
  const r = resolution?.trim().toLowerCase()
  return r === "360p" || r === "540p" || r === "1080p" ? r : PIXVERSE_V6_MAX_DEFAULT_QUALITY
}

/**
 * LTX 2.5 (Fast and Pro) — ONE Nodaro id per tier over KIE's text-to-video
 * and image-to-video endpoints (picked by whether a start frame is wired),
 * built by the backend's bespoke runner (`kie/ltx-2-5.ts`). A different model
 * from LTX 2.3 (`ltx-2.3-pro` / `ltx-2.3-fast`, Replicate): exact ids, never a
 * prefix, so no LTX 2.3 branch ever reads these.
 */
export const LTX_2_5_PROVIDERS = ["ltx-2.5-fast", "ltx-2.5-pro"] as const
export type Ltx25Provider = typeof LTX_2_5_PROVIDERS[number]

export function isLtx25Provider(provider: string | undefined): provider is Ltx25Provider {
  return provider === "ltx-2.5-fast" || provider === "ltx-2.5-pro"
}

/** The LTX 2.5 resolution rendered when none is named or the one named is not
 *  the tier's own — the schemas' default, and the tier the bare credit
 *  identifier prices. */
export const LTX_2_5_DEFAULT_RESOLUTION = "1080p"

/**
 * SINGLE normalization for the LTX 2.5 resolution (KIE `resolution`, lowercase
 * `720p` | `1080p` | `1440p` on Fast, no `1440p` on Pro — the catalog's own
 * list). Folds case; anything else (a `2k`, a `4k`, Pro's missing `1440p`)
 * collapses to {@link LTX_2_5_DEFAULT_RESOLUTION}, as the catalog's
 * `unlistedResolutionRendersAs` declares. The runner sends what this returns
 * and the credit identifier bills what this returns.
 */
export function normalizeLtx25Resolution(provider: string, resolution: string | undefined): string {
  const r = resolution?.trim().toLowerCase()
  const listed = MODEL_CATALOG[provider]?.resolutions ?? []
  return r && listed.includes(r) ? r : LTX_2_5_DEFAULT_RESOLUTION
}

/**
 * How many in-between frames a Grok Imagine Video 1.5 clip of `durationSec`
 * seconds carries. The node has no per-frame time, so the frames sit at whole
 * seconds strictly inside the clip, no two on the same second (decided
 * 2026-11-11): a D-second clip has D − 1 such seconds, and KIE takes at most
 * {@link GROK_VIDEO_15_MAX_MIDDLE_FRAMES}. Frames past this count are left out
 * (the runner logs it), never refused.
 */
export function grokVideo15MiddleFrameSlots(durationSec: number | string | undefined): number {
  // The length the run renders: the catalog's default when unset, else the
  // nearest legal second — the same funnel the price reads.
  const d = pricedOutputDurationSec(GROK_VIDEO_15_PROVIDER, Number.isFinite(Number(durationSec)) ? durationSec : undefined)
  return Math.max(0, Math.min(GROK_VIDEO_15_MAX_MIDDLE_FRAMES, d - 1))
}

/**
 * How many in-between frames (the Image References of a catalog `keyframes`
 * model) a run takes, given its length and which end frames are wired —
 * undefined for a model whose references are not frames. The editor's handle
 * cap and panel count read this, so the two cannot disagree.
 *
 *   - Kling 4.0 Keyframes: the start and end frames share the clip's frame cap
 *     ({@link kling4KeyframeFrameCap}), at most {@link KLING_4_MAX_MIDDLE_FRAMES}.
 *   - Grok Imagine Video 1.5: {@link grokVideo15MiddleFrameSlots}; the start and
 *     end frames ride their own fields and take no slot.
 */
export function videoKeyframesMiddleCap(
  provider: string | undefined,
  durationSec: number | string | undefined,
  frames: { readonly hasStartFrame: boolean; readonly hasEndFrame: boolean },
): number | undefined {
  if (isGrokVideo15Provider(provider)) return grokVideo15MiddleFrameSlots(durationSec)
  if (provider === "kling-4-keyframes") {
    const ends = (frames.hasStartFrame ? 1 : 0) + (frames.hasEndFrame ? 1 : 0)
    return Math.max(0, Math.min(KLING_4_MAX_MIDDLE_FRAMES, kling4KeyframeFrameCap(durationSec) - ends))
  }
  return undefined
}

/**
 * Google Gemini Omni family — the KIE "gemini-omni-video" market model and its
 * faster "google/gemini-omni-flash-1-1" sibling. Both take the SAME
 * request shape (prompt + image_urls references, video-edit through the i2v
 * handle, 4/6/8/10s, 720p/1080p or a 4K band) and are dispatched through the
 * same runner, so every behavioural branch that used to compare against the
 * literal "gemini-omni-video" must ask this predicate instead — V2V routing,
 * the 7-slot reference quota, the mode swap and the aspect-ratio panels.
 *
 * Exact-membership set — NEVER match on a "gemini" prefix (the Gemini LLM ids
 * would collide).
 */
export const GEMINI_OMNI_PROVIDERS = new Set<string>([
  "gemini-omni-video",
  "gemini-omni-flash",
  // Own request builder and per-second price: GEMINI_OMNI_PER_SECOND_PROVIDERS.
  "gemini-omni-flash-1-2",
])

export function isGeminiOmniProvider(provider: string | undefined): boolean {
  return !!provider && GEMINI_OMNI_PROVIDERS.has(provider)
}

/** The resolution a Gemini Omni Video / Flash run is sent and priced at: the one asked when the model lists it, else 720p. */
export function geminiOmniRenderResolution(provider: string, resolution: string | undefined): string {
  return resolution !== undefined && (MODEL_CATALOG[provider]?.resolutions ?? []).includes(resolution) ? resolution : "720p"
}

/**
 * The Gemini Omni SKUs billed per second of video (Gemini Omni Flash 1.2). What
 * the family shares (V2V through the i2v handle, the panels, an edit billed on
 * its source clip) comes from {@link GEMINI_OMNI_PROVIDERS}. These differ in
 * the price: a `:<N>s:<res>` ladder, for a new clip's seconds and for an
 * edited clip's.
 */
export const GEMINI_OMNI_PER_SECOND_PROVIDERS = new Set<string>([
  "gemini-omni-flash-1-2",
])

export function isGeminiOmniPerSecondProvider(provider: string | undefined): boolean {
  return !!provider && GEMINI_OMNI_PER_SECOND_PROVIDERS.has(provider)
}

/** The longest source clip Gemini Omni Flash 1.2 takes (docs.kie.ai/market/google/gemini-omni-flash-1-2). */
export const GEMINI_OMNI_12_MAX_SOURCE_SEC = 15

/** The widest trim window a request may set on a Gemini Omni source clip, in seconds. */
export function videoSourceTrimMaxSec(provider: string | undefined): number {
  return isGeminiOmniPerSecondProvider(provider) ? GEMINI_OMNI_12_MAX_SOURCE_SEC : 10
}

/**
 * Whether a video edit on `provider` is priced by the seconds of the clip it
 * edits, so the run cuts the clip to that stretch before it sends it: every
 * Gemini Omni model. Gemini Omni Video and Flash 1.1 have rows of their own for
 * it (`:vref:<N>s`); a per-second SKU prices it on its ordinary ladder.
 */
export function geminiOmniBillsSourceClip(provider: string | undefined): boolean {
  return isGeminiOmniProvider(provider)
}

/**
 * The whole seconds a Gemini Omni Video or Flash 1.1 edit of a `clipSec` clip
 * sends and is priced on: rounded up, from 1 to the widest window the model
 * edits. A file reads a hair past its length, so up to 0.05 s over a second is
 * that second. A length nobody could read is the widest window.
 */
export function geminiOmniEditSec(provider: string | undefined, clipSec: number): number {
  const widest = videoSourceTrimMaxSec(provider)
  return Number.isFinite(clipSec) ? Math.min(widest, Math.max(1, Math.ceil(clipSec - 0.05))) : widest
}

/**
 * Video models that are CATALOGUED and priced but that Generate Video's own
 * model menu and Generate Video Pro leave out. (The editor's Models tab is built
 * from the catalog, so it lists them.)
 *
 * `kling-3-omni` was taken out while every run of it failed at the router. It
 * reaches a provider again: a node from the Models tab, a saved workflow, a
 * published app and an API or MCP request that names it run it, and its enum and
 * price rows are live.
 *
 * This lives in shared rather than as a comment in the frontend picker list
 * because more than one consumer must respect it: `deriveGvpSupportedProviders`
 * below would otherwise offer `kling-3-omni`, which passes every capability
 * check (it is i2v, takes reference images, declares durations, and carries ref
 * limits).
 *
 * Remove an entry only after verifying a live generation where the model is
 * then offered.
 */
export const VIDEO_PROVIDERS_WITHOUT_DISPATCH = new Set<string>([
  "kling-3-omni",
])

/** The SKU a stale/unsupported generate-video-pro selection snaps back to, and
 *  the one that lists first in every pro provider dropdown. */
export const GVP_DEFAULT_PROVIDER = "seedance-2"

/**
 * Generate Video Pro SUPPORT set — DERIVED FROM CAPABILITY, never hand-kept
 * (2026-08-05; was a literal `["seedance-2","seedance-2-fast","minimax-h3"]`).
 *
 * The bar is exactly what the pro engine's KEYFRAMES render method needs: the
 * model must accept a generated start still, and it must be able to carry the
 * identity/continuity reference images the anchor wave and the extend chain
 * attach. So:
 *
 *   kind "video" ∧ modes ∋ "i2v" ∧ features ∋ "reference-image" ∧ has durations
 *
 * `durations` is part of the bar because the engine SPLITS a request into
 * segments — a model that declares no duration set cannot be segmented, and a
 * silent 4–15s fallback would send lengths the provider rejects.
 *
 * Membership is cross-checked against `VIDEO_REF_LIMITS_BY_PROVIDER` below by
 * `__tests__/gvp-supported-providers.test.ts`: that map was built by the
 * 2026-06-28 audit of actual backend reference-FORWARDING paths, so a model
 * carrying the catalog flag without a forwarding path (or vice versa) fails
 * the build instead of silently advertising a capability the backend drops.
 *
 * Deliberately distinct from SEEDANCE_2_PROVIDERS, which gates CAPABILITIES
 * (ref limits, i2v params, adaptive aspect) for the whole family. The pro
 * plugin route stays tolerant of previously-saved values so in-flight
 * workflows keep running; the editor fail-safe snaps stale selections to
 * GVP_DEFAULT_PROVIDER instead.
 *
 * `seedance-2-mini` re-enters selection here (it was withdrawn by hand on
 * 2026-07-21). It qualifies on capability and is the cheapest Seedance-2 SKU,
 * which makes it the natural pick for cheap iteration on long runs.
 *
 * The ONE exception to the reference-image bar is explicit, per model: a
 * catalog `gvpWithoutReferences` (PixVerse V6 Max, decided 2026-11-12) admits
 * a model that takes a start frame but no reference images, on keyframes from
 * its start anchor or text alone. The capability bar itself is unchanged, so
 * no other start-frame-only model (wan-i2v, hailuo, bytedance) rides in.
 *
 * The other way round, a catalog `gvpExcluded` (with its reason) leaves out a
 * model that meets the bar (MAGI-2, decided 2026-11-30: its runs may take no
 * exact start frame, and the engine chains segments on exact frames) — its
 * capability fields stay what the model really takes.
 */
function deriveGvpSupportedProviders(): VideoGenProvider[] {
  const dispatchable = new Set<string>(VIDEO_GEN_PROVIDERS as readonly string[])
  const eligible = Object.values(MODEL_CATALOG)
    .filter(
      (m) =>
        m.kind === "video" &&
        (m.modes as readonly string[]).includes("i2v") &&
        (m.features?.includes("reference-image") === true || m.gvpWithoutReferences === true) &&
        (m.durations?.length ?? 0) > 0 &&
        // Must also be dispatchable by the unified video node — the pro route
        // hands the provider id straight to the app's imageToVideo.
        dispatchable.has(m.id) &&
        // A keyframes model's Image References are in-between FRAMES, so the
        // cast references a pro segment sends would land as frames.
        m.features?.includes("keyframes") !== true &&
        // ...and must be offered at all. Capability alone is not enough:
        // kling-3-omni passes every check above and the node's own menu leaves
        // it out (see VIDEO_PROVIDERS_WITHOUT_DISPATCH).
        !VIDEO_PROVIDERS_WITHOUT_DISPATCH.has(m.id) &&
        // ...and the catalog does not leave it out of the pro set, with its reason (MAGI-2).
        m.gvpExcluded === undefined &&
        // ...and it is not served only by a route: the pro engine sends its segments itself,
        // with no route decision for them, so such a model could only fail there.
        m.routeOnly !== true,
    )
    .map((m) => m.id as VideoGenProvider)

  // Dropdown order: SKUs of one model family stay adjacent (raw catalog order
  // interleaves them — minimax-h3 is authored ~340 lines above seedance-2, so
  // a flat sort would split the Seedance trio around it). Group by `series`,
  // order groups by first catalog appearance, then hoist the default's group —
  // and the default within it — to the front.
  const seriesOf = (id: string): string => MODEL_CATALOG[id]?.series ?? MODEL_CATALOG[id]?.family ?? id
  const defaultSeries = seriesOf(GVP_DEFAULT_PROVIDER)
  const order: string[] = []
  for (const id of eligible) {
    const s = seriesOf(id)
    if (!order.includes(s)) order.push(s)
  }
  const rank = (id: string): number => {
    const s = seriesOf(id)
    return s === defaultSeries ? -1 : order.indexOf(s)
  }
  return [...eligible].sort((a, b) => {
    const d = rank(a) - rank(b)
    if (d !== 0) return d
    if (a === GVP_DEFAULT_PROVIDER) return -1
    if (b === GVP_DEFAULT_PROVIDER) return 1
    return eligible.indexOf(a) - eligible.indexOf(b)
  })
}

export const GVP_SUPPORTED_PROVIDERS: readonly VideoGenProvider[] = deriveGvpSupportedProviders()

export function isGvpSupportedProvider(provider: string | undefined): boolean {
  return !!provider && (GVP_SUPPORTED_PROVIDERS as readonly string[]).includes(provider)
}

/**
 * The generate-video-pro SKUs whose transport supports the `extend` render
 * method — a continuation TAIL of the previous segment sent as a conditioning
 * reference video (KIE `reference_video_urls`, built by
 * `resolveSeedance2Inputs`).
 *
 * Derived from the catalog's `"video-reference"` feature, so a future r2v SKU
 * flows in on its own instead of needing a family predicate edited. Today this
 * resolves to exactly the Seedance-2 family + minimax-h3 — identical to the
 * hardcoded gate it replaces, so the change is behaviour-neutral.
 *
 * Every other blessed SKU renders `keyframes` only: each segment is generated
 * from its own anchor stills, nothing conditions on another segment's video.
 */
export const GVP_EXTEND_PROVIDERS: readonly VideoGenProvider[] = GVP_SUPPORTED_PROVIDERS.filter(
  (id) => MODEL_CATALOG[id]?.features?.includes("video-reference") === true,
)

export function supportsExtendRender(provider: string | undefined): boolean {
  return !!provider && (GVP_EXTEND_PROVIDERS as readonly string[]).includes(provider)
}

/**
 * The generate-video-pro SKUs that honour a strict CLOSING frame, so the
 * keyframes anchor wave generates an end still for them as well as a start
 * still. Derived from the catalog's `"end-frame"` feature — the plugin's
 * `wantEndAnchor` reads this instead of a provider-family name check.
 */
export const GVP_END_FRAME_PROVIDERS: readonly VideoGenProvider[] = GVP_SUPPORTED_PROVIDERS.filter(
  (id) => MODEL_CATALOG[id]?.features?.includes("end-frame") === true,
)

export function supportsEndAnchor(provider: string | undefined): boolean {
  return !!provider && (GVP_END_FRAME_PROVIDERS as readonly string[]).includes(provider)
}

/**
 * KEYFRAMES ANCHOR CHOICE — how much a keyframes run pins its shots to
 * pre-generated stills. The node stores this product vocabulary; the plugin
 * wire speaks its own `anchorMode`, and `resolveGvpAnchorWire` is the SINGLE
 * translation both send paths go through (canvas Run in `execute-node.ts` and
 * the DAG's `payload-builder.ts`), so the two cannot disagree about what the
 * user picked — the drift that left `renderMethod` unreachable from the canvas
 * until 2026-08-05.
 */
export const GVP_ANCHOR_CHOICES = ["auto", "start-end", "start-only", "reference"] as const

export type GvpAnchorChoice = (typeof GVP_ANCHOR_CHOICES)[number]

/** The plugin engine's own chain-mode vocabulary. */
export type GvpAnchorWireMode = "upfront" | "progressive" | "none"

/**
 * Translate the node's anchor choice into the plugin's `anchorMode` field.
 *
 * - `auto` (and absent/unknown) → `undefined`: send NOTHING, leaving the
 *   engine's own default and env flags in charge exactly as they are for
 *   callers predating this lever. Existing payloads stay byte-identical.
 * - `start-end` → `upfront`: anchors pre-generated from plan text, and the
 *   engine's own closing-frame policy applies (capability-gated, longer
 *   scenes only). Today's shipped behaviour.
 * - `start-only` → `progressive`: each start anchor is generated just-in-time
 *   from the PREVIOUS render's real last frame, and no closing still is ever
 *   pinned — so a shot can never warp its world to reach a pre-motion guess.
 * - `reference` → `none`: no frame conditioning at all; identity/location
 *   references plus the prompt carry the shot.
 *
 * Deliberately NOT emitting the per-segment `endAnchors` array: that is a
 * per-scene lever whose natural home is a per-scene surface, and emitting it
 * here would mean duplicating the plugin's `MAX_SEGMENTS` cap in this repo
 * where nothing could keep the two in step.
 */
export function resolveGvpAnchorWire(choice: string | undefined, provider?: string): GvpAnchorWireMode | undefined {
  switch (choice) {
    case "start-end":
      return "upfront"
    case "start-only":
      return "progressive"
    case "reference":
      // A model with no reference images has nothing to carry a reference-
      // driven shot (`gvpWithoutReferences`): it runs as Auto instead.
      return gvpTakesReferenceImages(provider) ? "none" : undefined
    default:
      return undefined
  }
}

/** Whether a Generate Video Pro segment can send reference images to this model. */
function gvpTakesReferenceImages(provider: string | undefined): boolean {
  if (!provider) return true // no model named: the choice is the caller's, as before
  return MODEL_CATALOG[provider]?.gvpWithoutReferences !== true
}

// ---------------------------------------------------------------------------
// SEGMENT BOUNDS — pure catalog readers. The generate-video-pro splitter (in
// three places: the plugin engine, the money closed-form, the UI estimate)
// used to hardcode `{minSeg: 4, maxSeg: 15}`, which is only correct for the
// Seedance-2 family. These are the single source every one of them reads.
// ---------------------------------------------------------------------------

/** Allowed single-segment durations (seconds, ascending) for a pro provider.
 *  Empty for anything not in the catalog — callers treat that as ineligible
 *  rather than falling back to a window the provider may reject. */
export function segmentDurationsFor(provider: string | undefined): readonly number[] {
  if (!provider) return []
  return [...(MODEL_CATALOG[provider]?.durations ?? [])].sort((a, b) => a - b)
}

/** Shortest single segment the provider can render. 0 when unknown. */
export function minSegmentSecFor(provider: string | undefined): number {
  return segmentDurationsFor(provider)[0] ?? 0
}

/** Longest single segment the provider can render — the value above which a
 *  request must split. 0 when unknown. */
export function maxSegmentSecFor(provider: string | undefined): number {
  const d = segmentDurationsFor(provider)
  return d[d.length - 1] ?? 0
}

/** True when the provider's durations are every integer between its min and
 *  max (Seedance-2 family, minimax-h3, kling-3-omni, happyhorse-ref2v). Those
 *  can use the classic arithmetic splitter; sparse providers (veo3's 4/6/8,
 *  grok-i2v's 6/10) need the discrete packer. */
export function hasContiguousSegmentDurations(provider: string | undefined): boolean {
  const d = segmentDurationsFor(provider)
  if (d.length === 0) return false
  return d.length === d[d.length - 1]! - d[0]! + 1
}

/** Most segments a run can hold for this provider at a given total cap — the
 *  dynamic replacement for the old fixed 24. 0 when the provider is unknown. */
export function maxSegmentsFor(provider: string | undefined, capSec: number): number {
  const max = maxSegmentSecFor(provider)
  return max > 0 ? Math.ceil(capSec / max) : 0
}

/**
 * Default aspect ratio for a video provider when the node carries no explicit
 * `aspectRatio`. Seedance 2.x defaults to `"adaptive"` (output matches the
 * wired input — fits the unified-inputs model); every other provider keeps the
 * historical `"16:9"`. Single source of truth so every run-default / display-
 * fallback site stays in lock-step (preview = run). Applies to ALL Seedance
 * modes incl. text-to-video — KIE accepts `adaptive` there too.
 *
 * MiniMax Hailuo 3 also defaults to `adaptive`: its r2v endpoint takes
 * `adaptive` natively (the KIE default) and its i2v endpoint has no aspect
 * param at all (inferred from the frame). Only the pure-t2v endpoint requires
 * a concrete ratio — the KIE provider layer coerces `adaptive` → `16:9` there
 * (see applyMinimaxH3Params in backend kie/video.ts).
 *
 * Wan 3.0 also defaults to `adaptive` — it is the model's own KIE default and
 * the first value in its aspect enum, so an un-set node must not silently run
 * at 16:9 while the panel displays Adaptive. HappyWan shares that default
 * ({@link speaksWan3Request}).
 */
export function defaultVideoAspectRatio(provider: string | undefined): string {
  return isSeedance2Provider(provider) || isMinimaxH3Provider(provider) || speaksWan3Request(provider)
    ? "adaptive"
    : "16:9"
}

/**
 * Google VEO family: VEO 3.1 Lite, the one tier KIE still serves (`veo3` and
 * `veo3.1` are retired and run as it, RETIRED_VIDEO_PROVIDERS). VEO goes
 * through its own KIE endpoint and image-handling path, so callers branch on
 * this in several places.
 */
export const VEO_PROVIDERS = new Set<string>([
  "veo3_lite",
])

/**
 * Whether `provider` names a VEO model. A retired VEO id (`veo3.1`, `veo3`:
 * RETIRED_VIDEO_PROVIDERS) answers true, as the model it runs as: a clip a
 * job made on it before the retirement is still a VEO generation, so its VEO
 * upscale, its extension and its in-flight reconcile read it as one.
 */
export function isVeoProvider(provider: string | undefined): boolean {
  return !!provider && VEO_PROVIDERS.has(canonicalVideoProvider(provider) as string)
}

/** KIE.ai limits for Seedance 2.0 multimodal reference arrays. */
export const SEEDANCE_2_REF_LIMITS = {
  images: 9,
  videos: 3,
  audio: 3,
} as const

/**
 * Seedance 2.5 raises every reference cap well above the 2.0 family's
 * (docs.kie.ai/market/bytedance/seedance-2-5): 30 images, 10 videos, 10 audio.
 * Kept as its own constant rather than widening {@link SEEDANCE_2_REF_LIMITS}
 * so the 2.0 SKUs can't silently start advertising caps KIE rejects for them.
 */
export const SEEDANCE_2_5_REF_LIMITS = {
  images: 30,
  videos: 10,
  audio: 10,
} as const

/**
 * Seedance 2.5 Flash's reference caps (docs.kie.ai/market/bytedance/seedance-2-5-flash):
 * 10 images, 5 videos, 5 audio clips. Its own constant: Flash is the fast tier
 * of 2.5, but its caps are lower than 2.5's.
 */
export const SEEDANCE_2_5_FLASH_REF_LIMITS = {
  images: 10,
  videos: 5,
  audio: 5,
} as const

/**
 * KIE r2v REFERENCE-VIDEO MINIMUM (seconds) for the Seedance 2.0 family — the
 * provider hard-rejects shorter reference clips with a 400 BEFORE generation:
 * "the parameter video duration (seconds) specified in the request must be
 * greater than or equal to 1.8 for model dreamina-seedance-2-0-fast in r2v"
 * (2026-07-13, job dbf95612 — every 1.0s continuation tail failed
 * deterministically). Mirror of the reference-AUDIO maximum below.
 */
export const SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC = 1.8

/**
 * The continuation-reference length (seconds) every Seedance-2 chaining
 * feature actually cuts — extend-node tails, generate-video-pro segment
 * tails, edit-video-pro refOut/refIn brackets — AND the length the gvp/evp
 * credit formulas bill per continuation join. Clears the provider floor
 * above with margin while staying short enough to keep the model focused on
 * continuing the boundary motion instead of re-staging the whole clip.
 * Guarded ≥ floor by model-constants tests; the plugin repo carries a twin
 * constant guarded by its own tests — keep the two in sync.
 */
export const SEEDANCE_2_CONTINUATION_REF_SEC = 2

/**
 * Trim-stitch parameters for the Seedance Extend Video providers
 * (`seedance-2-5-extend`, `seedance-2-0-extend`; spike-validated 2026-06-11):
 * the model's extension output wobbles for its first ~3 frames and the source
 * tail's last ~4 frames lead into it; dropping both and butt-joining yields a
 * seam SMOOTHER than ordinary in-clip motion (PSNR 34.4dB vs 30.6dB
 * adjacent-frame baseline). The 0.15s timeline-anchored audio fades kill
 * boundary clicks without shifting sync (combineVideos cut+crossfade path).
 */
export const SEEDANCE_2_EXTEND_STITCH = {
  /** Frames dropped from the END of the source clip (smart-cut FALLBACK —
   *  used only when the PSNR boundary matcher finds no genuine match). */
  trimTailFrames: 4,
  /** Frames dropped from the START of the generated extension (smart-cut
   *  fallback, see above). */
  trimHeadFrames: 3,
  /** Boundary audio fade length (seconds), timeline-preserving. */
  audioFadeSec: 0.15,
  /** Seconds of the source's TAIL passed as the @video_1 reference — short
   *  keeps the model focused on continuing the boundary motion; the value is
   *  floored by SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC (the original spike's 1s
   *  tail is now provider-rejected). */
  referenceTailSeconds: SEEDANCE_2_CONTINUATION_REF_SEC,
} as const

/**
 * Per-provider max reference-audio duration (seconds) for Seedance 2.0 r2v
 * (audio-driven image-to-video). KIE rejects longer clips with a 400 BEFORE
 * generation (e.g. "audio duration must be ≤ 15.2 for dreamina-seedance-2-0-fast
 * in r2v"). Data-driven: only providers with a VERIFIED limit are listed, so an
 * unknown provider is never false-rejected.
 *   - seedance-2-fast: 15.2s (verified against KIE).
 *   - seedance-2 (non-fast): limit unverified → not enforced yet (add after
 *     confirming via docs.kie.ai).
 */
export const SEEDANCE_2_R2V_MAX_AUDIO_SEC_BY_PROVIDER: Record<string, number> = {
  "seedance-2-fast": 15.2,
  // Seedance 2.5 — documented hard limit: each reference audio 2-30s, ≤15 MB
  // per file (docs.kie.ai/market/bytedance/seedance-2-5).
  "seedance-2-5": 30,
  // Seedance 2.5 Flash — the same documented 2-30s per clip, ≤15 MB
  // (docs.kie.ai/market/bytedance/seedance-2-5-flash).
  "seedance-2-5-flash": 30,
  "seedance-2-6": 30,
  "seedance-2-6-flash": 30,
  // MiniMax Hailuo 3 — documented hard limit: each reference audio segment
  // 2-15s, ≤15s total (docs.kie.ai/market/minimax-h3/reference-to-video).
  "minimax-h3": 15,
  // Wan 3.0 family — documented hard limit: each reference audio clip 1-15s,
  // ≤15s combined (docs.kie.ai/market/wan/3-0-video).
  "wan-3": 15,
  "wan-3-prime": 15,
  // HappyWan / Prime — each reference audio clip 2-45s, ≤45s combined
  // (docs.kie.ai/market/happywan/video and /video-prime).
  "happywan": 45,
  "happywan-prime": 45,
  "pixverse-v7": 30,
}

/** The verified r2v reference-audio cap (seconds) for a provider, or null when
 *  none is enforced. */
export function seedance2AudioLimitSec(provider: string | undefined): number | null {
  if (!provider) return null
  return SEEDANCE_2_R2V_MAX_AUDIO_SEC_BY_PROVIDER[provider] ?? null
}

/**
 * First reference-audio duration (seconds) that exceeds the provider's r2v cap,
 * or null when all are within limit (or the provider has no enforced cap).
 * Non-finite durations (probe failures) are ignored. Used to reject over-long
 * audio BEFORE submitting to the provider — which would otherwise 400.
 */
export function findSeedance2AudioOverLimit(
  provider: string | undefined,
  durationsSec: readonly number[],
): number | null {
  const limit = seedance2AudioLimitSec(provider)
  if (limit === null) return null
  for (const d of durationsSec) {
    if (Number.isFinite(d) && d > limit) return d
  }
  return null
}

/** A provider's documented contract for each REFERENCE AUDIO clip. */
export interface RefAudioRule {
  /** Accepted containers, as ffprobe's `format_name` spells them ("mp3"). */
  formats?: readonly string[]
  /**
   * A clip outside `formats` is converted to this format before it is sent,
   * instead of refused (decided 2026-11-16 for Seedance 2.5 Flash). Its length
   * is still checked.
   */
  convertsTo?: "mp3"
  minSec?: number
  maxSec?: number
  /** The most seconds all the reference audio of a request may play, together. */
  maxTotalSec?: number
}

/**
 * Reference-audio rules that apply on EVERY lane — the video routes' preHandler
 * and the DAG's `executeWorkerNode` both run `checkRefAudioRules` before any
 * reservation, so a clip the provider would refuse never costs a run.
 *
 * Data-driven like VIDEO_REF_VIDEO_DURATION_LIMITS: only providers with a
 * DOCUMENTED rule are listed. (The older max-only
 * SEEDANCE_2_R2V_MAX_AUDIO_SEC_BY_PROVIDER above is checked by the routes
 * alone.)
 *
 * Vidu Q4: "MP3 only, each 3-12 seconds and up to 50 MB"
 * (docs.kie.ai/market/vidu-q4/reference-to-video). Nothing converts a clip for
 * it, so a WAV / M4A from the audio tray is refused with a clear message rather
 * than failing at the provider.
 */
export const VIDEO_REF_AUDIO_RULES: Record<string, RefAudioRule | undefined> = {
  "vidu-q4": { formats: ["mp3"], minSec: 3, maxSec: 12 },
  // Seedance 2.5 Flash: "Format: wav, mp3", each clip 2-30 seconds, "total
  // duration of reference audio must not exceed 30 seconds"
  // (docs.kie.ai/market/bytedance/seedance-2-5-flash). A clip in another format
  // is converted to MP3 before it is sent (decided 2026-11-16); its length is
  // still refused before anything is held. Seedance 2.5 itself also takes AAC
  // and OGG, so it has no row here.
  "seedance-2-5-flash": { formats: ["wav", "mp3"], convertsTo: "mp3", minSec: 2, maxSec: 30, maxTotalSec: 30 },
  // Seedance 2.6 and 2.6 Flash (served only by a route): 2–30 s a clip and 30 s together, as 2.5 Flash.
  "seedance-2-6": { formats: ["wav", "mp3"], convertsTo: "mp3", minSec: 2, maxSec: 30, maxTotalSec: 30 },
  "seedance-2-6-flash": { formats: ["wav", "mp3"], convertsTo: "mp3", minSec: 2, maxSec: 30, maxTotalSec: 30 },
  // MAGI-2: "Reference audio clips: up to 5 public URLs (MP3 / WAV). Each clip
  // must be 2–30 seconds long, and all reference audio clips together at most
  // 30 seconds" (docs.kie.ai MAGI-2 reference-to-video). A clip in another
  // format is converted to MP3 before it is sent, as on Seedance 2.5 Flash.
  "magi-2": { formats: ["wav", "mp3"], convertsTo: "mp3", minSec: 2, maxSec: 30, maxTotalSec: 30 },
  // HappyWan / Prime: "Up to 10 reference audio URLs (MP3 / WAV; each 2–45
  // seconds, up to 15 MB) … The total duration of the reference audio must not
  // exceed 45 seconds" (docs.kie.ai/market/happywan/video and /video-prime).
  // Another format is converted to MP3 before it is sent, as on MAGI-2.
  "happywan": { formats: ["wav", "mp3"], convertsTo: "mp3", minSec: 2, maxSec: 45, maxTotalSec: 45 },
  "happywan-prime": { formats: ["wav", "mp3"], convertsTo: "mp3", minSec: 2, maxSec: 45, maxTotalSec: 45 },
  "pixverse-v7": { formats: ["mp3", "m4a", "wav"], minSec: 3, maxSec: 30, maxTotalSec: 30 },
  // Seed Audio 1.5 dialogue and video to audio: "up to 6 reference voice URLs
  // (MP3 / WAV, 2-30 s and up to 15 MB each, 180 s in total)"
  // (docs.kie.ai/market/bytedance/seed-audio-1-5-text-to-audio and
  // -video-to-audio). Another format is converted to MP3 before it is sent.
  "seed-audio-1-5": { formats: ["wav", "mp3"], convertsTo: "mp3", minSec: 2, maxSec: 30, maxTotalSec: 180 },
  "seed-audio-1-5-v2a": { formats: ["wav", "mp3"], convertsTo: "mp3", minSec: 2, maxSec: 30, maxTotalSec: 180 },
}

/** One probed reference-audio clip. A field the probe could not read is absent. */
export interface RefAudioProbe {
  /** ffprobe `format_name`, split on commas ("mp3", "wav", "mov,mp4,m4a,…"). */
  formatNames?: readonly string[]
  durationSec?: number
}

export type RefAudioCheck =
  | { ok: true }
  | { ok: false; code: "audio_format_unsupported" | "audio_too_short" | "audio_too_long" | "audio_total_too_long"; message: string }

/**
 * Check probed reference-audio clips against {@link VIDEO_REF_AUDIO_RULES}.
 * An unreadable field is IGNORED, never rejected — a probe blip must not block
 * a legal run (the provider still has the final say).
 */
export function checkRefAudioRules(
  provider: string | undefined,
  probes: readonly RefAudioProbe[],
  /**
   * Whether a clip outside `formats` can be converted on this install
   * (`convertsTo`). An install whose stored files no outside provider can
   * fetch cannot send a converted copy, so there the format is refused, before
   * anything is held, as on a rule that does not convert. Default: it can.
   */
  opts: { readonly canConvert?: boolean } = {},
): RefAudioCheck {
  const rule = provider ? VIDEO_REF_AUDIO_RULES[provider] : undefined
  if (!rule) return { ok: true }
  const converts = !!rule.convertsTo && opts.canConvert !== false
  let totalSec = 0
  for (const [i, p] of probes.entries()) {
    const n = i + 1
    if (rule.formats && !converts && p.formatNames && p.formatNames.length > 0 && !p.formatNames.some((f) => rule.formats!.includes(f))) {
      const want = rule.formats.map((f) => f.toUpperCase()).join(" or ")
      return { ok: false, code: "audio_format_unsupported", message: `Reference audio ${n} must be ${want} for this model. Convert the clip to ${want} and try again.` }
    }
    const d = p.durationSec
    if (d === undefined || !Number.isFinite(d) || d <= 0) continue
    totalSec += d
    if (rule.minSec !== undefined && d < rule.minSec) {
      return { ok: false, code: "audio_too_short", message: `Reference audio ${n} is too short for this model: ${d.toFixed(1)}s is under the ${rule.minSec}s minimum.` }
    }
    if (rule.maxSec !== undefined && d > rule.maxSec) {
      return { ok: false, code: "audio_too_long", message: `Reference audio ${n} is too long for this model: ${d.toFixed(1)}s exceeds the ${rule.maxSec}s limit. Please use a shorter audio clip.` }
    }
  }
  if (rule.maxTotalSec !== undefined && totalSec > rule.maxTotalSec) {
    return { ok: false, code: "audio_total_too_long", message: `The reference audio is too long for this model: ${totalSec.toFixed(1)}s together exceeds the ${rule.maxTotalSec}s limit. Use fewer or shorter clips.` }
  }
  return { ok: true }
}

/**
 * Per-provider connection caps for the typed reference handles on Generate Video
 * AND the cap for the server-side `connectedReferences` assembly (`imageCap`).
 *
 * The KEY SET is bound 1:1 to MODEL_CATALOG (kind:"video" + features:
 * ["reference-image"]) by the drift guard in `__tests__/video-ref-limits.test.ts`:
 * adding a ref-capable video model to the catalog without a cap here — or a cap
 * here without the catalog flag — fails CI. So the CATALOG is the single source
 * for "is this model ref-capable", and this map is the single source for the
 * NUMERIC caps (sourced from the provider configs, see per-line notes).
 * Providers absent from the map = 0 caps (the popover dims the handle with
 * "Not supported by [Model]"; the API assembly strips `{image:N}` tokens).
 */
export const VIDEO_REF_LIMITS_BY_PROVIDER: Record<
  string,
  {
    images?: number
    videos?: number
    audio?: number
    characters?: number
    voices?: number
    /**
     * A request that sends more images, videos or audio clips than the caps
     * above is REFUSED on the API and MCP, before anything is held, instead of
     * sending the first ones (decided 2026-11-16 for Seedance 2.5 Flash; read
     * through `videoReferencesOverLimitProblem`). The editor trims what its
     * Run sends to the caps first (`trimVideoReferencesToLimits`), and a
     * workflow run keeps the provider's trim, so neither is refused.
     */
    requestRefusesOverLimit?: true
    /**
     * Reference audio rides only beside something to see: a request whose
     * send would carry audio with no start or end frame, reference image or
     * reference video (a voiced run's dialogue track counts as its audio) is
     * refused before anything is held, naming it. Read for a model served only
     * by a route, whose route takes no audio-alone request (decided 2026-12-21).
     */
    audioNeedsVisual?: true
    /**
     * Cap on ALL materials together (images + videos + characters + audio),
     * when the provider counts them as one budget (Kling 4.0: 15). Absent ⇒
     * no combined cap beyond the per-kind ones — and, for a model declaring
     * `characters`, the Gemini Omni input-unit budget applies instead
     * (`videoCharacterRefProblem`).
     */
    materials?: number
    /**
     * The model's `characters` draw on no input budget of their own: they do
     * not count toward the `images` cap or the image + video quota (Gemini
     * Omni Flash 1.2: "Character images do not count toward the
     * reference-image quota"). Absent ⇒ a model declaring `characters` (and no
     * `materials`) spends them from the Gemini Omni 7-unit budget
     * (`videoCharacterRefProblem`). The cap on `characters` and the frame
     * exclusion still apply.
     */
    charactersOutsideImageBudget?: true
    /**
     * A scope for the model's cached character ids (and their voice
     * personas): the provider layer keys its id cache by it too, so an id
     * minted for this model is never served to another model, nor the other
     * way round. Absent ⇒ the unscoped cache shared by the Gemini Omni models
     * from before (their keys stay as they were). Set on Gemini Omni Flash 1.2
     * because whether an id minted for 1.1 works on 1.2 is unverified
     * (decided 2026-11-17).
     */
    characterIdScope?: string
    /**
     * Reference audio rides ON a character subject (its voice), not as a
     * material of its own: clip N belongs to wired character N, in the order
     * the characters arrive, and takes no seat in `materials`. A character with
     * fewer than 2 images is no subject and cannot carry a voice, so its clip
     * is dropped, as is a clip past the last character (Kling 4.0 Flash: KIE
     * `elements[].voice_url`, no standalone `voices`).
     */
    audioBindsToCharacters?: true
    /**
     * How many of the `characters` may be VIDEO subjects — a character made
     * from a short clip of itself (`characterReferences[].videoUrl`) instead of
     * images. The clip counts as one of the `videos` too: the provider caps
     * reference videos and video subjects together. Absent ⇒ none (any other
     * model refuses a character video). Each clip's own length is
     * `VIDEO_CHARACTER_CLIP_DURATION_LIMITS`.
     */
    videoCharacters?: number
    /**
     * The provider bills a video subject's clip as reference-video seconds
     * (its with-video rate on output + input), so the run is priced as a
     * reference-video run with the clip among its input seconds. Absent ⇒ a
     * video subject is priced like an image subject: it adds no input seconds
     * and does not move the run onto the reference-video rate (its clip still
     * counts toward the `videos` cap and the reference videos' total length).
     * Read through `videoCharacterClipsBilledAsReferenceVideo`.
     *
     * No model sets it today: Kling 4.0 and Kling 4.0 Flash, both measured,
     * bill a video subject like an image subject (decided 2026-11-14). It stays
     * for a model whose provider bills the clip, so that model declares it here
     * and every price path follows.
     */
    videoCharactersBillAsReferenceVideo?: true
  } | undefined
> = {
  // Seedance 2 — full multimodal caps.
  "seedance-2": { ...SEEDANCE_2_REF_LIMITS },
  "seedance-2-fast": { ...SEEDANCE_2_REF_LIMITS },
  "seedance-2-mini": { ...SEEDANCE_2_REF_LIMITS },
  // Seedance 2.5 — wider caps than the 2.0 family (30 / 10 / 10).
  "seedance-2-5": { ...SEEDANCE_2_5_REF_LIMITS },
  // Seedance 2.5 Flash — lower caps than 2.5 (10 / 5 / 5).
  "seedance-2-5-flash": { ...SEEDANCE_2_5_FLASH_REF_LIMITS, requestRefusesOverLimit: true },
  // Seedance 2.6 (30 / 10 / 10) and 2.6 Flash (10 / 5 / 5), served only by a route: a request
  // over a cap is refused before anything is held (the route takes no trimmed request either),
  // and so is reference audio with nothing to see (their route has no audio-alone mode).
  "seedance-2-6": { ...SEEDANCE_2_5_REF_LIMITS, requestRefusesOverLimit: true, audioNeedsVisual: true },
  "seedance-2-6-flash": { ...SEEDANCE_2_5_FLASH_REF_LIMITS, requestRefusesOverLimit: true, audioNeedsVisual: true },
  // MiniMax Hailuo 3 — identical multimodal caps (9 images / 3 videos / 3
  // audio per docs.kie.ai/market/minimax-h3/reference-to-video). Note: input
  // images beyond the first 5 are charged — see the minimax-h3 credit helper
  // in backend ee/billing.
  "minimax-h3": { ...SEEDANCE_2_REF_LIMITS },
  // Wan 3.0 family — all-purpose reference mode: up to 10 images / 5 videos
  // (each 1-15s, ≤15s combined) / 5 audio clips (each 1-15s, ≤15s combined).
  // The reference arrays are mutually EXCLUSIVE with first/last frame at the
  // provider (docs.kie.ai/market/wan/3-0-video).
  "wan-3": { images: 10, videos: 5, audio: 5 },
  "wan-3-prime": { images: 10, videos: 5, audio: 5 },
  // HappyWan / Prime — up to 50 images / 10 videos (each 2-45s, ≤45s
  // combined) / 10 audio clips (each 2-45s, ≤45s combined). The reference lists
  // are mutually EXCLUSIVE with first/last frame at the provider
  // (docs.kie.ai/market/happywan/video and /video-prime).
  "happywan": { images: 50, videos: 10, audio: 10 },
  "happywan-prime": { images: 50, videos: 10, audio: 10 },
  "pixverse-v7": { images: 30, videos: 5, audio: 5, requestRefusesOverLimit: true, videoCharactersBillAsReferenceVideo: true },
  // Vidu Q4 — reference-to-video takes 1-15 reference images and up to 3
  // reference audio clips (MP3 only, each 3-12s — VIDEO_REF_AUDIO_RULES), and
  // no reference videos (docs.kie.ai/market/vidu-q4/reference-to-video).
  "vidu-q4": { images: 15, audio: 3 },
  // MAGI-2 — reference-to-video takes up to 10 images, 5 videos and 5 audio
  // clips; frames are not taken beside them (wired frames join the images). A
  // request with more is refused before anything is held.
  "magi-2": { images: 10, videos: 5, audio: 5, requestRefusesOverLimit: true },
  // Muse Video 2.0 — up to 20 images, 5 videos and 5 audio clips
  // (docs.kie.ai/market/muse/video-2-0). A start frame rides as one of the
  // images (the model has no frame field). A request with more is refused
  // before anything is held.
  "muse-video-2": { images: 20, videos: 5, audio: 5, requestRefusesOverLimit: true },
  // Multi-image reference providers.
  // `characters` = the dedicated identity input (KIE `character_ids`, max 3).
  // It is NOT an image-reference lane: it draws from the SAME 7-unit budget as
  // `images` (images + 2×videos + character units ≤ 7) — see
  // `video-character-refs.ts`, the one place that budget is computed.
  // `voices` = distinct audio personas per task (`audio_ids`, max 3). NOT part
  // of the 7-unit quota: audio ids are a separate input.
  "gemini-omni-video": { images: 7, videos: 1, characters: 3, voices: 3 },
  // Gemini Omni Flash 1.1 — identical quota to the pro sibling
  // (images + 2×videos + character_ids ≤ 7).
  "gemini-omni-flash": { images: 7, videos: 1, characters: 3, voices: 3 },
  // Gemini Omni Flash 1.2 — up to 6 images, one source video, and images +
  // 2 for a video ≤ 7, so 5 images beside a video (the request builder holds
  // that). `character_ids` max 2, OUTSIDE that image quota (its schema:
  // "Character images do not count toward the reference-image quota"), never
  // beside a first/last frame (decided 2026-11-17). No `audio_ids` in its task
  // schema: no voices.
  "gemini-omni-flash-1-2": { images: 6, videos: 1, characters: 2, charactersOutsideImageBudget: true, characterIdScope: "gemini-omni-flash-1-2" },
  "kling-3-omni": { images: 7 },     // catalog/docs: "end frame + up to 7 reference images"
  // Kling 4.0 Reference — 10 images, 5 videos, 7 subjects (`characters`,
  // KIE `elements`) and 3 voices (reference audio, KIE `voices`), 15 in all
  // (docs.kie.ai/market/kling/v4-reference-to-video). A wired start frame takes
  // one of the 10 image slots. No `voices` key: that names Gemini Omni's
  // preset personas, which Kling does not take.
  // Of the 7 subjects, at most 3 may be video subjects (a 3-8 s clip each), and
  // reference videos plus video subjects are at most 5. A video subject is
  // billed like an image subject (measured, decided 2026-11-14), as on Flash:
  // no `videoCharactersBillAsReferenceVideo`.
  "kling-4": { images: 10, videos: 5, audio: 3, characters: 7, materials: 15, videoCharacters: 3 },
  // Kling 4.0 Keyframes — the Image References are the in-between frames
  // (`keyframe_urls`, max 8; the clip's duration lowers the cap, see
  // kling4KeyframeFrameCap). No reference videos or audio.
  "kling-4-keyframes": { images: KLING_4_MAX_MIDDLE_FRAMES },
  // Kling 4.0 Flash (reference endpoint) — 10 images, 5 videos, 7 subjects,
  // 15 in all (docs.kie.ai/market/kling/v4-flash-reference-to-video). No
  // standalone voices: reference audio clip N becomes wired character N's voice
  // (`voice_url`) when that character is a subject (2-4 images), so at most one
  // per character (7) and none takes a material seat. A wired start frame takes one of the 10 image slots when it
  // runs on this endpoint. A video subject is billed like an image subject
  // (measured, decided 2026-11-14): no `videoCharactersBillAsReferenceVideo`.
  "kling-4-flash": { images: 10, videos: 5, audio: 7, characters: 7, materials: 15, audioBindsToCharacters: true, videoCharacters: 3 },
  // Kling 4.5 Preview (decided 2026-12-27) — its reference request takes 1-9
  // pictures and nothing else (docs.kie.ai/market/kling/v4-5-preview-reference-to-video);
  // a wired start or end frame takes one of the 9 seats each, after the
  // caller's own pictures. A longer list keeps its first ones (as on Kling 4.0).
  "kling-4-5-preview": { images: 9 },
  "grok-i2v": { images: 7 },         // backend kie/models.ts maxRefImages: 7
  "happyhorse-ref2v": { images: 9 }, // backend kie/models.ts maxRefImages: 9
  // VEO 3.1 Lite — REFERENCE_2_VIDEO path caps refs at 3 (kie/video.ts slices
  // to this number). KIE's docs: "REFERENCE_2_VIDEO supports veo3_lite".
  "veo3_lite": { images: 3 },
  // Grok Imagine Video 1.5 — the Image References are its in-between frames
  // (KIE `keyframes`, max 4; the clip's length lowers the count, see
  // grokVideo15MiddleFrameSlots). They are frames only, never `image_urls`
  // references, and need the start frame. No reference videos or audio.
  "grok-imagine-video-1.5": { images: GROK_VIDEO_15_MAX_MIDDLE_FRAMES },
  // NOTE: wan-i2v / hailuo-2.3[-pro] / bytedance-pro[-fast] are deliberately
  // ABSENT. The 2026-06-28 audit (video-reference-features.test.ts) verified
  // backend reference-forwarding paths and these i2v models have none — a
  // single image_url start frame only. Advertising a ref cap would silently
  // drop the user's references (grok-imagine-video-1.5 had that bug before its
  // in-between frames were wired). Add only with a verified provider path + the
  // catalog `reference-image` feature.
}

/**
 * The LEGACY FLOOR of the video routes' flat reference lists: the one bound
 * every model's `referenceImageUrls` / `referenceVideoUrls` /
 * `referenceAudioUrls` (and their caption lists) were held to before any model
 * declared a wider cap — 30 images, 10 videos, 10 audio clips. A model whose
 * own cap is lower still takes a list up to it and keeps its first ones, as it
 * always has. Kept until every model refuses a request over its own cap
 * (decided 2026-12-09: adding a model with a wider cap changes what no other
 * model does with a request); refusing over-limit references on every model is
 * a separate change.
 */
export const VIDEO_REF_LEGACY_WIRE_FLOOR: Readonly<{ images: number; videos: number; audio: number }> = Object.freeze({
  images: 30,
  videos: 10,
  audio: 10,
})

/**
 * The longest flat reference lists a video request on `provider` may send:
 * per kind, the larger of the model's own cap in
 * {@link VIDEO_REF_LIMITS_BY_PROVIDER} and {@link VIDEO_REF_LEGACY_WIRE_FLOOR}
 * (an unknown or absent provider gets the floor). Only a model that declares a
 * cap above the floor (HappyWan's 50 images) is held to more than the floor,
 * so every other model answers a request exactly as it did before that model
 * was added. The video routes refuse a longer list in their body schema, with
 * the same 400 the floor always gave; each model's own cap still holds below
 * it (`videoReferencesOverLimitProblem` refuses where the model declares
 * `requestRefusesOverLimit`, the input resolvers keep the first ones otherwise).
 */
export function videoRefWireCaps(provider: string | undefined): { images: number; videos: number; audio: number } {
  const row = provider ? VIDEO_REF_LIMITS_BY_PROVIDER[provider] : undefined
  return {
    images: Math.max(VIDEO_REF_LEGACY_WIRE_FLOOR.images, row?.images ?? 0),
    videos: Math.max(VIDEO_REF_LEGACY_WIRE_FLOOR.videos, row?.videos ?? 0),
    audio: Math.max(VIDEO_REF_LEGACY_WIRE_FLOOR.audio, row?.audio ?? 0),
  }
}

/** The longest `kind` list {@link videoRefWireCaps} allows on any model. */
function widestVideoRefWireCap(kind: "images" | "videos" | "audio"): number {
  return Math.max(VIDEO_REF_LEGACY_WIRE_FLOOR[kind], ...Object.keys(VIDEO_REF_LIMITS_BY_PROVIDER).map((p) => videoRefWireCaps(p)[kind]))
}

/**
 * The outer bound of the video routes' flat reference lists and their
 * index-aligned caption lists, whatever the model: the longest list
 * {@link videoRefWireCaps} allows on any model. It only bounds what a body may
 * carry before its provider is read; the per-model bound
 * ({@link videoRefWireCaps}) is what a request is held to.
 */
export const VIDEO_REF_WIRE_MAX: Readonly<{ images: number; videos: number; audio: number }> = Object.freeze({
  images: widestVideoRefWireCap("images"),
  videos: widestVideoRefWireCap("videos"),
  audio: widestVideoRefWireCap("audio"),
})

/** Per-reference-video duration bounds, in seconds. */
export interface RefVideoDurationLimit {
  minSec: number
  maxSec: number
  /** Cap on the SUM of all reference-video durations, when the provider has one. */
  maxTotalSec?: number
  /** Cap on the reference videos' summed seconds PLUS the requested output seconds, when the provider has one. */
  maxWithOutputSec?: number
}

/** How many reference images, videos and audio clips a request sends. `frames` counts a start / end frame that joins the image list when any reference is sent. */
export interface VideoReferenceCounts {
  images: number
  videos: number
  audio: number
  frames?: number
}

/**
 * The refusal for a request that sends more references than the model takes,
 * on a model that refuses rather than trims (`requestRefusesOverLimit`), or
 * undefined. A start or end frame joins the image list once any reference is
 * sent (`resolveSeedance2Inputs`), so it counts toward the image cap then.
 */
export function videoReferencesOverLimitProblem(provider: string | undefined, counts: VideoReferenceCounts): string | undefined {
  const row = provider ? VIDEO_REF_LIMITS_BY_PROVIDER[provider] : undefined
  if (!row?.requestRefusesOverLimit) return undefined
  if (provider === "pixverse-v7" && counts.audio && !counts.images && !counts.videos && !counts.frames) return "PixVerse V7 Fusion needs an image or video with reference audio."
  const anyReference = counts.images + counts.videos + counts.audio > 0
  const images = counts.images + (anyReference ? (counts.frames ?? 0) : 0)
  const checks: Array<[number, number | undefined, string]> = [
    [images, row.images, anyReference && (counts.frames ?? 0) > 0 ? "images (a start or end frame counts as one)" : "images"],
    [counts.videos, row.videos, "videos"],
    [counts.audio, row.audio, "audio clips"],
  ]
  for (const [n, cap, noun] of checks) {
    if (cap !== undefined && n > cap) {
      return `${provider} takes at most ${cap} reference ${noun}; this request sends ${n}. Remove ${n - cap}.`
    }
  }
  return undefined
}

/**
 * The references the editor's Run sends a model that refuses an over-limit
 * request: the first ones, up to its caps — images less the frames that join
 * them — so an editor run is never refused for references a model switch left
 * wired (decided 2026-11-16). Every other model's lists come back as they are
 * (the provider keeps its own trim).
 */
export function trimVideoReferencesToLimits<T>(
  provider: string | undefined,
  refs: { images?: readonly T[]; videos?: readonly T[]; audio?: readonly T[]; frames?: number },
): { images?: T[]; videos?: T[]; audio?: T[] } {
  const row = provider ? VIDEO_REF_LIMITS_BY_PROVIDER[provider] : undefined
  const copy = (l: readonly T[] | undefined) => (l ? [...l] : undefined)
  if (!row?.requestRefusesOverLimit) return { images: copy(refs.images), videos: copy(refs.videos), audio: copy(refs.audio) }
  // Counted as the route counts them (`sentVideoReferenceCounts`): blank
  // entries dropped, the images without duplicates — so what is sent is never
  // over the caps the route judges.
  const blank = (x: T) => typeof x === "string" && x.trim().length === 0
  const clean = (l: readonly T[] | undefined, dedupe = false) =>
    l ? l.filter((x, i) => !blank(x) && (!dedupe || l.indexOf(x) === i)) : undefined
  const cut = (l: T[] | undefined, cap: number | undefined) => (l && cap !== undefined ? l.slice(0, Math.max(0, cap)) : l)
  const imageCap = row.images === undefined ? undefined : row.images - (refs.frames ?? 0)
  return { images: cut(clean(refs.images, true), imageCap), videos: cut(clean(refs.videos), row.videos), audio: cut(clean(refs.audio), row.audio) }
}

/**
 * Reference-video duration limits, provider-declared.
 *
 * `VIDEO_REF_LIMITS_BY_PROVIDER` above caps the reference COUNT; these cap the
 * duration of each clip. Both routes already ffprobe every reference video to
 * price the run (ee/billing/seedance2-ref-video-credits.ts and
 * minimax-h3-credits.ts), so the numbers are in hand before the job exists —
 * and until 2026-09-02 they were discarded, which is why "Each reference video
 * must be between 2 and 30 seconds" and "video duration 52838 ms, expected
 * [2000, 15000] ms" were reaching users as post-payment provider rejects
 * (app-reports §11.3).
 *
 * Data-driven, exactly like SEEDANCE_2_R2V_MAX_AUDIO_SEC_BY_PROVIDER above:
 * only providers with a VERIFIED documented limit are listed, so an unknown
 * provider is never false-rejected.
 *
 * Sources: docs.kie.ai/market/bytedance/seedance-2-5 ("Single video duration:
 * [2, 30] seconds"; "Total duration of reference videos must not exceed 30
 * seconds") and docs.kie.ai/market/minimax-h3/reference-to-video (reference
 * videos are "2 to 15 seconds" each and "the total duration of all reference
 * videos cannot exceed 15 seconds", up to 3 videos) — both fetched 2026-09-02.
 */
export const VIDEO_REF_VIDEO_DURATION_LIMITS: Record<string, RefVideoDurationLimit | undefined> = {
  "seedance-2-5": { minSec: 2, maxSec: 30, maxTotalSec: 30 },
  // Seedance 2.5 Flash — the same documented bounds: each clip 2-30s, the
  // reference videos ≤30s together (docs.kie.ai/market/bytedance/seedance-2-5-flash).
  "seedance-2-5-flash": { minSec: 2, maxSec: 30, maxTotalSec: 30 },
  "seedance-2-6": { minSec: 2, maxSec: 30, maxTotalSec: 30 },
  "seedance-2-6-flash": { minSec: 2, maxSec: 30, maxTotalSec: 30 },
  // MiniMax Hailuo 3 — the provider states the per-clip bound in its own reject
  // text: "content[1].video_url: invalid param: video duration 52838 ms,
  // expected [2000, 15000] ms" (app-reports P4, 2 rows, the same clip retried).
  // The KIE reference-to-video doc adds the COMBINED cap — the same shape the
  // audio side already declares in SEEDANCE_2_R2V_MAX_AUDIO_SEC_BY_PROVIDER
  // above, whose h3 row cites the same page.
  "minimax-h3": { minSec: 2, maxSec: 15, maxTotalSec: 15 },
  // Kling 4.0 Reference — "up to 5 clips, each 2–30 seconds"
  // (docs.kie.ai/market/kling/v4-reference-to-video); KIE's own reject reads
  // "video_1 duration must be between 2 and 30 seconds, got 45". The doc names
  // no COMBINED cap, but KIE enforces one at task creation: verified live on
  // 2026-10-27, two 16 s references were refused with
  // `{"code":422,"msg":"video_urls total duration must not exceed 30 seconds"}`
  // while two 14 s ones were accepted (a production run with two 20 s
  // references had reached users as the generic "rejected these settings").
  "kling-4": { minSec: 2, maxSec: 30, maxTotalSec: 30 },
  // Kling 4.0 Flash — the reference videos' COMBINED length must be 2-20 s,
  // and KIE fails the task at completion otherwise ("video_1 duration must be
  // between 2 and 20 seconds, got 45", docs.kie.ai/market/kling/v4-flash-reference-to-video).
  // A 2 s floor per clip makes the combined floor hold too.
  "kling-4-flash": { minSec: 2, maxSec: 20, maxTotalSec: 20 },
  // MAGI-2 — "Each video must be 2–30 seconds long, and all reference videos
  // together at most 30 seconds" (docs.kie.ai MAGI-2 reference-to-video).
  "magi-2": { minSec: 2, maxSec: 30, maxTotalSec: 30 },
  // Muse Video 2.0 — "The input videos in one request must total 30 seconds or
  // less" (docs.kie.ai/market/muse/video-2-0); no per-clip floor is stated.
  "muse-video-2": { minSec: 0, maxSec: 30, maxTotalSec: 30 },
  // Wan 3.0 and Wan 3.0 Prime — "Each clip must be 1–15 seconds, with a total
  // duration ≤ 15 seconds", up to 5 clips, and "the input video duration +
  // `duration` must not exceed 30 seconds" (the model's public API reference;
  // Prime's page states the same bounds). Read 2026-12-08.
  "wan-3": { minSec: 1, maxSec: 15, maxTotalSec: 15, maxWithOutputSec: 30 },
  "wan-3-prime": { minSec: 1, maxSec: 15, maxTotalSec: 15, maxWithOutputSec: 30 },
  // HappyWan and HappyWan Prime — "each 2–45 seconds … The total duration of
  // the reference videos must not exceed 45 seconds, and the total input video
  // duration plus the output duration must not exceed 90 seconds"
  // (docs.kie.ai/market/happywan/video and /video-prime). Read 2026-12-09.
  "happywan": { minSec: 2, maxSec: 45, maxTotalSec: 45, maxWithOutputSec: 90 },
  "happywan-prime": { minSec: 2, maxSec: 45, maxTotalSec: 45, maxWithOutputSec: 90 },
  "pixverse-v7": { minSec: 3, maxSec: 30, maxTotalSec: 30, maxWithOutputSec: 90 },
}

/**
 * The picture a reference video must have, per provider: only providers with a
 * documented rule are listed. Seedance 2.5 Flash
 * (docs.kie.ai/market/bytedance/seedance-2-5-flash): "Total pixels:
 * [640×640=409600, 834×1112=927408]" (a 480p- or 720p-class picture), "Aspect
 * ratio (width/height): [0.4, 2.5]" and "Frame rate (FPS): [24, 60]".
 *
 * The size and the frame rate are FITTED: the platform re-encodes every
 * reference video it sends such a model into the window (the provider's
 * reference-video re-encode), so no clip is refused for them. The shape is
 * REFUSED ({@link refVideoAspectProblem}) before anything is held: fitting it
 * would crop or stretch the picture.
 */
export interface RefVideoPictureLimit {
  readonly minPixels: number
  readonly maxPixels: number
  /** Width ÷ height, inclusive. */
  readonly minAspect: number
  readonly maxAspect: number
  /** Frames per second, inclusive. */
  readonly minFps: number
  readonly maxFps: number
}

export const VIDEO_REF_VIDEO_PICTURE_LIMITS: Record<string, RefVideoPictureLimit | undefined> = {
  "seedance-2-5-flash": { minPixels: 409_600, maxPixels: 927_408, minAspect: 0.4, maxAspect: 2.5, minFps: 24, maxFps: 60 },
}

/**
 * The containers a provider takes a reference video in, in ffprobe's
 * `format_name` spelling (an MP4 and a MOV both read "mov,mp4,m4a,…"). Only
 * providers with a documented rule are listed; a clip in another container is
 * refused before anything is held ({@link refVideoFormatProblem}). MAGI-2:
 * "Reference videos: up to 5 public URLs (MP4 / MOV)"; HappyWan the same two.
 */
export const VIDEO_REF_VIDEO_FORMATS: Record<string, readonly string[] | undefined> = {
  "magi-2": ["mp4", "mov"],
  // HappyWan / Prime — "Up to 10 reference video URLs (MP4 / MOV …)"
  // (docs.kie.ai/market/happywan/video and /video-prime).
  "happywan": ["mp4", "mov"],
  "happywan-prime": ["mp4", "mov"],
  "pixverse-v7": ["mp4", "mov"],
  // Muse Video 2.0 — "Reference videos (MP4 / MOV), up to 5"
  // (docs.kie.ai/market/muse/video-2-0).
  "muse-video-2": ["mp4", "mov"],
}

/**
 * Why `provider` cannot take a reference video whose probe read `formatNames`,
 * as a finished sentence, or undefined when it can. A provider with no row, or
 * a clip whose format could not be read, is never refused: a failed probe must
 * not refuse a run.
 */
export function refVideoFormatProblem(provider: string, formatNames: readonly string[] | undefined): string | undefined {
  const formats = VIDEO_REF_VIDEO_FORMATS[provider]
  if (!formats || !formatNames || formatNames.length === 0) return undefined
  if (formatNames.some((f) => formats.includes(f))) return undefined
  const want = formats.map((f) => f.toUpperCase()).join(" or ")
  return `This model takes reference videos as ${want} files only, and one is in another format. Convert it to ${want} and run again.`
}

/** "2.5:1" for a ratio at or above 1, "1:2.5" below it. */
function aspectText(ratio: number): string {
  const n = (v: number) => String(Math.round(v * 100) / 100)
  return ratio >= 1 ? `${n(ratio)}:1` : `1:${n(1 / ratio)}`
}

/**
 * Why `provider` cannot take a reference video of `width` × `height` pixels, as
 * a finished sentence, or undefined when it can: its shape (width ÷ height)
 * outside the provider's `minAspect`–`maxAspect`
 * ({@link VIDEO_REF_VIDEO_PICTURE_LIMITS}). A provider with no row, or a size
 * that is not known (not a positive number), is never refused: the run
 * measures what it can, and a probe that failed must not refuse a run.
 */
export function refVideoAspectProblem(provider: string, width: number | undefined, height: number | undefined): string | undefined {
  const limit = VIDEO_REF_VIDEO_PICTURE_LIMITS[provider]
  if (!limit || !width || !height || !(width > 0) || !(height > 0)) return undefined
  const ratio = width / height
  if (ratio >= limit.minAspect && ratio <= limit.maxAspect) return undefined
  return (
    `This model takes a reference video from ${aspectText(limit.minAspect)} to ${aspectText(limit.maxAspect)} (width to height) — ` +
    `one is ${width}×${height} (${aspectText(ratio)}). Crop it to a less extreme shape and run again.`
  )
}

/**
 * The length a character's own clip (`characterReferences[].videoUrl`, a video
 * subject) must have, per provider. Kling 4.0 and Kling 4.0 Flash: "one 3-8
 * second single-shot character video" (docs.kie.ai/market/kling/v4-reference-to-video,
 * v4-flash-reference-to-video, read 2026-11-13). The clip is also one of the
 * run's reference videos, so `VIDEO_REF_VIDEO_DURATION_LIMITS` (its per-clip
 * bound and the combined `maxTotalSec`) applies to it as well.
 */
export const VIDEO_CHARACTER_CLIP_DURATION_LIMITS: Record<string, { minSec: number; maxSec: number } | undefined> = {
  "kling-4": { minSec: 3, maxSec: 8 },
  "kling-4-flash": { minSec: 3, maxSec: 8 },
}

/**
 * Validate probed character-clip durations against
 * {@link VIDEO_CHARACTER_CLIP_DURATION_LIMITS}. Unlike a reference video
 * ({@link checkRefVideoDurations}, which ignores a clip the probe could not
 * read and charges its worst case), a character's clip must be measured within
 * its bounds to be accepted (decided 2026-11-13): one the probe could not read
 * (NaN, ≤0) is refused too, as `character_video_unreadable`.
 */
export function checkCharacterClipDurations(
  provider: string,
  durationsSec: readonly number[],
): { ok: true } | { ok: false; code: "video_too_long" | "character_video_unreadable"; message: string } {
  const limit = VIDEO_CHARACTER_CLIP_DURATION_LIMITS[provider]
  if (!limit) return { ok: true }
  if (durationsSec.some((d) => !Number.isFinite(d) || d <= 0)) {
    return {
      ok: false,
      code: "character_video_unreadable",
      message:
        `A character's video could not be measured, and it must be ${limit.minSec}–${limit.maxSec} seconds long. ` +
        "Check that the link is a playable video file anyone can open, and run again. Nothing was charged.",
    }
  }
  const offender = durationsSec.find((d) => d < limit.minSec || d > limit.maxSec)
  if (offender === undefined) return { ok: true }
  // The measured length, rounded UP to hundredths, so a clip just past the
  // bound never reads as inside it (8.03 s, never "8.0 s").
  const shown = (Math.ceil(offender * 100 - 1e-9) / 100).toFixed(2)
  return {
    ok: false,
    code: "video_too_long",
    message:
      `A character's video must be between ${limit.minSec} and ${limit.maxSec} seconds — one is ${shown} s. ` +
      `Use a single-shot clip of that length (a Trim Video node upstream works) and run again.`,
  }
}

/**
 * Validate probed reference-video durations against the provider's limits.
 *
 * Non-finite / non-positive entries are IGNORED, never rejected: the probe
 * helpers treat an unreadable clip as a worst-case duration for pricing, and
 * turning a failed ffprobe into a user-facing 400 would block legitimate runs
 * on a transient probe failure. Callers therefore pass the RAW per-URL probe
 * outcomes (a rejected ffprobe arrives here as NaN) — an ignored entry also
 * contributes nothing to the `maxTotalSec` sum, so a probe blip can never push
 * an otherwise-legal set over the total cap either.
 */
export function checkRefVideoDurations(
  provider: string,
  durationsSec: readonly number[],
  /** The output seconds the run asks for — read only where the provider caps input + output (`maxWithOutputSec`). */
  outputDurationSec?: number,
): { ok: true } | { ok: false; message: string } {
  const limit = VIDEO_REF_VIDEO_DURATION_LIMITS[provider]
  if (!limit) return { ok: true }

  const usable = durationsSec.filter((d) => Number.isFinite(d) && d > 0)
  if (usable.length === 0) return { ok: true }

  // A measured length is shown in hundredths, rounded AWAY from the bound it
  // broke (up past a maximum, down under a minimum), so a clip just outside a
  // bound never reads as inside it (15.03 s, never "15.0 s").
  const shownUp = (sec: number) => (Math.ceil(sec * 100 - 1e-9) / 100).toFixed(2)
  const shownDown = (sec: number) => (Math.floor(sec * 100 + 1e-9) / 100).toFixed(2)
  const offender = usable.find((d) => d < limit.minSec || d > limit.maxSec)
  if (offender !== undefined) {
    const shown = offender > limit.maxSec ? shownUp(offender) : shownDown(offender)
    return {
      ok: false,
      message: `Each reference video must be between ${limit.minSec} and ${limit.maxSec} seconds — one is ${shown}s. Trim it (a Trim Video node upstream works) and run again.`,
    }
  }

  if (limit.maxTotalSec !== undefined) {
    const total = usable.reduce((a, b) => a + b, 0)
    if (total > limit.maxTotalSec) {
      return {
        ok: false,
        message: `Reference videos must not exceed ${limit.maxTotalSec} seconds in total — these add up to ${shownUp(total)}s. Remove one or trim them and run again.`,
      }
    }
  }

  if (limit.maxWithOutputSec !== undefined && outputDurationSec !== undefined && Number.isFinite(outputDurationSec) && outputDurationSec > 0) {
    const total = usable.reduce((a, b) => a + b, 0)
    if (total + outputDurationSec > limit.maxWithOutputSec) {
      return {
        ok: false,
        message: `This model takes at most ${limit.maxWithOutputSec} seconds of reference video and output together — the reference videos add up to ${shownUp(total)}s and the video asks for ${outputDurationSec}s. Shorten the video or trim the references and run again.`,
      }
    }
  }

  return { ok: true }
}

/**
 * Video models where credit cost depends on resolution AND whether a video
 * reference is connected. Identifier suffix: `:{resolution}[-ref]`.
 * Seedance 2.0 family uses per-second billing split 480p/720p × with-ref/no-ref.
 */
export const RESOLUTION_VIDEO_REF_PRICING = SEEDANCE_2_PROVIDERS

/**
 * Video models priced by (duration × resolution) WITHOUT a video-ref dimension.
 * Identifier suffix: `:{resolution}`, appended after the duration tier; value =
 * the provider's PRICED resolution tiers.
 *
 * Any resolution outside the list (or undefined) collapses to the provider's
 * DEFAULT tier, so the builder can never emit an unpriced composite (the
 * hard-fail guard fuzzes the full resolution space). That default is
 * {@link PRICING_DEFAULT_RESOLUTION} when the provider declares one, and
 * otherwise the FIRST entry here — so a member with a declared default (wan-3)
 * can list its tiers in the repo-standard ascending order without index 0
 * silently becoming the billed default. Distinct from
 * RESOLUTION_VIDEO_REF_PRICING (Seedance gen), which also adds `-ref` variants.
 */
export const RESOLUTION_DURATION_PRICING: Record<string, readonly string[]> = {
  // Grok Imagine from text or an image: one rate per size, read through
  // grokImagineResolution, whose default is the run's mode's (text 720p, image 480p).
  "grok-i2v": GROK_IMAGINE_RESOLUTIONS,
  // 480p is KIE's default and the bare id's tier; the runner and the credit
  // identifier both read normalizeGrokVideo15Resolution.
  "grok-imagine-video-1.5": ["480p", "720p", "1080p"],
  // HappyHorse 1.1 — per-second billing at two published resolution rates
  // (kie.ai/happyhorse-1-1: 22.5 cr/s @720p, 29 cr/s @1080p, uniform across
  // t2v/i2v/ref2v). 720p first = billing default; the KIE-side default is
  // pinned to 720p via extraParams in backend kie/models.ts so render matches.
  "happyhorse": ["720p", "1080p"],
  "happyhorse-i2v": ["720p", "1080p"],
  "happyhorse-ref2v": ["720p", "1080p"],
  // Wan 2.7 — per-second billing at two resolution rates. The billed default
  // (1080p, KIE's own) is declared in PRICING_DEFAULT_RESOLUTION, and
  // normalizeWan27VideoResolution pins the same 1080p at the wire.
  "wan-2.7-i2v": ["720p", "1080p"],
  "wan-2.7-t2v": ["720p", "1080p"],
  // Wan 3.0 / Prime — per-second billing at three published resolution rates.
  // Ascending, matching the catalog; the BILLED default is declared explicitly
  // in PRICING_DEFAULT_RESOLUTION ("720p") rather than carried by index 0, and
  // the provider layer pins the same 720P so render == billed.
  "wan-3": ["480p", "720p", "1080p"],
  "wan-3-prime": ["480p", "720p", "1080p"],
  // HappyWan / Prime — per-second billing at three resolution rates, ascending;
  // the billed default (720p) is declared in PRICING_DEFAULT_RESOLUTION and the
  // runner pins the same 720P (KIE's own default is 1080P). Prime adds 4K
  // (decided 2026-12-19), its HDR priced as an add-on line (catalog `hdr`).
  "happywan": ["480p", "720p", "1080p"],
  "happywan-prime": ["480p", "720p", "1080p", "4k"],
  // Vidu Q4 — per-second billing at five resolution rates, one ladder for both
  // endpoints. Ascending; the billed default (720p) is declared in
  // PRICING_DEFAULT_RESOLUTION, and normalizeViduQ4Resolution pins the same
  // 720p at the wire.
  "vidu-q4": ["540p", "720p", "1080p", "2k", "4k"],
  // MAGI-2 — per-second billing at its one resolution, the same rate on all
  // three task models (no reference or audio dimension).
  "magi-2": ["1080p"],
  // Muse Video 2.0 — per-second billing at its one resolution (no reference or
  // audio dimension).
  "muse-video-2": ["720p"],
  // Kling 4.0 — per-second billing at three resolution rates on both endpoints.
  // `kling-4` adds a `-ref` rate for a run with a reference video
  // (VIDEO_REF_RATE_PROVIDERS).
  "kling-4": ["720p", "1080p", "4k"],
  "kling-4-keyframes": ["720p", "1080p", "4k"],
  // Kling 4.0 Flash — 720p only (both schemas), one rate on both endpoints,
  // plus a `-ref` rate for a run with a reference video (VIDEO_REF_RATE_PROVIDERS).
  "kling-4-5-preview": ["480p", "1080p"],
  "kling-4-flash": ["720p"],
  // Gemini Omni Flash 1.2 — per-second billing at four resolution rates.
  // Ascending; the billed default (720p) is declared in PRICING_DEFAULT_RESOLUTION.
  "gemini-omni-flash-1-2": ["360p", "720p", "1080p", "4k"],
  // PixVerse V6 Max — per-second billing at four quality rates on both
  // endpoints. Ascending; the billed default (720p) is declared in
  // PRICING_DEFAULT_RESOLUTION, and normalizePixverseV6MaxQuality pins the same
  // 720p at the wire. The audio state is its own `:audio` suffix
  // (AUDIO_ADDON_PROVIDERS), after the resolution.
  "pixverse-v6-max": ["360p", "540p", "720p", "1080p"],
  "pixverse-v7": ["480p", "720p", "1080p", "2k"],
  // Kling 3.0 — per-second billing at three mode rates (std = 720p, pro =
  // 1080p, 4K), read through kling3PricedResolution (the run's `mode`, else its
  // resolution), which always names one of the three, so no default tier is
  // read (with neither, it is pro). The audio state is its own `:audio` suffix.
  "kling-3.0": ["720p", "1080p", "4k"],
  // Kling 3 Omni — per-second billing at two resolutions, read through
  // kling3OmniResolution, which its runners send from. The audio state is its
  // own `:audio` suffix.
  "kling-3-omni": ["720p", "1080p"],
  // LTX 2.5 — per-second billing at each resolution on both endpoints.
  // Ascending; the billed default (1080p, the schemas' own) is declared in
  // PRICING_DEFAULT_RESOLUTION, and normalizeLtx25Resolution pins the same
  // 1080p at the wire. Fast has no 1440p row past 10 s (`longClipLimit`).
  "ltx-2.5-fast": ["720p", "1080p", "1440p"],
  "ltx-2.5-pro": ["720p", "1080p"],
  // Seedance v1 — read through seedanceV1RenderResolution, which always names
  // one of the model's tiers, so no default tier is read here.
  "bytedance-lite": ["480p", "720p", "1080p"],
  "bytedance-pro": ["480p", "720p", "1080p"],
  "bytedance-pro-fast": ["720p", "1080p"],
}

/**
 * Members of RESOLUTION_DURATION_PRICING that bill a run carrying a reference
 * VIDEO at a different per-second rate: their identifier gains a `-ref` suffix
 * after the resolution (`kling-4:8s:720p-ref`). The rate is per second of the
 * BILLED duration, which the reference-video billing rule
 * (backend ee/billing/ref-video-billing.ts) computes from the probed clips.
 */
export const VIDEO_REF_RATE_PROVIDERS = new Set<string>([
  "kling-4",
  // Kling 4.0 Flash — the same rule at its own with-video rate.
  "kling-4-flash",
])

/**
 * Video models whose reference-VIDEO runs also bill the clips' own seconds:
 * the Seedance 2 family (`unit × (input + output)`), the
 * VIDEO_REF_RATE_PROVIDERS (Kling 4.0: `unit × (output + max(output, input))`),
 * the Gemini Omni models ({@link geminiOmniBillsSourceClip}: the source clip's
 * own seconds and nothing else, the output follows it),
 * Wan 3.0 / Prime ({@link billsReferenceVideoOnOutputLadder}: the model's
 * own row for `ceil(output + input)` seconds) and HappyWan / Prime
 * ({@link billsReferenceVideoInputPart}: the output's own row plus the clips'
 * seconds on a ladder of their own).
 * The reservation holds the worst case from the probed clips and the
 * settlement meters down to what was delivered (backend
 * ee/billing/seedance2-ref-video-credits.ts) — this is the one gate every lane
 * (routes, orchestrator, worker settlement, reconcile) asks.
 */
export function billsReferenceVideoSeconds(provider: string | undefined): boolean {
  return isSeedance2Provider(provider)
    || geminiOmniBillsSourceClip(provider)
    || (!!provider && VIDEO_REF_RATE_PROVIDERS.has(provider))
    || billsReferenceVideoOnOutputLadder(provider)
    || billsReferenceVideoInputPart(provider)
}

/**
 * The least a run with a reference video bills, as a share of the seconds it
 * makes (decided 2026-12-21): Seedance 2.6 and 2.6 Flash bill their clips'
 * seconds and their own, never below 5/3 of their own (a 10 s clip with one
 * 2 s reference bills 17 s). The extend of a model that has one bills the
 * same floor on the seconds it adds (Seedance 2.6 Flash Extend). A share
 * kept as a fraction, so the floor is exact. Any other model has none (the
 * Seedance 2.5 family's rows bill the clips' seconds and the output's alone).
 */
export const REF_VIDEO_MIN_BILLED_OUTPUT: Readonly<Record<string, { readonly num: number; readonly den: number }>> = {
  "seedance-2-6": { num: 5, den: 3 },
  "seedance-2-6-flash": { num: 5, den: 3 },
  "seedance-2-6-flash-extend": { num: 5, den: 3 },
}

/**
 * The least billed seconds a reference-video run of `provider` that makes
 * `outputSec` seconds is charged ({@link REF_VIDEO_MIN_BILLED_OUTPUT}),
 * rounded up to a whole second; 0 for a model with no floor or no output.
 * The one reading the hold, the estimate and the settlement share.
 */
export function refVideoMinBilledSec(provider: string | undefined, outputSec: number): number {
  const share = provider !== undefined && Object.hasOwn(REF_VIDEO_MIN_BILLED_OUTPUT, provider) ? REF_VIDEO_MIN_BILLED_OUTPUT[provider] : undefined
  if (!share || !Number.isFinite(outputSec) || outputSec <= 0) return 0
  return Math.ceil((share.num * outputSec) / share.den - 1e-9)
}

/**
 * Video models whose reference-VIDEO runs bill the OUTPUT at the model's own
 * per-second row and the reference clips' seconds as a part of their own: the
 * clips' summed seconds, rounded UP to a whole second, priced on the per-second
 * ladder under the head named here. HappyWan bills its clips at its output rate
 * ("billed seconds = output video duration + total duration of the input
 * videos"), so its head is its own output rows; HappyWan Prime bills them "at a
 * separate input-video rate", a ladder of its own
 * (`happywan-prime-ref-video:<N>s:<res>`, a head no route prices: it is priced
 * beside the run's own row, like Kling 4.0's HDR add-on).
 *
 * Deliberately NOT the {@link billsReferenceVideoOnOutputLadder} rule: output +
 * clips reaches 90 s on these models while their rows stop at the longest
 * output (45 s), and a lookup past the last tier would price the 45 s row.
 * Their output is the requested length ({@link refVideoRunRendersRequestedLength});
 * an automatic length is held at the longest and charged as delivered.
 */
export const REF_VIDEO_INPUT_PRICE_HEAD: Readonly<Record<string, string>> = {
  "happywan": "happywan",
  "happywan-prime": "happywan-prime-ref-video",
}

/** Whether `provider`'s reference-video clips are priced as a part of their own ({@link REF_VIDEO_INPUT_PRICE_HEAD}). */
export function billsReferenceVideoInputPart(provider: string | undefined): boolean {
  return !!provider && Object.hasOwn(REF_VIDEO_INPUT_PRICE_HEAD, provider)
}

/**
 * Video models whose reference-VIDEO runs bill `output + Σ reference clips`
 * seconds at the model's OWN per-second row — no `-ref` rate: Wan 3.0 and Wan
 * 3.0 Prime ("billed seconds = output duration + total duration of reference
 * videos"). The billed seconds are rounded up to a whole second and are never
 * more than the provider's input + output cap
 * (`VIDEO_REF_VIDEO_DURATION_LIMITS[…].maxWithOutputSec`), past which it
 * refuses the run. Their output is the requested length, whatever the clips.
 */
export function billsReferenceVideoOnOutputLadder(provider: string | undefined): boolean {
  return isWan3Provider(provider) || provider === "pixverse-v7"
}

/**
 * Whether a reference-video run of `provider` renders exactly the requested
 * length, whatever its clips' lengths: Kling 4.0 (VIDEO_REF_RATE_PROVIDERS),
 * the {@link billsReferenceVideoOnOutputLadder} models and the
 * {@link billsReferenceVideoInputPart} models (HappyWan: an automatic length is
 * the model's pick within its range, never a clip's, so it is held at the
 * longest like any automatic length) — except a run that DECLARES an `edit`
 * its model lists (HappyWan, decided 2026-12-09): an edit renders its source
 * clip's own length, like a Seedance edit. A video model served only by a
 * route renders it too unless the run declares an edit (Seedance 2.6 and 2.6
 * Flash: the route takes an edit only by its declaration). False for a model
 * whose output may follow its clip (Seedance 2.5: the default provider may make
 * an undeclared run an edit of the clip, which renders the clip's own length). The
 * reservation's hold, the settlement and the length estimate all read it.
 *
 * @param referenceTaskType the run's declared reference task type, as resolved
 *   (`resolveSeedanceTaskType`; `undefined` when none is declared). Optional
 *   only so a caller of the published one-argument form keeps compiling: every
 *   reader in this repository passes it, and one that omits it reads the run
 *   as declaring nothing.
 */
export function refVideoRunRendersRequestedLength(provider: string | undefined, referenceTaskType?: unknown): boolean {
  if (!provider) return false
  if (listedSeedanceTaskType(provider, referenceTaskType) === "edit") return false
  return VIDEO_REF_RATE_PROVIDERS.has(provider) || billsReferenceVideoOnOutputLadder(provider) || billsReferenceVideoInputPart(provider) || editsOnlyWhenDeclared(provider)
}

/**
 * A video model served only by a route that generates (catalog `routeOnly`,
 * not an Extend Video entry; Seedance 2.6 and 2.6 Flash, decided 2026-12-21):
 * its route request names each mode, so a run is an edit only when it
 * declares one, and a reference-video run that declares none renders the
 * length it asked for, whatever its clips' lengths.
 */
function editsOnlyWhenDeclared(provider: string): boolean {
  const entry = MODEL_CATALOG[provider]
  return entry?.routeOnly === true && entry.kind === "video" && !(entry.modes.length === 1 && entry.modes[0] === "extend")
}

/**
 * Video generation models whose provider API natively accepts a "match the
 * visual input's aspect" token, mapped to that provider's EXACT token.
 * Consumed by the backend's `resolveSourceMatchedAspect`: members get the
 * native token (no probe round-trip, exact match even for off-catalog ratios
 * like 4:5); everyone else falls back to ffprobe + closest catalog ratio.
 *
 * Only add entries whose match-the-input semantics are verified against the
 * provider's docs AND a live job — e.g. grok-imagine-video-1.5 accepts
 * "auto", but that means "provider default", NOT "match input", so it does
 * not belong here.
 *
 * seedance-2 family: `adaptive` per docs.kie.ai/market/bytedance/seedance-2
 * + seedance-2-fast (enum'd alongside the fixed ratios; default 16:9).
 */
export const NATIVE_ADAPTIVE_ASPECT: Record<string, string> = {
  "seedance-2": "adaptive",
  "seedance-2-fast": "adaptive",
  "seedance-2-mini": "adaptive",
  "seedance-2-5": "adaptive",
  "seedance-2-5-flash": "adaptive",
  "seedance-2-6": "adaptive",
  "seedance-2-6-flash": "adaptive",
  // Wan 3.0 family: `adaptive` is the enum DEFAULT and KIE documents it as
  // "automatically selects the ratio based on the input media and intent"
  // (docs.kie.ai/market/wan/3-0-video) — i.e. match-the-input, not merely
  // "provider default" (the grok `auto` trap). DOC-verified only; re-confirm
  // with a live job before relying on it for off-catalog ratios.
  "wan-3": "adaptive",
  "wan-3-prime": "adaptive",
  // HappyWan family: `adaptive` is the enum default, documented as picking the
  // ratio "from the input media and prompt" (docs.kie.ai/market/happywan/video).
  // DOC-verified only, like Wan 3.0.
  "happywan": "adaptive",
  "happywan-prime": "adaptive",
}

/**
 * Video providers that accept ONLY the "adaptive" aspect ratio once a START
 * FRAME is present (first-frame or first+last-frame mode). Sending any explicit
 * ratio in that mode is a hard 422 from the provider, so the payload builder
 * coerces the value to `adaptive` for these instead of forwarding it.
 *
 * UNDOCUMENTED — KIE's schema advertises the full ratio enum unconditionally and
 * only rejects the combination at request time:
 *   "Seedance 2.5 first-frame and first-last-frame tasks only support adaptive
 *    aspect ratio"
 * (live probe against api.kie.ai, 2026-08-08). Verified as 2.5-ONLY: the same
 * probe against the 2.0 SKUs accepts explicit ratios with a start frame, which
 * is why this is a set and not a family-wide rule.
 *
 * Behaviourally this costs nothing — with a start frame the output aspect is
 * derived from that frame anyway, which is exactly what `adaptive` means.
 */
export const FRAME_MODE_ADAPTIVE_ONLY_ASPECT: ReadonlySet<string> = new Set([
  "seedance-2-5",
  // Seedance 2.5 Flash — DOCUMENTED on its own schema: "First-frame and
  // first-and-last-frame requests only support `adaptive`"
  // (docs.kie.ai/market/bytedance/seedance-2-5-flash).
  "seedance-2-5-flash",
  // Seedance 2.6 and 2.6 Flash: the route takes "adaptive" alone with a start
  // frame or a start and end frame.
  "seedance-2-6",
  "seedance-2-6-flash",
])

/**
 * Video providers that REQUIRE an input image (image-to-video only) even though
 * they're listed in TEXT_TO_VIDEO_PROVIDERS for unified-node visibility. The
 * `/v1/text-to-video` route early-returns a clean 400 for these before any job
 * is created, instead of letting the prompt-only request fail at the provider.
 *
 * DERIVED from MODEL_CATALOG (the capability source of truth): every video
 * model whose `modes` lacks "t2v" and that isn't remapped to a t2v twin by
 * VIDEO_MODE_ALIASES. Hand-listing this set is what let kling-3-omni,
 * kling-master, hailuo-2.3(-pro), bytedance-pro-fast and happyhorse-ref2v
 * crash the t2v route with a raw Zod enum error — new i2v-only models now get
 * the friendly gate automatically when their catalog entry is added.
 */
export const VIDEO_PROVIDERS_REQUIRING_IMAGE: ReadonlySet<string> = new Set(
  Object.values(MODEL_CATALOG)
    .filter((m) =>
      m.kind === "video" &&
      m.modes.includes("i2v") &&
      !m.modes.includes("t2v") &&
      (VIDEO_GEN_PROVIDERS as readonly string[]).includes(m.id) &&
      resolveVideoProviderForMode(m.id, "text-to-video") === m.id,
    )
    .map((m) => m.id),
)

/** True when a video provider can only run image-to-video (image required). */
export function videoProviderRequiresImage(provider: string | undefined): boolean {
  return !!provider && VIDEO_PROVIDERS_REQUIRING_IMAGE.has(provider)
}

/**
 * True when the provider's image-to-video path FOLDS a lone closing frame into
 * its reference images — i.e. an end frame with no start frame is a reference
 * the model actually receives, not a half-formed frame pair.
 *
 * The Seedance 2.x, MiniMax Hailuo 3, Wan 3 and MAGI-2 families all assemble their KIE
 * input through the shared `resolveSeedance2Inputs` (`@nodaro/prompts`), whose
 * reference mode takes a lone last frame as the sole reference image plus a
 * closing-frame prompt hint. NOTHING else does: VEO ships `[imageUrl,
 * endFrameUrl]` verbatim (a lone end frame would reach KIE as `[null, url]`),
 * the per-clip Gemini Omni branch drops the frame when there is no start frame (Omni
 * Flash 1.2 folds it, with its own builder), and the generic KIE path sends `end_frame` with no image param at all. So the
 * exemption is keyed to the FOLD, not to "carries image references" — the
 * catalog has no capability for it, and these three family predicates are the
 * same membership the provider layer itself branches on (the backend's
 * `kie/video.ts::applySeedance2Params` / `applyMinimaxH3Params` / `runWan3`).
 * A ref-capable provider that grows the fold gets the exemption by joining a
 * family here; one that does not keeps the honest `image_required` 400.
 */
export function videoProviderFoldsLoneEndFrame(provider: string): boolean {
  return isSeedance2Provider(provider) || isMinimaxH3Provider(provider) || isWan3Provider(provider) || isMagi2Provider(provider) || isGeminiOmniPerSecondProvider(provider)
}

/**
 * True when the provider takes an end frame ALONE, with no start frame, as the
 * clip's closing frame: Kling 4.0 Keyframes (KIE `last_frame_url` without
 * `first_frame_url`), Gemini Omni Flash 1.2 and HappyWan / Prime ("You can
 * send only the first frame, only the last frame, or both",
 * docs.kie.ai/market/happywan/video). Every other model meets the
 * platform's general rule for a lone end frame: the workflow run moves it into
 * the start slot, while the editor's Run and the image-to-video route refuse
 * the run for having no start frame.
 *
 * Read by the three places that apply that rule (the route's image gate, the
 * workflow payload builder's swap, the editor's start-frame guard) so they
 * cannot disagree. A `keyframes` model qualifies only when its endpoint runs
 * with no start frame at all (it has a text-to-video mode): Grok Imagine Video
 * 1.5 declares `keyframes` but needs its start image, so a lone end frame
 * keeps the general rule there.
 */
export function videoProviderTakesLoneEndFrame(provider: string | undefined): boolean {
  if (!provider) return false
  if (isGeminiOmniPerSecondProvider(provider) || isHappyWanProvider(provider)) return true
  return MODEL_CATALOG[provider]?.features?.includes("keyframes") === true && !videoProviderRequiresImage(provider)
}

/**
 * True when wired reference images can stand in for a missing start frame on
 * the image-to-video lane: the provider carries image references
 * ({@link VIDEO_REF_LIMITS_BY_PROVIDER}), unless they are a `keyframes`
 * model's in-between FRAMES and its endpoint cannot run from them alone (no
 * `reference-to-video`, {@link videoProviderRunsFromReferences}) — Grok Imagine
 * Video 1.5's in-between frames need its start frame. Read by the
 * image-to-video route's gate and the editor's start-frame guard; the workflow
 * run reaches the same answer through {@link resolveVideoModeForInputs}.
 */
export function videoProviderRefsReplaceStartFrame(provider: string | undefined): boolean {
  if (!provider || (VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images ?? 0) <= 0) return false
  const keyframes = MODEL_CATALOG[provider]?.features?.includes("keyframes") === true
  return !keyframes || videoProviderRunsFromReferences(provider)
}

/** The error code of a {@link videoStartFrameOnlyProblem} refusal. */
export const VIDEO_START_FRAME_ONLY_CODE = "start_frame_only_resolution" as const

/**
 * The resolution tier a run of `provider` renders for `resolution` when that
 * tier takes a start frame only (the catalog's `startFrameOnlyResolutions`),
 * else undefined. Case-folded, as the runners send it (`"1080P"` is 1080p).
 */
export function videoStartFrameOnlyResolution(provider: string | undefined, resolution: string | undefined): string | undefined {
  const tiers = provider ? MODEL_CATALOG[provider]?.startFrameOnlyResolutions : undefined
  const r = resolution?.trim().toLowerCase()
  if (!tiers?.length || !r) return undefined
  return tiers.find((t) => t.toLowerCase() === r)
}

/** The highest listed resolution of `provider` that takes every frame — the one to offer instead. */
function videoFramesResolutionFallback(provider: string): string | undefined {
  const entry = MODEL_CATALOG[provider]
  const restricted = new Set((entry?.startFrameOnlyResolutions ?? []).map((t) => t.toLowerCase()))
  const open = (entry?.resolutions ?? []).filter((r) => !restricted.has(r.toLowerCase()))
  const height = (r: string): number => Number.parseInt(r, 10) || 0
  return [...open].sort((a, b) => height(b) - height(a))[0]
}

/**
 * The sentence for a start-frame-only refusal: which tier takes a start frame
 * only, and the two ways out (the highest tier that takes every frame, or
 * removing the extra frames). `nothingCharged` adds that nothing was charged —
 * for a refusal of a run (the API, the workflow run, the editor's Run), never
 * for the editor's note beside the setting.
 */
export function videoStartFrameOnlyMessage(
  provider: string,
  resolution: string,
  opts: { readonly nothingCharged?: boolean } = {},
): string {
  const label = MODEL_CATALOG[provider]?.label ?? provider
  const fallback = videoFramesResolutionFallback(provider)
  const choose = fallback ? `Choose ${fallback}, or remove` : "Remove"
  const sentence =
    `${label} takes a start frame only at ${resolution}: no end frame, loop or in-between frames. ` +
    `${choose} the end frame and the in-between frames.`
  return opts.nothingCharged ? `${sentence} Nothing was charged.` : sentence
}

/** A {@link videoStartFrameOnlyProblem} refusal. */
export interface VideoStartFrameOnlyProblem {
  readonly code: typeof VIDEO_START_FRAME_ONLY_CODE
  /** The sentence, in English — the API's `error.message`. */
  readonly message: string
  /** The tier that takes a start frame only (catalog spelling). */
  readonly resolution: string
  /** The highest tier that takes every frame, when the model has one. */
  readonly fallbackResolution?: string
}

/**
 * THE rule for a resolution that takes a start frame only (decided 2026-11-12:
 * refuse up front). Given the resolution a run renders and the frames it would
 * send BESIDE its start frame, is the combination refused, and with what
 * sentence? Undefined when it runs.
 *
 *   - `hasEndFrame`: an end frame is wired. The same picture as the start frame
 *     (a loop) counts too — the provider refuses a loop at such a tier as well.
 *   - `inBetweenFrameCount`: the in-between frames wired (a `keyframes` model's
 *     image references), BEFORE the clip's cap. The cap is applied here through
 *     {@link videoKeyframesMiddleCap} — the same function the provider runner
 *     truncates with — so a request whose extra frames are all dropped (a
 *     1-second Grok Imagine Video 1.5 clip has no in-between second) is a
 *     start-only request and runs.
 *
 * Judged only on a run that has a start frame: a run without one is refused by
 * the image-required rule first, so every caller runs this after that gate.
 * Read by `/v1/generate-video`, the workflow payload builder and the editor's
 * Run; the editor's note and resolution menus read it too.
 */
export function videoStartFrameOnlyProblem(
  provider: string | undefined,
  args: {
    readonly resolution: string | undefined
    readonly durationSec?: number | string
    readonly hasEndFrame: boolean
    readonly inBetweenFrameCount: number
    readonly nothingCharged?: boolean
  },
): VideoStartFrameOnlyProblem | undefined {
  const tier = videoStartFrameOnlyResolution(provider, args.resolution)
  if (!provider || !tier) return undefined
  const cap = videoKeyframesMiddleCap(provider, args.durationSec, { hasStartFrame: true, hasEndFrame: args.hasEndFrame })
  const inBetween = Math.max(0, cap === undefined ? args.inBetweenFrameCount : Math.min(cap, args.inBetweenFrameCount))
  if (!args.hasEndFrame && inBetween === 0) return undefined
  return {
    code: VIDEO_START_FRAME_ONLY_CODE,
    message: videoStartFrameOnlyMessage(provider, tier, { nothingCharged: args.nothingCharged }),
    resolution: tier,
    fallbackResolution: videoFramesResolutionFallback(provider),
  }
}

/** A video request's dynamic range: SDR (the default) or HDR (catalog `hdr`). */
export const VIDEO_DYNAMIC_RANGES = ["sdr", "hdr"] as const
export type VideoDynamicRange = (typeof VIDEO_DYNAMIC_RANGES)[number]

/** The error code of a {@link videoHdrResolutionProblem} refusal. */
export const VIDEO_HDR_RESOLUTION_CODE = "hdr_resolution_unsupported" as const

/** Whether `provider` has an HDR setting (catalog `hdr`). */
export function videoTakesHdr(provider: string | undefined): boolean {
  return !!provider && MODEL_CATALOG[provider]?.hdr !== undefined
}

/**
 * Whether a run of `provider` renders HDR: the model has the setting and the
 * request asks for `"hdr"` (any case). Every other value, and every model
 * without the setting, is SDR: nothing is sent for it and nothing is billed.
 * The ONE reading the wire, the price, the refusal and the settle share.
 */
export function videoRunsHdr(provider: string | undefined, dynamicRange: unknown): boolean {
  return videoTakesHdr(provider) && typeof dynamicRange === "string" && dynamicRange.trim().toLowerCase() === "hdr"
}

/**
 * The size a run of `provider` renders for `resolution`, in catalog spelling:
 * a listed size (any case), else what the model renders for an unlisted or
 * missing one (`unlistedResolutionRendersAs`, Kling 4.0: 720p).
 */
function renderedVideoResolution(provider: string, resolution: string | undefined): string | undefined {
  const entry = MODEL_CATALOG[provider]
  // A 4K spelling on an explicit-4K model (`2160p`, `UHD`) is its 4K.
  const r = explicitFourKOf(provider, resolution) ?? resolution?.trim().toLowerCase()
  const listed = r ? entry?.resolutions?.find((x) => x.toLowerCase() === r) : undefined
  return listed ?? entry?.unlistedResolutionRendersAs ?? entry?.defaultResolution ?? entry?.resolutions?.[0]
}

/**
 * The HDR size a run of `provider` renders at, or undefined when it renders
 * SDR ({@link videoRunsHdr}) or asks HDR at a size that does not render it
 * (refused, {@link videoHdrResolutionProblem}). What the HDR add-on is priced at.
 */
export function videoHdrResolution(provider: string | undefined, resolution: string | undefined, dynamicRange: unknown): string | undefined {
  if (!provider || !videoRunsHdr(provider, dynamicRange)) return undefined
  const rendered = renderedVideoResolution(provider, resolution)
  return rendered !== undefined && MODEL_CATALOG[provider]!.hdr!.resolutions.includes(rendered) ? rendered : undefined
}

/** A {@link videoHdrResolutionProblem} refusal. */
export interface VideoHdrResolutionProblem {
  readonly code: typeof VIDEO_HDR_RESOLUTION_CODE
  /** The sentence, in English: the API's `error.message`. */
  readonly message: string
  /** The size the run would render (catalog spelling). */
  readonly resolution: string
  /** The sizes HDR renders at. */
  readonly hdrResolutions: readonly string[]
}

/**
 * THE rule for HDR at a size the model does not render it at (decided
 * 2026-11-22: refuse before anything is held). Kling 4.0 renders HDR at 1080p
 * and 4K; HDR at 720p, or with no size named (it renders 720p), is the
 * provider's parameter error. Judged on the size the run renders, so `720P`,
 * an unlisted value and an omitted one are refused alike. Undefined when the
 * run renders SDR or the pair renders. Read by `/v1/generate-video`,
 * `/v1/text-to-video` (their pre-checks, so a quote refuses too), the
 * workflow payload builder and the editor's Run.
 */
export function videoHdrResolutionProblem(
  provider: string | undefined,
  args: { readonly resolution: string | undefined; readonly dynamicRange: unknown; readonly nothingCharged?: boolean },
): VideoHdrResolutionProblem | undefined {
  if (!provider || !videoRunsHdr(provider, args.dynamicRange)) return undefined
  const hdrResolutions = MODEL_CATALOG[provider]!.hdr!.resolutions
  const rendered = renderedVideoResolution(provider, args.resolution) ?? args.resolution ?? ""
  if (hdrResolutions.includes(rendered)) return undefined
  const label = MODEL_CATALOG[provider]?.label ?? provider
  const sizes = hdrResolutions.join(" or ")
  const sentence = `${label} renders HDR at ${sizes} only, not ${rendered}. Choose ${sizes}, or turn HDR off.`
  return {
    code: VIDEO_HDR_RESOLUTION_CODE,
    message: args.nothingCharged ? `${sentence} Nothing was charged.` : sentence,
    resolution: rendered,
    hdrResolutions,
  }
}

/** The error code of a {@link videoNamedFrameProblem} refusal. */
export const VIDEO_NAMED_FRAME_CODE = "aspect_ratio_unsupported" as const

const GEOMETRIC_RATIO = /^\d+(\.\d+)?:\d+(\.\d+)?$/
const FOLLOWS_INPUT_RATIOS: ReadonlySet<string> = new Set(["auto", "adaptive"])

let namedFrames: ReadonlySet<string> | undefined

/**
 * The ratio values that name a frame rather than a shape — HappyWan Prime's
 * `UHD` (3840×2160) and `DCI` (4096×2160), its 4K frames: every value a video
 * model's catalog `aspectRatios` lists that is not `W:H` and not `auto` /
 * `adaptive`. Lowercase. Derived from the catalog, so a new model's named
 * frame joins by its entry alone.
 */
export function videoNamedFrameRatios(): ReadonlySet<string> {
  if (namedFrames) return namedFrames
  const found = new Set<string>()
  for (const entry of Object.values(MODEL_CATALOG)) {
    if (entry.kind !== "video") continue
    for (const ratio of entry.aspectRatios ?? []) {
      const lower = ratio.trim().toLowerCase()
      if (!GEOMETRIC_RATIO.test(lower) && !FOLLOWS_INPUT_RATIOS.has(lower)) found.add(lower)
    }
  }
  namedFrames = found
  return found
}

export interface VideoNamedFrameProblem {
  readonly code: typeof VIDEO_NAMED_FRAME_CODE
  readonly message: string
}

/**
 * A named frame ({@link videoNamedFrameRatios}: `UHD`, `DCI`) asked of a video
 * model whose catalog does not list it — every model but HappyWan Prime, a
 * model with no ratio list included — is refused before anything is held
 * (decided 2026-12-19): it names no shape the nearest listed ratio could stand
 * for, so it is never moved to another ratio, and never sent to a provider that
 * does not know it. Undefined for any other value (a `W:H` ratio the model does
 * not list snaps to its nearest, as before) and for a model that lists it
 * (HappyWan Prime renders it at 4K, and as 16:9 below 4K or with a frame).
 */
export function videoNamedFrameProblem(
  provider: string | undefined,
  aspectRatio: unknown,
  opts: { readonly nothingCharged?: boolean } = {},
): VideoNamedFrameProblem | undefined {
  if (typeof aspectRatio !== "string") return undefined
  const asked = aspectRatio.trim()
  if (!videoNamedFrameRatios().has(asked.toLowerCase())) return undefined
  const entry = provider ? MODEL_CATALOG[provider] : undefined
  if (entry?.aspectRatios?.some((r) => r.toLowerCase() === asked.toLowerCase())) return undefined
  const label = entry?.label ?? provider ?? "This model"
  const listed = (entry?.aspectRatios ?? []).filter((r) => GEOMETRIC_RATIO.test(r) || FOLLOWS_INPUT_RATIOS.has(r.toLowerCase()))
  const choose = listed.length > 0
    ? `Choose one of its aspect ratios: ${listed.join(", ")}.`
    : "Leave the aspect ratio out, or name a ratio such as 16:9."
  const sentence = `${label} does not render the ${asked} frame (a 4K frame only some models render). ${choose}`
  return { code: VIDEO_NAMED_FRAME_CODE, message: opts.nothingCharged ? `${sentence} Nothing was charged.` : sentence }
}

/**
 * Video models where enabling audio/sound incurs an additional cost.
 * The audio addon is expressed as a separate composite identifier suffix.
 */
export const AUDIO_ADDON_PROVIDERS = new Set([
  "kling-3.0",
  "kling",
  // Kling 3 Omni — every (seconds × resolution) row has an `:audio` twin.
  "kling-3-omni",
  // PixVerse V6 Max — every (seconds × quality) row has an `:audio` twin at
  // the with-audio rate (`pixverse-v6-max:5s:720p:audio`).
  "pixverse-v6-max",
])

/**
 * How a video model handles an audio track. Single source of truth for
 * audio/speech capability across the whole stack — the config-panel audio
 * toggle (show / lock / disable + warn), the Story→Video dialogue auto-pick
 * (revoice vs TTS + lip-sync), provider option wiring (`sound` vs
 * `generateAudio`), and the audio credit suffix.
 *
 * Consolidates signals that were previously scattered + inconsistent:
 *   - `KIE_VIDEO_MODELS` / `KIE_TEXT_TO_VIDEO_MODELS` `extraParams.sound` (Kling)
 *   - `…extraParams.generate_audio` (Seedance)
 *   - VEO native audio (implicit, always on)
 *   - `AUDIO_ADDON_PROVIDERS` (cost) + `SEEDANCE_2_PROVIDERS` (reference audio)
 *
 *   "none"          — silent model; no audio output. UI disables the audio
 *                     toggle with an explanatory note; the pipeline uses TTS +
 *                     lip-sync for any dialogue.
 *   "ambient"       — generates ambient sound / SFX matched to the scene, NOT
 *                     lip-synced spoken dialogue. Toggle is offered; the
 *                     pipeline still uses TTS + lip-sync for dialogue.
 *   "native_speech" — bakes spoken dialogue + lip movement from the prompt
 *                     (VEO 3.x always-on; Kling 2.6/3.0 behind the `sound`
 *                     toggle — probe-verified 2026-07-16: scripted lines come
 *                     back word-for-word with articulated lips on the KIE
 *                     path, matching the official Kling 2.6 audio guide and
 *                     Kling 3.0 prompting docs). The pipeline injects the
 *                     dialogue line, enables audio, and revoices the clip to
 *                     the character's saved voice.
 *   "audio_driven"  — lip-syncs to a supplied reference-audio track (Seedance
 *                     2.0 multimodal). The pipeline synthesises the character's
 *                     voice first, feeds it as reference audio, and skips the
 *                     separate lip-sync pass.
 */
export type VideoAudioMode = "none" | "ambient" | "native_speech" | "audio_driven"

export interface VideoAudioCapability {
  mode: VideoAudioMode
  /** Provider-option field carrying the on/off toggle, when user-controllable.
   *  `audio` is Wan 3.0's own boolean lever (KIE `input.audio`, default true);
   *  `generateAudioSwitch` is PixVerse V6 Max's (KIE `input.generate_audio_switch`). */
  field?: "generateAudio" | "sound" | "audio" | "generateAudioSwitch"
  /** Audio is always produced and can't be turned off by the user (VEO 3.x). */
  alwaysOn?: boolean
  /** Enabling audio raises the credit cost (Kling — see AUDIO_ADDON_PROVIDERS). */
  affectsCost?: boolean
  /**
   * The model generates audio when the caller expresses NO intent (its own
   * config default is on — kling-3.0's `sound: true` — or our runner turns it
   * on, kling-3-omni's `audio: true`). The `:audio` credit suffix mirrors this default
   * so an intent-less request is billed for the audio it actually produces
   * (see buildVideoCreditModelIdentifier). Absent ⇒ default off.
   */
  defaultOn?: boolean
  /**
   * A cost-affecting model whose audio intent the `generateAudio` request field
   * also carries, after `sound` (PixVerse V6 Max, decided 2026-11-12: the
   * Generate Video Pro engine sends only `generateAudio`). Read through
   * {@link videoAudioIntent}, so the switch the model gets and the `:audio`
   * row the run is priced at follow the same fields. Absent on Kling 2.6 and
   * 3.0, which keep reading `sound` alone.
   *
   * `"first"`: the node's own switch for the model writes `generateAudio`, so
   * it is read ahead of `sound` (Kling 3 Omni, Kling 4.5 Preview). A node switched to it from
   * another model keeps that model's `sound`, which must not override the
   * switch the node shows.
   */
  readsGenerateAudio?: true | "first"
}

/** The audio fields a video request carries: `sound` (canonical) and the older `generateAudio`. */
export interface VideoAudioRequest {
  readonly sound?: boolean
  readonly generateAudio?: boolean
}

/**
 * Per-model audio capability. Only models that produce SOME audio are listed;
 * anything absent defaults to `{ mode: "none" }` via `getVideoAudioCapability`,
 * so silent models (minimax, hailuo, wan-i2v, grok-i2v, runway, pika, …) need
 * no entry. New audio-capable models MUST be added here — the
 * `video-audio-capability` guard test cross-checks this map against the model
 * configs' `extraParams.sound` / `generate_audio` + VEO/Seedance-2 sets so a
 * forgotten entry fails CI rather than silently disabling audio.
 */
export const VIDEO_AUDIO_CAPABILITY: Record<string, VideoAudioCapability> = {
  // VEO 3.1 Lite — native spoken dialogue + lip movement; always on (no toggle).
  veo3_lite: { mode: "native_speech", alwaysOn: true },
  // Kling 2.6 / 3.0 — native spoken dialogue + lip sync behind the `sound`
  // toggle (probe-verified on the KIE path 2026-07-16: scripted quoted lines
  // are spoken verbatim with articulated lips; the official Kling 2.6 audio
  // guide documents speech/dialogue/narration/singing with [Character@Voice]
  // binding, zh+en voices). Cost-affecting: `:audio` credit suffix.
  // kling-3.0's model default is sound ON (kie models.ts extraParams +
  // kling3-client `?? true`) → defaultOn keeps billing aligned with what an
  // intent-less request actually generates; kling 2.6 defaults OFF.
  kling: { mode: "native_speech", field: "sound", affectsCost: true },
  "kling-3.0": { mode: "native_speech", field: "sound", affectsCost: true, defaultOn: true },
  // Kling 3.0 Omni — the Omni tier's headline feature IS native dialogue
  // (per-character voices, unified audio timeline). Lever is KIE's `audio`
  // (Replicate's `generate_audio` where a run goes there: its runner writes
  // that key itself); a request that names no audio setting renders AND bills
  // audio (defaultOn: both runners send the switch explicitly). Cost-affecting:
  // `:audio` credit suffix. The switch and the price follow the same fields,
  // `generateAudio` then `sound`.
  "kling-3-omni": { mode: "native_speech", field: "audio", affectsCost: true, defaultOn: true, readsGenerateAudio: "first" },
  // Seedance 2.0 — multimodal; lip-syncs to a supplied reference-audio track.
  "seedance-2": { mode: "audio_driven", field: "generateAudio" },
  "seedance-2-fast": { mode: "audio_driven", field: "generateAudio" },
  "seedance-2-mini": { mode: "audio_driven", field: "generateAudio" },
  // Seedance 2.5 — same audio-driven surface; `generate_audio` defaults TRUE
  // on KIE and is cost-affecting only through the -ref/no-ref rate split,
  // which the resolution+ref composite already carries (no `:audio` suffix).
  "seedance-2-5": { mode: "audio_driven", field: "generateAudio", defaultOn: true },
  // Seedance 2.5 Flash — the same lever, default TRUE on KIE.
  "seedance-2-5-flash": { mode: "audio_driven", field: "generateAudio", defaultOn: true },
  "seedance-2-6": { mode: "audio_driven", field: "generateAudio", defaultOn: true },
  "seedance-2-6-flash": { mode: "audio_driven", field: "generateAudio", defaultOn: true },
  // MiniMax Hailuo 3 — multimodal; lip-syncs to reference audio (r2v). The
  // KIE API exposes NO audio on/off parameter (audio is always produced), so
  // there is no toggle field — alwaysOn, like VEO.
  "minimax-h3": { mode: "audio_driven", alwaysOn: true },
  // Wan 3.0 family — a single boolean `audio` lever (KIE default true) produces
  // an ambient/SFX track with the clip. Classified "ambient", NOT
  // "native_speech" or "audio_driven": the schema documents no dialogue
  // guarantee, and reference audio is a generic conditioning array, not a
  // verified lip-sync transport. Upgrade only on a live probe (the kling-3.0
  // standard) — `audio_driven` would reroute the Story→Video dialogue pipeline
  // and skip the lip-sync pass. `defaultOn` mirrors the KIE default so an
  // intent-less request is described honestly; audio is priced into the uniform
  // per-second rate, so NOT cost-affecting (no `:audio` composite).
  "wan-3": { mode: "ambient", field: "audio", defaultOn: true },
  "wan-3-prime": { mode: "ambient", field: "audio", defaultOn: true },
  // HappyWan family — the same boolean `audio` lever (KIE default true), on the
  // Wan 3.0 rule: "ambient" until a live probe verifies scripted speech. Sound
  // is priced into the per-second rate (no `:audio` composite).
  "happywan": { mode: "ambient", field: "audio", defaultOn: true },
  "happywan-prime": { mode: "ambient", field: "audio", defaultOn: true },
  // Vidu Q4 — the same boolean `audio` lever (KIE default true). The schema
  // says "dialogue and sound effects", but classified "ambient" on the Wan 3.0
  // rule: no live probe has verified lip-synced speech, and `native_speech` /
  // `audio_driven` would reroute the Story→Video dialogue pipeline. Audio is
  // priced into the uniform per-second rate (no `:audio` composite).
  "vidu-q4": { mode: "ambient", field: "audio", defaultOn: true },
  // MAGI-2 — the boolean `generate_audio` lever (KIE default true), the same
  // price on or off. Its schema says dialogue in quotes is spoken, but it is
  // classified "ambient" on the Wan 3.0 rule until a live probe verifies
  // lip-synced speech (`native_speech` / `audio_driven` would reroute the
  // Story→Video dialogue pipeline).
  "magi-2": { mode: "ambient", field: "generateAudio", defaultOn: true },
  // Muse Video 2.0 — its clips carry their sound, with no lever (the schema has
  // no audio field). Its doc says dialogue in quotes is spoken; classified
  // "ambient" on the Wan 3.0 rule until a live probe verifies lip-synced speech.
  "muse-video-2": { mode: "ambient", alwaysOn: true, defaultOn: true },
  // Kling 4.0 — native audio on both endpoints, no lever: neither schema has
  // an audio switch (the reference endpoint's `keep_original_sound` only picks
  // between a reference video's own sound and generated sound). Classified
  // "ambient" on the Wan 3.0 rule until a live probe verifies scripted
  // dialogue; priced into the per-second rate.
  "kling-4": { mode: "ambient", alwaysOn: true, defaultOn: true },
  "kling-4-keyframes": { mode: "ambient", alwaysOn: true, defaultOn: true },
  // Kling 4.0 Flash — the same: native audio on both endpoints, no lever.
  "kling-4-flash": { mode: "ambient", alwaysOn: true, defaultOn: true },
  // Kling 4.5 Preview — a switch of its own, read before `sound` by its run and
  // its checks; the price is the same either way.
  "kling-4-5-preview": { mode: "ambient", field: "generateAudio", defaultOn: true, readsGenerateAudio: "first" },
  // PixVerse V6 Max — a boolean `generate_audio_switch` lever on both
  // endpoints. Cost-affecting: the with-audio rows bill at a higher per-second
  // rate (`:audio` suffix, AUDIO_ADDON_PROVIDERS), so — like Kling — only the
  // canonical `sound` intent turns it. `defaultOn`: a request that names no
  // audio setting renders AND bills audio (decided 2026-11-11; KIE's own default
  // is off, so the runner sends the switch explicitly). Classified "ambient" on
  // the Wan 3.0 rule: the schema mentions dialogue and lip-sync, but no live
  // probe has verified scripted speech, and `native_speech` would reroute the
  // Story→Video dialogue pipeline past its lip-sync pass. `readsGenerateAudio`:
  // the `generateAudio` field turns it too (after `sound`), and the price
  // follows the same resolved intent (videoAudioIntent).
  "pixverse-v6-max": { mode: "ambient", field: "generateAudioSwitch", affectsCost: true, defaultOn: true, readsGenerateAudio: true },
  "pixverse-v7": { mode: "ambient", field: "generateAudioSwitch", defaultOn: true },
  // LTX 2.5 — picture and sound in one pass on every endpoint, with no audio
  // input in the schemas: always on, nothing to send or price. "ambient" on the
  // Wan 3.0 / PixVerse rule: the schemas speak quoted text, but no live probe
  // has verified scripted speech, and `native_speech` would reroute the
  // Story→Video dialogue pipeline past its lip-sync pass.
  "ltx-2.5-fast": { mode: "ambient", alwaysOn: true, defaultOn: true },
  "ltx-2.5-pro": { mode: "ambient", alwaysOn: true, defaultOn: true },
  // Gemini Omni Flash 1.2 — native audio with no on/off input in its schema.
  "gemini-omni-flash-1-2": { mode: "ambient", alwaysOn: true },
  // Gemini Omni (both SKUs — the pro `gemini-omni-video` and the faster
  // `gemini-omni-flash`; one model at two speeds, so their rows are identical
  // and a test pins that). Settled 2026-09-03 from Google's own documentation
  // at https://ai.google.dev/gemini-api/docs/omni, having been unlisted — and
  // therefore reported as SILENT — while the catalog described both as "native
  // audio".
  //
  // "ambient", and alwaysOn with no toggle field, on three sentences from that
  // page:
  //   - "By default the model will try to generate an appropriate audio track
  //     for a video." Audio on every render, and the KIE input schema
  //     (prompt / image_urls / first+last_frame_url / audio_ids / video_list /
  //     character_ids / duration / aspect_ratio / seed / resolution — see
  //     docs.kie.ai/market/gemini-omni-video and
  //     docs.kie.ai/market/google/gemini-omni-flash-1-1) carries no on/off
  //     lever, so there is nothing for applyVideoAudioToggle to write.
  //   - NOT native_speech: "Multi-turn voice extension: Generating spoken
  //     dialogue or speech is supported when extending previously generated
  //     videos via multi-turn (`previous_interaction_id`)" — a field KIE's
  //     createTask schema does not expose, so the dialogue path is unreachable
  //     on our transport. Held to the Wan 3.0 bar: no documented dialogue
  //     guarantee on the path we actually drive ⇒ ambient, and upgrade only on
  //     a live probe (the kling-3.0 standard). Classifying it native_speech
  //     would reroute the Story→Video dialogue pipeline past the lip-sync pass.
  //   - NOT audio_driven either: "Uploading audio references is unsupported in
  //     the current version of the API", and "any audio in a video reference is
  //     ignored" — there is no reference-audio transport to be driven by, and
  //     runGeminiOmni sends `audio_ids` ONLY for a
  //     character's pinned voice persona (a preset voice, never a recording), which
  //     is not a reference-audio transport and leaves the mode `ambient`.
  // Audio is priced into the per-tier rate, so NOT cost-affecting.
  "gemini-omni-video": { mode: "ambient", alwaysOn: true },
  "gemini-omni-flash": { mode: "ambient", alwaysOn: true },
}

const VIDEO_AUDIO_NONE: VideoAudioCapability = { mode: "none" }

/** Audio capability for a video model. Unlisted/undefined → silent (`none`). */
export function getVideoAudioCapability(
  model: string | undefined,
): VideoAudioCapability {
  return (model ? VIDEO_AUDIO_CAPABILITY[model] : undefined) ?? VIDEO_AUDIO_NONE
}

/**
 * True when the model produces any audio track at all. Drives the config-panel
 * audio toggle: `false` → disable the toggle + show a "this model has no audio"
 * note (never restrict the model choice — just explain the limitation).
 */
export function videoModelSupportsAudio(model: string | undefined): boolean {
  return getVideoAudioCapability(model).mode !== "none"
}

/**
 * True when the model can produce lip-synced spoken DIALOGUE — either natively
 * (VEO 3.x, Kling 2.6/3.0/Omni) or driven by a supplied audio track (Seedance
 * 2.0). Drives the Story→Video dialogue auto-pick: in-model speech + character
 * revoice (VEO, Kling) / character-voiced reference audio (Seedance 2.0) vs.
 * the TTS + separate-lip-sync fallback. Ambient-only models (Seedance 1.x)
 * return `false` — their audio is SFX, not speech.
 */
export function videoModelCanSpeakDialogue(model: string | undefined): boolean {
  const mode = getVideoAudioCapability(model).mode
  return mode === "native_speech" || mode === "audio_driven"
}

/**
 * THE audio intent of a video request for one model — `undefined` when the
 * request expresses none (the model's own default then applies). The ONE
 * reading of the request's audio fields: {@link applyVideoAudioToggle} (what
 * the model is SENT) and `buildVideoCreditModelIdentifier` (the `:audio` row
 * it is PRICED at) both resolve through it, so the two cannot disagree.
 *
 * - A cost-affecting model reads `sound` alone (Kling: the field its `:audio`
 *   surcharge has always keyed off), unless it declares `readsGenerateAudio`:
 *   then `sound`, else `generateAudio` (PixVerse V6 Max).
 * - A model that declares `"first"` reads the two in the other order (Kling 3
 *   Omni, Kling 4.5 Preview).
 * - Every other model reads `sound`, else the `generateAudio` alias.
 */
export function videoAudioIntent(provider: string | undefined, req: VideoAudioRequest | undefined): boolean | undefined {
  if (getVideoAudioCapability(provider).readsGenerateAudio === "first") return req?.generateAudio ?? req?.sound
  if (videoReadsSoundAlone(provider)) return req?.sound
  return req?.sound ?? req?.generateAudio
}

/** Whether a model's sound is read from `sound` alone, whatever `generateAudio` says (Kling 2.6 and 3.0). */
export function videoReadsSoundAlone(provider: string | undefined): boolean {
  const cap = getVideoAudioCapability(provider)
  return cap.affectsCost === true && !cap.readsGenerateAudio
}

/**
 * Whether a request PRICES with audio on a cost-affecting model: its intent
 * ({@link videoAudioIntent}), else the model's own default (`defaultOn`). The
 * provider runner of such a model renders the same state.
 */
export function videoAudioPricedOn(provider: string | undefined, req: VideoAudioRequest | undefined): boolean {
  return videoAudioIntent(provider, req) ?? (getVideoAudioCapability(provider).defaultOn === true)
}

/**
 * Write the caller's neutral "enable native audio" intent onto a KIE provider
 * `input` under whichever field the chosen model actually reads, per
 * `VIDEO_AUDIO_CAPABILITY.field`. This is the single dispatch point that fixes
 * the recurring "sound toggle dropped on Seedance/VEO" bug class: callers pass
 * the model-agnostic toggle ONCE and never need to know that Kling's lever is
 * `sound` while Seedance's is `generate_audio`.
 *
 * - `sound` is the canonical neutral name; `generateAudio` is accepted as a
 *   legacy alias (the workflow node + some clients send that key). `sound` wins
 *   if both are present, except on a model whose own switch is `generateAudio`
 *   (`readsGenerateAudio: "first"`).
 * - **The intent is {@link videoAudioIntent}'s** — the same reading the `:audio`
 *   credit surcharge (`AUDIO_ADDON_PROVIDERS` in `credit-identifiers.ts`) is
 *   built from. That makes a billed-but-not-generated (or generated-but-not-
 *   billed) divergence structurally impossible: the model and the surcharge
 *   read the same fields. Kling 2.6 and 3.0 honour ONLY `sound`; a model with
 *   `readsGenerateAudio` and every free model also the `generateAudio` alias.
 * - No-op for `alwaysOn` models (VEO — audio can't be toggled) and silent /
 *   unlisted models (no `field`), and when the caller expressed no intent
 *   (leaves the model's own default in place).
 *
 * Future audio models are covered automatically by adding a
 * `VIDEO_AUDIO_CAPABILITY` entry — already guarded by the
 * `video-audio-capability` drift test, so this never silently regresses.
 */
export function applyVideoAudioToggle(
  input: Record<string, unknown>,
  provider: string | undefined,
  opts: { sound?: boolean; generateAudio?: boolean } | undefined,
): void {
  const cap = getVideoAudioCapability(provider)
  if (!cap.field) return // alwaysOn (VEO) or silent/unlisted model — nothing to toggle
  // The one reading of the request's audio fields, shared with the credit
  // surcharge (see videoAudioIntent, which also says which field wins when both are set).
  const enabled = videoAudioIntent(provider, opts)
  if (enabled === undefined) return // no intent — keep the model's own default
  if (cap.field === "generateAudio") input.generate_audio = enabled
  else if (cap.field === "audio") input.audio = enabled
  else if (cap.field === "generateAudioSwitch") input.generate_audio_switch = enabled
  else input.sound = enabled
}

/**
 * Video models where a quality/mode parameter (e.g., videoSize "high") incurs higher cost.
 * When provider is in this set and mode is "high", ":high" is appended to the identifier.
 */
export const MODE_ADDON_PROVIDERS = new Set<string>([
])

/**
 * VEO 3.x providers where credit cost depends on the requested output
 * resolution (720p default vs 1080p inline; 4K is via the separate
 * upgrade endpoint and isn't part of this set). When provider is in
 * this set and resolution !== "720p", `:1080p` is appended to the
 * identifier so the credit lookup hits the per-resolution rate.
 *
 * Per KIE pricing (verified 2026-05-06):
 *   veo3_lite:    720p=30 KIE cr, 1080p=35 KIE cr
 */
export const VEO_RESOLUTION_TIERED_PROVIDERS = new Set<string>([
  "veo3_lite",
])

/**
 * Video variable pricing config — which params affect credit cost per model.
 * "duration" = cost varies by video length
 * "duration+audio" = cost varies by length AND audio on/off
 * "duration+resolution+audio" = cost varies by length, resolution AND audio on/off
 */
export const VIDEO_VARIABLE_PRICING: Record<string, "duration" | "duration+audio" | "duration+mode" | "duration+resolution+ref" | "duration+resolution" | "duration+resolution+audio"> = {
  "kling-3.0": "duration+resolution+audio",
  "kling-3-omni": "duration+resolution+audio",
  "kling": "duration+audio",
  "kling-turbo": "duration",
  "kling-master": "duration",
  "grok-i2v": "duration+resolution",
  "wan-i2v": "duration+resolution",
  "wan": "duration+resolution",
  "hailuo-2.3-pro": "duration+resolution",
  "hailuo-2.3": "duration+resolution",
  "hailuo-standard": "duration+resolution",
  "seedance-2": "duration+resolution+ref",
  "seedance-2-fast": "duration+resolution+ref",
  "seedance-2-mini": "duration+resolution+ref",
  "seedance-2-5": "duration+resolution+ref",
  "seedance-2-5-flash": "duration+resolution+ref",
  "seedance-2-6": "duration+resolution+ref",
  "seedance-2-6-flash": "duration+resolution+ref",
  // MiniMax Hailuo 3 — per-second rate at two resolution tiers (2K default /
  // 768P). Duration + resolution form the composite (bare = 2K, ":768p"
  // appended for the cheaper tier); ref-video input seconds + extra input
  // images are billed via the dedicated compute hook, not the identifier.
  "minimax-h3": "duration+resolution",
  // Grok Imagine Video 1.5 — per-second billing at 480p / 720p / 1080p (no
  // video-ref dimension, no per-image or per-frame part).
  "grok-imagine-video-1.5": "duration+resolution",
  // Wan 2.7 — per-second at two resolution rates; no reference or audio dimension.
  "wan-2.7-i2v": "duration+resolution",
  "wan-2.7-t2v": "duration+resolution",
  // Wan 3.0 family — per-second billing at three resolution rates (no video-ref
  // dimension: a reference run bills the row of output + clip seconds,
  // `billsReferenceVideoOnOutputLadder`). No gemini-omni-flash
  // entry, mirroring gemini-omni-video which has none either.
  "wan-3": "duration+resolution",
  "wan-3-prime": "duration+resolution",
  // HappyWan / Prime — per-second at three resolution rates; a reference run's
  // clips are priced as a part of their own (`billsReferenceVideoInputPart`),
  // not through the identifier.
  "happywan": "duration+resolution",
  "happywan-prime": "duration+resolution",
  // Vidu Q4 — per-second billing at five resolution rates; no reference or
  // audio dimension.
  "vidu-q4": "duration+resolution",
  // MAGI-2 — per-second at its one resolution; no reference or audio dimension.
  "magi-2": "duration+resolution",
  // Muse Video 2.0 — per-second at its one resolution; no reference or audio dimension.
  "muse-video-2": "duration+resolution",
  // Kling 4.0 — per-second at two resolution rates; `kling-4` adds the
  // reference-video rate.
  "kling-4": "duration+resolution+ref",
  "kling-4-keyframes": "duration+resolution",
  // Kling 4.0 Flash — per-second at 720p, plus the reference-video rate.
  "kling-4-5-preview": "duration+resolution",
  "kling-4-flash": "duration+resolution+ref",
  // Gemini Omni Flash 1.2 — per-second at four resolution rates; a video edit
  // bills the same rates over the source clip.
  "gemini-omni-flash-1-2": "duration+resolution",
  // PixVerse V6 Max — per-second at four quality rates, each with and without
  // native audio.
  "pixverse-v6-max": "duration+resolution+audio",
  "pixverse-v7": "duration+resolution",
  // LTX 2.5 — per-second at each resolution (frame rate does not change it).
  "ltx-2.5-fast": "duration+resolution",
  "ltx-2.5-pro": "duration+resolution",
  // Seedance v1 — 5 or 10 s at each resolution, the same from text and from an image.
  "bytedance-lite": "duration+resolution",
  "bytedance-pro": "duration+resolution",
  "bytedance-pro-fast": "duration+resolution",
}

/**
 * @deprecated Read {@link pricedOutputDurationSec} (or the catalog's
 * `defaultDuration`). Kept only as a derived view of `MODEL_CATALOG` for
 * consumers of the published package that imported the old hand-kept map; no
 * pricing path reads it (`pricing-default-duration-guard.test.ts` fails the
 * build if one does).
 */
export const PRICING_DEFAULT_DURATION_SEC: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(
    Object.values(MODEL_CATALOG)
      .filter((e) => e.kind === "video" && typeof e.defaultDuration === "number")
      .map((e) => [e.id, e.defaultDuration as number]),
  ),
)

/**
 * The legal length nearest to `requested` — ties go to the earlier (shorter)
 * entry of the list. This is the SAME rule every video runner snaps a request
 * with (`snapToAllowedDuration` delegates here), so the length a request is
 * priced at and the length it renders can never be two different numbers.
 */
export function snapToNearestDuration(requested: number, allowed: readonly number[] | undefined): number {
  if (!allowed || allowed.length === 0) return requested
  if (allowed.includes(requested)) return requested
  return allowed.reduce((best, d) => (Math.abs(d - requested) < Math.abs(best - requested) ? d : best))
}

/**
 * The length a model renders when the request names none, from the model
 * catalog (`defaultDuration`); else its shortest legal length; else 5 for an id
 * the catalog does not list. A video model that is priced by length MUST
 * declare `defaultDuration` (`pricing-default-duration-sync.test.ts`).
 */
export function videoDefaultDurationSec(provider: string): number {
  const entry = MODEL_CATALOG[provider]
  if (typeof entry?.defaultDuration === "number") return entry.defaultDuration
  const shortest = entry?.durations?.length ? Math.min(...entry.durations) : undefined
  return shortest ?? 5
}

/**
 * The output seconds a video request is CHARGED at — the ONE funnel every
 * price path reads (the credit identifier's tier, the run reservation and
 * commit, the editor and server estimates, the Seedance and MiniMax
 * reference-video reservations and the Loop Trim refund).
 *
 *  - no duration (or an unusable one) → the model's own default render length
 *    (`MODEL_CATALOG[provider].defaultDuration`), never a global 5;
 *  - a duration the model does not offer → the nearest one it does
 *    ({@link snapToNearestDuration}, the runners' own rule), because that is the
 *    length it renders;
 *  - AUTO (`VIDEO_DURATION_AUTO`) → the model's longest clip: the model picks
 *    the length, `commit_credits` refunds a surplus but never collects a
 *    deficit, and the delivered clip is measured at settle time
 *    (lib/seedance2-ref-video-settle.ts).
 *
 * A literal `?? 5` (or `?? 8`) at any pricing site re-opens the gap this closes;
 * `pricing-default-duration-guard.test.ts` fails the build on one.
 */
export function pricedOutputDurationSec(provider: string, requested: number | string | undefined): number {
  const fallback = videoDefaultDurationSec(provider)
  const parsed = typeof requested === "string" ? parseInt(requested, 10) : requested
  if (parsed === undefined || Number.isNaN(parsed)) return fallback
  if (parsed <= 0) {
    return isAutoVideoDuration(parsed) && supportsAutoVideoDuration(provider)
      ? maxVideoDurationSec(provider) ?? fallback
      : fallback
  }
  return snapToNearestDuration(parsed, MODEL_CATALOG[provider]?.durations)
}

/**
 * The one length (seconds) `provider` renders a run that carries reference
 * pictures at, whatever length the request names (the catalog's
 * `referenceRunDurationSec`); `undefined` on a model whose reference run
 * renders the requested length. A retired id answers as the model it runs as.
 * The runner sends this length, so a client reads it to show the length such
 * a run delivers.
 */
export function videoReferenceRunDurationSec(provider: string | undefined): number | undefined {
  if (!provider) return undefined
  return MODEL_CATALOG[canonicalVideoProvider(provider) as string]?.referenceRunDurationSec
}

/** The `generationType` of a request that declares its pictures are references, not frames. */
export const VIDEO_REFERENCE_GENERATION_TYPE = "REFERENCE_2_VIDEO"

/**
 * What decides whether a video request is SENT as a reference run, read off
 * the request as it reaches the runner (a route body after its references are
 * assembled, a workflow node's payload, a queued job's data):
 *
 * - `referenceImageCount`: the reference pictures it sends (`referenceImageUrls`,
 *   blank entries not counted). Pictures a client attaches another way (a
 *   character's or a connected reference's images) count once they are in that
 *   list, which is where the server puts them before the run.
 * - `generationType`: the request's own, when it sends one.
 * - `hasStartFrame`: it sends a start frame (`imageUrl`).
 * - `hasEndFrame`: it sends an end frame (`endFrameUrl`).
 * - `frameDelivery`: how it asks for its frames to be delivered, when it says
 *   (`"reference"`: its frames are moved into the reference pictures before
 *   the run).
 * - `lane`: the endpoint it runs on; the image lane when not said.
 */
export interface VideoRunReferenceInputs {
  readonly referenceImageCount: number
  readonly generationType?: string | null
  readonly hasStartFrame?: boolean
  readonly hasEndFrame?: boolean
  readonly frameDelivery?: string | null
  readonly lane?: "image-to-video" | "text-to-video"
}

/** The `frameDelivery` of a request that asks for its frames to be sent as reference pictures. */
export const VIDEO_REFERENCE_FRAME_DELIVERY = "reference"

/**
 * {@link VideoRunReferenceInputs} of a request body, node payload or job data
 * (`referenceImageUrls`, `generationType`, `imageUrl`, `endFrameUrl`,
 * `frameDelivery`), on `lane`. An end frame and a reference delivery are named
 * only where the request has them.
 */
export function videoRunReferenceInputsOf(
  request: Readonly<Record<string, unknown>> | null | undefined,
  lane: "image-to-video" | "text-to-video" = "image-to-video",
): VideoRunReferenceInputs {
  const urls = Array.isArray(request?.referenceImageUrls) ? request.referenceImageUrls : []
  const sent = (v: unknown): boolean => typeof v === "string" && v.trim().length > 0
  return {
    lane,
    referenceImageCount: urls.filter(sent).length,
    generationType: typeof request?.generationType === "string" ? request.generationType : undefined,
    hasStartFrame: sent(request?.imageUrl),
    ...(sent(request?.endFrameUrl) ? { hasEndFrame: true } : {}),
    ...(request?.frameDelivery === VIDEO_REFERENCE_FRAME_DELIVERY ? { frameDelivery: VIDEO_REFERENCE_FRAME_DELIVERY } : {}),
  }
}

/**
 * Whether a request is sent as a reference run: its pictures (or, declared,
 * its frames) go to the model as references. The runner's own rule, held to it
 * by the runner's tests:
 *
 * - on the text lane, when it sends at least one reference picture;
 * - on the image lane, when it sends at least one reference picture, whatever
 *   mode it names (beside a start frame the frame is seated after them; with
 *   none there is no frame to send, so the pictures are the run);
 * - on the image lane, when it declares it (`generationType`
 *   {@link VIDEO_REFERENCE_GENERATION_TYPE}: its frames are then sent as
 *   references even with no picture);
 * - on the image lane, when it sends a frame and asks for its frames to be
 *   delivered as references ({@link VIDEO_REFERENCE_FRAME_DELIVERY}): the
 *   frames become its reference pictures before the run. (Every model that
 *   renders a reference run at one length takes that delivery, so the answer
 *   is exact wherever a length depends on it: `video-reference-run-length.test.ts`.)
 */
export function videoRunSendsAsReferences(run: VideoRunReferenceInputs): boolean {
  const pictures = run.referenceImageCount > 0
  if (run.lane === "text-to-video") return pictures
  if (pictures || run.generationType === VIDEO_REFERENCE_GENERATION_TYPE) return true
  return run.frameDelivery === VIDEO_REFERENCE_FRAME_DELIVERY && (run.hasStartFrame === true || run.hasEndFrame === true)
}

/**
 * What a run wires, as the place that builds its request reads it (a route
 * body, a workflow node's payload, the editor's own Run) before it decides
 * whether to DECLARE reference mode ({@link videoRunDeclaresReferenceMode}):
 *
 * - `hasStartFrame`: a start frame the user gave (never an end frame standing
 *   in for one, nor a picture that filled the empty slot from a prompt mention).
 * - `referenceImageCount`: the reference pictures it sends.
 * - `hasReferenceVideo`: it sends a reference video (a builder that has none
 *   to send leaves it out).
 * - `asksForReferenceMode`: the run's own choice of reference mode: a node's
 *   `veoMode: "reference"`, or the mode a request names itself.
 */
export interface VideoRunWiring {
  readonly hasStartFrame: boolean
  readonly referenceImageCount: number
  readonly hasReferenceVideo?: boolean
  readonly asksForReferenceMode?: boolean
}

/**
 * Whether the request a run sends DECLARES reference mode (`generationType`
 * {@link VIDEO_REFERENCE_GENERATION_TYPE}). The one rule every builder of a
 * video request takes (the direct route, both workflow node cases, the
 * editor's Run), so the same wiring is sent the same way on each (decided
 * 2026-12-27):
 *
 * - a run that asks for reference mode itself declares it, whatever is wired;
 * - a start frame beside reference pictures does NOT: the runner then seats
 *   the pictures first and the frame (and an end frame) after them, named in
 *   the prompt as the opening (closing) frame, and sends reference mode
 *   itself. Declared, the same request would be sent as its pictures alone
 *   and the frame would be left out;
 * - pictures with no start frame, or a reference video with no pictures,
 *   declare it.
 *
 * An end frame changes nothing here. {@link videoRunSendsAsReferences} reads
 * every one of these shapes with pictures as a reference run, declared or not,
 * so the length, the Loop Trim add-on, the free-credit limit and the price do
 * not depend on the answer. Change the two together.
 */
export function videoRunDeclaresReferenceMode(wiring: VideoRunWiring): boolean {
  if (wiring.asksForReferenceMode === true) return true
  const pictures = wiring.referenceImageCount > 0
  if (wiring.hasStartFrame && pictures) return false
  return pictures || wiring.hasReferenceVideo === true
}

/**
 * The fixed length (seconds) this run renders at because it is sent as a
 * reference run ({@link videoRunSendsAsReferences}) on a model that renders
 * such a run at one length ({@link videoReferenceRunDurationSec}); `undefined`
 * for every other run, which renders the length it asks for.
 */
export function videoReferenceRunLengthSec(provider: string | undefined, run: VideoRunReferenceInputs | null | undefined): number | undefined {
  const fixed = videoReferenceRunDurationSec(provider)
  return fixed !== undefined && run && videoRunSendsAsReferences(run) ? fixed : undefined
}

/**
 * The length (seconds) a run of `provider` renders, and so the length every
 * rule that counts a run's seconds reads: its reference-run length
 * ({@link videoReferenceRunLengthSec}) when it is sent as a reference run on a
 * model that declares one, else the requested length as every run renders it
 * ({@link pricedOutputDurationSec}).
 */
export function videoRunDurationSec(
  provider: string,
  requested: number | string | undefined,
  run: VideoRunReferenceInputs | null | undefined,
): number {
  return videoReferenceRunLengthSec(provider, run) ?? pricedOutputDurationSec(provider, requested)
}

/**
 * True when a run of `provider` that carries reference pictures and no start
 * frame does not use an end frame sent beside them (the catalog's
 * `referenceRunIgnoresLoneEndFrame`): the pictures alone are sent. A client
 * reads it to say so before the run. A retired id answers as the model it
 * runs as.
 */
export function videoReferenceRunIgnoresLoneEndFrame(provider: string | undefined): boolean {
  if (!provider) return false
  return MODEL_CATALOG[canonicalVideoProvider(provider) as string]?.referenceRunIgnoresLoneEndFrame === true
}

/**
 * `durationSec` (a length the model offers) as the model renders it at a
 * resolution and frame rate: unchanged unless the model's `longClipLimit`
 * leaves it out there, then the nearest length it does render there (LTX 2.5
 * Fast at 1440p or 48 / 50 fps: 16 s → 10 s). Every model without the limit
 * answers `durationSec` unchanged. The credit identifier reads it with the
 * resolution alone, so it never names a row that is not seeded;
 * `pricedVideoSelection` and the KIE runner read it with the frame rate too,
 * so what is priced is what is sent.
 */
export function videoDurationCappedAt(
  provider: string,
  durationSec: number,
  at: { resolution?: string; fps?: unknown },
): number {
  // A model without the limit gets its length back as given: snapping onto its
  // `durations` is `pricedOutputDurationSec`'s job, never this one's.
  if (!MODEL_CATALOG[provider]?.longClipLimit) return durationSec
  const allowed = videoDurationsAt(provider, at)
  return allowed && allowed.length > 0 && !allowed.includes(durationSec) ? snapToNearestDuration(durationSec, allowed) : durationSec
}

/** Models that accept `VIDEO_DURATION_AUTO` — a catalog capability (docs.kie.ai:
 *  the Seedance 2 family, "4-15 seconds or -1" / 2.5 "Special values -1"). */
export function supportsAutoVideoDuration(provider: string | undefined): boolean {
  return !!provider && MODEL_CATALOG[provider]?.autoDuration === true
}

/** Models that accept a reference task type declaration — a catalog capability
 *  (`MODEL_CATALOG[id].referenceTaskTypes`, see `SEEDANCE_REFERENCE_TASK_TYPES`). */
export function supportsReferenceTaskType(provider: string | undefined): boolean {
  return !!provider && (MODEL_CATALOG[provider]?.referenceTaskTypes?.length ?? 0) > 0
}

/** What a request knows that decides its reference task type. */
export interface SeedanceTaskTypeFacts {
  provider: string | undefined
  /** The value the request carries, unvalidated: anything but a declared value is Auto. */
  requested: unknown
  /**
   * @deprecated Not read: a draft declares exactly as any other run does. Kept
   * so a caller that still passes it compiles; leave it out.
   */
  draft?: boolean
  /** Reference images only: a start or end frame is not counted. */
  referenceImageCount: number
  referenceAudioCount: number
  /** One entry per reference video; `undefined` = its length could not be measured. */
  referenceVideoSec: ReadonlyArray<number | undefined>
  aspectRatio: string | undefined
  duration: number | undefined
  /**
   * Extend Video's recipe declares the type: the model's `recipeTaskTypes`
   * count beside its `referenceTaskTypes` ({@link listedSeedanceTaskType}).
   * Never set for a generation request.
   */
  recipe?: boolean
}

/** The declaration a request sends (if any), and the ratio and length it runs at. */
export interface SeedanceTaskTypeResolution {
  /** `undefined`: nothing is declared and the provider guesses from the prompt. */
  taskType: DeclaredSeedanceTaskType | undefined
  aspectRatio: string | undefined
  duration: number | undefined
  /** Each change made to the ratio or length, for disclosure. Empty when nothing changed. */
  adjustments: ModelInputAdjustment[]
}

/** The aspect ratio an `extend` runs at: the reference video's own (an `edit`
 *  takes its whole shape from `SEEDANCE_VIDEO_EDIT_SHAPE`). */
const SEEDANCE_EXTEND_ASPECT = "adaptive"

/**
 * `requested` when the model's catalog `referenceTaskTypes` lists it (strict
 * match), else `undefined`. The one membership test: the resolver below and the
 * provider adapter that writes the value both ask it. `recipe`: Extend Video's
 * recipe asks, and the model's `recipeTaskTypes` count too — a type only the
 * recipe may declare is never honoured from a generation request.
 */
export function listedSeedanceTaskType(
  provider: string | undefined,
  requested: unknown,
  options: { readonly recipe?: boolean } = {},
): DeclaredSeedanceTaskType | undefined {
  if (!provider) return undefined
  const entry = MODEL_CATALOG[provider]
  return entry?.referenceTaskTypes?.find((t) => t === requested)
    ?? (options.recipe ? entry?.recipeTaskTypes?.find((t) => t === requested) : undefined)
}

/** How many of each kind of reference media a request carries. A start or end frame is not reference media. */
export interface SeedanceReferenceMediaCount {
  imageCount: number
  videoCount: number
  audioCount: number
}

/**
 * Whether a request's reference media is what the declared type needs:
 * `reference` takes any reference media; `edit` and `extend` need a reference
 * video, since both act on one. The one media rule: the resolver below asks it
 * of the request, and the provider adapter of the body as it will be sent.
 */
export function seedanceTaskTypeFitsMedia(type: DeclaredSeedanceTaskType, media: SeedanceReferenceMediaCount): boolean {
  return type === "reference" ? media.imageCount + media.videoCount + media.audioCount > 0 : media.videoCount > 0
}

/**
 * The source clip lengths (seconds, inclusive) an `edit` declaration accepts on
 * `provider` — its catalog `editSource` — or `undefined` for a model that lists
 * no edit. Seedance 2.5 and Flash: `SEEDANCE_EDIT_REF_VIDEO_SEC` (4–30 s);
 * HappyWan and Prime: 2–45 s, the model's own clip limits.
 */
export function editSourceVideoSecFor(provider: string | undefined): { min: number; max: number } | undefined {
  const source = provider ? MODEL_CATALOG[provider]?.editSource : undefined
  return source ? { min: source.minSec, max: source.maxSec } : undefined
}

/** Whether `provider`'s edit takes exactly one reference video, the clip it edits (catalog `editSource.oneVideo`). */
export function editTakesOneSourceVideo(provider: string | undefined): boolean {
  return !!provider && MODEL_CATALOG[provider]?.editSource?.oneVideo === true
}

/**
 * Why a request that asks `provider` for an `edit` cannot run as one, or
 * `undefined` when it can (or asks for no edit). Only a model whose edit takes
 * ONE source video (`editSource.oneVideo`: HappyWan) is judged: an edit sent
 * several reference videos is refused before anything is held — the model is
 * told to edit "the input video", so a second clip would leave which one it
 * edits to chance. A request with none is not an edit (the declaration is
 * dropped, as on every model). The routes, the workflow run and the provider
 * all ask it.
 */
export function editSourceProblem(provider: string | undefined, requested: unknown, referenceVideoCount: number): string | undefined {
  if (listedSeedanceTaskType(provider, requested) !== "edit" || !editTakesOneSourceVideo(provider)) return undefined
  if (referenceVideoCount <= 1) return undefined
  return `${provider} takes at most 1 reference video for an edit (the clip it edits); this request sends ${referenceVideoCount}. Remove ${referenceVideoCount - 1}.`
}

/**
 * Why a request that asks `provider` for an `edit` cannot run at the size it
 * asks, or `undefined` when it can (or asks for no edit). A size the model
 * renders only on a run of its own (catalog `generateOnlyResolutions`:
 * HappyWan Prime's 4K, decided 2026-12-19, unproven in an edit) is refused
 * before anything is held, rather than the edit run at another size. A
 * declared edit with no video is not an edit (dropped, as on every model).
 * The routes, the workflow run and the provider all ask it, beside
 * {@link editSourceProblem}.
 */
export function editResolutionProblem(provider: string | undefined, requested: unknown, referenceVideoCount: number, resolution: unknown): string | undefined {
  if (!provider || referenceVideoCount === 0 || listedSeedanceTaskType(provider, requested) !== "edit") return undefined
  const only = MODEL_CATALOG[provider]?.generateOnlyResolutions ?? []
  if (only.length === 0 || typeof resolution !== "string") return undefined
  const asked = explicitFourKOf(provider, resolution) ?? resolution.trim().toLowerCase()
  if (!only.includes(asked)) return undefined
  const label = MODEL_CATALOG[provider]?.label ?? provider
  const offered = (MODEL_CATALOG[provider]?.resolutions ?? []).filter((r) => !only.includes(r))
  return `${label} does not edit a video at ${asked.toUpperCase()}: choose ${offered.join(", ")} for the edit, or make a new clip at ${asked.toUpperCase()} without the edit.`
}

/**
 * Whether every reference video fits `provider`'s edit window
 * ({@link editSourceVideoSecFor}). A clip whose length is unknown fits only
 * where the window IS the model's own clip limits (HappyWan): the model itself
 * refuses a clip outside them, uncharged, so nothing is lost by declaring the
 * edit asked for. Where the window is narrower than what the model takes
 * (Seedance 2.5: 4–30 s against 2–30 s) an unknown clip runs undeclared.
 */
function editReferenceVideosFit(provider: string, referenceVideoSec: ReadonlyArray<number | undefined>): boolean {
  const window = editSourceVideoSecFor(provider)
  if (!window) return false
  const limits = VIDEO_REF_VIDEO_DURATION_LIMITS[provider]
  const unknownFits = !!limits && limits.minSec >= window.min && limits.maxSec <= window.max
  return referenceVideoSec.every((sec) => typeof sec === "number" && Number.isFinite(sec) && sec > 0
    ? sec >= window.min && sec <= window.max
    : unknownFits)
}

/**
 * The ONE place that decides whether a request declares a reference task type,
 * and the aspect ratio and length that declaration forces.
 *
 * Declared only when every condition holds; otherwise the result is the input
 * unchanged (no declaration, ratio and length as given, nothing reported):
 *   - the request asks for a value the model's catalog `referenceTaskTypes`
 *     LISTS, matched exactly. The list is what is honoured: a model that lists
 *     nothing, a value it does not list (`auto`, a wrong case, a number) and a
 *     model that lists only some values are all Auto;
 *   - it has the reference media the type needs
 *     ({@link seedanceTaskTypeFitsMedia}): `edit` and `extend` need a
 *     reference video;
 *   - for `edit`, every reference video is inside the model's edit window
 *     (`editSourceVideoSecFor`, its catalog `editSource`: Seedance 2.5 4–30 s,
 *     HappyWan 2–45 s), measured — an unmeasured clip fits only where that
 *     window is the model's own clip limits; and on a model whose edit takes
 *     one source video (`editSource.oneVideo`), exactly one is sent.
 *
 * What a declaration forces:
 *   - `reference` — nothing;
 *   - `edit`      — the edit shape, `SEEDANCE_VIDEO_EDIT_SHAPE` (`"adaptive"`
 *                   and Auto length): the output takes the video's own shape
 *                   and length;
 *   - `extend`    — `"adaptive"`; a fixed length is kept, and Auto or no length
 *                   becomes the model's catalog `defaultDuration`.
 *
 * Each value it changes is reported as one adjustment; a value it fills where
 * the request had none is not a correction and reports nothing, and neither is
 * a ratio that already runs at the forced one (`"Auto"` with a reference video
 * runs at `"adaptive"`).
 *
 * A draft (`draft: true`) is no exception: it declares, and is forced, exactly
 * as the same request without Draft (a draft and its 1080p finalize keep an
 * edit's own length and framing, measured). Pure.
 */
export function resolveSeedanceTaskType(facts: SeedanceTaskTypeFacts): SeedanceTaskTypeResolution {
  const { provider, aspectRatio, duration, referenceVideoSec } = facts
  const unchanged: SeedanceTaskTypeResolution = { taskType: undefined, aspectRatio, duration, adjustments: [] }
  const taskType = listedSeedanceTaskType(provider, facts.requested, { recipe: facts.recipe === true })
  if (!taskType || !provider) return unchanged
  const media = {
    imageCount: facts.referenceImageCount,
    videoCount: referenceVideoSec.length,
    audioCount: facts.referenceAudioCount,
  }
  if (!seedanceTaskTypeFitsMedia(taskType, media)) return unchanged
  if (taskType === "edit" && !editReferenceVideosFit(provider, referenceVideoSec)) return unchanged
  // An edit that takes one source video is not declared with several (refused
  // before the hold where a request asks for it, `editSourceProblem`).
  if (taskType === "edit" && editTakesOneSourceVideo(provider) && media.videoCount !== 1) return unchanged
  if (taskType === "reference") return { ...unchanged, taskType }

  const verb = taskType === "edit" ? "Edit" : "Extend"
  const nextAspect = taskType === "edit" ? SEEDANCE_VIDEO_EDIT_SHAPE.aspectRatio : SEEDANCE_EXTEND_ASPECT
  const adjustments: ModelInputAdjustment[] = []
  const askedAspect = typeof aspectRatio === "string" ? aspectRatio.trim() : ""
  // A ratio that already runs at the forced one is not replaced: the forced
  // value itself, or the "Auto" token, which a request with a reference video
  // runs at "adaptive" (`videoAutoAspectRunsAt`, the adapter's own rule).
  const runsAtForced = askedAspect.toLowerCase() === nextAspect
    || (isVideoAutoAspectToken(askedAspect) && videoAutoAspectRunsAt(provider, media.videoCount > 0) === nextAspect)
  if (askedAspect !== "" && !runsAtForced) {
    adjustments.push({
      field: "aspectRatio", from: askedAspect, to: nextAspect,
      reason: `${verb} keeps the video's own shape — using "${nextAspect}" instead of "${askedAspect}".`,
    })
  }

  let nextDuration: number
  if (taskType === "edit") {
    nextDuration = SEEDANCE_VIDEO_EDIT_SHAPE.duration
    if (duration !== undefined && !isAutoVideoDuration(duration)) {
      adjustments.push({
        field: "duration", from: duration, to: nextDuration,
        reason: `Edit keeps the video's own length — using Auto instead of ${duration}s.`,
      })
    }
  } else if (duration === undefined || isAutoVideoDuration(duration)) {
    nextDuration = videoDefaultDurationSec(provider)
    if (duration !== undefined) {
      adjustments.push({
        field: "duration", from: duration, to: nextDuration,
        reason: `Extend needs a set length — using ${nextDuration}s, the model's default, instead of Auto.`,
      })
    }
  } else {
    nextDuration = duration
  }

  return { taskType, aspectRatio: nextAspect, duration: nextDuration, adjustments }
}

/** The longest clip a duration-tiered provider can render (its top priced tier). */
export function maxVideoDurationSec(provider: string): number | undefined {
  const tiers = VIDEO_DURATION_TIERS[provider]
  return tiers && tiers.length > 0 ? tiers[tiers.length - 1]!.maxSeconds : undefined
}

/**
 * Resolution assumed for PRICING when a request names a provider but omits
 * `resolution` — the resolution twin of {@link PRICING_DEFAULT_DURATION_SEC},
 * and it MUST match the provider's KIE-side default (`extraParams.resolution`
 * in backend kie/models.ts) so an intent-less request reserves what it will
 * actually render.
 *
 * Without an entry, `buildVideoCreditModelIdentifier` falls back to the
 * CHEAPEST tier (480p) for a resolution-priced provider. That is safe only for
 * a model whose KIE default IS the cheapest tier; for one defaulting to 720p it
 * reserves the 480p price against a 720p render, and `commit_credits` cannot
 * collect the difference afterwards.
 *
 * Read it through {@link videoDefaultResolution}: the price of a request that
 * names no resolution (`buildVideoCreditModelIdentifier`), the resolution the
 * request is sent with (`pricedVideoSelection`) and the Seedance family's
 * provider request (backend kie/models.ts) all take it from that one function.
 */
export const PRICING_DEFAULT_RESOLUTION: Record<string, string> = {
  // Seedance 2, 2 Fast and 2 Mini — a request that names no resolution renders
  // 720p, and is charged the 720p row (decided 2026-12-25).
  "seedance-2": "720p",
  "seedance-2-fast": "720p",
  "seedance-2-mini": "720p",
  // KIE renders 720p when `resolution` is omitted (kie/models.ts extraParams).
  "seedance-2-5": "720p",
  // Seedance 2.5 Flash — KIE's documented default is 720p too (kie/models.ts extraParams).
  "seedance-2-5-flash": "720p",
  "seedance-2-6": "720p",
  "seedance-2-6-flash": "720p",
  // Wan 2.7 — KIE renders 1080p when `resolution` is omitted, and
  // normalizeWan27VideoResolution sends the same for anything unknown.
  "wan-2.7-i2v": WAN_27_VIDEO_DEFAULT_RESOLUTION,
  "wan-2.7-t2v": WAN_27_VIDEO_DEFAULT_RESOLUTION,
  // Wan 3.0 family — KIE's OWN default is 1080P, but the provider layer pins
  // 720P (normalizeWan3Resolution / WAN_3_DEFAULT_RESOLUTION) so the rendered
  // tier equals the tier the bare identifier bills. This declaration is what
  // makes the billed default explicit instead of an array ordering: the
  // RESOLUTION_DURATION_PRICING branch consults it before falling back to the
  // first tier, so the catalog can stay ascending without repricing anything.
  "wan-3": "720p",
  "wan-3-prime": "720p",
  // HappyWan family — KIE's OWN default is 1080P; the runner always sends the
  // resolution and pins 720P for an unset or unknown one (normalizeWan3Resolution),
  // so the rendered tier is the tier the bare identifier bills.
  "happywan": "720p",
  "happywan-prime": "720p",
  // Wan 2.6 — what the runner sends for no resolution (`wanRun`). Wan Turbo is
  // one id with a default per lane (480p from an image, 720p from text), so it
  // is not listed: `wanRun` fills it for the runner and the price.
  "wan-i2v": "720p",
  "wan": "1080p",
  // Vidu Q4 — KIE renders 720p when `resolution` is omitted, and
  // normalizeViduQ4Resolution pins the same tier for anything unknown.
  "vidu-q4": "720p",
  // MAGI-2 — 1080p is its only tier.
  "magi-2": MAGI_2_RESOLUTION,
  // Muse Video 2.0 — 720p is its only tier.
  "muse-video-2": MUSE_VIDEO_2_RESOLUTION,
  // Kling 4.0 — KIE renders 720p when `resolution` is omitted, and
  // normalizeKling4Resolution pins the same tier for anything unknown.
  "kling-4": "720p",
  "kling-4-keyframes": "720p",
  // Kling 4.0 Flash — 720p is its only tier.
  "kling-4-5-preview": "1080p",
  "kling-4-flash": "720p",
  // Gemini Omni Flash 1.2 — KIE renders 720p when `resolution` is omitted, and
  // the runner sends 720p for anything off its list.
  "gemini-omni-flash-1-2": "720p",
  // Grok Imagine — a run that names no size renders 480p from an image and 720p
  // from text (`grok` is its text-to-video id): grokImagineResolution.
  "grok-i2v": grokImagineResolution("image-to-video", undefined),
  "grok": grokImagineResolution("text-to-video", undefined),
  // Grok Imagine Video 1.5 — KIE renders 480p when `resolution` is omitted, and
  // normalizeGrokVideo15Resolution pins the same tier for anything unknown. It
  // is also the cheapest tier, so the bill does not move; declared so a run
  // that names no resolution is judged at 480p by the free-tier check (decided
  // 2026-11-11) and is sent 480p by pricedVideoSelection.
  "grok-imagine-video-1.5": "480p",
  // PixVerse V6 Max — KIE requires a quality and has no default; the runner
  // sends 720p for an omitted or unknown one (normalizePixverseV6MaxQuality),
  // never the 360p preview tier.
  "pixverse-v6-max": "720p",
  "pixverse-v7": "1080p",
  // LTX 2.5 — the schemas' own default (1080p); the runner sends it for an
  // omitted or unknown one (normalizeLtx25Resolution), never the cheaper 720p.
  "ltx-2.5-fast": LTX_2_5_DEFAULT_RESOLUTION,
  "ltx-2.5-pro": LTX_2_5_DEFAULT_RESOLUTION,
  // Hailuo 2.3, 2.3 Pro and 02 Standard: the runner sends 768P when none is named (hailuoRender).
  "hailuo-2.3": HAILUO_DEFAULT_RESOLUTION,
  "hailuo-2.3-pro": HAILUO_DEFAULT_RESOLUTION,
  "hailuo-standard": HAILUO_DEFAULT_RESOLUTION,
}

/**
 * The resolution a request that names none renders at, and so the one it is
 * priced, judged on free credits and sent at: the ONE function each of those
 * reads. Undefined for a model with no declared default. A retired model reads
 * the model it runs as.
 */
export function videoDefaultResolution(provider: string): string | undefined {
  return PRICING_DEFAULT_RESOLUTION[canonicalVideoProvider(provider) as string]
}

/** Gemini Omni Flash 1.2 per-second tiers — one per allowed duration (3–15s). */
const GEMINI_OMNI_12_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 13 },
  (_, i) => ({ maxSeconds: i + 3, suffix: `${i + 3}s` }),
)

/** HappyHorse 1.1 per-second tiers — one per allowed duration (3–15s), shared
 *  by all three modes (t2v/i2v/ref2v) which bill at identical published rates. */
const HAPPYHORSE_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 13 },
  (_, i) => ({ maxSeconds: i + 3, suffix: `${i + 3}s` }),
)

/**
 * Seedance 2, 2 Fast and 2 Mini per-second tiers — one per allowed duration
 * (4–15s), so a clip is priced at the length it renders. Older clients still
 * ask for the 4, 8, 12 and 15 s ids.
 */
const SEEDANCE_2_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 12 },
  (_, i) => ({ maxSeconds: i + 4, suffix: `${i + 4}s` }),
)

/**
 * Seedance 2.5 per-second tiers — one per allowed duration (4–30s), like
 * minimax-h3 and the Seedance 2 family.
 *
 * Per-second is REQUIRED here, not a nicety: the ladder snaps a request UP to
 * the first tier whose `maxSeconds` covers it and falls back to the LAST tier
 * when nothing does, so a coarse ladder over a 30s range would reserve the 15s
 * price for a 30s render. `commit_credits` only ever refunds a surplus and can
 * never collect an upward delta, so that under-reservation would be permanent.
 */
const SEEDANCE_2_5_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 27 },
  (_, i) => ({ maxSeconds: i + 4, suffix: `${i + 4}s` }),
)

/** Wan 2.7 per-second tiers — one per allowed duration (2-15s), both ids. */
const WAN_27_VIDEO_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 14 },
  (_, i) => ({ maxSeconds: i + 2, suffix: `${i + 2}s` }),
)

/**
 * Wan 3.0 per-second tiers — one per allowed duration (2-30s), shared by both
 * SKUs (the ladder shape is identical; only the seeded rates differ).
 *
 * Per-second is REQUIRED, not a nicety: the ladder snaps a request UP to the
 * first tier whose `maxSeconds` covers it and falls back to the LAST tier when
 * none does, so a coarse ladder over a 29-value range would reserve a
 * short-clip price for a 30s render. `commit_credits` only ever refunds a
 * surplus and can never collect an upward delta.
 */
const WAN_3_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 29 },
  (_, i) => ({ maxSeconds: i + 2, suffix: `${i + 2}s` }),
)

/**
 * HappyWan per-second tiers — one per allowed duration (2-45s), shared by both
 * SKUs and by Prime's reference-video input ladder. Per-second for the same
 * reason as Wan 3.0: the ladder snaps a request UP and falls back to the LAST
 * tier, so a coarse ladder would price a long render at a shorter tier, which
 * `commit_credits` can never collect afterwards.
 */
const HAPPYWAN_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 44 },
  (_, i) => ({ maxSeconds: i + 2, suffix: `${i + 2}s` }),
)

/**
 * Vidu Q4 per-second tiers — one per allowed duration (3-16s). Per-second for
 * the same reason as Wan 3.0: a coarse ladder would snap a long render down to
 * a shorter tier's price, which `commit_credits` can never collect afterwards.
 */
const VIDU_Q4_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 14 },
  (_, i) => ({ maxSeconds: i + 3, suffix: `${i + 3}s` }),
)

/** MAGI-2 per-second tiers — one per allowed duration (4-30s), all three task models. */
const MAGI_2_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 27 },
  (_, i) => ({ maxSeconds: i + 4, suffix: `${i + 4}s` }),
)

/** Muse Video 2.0 per-second tiers — one per allowed duration (4-30s). */
const MUSE_VIDEO_2_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 27 },
  (_, i) => ({ maxSeconds: i + 4, suffix: `${i + 4}s` }),
)

/** Kling 4.0 per-second tiers — one per allowed duration (3-30s), both ids. */
const KLING_4_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 28 },
  (_, i) => ({ maxSeconds: i + 3, suffix: `${i + 3}s` }),
)

/** Kling 4.0 Flash per-second tiers — one per allowed duration (3-20s). */
const KLING_4_FLASH_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 18 },
  (_, i) => ({ maxSeconds: i + 3, suffix: `${i + 3}s` }),
)

/** Kling 3.0 per-second tiers — one per allowed duration (3-15s). */
const KLING_3_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 13 },
  (_, i) => ({ maxSeconds: i + 3, suffix: `${i + 3}s` }),
)

/** PixVerse V6 Max per-second tiers — one per allowed duration (1-15s). */
const PIXVERSE_V6_MAX_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = Array.from(
  { length: 15 },
  (_, i) => ({ maxSeconds: i + 1, suffix: `${i + 1}s` }),
)

/** LTX 2.5 per-second tiers — one per length each tier renders (Fast 6-20 s
 *  and Pro 6-10 s, in 2 s steps); a request is snapped onto the catalog's
 *  `durations` (and Fast's `longClipLimit`) before it reaches them. */
const LTX_2_5_FAST_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = [6, 8, 10, 12, 14, 16, 18, 20].map((s) => ({ maxSeconds: s, suffix: `${s}s` }))
const LTX_2_5_PRO_DURATION_TIERS: Array<{ maxSeconds: number; suffix: string }> = [6, 8, 10].map((s) => ({ maxSeconds: s, suffix: `${s}s` }))

/**
 * Duration tier breakpoints for variable-priced video models.
 * Maps provider → array of { maxSeconds, suffix } in ascending order.
 * The first tier whose maxSeconds >= requested duration is used.
 */
export const VIDEO_DURATION_TIERS: Record<string, Array<{ maxSeconds: number; suffix: string }>> = {
  "kling-3.0": KLING_3_DURATION_TIERS,
  // Kling 3 Omni — the same 3-15 s, one tier per second.
  "kling-3-omni": KLING_3_DURATION_TIERS,
  "kling": [
    { maxSeconds: 5, suffix: "5s" },
    { maxSeconds: 10, suffix: "10s" },
  ],
  "kling-turbo": [
    { maxSeconds: 5, suffix: "5s" },
    { maxSeconds: 10, suffix: "10s" },
  ],
  "kling-master": [
    { maxSeconds: 5, suffix: "5s" },
    { maxSeconds: 10, suffix: "10s" },
  ],
  "grok-i2v": [
    { maxSeconds: 6, suffix: "6s" },
    { maxSeconds: 10, suffix: "10s" },
  ],
  "wan-i2v": [
    { maxSeconds: 5, suffix: "5s" },
    { maxSeconds: 10, suffix: "10s" },
    { maxSeconds: 15, suffix: "15s" },
  ],
  "hailuo-2.3-pro": [
    { maxSeconds: 6, suffix: "6s" },
    { maxSeconds: 10, suffix: "10s" },
  ],
  "hailuo-2.3": [
    { maxSeconds: 6, suffix: "6s" },
    { maxSeconds: 10, suffix: "10s" },
  ],
  "hailuo-standard": [
    { maxSeconds: 6, suffix: "6s" },
    { maxSeconds: 10, suffix: "10s" },
  ],
  "bytedance-lite": [
    { maxSeconds: 5, suffix: "5s" },
    { maxSeconds: 10, suffix: "10s" },
  ],
  "bytedance-pro": [
    { maxSeconds: 5, suffix: "5s" },
    { maxSeconds: 10, suffix: "10s" },
  ],
  "bytedance-pro-fast": [
    { maxSeconds: 5, suffix: "5s" },
    { maxSeconds: 10, suffix: "10s" },
  ],
  "seedance-2": SEEDANCE_2_DURATION_TIERS,
  "seedance-2-mini": SEEDANCE_2_DURATION_TIERS,
  // The length tiers of the earlier Seedance Extend rows
  // (`seedance-2-extend:<tier>:<res>`). No extend is priced on them any more —
  // each Seedance extend provider has a row per second (`tailExtendCreditId`)
  // — and the rows themselves were removed (migration 648); the tiers stay,
  // unread, as part of this published table.
  "seedance-2-extend": [
    { maxSeconds: 4, suffix: "4s" },
    { maxSeconds: 8, suffix: "8s" },
    { maxSeconds: 12, suffix: "12s" },
    { maxSeconds: 15, suffix: "15s" },
  ],
  "seedance-2-fast": SEEDANCE_2_DURATION_TIERS,
  "seedance-2-5": SEEDANCE_2_5_DURATION_TIERS,
  // Seedance 2.5 Flash — the same 4-30s, one tier per second.
  "seedance-2-5-flash": SEEDANCE_2_5_DURATION_TIERS,
  "seedance-2-6": SEEDANCE_2_5_DURATION_TIERS,
  "seedance-2-6-flash": SEEDANCE_2_5_DURATION_TIERS,
  "wan-2.7-i2v": WAN_27_VIDEO_DURATION_TIERS,
  "wan-2.7-t2v": WAN_27_VIDEO_DURATION_TIERS,
  "wan-3": WAN_3_DURATION_TIERS,
  "wan-3-prime": WAN_3_DURATION_TIERS,
  "happywan": HAPPYWAN_DURATION_TIERS,
  "happywan-prime": HAPPYWAN_DURATION_TIERS,
  "vidu-q4": VIDU_Q4_DURATION_TIERS,
  "magi-2": MAGI_2_DURATION_TIERS,
  "muse-video-2": MUSE_VIDEO_2_DURATION_TIERS,
  "kling-4": KLING_4_DURATION_TIERS,
  "kling-4-keyframes": KLING_4_DURATION_TIERS,
  "kling-4-5-preview": Array.from({ length: 43 }, (_, i) => ({ maxSeconds: i + 3, suffix: `${i + 3}s` })),
  "kling-4-flash": KLING_4_FLASH_DURATION_TIERS,
  "pixverse-v6-max": PIXVERSE_V6_MAX_DURATION_TIERS,
  "pixverse-v7": Array.from({ length: 88 }, (_, i) => ({ maxSeconds: i + 3, suffix: `${i + 3}s` })),
  "ltx-2.5-fast": LTX_2_5_FAST_DURATION_TIERS,
  "ltx-2.5-pro": LTX_2_5_PRO_DURATION_TIERS,
  "gemini-omni-flash-1-2": GEMINI_OMNI_12_DURATION_TIERS,
  // MiniMax Hailuo 3 — true per-second billing, at 2K and at 768P.
  // One tier per allowed second (4-15s) so the composite identifier
  // maps 1:1 to the seeded price — no rounding/overcharge for any on-menu
  // duration; the ":768p" resolution suffix is appended after the tier.
  "minimax-h3": [
    { maxSeconds: 4, suffix: "4s" },
    { maxSeconds: 5, suffix: "5s" },
    { maxSeconds: 6, suffix: "6s" },
    { maxSeconds: 7, suffix: "7s" },
    { maxSeconds: 8, suffix: "8s" },
    { maxSeconds: 9, suffix: "9s" },
    { maxSeconds: 10, suffix: "10s" },
    { maxSeconds: 11, suffix: "11s" },
    { maxSeconds: 12, suffix: "12s" },
    { maxSeconds: 13, suffix: "13s" },
    { maxSeconds: 14, suffix: "14s" },
    { maxSeconds: 15, suffix: "15s" },
  ],
  // Grok Imagine Video 1.5 — true per-second billing by resolution, with no
  // per-image or per-frame part. One tier per allowed second (1–15s) so the
  // composite identifier maps 1:1 to the seeded price — no rounding/overcharge
  // for any on-menu value.
  "grok-imagine-video-1.5": [
    { maxSeconds: 1, suffix: "1s" },
    { maxSeconds: 2, suffix: "2s" },
    { maxSeconds: 3, suffix: "3s" },
    { maxSeconds: 4, suffix: "4s" },
    { maxSeconds: 5, suffix: "5s" },
    { maxSeconds: 6, suffix: "6s" },
    { maxSeconds: 7, suffix: "7s" },
    { maxSeconds: 8, suffix: "8s" },
    { maxSeconds: 9, suffix: "9s" },
    { maxSeconds: 10, suffix: "10s" },
    { maxSeconds: 11, suffix: "11s" },
    { maxSeconds: 12, suffix: "12s" },
    { maxSeconds: 13, suffix: "13s" },
    { maxSeconds: 14, suffix: "14s" },
    { maxSeconds: 15, suffix: "15s" },
  ],
  // HappyHorse 1.1 (t2v / i2v / ref2v) — true per-second billing (KIE 22.5 cr/s
  // @720p, 29 cr/s @1080p, published on kie.ai/happyhorse-1-1). One tier per
  // allowed second (3–15s) so the composite identifier maps 1:1 to the seeded
  // price, combined with RESOLUTION_DURATION_PRICING for the ":720p"/":1080p"
  // suffix (e.g. "happyhorse-i2v:5s:720p").
  "happyhorse": HAPPYHORSE_DURATION_TIERS,
  "happyhorse-i2v": HAPPYHORSE_DURATION_TIERS,
  "happyhorse-ref2v": HAPPYHORSE_DURATION_TIERS,
}

/**
 * Maps composer node types to their plan type identifier and the node data field
 * where the plan is stored. Used by render-video payload building, plan syncing,
 * and the frontend DAG executor.
 */
export const COMPOSER_PLAN_MAP: Readonly<Record<string, { planType: string; planField: string }>> = {
  "video-composer": { planType: "scene-graph", planField: "sceneGraph" },
  "after-effects": { planType: "after-effects", planField: "effectPlan" },
  "lottie-overlay": { planType: "lottie-overlay", planField: "overlayPlan" },
  "3d-title": { planType: "3d-title", planField: "titlePlan" },
  "motion-graphics": { planType: "motion-graphics", planField: "motionPlan" },
  "composite": { planType: "composite", planField: "compositePlan" },
  // Scene3D previz (v1) — both the generator and the editor emit the SAME
  // validated `Scene3DPlan` revision on their `composition` handle, so
  // render-video routes either one to the `3d-scene` renderer unchanged.
  "generate-3d-scene": { planType: "3d-scene", planField: "scenePlan" },
  "edit-3d-scene": { planType: "3d-scene", planField: "scenePlan" },
  // 3D Render Pro authors the SAME `scenePlan` revision (v2) alongside its
  // MP4, so the render-only re-run reads it through this map exactly as it
  // reads a Basic revision — no second plan lane, no second render path.
  "pro-3d-render": { planType: "3d-scene", planField: "scenePlan" },
}

/** Every composer plan-field name, derived from COMPOSER_PLAN_MAP (single source
 *  of truth — consumed by preset plan-state hygiene and job-output extraction). */
export const COMPOSER_PLAN_FIELDS: readonly string[] = [
  ...new Set(Object.values(COMPOSER_PLAN_MAP).map((m) => m.planField)),
]

/**
 * Duration tier breakpoints for motion control pricing (per-second billing).
 * Same shape as VIDEO_DURATION_TIERS entries but with 30s tier for long reference videos.
 */
export const MOTION_DURATION_TIERS: ReadonlyArray<{ maxSeconds: number; suffix: string }> = [
  { maxSeconds: 5, suffix: "5s" },
  { maxSeconds: 10, suffix: "10s" },
  { maxSeconds: 15, suffix: "15s" },
  { maxSeconds: 30, suffix: "30s" },
]

/** Curated i2v providers compatible with character portrait reference input.
 *  Subset of IMAGE_TO_VIDEO_PROVIDERS — excludes text-to-video-only models. */
export const CHARACTER_MOTION_PROVIDERS = [
  "kling",
  "kling-turbo",
  "kling-3.0",
  "wan-i2v",
  "wan-2.7-i2v",
] as const
export type CharacterMotionProvider = typeof CHARACTER_MOTION_PROVIDERS[number]

/**
 * Atmospheric video providers available to the Location Studio's motion tab.
 *
 * Tuned for ambient camera moves (dolly, pan, drift, parallax) rather than
 * character-driven motion. Subset of registered i2v providers; `seedance-2`
 * added as the cinematic option for establishing shots.
 *
 * Mirrors `CHARACTER_MOTION_PROVIDERS` shape — see entity-prompts.ts for the
 * naming convention.
 */
export const LOCATION_ATMOSPHERE_PROVIDERS = [
  "kling",
  "kling-turbo",
  "kling-3.0",
  "wan-i2v",
  "wan-2.7-i2v",
  "seedance-2",
] as const
export type LocationAtmosphereProvider =
  (typeof LOCATION_ATMOSPHERE_PROVIDERS)[number]

/**
 * Subset of i2v providers tuned for short ambient object-motion clips (rotate,
 * hover, spin, parallax). Excludes premium models (Grok-i2v, Sora2,
 * Sora2-pro, Hailuo-2.3-pro) which are cost-prohibitive for the
 * product-loop use case (several times kling-turbo's per-clip cost).
 */
export const OBJECT_MOTION_PROVIDERS = [
  "kling-turbo",      // 5/10s — default
  "kling",            // 5/10s
  "kling-3.0",        // 3-15s, premium
  "minimax",          // 6s, end-frame support
  "hailuo-2.3",       // 6/10s
  "wan-i2v",          // 5/10/15s
  "seedance-2-mini",  // 4-15s, 480p/720p
  "bytedance-lite",   // 5/10s
] as const
export type ObjectMotionProvider = (typeof OBJECT_MOTION_PROVIDERS)[number]

// =====================================================================
// Scene Input Modes + Video Model Capability Registry (v4.0 + v4.1 spec §6.10)
// =====================================================================

/**
 * SceneInputMode — the input-shape contract a video model exposes to the
 * Scene Director. Gates which `video_model` values are valid for a given
 * scene's `shot_input_mode`. Consumed by Scene Director LLM prompting,
 * route Zod validation, and the frontend SceneNode config panel.
 *
 * See architecture spec §6.10 + v4.1 Methods 2/3/8/10 for per-mode semantics.
 */
export const SceneInputModeSchema = z.enum([
  "text", // text-to-video
  "first_frame", // i2v with start image only
  "first_last_frame", // i2v with paired start+end (v4.1 Method 2)
  "ref_images", // multi-ref consistency models
  "multi_shot", // native multi-shot models (Kling Omni, Seedance multi)
  "video_continuation", // v4.1 Method 3 — extend prior clip (VEO extend, Seedance video-ref)
  "frame_interpolation", // v4.1 Method 8 — N sparse keyframes → interpolated video
  "camera_path", // v4.1 Method 10 — parametric 3D camera path
])
export type SceneInputMode = z.infer<typeof SceneInputModeSchema>

/**
 * Prompting style each model expects from the Scene Director.
 * Veo-family wants comma-separated cinematic tags; Kling-family wants
 * natural-language prose; Hailuo-family wants compact single-sentence prompts.
 */
export type ModelPromptingStyle =
  | "cinematic_tag_heavy" // Veo-family — comma-separated tags
  | "natural_language" // Kling-family — prose descriptions
  | "compact" // Hailuo-family — single-sentence

export interface VideoModelCapabilities {
  inputModes: SceneInputMode[]
  maxShotsPerCall?: number // for multi_shot models
  supportsLipSyncIntegrated?: boolean // Kling Avatar / VEO-3 etc
  supportsVideoExtension?: boolean // v4.1 Method 3
  supportsCameraPath?: boolean // v4.1 Method 10
  maxInterpolationKeyframes?: number // v4.1 Method 8
  maxDurationSeconds: number
  prompting_style: ModelPromptingStyle
  /**
   * Maximum number of reference IMAGES the model accepts in one call,
   * including the start frame. Drives `allocateReferenceSlots` in
   * `backend/src/ee/pipelines/continuity.ts` (Phase 1C.1 §5.13.3) — when
   * the budget is 1, multi-shot/character/object refs are silently
   * dropped and the slot allocator emits a `pipeline:warning` event.
   * Defaults to 1 when omitted.
   */
  maxReferenceImages?: number
}

/**
 * VIDEO_MODEL_CAPS — single source of truth for what each video model supports.
 * Consumed by: Scene Director LLM (filters eligible models), route Zod validation
 * (rejects invalid video_model for the chosen shot_input_mode), frontend SceneNode
 * config panel (filters dropdown options).
 *
 * Adding a new video model: add an entry here, run audit-providers skill to verify
 * downstream wiring.
 */
export const VIDEO_MODEL_CAPS: Record<string, VideoModelCapabilities> = {
  "kling": {
    inputModes: ["first_frame", "first_last_frame", "text"],
    maxDurationSeconds: 10,
    prompting_style: "natural_language",
    maxReferenceImages: 1,
  },
  "kling-3-omni": {
    inputModes: ["ref_images", "multi_shot"],
    maxShotsPerCall: 5,
    maxDurationSeconds: 15,
    prompting_style: "natural_language",
    // Kling Omni accepts a strong multi-ref budget (start frame + up to
    // ~6 character/scene refs). Drives `allocateReferenceSlots` in
    // continuity.ts to surface all of them.
    maxReferenceImages: 7,
  },
  // VEO 3.1 Lite, the VEO tier KIE still serves: a scene saved on the retired
  // `veo3.1` / `veo3` reads these caps through videoModelCapsOf. No
  // `video_continuation`: a VEO continuation goes through VEO Extend, which
  // now runs on its Lite tier, but no run has yet shown that a Lite extend
  // continues a `veo3_lite` task (or one made on the tiers KIE retired on
  // 2026-12-09). A continuation that fails does so at animate time, after the
  // earlier shots spent their credits, so the planner does not offer it and
  // the critic stops a stored one at plan time.
  "veo3_lite": {
    inputModes: ["first_frame", "text"],
    supportsVideoExtension: false,
    maxDurationSeconds: 8,
    prompting_style: "cinematic_tag_heavy",
    maxReferenceImages: 1,
  },
  "seedance-2": {
    inputModes: ["first_frame", "first_last_frame", "ref_images", "video_continuation"],
    supportsVideoExtension: true,
    maxDurationSeconds: 10,
    prompting_style: "natural_language",
    // SEEDANCE_2_REF_LIMITS.images is the hard upper bound (9). 1C.1
    // caps to a more conservative 5 to leave headroom for primary
    // character + location + 3 secondary refs.
    maxReferenceImages: 5,
  },
  "seedance-2-5": {
    inputModes: ["first_frame", "first_last_frame", "ref_images", "video_continuation"],
    supportsVideoExtension: true,
    // 30s single-shot on KIE (probe-verified 2026-08-08: 30 accepted, 31 rejected).
    maxDurationSeconds: 30,
    prompting_style: "natural_language",
    // The model's own image cap (SEEDANCE_2_5_REF_LIMITS.images, 30) is the
    // upper bound; the same conservative headroom rule as seedance-2 applies
    // to what the director actually allocates.
    maxReferenceImages: 5,
  },
  "hailuo-2.3-pro": {
    inputModes: ["first_frame", "text"],
    maxDurationSeconds: 10,
    prompting_style: "compact",
    maxReferenceImages: 1,
  },
  "hailuo-standard": {
    inputModes: ["first_frame", "first_last_frame"],
    maxDurationSeconds: 6,
    prompting_style: "compact",
    maxReferenceImages: 1,
  },
  "minimax": {
    inputModes: ["first_frame", "first_last_frame"],
    maxDurationSeconds: 6,
    prompting_style: "compact",
    maxReferenceImages: 1,
  },
  "kling-turbo": {
    inputModes: ["first_frame", "first_last_frame"],
    maxDurationSeconds: 10,
    prompting_style: "natural_language",
    maxReferenceImages: 1,
  },
  "bytedance-lite": {
    inputModes: ["first_frame", "first_last_frame"],
    maxDurationSeconds: 10,
    prompting_style: "compact",
    maxReferenceImages: 1,
  },
  // v4.1 Method 8 — Frame interpolation (sparse keyframes → interpolated video).
  // RIFE: Replicate-hosted, optical-flow-based interpolation, up to 8 keyframes.
  "rife": {
    inputModes: ["frame_interpolation"],
    maxInterpolationKeyframes: 8,
    maxDurationSeconds: 60,
    prompting_style: "compact",
  },
  // Topaz Apollo: cloud-hosted (Topaz.ai), higher keyframe budget.
  // Provider routing currently stubs as `provider_not_available:topaz-apollo`
  // pending KIE catalog check — entry kept so Shot List Critic surfaces it.
  "topaz-apollo": {
    inputModes: ["frame_interpolation"],
    maxInterpolationKeyframes: 16,
    maxDurationSeconds: 60,
    prompting_style: "compact",
  },
  // v4.1 Method 10 — Parametric 3D camera path (Stability AI SV3D via Replicate).
  // SV3D takes a single image + a camera path and renders a 3D-orbit video.
  "stable-video-3d": {
    inputModes: ["camera_path", "first_frame"],
    supportsCameraPath: true,
    maxDurationSeconds: 5,
    prompting_style: "natural_language",
    maxReferenceImages: 1,
  },
}

/**
 * modelsForInputMode — filter VIDEO_MODEL_CAPS to models that support the given mode.
 * Used at three call sites: Scene Director prompt construction, route Zod validation,
 * frontend config panel dropdown options.
 */
export const modelsForInputMode = (mode: SceneInputMode): string[] =>
  Object.entries(VIDEO_MODEL_CAPS)
    .filter(([, caps]) => caps.inputModes.includes(mode))
    .map(([model]) => model)

/**
 * The caps of a scene's stored or sent `video_model`: a retired id
 * (RETIRED_VIDEO_PROVIDERS) reads the caps of the model it runs as, so a scene
 * saved on it is planned, checked and animated as that model. Unknown ids
 * answer undefined. Own properties only.
 */
export function videoModelCapsOf(model: string | undefined): VideoModelCapabilities | undefined {
  if (!model) return undefined
  const runsAs = canonicalVideoProvider(model)
  return Object.hasOwn(VIDEO_MODEL_CAPS, runsAs) ? VIDEO_MODEL_CAPS[runsAs] : undefined
}

/**
 * preferredInputModeForModel — pick the best `shot_input_mode` for a pinned
 * video model so the pipeline adapts its input wiring to the chosen model:
 *
 *   - models that accept `ref_images` (Seedance 2, Kling Omni) → `"ref_images"`,
 *     so the character/location reference portraits feed the video model
 *     directly (strongest identity lock).
 *   - otherwise models that accept a start frame → `"first_frame"`, so the
 *     per-scene keyframe is connected as the opening frame.
 *
 * Returns `undefined` for unknown/unregistered models (not in VIDEO_MODEL_CAPS)
 * or models that expose neither mode, so the caller keeps its own default.
 *
 * `first_last_frame` is deliberately NOT auto-selected — the animate stage
 * does not yet implement paired start+end keyframes (Method 2), so a
 * first_last_frame-capable model still resolves to `first_frame` here.
 */
export function preferredInputModeForModel(
  model: string | undefined,
): SceneInputMode | undefined {
  const caps = videoModelCapsOf(model)
  if (!caps) return undefined
  if (caps.inputModes.includes("ref_images")) return "ref_images"
  if (caps.inputModes.includes("first_frame")) return "first_frame"
  return undefined
}

/* ────────────────────────────────────────────────────────────────────────────
 * Platform default video model (single source of truth)
 *
 * Applied wherever a video request omits `provider`: the generate-video and
 * text-to-video routes (credit resolution + dispatch), the DAG payload
 * builder, and the KIE provider's last-resort fallback. Chosen from usage
 * data (2026-07): most-selected video model with the highest completion rate.
 * ──────────────────────────────────────────────────────────────────────────── */

export const DEFAULT_VIDEO_PROVIDER = "seedance-2-fast"

/**
 * The model a legacy Image to Video / Text to Video node runs when it names
 * none: the workflow run's own default for those two (Generate Video's is
 * {@link DEFAULT_VIDEO_PROVIDER}, through {@link applyDefaultVideoSelection}).
 */
export const LEGACY_VIDEO_NODE_DEFAULT_PROVIDER = "kling"

/**
 * Duration paired with the default provider when BOTH provider and duration
 * are omitted: the default model's shortest clip, so first-touch cost stays
 * low and longer clips are an explicit choice. The resolution is a separate
 * lever: a request that names none renders and pays videoDefaultResolution.
 */
export const DEFAULT_VIDEO_DURATION_SEC = 4

/**
 * Resolve the effective (provider, duration) for a video request.
 *
 *  - provider omitted → DEFAULT_VIDEO_PROVIDER
 *  - duration omitted AND provider was omitted → DEFAULT_VIDEO_DURATION_SEC
 *  - an explicitly chosen provider keeps its own duration semantics (an
 *    omitted duration falls through to that model's natural default)
 *
 * Used by both single-node routes AND the workflow payload builder so the
 * two execution paths cannot drift (the route/DAG default previously
 * disagreed: "minimax" vs "kling").
 */
export function applyDefaultVideoSelection<D>(input: {
  provider?: string | null
  duration?: D
}): { provider: string; duration: D | number | undefined } {
  const providerOmitted = input.provider == null || input.provider === ""
  return {
    provider: providerOmitted ? DEFAULT_VIDEO_PROVIDER : (input.provider as string),
    duration: input.duration ?? (providerOmitted ? DEFAULT_VIDEO_DURATION_SEC : undefined),
  }
}
