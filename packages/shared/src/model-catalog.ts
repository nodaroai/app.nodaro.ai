/**
 * Model catalog — single source of truth for what each Nodaro-exposed model
 * is, who made it, what it's good for, and which knobs it accepts.
 *
 * Consumed by:
 * - Backend MCP `list_models` tool (renders the nested per-kind / per-family
 *   response so Claude can pick the right model for a user's intent)
 * - (future) Frontend config panels — today they read parallel registries
 *   in `frontend/src/components/editor/config-panels/model-options.ts`; a
 *   follow-up will migrate them to import from here.
 *
 * Authoring rules:
 * - Keep `description` to one line (≤120 chars). It's what Claude reads to
 *   decide which model to use.
 * - `useCases` is a small set of short tags (1-3 words) — verbs/nouns Claude
 *   can match against user intent ("typography", "character", "fast",
 *   "cinematic"). Stay consistent across entries: don't write "text" in one
 *   and "typography" in another.
 * - `aspectRatios` / `resolutions` / `qualities` only appear when the model
 *   actually exposes that lever (e.g., Nano Banana base has no `resolution`).
 * - `durations` is in seconds.
 * - `pricing[0]` is ALWAYS the default variant (the bare id without a
 *   composite suffix like `:4K` or `:high`).
 * - Costs are sourced from `STATIC_CREDIT_COSTS` (see backend
 *   `src/billing/credits.ts`). Keep them in sync if the table changes.
 * - After editing `MODEL_CATALOG` or `MODEL_RECOMMENDATIONS`, run
 *   `npm run gen:skills` (from `backend/`) to refresh the public
 *   `docs/choosing-models.md` guide. CI (`gen:skills:check`) fails on drift.
 */

import { isSeedanceDraftCapable, SEEDANCE_DRAFT_RESOLUTION } from "./seedance-draft.js"
import { explicitFourKOf, fourKSpellingReason, resolutionsALooseRequestMayLandOn } from "./explicit-4k.js"
import { isFlux2Model } from "./flux2-pricing.js"
import { MINIMAX_H3_IMAGE_DEFAULT_RESOLUTION, MINIMAX_H3_IMAGE_RESOLUTIONS } from "./minimax-h3-image.js"
import { isAutoVideoDuration } from "./video-duration-auto.js"
import { LIP_SYNC_PROVIDERS } from "./lip-sync-providers.js"
import { SEEDANCE_EDIT_REF_VIDEO_SEC, type DeclaredSeedanceTaskType } from "./seedance-task-type.js"
import { SEEDREAM_5_5_BY_NAME_ONLY_RESOLUTIONS, SEEDREAM_5_5_DEFAULT_RESOLUTION, SEEDREAM_5_5_NATIVE_AUTO_RESOLUTIONS, SEEDREAM_5_5_RESOLUTIONS } from "./seedream-5-5.js"
import { FLUX_3_KLEIN_DEFAULT_RESOLUTION, FLUX_3_KLEIN_RESOLUTIONS } from "./flux-3-klein.js"
import {
  IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION,
  IDEOGRAM_4_6_DEV_I2I_RATIOS,
  IDEOGRAM_4_6_DEV_LARGE_RESOLUTION,
  IDEOGRAM_4_6_DEV_OUTPUT_SIZES,
  IDEOGRAM_4_6_DEV_RATIOS,
  IDEOGRAM_4_6_DEV_RESOLUTIONS,
  IDEOGRAM_4_6_DEV_STANDARD_MAX_PIXELS,
  IDEOGRAM_4_6_DEV_SIDE_MULTIPLE,
} from "./ideogram-4-6-dev.js"
import { KLING_IMAGE_4_ASPECT_RATIOS, KLING_IMAGE_4_DEFAULT_RESOLUTION, KLING_IMAGE_4_RESOLUTIONS, KLING_IMAGE_4_SET_MAX, KLING_IMAGE_4_SET_MIN } from "./kling-image-4.js"
import {
  GEMINI_3_1_DEFAULT_VOICE,
  GEMINI_3_1_TTS_ACCENTS,
  GEMINI_3_1_TTS_PACES,
  GEMINI_3_1_TTS_STYLES,
  GEMINI_3_1_TTS_VOICES,
  GEMINI_3_8_DEFAULT_VOICE,
  GEMINI_3_8_TONE_TAGS,
  GEMINI_3_8_TTS_VOICES,
  GEMINI_TTS_MAX_CHARS,
  TTS_DIRECTION_MAX_CHARS,
  type TtsNamedVoice,
} from "./gemini-tts.js"

export type ModelKind = "image" | "video" | "audio"

export type ModelMode =
  // image
  | "t2i"
  | "i2i"
  | "edit"
  | "upscale"
  | "remove-bg"
  // video
  | "i2v"
  | "t2v"
  // v2v: the model EDITS the clip it is given. It is what an "edit" list
  // reads, so a Video to Video provider that makes a new clip from the
  // input's subject instead (Wan 2.6, Wan 2.6 Flash) does not carry it.
  | "v2v"
  | "extend"
  | "motion-transfer"
  | "lip-sync"
  | "video-upscale"
  | "video-depth"
  // audio
  | "tts"
  | "music"
  | "sfx"
  | "stt"
  | "voice-design"
  | "voice-changer"
  | "isolation"
  | "dubbing"
  | "forced-alignment"
  // scene-audio: a whole scene from one prompt (quoted spoken lines, sound
  // effects and music on a timeline) — runs on the Text to Dialogue node but is
  // never "dialogue", which takes the line-by-line script shape and its sheet.
  | "scene-audio"
  // video-to-audio: a soundtrack (speech included) made for a video, laid over
  // it on the Video SFX node.
  | "video-to-audio"
  // separation: a clip split into tracks (Audio Separation).
  | "separation"
  // dialogue — deliberately its own mode, never "tts": the dialogue model
  // takes a multi-speaker script shape (inputs[]), not the single-text
  // generate_speech contract, so it must never appear in a TTS model list.
  | "dialogue"
  // video analysis
  | "video-analysis"
  // video audit — deliberately its own mode, never "video-analysis": the
  // video-audit node has no model picker (see model-tree.ts's MODE_TO_NODE,
  // which has no entry for this mode on purpose), so its catalog rows exist
  // for pricing/MCP-discovery only and must never leak into the
  // video-analysis node's model picker.
  | "video-audit"

export interface PriceVariant {
  /**
   * Composite identifier as it appears in `STATIC_CREDIT_COSTS` — or, for a
   * model a run is charged a multiple of a rate for, the whole-run quote id of
   * one run (`<rateId>:<units>u`, `unitQuoteCreditId`): its rate's row × the
   * units, rounded up once, as the price table and `GET
   * /v1/credits/model-cost` price it (Seedance 2.5 Extend lists its default
   * run this way). `credits` is then that run's list price.
   */
  identifier: string
  /** The catalog's list price in credits. `GET /v1/models` and the MCP
   *  `list_models` tool serve the price a run is charged on the instance,
   *  which may differ. */
  credits: number
  /** Short human-readable note describing this variant ("1K default", "4K", "with audio"). */
  note?: string
}

/**
 * The note on every speech model's `<model>:per-100-chars` pricing row. The
 * row is a rate: one started 100 characters of the text sent, at least 8 units
 * per request (`credit-estimators/speech.ts`). A request's total is rounded
 * once, so its units × the listed figure is an upper bound of what it costs;
 * the exact price of N units is the `<model>:per-100-chars:<N>u` id. An
 * instance serves the row only while it prices speech by length; a client that
 * does not see it quotes the flat row. (The ids are literals on the entries — this file cannot import
 * the speech estimator without a cycle through tts-capabilities.ts; the
 * pricing-coverage tests pin each literal to `speechUnitCreditId(id)`.)
 */
export const SPEECH_UNIT_PRICE_NOTE = "per started 100 characters, at least 8 units — where length pricing is on; a request costs at most its units × this"

/**
 * The note on a speech model's `<model>:per-1k-chars` row (`TtsCapabilities.ratePer1kChars`):
 * the same count as {@link SPEECH_UNIT_PRICE_NOTE} — started 100 characters, at
 * least 8 units — quoted per 1,000, so a request costs its hundreds × this ÷ 10,
 * rounded up once (the exact price of N hundreds is the `<model>:per-100-chars:<N>u` id).
 */
export const SPEECH_PER_1K_PRICE_NOTE = "per 1,000 characters, counted in started 100s, at least 800 — where length pricing is on; a request costs its hundreds × this ÷ 10, rounded up"

/** A voice-setting lever a speech model honours. */
export type TtsSettingLever = "stability" | "similarity" | "style" | "speed" | "speakerBoost"

/**
 * What a speech model (text-to-speech or dialogue) accepts. The ONE source for
 * every "does this model do X" decision — tag stripping, which voice settings
 * are sent and shown, the language picker, the per-request character cap. Never
 * compare a provider id by hand; read the sheet through the helpers in
 * `tts-capabilities.ts` (the text-to-speech lane) or `dialogue-capabilities.ts`
 * (the dialogue lane). Each lane's helpers answer only for its own models.
 */
export interface TtsCapabilities {
  /** Inline `[audio tags]` are performed. false ⇒ strip them before sending (the model reads them aloud). */
  audioTags: boolean
  /** SSML `<break time="…"/>` tags are honoured. */
  ssmlBreaks: boolean
  /** Voice settings the model honours. A lever not listed is never sent and never shown. */
  levers: readonly TtsSettingLever[]
  /**
   * The stability values THIS PLATFORM accepts for the model, when it offers
   * steps instead of a 0–1 range (ascending). Absent ⇒ any value from 0 to 1.
   * A product choice, not a vendor limit: ElevenLabs takes other values too on
   * some models; the steps are what our routes validate and our pickers offer.
   */
  stabilitySteps?: readonly number[]
  /** The request may carry a language code. false ⇒ the field is omitted. */
  languageCode: boolean
  /**
   * The model answers the `/with-timestamps` form of its endpoint with
   * character timings (and, for dialogue, per-line `voice_segments`). When true
   * the platform ALWAYS renders dialogue through it and the job output carries a
   * `transcript` (decided 2026-10-06); when false the plain endpoint is used
   * and the request is byte-identical to before the field existed.
   */
  timestamps: boolean
  /**
   * The model conditions a request on the text spoken before and after it
   * (`previous_text` / `next_text`), for continuous intonation across clips
   * produced separately. false ⇒ the fields are never sent: a model that does
   * not take them rejects the request (eleven_v3: 400), which would fail a paid
   * job. Values from live calls, never assumed (phase 6 plan, Task 0).
   */
  stitching: boolean
  /**
   * Per-request character cap (the total across lines for a dialogue model).
   * `getMaxTtsChars` reads it by exact id and answers {@link TTS_TEXT_MAX}'s 5,000 for
   * the legacy alias and for ids with no sheet, while the sheet lookups answer
   * with the cap of the model such a request actually runs as (turbo's 40,000).
   */
  maxChars: number
  /** Languages offered in pickers (ISO 639-1; `fil` has no two-letter code). A curated list, not the vendor's full one. */
  languages: readonly string[]
  /**
   * The model speaks only these named voices, by wire name: a request's
   * `voice` must be one of them (else a 400 before any hold), and none means
   * `defaultVoice`. Absent ⇒ the ElevenLabs voices (premade, library, clones).
   * A client offers this list in place of the ElevenLabs voice browser.
   */
  voices?: readonly TtsNamedVoice[]
  /** With `voices`: the voice a request that names none runs with. */
  defaultVoice?: string
  /**
   * With `audioTags`: the tags are written `<in angle brackets>`, from the
   * closed list `tags`. The platform's `[square]` tags are rewritten to them
   * where they match and the rest are taken out before sending
   * (`@nodaro/prompts` `toAngleTags`). Absent ⇒ `[square]` tags, sent as written.
   */
  tagSyntax?: "angle"
  /** With `tagSyntax: "angle"`: the tags the model performs, by their own names (`laugh`, `short pause`). */
  tags?: readonly string[]
  /**
   * Style direction the model takes beside the text — never spoken, never
   * billed. Absent ⇒ none (the request's direction fields are not sent).
   */
  direction?: TtsDirectionSheet
  /**
   * Dialogue lane only: at most this many speakers (distinct voices) in one
   * script. Absent ⇒ the lane's own limit (ElevenLabs dialogue: 10).
   */
  dialogueSpeakers?: number
  /**
   * Dialogue lane only: the model can add natural filler words ("um", "you
   * know") between two speakers when asked (`fillerWords` on a request).
   */
  fillerWords?: true
  /**
   * Dialogue lane only: the model delivers every speech file format
   * (`TTS_OUTPUT_FORMATS`) — it renders a WAV the platform keeps as it is or
   * encodes to MP3. Absent ⇒ the default MP3 only (the ElevenLabs dialogue
   * endpoint, as the platform calls it).
   */
  dialogueAnyOutputFormat?: true
  /**
   * The model clones a speaker's voice for one request from two recordings
   * (`replica`: a reference and a consent recording, `TtsReplica`), in place of
   * a named voice; nothing is saved as a voice. Gemini 3.8 Flash only: KIE's
   * 3.8 Flash-Lite refuses it ("Inline voice sample replication is not
   * supported", probed 2026-11-13).
   */
  replica?: true
  /**
   * The model's length-price row is quoted per 1,000 characters
   * (`<id>:per-1k-chars`) instead of per started 100 (`<id>:per-100-chars`).
   * The count is the same — started 100 characters, at least 8 — and a
   * request costs its hundreds × the row ÷ 10, rounded up once
   * (`speechRowCredits`). For a rate below one credit per 100 characters,
   * which a whole-credit row cannot hold.
   */
  ratePer1kChars?: true
}

/**
 * The style direction a speech model takes (`styleDirection`, `pace`,
 * `accent`, `audioProfile` on a request). A field the sheet does not name is
 * never sent.
 */
export interface TtsDirectionSheet {
  /** `styleDirection` is free text — tone, emotion, pace in the person's own words — up to this many characters. */
  styleMaxChars?: number
  /** `styleDirection` is one of these (the model's own names). */
  styles?: readonly string[]
  /** `pace` is one of these. */
  paces?: readonly string[]
  /** `accent` is one of these. */
  accents?: readonly string[]
  /** `audioProfile` (who is speaking, in words) is free text up to this many characters. */
  audioProfileMaxChars?: number
}

/**
 * The companies that make the catalog's models: ONE id per company, and the id
 * is a public fact (the company's name, lowercased and hyphenated). Part of the
 * `GET /v1/models` wire contract (`maker: { id, name }`), and the key a
 * deployment publishes a maker's mark under (`logoUrl`), so an id never changes
 * once shipped — a client may key its own assets on it.
 *
 * `maker` is not `family`: the family is the grouping label clients filter on,
 * and a few name a lab, a product line or a cloud brand rather than the company
 * (Tongyi-MAI and HappyHorse are Alibaba's, Depth Anything and Volcengine are
 * ByteDance's, InfiniTalk is Meituan's). Every model of one family has one
 * maker (`model-makers.test.ts`), and every maker here makes at least one model.
 */
export const MODEL_MAKERS = {
  alibaba: { name: "Alibaba" },
  "black-forest-labs": { name: "Black Forest Labs" },
  bytedance: { name: "ByteDance" },
  elevenlabs: { name: "ElevenLabs" },
  google: { name: "Google" },
  heygen: { name: "HeyGen" },
  ideogram: { name: "Ideogram" },
  kuaishou: { name: "Kuaishou" },
  lightricks: { name: "Lightricks" },
  luma: { name: "Luma AI" },
  meituan: { name: "Meituan" },
  meta: { name: "Meta" },
  minimax: { name: "MiniMax" },
  nodaro: { name: "Nodaro" },
  nvidia: { name: "NVIDIA" },
  openai: { name: "OpenAI" },
  pixverse: { name: "PixVerse" },
  recraft: { name: "Recraft" },
  runway: { name: "Runway" },
  "sand-ai": { name: "Sand AI" },
  shengshu: { name: "ShengShu" },
  sony: { name: "Sony AI" },
  suno: { name: "Suno" },
  "sync-labs": { name: "Sync Labs" },
  "topaz-labs": { name: "Topaz Labs" },
  xai: { name: "xAI" },
} as const satisfies Readonly<Record<string, { readonly name: string }>>

/** A company id from {@link MODEL_MAKERS}. */
export type ModelMakerId = keyof typeof MODEL_MAKERS

/** A model's maker as `GET /v1/models` serves it: the stable id and the company's name. */
export interface ModelMaker {
  id: ModelMakerId
  name: string
}

/** True for an id of {@link MODEL_MAKERS} (and nothing it inherits). */
export function isModelMakerId(value: unknown): value is ModelMakerId {
  return typeof value === "string" && Object.hasOwn(MODEL_MAKERS, value)
}

/**
 * The maker of a catalog entry, in its wire shape — undefined for a model
 * offered under the deployment's own label (`ownLabel`, which names none —
 * even an entry built at run time, or by a JavaScript caller, that also names a
 * maker) and when its `maker` is not a registry id (an entry built at run time
 * without one). Never throws, so one bad entry cannot fail a whole model
 * listing.
 */
export function modelMakerOf(entry: Pick<ModelCatalogEntry, "maker" | "ownLabel">): ModelMaker | undefined {
  if (entry.ownLabel === true) return undefined
  return isModelMakerId(entry.maker) ? { id: entry.maker, name: MODEL_MAKERS[entry.maker].name } : undefined
}

/** A file an image model reads as its video reference, by container. */
export type ImageVideoReferenceFormat = "mp4" | "mov" | "webm"

/** The video an image model takes as a reference (`ModelCatalogEntryFields.videoReference`). */
export interface ImageVideoReferenceSpec {
  /** The most videos one run takes. */
  readonly maxVideos: number
  /** The largest file, in bytes. */
  readonly maxBytes: number
  /** The longest video, in seconds. */
  readonly maxSec: number
  /** The files it reads, by container. */
  readonly formats: readonly ImageVideoReferenceFormat[]
  /** Not taken together with an inpainting mask of the model's own (the served twin of `maskedEdit.noVideo`). */
  readonly noMask?: true
}

/** Every field of a catalog entry but who it is offered under (`maker` / `ownLabel`, {@link ModelCatalogEntry}). */
export interface ModelCatalogEntryFields {
  id: string
  kind: ModelKind
  /**
   * Operations this model supports. Many video models (minimax, veo3,
   * seedance) support BOTH i2v AND t2v under the same id — the route handler
   * picks which KIE endpoint to hit based on whether an image was supplied.
   * For those, list both modes here so MCP filters and frontend pickers see
   * the model in either context.
   */
  modes: readonly ModelMode[]
  /** Vendor / lab that produced the model. Used for UI grouping. */
  family: string
  /** Display name (NOT the id — the id is the API enum value). */
  label: string
  /**
   * Model LINE for the add-node Models tab — the brand-agnostic product line a
   * user thinks in ("Nano Banana", "Flux", "VEO", "Kling", "ElevenLabs").
   * Distinct from `family` (the lab: Google covers Nano Banana + Imagen + VEO).
   * REQUIRED on every entry, so every model can be filtered by its line. The
   * Models tab lists only node-creatable models (`buildModelTree`), so a
   * series on an entry with no node (AI Audit) never shows up there.
   */
  series: string
  /**
   * The value written into the creating node's data field when this model is
   * picked from the Models tab, for models whose catalog id differs from the
   * stored value. Only `suno-generate` diverges today (id `suno-v5` → `data.model`
   * "V5"). Omit when the id IS the stored value (the common case).
   */
  dataValue?: string
  /** One-liner. Visible to Claude in MCP `list_models` output. */
  description: string
  /** Short tags Claude matches against user intent. */
  useCases: readonly string[]
  /**
   * Capabilities flags: "reference-image", "end-frame", "audio", etc.
   *
   * `"video-reference"` (video models only) means the model accepts a
   * reference VIDEO as a CONDITIONING clip — the r2v transport that
   * `resolveSeedance2Inputs` builds and that KIE receives as
   * `reference_video_urls`. It is what generate-video-pro's `extend` render
   * method needs (a continuation tail off the previous segment), and
   * `GVP_EXTEND_PROVIDERS` derives from it.
   *
   * It is deliberately NOT set on `gemini-omni-video`: that model's
   * `video_list` input is a V2V SOURCE clip with a trim window, an
   * auto-determined duration and flat per-generation pricing (see
   * `runGeminiOmni` in `backend/src/providers/kie/video.ts`) — a different
   * transport, not a continuation reference.
    *
   * `"reference-to-video"` (video models only) means the model's provider
   * endpoint RUNS FROM REFERENCE IMAGES ALONE — no start frame. Declared only
   * where the provider's own contract accepts a call with reference images and
   * no frame (KIE spec evidence per model). It is what lets a references-only
   * run reach a model on every surface (editor gate, browser DAG, orchestrator,
   * API): `resolveVideoModeForInputs` routes such a run to the image-to-video
   * lane for a model with no text-to-video mode, instead of the text-to-video
   * lane, whose "image required" gate would refuse it. Requires
   * `"reference-image"` (guarded by `video-reference-only.test.ts`).
   *
   * `"keyframes"` (video models only) means the model's Image References are
   * IN-BETWEEN FRAMES, in order, between the start and end frame — not loose
   * references (Kling 4.0 Keyframes: KIE `keyframe_urls`). The editor names the
   * tray and the mode after it, and generate-video-pro leaves such a model out
   * (its segments would send cast references as frames).
   *
   * `"character-subjects"` (video models only) means a wired Character node
   * reaches the model as a NAMED SUBJECT built from several of its images
   * (`characterReferencesFromWired` → `characterReferences`), not only as a
   * reference image (Kling 4.0: KIE `elements`, `@Name` in the prompt).
   *
   * `"voice-references"` (video models only) means the model takes each
   * reference AUDIO clip as a VOICE sample — who speaks and how they sound —
   * and makes its own soundtrack, rather than conditioning on the audio itself
   * (Kling 4.0: KIE `voices`, `@VoiceN` in the prompt; Kling 4.0 Flash: each
   * clip is a wired character's voice, KIE `elements[].voice_url` — see
   * `audioBindsToCharacters`). The editor names that input "Voice Refs" for
   * such a model.
   *
   * `"audio-soundtrack"` (video models only) means the platform can play the
   * model's FIRST reference audio clip as the result's soundtrack: it sends
   * that clip as a reference video (a still frame carrying the audio) with the
   * video's own sound kept, so the scene is performed to the exact track (see
   * `audio-soundtrack.ts`). On unless a run sets `audioSoundtrack: false`.
   *
   * `"audio-to-video"` (video models only) means ONE reference audio clip
   * drives the generation — the picture is made to that audio (LTX 2.3 Pro's
   * `audio_to_video` task). The node's Audio Refs input then takes one clip.
   */
  features?: readonly string[]
  /**
   * A WORKFLOW run that would send this image model more input images than
   * `requestImageLimit` allows, the source or base image counted, is refused
   * before anything is reserved, with a message saying how many to remove
   * (`refusesImagesOverLimit`), as a request is. Nothing trims it first: the
   * prompt assembler sends every image a run attaches, so the count refused
   * is the count the run would send. Set on FLUX 3 Klein, text to image and
   * edit alike (decided 2026-11-12: an 11th image is refused, never left out).
   *
   * Without it, a model with a request image limit of its own (Seedream 5.5,
   * GPT Image 2.6 Flare and Sunburst, MiniMax H3 Image) refuses a request
   * over its limit but a workflow run sends its first images up to it
   * (`refusesImagesOverLimitOn`, decided 2026-11-14), and every other model
   * has its structured references trimmed past its reference limit, as it
   * always has.
   */
  refusesImagesOverLimit?: true
  /**
   * The model can return a coherent SET of images from one task (Kling Image
   * 4.0: KIE `mode: "series"` with `count`). A run asks for one with
   * `imageSetCount`, kept by `normalizeModelInput` only on a model with this
   * field and only in its range; the set is ONE job, priced by the images it
   * asks for and settled on the images it returns. A model without it makes
   * one image per job (Generate Image's `count` makes several jobs).
   */
  imageSet?: { readonly min: number; readonly max: number }
  /**
   * How this video model's provider addresses its images in the prompt, by
   * array order — the syntax its frame / identity binding sentences are written
   * in (`videoProviderReferenceSyntax`). Absent ⇒ the platform's `@image_N`.
   * Declared only where the provider documents its own form: Grok Imagine's
   * `@image(n)` (docs.kie.ai/market/grok-imagine/image-to-video) and
   * HappyHorse's `[Image N]` (docs.kie.ai/market/happyhorse-1-1/reference-to-video).
   * Gemini Omni Flash 1.2 documents none and is written plain `image N`, the
   * form of KIE's own example; beside references its frames only guide the
   * clip, in either wording. Muse Video 2.0 documents `@Image1` / `@Video1` /
   * `@Audio1` (docs.kie.ai/market/muse/video-2-0), case-sensitive: `@ImageN`,
   * whose video and audio mentions are respelled the same way.
   */
  referenceSyntax?: "@image(n)" | "[Image N]" | "image N" | "@ImageN"
  aspectRatios?: readonly string[]
  /**
   * The model lists "auto", but its own auto does not keep the photo's shape
   * (GPT Image 2.6 renders a portrait square; GPT Image 2's edit rendered a
   * phone screenshot 3:4). "auto" with a photo is then resolved as on a model
   * without a native auto: to the listed ratio nearest the photo, or the
   * nearest of `autoAspectRatios` where the model declares them
   * (`autoAspectNeedsSourceImage`, `normalizeModelInput`). With no
   * photo, or one whose size cannot be read, the model's own "auto" is sent,
   * as before. "auto" stays in `aspectRatios`, so every menu still offers it.
   */
  autoAspectFromSourceImage?: true
  /**
   * The ratios "auto" with a photo may be resolved to, where the provider
   * renders more ratios than the menus offer (`aspectRatios`), each with the
   * sizes (catalog spelling) it renders at. Read only where "auto" is resolved
   * from the photo (`autoAspectNeedsSourceImage`, `normalizeModelInput`): the
   * nearest of these ratios to the photo's shape that renders at the size the
   * run is sent at, so resolving "auto" never moves the size, and so never the
   * price. Absent: `aspectRatios`, as before. Never offered by a menu, never
   * served by `GET /v1/models` or MCP `list_models`, and a ratio named in a
   * request is still held to `aspectRatios`. Declared from the provider's own
   * schema (GPT Image 2's edit: its fifteen ratios, three of them not at 2K or
   * 4K and two more not at 2K; docs.kie.ai/market/gpt/gpt-image-2-image-to-image.md).
   */
  autoAspectRatios?: Readonly<Record<string, readonly string[]>>
  /**
   * The sizes at which this model's own "auto" ratio renders, where that is not
   * every size of `resolutions`, and the ratio sent in its place at any other
   * size when no photo's size is known. Seedream 5.5's edit: "auto" (its
   * default) at 1K, 1.5K and 2K; at 3K the provider refuses "auto" and no
   * ratio alike (docs.kie.ai/market/seedream/5-5-image-to-image.md). There
   * "auto" is resolved as on a model without a native auto: to the listed
   * ratio nearest the photo (the first input image), and with no photo, or one
   * whose size cannot be read, to `withoutPhoto` (decided 2026-12-19). The
   * size, and with it the price, never moves for it (`autoAspectNeedsSourceImage`
   * with the size, `ratioForRefusedNativeAuto`, `normalizeModelInput`). "auto"
   * stays in `aspectRatios`, so every menu still offers it. Never served by
   * `GET /v1/models` or MCP `list_models`.
   */
  /**
   * This model's own "auto" renders the source image at its own size, and the
   * provider bills by the pixels rendered (Ideogram 4.6 Dev's edit: only with
   * "auto" are the parts of the picture nobody asked to change kept; a picture
   * above 2048 x 2048 pixels is billed at the 4K rate;
   * docs.kie.ai/market/ideogram/v4-6-dev-edit.md). So on "auto" the size a run
   * is priced at is decided by the source image, not by the size asked
   * (`normalizeModelInput`, decided 2026-12-27): a source above
   * `largeAbovePixels` is priced at `large`; a smaller one at the size asked,
   * or at `standard` when `large` was asked; and a source whose size is not
   * known at `large`, the dearer case, settled afterwards on the picture the
   * run really made. `sourceImageSizeNeeded` asks for the size on "auto".
   * Never served by `GET /v1/models` or MCP `list_models`.
   */
  autoRendersSourceSize?: {
    readonly largeAbovePixels: number
    readonly large: string
    readonly standard: string
    /** A picture is placed against the line by its sides rounded UP to this multiple (the provider may render it so). */
    readonly sideMultiple?: number
  }
  nativeAutoAspect?: { readonly resolutions: readonly string[]; readonly withoutPhoto: string }
  /**
   * The provider's endpoint refuses an aspect ratio this model does not list.
   * Set only when that was read from the provider's own schema: a ratio field
   * marked required, with a closed list (Seedream 5.5: text to image requires
   * one of its eight ratios and has no "auto"; its edit takes "auto" and the
   * same eight; docs.kie.ai/market/seedream/5-5-text-to-image.md and
   * 5-5-image-to-image.md). FLUX 3 Klein's schemas give the same evidence: a
   * closed list of nine ratios on text to image, with no "auto", and the same
   * nine plus "auto" on the edit (docs.kie.ai/market/flux3/klein-text-to-image.md
   * and klein-edit-image.md). The lanes that pass a stored ratio straight on (a
   * Scene, a surround continuation) move a ratio such a model does not list to
   * the nearest one it does, checked against the model the request reaches
   * (`aspectRatioForStrictModel` in the backend), and send every other model's
   * ratio exactly as stored.
   *
   * A ratio missing from `aspectRatios` is NOT evidence the provider refuses
   * it. Measured 2026-11-11: the provider rendered 21:9 (1916×821) and 4:5
   * (1122×1402) for GPT Image 2, whose list names neither. Do not set this flag
   * from a catalog list alone, and do not snap those lanes for every model.
   */
  strictAspectRatios?: true
  /**
   * The pixel size (width, height) this model renders at each aspect ratio and
   * size, from the provider's own table, for a PNG, JPEG or WebP. Read where a
   * run's size is chosen from its photo's size (`maskEditMatchesSource`).
   */
  outputSizes?: Readonly<Record<string, Readonly<Record<string, readonly [number, number]>>>>
  /**
   * A masked edit on this model follows its photo: the result is pasted back
   * onto the photo at the photo's own size, so the run keeps the photo's shape
   * ("auto", whatever ratio it names) and renders at the size of `outputSizes`
   * whose long side is nearest the photo's, priced at that size
   * (`normalizeModelInput` with `context.masked`; `resolutionNearestSource`).
   * With the photo's size unknown, the size asked is kept.
   */
  maskEditMatchesSource?: true
  /**
   * What the provider takes beside an inpainting mask of this model's own (the
   * `"mask"` feature), where it limits a masked request more than an unmasked
   * one. Declared from the provider's own schema, read under `context.masked`
   * only (an edit that sends the mask: Modify Image, `/v1/image-to-image`):
   *  - `aspectRatio`: the one ratio a masked request takes. Any other is sent
   *    as it (`normalizeModelInput`, the change reported; a request naming none
   *    is sent it too, never the provider config's own default).
   *  - `noBackground`: a masked request takes no background setting; one asked
   *    is not sent (`transparent` and `opaque` reported, `auto` is what the
   *    model does anyway).
   *  - `maxInputImages`: the most input images, the source counted, below the
   *    model's own request limit (`requestImageLimit` with `masked`); a run
   *    over it is refused before anything is held, as over the model's limit.
   *  - `noVideo`: a masked request takes no video reference (`videoReference`,
   *    whose `noMask` serves the same fact); a run given both is refused
   *    before anything is held (`imageVideoReferenceProblem`).
   * The provider holds the request it sends to the same rules. Nano Banana 3
   * (docs.kie.ai/market/google/nano-banana-3.md, read 2026-12-19): "auto",
   * no `transparent` or `opaque`, 13 images against 14, no `video_url`. Never
   * served by `GET /v1/models` or MCP `list_models`.
   */
  maskedEdit?: { readonly aspectRatio?: string; readonly noBackground?: true; readonly maxInputImages?: number; readonly noVideo?: true }
  /**
   * One video an image model takes as a reference beside its prompt and input
   * images (Nano Banana 3, decided 2026-12-23; docs.kie.ai/market/google/nano-banana-3.md,
   * read 2026-12-23): how many, the files it reads, the largest and the
   * longest, and whether it takes one with an inpainting mask. A run that
   * cannot use the video it is given (a model without this field, more videos,
   * another kind of file, a file that does not record its length, past either
   * limit, a mask beside it) is refused before anything is held, by one rule
   * on every surface (`imageVideoReferenceProblem`). No extra charge (decided
   * 2026-12-23). Served by `GET /v1/models` and MCP `list_models`.
   */
  videoReference?: ImageVideoReferenceSpec
  resolutions?: readonly string[]
  /**
   * Sizes of `resolutions` a run gets only by naming them: never the size
   * another value falls back or snaps to ("8K" on a model without it, which
   * runs at the model's largest size, `imageResolutionFor8K`; MCP's largest
   * size at or below the one asked). Seedream 5.5's 3K (decided 2026-12-19):
   * a request that ran at 2K before 3K was offered keeps that size and its
   * price. Never served by `GET /v1/models` or MCP `list_models`.
   */
  resolutionsByNameOnly?: readonly string[]
  /**
   * The aspect ratios at which this model renders fewer sizes than
   * `resolutions`: each one names the sizes it renders, in the catalog's own
   * spelling. A ratio not listed renders every entry of `resolutions`.
   * `normalizeModelInput` moves a size such a ratio does not render to the
   * largest one it does at or below it, and says so, before the run is priced;
   * a menu reads the sizes on offer with `resolutionsAtAspectRatio`.
   */
  resolutionsByAspectRatio?: Readonly<Record<string, readonly string[]>>
  /** The resolution a caller who names none lands on when it is not the
   *  cheapest entry (see `defaultResolutionFor`). `GET /v1/models` and MCP
   *  `list_models` serve it as declared, on the models that declare it. A
   *  model may declare it even where it is the first entry: the pricing page
   *  then states that size for the price of a request that names none (its
   *  bare id), so declare it only where the run it starts is sent at that size. */
  defaultResolution?: string
  /**
   * What this model actually RENDERS for a resolution outside `resolutions`.
   *
   * Most providers honour whatever band they are sent, so an off-list value is
   * best snapped to the NEAREST supported one — a 4k request on a 1080p-max
   * model renders 1080p. A few instead COLLAPSE anything unrecognised to a
   * fixed default (MiniMax H3 → 2K, Wan 3.0 → 720p), and for those the nearest
   * band is the wrong answer in the most expensive direction: snapping a stale
   * "720p" to H3's cheap 768P would send a value the provider ignores, so we
   * would bill the 768P tier against a 2K render, and `commit_credits` never
   * collects the shortfall.
   *
   * Declare it in the catalog's own spelling. `normalizeVideoRequestParams`
   * uses it in place of the nearest-band snap; `video-collapse-parity.test.ts`
   * pins each declaration to what the provider normalizer actually returns, so
   * the two cannot drift.
   */
  unlistedResolutionRendersAs?: string
  /**
   * The resolutions (catalog spelling) at which this video model takes a start
   * frame ONLY: no end frame, no loop and no in-between frames beside it. A run
   * that would send any of them at such a resolution is refused before any
   * credits are held, with one sentence (`videoStartFrameOnlyProblem`), on the
   * API routes, the workflow run and the editor's Run; the editor offers the
   * resolution only while nothing but a start frame is wired. Declared from the
   * provider's own refusal, never guessed.
   */
  startFrameOnlyResolutions?: readonly string[]
  /**
   * The video model can render HDR (a request's `dynamicRange: "hdr"`; Kling
   * 4.0: the provider's `dynamic_range`, HEVC 10-bit BT.2020 HLG). Absent: no
   * such setting, and a value sent is dropped (`normalizeModelInput`) — never
   * sent, never billed.
   *
   *  - `resolutions`: the sizes HDR renders at (catalog spelling). HDR at any
   *    other size is refused before any credits are held
   *    (`videoHdrResolutionProblem`); the editor moves the size up instead.
   *  - `addonCreditPrefix`: HDR is priced as its own add-on line on the
   *    output seconds (`videoHdrAddonCreditId`: `<prefix>:<N>s:<res>`), beside
   *    the model's own price, never a row of its ladder.
   *
   * Declared with the feature `"hdr"` (`video-hdr.test.ts`).
   */
  hdr?: { readonly resolutions: readonly string[]; readonly addonCreditPrefix: string }
  /**
   * Sizes of `resolutions` this video model renders on a run of its own
   * (Generate Video, and Extend Video through its own entry) but never in an
   * edit (Video to Video) or a Generate Video Pro segment (decided 2026-12-19,
   * HappyWan Prime's 4K: unproven in an edit, and not offered in Pro). An edit
   * asking one is refused before anything is held (`videoEditResolutions`); a
   * Pro run reads the model's sizes without them (`gvpRenderResolution`).
   */
  generateOnlyResolutions?: readonly string[]
  /**
   * Aspect ratios of `aspectRatios` this video model takes only at some sizes,
   * and only on a run with no start or end frame (decided 2026-12-19,
   * HappyWan Prime's `UHD` and `DCI`: 4K only, never with a frame). Each names
   * the sizes it renders at and the ratio a run that cannot take it renders
   * instead (`otherwise`): `videoAspectRatioThatRenders`, read by the request
   * builder, `normalizeModelInput` and the editor's ratio menu. The price never
   * depends on the ratio.
   */
  limitedAspectRatios?: Readonly<Record<string, { readonly resolutions: readonly string[]; readonly otherwise: string }>>
  /**
   * Aspect ratios of `aspectRatios` this video model renders from a picture the
   * run sends (a start or end frame, or a reference image), each with the ratio
   * a run that sends no picture is shown, sent and rendered at instead
   * (decided 2026-12-21, Seedance 2.6 and 2.6 Flash: "adaptive", the shape of
   * the picture, and 16:9 with none, the shape the route renders such a run
   * at). An Auto token reads as "adaptive". Read through
   * `videoAspectRatioThatRenders`, like `limitedAspectRatios`, by the editor's
   * menu and the value it shows, `normalizeModelInput`, the routes and the
   * route request. The price never depends on the ratio.
   */
  pictureOnlyAspectRatios?: Readonly<Record<string, string>>
  qualities?: readonly string[]
  /**
   * The quality a run renders at when none is named, where that is not the
   * first listed. A value the model does not take snaps to it, as does a panel.
   */
  defaultQuality?: string
  /**
   * The image background settings this model takes (`auto`, `opaque`,
   * `transparent`). Absent: no such setting, and a value sent is dropped.
   */
  backgrounds?: readonly string[]
  /**
   * The one resolution a transparent background renders at, where the provider
   * limits it. `normalizeModelInput` moves the size there and says so.
   */
  transparentResolution?: string
  /**
   * The provider takes the background setting, whatever its value, only at
   * `transparentResolution`. Above it nothing is sent.
   */
  backgroundOnlyAtTransparentResolution?: true
  /**
   * The files this image model can write (`png`, `jpeg`, `webp`, `gif`, `svg`,
   * or `auto`, the model's own pick), the first being what it writes when none
   * is named (`defaultOutputFormatOf`). Absent: a single format,
   * not a setting, and a value sent is dropped. With `gif` the aspect ratio and
   * size do not apply (a GIF is square, `IMAGE_GIF_FRAME_SIZE` a frame), and a
   * transparent background is only kept with `png` and `webp`
   * (`TRANSPARENT_OUTPUT_FORMATS`); `normalizeModelInput` says what it moved.
   */
  outputFormats?: readonly string[]
  /**
   * How many frames a GIF of this model can have: a whole number from `min` to
   * `max`, or one of `values` when the provider takes only some. Read only when
   * `outputFormats` lists `gif`.
   */
  gifFrames?: { readonly min: number; readonly max: number; readonly default: number; readonly values?: readonly number[] }
  /** How long each frame of a GIF shows, in ms: `min` to `max` in steps of `step`. */
  gifFrameDurationMs?: { readonly min: number; readonly max: number; readonly step: number; readonly default: number }
  /** The levels of detail an SVG of this model is drawn at (`standard`, `detailed`, `max`), the first the default. Read only when `outputFormats` lists `svg`. */
  svgLevels?: readonly string[]
  durations?: readonly number[]
  /**
   * The length (seconds) this model renders when the request names no duration
   * — a capability fact, and the length an unset duration is CHARGED at
   * (`pricedOutputDurationSec`). A member of `durations`. REQUIRED on every
   * video model priced by length (`pricing-default-duration-sync.test.ts`), and
   * where the KIE config pins `extraParams.duration` it must equal that pin.
   */
  defaultDuration?: number
  /**
   * The model accepts an AUTO duration (`duration: -1`, see
   * `VIDEO_DURATION_AUTO`): it picks the clip length itself — the source clip's
   * length on a video edit, a length within `durations` otherwise. A capability,
   * not a member of `durations` (which stay real seconds). Runs are reserved at
   * the longest clip and settled on the delivered one.
   */
  autoDuration?: boolean
  /**
   * The one length (seconds) this video model renders a run that carries
   * reference pictures at, whatever `duration` the request names: the provider
   * serves that run shape at this length only, so the request is sent at it.
   * A member of `durations`. Absent: a reference run renders the requested
   * length like any other. Declared only on a model whose price does not
   * depend on the length (`video-reference-run-length.test.ts`), so the run
   * costs what the requested length would have. Read it through
   * `videoReferenceRunDurationSec` / `videoRunDurationSec`.
   */
  referenceRunDurationSec?: number
  /**
   * A run of this video model that carries reference pictures and NO start
   * frame does not use an end frame sent beside them: the pictures alone are
   * sent, and the run is otherwise unchanged. Absent: the model's own rule for
   * a lone end frame applies (`videoProviderTakesLoneEndFrame` and its
   * neighbours). Read it through `videoReferenceRunIgnoresLoneEndFrame`.
   */
  referenceRunIgnoresLoneEndFrame?: true
  /**
   * The frame rates (fps) this video model renders, the first being what a
   * run that names none renders. A run sends one of them
   * ({@link videoFrameRateFor}, which every price and wire path reads), and the
   * editor offers them. Absent: the model has no frame-rate setting, and none
   * is forwarded. Declared from the provider's schema (LTX 2.5: 24, 25, 48 and
   * 50, the price the same at each).
   */
  frameRates?: readonly number[]
  /**
   * Clips longer than `maxSeconds` render only at the other resolutions and
   * frame rates: at a resolution in `resolutions` or a frame rate in
   * `frameRates`, a length past `maxSeconds` is not offered (LTX 2.5 Fast: at
   * most 10 s at 1440p or at 48 / 50 fps, read from the provider's schema).
   * {@link videoDurationsAt} reads it; the price and the wire both move a
   * longer request down onto it (`pricedVideoSelection`, the KIE runner), and
   * the editor offers only the lengths it allows.
   */
  longClipLimit?: { readonly maxSeconds: number; readonly resolutions?: readonly string[]; readonly frameRates?: readonly number[] }
  /**
   * The model takes no negative prompt, and the platform does not fold one
   * into the prompt as an `Avoid:` line either: a negative prompt a request or
   * a node carries is dropped before the provider is called
   * (`applyVideoNegativePrompt`), and the editor hides the field (decided
   * 2026-11-22 for LTX 2.5, whose prompt also describes the sound).
   */
  noNegativePrompt?: true
  /**
   * `aspectRatios` apply to text-only runs: with a start frame the provider
   * keeps the frame's own shape and takes no ratio (LTX 2.5's image endpoints,
   * read from the schemas). The frame fit then ignores a ratio the request or
   * the node still carries, so a stored ratio never crops the start frame
   * (decided 2026-11-22: the editor also hides and clears it while a frame is
   * wired).
   */
  aspectRatiosTextOnly?: true
  /**
   * The model runs audio-to-video: with one audio clip wired (or sent as its
   * first reference audio), its own endpoint makes the picture to that audio,
   * and the clip is as long as the audio. `minSec` / `maxSec` are the audio
   * lengths the endpoint takes; `longClipLimit` still caps the length. Such a
   * run is priced on the audio's own length, rounded up to a whole second
   * (`drivingAudioRun`, decided 2026-11-23 for LTX 2.5 Fast), and the length
   * sent is the measured one, never more than the seconds priced.
   */
  drivingAudio?: { readonly minSec: number; readonly maxSec: number }
  /**
   * The reference task types this model accepts as a declaration (see
   * `SEEDANCE_REFERENCE_TASK_TYPES`): what the request's reference media is for
   * — a `reference`, an `edit` of the reference video, or an `extend` of it.
   * The list is what is honoured: `resolveSeedanceTaskType` declares only a
   * value listed here, and anything else runs as Auto. Absent or empty: the
   * model takes no such declaration and the provider guesses from the prompt.
   * `supportsReferenceTaskType` says whether the list is non-empty.
   */
  referenceTaskTypes?: readonly DeclaredSeedanceTaskType[]
  /**
   * What an `edit` declaration takes as its source, on a model whose
   * `referenceTaskTypes` lists `edit` (required there, and only there —
   * `edit-source.test.ts`): `minSec` / `maxSec`, the source clip lengths in
   * seconds (inclusive) the edit accepts — a clip outside them, or one that
   * could not be measured, runs undeclared — and `oneVideo`, set when the edit
   * takes exactly ONE reference video, the clip it edits (HappyWan, decided
   * 2026-12-09): a request that asks for the edit with more is refused before
   * anything is held. Without `oneVideo` the edit may be handed more clips and
   * edits one of them (Seedance 2.5). Read through `editSourceVideoSecFor` /
   * `editSourceProblem`.
   */
  editSource?: { readonly minSec: number; readonly maxSec: number; readonly oneVideo?: true }
  /**
   * Reference task types only Extend Video's recipe declares on this model
   * (`resolveSeedanceTaskType` with `recipe: true`, lib/extend-recipe.ts):
   * never offered to, or honoured from, a generation request — the
   * generate-video route, a workflow node and MCP `list_models` read
   * `referenceTaskTypes` alone.
   */
  recipeTaskTypes?: readonly DeclaredSeedanceTaskType[]
  /**
   * The model takes NO seed: its provider schema has none, so a seed the
   * request carries is dropped before the provider call and repeat runs vary.
   * Absent means a seed is forwarded as usual. Read through
   * {@link modelTakesSeed} — the editor hides its Seed field off it and clears
   * a stale `data.seed` when the provider switches. Pinned to the KIE configs'
   * `omitSeed` in both directions by `seed-capability-parity.test.ts`.
   */
  noSeed?: boolean
  /**
   * Generate Video Pro may use this video model although it takes no reference
   * images (decided 2026-11-12, PixVerse V6 Max). The pro engine's bar is a
   * model that takes a start still AND reference images (it attaches identity
   * and continuity references to every segment), so a model without
   * `"reference-image"` is out unless it says so here. With it, each segment
   * runs from its start anchor or from text alone: the references a segment
   * carries are not sent, the "reference" anchor choice is not offered
   * (`gvpAnchorChoicesFor`, `@nodaro/render-rules`), and the run is keyframes only. Never set it on a
   * model that has `"reference-image"` (`gvp-supported-providers.test.ts`).
   */
  gvpWithoutReferences?: true
  /**
   * Generate Video Pro does NOT offer this model although it meets the pro
   * engine's capability bar, and why (decided 2026-11-30, MAGI-2: its runs may
   * take no exact start frame, and the pro engine chains its segments on exact
   * frames). The capability fields stay honest — the model still takes a
   * start frame and reference images in Generate Video; only the pro set
   * leaves it out (`deriveGvpSupportedProviders`), and the pro pricing refuses
   * it (`computeGenerateVideoProPricing`). Never set it beside
   * `gvpWithoutReferences` (`gvp-supported-providers.test.ts`).
   */
  gvpExcluded?: string
  pricing: readonly PriceVariant[]
  /** Editorial highlight — "best in tier". Surfaces in MCP output as a ⭐. */
  featured?: boolean
  /**
   * Per-model overrides for the global value label decorations (e.g. Hailuo
   * 2.3 Pro labels its 1080P resolution as "1080P (6s max)" because the
   * model caps long durations at lower resolution). Falls back to
   * `MODEL_VALUE_LABELS` for values not listed here.
   */
  valueLabels?: Record<string, string>
  /**
   * Hide from MCP `list_models` output and tool model enums. Used for legacy
   * model versions superseded by newer entries — they remain in the catalog
   * (and accessible via direct API / frontend pickers for back-compat) but
   * stop showing up in Claude.ai's model picker, which keeps the surface
   * tight and steers the agent to the current generation.
   *
   * Frontend pickers ignore this flag.
   */
  mcpHidden?: boolean
  /**
   * Left out, while a provider can't serve this model, of the public docs'
   * model tables, the MCP tools' model lists (in their descriptions, and the
   * models `extend_video` and `modify_video` offer) and the per-model
   * prompting advice in the node skills. Not an availability switch: what
   * hides a model from every menu and refuses a run is the admin's
   * `model_pricing.is_enabled` (backend lib/model-switch.ts).
   */
  docsHidden?: boolean
  /**
   * Never picked: the platform runs this model on its own, never because a
   * person or a client chose it (a trained character's model, which a Generate
   * Image run switches to when its one character has one). It is listed
   * nowhere a model is offered — `listModels` (so `GET /v1/models` and MCP
   * `list_models`), the editor's Models tab and add-node search
   * (`buildModelTree`), the MCP tool model enums (`modelIdsByKindMode`), the
   * docs' model tables and the recommendations — and is still a model a
   * deployment's restriction can name: it counts in the gateable model ids and
   * Admin → Availability shows it.
   */
  pickerHidden?: true
  /**
   * Served only by a route (decided 2026-12-21): the platform has no request
   * of its own for this model, so it runs only where a deployment's route
   * carries it, at the platform's price, and nowhere else. It is offered (in
   * every listing, menu and tool) only where such a route is loaded and says
   * it serves the model; everywhere else it is no model at all, and a saved
   * node that still names it is refused before anything is held. A run the
   * route cannot take fails and is refunded; it is never sent to another
   * provider. Video and image models only.
   */
  routeOnly?: true
  /**
   * The provider's safety filter is known to be non-deterministic on this
   * model — the platform retries a blocked request once; `fallback` names
   * the catalog model to offer when it blocks again.
   */
  safetyFilter?: { stochastic: true; fallback?: string }
  /**
   * Capability sheet of a speech model. REQUIRED on every entry whose `modes`
   * include "tts" or "dialogue" — `tts-capabilities.test.ts` fails otherwise.
   */
  tts?: TtsCapabilities
}

/**
 * Who a model is offered under — exactly one of:
 *
 * - `maker`: the company that made it (see {@link MODEL_MAKERS}). Every model
 *   names one unless it is marked `ownLabel`, so a new model cannot ship
 *   without saying whose it is; every model of a `family` names the same maker.
 * - `ownLabel: true`: the model is offered under the deployment's own label and
 *   names no maker (decided 2026-11-11). `GET /v1/models` leaves `maker` out
 *   for it and returns `logoUrl: null`; MCP `list_models` leaves `maker` out (it
 *   never carries `logoUrl`); a client shows no maker. Such a model may not
 *   carry a `maker` (`model-makers.test.ts`).
 */
export type ModelCatalogEntry = ModelCatalogEntryFields & (
  | { maker: ModelMakerId; ownLabel?: never }
  | { ownLabel: true; maker?: never }
)

/**
 * Editorial recommendations — short "best for X" picks Claude can echo back
 * to the user when they don't know which model to use. Surfaces as a "Quick
 * recommendations" footer in MCP `list_models` output.
 */
export interface ModelRecommendation {
  intent: string
  modelIds: readonly string[]
  note: string
}

export const MODEL_RECOMMENDATIONS: readonly ModelRecommendation[] = [
  // image
  { intent: "best for typography / logos / text-heavy", modelIds: ["gpt-image-2", "gpt-image-2-6-flare"], note: "GPT Image 2 for exact copy, labels and non-Latin text; GPT Image 2.6 Flare for posters and layouts, and faster." },
  // Notes name the RANKING, not the price — the price sits in the generated
  // table directly below them and in `pricing`, so restating it here just
  // creates a copy that rots (this one said "1 credit" long after it was 2).
  { intent: "cheapest realistic image", modelIds: ["z-image", "qwen", "imagen4-fast"], note: "Z-Image is the cheapest. Qwen / Imagen4 Fast for slightly higher quality." },
  { intent: "highest fidelity image", modelIds: ["gpt-image-2", "gpt-image-2-6-sunburst", "imagen4-ultra"], note: "GPT Image 2 for characters and identity; GPT Image 2.6 Sunburst for wide or in-between ratios GPT Image 2 can't draw." },
  { intent: "image edit / restyle", modelIds: ["gpt-image-2-6-flare-i2i", "gpt-image-2-i2i", "seedream-5-pro-i2i"], note: "GPT Image 2.6 Flare changes what you ask and keeps the rest; GPT Image 2 i2i for identity-critical edits; Seedream 5 Pro for instruction-based edits." },
  { intent: "highest-resolution image", modelIds: ["topaz-image-upscale", "gpt-image-2", "gpt-image-2-6-sunburst"], note: "Generate at the model's top tier, then Topaz upscale 4x (Topaz's only lever is the 1x/2x/4x factor)." },
  { intent: "upscale an image with text, labels or logos", modelIds: ["nodaro-image-upscale"], note: "Keeps lettering exactly as written. 1x enhances at the same size; up to 8x. Priced by the output's size, so a small picture costs little." },
  { intent: "background removal / cutout", modelIds: ["recraft-remove-bg"], note: "Cheap, no prompt needed." },
  // video
  { intent: "best cinematic video", modelIds: ["kling-3.0", "seedance-2"], note: "Kling 3.0 for music-synced motion; Seedance 2 for reference-driven consistency." },
  { intent: "cheap batch video clips", modelIds: ["veo3_lite", "wan-turbo", "bytedance-lite"], note: "VEO 3.1 Lite is the best price/quality balance with native audio." },
  { intent: "video with start + end frame", modelIds: ["veo3_lite", "kling-turbo", "minimax", "hailuo-standard", "seedance-2"], note: "All listed support an end frame; VEO uses imageUrls[start, end]." },
  { intent: "music / song generation", modelIds: ["suno-v6_1", "suno-v6_1_wild", "suno-v6", "suno-v6_wild", "suno-v6_mini", "suno-v5_5"], note: "New music nodes start on V6.1 for clearer vocals. Pick V6.1 Wild or V6 Wild for bolder, less predictable results; V6 Mini when speed matters; v5.5 / v5 / v4 keep their own character. Same price." },
  { intent: "voice over / narration", modelIds: ["elevenlabs-v4", "elevenlabs-v3", "elevenlabs-v4-turbo", "elevenlabs-turbo"], note: "v4 is the default: [audio tags] for emotion and up to 10,000 characters per request. v3 is the previous expressive model, still selectable. v4 Turbo keeps v4's tags at Turbo's credit price; Turbo v2.5 is the cheapest for plain narration without tags." },
  { intent: "low-cost narration with a named voice", modelIds: ["gemini-3-8-flash-lite-tts", "gemini-3-8-flash-tts", "gemini-3-1-flash-tts", "gemini-2-5-pro-tts"], note: "Google's Gemini voices cost far less per character than ElevenLabs. Each speaks only its own named voices (no clones or library voices) and no language is set: the text decides. 3.8 Flash-Lite is the cheapest; 3.8 Flash is the larger 3.8 model; both take their own tone tags (laugh, sigh, short pause…) and a free-text style. 3.1 Flash and 2.5 Pro take [audio tags] and a style, pace, accent and audio profile." },
  { intent: "lip-sync a portrait to audio", modelIds: ["kling-avatar-pro", "kling-avatar", "infinitalk"], note: "Pro for best mouth shape; InfiniTalk for resolution control." },
  { intent: "transcription / captions", modelIds: ["elevenlabs-stt", "incredibly-fast-whisper", "whisper", "nemotron-3-5-transcribe"], note: "Captions need WORD timestamps: ElevenLabs STT (always), Incredibly Fast Whisper or Nemotron 3.5 Transcribe (on request, with a speaker per word). Plain Whisper returns phrase segments only. To translate the speech (to or from English) instead of transcribing it, use Nemotron 3.5 Transcribe with a target language; a translation carries no word timings." },
  { intent: "motion transfer (drive a subject by another video)", modelIds: ["motion-transfer", "kling-3.0-motion"], note: "Kling 2.6 base is cheap; Kling 3.0 is premium." },
] as const

// =============================================================================
// Aspect ratio presets (mirrored from frontend's model-options.ts so backend
// can consume them. Keep in sync when adding a new ratio set.)
// =============================================================================
const NANO_BANANA_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9"] as const
// Nano Banana 2 Lite only — the model's full documented enum incl. `auto`
// (native default) and extreme banner ratios (docs.kie.ai/market/google/
// nano-banana-2-lite). Kept separate so the wider set can't leak to the
// rest of the family.
const NANO_BANANA_2_LITE_RATIOS = ["auto", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9", "4:1", "1:4", "8:1", "1:8"] as const
// Nano Banana 2.1 — its own documented enum, the same fifteen ratios as Lite
// (docs.kie.ai/market/google/nanobanana-2-1). Declared separately so a change to
// either model's set cannot silently move the other.
const NANO_BANANA_2_1_RATIOS = ["auto", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9", "4:1", "1:4", "8:1", "1:8"] as const
// Nano Banana 3 — its own documented enum (docs.kie.ai/market/google/nano-banana-3,
// fetched 2026-12-10): fourteen ratios plus `auto` (the input image's shape, or
// 1:1 with none). Declared separately so a change to another model's set cannot
// silently move it.
const NANO_BANANA_3_RATIOS = ["auto", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9", "4:1", "1:4", "8:1", "1:8"] as const
// Its `background` enum: `transparent` writes a PNG with an alpha channel.
const NANO_BANANA_3_BACKGROUNDS = ["auto", "opaque", "transparent"] as const
// Note: these arrays are synchronized with the frontend's
// `model-options.ts` constants of the same names. The frontend now imports
// them via the `getAspectRatioOptions(modelId)` helper; if you update one
// you no longer need to touch the other.
const FLUX_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"] as const
const KONTEXT_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9"] as const
const GROK_RATIOS = ["1:1", "16:9", "9:16", "3:2", "2:3"] as const
const GPT_IMAGE_RATIOS = ["1:1", "3:2", "2:3"] as const
// GPT Image 2 (text-to-image and image-to-image) renders every one of these
// ratios at 1K, 2K and 4K, "auto" and 1:1 included (checked 2026-11-10: 1:1 at
// 4K came back 2880x2880, "auto" at 2K 2048x2048, and an edit at "auto" and 2K
// kept a 768x1024 photo's shape at 1536x2048), so it declares no
// `resolutionsByAspectRatio`. The provider's docs limit 2K and 4K only at ratios
// it does not offer here (5:4, 4:5, 3:1, 1:3, 9:21).
const GPT_IMAGE_2_RATIOS = ["auto", "1:1", "16:9", "9:16", "4:3", "3:4"] as const
// What "auto" with a photo resolves to on GPT Image 2's edit (`autoAspectRatios`):
// the fifteen ratios of the provider's schema, in its order, each with the sizes
// it renders at. 2K renders none of 5:4, 4:5, 3:1, 1:3 and 9:21; 4K none of 3:1,
// 1:3 and 9:21 (docs.kie.ai/market/gpt/gpt-image-2-image-to-image.md, fetched
// 2026-12-13). The edit's own "auto" does not keep every photo's shape: a phone
// screenshot (about 9:19.5) came back 3:4, so "auto" with a photo is sent as the
// nearest of these that renders at the size asked. The menus keep the six above.
const GPT_IMAGE_2_EDIT_AUTO_RATIOS = {
  "1:1": ["1K", "2K", "4K"],
  "3:2": ["1K", "2K", "4K"],
  "2:3": ["1K", "2K", "4K"],
  "4:3": ["1K", "2K", "4K"],
  "3:4": ["1K", "2K", "4K"],
  "5:4": ["1K", "4K"],
  "4:5": ["1K", "4K"],
  "16:9": ["1K", "2K", "4K"],
  "9:16": ["1K", "2K", "4K"],
  "2:1": ["1K", "2K", "4K"],
  "1:2": ["1K", "2K", "4K"],
  "3:1": ["1K"],
  "1:3": ["1K"],
  "21:9": ["1K", "2K", "4K"],
  "9:21": ["1K"],
} as const satisfies Record<string, readonly string[]>
// GPT Image 2.5 (Flare + Sunburst) widen the set to thirteen — the GPT Image 2
// six plus 3:2/2:3, ultra-wide 21:9/27:16, ultra-tall 16:27 and near-square
// 9:8/8:9 (docs.kie.ai/market/gpt/gpt-image-2-5-*).
const GPT_IMAGE_2_5_RATIOS = [
  "auto", "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16",
  "21:9", "27:16", "16:27", "9:8", "8:9",
] as const
// GPT Image 2.5 renders 27:16, 16:27, 9:8 and 8:9 at 1K only; 2K and 4K are for
// its other ratios (the aspect_ratio field of every 2.5 page: Flare and
// Sunburst, text-to-image and image-to-image). `normalizeModelInput` moves a
// larger size there to 1K before the run is priced.
const GPT_IMAGE_2_5_RESOLUTIONS_BY_RATIO = {
  "27:16": ["1K"], "16:27": ["1K"], "9:8": ["1K"], "8:9": ["1K"],
} as const
// GPT Image 2.6 Flare and Sunburst: auto plus fifteen ratios, Economy a shorter
// list of its own (docs.kie.ai/market/gpt/gpt-image-2-6-*). Every 2.6 entry
// carries `autoAspectFromSourceImage`: 2.6's own auto renders a portrait photo
// square (measured 2026-11-10: 768x1024 in, 1024x1024 out; 2.5's auto kept
// it at 3:4), so "auto" with a photo is sent as the ratio nearest the photo.
const GPT_IMAGE_2_6_RATIOS = [
  "auto", "1:1", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16",
  "2:1", "1:2", "21:9", "9:21", "3:1", "1:3",
] as const
const GPT_IMAGE_2_6_ECONOMY_RATIOS = ["auto", "1:1", "16:9", "9:16", "3:2", "2:3", "21:9", "4:3"] as const
// What GPT Image 2.6 Flare and Sunburst render at each ratio and size, for a
// PNG, JPEG or WebP (the `resolution` table of docs.kie.ai/market/gpt/
// gpt-image-2-6-{flare,sunburst}-image-to-image, fetched 2026-11-11).
const GPT_IMAGE_2_6_OUTPUT_SIZES = {
  "1:1": { "1K": [1024, 1024], "2K": [2048, 2048], "4K": [2880, 2880] },
  "3:2": { "1K": [1536, 1024], "2K": [2048, 1360], "4K": [3520, 2336] },
  "2:3": { "1K": [1024, 1536], "2K": [1360, 2048], "4K": [2336, 3520] },
  "4:3": { "1K": [1024, 768], "2K": [2048, 1536], "4K": [3312, 2480] },
  "3:4": { "1K": [768, 1024], "2K": [1536, 2048], "4K": [2480, 3312] },
  "5:4": { "1K": [1280, 1024], "2K": [2560, 2048], "4K": [3216, 2576] },
  "4:5": { "1K": [1024, 1280], "2K": [2048, 2560], "4K": [2576, 3216] },
  "16:9": { "1K": [1536, 864], "2K": [2048, 1152], "4K": [3840, 2160] },
  "9:16": { "1K": [864, 1536], "2K": [1152, 2048], "4K": [2160, 3840] },
  "2:1": { "1K": [2048, 1024], "2K": [2688, 1344], "4K": [3840, 1920] },
  "1:2": { "1K": [1024, 2048], "2K": [1344, 2688], "4K": [1920, 3840] },
  "21:9": { "1K": [2016, 864], "2K": [2688, 1152], "4K": [3840, 1648] },
  "9:21": { "1K": [864, 2016], "2K": [1152, 2688], "4K": [1648, 3840] },
  "3:1": { "1K": [1536, 512], "2K": [3072, 1024], "4K": [3840, 1280] },
  "1:3": { "1K": [512, 1536], "2K": [1024, 3072], "4K": [1280, 3840] },
} as const satisfies Record<string, Record<string, readonly [number, number]>>
const GPT_IMAGE_2_6_VALUE_LABELS = {
  "3:2": "3:2 (Landscape)", "2:3": "2:3 (Portrait)",
  "5:4": "5:4 (Near-square)", "4:5": "4:5 (Near-square)",
  "2:1": "2:1 (Wide)", "1:2": "1:2 (Vertical)",
  "9:21": "9:21 (Ultra-tall)", "3:1": "3:1 (Banner)", "1:3": "1:3 (Vertical banner)",
  // Auto takes the shared label; it is an aspect ratio on these models too.
  "low": "Low", "medium": "Medium", "high": "High", "xhigh": "Extra High", "max": "Max",
} as const
// The GPT Image background setting. KIE renders a transparent one at 1K only
// (`transparentResolution`), which normalizeModelInput enforces.
const GPT_IMAGE_BACKGROUNDS = ["auto", "opaque", "transparent"] as const
// GPT Image 2.6's files (docs.kie.ai/market/gpt/gpt-image-2-6-*). Flare and
// Sunburst write PNG, JPEG, WebP, an animated GIF or an SVG, from a prompt and
// from an edit; a GIF has 2 to 16 frames (KIE's cap, not the 64 of the model's
// own guide), each shown 20 to 2000 ms in steps of 10. Economy writes a PNG or
// a GIF from a prompt and a PNG from an edit, and takes a GIF's frames only as
// 4, 9, 16, 25, 36 or 64: the platform offers those up to 16.
const GPT_IMAGE_2_6_FORMATS = ["png", "jpeg", "webp", "gif", "svg"] as const
const GPT_IMAGE_2_6_GIF_FRAMES = { min: 2, max: 16, default: 9 } as const
const GPT_IMAGE_2_6_GIF_FRAME_DURATION = { min: 20, max: 2000, step: 10, default: 200 } as const
const GPT_IMAGE_2_6_ECONOMY_GIF_FRAMES = { min: 4, max: 16, default: 9, values: [4, 9, 16] } as const
const GPT_IMAGE_2_6_SVG_LEVELS = ["standard", "detailed", "max"] as const
const IMAGEN4_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const
const IDEOGRAM_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const
const SEEDREAM_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"] as const
// Muse Image 2: Seedream's ratios and three more (2:1, 1:2, 9:21), no "auto"
// (the route takes none: an edit with none is sent at the ratio nearest its picture).
const MUSE_IMAGE_2_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", "2:1", "1:2", "9:21"] as const
// MiniMax H3 Image: ten fixed ratios at every size, and "auto" — listed last, so
// a fallback that takes the first ratio never lands on it
// (docs.kie.ai/market/minimax-h3/text-to-image + image-edit).
const MINIMAX_H3_IMAGE_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9", "auto"] as const
// Seedream 5.5 (docs.kie.ai/market/seedream/5-5-{text,image}-to-image): the
// text-to-image endpoint REQUIRES a real ratio, the eight above; the edit
// endpoint takes the same eight plus `auto`, its own default (listed first, as
// on the GPT Image edits, so a stale ratio on an edit falls back to keeping the
// photo's shape rather than to a fixed one).
const SEEDREAM_5_5_I2I_RATIOS = ["auto", ...SEEDREAM_RATIOS] as const
// Its sizes (KIE's `size`), the default being 2K (`SEEDREAM_5_5_DEFAULT_RESOLUTION`),
// a background setting (transparent only with PNG: TRANSPARENT_OUTPUT_FORMATS
// moves it to auto with JPEG), and PNG (its default) or JPEG.
const SEEDREAM_5_5_BACKGROUNDS = ["auto", "opaque", "transparent"] as const
const SEEDREAM_5_5_FORMATS = ["png", "jpeg"] as const
// Nano Banana 3's files (docs.kie.ai/market/google/nano-banana-3 `output_format`):
// `auto`, its own default, first (IMAGE_OUTPUT_FORMAT_AUTO), then PNG, JPEG and
// WebP (its `jpg` is the same file as `jpeg`).
const NANO_BANANA_3_FORMATS = ["auto", "png", "jpeg", "webp"] as const
// FLUX 3 Klein (docs.kie.ai/market/flux3/klein-text-to-image + klein-edit-image):
// both endpoints list the same nine ratios, 1:1 first (the text-to-image
// default). The edit adds "auto", its own default (the first image's shape),
// listed LAST so a fallback that takes the first ratio lands on 1:1.
const FLUX_3_KLEIN_RATIOS = ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9", "9:21"] as const
const FLUX_3_KLEIN_I2I_RATIOS = [...FLUX_3_KLEIN_RATIOS, "auto"] as const
// Its files: PNG (its default) or JPEG, the same price (decided 2026-11-12).
const FLUX_3_KLEIN_FORMATS = ["png", "jpeg"] as const
const Z_IMAGE_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const

const VIDEO_RATIOS_HV = ["16:9", "9:16"] as const
const VIDEO_RATIOS_HVS = ["16:9", "9:16", "1:1"] as const
const WAN_27_IMAGE_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "8:1", "1:8"] as const
const VIDEO_RATIOS_HVS345 = ["16:9", "9:16", "1:1", "4:3", "3:4"] as const
// Seedance 2.x only — KIE accepts the full fixed-ratio set incl. 21:9
// (docs.kie.ai/market/bytedance/seedance-2); MiniMax H3 shares the same
// seven-ratio set (t2v enum + r2v adaptive default per docs.kie.ai/market/minimax-h3).
// Kept separate from HVS so the
// wider set can't leak to models that don't support it.
const VIDEO_RATIOS_SEEDANCE_2 = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"] as const
// Seedance 2.6 and 2.6 Flash (decided 2026-12-21): the route renders "adaptive"
// in the shape of the picture the run sends (its start frame, else its first
// reference image), and a run with no picture at 16:9, so with no picture the
// menu, the request and the send name 16:9 (`pictureOnlyAspectRatios`).
const SEEDANCE_2_6_PICTURE_ONLY_RATIOS = { adaptive: "16:9" } as const
// HappyHorse 1.1 (t2v + ref2v) — the model's full 9-ratio set incl. 4:5/5:4
// portrait-social and 21:9/9:21 cinematic (docs.kie.ai/market/happyhorse-1-1).
// Kept separate so the wider set can't leak to models that don't support it.
const VIDEO_RATIOS_HAPPYHORSE_11 = ["16:9", "9:16", "1:1", "4:3", "3:4", "4:5", "5:4", "21:9", "9:21"] as const
// Wan 3.0 (standard + Prime) — the model's own six-ratio enum, `adaptive` first
// because that is the KIE default ("automatically selects the ratio based on the
// input media and intent"). Deliberately NO 21:9 — the Wan 3.0 enum rejects it,
// so VIDEO_RATIOS_SEEDANCE_2 must NOT be reused here
// (docs.kie.ai/market/wan/3-0-video and /3-0-video-prime — identical schemas).
const VIDEO_RATIOS_WAN_3 = ["adaptive", "16:9", "4:3", "1:1", "3:4", "9:16"] as const
// HappyWan (standard + Prime) — the model's own seven-ratio enum, `adaptive`
// first because it is the KIE default (picks the ratio from the inputs and the
// prompt). Unlike Wan 3.0 it takes 21:9 (docs.kie.ai/market/happywan/video and
// /video-prime — identical schemas).
const VIDEO_RATIOS_HAPPYWAN = ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const
// HappyWan Prime (decided 2026-12-19): the same seven, plus `UHD` (3840 x 2160,
// the same video as 16:9 at 4K) and `DCI` (4096 x 2160, 17:9), both at 4K only
// and never with a first or last frame (its schema). Anywhere else each runs
// as 16:9, the nearest ratio the model lists (`HAPPYWAN_PRIME_LIMITED_RATIOS`).
const VIDEO_RATIOS_HAPPYWAN_PRIME = [...VIDEO_RATIOS_HAPPYWAN, "UHD", "DCI"] as const
const HAPPYWAN_PRIME_LIMITED_RATIOS = {
  UHD: { resolutions: ["4k"], otherwise: "16:9" },
  DCI: { resolutions: ["4k"], otherwise: "16:9" },
} as const
// HappyWan Prime HDR (`dynamic_range: "hdr"`, decided 2026-12-19): 4K only,
// priced as its own add-on line on the output seconds, as Kling 4.0's.
const HAPPYWAN_PRIME_HDR = { resolutions: ["4k"], addonCreditPrefix: "happywan-prime-hdr" } as const
// Vidu Q4 — the reference-to-video enum (docs.kie.ai/market/vidu-q4/reference-to-video,
// default 16:9). The image-to-video endpoint takes NO aspect ratio: its output
// inherits the start frame's shape, so these apply to reference runs only.
const VIDEO_RATIOS_VIDU_Q4 = ["16:9", "9:16", "1:1", "4:3", "3:4"] as const
// Kling 4.0 — both endpoints share the enum (docs.kie.ai/market/kling/v4-reference-to-video,
// /v4-keyframe-to-video). `auto` follows the materials; with none it renders 16:9.
// The keyframe endpoint ignores the ratio once any frame is attached.
// Kling 4.0 Flash keeps this list.
const VIDEO_RATIOS_KLING_4 = ["auto", "16:9", "9:16", "1:1", "21:9"] as const
// Kling 4.0 (both endpoints): the same list plus 4:3, which both schemas take.
const VIDEO_RATIOS_KLING_4_0 = [...VIDEO_RATIOS_KLING_4, "4:3"] as const
// Kling 4.0 HDR (both endpoints, `dynamic_range: "hdr"`): 1080p and 4K only
// (720p with HDR is the provider's parameter error), priced as its own add-on
// line on the output seconds.
const KLING_4_HDR = { resolutions: ["1080p", "4k"], addonCreditPrefix: "kling-4-hdr" } as const
// PixVerse V6 Max — the text-to-video enum, in KIE's own order
// (docs.kie.ai/market/pixverse/v6-max-text-to-video). The image-to-video
// endpoint takes NO aspect ratio: its output follows the start frame, so these
// apply to text-only runs.
const VIDEO_RATIOS_PIXVERSE_V6_MAX = ["16:9", "4:3", "1:1", "3:4", "9:16", "2:3", "3:2", "21:9"] as const
// LTX 2.5 — the text-to-video enum, in KIE's own order (docs.kie.ai/market/ltx/
// 2-5-fast-text-to-video and 2-5-pro-text-to-video). The image-to-video
// endpoints take NO aspect ratio: the output follows the start frame, so these
// apply to text-only runs.
const VIDEO_RATIOS_LTX_2_5 = ["16:9", "9:16", "1:1", "3:2", "2:3"] as const
// MAGI-2 — the text-to-video and reference-to-video enum (docs.kie.ai MAGI-2
// pages), its default 16:9 first so a "first listed" fallback lands on it. The
// image-to-video endpoint takes NO aspect ratio: the output follows the first
// frame.
const VIDEO_RATIOS_MAGI_2 = ["16:9", "21:9", "4:3", "1:1", "3:4", "9:16"] as const
/** Muse Video 2.0 — its six fixed shapes, then `auto` (the model picks one from the prompt). */
const VIDEO_RATIOS_MUSE_VIDEO_2 = ["16:9", "21:9", "4:3", "1:1", "3:4", "9:16", "auto"] as const

// =============================================================================
// IMAGE MODELS
// =============================================================================
const IMAGE_MODELS: Record<string, ModelCatalogEntry> = {
  // ── Google Nano Banana ──
  "nano-banana": {
    id: "nano-banana",
    kind: "image",
    // Accepts a reference image via image_input — works as both t2i (no
    // ref) and i2i (with ref) under the same id, so list in both modes.
    modes: ["t2i", "i2i"] as const,
    family: "Google",
    maker: "google",
    label: "Nano Banana",
    series: "Nano Banana",
    description: "Budget-friendly realistic generation. Wide aspect-ratio support up to 21:9.",
    useCases: ["realistic", "general", "fast"],
    features: ["reference-image"],
    aspectRatios: NANO_BANANA_RATIOS,
    pricing: [{ identifier: "nano-banana", credits: 10, note: "1K" }],
    mcpHidden: true,
  },
  "nano-banana-2": {
    id: "nano-banana-2",
    kind: "image",
    // Accepts reference images via image_input — same as the rest of the
    // Nano Banana family — so reachable for both t2i and i2i.
    modes: ["t2i", "i2i"] as const,
    family: "Google",
    maker: "google",
    label: "Nano Banana 2",
    series: "Nano Banana",
    description: "Newer Nano Banana with native resolution control (1K/2K/4K) and Google Search context.",
    useCases: ["realistic", "high-res", "factual"],
    features: ["reference-image", "google-search"],
    aspectRatios: NANO_BANANA_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    // A run that names no size is sent at 1K (its provider config's `resolution: "1K"`), at the bare id's price.
    defaultResolution: "1K",
    pricing: [
      { identifier: "nano-banana-2", credits: 20, note: "1K default" },
      { identifier: "nano-banana-2:2K", credits: 50, note: "2K" },
      { identifier: "nano-banana-2:4K", credits: 50, note: "4K" },
    ],
  },
  "nano-banana-2-1": {
    id: "nano-banana-2-1",
    kind: "image",
    // Single id for both modes, like nano-banana-2: optional input images via
    // image_input (up to 10) on the one endpoint.
    modes: ["t2i", "i2i"] as const,
    family: "Google",
    maker: "google",
    label: "Nano Banana 2.1",
    series: "Nano Banana",
    description: "Google's high-efficiency image model for generation and editing — sharper quality, prompt adherence, character consistency and text rendering, up to 10 references and 4K output.",
    useCases: ["realistic", "character", "typography", "high-res"],
    features: ["reference-image"],
    aspectRatios: NANO_BANANA_2_1_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    // A run that names no size is sent at 1K (its provider config's `resolution: "1K"`), at the bare id's price.
    defaultResolution: "1K",
    pricing: [
      { identifier: "nano-banana-2-1", credits: 10, note: "1K default" },
      { identifier: "nano-banana-2-1:2K", credits: 20, note: "2K" },
      { identifier: "nano-banana-2-1:4K", credits: 30, note: "4K" },
    ],
  },
  "nano-banana-3": {
    id: "nano-banana-3",
    kind: "image",
    // Single id for both modes: optional input images via image_input (up to
    // 14) on the one endpoint (docs.kie.ai/market/google/nano-banana-3).
    modes: ["t2i", "i2i"] as const,
    family: "Google",
    maker: "google",
    label: "Nano Banana 3",
    series: "Nano Banana",
    description: "Google's newest Nano Banana for generation and editing — up to 14 references, one video as a reference, a transparent or opaque background, and output up to 8K. Its edits take an inpainting mask (up to 13 images with one, and no video; the result keeps the photo's shape).",
    useCases: ["realistic", "character", "typography", "high-res"],
    // The mask goes to the model as its own on an edit (`/v1/image-to-image`,
    // Modify Image); Generate Image's inpaint keeps the composite every model has.
    features: ["reference-image", "mask"],
    aspectRatios: NANO_BANANA_3_RATIOS,
    // Its schema with `mask_url`: `aspect_ratio` must be "auto", `background`
    // neither transparent nor opaque, and `image_input` at most 13 (decided
    // 2026-12-19: no extra charge, the size and price stay the run's own); and
    // no `video_url` beside it.
    maskedEdit: { aspectRatio: "auto", noBackground: true, maxInputImages: 13, noVideo: true },
    // Its `video_url`: one MP4, MOV or WebM file of up to 100 MB and 10 minutes
    // that records its length, never with `mask_url` (decided 2026-12-23: no
    // extra charge; a YouTube video comes in through the Video URL node, which
    // downloads it, never as a page link).
    videoReference: { maxVideos: 1, maxBytes: 100_000_000, maxSec: 600, formats: ["mp4", "mov", "webm"], noMask: true },
    resolutions: ["1K", "2K", "4K", "8K"],
    // A run that names no size is sent at 1K (its provider config's `resolution: "1K"`), at the bare id's price.
    defaultResolution: "1K",
    backgrounds: NANO_BANANA_3_BACKGROUNDS,
    // Auto first: a run that names no format sends none, and the model writes
    // a JPEG, or a PNG when the background is transparent, as every run did
    // before the setting existed (decided 2026-12-19). PNG, JPEG and WebP are
    // sent as named; WebP keeps a transparent background. No extra charge.
    outputFormats: NANO_BANANA_3_FORMATS,
    // Its one image_input list takes 14 images in all, a source or base image
    // counted: a 15th is refused before the hold on every kind of run, never
    // sent to fail at the provider.
    refusesImagesOverLimit: true,
    pricing: [
      { identifier: "nano-banana-3", credits: 20, note: "1K default" },
      { identifier: "nano-banana-3:2K", credits: 22, note: "2K" },
      { identifier: "nano-banana-3:4K", credits: 31, note: "4K" },
      { identifier: "nano-banana-3:8K", credits: 61, note: "8K" },
    ],
  },
  "nano-banana-2-lite": {
    id: "nano-banana-2-lite",
    kind: "image",
    // Same single-id shape as nano-banana-2: optional input images on the one
    // endpoint (via image_urls, up to 10), so reachable for both t2i and i2i.
    modes: ["t2i", "i2i"] as const,
    family: "Google",
    maker: "google",
    label: "Nano Banana 2 Lite",
    series: "Nano Banana",
    description: "Lightweight Nano Banana 2 (Gemini 3.1 Flash-Lite) — fast, low-cost 1K generation and editing.",
    useCases: ["realistic", "drafts", "iteration"],
    features: ["reference-image"],
    aspectRatios: NANO_BANANA_2_LITE_RATIOS,
    // 1K only — no resolution lever, flat pricing.
    pricing: [{ identifier: "nano-banana-2-lite", credits: 10, note: "1K flat" }],
  },
  "nano-banana-pro": {
    id: "nano-banana-pro",
    kind: "image",
    modes: ["t2i", "i2i"] as const,
    family: "Google",
    maker: "google",
    label: "Nano Banana Pro",
    series: "Nano Banana",
    description: "Top-tier Nano Banana — best for text rendering, diagrams, and complex compositions.",
    useCases: ["typography", "diagrams", "premium", "text-heavy"],
    features: ["reference-image"],
    aspectRatios: NANO_BANANA_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    pricing: [
      { identifier: "nano-banana-pro", credits: 45, note: "1K / 2K" },
      { identifier: "nano-banana-pro:4K", credits: 60, note: "4K" },
    ],
  },
  "nano-banana-edit": {
    id: "nano-banana-edit",
    kind: "image",
    modes: ["edit"] as const,
    family: "Google",
    maker: "google",
    label: "Nano Banana Edit",
    series: "Nano Banana",
    description: "Image-to-image edits via Google's Nano Banana family. Good general-purpose editor.",
    useCases: ["edit", "remix", "general"],
    features: ["reference-image"],
    aspectRatios: NANO_BANANA_RATIOS,
    pricing: [{ identifier: "nano-banana-edit", credits: 10 }],
  },

  // ── Black Forest Labs (Flux) ──
  "flux": {
    id: "flux",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Flux 2 Pro",
    series: "Flux",
    description: "Flux 2 Pro text-to-image. Strong realism, fast. Resolution lever to 2K.",
    useCases: ["realistic", "general"],
    features: ["reference-image"],
    aspectRatios: FLUX_RATIOS,
    resolutions: ["1K", "2K"],
    pricing: [
      { identifier: "flux", credits: 13, note: "1K default" },
      { identifier: "flux:2K", credits: 20, note: "2K" },
    ],
  },
  "flux-flex": {
    id: "flux-flex",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Flux 2 Flex",
    series: "Flux",
    description: "Flux 2 Flex — premium fidelity, more flexible composition. Pricier than Pro.",
    useCases: ["premium", "fidelity", "realistic"],
    features: ["reference-image"],
    aspectRatios: FLUX_RATIOS,
    resolutions: ["1K", "2K"],
    pricing: [
      { identifier: "flux-flex", credits: 35, note: "1K default" },
      { identifier: "flux-flex:2K", credits: 60, note: "2K" },
    ],
  },
  "flux-i2i": {
    id: "flux-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Flux 2 Flex (I2I)",
    series: "Flux",
    description: "Image-to-image with Flux Flex. Honors source image structure while applying prompt.",
    useCases: ["edit", "restyle", "transform"],
    features: ["reference-image"],
    aspectRatios: FLUX_RATIOS,
    resolutions: ["1K", "2K"],
    pricing: [
      { identifier: "flux-i2i", credits: 60, note: "1K default" },
      { identifier: "flux-i2i:2K", credits: 60, note: "2K" },
    ],
  },
  "flux-pro-i2i": {
    id: "flux-pro-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Flux 2 Pro (I2I)",
    series: "Flux",
    description: "Image-to-image with Flux Pro. Cheaper than Flex variant, good general edits.",
    useCases: ["edit", "restyle"],
    features: ["reference-image"],
    aspectRatios: FLUX_RATIOS,
    resolutions: ["1K", "2K"],
    pricing: [
      { identifier: "flux-pro-i2i", credits: 13, note: "1K default" },
      { identifier: "flux-pro-i2i:2K", credits: 20, note: "2K" },
    ],
  },
  "flux-kontext": {
    id: "flux-kontext",
    kind: "image",
    // Kontext supports both pure t2i (no input image) and edit (with input).
    modes: ["t2i", "edit"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Flux Kontext Pro",
    series: "Flux",
    description: "Context-aware editing and style transfer. Strong at preserving subject identity through edits.",
    useCases: ["edit", "style-transfer", "preserve-identity"],
    features: ["reference-image"],
    aspectRatios: KONTEXT_RATIOS,
    pricing: [{ identifier: "flux-kontext", credits: 13 }],
  },
  "flux-kontext-max": {
    id: "flux-kontext-max",
    kind: "image",
    modes: ["t2i", "edit"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Flux Kontext Max",
    series: "Flux",
    description: "Premium Kontext — highest fidelity context-aware edits.",
    useCases: ["edit", "style-transfer", "premium"],
    features: ["reference-image"],
    aspectRatios: KONTEXT_RATIOS,
    pricing: [{ identifier: "flux-kontext-max", credits: 25 }],
  },
  // ── FLUX 3 Klein ──
  // The light model of Black Forest Labs' FLUX 3 (KIE `flux-3/klein-text-to-image`
  // and `flux-3/klein-edit-image`). A different model from FLUX 2 Klein
  // (`flux-2-klein`, below). A prompt runs the text-to-image id; with reference
  // images the run moves to the edit id (`T2I_TO_I2I_VARIANT`). Priced by size
  // alone, the same on both ids: reference images cost nothing
  // (`flux3KleinCreditId`). Both schemas list a closed set of ratios and text to
  // image has no "auto", so both entries declare `strictAspectRatios`. PNG (the
  // default) or JPEG, as its siblings write (decided 2026-11-12); KIE's WebP is
  // not offered. KIE's prompt enhancement is left on (never sent), and its
  // custom width/height and several pictures per request are not offered.
  // See: docs.kie.ai/market/flux3/klein-text-to-image.md
  //      docs.kie.ai/market/flux3/klein-edit-image.md
  "flux-3-klein": {
    id: "flux-3-klein",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "FLUX 3 Klein",
    series: "Flux",
    description: "FLUX 3 Klein - the light model of FLUX 3: fast and low cost, at 1K by default, 2K or 4K, in nine shapes, PNG or JPEG. Add images and it edits from up to 10 references, at the same price.",
    useCases: ["fast", "drafts", "iteration", "realistic"],
    features: ["reference-image"],
    refusesImagesOverLimit: true,
    aspectRatios: FLUX_3_KLEIN_RATIOS,
    strictAspectRatios: true,
    resolutions: FLUX_3_KLEIN_RESOLUTIONS,
    defaultResolution: FLUX_3_KLEIN_DEFAULT_RESOLUTION,
    outputFormats: FLUX_3_KLEIN_FORMATS,
    pricing: [
      { identifier: "flux-3-klein", credits: 4, note: "1K default" },
      { identifier: "flux-3-klein:1K", credits: 4, note: "1K" },
      { identifier: "flux-3-klein:2K", credits: 7, note: "2K" },
      { identifier: "flux-3-klein:4K", credits: 17, note: "4K" },
    ],
  },
  "flux-3-klein-i2i": {
    id: "flux-3-klein-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "FLUX 3 Klein (I2I)",
    series: "Flux",
    description: "FLUX 3 Klein edits - fast, low-cost changes from 1 to 10 reference images, which cost nothing extra. 1K by default, 2K or 4K, PNG or JPEG; auto keeps the first image's shape.",
    useCases: ["edit", "iteration", "multi-reference", "fast"],
    features: ["reference-image"],
    refusesImagesOverLimit: true,
    aspectRatios: FLUX_3_KLEIN_I2I_RATIOS,
    strictAspectRatios: true,
    resolutions: FLUX_3_KLEIN_RESOLUTIONS,
    defaultResolution: FLUX_3_KLEIN_DEFAULT_RESOLUTION,
    outputFormats: FLUX_3_KLEIN_FORMATS,
    pricing: [
      { identifier: "flux-3-klein-i2i", credits: 4, note: "1K default" },
      { identifier: "flux-3-klein-i2i:1K", credits: 4, note: "1K" },
      { identifier: "flux-3-klein-i2i:2K", credits: 7, note: "2K" },
      { identifier: "flux-3-klein-i2i:4K", credits: 17, note: "4K" },
    ],
  },
  // ── Replicate "Open" (uncensored) — run direct via Replicate, not KIE ──
  "flux-2-klein": {
    id: "flux-2-klein",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Flux 2 Klein (Open)",
    series: "Flux",
    description: "Open Flux 2 9B from BFL — fast. Runs direct on Replicate.",
    useCases: ["realistic", "fast"],
    features: ["reference-image"],
    aspectRatios: FLUX_RATIOS,
    resolutions: ["0.5 MP", "1 MP", "2 MP", "4 MP"],
    pricing: [
      { identifier: "flux-2-klein",       credits: 3 },  // 1MP 0ref (default)
      { identifier: "flux-2-klein:1MP:0ref", credits: 3 },  // min — same point on the grid as the bare default
      { identifier: "flux-2-klein:4MP:8ref", credits: 108 }, // max
    ],
  },
  "kontext-multi": {
    id: "kontext-multi",
    kind: "image",
    modes: ["i2i", "edit"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Kontext Multi (Open)",
    series: "Flux",
    description: "Multi-image Flux Kontext Pro via Replicate — up to 4 input images.",
    useCases: ["edit", "multi-reference"],
    features: ["reference-image"],
    aspectRatios: KONTEXT_RATIOS,
    pricing: [{ identifier: "kontext-multi", credits: 30 }],
  },
  "flux-2-pro": {
    id: "flux-2-pro",
    kind: "image",
    modes: ["t2i", "i2i"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Flux 2 Pro (Safety Tolerance)",
    series: "Flux",
    description: "BFL Flux 2 Pro flagship via Replicate. Accepts up to 4 reference images.",
    useCases: ["realistic", "high-quality", "reference"],
    features: ["reference-image"],
    aspectRatios: FLUX_RATIOS,
    resolutions: ["0.5 MP", "1 MP", "2 MP", "4 MP"],
    pricing: [
      { identifier: "flux-2-pro",        credits: 23 },  // 2MP 0ref (default)
      { identifier: "flux-2-pro:0.5MP:0ref", credits: 12 },  // min
      { identifier: "flux-2-pro:4MP:8ref",   credits: 278 }, // max
    ],
  },
  "flux-2-max": {
    id: "flux-2-max",
    kind: "image",
    modes: ["t2i", "i2i"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Flux 2 Max (Safety Tolerance)",
    series: "Flux",
    description: "BFL Flux 2 Max — even larger sibling of Pro via Replicate, up to 8 reference images. Variable pricing by MP and ref count.",
    useCases: ["realistic", "high-quality", "multi-reference"],
    features: ["reference-image"],
    aspectRatios: FLUX_RATIOS,
    resolutions: ["0.5 MP", "1 MP", "2 MP", "4 MP"],
    pricing: [
      { identifier: "flux-2-max",            credits: 70 },  // 2MP 0ref (default)
      { identifier: "flux-2-max:0.5MP:0ref", credits: 18 },  // min
      { identifier: "flux-2-max:4MP:8ref",   credits: 620 }, // max
    ],
  },
  // A catalog entry so a deployment's model restriction can name it (decided
  // 2026-11-12): before it, `models.allow` could not withhold it while the
  // Modify Image node and /v1/image-to-image kept running it. It repaints the
  // mask's white area of the image it is given, and its result is that image's
  // size, so it takes no aspect ratio, size or quality: none is listed, and a
  // value a request carries for one is dropped with an adjustment (as for
  // Ideogram Edit). It never read one, so what it is sent is unchanged
  // (backend flux-fill-requests-parity.test.ts). One input image, no
  // reference images: no "reference-image" feature.
  "flux-fill": {
    id: "flux-fill",
    kind: "image",
    modes: ["edit"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "FLUX Fill Pro",
    series: "Flux",
    description: "Masked inpainting from BFL via Replicate: repaints the mask's white area; the result keeps the image's size.",
    useCases: ["edit", "inpaint"],
    features: ["mask"],
    pricing: [{ identifier: "flux-fill", credits: 30 }],
  },
  // A trained character's model (decided 2026-11-12): FLUX.1 [dev] with the
  // character's own LoRA, which a Generate Image run switches to when the one
  // character it names has a succeeded trained model. Never picked
  // (`pickerHidden`): listed here so a deployment's restriction can name it.
  // Where a deployment withholds it, a run does not switch and uses the
  // character's reference pictures, as for a character with no trained model.
  // Its levers are not listed: nothing snaps a request against this entry.
  "flux-lora-character": {
    id: "flux-lora-character",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Black Forest Labs",
    maker: "black-forest-labs",
    label: "Trained character (FLUX LoRA)",
    series: "Flux",
    description: "A trained character's own model (FLUX.1 [dev] with its LoRA), run when a prompt names that one character.",
    useCases: ["character"],
    pricing: [{ identifier: "flux-lora-character", credits: 20 }],
    pickerHidden: true,
  },

  // ── OpenAI (GPT Image) ──
  "gpt-image": {
    id: "gpt-image",
    kind: "image",
    modes: ["t2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 1.5",
    series: "GPT Image",
    description: "Best for text rendering, typography, logos, and graphic design. Limited aspect ratios.",
    useCases: ["typography", "logo", "graphic-design", "text-heavy"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_RATIOS,
    qualities: ["medium", "high"],
    pricing: [
      { identifier: "gpt-image", credits: 10, note: "medium default" },
      { identifier: "gpt-image:high", credits: 60, note: "high quality" },
    ],
    valueLabels: { "3:2": "3:2 (Landscape)", "2:3": "2:3 (Portrait)" },
    mcpHidden: true,
  },
  "gpt-image-i2i": {
    id: "gpt-image-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 1.5 (I2I)",
    series: "GPT Image",
    description: "Image-to-image with GPT Image 1.5. Good text-aware edits.",
    useCases: ["edit", "typography", "remix"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_RATIOS,
    qualities: ["medium", "high"],
    pricing: [
      { identifier: "gpt-image-i2i", credits: 10, note: "medium default" },
      { identifier: "gpt-image-i2i:high", credits: 60, note: "high quality" },
    ],
    valueLabels: { "3:2": "3:2 (Landscape)", "2:3": "2:3 (Portrait)" },
    mcpHidden: true,
  },
  "gpt-image-2": {
    id: "gpt-image-2",
    kind: "image",
    modes: ["t2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2",
    series: "GPT Image",
    description: "Next-gen GPT Image — broader aspect ratios, resolution-based pricing (1K/2K/4K).",
    useCases: ["typography", "high-res", "general"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_2_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    // A run that names no size is sent at 1K (its provider config's `resolution: "1K"`), at the bare id's price.
    defaultResolution: "1K",
    pricing: [
      { identifier: "gpt-image-2", credits: 15, note: "1K default" },
      { identifier: "gpt-image-2:2K", credits: 25, note: "2K" },
      { identifier: "gpt-image-2:4K", credits: 40, note: "4K" },
    ],
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
    featured: true,
  },
  "gpt-image-2-i2i": {
    id: "gpt-image-2-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2 (I2I)",
    series: "GPT Image",
    description: "Image-to-image with GPT Image 2.",
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
    useCases: ["edit", "high-res"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_2_RATIOS,
    // "auto" with a photo is the nearest of the provider's fifteen ratios that
    // renders at the size asked; the menus keep the six above.
    autoAspectFromSourceImage: true,
    autoAspectRatios: GPT_IMAGE_2_EDIT_AUTO_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    // A run that names no size is sent at 1K (its provider config's `resolution: "1K"`), at the bare id's price.
    defaultResolution: "1K",
    pricing: [
      { identifier: "gpt-image-2-i2i", credits: 15, note: "1K default" },
      { identifier: "gpt-image-2-i2i:2K", credits: 25, note: "2K" },
      { identifier: "gpt-image-2-i2i:4K", credits: 40, note: "4K" },
    ],
  },

  "gpt-image-2-5-flare": {
    id: "gpt-image-2-5-flare",
    kind: "image",
    modes: ["t2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2.5 Flare",
    series: "GPT Image",
    description: "Fast everyday GPT Image 2.5 - higher quality than GPT Image 2 at about half the latency. The default of the pair: social and creator content, campaign variants, thumbnails, rapid iteration, high-volume work.",
    useCases: ["typography", "high-res", "general", "draft"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_2_5_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    // A run that names no size is sent at 1K (its provider config's `resolution: "1K"`), at the bare id's price.
    defaultResolution: "1K",
    resolutionsByAspectRatio: GPT_IMAGE_2_5_RESOLUTIONS_BY_RATIO,
    backgrounds: GPT_IMAGE_BACKGROUNDS,
    transparentResolution: "1K",
    backgroundOnlyAtTransparentResolution: true,
    pricing: [
      { identifier: "gpt-image-2-5-flare", credits: 15, note: "1K default" },
      { identifier: "gpt-image-2-5-flare:2K", credits: 25, note: "2K" },
      { identifier: "gpt-image-2-5-flare:4K", credits: 40, note: "4K" },
    ],
    valueLabels: {
      "3:2": "3:2 (Landscape)", "2:3": "2:3 (Portrait)",
      "27:16": "27:16 (Ultra-wide)", "16:27": "16:27 (Ultra-tall)",
      "9:8": "9:8 (Near-square)", "8:9": "8:9 (Near-square)",
    },
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
  },
  "gpt-image-2-5-flare-i2i": {
    id: "gpt-image-2-5-flare-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2.5 Flare (I2I)",
    series: "GPT Image",
    description: "Fast GPT Image 2.5 edits (up to 16 source images) - the default when you are iterating rather than finishing.",
    useCases: ["edit", "high-res"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_2_5_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    // A run that names no size is sent at 1K (its provider config's `resolution: "1K"`), at the bare id's price.
    defaultResolution: "1K",
    resolutionsByAspectRatio: GPT_IMAGE_2_5_RESOLUTIONS_BY_RATIO,
    backgrounds: GPT_IMAGE_BACKGROUNDS,
    transparentResolution: "1K",
    backgroundOnlyAtTransparentResolution: true,
    pricing: [
      { identifier: "gpt-image-2-5-flare-i2i", credits: 15, note: "1K default" },
      { identifier: "gpt-image-2-5-flare-i2i:2K", credits: 25, note: "2K" },
      { identifier: "gpt-image-2-5-flare-i2i:4K", credits: 40, note: "4K" },
    ],
    valueLabels: {
      "3:2": "3:2 (Landscape)", "2:3": "2:3 (Portrait)",
      "27:16": "27:16 (Ultra-wide)", "16:27": "16:27 (Ultra-tall)",
      "9:8": "9:8 (Near-square)", "8:9": "8:9 (Near-square)",
    },
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
  },
  "gpt-image-2-5-sunburst": {
    id: "gpt-image-2-5-sunburst",
    kind: "image",
    modes: ["t2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2.5 Sunburst",
    series: "GPT Image",
    description: "Precision GPT Image 2.5 - trades generation time for tighter control and detail fidelity. Pick it for brand-sensitive and production work: packaging, diagrams, ecommerce retouching, polished campaign creative.",
    useCases: ["typography", "high-res", "general"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_2_5_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    // A run that names no size is sent at 1K (its provider config's `resolution: "1K"`), at the bare id's price.
    defaultResolution: "1K",
    resolutionsByAspectRatio: GPT_IMAGE_2_5_RESOLUTIONS_BY_RATIO,
    backgrounds: GPT_IMAGE_BACKGROUNDS,
    transparentResolution: "1K",
    backgroundOnlyAtTransparentResolution: true,
    pricing: [
      { identifier: "gpt-image-2-5-sunburst", credits: 15, note: "1K default" },
      { identifier: "gpt-image-2-5-sunburst:2K", credits: 25, note: "2K" },
      { identifier: "gpt-image-2-5-sunburst:4K", credits: 40, note: "4K" },
    ],
    valueLabels: {
      "3:2": "3:2 (Landscape)", "2:3": "2:3 (Portrait)",
      "27:16": "27:16 (Ultra-wide)", "16:27": "16:27 (Ultra-tall)",
      "9:8": "9:8 (Near-square)", "8:9": "8:9 (Near-square)",
    },
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
  },
  "gpt-image-2-5-sunburst-i2i": {
    id: "gpt-image-2-5-sunburst-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2.5 Sunburst (I2I)",
    series: "GPT Image",
    description: "Precision GPT Image 2.5 edits (up to 16 source images) - the most controlled edit in the GPT family, at the cost of a longer run.",
    useCases: ["edit", "high-res"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_2_5_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    // A run that names no size is sent at 1K (its provider config's `resolution: "1K"`), at the bare id's price.
    defaultResolution: "1K",
    resolutionsByAspectRatio: GPT_IMAGE_2_5_RESOLUTIONS_BY_RATIO,
    backgrounds: GPT_IMAGE_BACKGROUNDS,
    transparentResolution: "1K",
    backgroundOnlyAtTransparentResolution: true,
    pricing: [
      { identifier: "gpt-image-2-5-sunburst-i2i", credits: 15, note: "1K default" },
      { identifier: "gpt-image-2-5-sunburst-i2i:2K", credits: 25, note: "2K" },
      { identifier: "gpt-image-2-5-sunburst-i2i:4K", credits: 40, note: "4K" },
    ],
    valueLabels: {
      "3:2": "3:2 (Landscape)", "2:3": "2:3 (Portrait)",
      "27:16": "27:16 (Ultra-wide)", "16:27": "16:27 (Ultra-tall)",
      "9:8": "9:8 (Near-square)", "8:9": "8:9 (Near-square)",
    },
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
  },
  "gpt-image-2-6-flare": {
    id: "gpt-image-2-6-flare",
    kind: "image",
    modes: ["t2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2.6 Flare",
    series: "GPT Image",
    description: "Fast GPT Image 2.6 - pick it for speed: posters, product shots and quick iteration, with stronger layouts. Up to 4K, quality from low to max or auto (priced up to the max), a transparent background at 1K. Writes PNG, JPEG, WebP, an animated GIF or an SVG.",
    useCases: ["typography", "high-res", "general", "draft"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_2_6_RATIOS,
    autoAspectFromSourceImage: true,
    resolutions: ["1K", "2K", "4K"],
    qualities: ["auto", "low", "medium", "high", "xhigh", "max"],
    defaultQuality: "medium",
    backgrounds: GPT_IMAGE_BACKGROUNDS,
    transparentResolution: "1K",
    outputFormats: GPT_IMAGE_2_6_FORMATS,
    gifFrames: GPT_IMAGE_2_6_GIF_FRAMES,
    gifFrameDurationMs: GPT_IMAGE_2_6_GIF_FRAME_DURATION,
    svgLevels: GPT_IMAGE_2_6_SVG_LEVELS,
    pricing: [
      { identifier: "gpt-image-2-6-flare", credits: 20, note: "medium, 1K default" },
      { identifier: "gpt-image-2-6-flare:low:1K", credits: 12, note: "low, 1K" },
      { identifier: "gpt-image-2-6-flare:low:2K", credits: 23, note: "low, 2K" },
      { identifier: "gpt-image-2-6-flare:low:4K", credits: 38, note: "low, 4K" },
      { identifier: "gpt-image-2-6-flare:medium:1K", credits: 20, note: "medium, 1K" },
      { identifier: "gpt-image-2-6-flare:medium:2K", credits: 40, note: "medium, 2K" },
      { identifier: "gpt-image-2-6-flare:medium:4K", credits: 67, note: "medium, 4K" },
      { identifier: "gpt-image-2-6-flare:high:1K", credits: 24, note: "high, 1K" },
      { identifier: "gpt-image-2-6-flare:high:2K", credits: 49, note: "high, 2K" },
      { identifier: "gpt-image-2-6-flare:high:4K", credits: 81, note: "high, 4K" },
      { identifier: "gpt-image-2-6-flare:xhigh:1K", credits: 43, note: "extra high, 1K" },
      { identifier: "gpt-image-2-6-flare:xhigh:2K", credits: 86, note: "extra high, 2K" },
      { identifier: "gpt-image-2-6-flare:xhigh:4K", credits: 143, note: "extra high, 4K" },
      { identifier: "gpt-image-2-6-flare:max:1K", credits: 96, note: "max, 1K" },
      { identifier: "gpt-image-2-6-flare:max:2K", credits: 193, note: "max, 2K" },
      { identifier: "gpt-image-2-6-flare:max:4K", credits: 321, note: "max, 4K" },
      { identifier: "gpt-image-2-6-flare:auto:1K", credits: 96, note: "auto, 1K: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-flare:auto:2K", credits: 193, note: "auto, 2K: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-flare:auto:4K", credits: 321, note: "auto, 4K: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-flare:low:gif-2-8", credits: 8, note: "GIF, low, 2 to 8 frames" },
      { identifier: "gpt-image-2-6-flare:low:gif-9-12", credits: 17, note: "GIF, low, 9 to 12 frames" },
      { identifier: "gpt-image-2-6-flare:low:gif-13-16", credits: 23, note: "GIF, low, 13 to 16 frames" },
      { identifier: "gpt-image-2-6-flare:medium:gif-2-8", credits: 14, note: "GIF, medium, 2 to 8 frames" },
      { identifier: "gpt-image-2-6-flare:medium:gif-9-12", credits: 29, note: "GIF, medium, 9 to 12 frames" },
      { identifier: "gpt-image-2-6-flare:medium:gif-13-16", credits: 41, note: "GIF, medium, 13 to 16 frames" },
      { identifier: "gpt-image-2-6-flare:high:gif-2-8", credits: 17, note: "GIF, high, 2 to 8 frames" },
      { identifier: "gpt-image-2-6-flare:high:gif-9-12", credits: 35, note: "GIF, high, 9 to 12 frames" },
      { identifier: "gpt-image-2-6-flare:high:gif-13-16", credits: 49, note: "GIF, high, 13 to 16 frames" },
      { identifier: "gpt-image-2-6-flare:xhigh:gif-2-8", credits: 29, note: "GIF, extra high, 2 to 8 frames" },
      { identifier: "gpt-image-2-6-flare:xhigh:gif-9-12", credits: 61, note: "GIF, extra high, 9 to 12 frames" },
      { identifier: "gpt-image-2-6-flare:xhigh:gif-13-16", credits: 86, note: "GIF, extra high, 13 to 16 frames" },
      { identifier: "gpt-image-2-6-flare:max:gif-2-8", credits: 65, note: "GIF, max, 2 to 8 frames" },
      { identifier: "gpt-image-2-6-flare:max:gif-9-12", credits: 136, note: "GIF, max, 9 to 12 frames" },
      { identifier: "gpt-image-2-6-flare:max:gif-13-16", credits: 194, note: "GIF, max, 13 to 16 frames" },
      { identifier: "gpt-image-2-6-flare:auto:gif-2-8", credits: 65, note: "GIF, auto, 2 to 8 frames: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-flare:auto:gif-9-12", credits: 136, note: "GIF, auto, 9 to 12 frames: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-flare:auto:gif-13-16", credits: 194, note: "GIF, auto, 13 to 16 frames: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-flare:medium:1K:svg-standard", credits: 25, note: "SVG standard, medium, 1K" },
      { identifier: "gpt-image-2-6-flare:medium:2K:svg-standard", credits: 45, note: "SVG standard, medium, 2K" },
      { identifier: "gpt-image-2-6-flare:medium:4K:svg-standard", credits: 72, note: "SVG standard, medium, 4K" },
      { identifier: "gpt-image-2-6-flare:medium:1K:svg-detailed", credits: 64, note: "SVG detailed, medium, 1K" },
      { identifier: "gpt-image-2-6-flare:medium:2K:svg-detailed", credits: 84, note: "SVG detailed, medium, 2K" },
      { identifier: "gpt-image-2-6-flare:medium:4K:svg-detailed", credits: 111, note: "SVG detailed, medium, 4K" },
      { identifier: "gpt-image-2-6-flare:medium:1K:svg-max", credits: 81, note: "SVG max, medium, 1K" },
      { identifier: "gpt-image-2-6-flare:medium:2K:svg-max", credits: 101, note: "SVG max, medium, 2K" },
      { identifier: "gpt-image-2-6-flare:medium:4K:svg-max", credits: 128, note: "SVG max, medium, 4K" },
    ],
    valueLabels: GPT_IMAGE_2_6_VALUE_LABELS,
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
  },
  "gpt-image-2-6-flare-i2i": {
    id: "gpt-image-2-6-flare-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2.6 Flare (I2I)",
    series: "GPT Image",
    description: "Fast GPT Image 2.6 edits - up to 16 input images, priced per image. Writes PNG, JPEG, WebP, an animated GIF or an SVG. Takes an inpainting mask (PNG, JPEG or WebP; the rest of the picture is kept as it was). Pick it while iterating.",
    useCases: ["edit", "inpaint", "high-res"],
    features: ["reference-image", "mask"],
    aspectRatios: GPT_IMAGE_2_6_RATIOS,
    autoAspectFromSourceImage: true,
    outputSizes: GPT_IMAGE_2_6_OUTPUT_SIZES,
    maskEditMatchesSource: true,
    resolutions: ["1K", "2K", "4K"],
    qualities: ["auto", "low", "medium", "high", "xhigh", "max"],
    defaultQuality: "medium",
    backgrounds: GPT_IMAGE_BACKGROUNDS,
    transparentResolution: "1K",
    outputFormats: GPT_IMAGE_2_6_FORMATS,
    gifFrames: GPT_IMAGE_2_6_GIF_FRAMES,
    gifFrameDurationMs: GPT_IMAGE_2_6_GIF_FRAME_DURATION,
    svgLevels: GPT_IMAGE_2_6_SVG_LEVELS,
    pricing: [
      { identifier: "gpt-image-2-6-flare-i2i", credits: 20, note: "medium, 1K default" },
      { identifier: "gpt-image-2-6-flare-i2i:low:1K:1ref", credits: 17, note: "low, 1K, one input image (the least)" },
      { identifier: "gpt-image-2-6-flare-i2i:medium:1K:1ref", credits: 26, note: "medium, 1K, one input image" },
      { identifier: "gpt-image-2-6-flare-i2i:high:4K:16ref", credits: 169, note: "high, 4K, sixteen input images" },
      { identifier: "gpt-image-2-6-flare-i2i:max:4K:16ref", credits: 409, note: "max, 4K, sixteen input images (the most)" },
      { identifier: "gpt-image-2-6-flare-i2i:auto:1K:1ref", credits: 101, note: "auto, 1K, one input image: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-flare-i2i:medium:gif-9-12:1ref", credits: 34, note: "GIF, medium, 9 to 12 frames, one input image" },
      { identifier: "gpt-image-2-6-flare-i2i:medium:1K:svg-standard:1ref", credits: 31, note: "SVG standard, medium, 1K, one input image" },
    ],
    valueLabels: GPT_IMAGE_2_6_VALUE_LABELS,
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
  },
  "gpt-image-2-6-sunburst": {
    id: "gpt-image-2-6-sunburst",
    kind: "image",
    modes: ["t2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2.6 Sunburst",
    series: "GPT Image",
    description: "Precision GPT Image 2.6 - pick it when every detail counts: the strongest consistency across edits and the finest detail. Up to 4K, quality from low to max or auto (priced up to the max), a transparent background at 1K. Writes PNG, JPEG, WebP, an animated GIF or an SVG.",
    useCases: ["typography", "high-res", "general"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_2_6_RATIOS,
    autoAspectFromSourceImage: true,
    resolutions: ["1K", "2K", "4K"],
    qualities: ["auto", "low", "medium", "high", "xhigh", "max"],
    defaultQuality: "medium",
    backgrounds: GPT_IMAGE_BACKGROUNDS,
    transparentResolution: "1K",
    outputFormats: GPT_IMAGE_2_6_FORMATS,
    gifFrames: GPT_IMAGE_2_6_GIF_FRAMES,
    gifFrameDurationMs: GPT_IMAGE_2_6_GIF_FRAME_DURATION,
    svgLevels: GPT_IMAGE_2_6_SVG_LEVELS,
    pricing: [
      { identifier: "gpt-image-2-6-sunburst", credits: 20, note: "medium, 1K default" },
      { identifier: "gpt-image-2-6-sunburst:low:1K", credits: 12, note: "low, 1K" },
      { identifier: "gpt-image-2-6-sunburst:low:2K", credits: 23, note: "low, 2K" },
      { identifier: "gpt-image-2-6-sunburst:low:4K", credits: 38, note: "low, 4K" },
      { identifier: "gpt-image-2-6-sunburst:medium:1K", credits: 20, note: "medium, 1K" },
      { identifier: "gpt-image-2-6-sunburst:medium:2K", credits: 40, note: "medium, 2K" },
      { identifier: "gpt-image-2-6-sunburst:medium:4K", credits: 67, note: "medium, 4K" },
      { identifier: "gpt-image-2-6-sunburst:high:1K", credits: 24, note: "high, 1K" },
      { identifier: "gpt-image-2-6-sunburst:high:2K", credits: 49, note: "high, 2K" },
      { identifier: "gpt-image-2-6-sunburst:high:4K", credits: 81, note: "high, 4K" },
      { identifier: "gpt-image-2-6-sunburst:xhigh:1K", credits: 43, note: "extra high, 1K" },
      { identifier: "gpt-image-2-6-sunburst:xhigh:2K", credits: 86, note: "extra high, 2K" },
      { identifier: "gpt-image-2-6-sunburst:xhigh:4K", credits: 143, note: "extra high, 4K" },
      { identifier: "gpt-image-2-6-sunburst:max:1K", credits: 96, note: "max, 1K" },
      { identifier: "gpt-image-2-6-sunburst:max:2K", credits: 193, note: "max, 2K" },
      { identifier: "gpt-image-2-6-sunburst:max:4K", credits: 321, note: "max, 4K" },
      { identifier: "gpt-image-2-6-sunburst:auto:1K", credits: 96, note: "auto, 1K: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-sunburst:auto:2K", credits: 193, note: "auto, 2K: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-sunburst:auto:4K", credits: 321, note: "auto, 4K: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-sunburst:low:gif-2-8", credits: 8, note: "GIF, low, 2 to 8 frames" },
      { identifier: "gpt-image-2-6-sunburst:low:gif-9-12", credits: 17, note: "GIF, low, 9 to 12 frames" },
      { identifier: "gpt-image-2-6-sunburst:low:gif-13-16", credits: 23, note: "GIF, low, 13 to 16 frames" },
      { identifier: "gpt-image-2-6-sunburst:medium:gif-2-8", credits: 14, note: "GIF, medium, 2 to 8 frames" },
      { identifier: "gpt-image-2-6-sunburst:medium:gif-9-12", credits: 29, note: "GIF, medium, 9 to 12 frames" },
      { identifier: "gpt-image-2-6-sunburst:medium:gif-13-16", credits: 41, note: "GIF, medium, 13 to 16 frames" },
      { identifier: "gpt-image-2-6-sunburst:high:gif-2-8", credits: 17, note: "GIF, high, 2 to 8 frames" },
      { identifier: "gpt-image-2-6-sunburst:high:gif-9-12", credits: 35, note: "GIF, high, 9 to 12 frames" },
      { identifier: "gpt-image-2-6-sunburst:high:gif-13-16", credits: 49, note: "GIF, high, 13 to 16 frames" },
      { identifier: "gpt-image-2-6-sunburst:xhigh:gif-2-8", credits: 29, note: "GIF, extra high, 2 to 8 frames" },
      { identifier: "gpt-image-2-6-sunburst:xhigh:gif-9-12", credits: 61, note: "GIF, extra high, 9 to 12 frames" },
      { identifier: "gpt-image-2-6-sunburst:xhigh:gif-13-16", credits: 86, note: "GIF, extra high, 13 to 16 frames" },
      { identifier: "gpt-image-2-6-sunburst:max:gif-2-8", credits: 65, note: "GIF, max, 2 to 8 frames" },
      { identifier: "gpt-image-2-6-sunburst:max:gif-9-12", credits: 136, note: "GIF, max, 9 to 12 frames" },
      { identifier: "gpt-image-2-6-sunburst:max:gif-13-16", credits: 194, note: "GIF, max, 13 to 16 frames" },
      { identifier: "gpt-image-2-6-sunburst:auto:gif-2-8", credits: 65, note: "GIF, auto, 2 to 8 frames: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-sunburst:auto:gif-9-12", credits: 136, note: "GIF, auto, 9 to 12 frames: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-sunburst:auto:gif-13-16", credits: 194, note: "GIF, auto, 13 to 16 frames: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-sunburst:medium:1K:svg-standard", credits: 25, note: "SVG standard, medium, 1K" },
      { identifier: "gpt-image-2-6-sunburst:medium:2K:svg-standard", credits: 45, note: "SVG standard, medium, 2K" },
      { identifier: "gpt-image-2-6-sunburst:medium:4K:svg-standard", credits: 72, note: "SVG standard, medium, 4K" },
      { identifier: "gpt-image-2-6-sunburst:medium:1K:svg-detailed", credits: 64, note: "SVG detailed, medium, 1K" },
      { identifier: "gpt-image-2-6-sunburst:medium:2K:svg-detailed", credits: 84, note: "SVG detailed, medium, 2K" },
      { identifier: "gpt-image-2-6-sunburst:medium:4K:svg-detailed", credits: 111, note: "SVG detailed, medium, 4K" },
      { identifier: "gpt-image-2-6-sunburst:medium:1K:svg-max", credits: 81, note: "SVG max, medium, 1K" },
      { identifier: "gpt-image-2-6-sunburst:medium:2K:svg-max", credits: 101, note: "SVG max, medium, 2K" },
      { identifier: "gpt-image-2-6-sunburst:medium:4K:svg-max", credits: 128, note: "SVG max, medium, 4K" },
    ],
    valueLabels: GPT_IMAGE_2_6_VALUE_LABELS,
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
  },
  "gpt-image-2-6-sunburst-i2i": {
    id: "gpt-image-2-6-sunburst-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2.6 Sunburst (I2I)",
    series: "GPT Image",
    description: "Precision GPT Image 2.6 edits - up to 16 input images, priced per image. Writes PNG, JPEG, WebP, an animated GIF or an SVG. Takes an inpainting mask (PNG, JPEG or WebP; the rest of the picture is kept as it was). Pick it for finished, detail-critical edits.",
    useCases: ["edit", "inpaint", "high-res"],
    features: ["reference-image", "mask"],
    aspectRatios: GPT_IMAGE_2_6_RATIOS,
    autoAspectFromSourceImage: true,
    outputSizes: GPT_IMAGE_2_6_OUTPUT_SIZES,
    maskEditMatchesSource: true,
    resolutions: ["1K", "2K", "4K"],
    qualities: ["auto", "low", "medium", "high", "xhigh", "max"],
    defaultQuality: "medium",
    backgrounds: GPT_IMAGE_BACKGROUNDS,
    transparentResolution: "1K",
    outputFormats: GPT_IMAGE_2_6_FORMATS,
    gifFrames: GPT_IMAGE_2_6_GIF_FRAMES,
    gifFrameDurationMs: GPT_IMAGE_2_6_GIF_FRAME_DURATION,
    svgLevels: GPT_IMAGE_2_6_SVG_LEVELS,
    pricing: [
      { identifier: "gpt-image-2-6-sunburst-i2i", credits: 20, note: "medium, 1K default" },
      { identifier: "gpt-image-2-6-sunburst-i2i:low:1K:1ref", credits: 17, note: "low, 1K, one input image (the least)" },
      { identifier: "gpt-image-2-6-sunburst-i2i:medium:1K:1ref", credits: 26, note: "medium, 1K, one input image" },
      { identifier: "gpt-image-2-6-sunburst-i2i:high:4K:16ref", credits: 169, note: "high, 4K, sixteen input images" },
      { identifier: "gpt-image-2-6-sunburst-i2i:max:4K:16ref", credits: 409, note: "max, 4K, sixteen input images (the most)" },
      { identifier: "gpt-image-2-6-sunburst-i2i:auto:1K:1ref", credits: 101, note: "auto, 1K, one input image: the most it can cost, settled on what it really cost" },
      { identifier: "gpt-image-2-6-sunburst-i2i:medium:gif-9-12:1ref", credits: 34, note: "GIF, medium, 9 to 12 frames, one input image" },
      { identifier: "gpt-image-2-6-sunburst-i2i:medium:1K:svg-standard:1ref", credits: 31, note: "SVG standard, medium, 1K, one input image" },
    ],
    valueLabels: GPT_IMAGE_2_6_VALUE_LABELS,
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
  },
  // Economy is withheld since 2026-11-09: KIE answers every Economy request with
  // an internal error, on its own playground too. Migration 611 switched the two
  // ids off (`model_pricing.is_enabled`), which hides them from every menu and
  // refuses a run. Turning the two rows on at /admin/models brings them back;
  // `docsHidden` keeps them out of the docs until it is removed here.
  "gpt-image-2-6-economy": {
    id: "gpt-image-2-6-economy",
    kind: "image",
    modes: ["t2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2.6 Economy",
    docsHidden: true,
    series: "GPT Image",
    description: "The same GPT Image 2.6 at a flat low price, 1K only - pick it for volume.",
    useCases: ["general", "draft"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_2_6_ECONOMY_RATIOS,
    autoAspectFromSourceImage: true,
    backgrounds: GPT_IMAGE_BACKGROUNDS,
    // A GIF is priced at the flat row for now: check its price on a real run
    // before Economy is switched back on (backend gpt-image-2-6-pricing.ts).
    outputFormats: ["png", "gif"],
    gifFrames: GPT_IMAGE_2_6_ECONOMY_GIF_FRAMES,
    gifFrameDurationMs: GPT_IMAGE_2_6_GIF_FRAME_DURATION,
    pricing: [{ identifier: "gpt-image-2-6-economy", credits: 13, note: "1K flat" }],
    valueLabels: GPT_IMAGE_2_6_VALUE_LABELS,
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
  },
  "gpt-image-2-6-economy-i2i": {
    id: "gpt-image-2-6-economy-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "GPT Image 2.6 Economy (I2I)",
    docsHidden: true,
    series: "GPT Image",
    description: "Flat-price GPT Image 2.6 edits, 1K only, up to 16 input images - pick it for volume.",
    useCases: ["edit", "draft"],
    features: ["reference-image"],
    aspectRatios: GPT_IMAGE_2_6_ECONOMY_RATIOS,
    autoAspectFromSourceImage: true,
    backgrounds: GPT_IMAGE_BACKGROUNDS,
    outputFormats: ["png"],
    pricing: [{ identifier: "gpt-image-2-6-economy-i2i", credits: 13, note: "1K flat" }],
    valueLabels: GPT_IMAGE_2_6_VALUE_LABELS,
    safetyFilter: { stochastic: true, fallback: "nano-banana-pro" },
  },

  // ── Ideogram ──
  // Ideogram models use a `rendering_speed` (TURBO / BALANCED / QUALITY)
  // dimension that's distinct from the `quality` lever — frontend exposes
  // it via a separate dropdown — so we don't model it under `qualities`.
  // The composite pricing identifiers (`ideogram-v3:TURBO`, etc.) capture
  // the per-tier credit cost without claiming Claude can pick it from
  // the MCP tool's `quality` enum.
  "ideogram-v3": {
    id: "ideogram-v3",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Ideogram",
    maker: "ideogram",
    label: "Ideogram V3",
    series: "Ideogram",
    description: "Strong typography and stylized illustration. Speed/quality tiered (TURBO/BALANCED/QUALITY).",
    useCases: ["typography", "illustration", "stylized"],
    aspectRatios: IDEOGRAM_RATIOS,
    pricing: [
      { identifier: "ideogram-v3", credits: 18, note: "BALANCED default" },
      { identifier: "ideogram-v3:TURBO", credits: 18, note: "fastest" },
      { identifier: "ideogram-v3:QUALITY", credits: 18, note: "best quality" },
    ],
  },
  "ideogram-edit": {
    id: "ideogram-edit",
    kind: "image",
    modes: ["edit"] as const,
    family: "Ideogram",
    maker: "ideogram",
    label: "Ideogram Edit",
    series: "Ideogram",
    description: "Inpainting / mask-based editing with Ideogram. Pair with a mask URL.",
    useCases: ["edit", "inpaint", "typography"],
    features: ["reference-image", "mask"],
    // No aspectRatios — Ideogram Edit takes output dimensions from the input
    // image + mask. Backend strips aspect_ratio for this provider.
    pricing: [
      { identifier: "ideogram-edit", credits: 45, note: "BALANCED default" },
      { identifier: "ideogram-edit:TURBO", credits: 30, note: "fastest" },
      { identifier: "ideogram-edit:QUALITY", credits: 60, note: "best quality" },
    ],
  },
  "ideogram-remix": {
    id: "ideogram-remix",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Ideogram",
    maker: "ideogram",
    label: "Ideogram Remix",
    series: "Ideogram",
    description: "Ideogram remix — character-aware restyling driven by reference images.",
    useCases: ["remix", "character", "stylized"],
    features: ["reference-image"],
    aspectRatios: IDEOGRAM_RATIOS,
    pricing: [
      { identifier: "ideogram-remix", credits: 45, note: "BALANCED default" },
      { identifier: "ideogram-remix:TURBO", credits: 30, note: "fastest" },
      { identifier: "ideogram-remix:QUALITY", credits: 60, note: "best quality" },
    ],
  },
  // ── Ideogram 4.6 Dev ──
  // A newer Ideogram model beside Ideogram V3 and the character models above,
  // none of which it replaces (KIE `ideogram/v4-6-dev-text-to-image` and
  // `ideogram/v4-6-dev-edit`, decided 2026-12-27). A prompt runs the
  // text-to-image id; with images the run moves to the edit id
  // (`T2I_TO_I2I_VARIANT`): the first image is the one edited, up to 4 more
  // are references. Priced by the size of the picture alone, the same on both
  // ids, 1K and 2K at one price and 4K above it: input images cost nothing
  // (`ideogram46DevCreditId`). The provider takes a pixel size; each ratio and
  // size here is one fixed size (`outputSizes`). The edit's "auto" is the
  // source image's own size, the only setting that keeps what was not asked to
  // change (`autoRendersSourceSize`). No mask, negative prompt, style or
  // several pictures per request; prompt expansion on text to image only.
  // See: docs.kie.ai/market/ideogram/v4-6-dev-text-to-image.md
  //      docs.kie.ai/market/ideogram/v4-6-dev-edit.md
  "ideogram-4-6-dev": {
    id: "ideogram-4-6-dev",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Ideogram",
    maker: "ideogram",
    label: "Ideogram 4.6 Dev",
    series: "Ideogram",
    description: "Ideogram 4.6 Dev - pictures built around words: posters, logos, labels and signs whose lettering is spelled and laid out as written. 1K, 2K (the default, the same price as 1K) or 4K, in nine shapes. Add images and it edits one from up to 4 references, at the same price.",
    useCases: ["typography", "poster", "logo", "illustration"],
    features: ["reference-image"],
    aspectRatios: IDEOGRAM_4_6_DEV_RATIOS,
    resolutions: IDEOGRAM_4_6_DEV_RESOLUTIONS,
    defaultResolution: IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION,
    outputSizes: IDEOGRAM_4_6_DEV_OUTPUT_SIZES,
    pricing: [
      { identifier: "ideogram-4-6-dev", credits: 13, note: "2K default" },
      { identifier: "ideogram-4-6-dev:1K", credits: 13, note: "1K, the same as 2K" },
      { identifier: "ideogram-4-6-dev:2K", credits: 13, note: "2K" },
      { identifier: "ideogram-4-6-dev:4K", credits: 25, note: "4K" },
    ],
  },
  "ideogram-4-6-dev-i2i": {
    id: "ideogram-4-6-dev-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Ideogram",
    maker: "ideogram",
    label: "Ideogram 4.6 Dev (I2I)",
    series: "Ideogram",
    description: "Ideogram 4.6 Dev edits - change the words or the scene of a picture and keep the rest: on auto the result is the source image's own size and what you did not ask to change stays as it was. Up to 4 reference images beside the source, none of them charged. 1K, 2K or 4K in nine shapes when a new shape is wanted.",
    useCases: ["edit", "typography", "multi-reference"],
    features: ["reference-image"],
    aspectRatios: IDEOGRAM_4_6_DEV_I2I_RATIOS,
    autoRendersSourceSize: {
      largeAbovePixels: IDEOGRAM_4_6_DEV_STANDARD_MAX_PIXELS,
      sideMultiple: IDEOGRAM_4_6_DEV_SIDE_MULTIPLE,
      large: IDEOGRAM_4_6_DEV_LARGE_RESOLUTION,
      standard: IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION,
    },
    resolutions: IDEOGRAM_4_6_DEV_RESOLUTIONS,
    defaultResolution: IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION,
    outputSizes: IDEOGRAM_4_6_DEV_OUTPUT_SIZES,
    pricing: [
      { identifier: "ideogram-4-6-dev-i2i", credits: 13, note: "2K default" },
      { identifier: "ideogram-4-6-dev-i2i:1K", credits: 13, note: "1K, the same as 2K" },
      { identifier: "ideogram-4-6-dev-i2i:2K", credits: 13, note: "2K" },
      { identifier: "ideogram-4-6-dev-i2i:4K", credits: 25, note: "4K" },
    ],
  },
  // `ideogram-reframe` was retired 2026-09-15 — KIE's `ideogram/v3-reframe`
  // fails every task upstream (#1331); see IDEOGRAM_PROVIDERS in model-constants.

  // ── Google Imagen ──
  "imagen4": {
    id: "imagen4",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Google",
    maker: "google",
    label: "Imagen 4",
    series: "Imagen",
    description: "Google's Imagen 4 — strong photographic quality and prompt fidelity.",
    useCases: ["photographic", "realistic"],
    aspectRatios: IMAGEN4_RATIOS,
    pricing: [{ identifier: "imagen4", credits: 20 }],
  },
  "imagen4-fast": {
    id: "imagen4-fast",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Google",
    maker: "google",
    label: "Imagen 4 Fast",
    series: "Imagen",
    description: "Cheaper / quicker Imagen 4 tier.",
    useCases: ["fast", "realistic", "general"],
    aspectRatios: IMAGEN4_RATIOS,
    pricing: [{ identifier: "imagen4-fast", credits: 10 }],
  },
  "imagen4-ultra": {
    id: "imagen4-ultra",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Google",
    maker: "google",
    label: "Imagen 4 Ultra",
    series: "Imagen",
    description: "Premium Imagen 4 — highest fidelity, slower / more credits.",
    useCases: ["premium", "photographic"],
    aspectRatios: IMAGEN4_RATIOS,
    pricing: [{ identifier: "imagen4-ultra", credits: 30 }],
  },

  // ── Bytedance Seedream ──
  "seedream": {
    id: "seedream",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedream 4.5",
    series: "Seedream",
    description: "Bytedance's Seedream 4.5 — precise control, high resolution at 4K via :high.",
    useCases: ["realistic", "high-res", "control"],
    features: ["reference-image"],
    aspectRatios: SEEDREAM_RATIOS,
    qualities: ["basic", "high"],
    pricing: [
      { identifier: "seedream", credits: 16, note: "basic / 2K default" },
      { identifier: "seedream:high", credits: 40, note: "high / 4K" },
    ],
    mcpHidden: true,
  },
  "seedream-edit": {
    id: "seedream-edit",
    kind: "image",
    modes: ["edit"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedream 4.5 Edit",
    series: "Seedream",
    description: "Image editing / transforms via Seedream 4.5.",
    useCases: ["edit", "transform"],
    features: ["reference-image"],
    aspectRatios: SEEDREAM_RATIOS,
    qualities: ["basic", "high"],
    pricing: [
      { identifier: "seedream-edit", credits: 16, note: "basic default" },
      { identifier: "seedream-edit:high", credits: 40, note: "high quality" },
    ],
    mcpHidden: true,
  },
  "seedream-5-lite": {
    id: "seedream-5-lite",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedream 5 Lite",
    series: "Seedream",
    description: "Newer Seedream 5 Lite — instruction-based generation, visual reasoning.",
    useCases: ["realistic", "instruction"],
    features: ["reference-image"],
    aspectRatios: SEEDREAM_RATIOS,
    qualities: ["basic", "high"],
    pricing: [
      { identifier: "seedream-5-lite", credits: 14, note: "basic default" },
      { identifier: "seedream-5-lite:high", credits: 50, note: "high quality" },
    ],
  },
  "seedream-5-lite-i2i": {
    id: "seedream-5-lite-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedream 5 Lite (I2I)",
    series: "Seedream",
    description: "Image-to-image with Seedream 5 Lite.",
    useCases: ["edit", "instruction"],
    features: ["reference-image"],
    aspectRatios: SEEDREAM_RATIOS,
    qualities: ["basic", "high"],
    pricing: [
      { identifier: "seedream-5-lite-i2i", credits: 14, note: "basic default" },
      { identifier: "seedream-5-lite-i2i:high", credits: 50, note: "high quality" },
    ],
  },
  "seedream-5-pro": {
    id: "seedream-5-pro",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedream 5 Pro",
    series: "Seedream",
    description: "Flagship Seedream 5 Pro — strongest instruction following and visual reasoning. Basic = 1K, high = 2K.",
    useCases: ["realistic", "instruction"],
    features: ["reference-image"],
    aspectRatios: SEEDREAM_RATIOS,
    qualities: ["basic", "high"],
    pricing: [
      { identifier: "seedream-5-pro", credits: 18, note: "basic / 1K default" },
      { identifier: "seedream-5-pro:high", credits: 60, note: "high / 2K" },
    ],
  },
  "seedream-5-pro-i2i": {
    id: "seedream-5-pro-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedream 5 Pro (I2I)",
    series: "Seedream",
    description: "Image-to-image with Seedream 5 Pro — multi-reference instruction edits. Basic = 1K, high = 2K.",
    useCases: ["edit", "instruction"],
    features: ["reference-image"],
    aspectRatios: SEEDREAM_RATIOS,
    qualities: ["basic", "high"],
    pricing: [
      { identifier: "seedream-5-pro-i2i", credits: 19, note: "basic / 1K default" },
      { identifier: "seedream-5-pro-i2i:high", credits: 60, note: "high / 2K" },
    ],
  },
  // Seedream 5 Flash — fast, low-cost Seedream 5. Its lever is KIE's `size`
  // (1K / 1.5K / 2K), NOT the siblings' `quality`: declared as `resolutions`
  // (the KIE config renames it to `size` on the wire). Flat price at every
  // offered size. 1.5K is not offered yet: no other image model or route enum
  // carries it, and its price has not been confirmed.
  // See: docs.kie.ai/market/seedream/5-flash-text-to-image.md
  "seedream-5-flash": {
    id: "seedream-5-flash",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedream 5 Flash",
    series: "Seedream",
    description: "Fast, low-cost Seedream 5 — quick generations at 1K or 2K, same price at either size.",
    useCases: ["realistic", "drafts", "iteration"],
    features: ["reference-image"],
    aspectRatios: SEEDREAM_RATIOS,
    resolutions: ["1K", "2K"],
    pricing: [{ identifier: "seedream-5-flash", credits: 10, note: "1K / 2K flat" }],
  },
  "seedream-5-flash-i2i": {
    id: "seedream-5-flash-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedream 5 Flash (I2I)",
    series: "Seedream",
    description: "Image-to-image with Seedream 5 Flash — fast edits from up to 10 input images at 1K or 2K, same price at either size.",
    useCases: ["edit", "iteration"],
    features: ["reference-image"],
    aspectRatios: SEEDREAM_RATIOS,
    resolutions: ["1K", "2K"],
    pricing: [{ identifier: "seedream-5-flash-i2i", credits: 10, note: "1K / 2K flat" }],
  },
  // Muse Image 2 — served only by a route (`routeOnly`, decided 2026-12-21):
  // the platform has no request of its own for it. 1K or 2K at one price,
  // eleven ratios, and up to 10 reference images at no extra charge. Its
  // image-to-image sibling edits a picture (Modify Image, Edit Image); the
  // route takes no "auto" ratio, so an edit with none is sent at the listed
  // ratio nearest its picture (`autoAspectFromSourceImage`; with no photo
  // size, the first listed).
  "muse-image-2": {
    id: "muse-image-2",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Meta",
    maker: "meta",
    label: "Muse Image 2",
    series: "Muse",
    description: "Meta Muse Image 2 — pictures at 1K or 2K, same price at either size, in eleven ratios, from text or up to 10 reference images at no extra cost.",
    useCases: ["realistic", "drafts", "iteration"],
    features: ["reference-image"],
    aspectRatios: MUSE_IMAGE_2_RATIOS,
    resolutions: ["1K", "2K"],
    noSeed: true,
    routeOnly: true,
    pricing: [{ identifier: "muse-image-2", credits: 2, note: "1K / 2K flat, references free" }],
  },
  "muse-image-2-i2i": {
    id: "muse-image-2-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Meta",
    maker: "meta",
    label: "Muse Image 2 (I2I)",
    series: "Muse",
    description: "Image-to-image with Muse Image 2 — edits from up to 10 input images at 1K or 2K, same price at either size.",
    useCases: ["edit", "iteration"],
    features: ["reference-image"],
    // No "auto" of its own: "auto" (and an unset ratio, `UNSET_RATIO_IS_AUTO_EDIT_MODELS`) runs at the
    // listed ratio nearest the source photo, as on every model without a native auto.
    aspectRatios: MUSE_IMAGE_2_RATIOS,
    resolutions: ["1K", "2K"],
    noSeed: true,
    routeOnly: true,
    pricing: [{ identifier: "muse-image-2-i2i", credits: 2, note: "1K / 2K flat, input images free" }],
  },
  // Seedream 5.5 — a different model from Seedream 5 Lite, Pro and Flash, priced
  // by its size (1K and 1.5K the same, 2K dearer, 3K dearer still) and, on an
  // edit, by each input image (the rows are `ee/billing/seedream-5-5-pricing.ts`).
  // 3K (decided 2026-12-19) is chosen only by name (`resolutionsByNameOnly`), and
  // the edit's own "auto" does not render at 3K (`nativeAutoAspect`).
  // See: docs.kie.ai/market/seedream/5-5-text-to-image.md
  //      docs.kie.ai/market/seedream/5-5-image-to-image.md
  "seedream-5-5": {
    id: "seedream-5-5",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedream 5.5",
    series: "Seedream",
    description: "Seedream 5.5 - more natural light, materials and skin, and dense small text that stays readable. A transparent background in one step, PNG or JPEG, at 1K, 1.5K, 2K (the default) or 3K; 1K and 1.5K cost the same.",
    useCases: ["realistic", "typography", "product", "transparent"],
    features: ["reference-image"],
    aspectRatios: SEEDREAM_RATIOS,
    strictAspectRatios: true,
    resolutions: SEEDREAM_5_5_RESOLUTIONS,
    defaultResolution: SEEDREAM_5_5_DEFAULT_RESOLUTION,
    resolutionsByNameOnly: SEEDREAM_5_5_BY_NAME_ONLY_RESOLUTIONS,
    backgrounds: SEEDREAM_5_5_BACKGROUNDS,
    outputFormats: SEEDREAM_5_5_FORMATS,
    pricing: [
      { identifier: "seedream-5-5", credits: 16, note: "2K default" },
      { identifier: "seedream-5-5:1K", credits: 9, note: "1K" },
      { identifier: "seedream-5-5:1.5K", credits: 9, note: "1.5K, the same as 1K" },
      { identifier: "seedream-5-5:2K", credits: 16, note: "2K" },
      { identifier: "seedream-5-5:3K", credits: 36, note: "3K" },
    ],
  },
  "seedream-5-5-i2i": {
    id: "seedream-5-5-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedream 5.5 (I2I)",
    series: "Seedream",
    description: "Seedream 5.5 edits - change what you ask, round after round, and the rest of the picture stays as it was. Up to 10 input images, priced per image; a transparent background, PNG or JPEG, at 1K, 1.5K, 2K (the default) or 3K.",
    useCases: ["edit", "iteration", "transparent"],
    features: ["reference-image"],
    aspectRatios: SEEDREAM_5_5_I2I_RATIOS,
    strictAspectRatios: true,
    // At 3K the provider refuses "auto" and no ratio: the photo's nearest ratio, else 1:1.
    nativeAutoAspect: { resolutions: SEEDREAM_5_5_NATIVE_AUTO_RESOLUTIONS, withoutPhoto: "1:1" },
    resolutions: SEEDREAM_5_5_RESOLUTIONS,
    defaultResolution: SEEDREAM_5_5_DEFAULT_RESOLUTION,
    resolutionsByNameOnly: SEEDREAM_5_5_BY_NAME_ONLY_RESOLUTIONS,
    backgrounds: SEEDREAM_5_5_BACKGROUNDS,
    outputFormats: SEEDREAM_5_5_FORMATS,
    pricing: [
      { identifier: "seedream-5-5-i2i", credits: 20, note: "2K, one input image (the default)" },
      { identifier: "seedream-5-5-i2i:1K:1ref", credits: 13, note: "1K, one input image (the least)" },
      { identifier: "seedream-5-5-i2i:1.5K:1ref", credits: 13, note: "1.5K, one input image" },
      { identifier: "seedream-5-5-i2i:2K:1ref", credits: 20, note: "2K, one input image" },
      { identifier: "seedream-5-5-i2i:3K:1ref", credits: 40, note: "3K, one input image" },
      { identifier: "seedream-5-5-i2i:1K:10ref", credits: 45, note: "1K, ten input images" },
      { identifier: "seedream-5-5-i2i:2K:10ref", credits: 52, note: "2K, ten input images" },
      { identifier: "seedream-5-5-i2i:3K:10ref", credits: 72, note: "3K, ten input images (the most)" },
    ],
  },

  // ── MiniMax H3 Image ──
  // MiniMax's H3 image model (KIE `minimax-h3/text-to-image` and
  // `minimax-h3/image-edit`). Not the H3 video model `minimax-h3`. A prompt
  // runs the text-to-image id; with reference images the run moves to the
  // edit id (`T2I_TO_I2I_VARIANT`). Priced by size, 1K and 2K the same, and an
  // edit by its reference images (`minimaxH3ImageCreditId`). "auto" is listed
  // LAST so a fallback that takes the first ratio lands on a real one: from a
  // prompt KIE's rewriter picks the ratio, in an edit it follows the first
  // reference image. KIE's prompt expansion is left on and its custom
  // width/height is not offered.
  // See: docs.kie.ai/market/minimax-h3/text-to-image.md
  //      docs.kie.ai/market/minimax-h3/image-edit.md
  "minimax-h3-image": {
    id: "minimax-h3-image",
    kind: "image",
    modes: ["t2i"] as const,
    family: "MiniMax",
    maker: "minimax",
    label: "MiniMax H3 Image",
    series: "MiniMax Image",
    description: "MiniMax H3 Image: detailed pictures up to about 16 MP at 4K, with readable text inside the picture. Ten shapes plus auto, the same price at 1K and 2K (2K by default), PNG or JPEG.",
    useCases: ["typography", "high-res", "general"],
    features: ["reference-image"],
    aspectRatios: MINIMAX_H3_IMAGE_RATIOS,
    resolutions: MINIMAX_H3_IMAGE_RESOLUTIONS,
    defaultResolution: MINIMAX_H3_IMAGE_DEFAULT_RESOLUTION,
    outputFormats: ["png", "jpeg"],
    pricing: [
      { identifier: "minimax-h3-image", credits: 5, note: "2K default" },
      { identifier: "minimax-h3-image:1K", credits: 5, note: "1K" },
      { identifier: "minimax-h3-image:2K", credits: 5, note: "2K" },
      { identifier: "minimax-h3-image:4K", credits: 14, note: "4K" },
    ],
  },
  "minimax-h3-image-i2i": {
    id: "minimax-h3-image-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "MiniMax",
    maker: "minimax",
    label: "MiniMax H3 Image (I2I)",
    series: "MiniMax Image",
    description: "MiniMax H3 Image edits: change or combine up to 16 reference images in one edit, with readable text, up to about 16 MP at 4K. Priced by size and by reference image; auto keeps the first image's shape.",
    useCases: ["edit", "typography", "multi-reference"],
    features: ["reference-image"],
    aspectRatios: MINIMAX_H3_IMAGE_RATIOS,
    resolutions: MINIMAX_H3_IMAGE_RESOLUTIONS,
    defaultResolution: MINIMAX_H3_IMAGE_DEFAULT_RESOLUTION,
    outputFormats: ["png", "jpeg"],
    pricing: [
      { identifier: "minimax-h3-image-i2i", credits: 6, note: "2K, one reference image" },
      { identifier: "minimax-h3-image-i2i:1K:1ref", credits: 6, note: "1K, one reference image (the least)" },
      { identifier: "minimax-h3-image-i2i:2K:1ref", credits: 6, note: "2K, one reference image" },
      { identifier: "minimax-h3-image-i2i:2K:4ref", credits: 10, note: "2K, four reference images" },
      { identifier: "minimax-h3-image-i2i:4K:1ref", credits: 15, note: "4K, one reference image" },
      { identifier: "minimax-h3-image-i2i:2K:16ref", credits: 25, note: "2K, sixteen reference images" },
      { identifier: "minimax-h3-image-i2i:4K:16ref", credits: 34, note: "4K, sixteen reference images (the most)" },
    ],
  },

  // ── Kling Image 4.0 ──
  // Kling's image model (KIE `kling-4-0/image`, one endpoint for both ids). A
  // prompt runs the text-to-image id; with input images the run moves to the
  // edit id (`T2I_TO_I2I_VARIANT`), priced per input item: a reference image or
  // a named subject (a wired character with 2 to 4 views). 2K, 4K or 8K, no
  // 1K; a set of 2 to 10 images from one task (`imageSet`). Not the Kling 4.0
  // video models (`kling-4*`). The rows are `ee/billing/kling-image-4-pricing.ts`.
  // See: docs.kie.ai/market/kling-4-0/image
  "kling-image-4": {
    id: "kling-image-4",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling Image 4.0",
    series: "Kling Image",
    description: "Kling Image 4.0: native 2K, 4K or 8K pictures, text in quotation marks drawn into the image, and coherent sets of 2 to 10 images from one prompt. Eight shapes plus auto.",
    useCases: ["high-res", "typography", "series", "general"],
    features: ["reference-image"],
    aspectRatios: KLING_IMAGE_4_ASPECT_RATIOS,
    resolutions: KLING_IMAGE_4_RESOLUTIONS,
    defaultResolution: KLING_IMAGE_4_DEFAULT_RESOLUTION,
    refusesImagesOverLimit: true,
    imageSet: { min: KLING_IMAGE_4_SET_MIN, max: KLING_IMAGE_4_SET_MAX },
    pricing: [
      { identifier: "kling-image-4", credits: 29, note: "2K default" },
      { identifier: "kling-image-4:2K", credits: 29, note: "2K" },
      { identifier: "kling-image-4:4K", credits: 43, note: "4K" },
      { identifier: "kling-image-4:8K", credits: 71, note: "8K" },
      { identifier: "kling-image-4:2K:x10", credits: 290, note: "a set of ten at 2K" },
    ],
  },
  "kling-image-4-i2i": {
    id: "kling-image-4-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling Image 4.0 (I2I)",
    series: "Kling Image",
    description: "Kling Image 4.0 with input images: up to 10 reference images and named subjects in all (a wired character with 2 to 4 views is one subject, called by name in the prompt), at 2K, 4K or 8K, one picture or a set of 2 to 10.",
    useCases: ["edit", "multi-reference", "character", "series", "high-res"],
    features: ["reference-image"],
    aspectRatios: KLING_IMAGE_4_ASPECT_RATIOS,
    resolutions: KLING_IMAGE_4_RESOLUTIONS,
    defaultResolution: KLING_IMAGE_4_DEFAULT_RESOLUTION,
    refusesImagesOverLimit: true,
    imageSet: { min: KLING_IMAGE_4_SET_MIN, max: KLING_IMAGE_4_SET_MAX },
    pricing: [
      { identifier: "kling-image-4-i2i", credits: 30, note: "2K, one input item" },
      { identifier: "kling-image-4-i2i:2K:1ref", credits: 30, note: "2K, one input item (the least)" },
      { identifier: "kling-image-4-i2i:4K:1ref", credits: 44, note: "4K, one input item" },
      { identifier: "kling-image-4-i2i:8K:1ref", credits: 72, note: "8K, one input item" },
      { identifier: "kling-image-4-i2i:2K:10ref", credits: 41, note: "2K, ten input items (the most)" },
      { identifier: "kling-image-4-i2i:8K:10ref", credits: 84, note: "8K, ten input items" },
    ],
  },

  // ── Alibaba Qwen ──
  "qwen": {
    id: "qwen",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Qwen",
    series: "Qwen",
    description: "Cheap, fast, decent quality. Native negative-prompt support.",
    useCases: ["fast", "cheap", "general"],
    features: ["reference-image"],
    aspectRatios: IDEOGRAM_RATIOS,
    pricing: [{ identifier: "qwen", credits: 10 }],
  },
  "qwen-i2i": {
    id: "qwen-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Qwen (I2I)",
    series: "Qwen",
    description: "Image-to-image with Qwen.",
    useCases: ["edit", "fast", "cheap"],
    features: ["reference-image"],
    aspectRatios: IDEOGRAM_RATIOS,
    pricing: [{ identifier: "qwen-i2i", credits: 10 }],
  },
  "qwen-edit": {
    id: "qwen-edit",
    kind: "image",
    modes: ["edit"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Qwen Edit",
    series: "Qwen",
    description: "Qwen image edit endpoint with native negative prompt.",
    useCases: ["edit", "cheap"],
    features: ["reference-image"],
    aspectRatios: IDEOGRAM_RATIOS,
    pricing: [{ identifier: "qwen-edit", credits: 13 }],
  },

  // ── Tongyi-MAI Z-Image ──
  "z-image": {
    id: "z-image",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Tongyi-MAI",
    maker: "alibaba",
    label: "Z-Image",
    series: "Z-Image",
    description: "Cheapest model in catalog. Fast, stylized output. Limited aspect ratios.",
    useCases: ["cheap", "fast", "stylized"],
    aspectRatios: Z_IMAGE_RATIOS,
    pricing: [{ identifier: "z-image", credits: 2 }],
    featured: true,
  },

  // ── xAI Grok ──
  "grok": {
    id: "grok",
    // Grok serves both t2i (image) and t2v (video) under the same id —
    // backend route resolves which by entry point. We classify the catalog
    // entry by primary kind (image) but list both modes so MCP filters and
    // frontend pickers find it under either context.
    kind: "image",
    modes: ["t2i", "t2v"] as const,
    family: "xAI",
    maker: "xai",
    label: "Grok Imagine",
    series: "Grok",
    description: "Expressive, high-contrast output. Supports both image and video.",
    useCases: ["stylized", "expressive", "general"],
    features: ["reference-image"],
    aspectRatios: GROK_RATIOS,
    pricing: [{ identifier: "grok", credits: 10 }],
  },
  "grok-i2i": {
    id: "grok-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "xAI",
    maker: "xai",
    label: "Grok Imagine (I2I)",
    series: "Grok",
    description: "Image-to-image with Grok.",
    useCases: ["edit", "stylized"],
    features: ["reference-image"],
    pricing: [{ identifier: "grok-i2i", credits: 10 }],
  },
  // `grok-upscale` was retired 2026-10-29 — it never upscaled an image: the
  // provider endpoint it was wired to upscales a Grok VIDEO task, and the
  // provider offers no Grok image upscale. See IMAGE_EDIT_PROVIDERS in
  // model-constants. No entry: a stored or sent id is refused by the route.
  // Grok Imagine Image 2.0 — t2i plus task-chained region editing. The edit
  // and segment-map endpoints take a PRIOR grok-2 generation's task id (the
  // job's `kieTaskId` output), not an image URL (see
  // TASK_CHAINED_EDIT_PROVIDERS in model-constants).
  "grok-2": {
    id: "grok-2",
    kind: "image",
    modes: ["t2i"] as const,
    family: "xAI",
    maker: "xai",
    label: "Grok Imagine 2",
    series: "Grok",
    description:
      "Grok Imagine Image 2.0 — expressive, high-contrast t2i. Generations chain into grok-2-segment (free named region masks) and grok-2-edit (region-targeted edits).",
    useCases: ["stylized", "expressive", "general"],
    // Refs auto-route to grok-2-i2i (segment-map → image-edit chain); ONE
    // reference (REF_IMAGE_MAX_LIMITS).
    features: ["reference-image"],
    aspectRatios: GROK_RATIOS,
    pricing: [{ identifier: "grok-2", credits: 10 }],
  },
  "grok-2-edit": {
    id: "grok-2-edit",
    kind: "image",
    modes: ["edit"] as const,
    family: "xAI",
    maker: "xai",
    label: "Grok Imagine 2 Edit",
    series: "Grok",
    description:
      "Prompt-edit a prior grok-2 generation by task id. Optional mask indexes (from grok-2-segment) restrict the edit to named regions.",
    useCases: ["edit", "region-edit"],
    pricing: [{ identifier: "grok-2-edit", credits: 10 }],
  },
  // Auto-selected when references are attached to grok-2 (T2I_TO_I2I_VARIANT):
  // the t2i endpoint takes no image, so the FREE segment-map mints a task id
  // from the reference URL and image-edit consumes it. Single reference.
  "grok-2-i2i": {
    id: "grok-2-i2i",
    kind: "image",
    modes: ["i2i"] as const,
    family: "xAI",
    maker: "xai",
    label: "Grok Imagine 2 (reference)",
    series: "Grok",
    description:
      "grok-2 guided by ONE reference image via the segment-map → image-edit chain — preserves the reference's composition while applying the prompt.",
    useCases: ["restyle", "edit", "reference"],
    features: ["reference-image"],
    pricing: [{ identifier: "grok-2-i2i", credits: 10 }],
  },
  "grok-2-segment": {
    id: "grok-2-segment",
    kind: "image",
    modes: ["edit"] as const,
    family: "xAI",
    maker: "xai",
    label: "Grok Imagine 2 Segment Map",
    series: "Grok",
    description:
      "FREE semantic segment map of a prior grok-2 generation — named region masks whose indexes feed grok-2-edit's region targeting.",
    useCases: ["segmentation", "region-edit"],
    pricing: [{ identifier: "grok-2-segment", credits: 0, note: "free" }],
  },

  // ── Utilities ──
  "recraft-remove-bg": {
    id: "recraft-remove-bg",
    kind: "image",
    modes: ["remove-bg"] as const,
    family: "Recraft",
    maker: "recraft",
    label: "Recraft Remove BG",
    series: "Recraft",
    description: "Remove image background. Cheap utility.",
    useCases: ["background-removal", "utility"],
    features: ["reference-image"],
    pricing: [{ identifier: "recraft-remove-bg", credits: 3 }],
  },
  "recraft-upscale": {
    id: "recraft-upscale",
    kind: "image",
    modes: ["upscale"] as const,
    family: "Recraft",
    maker: "recraft",
    label: "Recraft Crisp Upscale",
    series: "Recraft",
    description: "Light-weight image upscale (Recraft Crisp).",
    useCases: ["upscale", "utility"],
    features: ["reference-image"],
    pricing: [{ identifier: "recraft-upscale", credits: 2 }],
  },
  "topaz-image-upscale": {
    id: "topaz-image-upscale",
    kind: "image",
    modes: ["upscale"] as const,
    family: "Topaz",
    maker: "topaz-labs",
    label: "Topaz Image Upscale",
    series: "Topaz",
    description: "High-quality image upscale at 1x (enhance only), 2x or 4x. Best for production-ready output.",
    useCases: ["upscale", "high-res", "premium"],
    features: ["reference-image"],
    // No `resolutions`: the provider's only quality lever is `upscale_factor`
    // (1/2/4) — see resolveTopazUpscale. The 2K/4K/8K menu this used to
    // advertise had no provider parameter behind it.
    pricing: [
      { identifier: "topaz-image-upscale", credits: 25, note: "1x / 2x" },
      { identifier: "topaz-image-upscale:4K", credits: 50, note: "4x (legacy identifier)" },
    ],
  },
  "nodaro-image-upscale": {
    id: "nodaro-image-upscale",
    kind: "image",
    modes: ["upscale"] as const,
    family: "Nodaro Upscale",
    ownLabel: true,
    label: "Nodaro Image Upscale",
    series: "Nodaro Upscale",
    description: "Image upscale at 1x (enhance only), 2x, 4x or 8x. Restores detail and keeps lettering exactly as written; the output is the input times the factor, nothing cropped. Priced by the output's size.",
    useCases: ["upscale", "high-res", "typography", "utility"],
    features: ["reference-image"],
    // No `resolutions`: the one lever is the upscale factor (`NODARO_IMAGE_UPSCALE_FACTORS`).
    // The price follows the OUTPUT's total pixels (`@nodaro/render-rules`
    // nodaro-image-upscale-pricing.ts); the bare id is the hold when the image's size
    // cannot be read before the run, settled to the delivered output's tier.
    pricing: [
      { identifier: "nodaro-image-upscale:2K", credits: 4, note: "output up to 4,194,304 pixels (2048 × 2048)" },
      { identifier: "nodaro-image-upscale:4K", credits: 10, note: "output up to 16,777,216 pixels (4096 × 4096)" },
      { identifier: "nodaro-image-upscale:8K", credits: 30, note: "output up to 67,108,864 pixels (8192 × 8192)" },
      { identifier: "nodaro-image-upscale", credits: 30, note: "held when the image's size cannot be read before the run; the output's tier is charged" },
    ],
  },
  "nano-banana-3-upscale": {
    id: "nano-banana-3-upscale",
    kind: "image",
    modes: ["upscale"] as const,
    family: "Google",
    maker: "google",
    label: "Nano Banana 3 Upscale",
    series: "Nano Banana",
    description: "Upscales one PNG or JPEG to 2K, 4K or 8K while keeping its composition and aspect ratio. No prompt. Priced by the target size.",
    useCases: ["upscale", "high-res", "utility"],
    features: ["reference-image"],
    // Its one lever is the target size, sent as the provider's `resolution`
    // (docs.kie.ai/market/google/nano-banana-3-upscale): the Upscale Image
    // node's `targetResolution`, 2K by default (`nanoBanana3UpscaleResolution`).
    resolutions: ["2K", "4K", "8K"],
    // The same prices as Nano Banana 3's own rows at these sizes (decided 2026-12-19).
    pricing: [
      { identifier: "nano-banana-3-upscale", credits: 22, note: "2K default" },
      { identifier: "nano-banana-3-upscale:4K", credits: 31, note: "4K" },
      { identifier: "nano-banana-3-upscale:8K", credits: 61, note: "8K" },
    ],
  },
}

// =============================================================================
// VIDEO MODELS
// =============================================================================
const VIDEO_MODELS: Record<string, ModelCatalogEntry> = {
  // ── Hailuo / MiniMax ──
  "minimax": {
    id: "minimax",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "MiniMax",
    maker: "minimax",
    label: "Hailuo 02 I2V Pro",
    series: "Hailuo",
    description: "Hailuo 02 Pro — strong photoreal motion, fixed 6-second clips. Supports end frame.",
    useCases: ["realistic", "motion", "narrative"],
    features: ["end-frame"],
    durations: [6],
    defaultDuration: 6,
    pricing: [{ identifier: "minimax", credits: 150, note: "6s, 1080p" }],
  },
  // MiniMax H3 (KIE "minimax-h3") — t2v / i2v (first and/or last frame) /
  // reference-to-video (9 images / 3 videos ≤15s total / 3 audios ≤15s total;
  // audio refs require an image or video ref alongside). Two-rate resolution
  // lever (768P added 2026-08-03): 2K (KIE default) and 768P — billed on
  // output + input-video seconds at the SELECTED resolution's rate; input
  // images beyond the first 5 are charged too, reference audio free. Bare
  // duration composites are the 2K rate; 768P appends ":768p". Mirrors the
  // Seedance 2 multimodal surface.
  // docs.kie.ai/market/minimax-h3/{text,image,reference}-to-video.
  "minimax-h3": {
    id: "minimax-h3",
    unlistedResolutionRendersAs: "2K",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "MiniMax",
    maker: "minimax",
    label: "MiniMax H3",
    series: "Hailuo",
    description: "MiniMax H3 — premium multimodal tier: first/last frame + image/video/audio references, native audio, 2K (default) or 768P output, 4-15s per-second pricing.",
    useCases: ["premium", "narrative"],
    features: ["end-frame", "audio", "reference-image", "video-reference", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_SEEDANCE_2,
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 6,
    // First entry = default (the UI dropdown + fail-safe snap use opts[0], and
    // 2K is the KIE-side default). Uppercase values are the exact KIE wire enum.
    resolutions: ["2K", "768P"],
    valueLabels: { "2K": "2K (default)" },
    pricing: [
      { identifier: "minimax-h3", credits: 200, note: "default 6s @2K — see :Ns variants" },
      { identifier: "minimax-h3:4s", credits: 130, note: "4s @2K (min)" },
      { identifier: "minimax-h3:8s", credits: 260, note: "8s @2K" },
      { identifier: "minimax-h3:15s", credits: 490, note: "15s @2K (max)" },
      { identifier: "minimax-h3:4s:768p", credits: 80, note: "4s @768P (min)" },
      { identifier: "minimax-h3:8s:768p", credits: 160, note: "8s @768P" },
      { identifier: "minimax-h3:15s:768p", credits: 300, note: "15s @768P (max)" },
    ],
  },
  "hailuo-2.3-pro": {
    id: "hailuo-2.3-pro",
    kind: "video",
    modes: ["i2v"] as const,
    family: "MiniMax",
    maker: "minimax",
    valueLabels: { "1080P": "1080P (6s max)" },
    label: "Hailuo 2.3 Pro",
    series: "Hailuo",
    description: "Hailuo 2.3 Pro — newer Hailuo with 768P / 1080P resolutions.",
    useCases: ["realistic", "motion"],
    durations: [6, 10],
    defaultDuration: 6,
    resolutions: ["768P", "1080P"],
    longClipLimit: { maxSeconds: 6, resolutions: ["1080P"] },
    pricing: [
      { identifier: "hailuo-2.3-pro", credits: 120, note: "6s @768P (default)" },
      { identifier: "hailuo-2.3-pro:6s", credits: 120, note: "6s @768P" },
      { identifier: "hailuo-2.3-pro:10s", credits: 230, note: "10s @768P" },
      { identifier: "hailuo-2.3-pro:6s:1080p", credits: 200, note: "6s @1080P" },
    ],
  },
  "hailuo-2.3": {
    id: "hailuo-2.3",
    kind: "video",
    modes: ["i2v"] as const,
    family: "MiniMax",
    maker: "minimax",
    resolutions: ["768P", "1080P"],
    valueLabels: { "1080P": "1080P (6s max)" },
    label: "Hailuo 2.3 Standard",
    series: "Hailuo",
    description: "Cheaper Hailuo 2.3 tier — good baseline quality.",
    useCases: ["realistic", "cheap"],
    durations: [6, 10],
    defaultDuration: 6,
    longClipLimit: { maxSeconds: 6, resolutions: ["1080P"] },
    pricing: [
      { identifier: "hailuo-2.3", credits: 80, note: "6s @768P (default)" },
      { identifier: "hailuo-2.3:6s", credits: 80, note: "6s @768P" },
      { identifier: "hailuo-2.3:10s", credits: 130, note: "10s @768P" },
      { identifier: "hailuo-2.3:6s:1080p", credits: 130, note: "6s @1080P" },
    ],
  },
  "hailuo-standard": {
    id: "hailuo-standard",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "MiniMax",
    maker: "minimax",
    label: "Hailuo 02 Standard",
    series: "Hailuo",
    description: "Hailuo 02 Standard — economical option with end-frame support.",
    useCases: ["cheap", "motion"],
    features: ["end-frame"],
    durations: [6, 10],
    defaultDuration: 6,
    resolutions: ["512P", "768P"],
    pricing: [
      { identifier: "hailuo-standard", credits: 80, note: "6s @768P (default)" },
      { identifier: "hailuo-standard:6s", credits: 80, note: "6s @768P" },
      { identifier: "hailuo-standard:10s", credits: 130, note: "10s @768P" },
      { identifier: "hailuo-standard:6s:512p", credits: 30, note: "6s @512P, image-to-video only" },
      { identifier: "hailuo-standard:10s:512p", credits: 50, note: "10s @512P, image-to-video only" },
    ],
  },

  // ── Google VEO ──
  // `veo3` (VEO 3.1 Quality) and `veo3.1` (VEO 3.1 Fast) were retired by KIE
  // on 2026-12-09. No entries: a stored or sent id runs as VEO 3.1 Lite through
  // RETIRED_VIDEO_PROVIDERS (model-constants).
  "veo3_lite": {
    id: "veo3_lite",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Google",
    maker: "google",
    label: "VEO 3.1 Lite",
    series: "VEO",
    description: "VEO 3.1 Lite — most cost-effective VEO tier for high-volume generation. 4/6/8s with audio, supports first+last frame.",
    useCases: ["cinematic", "cheap", "high-volume"],
    features: ["end-frame", "audio", "reference-image", "reference-to-video"],
    durations: [4, 6, 8],
    defaultDuration: 8,
    referenceRunDurationSec: 8,
    referenceRunIgnoresLoneEndFrame: true,
    aspectRatios: VIDEO_RATIOS_HV,
    resolutions: ["720p", "1080p", "4k"],
    pricing: [
      { identifier: "veo3_lite", credits: 75, note: "4/6/8s with audio @ 720p (flat)" },
      { identifier: "veo3_lite:1080p", credits: 90, note: "4/6/8s with audio @ 1080p (flat)" },
      { identifier: "veo3_lite:4k", credits: 380, note: "4K (base 1080p → get-4k-video)" },
    ],
    featured: false,
  },
  "gemini-omni-video": {
    id: "gemini-omni-video",
    kind: "video",
    modes: ["i2v", "t2v"] as const,   // V2V is served via the i2v handle, not a catalog mode
    family: "Google",
    maker: "google",
    label: "Gemini Omni",
    series: "Gemini",
    description: "Google multimodal video with native audio; text/image-to-video + video-edit.",
    useCases: ["cinematic", "narrative"],
    features: ["audio", "reference-image", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_HV,
    resolutions: ["720p", "1080p", "4k"],
    durations: [4, 6, 8, 10],
    defaultDuration: 8,
    pricing: [
      { identifier: "gemini-omni-video", credits: 180, note: "default: 720p 8s" },
      { identifier: "gemini-omni-video:4", credits: 90, note: "720p 4s" },
      { identifier: "gemini-omni-video:6", credits: 140, note: "720p 6s" },
      { identifier: "gemini-omni-video:8", credits: 180, note: "720p 8s" },
      { identifier: "gemini-omni-video:10", credits: 230, note: "720p 10s" },
      { identifier: "gemini-omni-video:1080p:4", credits: 100, note: "1080p 4s" },
      { identifier: "gemini-omni-video:1080p:6", credits: 150, note: "1080p 6s" },
      { identifier: "gemini-omni-video:1080p:8", credits: 200, note: "1080p 8s" },
      { identifier: "gemini-omni-video:1080p:10", credits: 250, note: "1080p 10s" },
      { identifier: "gemini-omni-video:4k:4", credits: 220, note: "4K 4s" },
      { identifier: "gemini-omni-video:4k:6", credits: 330, note: "4K 6s" },
      { identifier: "gemini-omni-video:4k:8", credits: 440, note: "4K 8s" },
      { identifier: "gemini-omni-video:4k:10", credits: 550, note: "4K 10s" },
      { identifier: "gemini-omni-video:vref", credits: 230, note: "video-edit 720p, a 10s clip or one of unknown length — see :vref:Ns variants" },
      { identifier: "gemini-omni-video:vref:1s", credits: 30, note: "video-edit 720p, a 1s clip (min)" },
      { identifier: "gemini-omni-video:1080p:vref", credits: 250, note: "video-edit 1080p, a 10s clip or one of unknown length — see :vref:Ns variants" },
      { identifier: "gemini-omni-video:1080p:vref:1s", credits: 30, note: "video-edit 1080p, a 1s clip (min)" },
      { identifier: "gemini-omni-video:4k:vref", credits: 550, note: "video-edit 4K, a 10s clip or one of unknown length — see :vref:Ns variants" },
      { identifier: "gemini-omni-video:4k:vref:1s", credits: 60, note: "video-edit 4K, a 1s clip (min)" },
    ],
  },
  // Gemini Omni Flash 1.1 — the faster Omni SKU (KIE
  // `google/gemini-omni-flash-1-1`). Identical request surface to
  // gemini-omni-video, so every capability below is deliberate PARITY with the
  // sibling: same 4/6/8/10s ladder, same 720p/1080p + 4K bands, same
  // features (the KIE schema also exposes first/last frame, but the pro
  // sibling's frame path is unwired here too — no "end-frame" until it is).
  // Every price is the sibling's as well. 360p is on the KIE enum but NOT exposed.
  "gemini-omni-flash": {
    id: "gemini-omni-flash",
    kind: "video",
    modes: ["i2v", "t2v"] as const,   // V2V is served via the i2v handle, not a catalog mode
    family: "Google",
    maker: "google",
    label: "Gemini Omni Flash",
    series: "Gemini",
    description: "Google Gemini Omni Flash — faster Omni tier: multimodal video with native audio, text/image-to-video + video-edit.",
    useCases: ["cinematic", "fast"],
    features: ["audio", "reference-image", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_HV,
    resolutions: ["720p", "1080p", "4k"],
    durations: [4, 6, 8, 10],
    defaultDuration: 8,
    pricing: [
      { identifier: "gemini-omni-flash", credits: 180, note: "default: 720p 8s" },
      { identifier: "gemini-omni-flash:4", credits: 90, note: "720p 4s" },
      { identifier: "gemini-omni-flash:6", credits: 140, note: "720p 6s" },
      { identifier: "gemini-omni-flash:8", credits: 180, note: "720p 8s" },
      { identifier: "gemini-omni-flash:10", credits: 230, note: "720p 10s" },
      { identifier: "gemini-omni-flash:1080p:4", credits: 100, note: "1080p 4s" },
      { identifier: "gemini-omni-flash:1080p:6", credits: 150, note: "1080p 6s" },
      { identifier: "gemini-omni-flash:1080p:8", credits: 200, note: "1080p 8s" },
      { identifier: "gemini-omni-flash:1080p:10", credits: 250, note: "1080p 10s" },
      { identifier: "gemini-omni-flash:4k:4", credits: 220, note: "4K 4s" },
      { identifier: "gemini-omni-flash:4k:6", credits: 330, note: "4K 6s" },
      { identifier: "gemini-omni-flash:4k:8", credits: 440, note: "4K 8s" },
      { identifier: "gemini-omni-flash:4k:10", credits: 550, note: "4K 10s" },
      { identifier: "gemini-omni-flash:vref", credits: 230, note: "video-edit 720p, a 10s clip or one of unknown length — see :vref:Ns variants" },
      { identifier: "gemini-omni-flash:vref:1s", credits: 30, note: "video-edit 720p, a 1s clip (min)" },
      { identifier: "gemini-omni-flash:1080p:vref", credits: 250, note: "video-edit 1080p, a 10s clip or one of unknown length — see :vref:Ns variants" },
      { identifier: "gemini-omni-flash:1080p:vref:1s", credits: 30, note: "video-edit 1080p, a 1s clip (min)" },
      { identifier: "gemini-omni-flash:4k:vref", credits: 550, note: "video-edit 4K, a 10s clip or one of unknown length — see :vref:Ns variants" },
      { identifier: "gemini-omni-flash:4k:vref:1s", credits: 60, note: "video-edit 4K, a 1s clip (min)" },
    ],
  },
  "gemini-omni-flash-1-2": {
    id: "gemini-omni-flash-1-2",
    kind: "video",
    modes: ["i2v", "t2v"] as const,   // V2V is served via the i2v handle, not a catalog mode
    family: "Google",
    maker: "google",
    label: "Gemini Omni Flash 1.2",
    series: "Gemini",
    description: "Google Gemini Omni Flash 1.2 — 3–15s video with native sound, from 360p to 4K: from text, up to 6 reference images, exact first and last frames, or a video edit. Priced per second.",
    useCases: ["cinematic", "fast"],
    features: ["audio", "reference-image", "reference-to-video", "end-frame"],
    referenceSyntax: "image N",
    aspectRatios: ["16:9", "9:16", "auto"],
    resolutions: ["360p", "720p", "1080p", "4k"],
    defaultResolution: "720p",
    unlistedResolutionRendersAs: "720p",
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 8,
    pricing: [
      { identifier: "gemini-omni-flash-1-2", credits: 180, note: "default 8s 720p — see :Ns:res variants" },
      { identifier: "gemini-omni-flash-1-2:3s:360p", credits: 30, note: "3s 360p (min)" },
      { identifier: "gemini-omni-flash-1-2:8s:720p", credits: 180, note: "8s 720p (the default tier)" },
      { identifier: "gemini-omni-flash-1-2:8s:1080p", credits: 200, note: "8s 1080p" },
      { identifier: "gemini-omni-flash-1-2:8s:4k", credits: 440, note: "8s 4K" },
      { identifier: "gemini-omni-flash-1-2:15s:4k", credits: 830, note: "15s 4K (max)" },
    ],
  },

  // ── Kling ──
  "kling": {
    id: "kling",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 2.6",
    series: "Kling",
    description: "Kling 2.6 I2V — strong motion realism. 5s/10s, optional native audio.",
    useCases: ["realistic", "motion", "dance"],
    features: ["audio"],
    aspectRatios: VIDEO_RATIOS_HVS,
    durations: [5, 10],
    defaultDuration: 5,
    pricing: [
      { identifier: "kling", credits: 160, note: "5s no audio default" },
      { identifier: "kling:5s", credits: 160, note: "5s no audio" },
      { identifier: "kling:10s", credits: 320, note: "10s no audio" },
      { identifier: "kling:5s:audio", credits: 320, note: "5s with audio" },
      { identifier: "kling:10s:audio", credits: 630, note: "10s with audio" },
    ],
  },
  "kling-turbo": {
    id: "kling-turbo",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 2.5 Turbo Pro",
    series: "Kling",
    description: "Faster Kling with strong motion. Supports end frame.",
    useCases: ["fast", "motion"],
    features: ["end-frame"],
    durations: [5, 10],
    defaultDuration: 5,
    pricing: [
      { identifier: "kling-turbo", credits: 160, note: "5s default" },
      { identifier: "kling-turbo:5s", credits: 160 },
      { identifier: "kling-turbo:10s", credits: 320 },
    ],
  },
  "kling-3.0": {
    id: "kling-3.0",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 3.0",
    series: "Kling",
    description: "Premium Kling 3.0 — variable 3-15s duration, native audio, 720P/1080P.",
    useCases: ["premium", "narrative", "cinematic"],
    features: ["end-frame", "audio"],
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 5,
    resolutions: ["720P", "1080P"],
    pricing: [
      { identifier: "kling-3.0", credits: 380, note: "default 5s 1080p with audio — see :Ns:res and :Ns:res:audio variants for exact" },
      { identifier: "kling-3.0:5s:1080p:audio", credits: 380, note: "5s 1080p with audio (the default tier)" },
      { identifier: "kling-3.0:5s:1080p", credits: 260, note: "5s 1080p, no audio" },
      { identifier: "kling-3.0:5s:720p", credits: 190, note: "5s 720p, no audio" },
      { identifier: "kling-3.0:5s:720p:audio", credits: 290, note: "5s 720p with audio" },
      { identifier: "kling-3.0:5s:4k", credits: 950, note: "5s 4K (the same with or without audio)" },
      { identifier: "kling-3.0:3s:720p", credits: 120, note: "3s 720p, no audio (min)" },
      { identifier: "kling-3.0:15s:4k", credits: 2840, note: "15s 4K (max)" },
    ],
    featured: true,
  },
  "kling-master": {
    id: "kling-master",
    kind: "video",
    modes: ["i2v"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 2.1 Master",
    series: "Kling",
    description: "Master tier I2V — strong cinematic quality.",
    useCases: ["cinematic", "premium"],
    durations: [5, 10],
    defaultDuration: 5,
    pricing: [
      { identifier: "kling-master", credits: 400, note: "5s default" },
      { identifier: "kling-master:5s", credits: 400 },
      { identifier: "kling-master:10s", credits: 800 },
    ],
  },
  "kling-3-omni": {
    id: "kling-3-omni",
    kind: "video",
    modes: ["i2v"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 3 Omni",
    series: "Kling",
    description: "Kling 3 Omni — 3-15s, 720p/1080p, start and end frame or up to 7 reference images, native audio.",
    useCases: ["motion", "cinematic", "reference"],
    features: ["end-frame", "reference-image"],
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    aspectRatios: VIDEO_RATIOS_HVS,
    noSeed: true,  // no Kling 3 Omni schema has a `seed` (additionalProperties: false)
    pricing: [
      { identifier: "kling-3-omni", credits: 560, note: "default 5s 720p with audio — see :Ns:res and :Ns:res:audio variants for exact" },
      { identifier: "kling-3-omni:5s:720p:audio", credits: 560, note: "5s 720p with audio (the default tier)" },
      { identifier: "kling-3-omni:5s:720p", credits: 420, note: "5s 720p, no audio" },
      { identifier: "kling-3-omni:5s:1080p", credits: 560, note: "5s 1080p, no audio" },
      { identifier: "kling-3-omni:5s:1080p:audio", credits: 700, note: "5s 1080p with audio" },
      { identifier: "kling-3-omni:3s:720p", credits: 260, note: "3s 720p, no audio (min)" },
      { identifier: "kling-3-omni:15s:1080p:audio", credits: 2100, note: "15s 1080p with audio (max)" },
      { identifier: "kling-3-omni:frame-refs:5s:720p:audio", credits: 560, note: "5s 720p with audio, a start or end frame together with reference images — see :frame-refs:Ns:res and :frame-refs:Ns:res:audio variants for exact" },
      { identifier: "kling-3-omni:frame-refs:5s:720p", credits: 420, note: "5s 720p, no audio, a start or end frame together with reference images" },
      { identifier: "kling-3-omni:frame-refs:15s:1080p:audio", credits: 2100, note: "15s 1080p with audio, a start or end frame together with reference images (max)" },
    ],
  },
  // Kling 4.0 — two KIE endpoints, two ids (one per entry in the model list).
  // Reference: docs.kie.ai/market/kling/v4-reference-to-video — text plus up to
  // 10 reference images, 5 reference videos (2-30s each), 7 subjects and 3
  // voices (15 materials in all); with none it is plain text-to-video. A wired
  // start frame joins the reference images. Keyframes:
  // docs.kie.ai/market/kling/v4-keyframe-to-video — start frame, up to 8
  // in-between frames (the node's Image References, in order) and an end
  // frame; with no frame it is text-to-video. Both: 3-30s, 720p/1080p/4K (HDR
  // at 1080p and 4K, priced as an add-on on the output seconds), native
  // audio always on, no seed. Per-second billing; a reference-video run bills
  // its input seconds too (ee/billing/ref-video-billing.ts).
  "kling-4": {
    id: "kling-4",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 4.0",
    series: "Kling",
    description: "Kling 4.0 — up to 30s at up to 4K (HDR at 1080p and 4K) with native audio and lip-sync; reference images, videos, characters and voices, or plain text.",
    useCases: ["premium", "narrative", "cinematic", "reference"],
    // Reference VIDEOS are taken (VIDEO_REF_LIMITS_BY_PROVIDER `videos: 5`) but
    // `video-reference` is NOT declared: like wan-3, the generate-video-pro
    // extend chain (a continuation tail sent as a reference video) is unwired
    // for it, so the pro node offers it in keyframes mode only.
    features: ["audio", "reference-image", "reference-to-video", "character-subjects", "voice-references", "audio-soundtrack", "hdr"],
    aspectRatios: VIDEO_RATIOS_KLING_4_0,
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 5,
    resolutions: ["720p", "1080p", "4k"],
    unlistedResolutionRendersAs: "720p",
    hdr: KLING_4_HDR,
    noSeed: true,  // neither Kling 4.0 schema has a `seed` (additionalProperties: false)
    pricing: [
      { identifier: "kling-4", credits: 360, note: "default 5s 720p — see :Ns:res variants for exact" },
      { identifier: "kling-4:5s:720p", credits: 360, note: "5s 720p (the default tier)" },
      { identifier: "kling-4:5s:1080p", credits: 540, note: "5s 1080p" },
      { identifier: "kling-4:5s:4k", credits: 1240, note: "5s 4K" },
      { identifier: "kling-4:3s:720p", credits: 220, note: "3s 720p (min)" },
      { identifier: "kling-4:30s:4k", credits: 7430, note: "30s 4K (max)" },
      { identifier: "kling-4:8s:720p-ref", credits: 340, note: "per-second anchor with a reference video: billed × (output + max(output, input seconds)) ÷ 8" },
      { identifier: "kling-4:8s:4k-ref", credits: 1180, note: "4K per-second anchor with a reference video" },
      { identifier: "kling-4-hdr:5s:1080p", credits: 110, note: "HDR add-on, 5s at 1080p (on the output seconds, beside the clip's own price)" },
      { identifier: "kling-4-hdr:5s:4k", credits: 180, note: "HDR add-on, 5s at 4K" },
    ],
  },
  "kling-4-keyframes": {
    id: "kling-4-keyframes",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 4.0 Keyframes",
    series: "Kling",
    description: "Kling 4.0 Keyframes — start frame, up to 8 in-between frames and an end frame; up to 30s at up to 4K (HDR at 1080p and 4K) with native audio.",
    useCases: ["premium", "narrative", "keyframes"],
    // `reference-to-video`: in-between frames alone (no start frame) run —
    // KIE takes `keyframe_urls` without `first_frame_url`.
    features: ["end-frame", "audio", "reference-image", "reference-to-video", "keyframes", "hdr"],
    aspectRatios: VIDEO_RATIOS_KLING_4_0,
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 5,
    resolutions: ["720p", "1080p", "4k"],
    unlistedResolutionRendersAs: "720p",
    hdr: KLING_4_HDR,
    noSeed: true,
    pricing: [
      { identifier: "kling-4-keyframes", credits: 360, note: "default 5s 720p — see :Ns:res variants for exact" },
      { identifier: "kling-4-keyframes:5s:720p", credits: 360, note: "5s 720p (the default tier)" },
      { identifier: "kling-4-keyframes:5s:1080p", credits: 540, note: "5s 1080p" },
      { identifier: "kling-4-keyframes:5s:4k", credits: 1240, note: "5s 4K" },
      { identifier: "kling-4-keyframes:3s:720p", credits: 220, note: "3s 720p (min)" },
      { identifier: "kling-4-keyframes:30s:4k", credits: 7430, note: "30s 4K (max)" },
      { identifier: "kling-4-hdr:5s:1080p", credits: 110, note: "HDR add-on, 5s at 1080p (on the output seconds, beside the clip's own price)" },
      { identifier: "kling-4-hdr:5s:4k", credits: 180, note: "HDR add-on, 5s at 4K" },
    ],
  },
  "kling-4-5-preview": {
    id: "kling-4-5-preview",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 4.5 Preview",
    series: "Kling",
    description: "Generate 3–45 seconds with sound from text, a start frame (optionally with an end frame) or up to 9 reference pictures. A draft can be finalized once at 1080p where available.",
    useCases: ["narrative", "high-res", "reference"],
    // Reference pictures (decided 2026-12-27): up to 9 on the model's reference
    // request (docs.kie.ai/market/kling/v4-5-preview-reference-to-video), which
    // runs from them alone and takes no frame field: a wired start or end frame
    // joins the pictures after the caller's own and is named in the prompt.
    features: ["audio", "end-frame", "reference-image", "reference-to-video"],
    // A segment's start frame beside its cast pictures would ride as a reference picture.
    gvpExcluded: "Beside reference pictures its start frame is not exact (it guides the clip as a reference picture), and Generate Video Pro chains its segments on exact frames.",
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "auto"],
    durations: Array.from({ length: 43 }, (_, i) => i + 3),
    defaultDuration: 5,
    resolutions: ["480p", "1080p"],
    defaultResolution: "1080p",
    noSeed: true,
    pricing: [
      { identifier: "kling-4-5-preview", credits: 560, note: "5s 1080p" },
      { identifier: "kling-4-5-preview:4s:480p", credits: 120, note: "4s 480p" },
      { identifier: "kling-4-5-preview:45s:1080p", credits: 4980, note: "45s 1080p" },
    ],
  },
  "kling-4-5-preview-hd": {
    id: "kling-4-5-preview-hd",
    kind: "video",
    modes: ["video-upscale"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 4.5 Preview HD (from draft)",
    series: "Kling",
    description: "Render your Kling 4.5 Preview draft at 1080p once within seven days.",
    useCases: ["upscale", "high-res"],
    pricing: [{ identifier: "kling-4-5-preview-hd", credits: 560, note: "5s 1080p" }],
  },
  // Kling 4.0 Flash — ONE id over KIE's two Flash endpoints, picked by what is
  // wired (backend kie/kling4.ts): a start frame alone runs on
  // docs.kie.ai/market/kling/v4-flash-keyframe-to-video, where it is the exact
  // opening frame; everything else (text, reference images, videos,
  // characters, or a start frame beside any of them) runs on
  // docs.kie.ai/market/kling/v4-flash-reference-to-video, where a start frame
  // joins the reference images as on kling-4. Reference: up to 10 images, 5
  // videos (2-20s together) and 7 characters (15 in all). No standalone voices:
  // audio clip N becomes wired character N's voice when that character has 2-4
  // images (otherwise the clip is dropped). No end
  // frame, no 1080p, no seed. 3-20s, 720p, native audio always on. Per-second
  // billing; a reference-video run bills its input seconds too.
  "kling-4-flash": {
    id: "kling-4-flash",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 4.0 Flash",
    series: "Kling",
    description: "Kling 4.0 Flash — the faster, lower-cost Kling 4.0 at 720p, up to 20s with native audio; a start frame, reference images, videos and characters (each can carry a voice clip), or plain text.",
    useCases: ["fast", "cheap", "narrative", "reference"],
    // No `voices` array on Flash: a reference audio clip is a character's voice
    // (`voice-references` names that input "Voice Refs"). No `audio-soundtrack`
    // (the clips are voices, never a soundtrack), no `end-frame`, no
    // `video-reference` (the generate-video-pro extend chain is unwired, as on
    // kling-4).
    features: ["audio", "reference-image", "reference-to-video", "character-subjects", "voice-references"],
    aspectRatios: VIDEO_RATIOS_KLING_4,
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    defaultDuration: 5,
    resolutions: ["720p"],
    unlistedResolutionRendersAs: "720p",
    noSeed: true,  // neither Flash schema has a `seed` (additionalProperties: false)
    pricing: [
      { identifier: "kling-4-flash", credits: 220, note: "default 5s 720p — see :Ns:720p variants for exact" },
      { identifier: "kling-4-flash:5s:720p", credits: 220, note: "5s 720p (the default tier)" },
      { identifier: "kling-4-flash:3s:720p", credits: 130, note: "3s 720p (min)" },
      { identifier: "kling-4-flash:10s:720p", credits: 430, note: "10s 720p" },
      { identifier: "kling-4-flash:20s:720p", credits: 850, note: "20s 720p (max)" },
      { identifier: "kling-4-flash:8s:720p-ref", credits: 230, note: "per-second anchor with a reference video: billed × (output + max(output, input seconds)) ÷ 8" },
    ],
  },

  // ── xAI Grok video ──
  "grok-i2v": {
    id: "grok-i2v",
    kind: "video",
    modes: ["i2v"] as const,
    features: ["reference-image", "reference-to-video"],
    referenceSyntax: "@image(n)",
    family: "xAI",
    maker: "xai",
    label: "Grok Imagine (I2V)",
    series: "Grok",
    description: "Grok image-to-video — stylized motion. 6s or 10s.",
    useCases: ["stylized", "motion"],
    durations: [6, 10],
    defaultDuration: 6,
    resolutions: ["480p", "720p"],
    pricing: [
      { identifier: "grok-i2v", credits: 40, note: "default 6s 480p from an image — a run is priced by its length and size" },
      { identifier: "grok-i2v:6s:480p", credits: 40, note: "6s 480p (an image run's default size)" },
      { identifier: "grok-i2v:6s:720p", credits: 70, note: "6s 720p (a text run's default size)" },
      { identifier: "grok-i2v:6s:1080p", credits: 120, note: "6s 1080p (from text only)" },
      { identifier: "grok-i2v:10s:480p", credits: 60, note: "10s 480p" },
      { identifier: "grok-i2v:10s:720p", credits: 120, note: "10s 720p" },
      { identifier: "grok-i2v:10s:1080p", credits: 200, note: "10s 1080p (from text only)" },
    ],
  },
  // xAI Grok Imagine Video 1.5 — KIE image-to-video
  // (docs.kie.ai/market/grok-imagine/1-5-preview), built by the backend's
  // bespoke runner (kie/grok-video-15.ts). The start frame is the exact first
  // frame and an end frame the exact last frame; one picture wired as both is a
  // seamless loop (KIE `loop_url`). The Image References are up to 4
  // in-between frames (KIE `keyframes`), spread evenly over the clip at whole
  // seconds — frames only, never loose references, so `keyframes` is declared
  // (it also keeps the model out of generate-video-pro, whose segments would
  // send cast references as frames). modes:["i2v"] and no `reference-to-video`:
  // every run needs its start image, in-between frames included. It is also
  // surfaced in the text-to-video dropdown for the unified node, where the t2v
  // route returns a clean "requires an input image" 400. Per-second billing by
  // resolution, with no per-image part.
  "grok-imagine-video-1.5": {
    id: "grok-imagine-video-1.5",
    kind: "video",
    modes: ["i2v"] as const,
    features: ["end-frame", "reference-image", "keyframes"],
    family: "xAI",
    maker: "xai",
    label: "Grok Imagine Video 1.5",
    series: "Grok",
    description: "Grok Imagine Video 1.5 — 1–15s at 480p, 720p or 1080p, per-second pricing. An exact first and last frame (the same image as both makes a seamless loop) and up to 4 in-between frames. Requires an input image.",
    useCases: ["stylized", "motion"],
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
    durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 8,
    resolutions: ["480p", "720p", "1080p"],
    // normalizeGrokVideo15Resolution sends 480p for anything off the list.
    unlistedResolutionRendersAs: "480p",
    // KIE refuses 1080p beside anything but a lone start frame ("1080p is only
    // supported for text-to-video or a single image used as the first frame",
    // a staging run 2026-11-12): no end frame, loop or in-between frames.
    startFrameOnlyResolutions: ["1080p"],
    noSeed: true,  // the KIE schema has no `seed` (additionalProperties: false)
    pricing: [
      { identifier: "grok-imagine-video-1.5", credits: 50, note: "default 8s 480p — see :Ns:res variants" },
      { identifier: "grok-imagine-video-1.5:8s:480p", credits: 50, note: "8s 480p" },
      { identifier: "grok-imagine-video-1.5:8s:720p", credits: 90, note: "8s 720p" },
      { identifier: "grok-imagine-video-1.5:8s:1080p", credits: 160, note: "8s 1080p" },
      { identifier: "grok-imagine-video-1.5:15s:480p", credits: 90, note: "15s 480p (max)" },
      { identifier: "grok-imagine-video-1.5:15s:720p", credits: 170, note: "15s 720p (max)" },
      { identifier: "grok-imagine-video-1.5:15s:1080p", credits: 300, note: "15s 1080p (max)" },
    ],
  },

  // ── Bytedance Seedance ──
  // `seedance` (Seedance 1.5 Pro) was retired upstream 2026-10-25 — KIE answers
  // 410. No entry: a stored or sent "seedance" runs as Seedance 2 Mini through
  // RETIRED_VIDEO_PROVIDERS (model-constants).
  "seedance-2": {
    id: "seedance-2",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2",
    series: "Seedance",
    description: "Seedance 2 — premium tier with native audio. Per-second pricing by resolution.",
    useCases: ["premium", "narrative"],
    features: ["end-frame", "audio", "reference-image", "video-reference", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_SEEDANCE_2,
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 8,
    autoDuration: true,
    resolutions: ["480p", "720p", "1080p", "4k"],
    pricing: [
      { identifier: "seedance-2", credits: 820, note: "default 8s 720p — see :Ns:res variants for exact" },
      { identifier: "seedance-2:8s:480p", credits: 380, note: "8s 480p" },
      { identifier: "seedance-2:8s:720p", credits: 820, note: "8s 720p" },
      { identifier: "seedance-2:8s:1080p", credits: 2040, note: "8s 1080p" },
      { identifier: "seedance-2:8s:480p-ref", credits: 230, note: "8s 480p with reference" },
      { identifier: "seedance-2:8s:720p-ref", credits: 500, note: "8s 720p with reference" },
      { identifier: "seedance-2:8s:1080p-ref", credits: 1240, note: "8s 1080p with reference" },
      { identifier: "seedance-2:8s:4k", credits: 4160, note: "8s 4k" },
      { identifier: "seedance-2:8s:4k-ref", credits: 2560, note: "8s 4k with reference" },
    ],
  },
  "seedance-2-fast": {
    id: "seedance-2-fast",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2 Fast",
    series: "Seedance",
    description: "Cheaper / quicker Seedance 2 tier.",
    useCases: ["fast", "motion"],
    features: ["end-frame", "audio", "reference-image", "video-reference", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_SEEDANCE_2,
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 8,
    autoDuration: true,
    resolutions: ["480p", "720p"],
    pricing: [
      { identifier: "seedance-2-fast", credits: 500, note: "default 8s 720p — see :Ns:res variants for exact" },
      { identifier: "seedance-2-fast:8s:480p", credits: 240 },
      { identifier: "seedance-2-fast:8s:720p", credits: 500 },
      { identifier: "seedance-2-fast:8s:480p-ref", credits: 140 },
      { identifier: "seedance-2-fast:8s:720p-ref", credits: 300 },
    ],
  },
  "seedance-2-mini": {
    id: "seedance-2-mini",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2 Mini",
    series: "Seedance",
    description: "Budget Seedance 2 tier — 480p/720p only, per-second pricing by resolution.",
    useCases: ["fast", "motion"],
    features: ["end-frame", "audio", "reference-image", "video-reference", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_SEEDANCE_2,
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 8,
    autoDuration: true,
    resolutions: ["480p", "720p"],
    pricing: [
      { identifier: "seedance-2-mini", credits: 170, note: "default 8s 720p — see :Ns:res variants for exact" },
      { identifier: "seedance-2-mini:8s:480p", credits: 80 },
      { identifier: "seedance-2-mini:8s:720p", credits: 170 },
      { identifier: "seedance-2-mini:8s:480p-ref", credits: 50 },
      { identifier: "seedance-2-mini:8s:720p-ref", credits: 100 },
    ],
  },
  // Seedance 2.5 — the next Seedance generation, not a tier of the 2.0 ladder.
  // Two levers differ from every 2.0 SKU and drive its own entries throughout:
  // durations run to 30s (2.0 caps at 15s). 1080p arrived on KIE 2026-08-17;
  // native 4K on 2026-11-19 (probe-verified 2026-11-22: 3840x2160 HEVC Main
  // 10, BT.709 SDR — stored as the provider sent it, beside a preview copy).
  // Its own reference caps are also wider than the 2.0 family's (30 images /
  // 10 videos / 10 audio, SEEDANCE_2_5_REF_LIMITS in model-constants); the
  // widest any model takes are HappyWan's (VIDEO_REF_LIMITS_BY_PROVIDER).
  "seedance-2-5": {
    id: "seedance-2-5",
    kind: "video",
    // `v2v`: it edits a clip by instruction on the same route as the other edit
    // models (/v1/video-to-video, through its reference lane, in the clip's own
    // ratio and length). It still makes a clip from words or a picture.
    modes: ["i2v", "t2v", "v2v"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2.5",
    series: "Seedance",
    description: "Seedance 2.5 — up to 30s in one shot, native audio, wide multimodal references. 480p/720p/1080p, and native 4K (slower to render).",
    useCases: ["premium", "narrative", "long-form"],
    features: ["end-frame", "audio", "reference-image", "video-reference", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_SEEDANCE_2,
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 8,
    autoDuration: true,
    referenceTaskTypes: ["reference", "edit", "extend"],
    editSource: { minSec: SEEDANCE_EDIT_REF_VIDEO_SEC.min, maxSec: SEEDANCE_EDIT_REF_VIDEO_SEC.max },
    resolutions: ["480p", "720p", "1080p", "4k"],
    // KIE refuses a seed on Seedance 2.5 (422) — the provider config omits it.
    noSeed: true,
    pricing: [
      { identifier: "seedance-2-5", credits: 861, note: "default 8s 720p — see :Ns:res variants for exact" },
      { identifier: "seedance-2-5:8s:480p", credits: 381, note: "8s 480p" },
      { identifier: "seedance-2-5:8s:720p", credits: 861, note: "8s 720p" },
      { identifier: "seedance-2-5:8s:1080p", credits: 2116, note: "8s 1080p" },
      { identifier: "seedance-2-5:8s:480p-ref", credits: 340, note: "8s 480p with reference video" },
      { identifier: "seedance-2-5:8s:720p-ref", credits: 760, note: "8s 720p with reference video" },
      { identifier: "seedance-2-5:8s:1080p-ref", credits: 1900, note: "8s 1080p with reference video" },
      { identifier: "seedance-2-5:30s:480p", credits: 1440, note: "30s 480p (max)" },
      { identifier: "seedance-2-5:30s:720p", credits: 3207, note: "30s 720p (max)" },
      { identifier: "seedance-2-5:30s:1080p", credits: 7909, note: "30s 1080p (max)" },
      { identifier: "seedance-2-5:8s:4k", credits: 5020, note: "8s 4K" },
      { identifier: "seedance-2-5:8s:4k-ref", credits: 3100, note: "8s 4K with reference video" },
      { identifier: "seedance-2-5:30s:4k", credits: 18830, note: "30s 4K (max)" },
    ],
  },
  // Seedance 2.5 Flash — the fast tier of Seedance 2.5, listed beside it (no
  // default, preset or role moves to it). Its own facts, never the sibling's:
  // 480p/720p only (no 1080p), 10 images / 5 videos / 5 audio references
  // (SEEDANCE_2_5_FLASH_REF_LIMITS), WAV/MP3 reference audio only, a prompt plus
  // reference audio alone is a valid request, and no draft mode or HD finalize.
  "seedance-2-5-flash": {
    id: "seedance-2-5-flash",
    kind: "video",
    // `v2v`: it edits a clip by instruction through the same Seedance reference
    // lane as Seedance 2.5 (SEEDANCE_VIDEO_EDIT_PROVIDERS).
    modes: ["i2v", "t2v", "v2v"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2.5 Flash",
    series: "Seedance",
    description: "Seedance 2.5 Flash — the faster, lower-cost tier of Seedance 2.5: 4–30s with native sound at 480p or 720p, from text, a first frame or first and last frames, up to 10 image / 5 video / 5 audio references (audio alone works too), and video edits by instruction.",
    useCases: ["fast", "narrative", "long-form"],
    features: ["end-frame", "audio", "reference-image", "video-reference", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_SEEDANCE_2,
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 8,
    autoDuration: true,
    referenceTaskTypes: ["reference", "edit", "extend"],
    editSource: { minSec: SEEDANCE_EDIT_REF_VIDEO_SEC.min, maxSec: SEEDANCE_EDIT_REF_VIDEO_SEC.max },
    resolutions: ["480p", "720p"],
    // No seed in KIE's schema for Flash either — the provider config omits it.
    noSeed: true,
    pricing: [
      { identifier: "seedance-2-5-flash", credits: 820, note: "default 8s 720p — see :Ns:res variants for exact" },
      { identifier: "seedance-2-5-flash:8s:480p", credits: 370, note: "8s 480p" },
      { identifier: "seedance-2-5-flash:8s:720p", credits: 820, note: "8s 720p" },
      { identifier: "seedance-2-5-flash:8s:480p-ref", credits: 230, note: "8s 480p with reference video" },
      { identifier: "seedance-2-5-flash:8s:720p-ref", credits: 510, note: "8s 720p with reference video" },
      { identifier: "seedance-2-5-flash:30s:480p", credits: 1390, note: "30s 480p (max)" },
      { identifier: "seedance-2-5-flash:30s:720p", credits: 3080, note: "30s 720p (max)" },
    ],
  },

  // Seedance 2.6 and 2.6 Flash — served only by a route (`routeOnly`, decided
  // 2026-12-21): the platform has no request of its own for them, so they run
  // only where a deployment's route carries them, at the platform's price.
  // Listed beside 2.5 (no default, preset or role moves to them). From text,
  // a first frame, first and last frames, or mixed image / video / audio
  // references, 4–30 s with native sound. Neither generates at an Auto length
  // (no route takes a generation at Auto length, and a model served only by a
  // route has nothing to fall back to), and neither offers a draft, MOV output
  // or a seed. 2.6 renders 720p, 1080p and 4K, takes up to
  // 30 images / 10 videos / 10 audio clips, and neither edits nor extends a
  // clip. A run with a reference video is billed on its clips' seconds and its
  // own, never below 5/3 of its own (`REF_VIDEO_MIN_BILLED_OUTPUT`).
  "seedance-2-6": {
    id: "seedance-2-6",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2.6",
    series: "Seedance",
    description: "Seedance 2.6 — 4–30s in one shot with native sound at 720p, 1080p or 4K, from text, a first frame, first and last frames, or up to 30 image / 10 video / 10 audio references.",
    useCases: ["premium", "narrative", "long-form"],
    features: ["end-frame", "audio", "reference-image", "video-reference", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_SEEDANCE_2,
    // "Adaptive" only beside a frame; 16:9 with none (decided 2026-12-21).
    pictureOnlyAspectRatios: SEEDANCE_2_6_PICTURE_ONLY_RATIOS,
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 8,
    resolutions: ["720p", "1080p", "4k"],
    noSeed: true,
    // Served only by a route, which carries no Generate Video Pro segment (decided 2026-12-21).
    gvpExcluded: "It is served only by a route, which takes no Generate Video Pro segment.",
    routeOnly: true,
    pricing: [
      { identifier: "seedance-2-6", credits: 860, note: "default 8s 720p — see :Ns:res variants for exact" },
      { identifier: "seedance-2-6:4s:720p", credits: 430, note: "4s 720p" },
      { identifier: "seedance-2-6:8s:720p", credits: 860, note: "8s 720p" },
      { identifier: "seedance-2-6:30s:720p", credits: 3225, note: "30s 720p (max)" },
      { identifier: "seedance-2-6:8s:720p-ref", credits: 515, note: "8s 720p with reference video" },
      { identifier: "seedance-2-6:4s:1080p", credits: 1058, note: "4s 1080p" },
      { identifier: "seedance-2-6:8s:1080p", credits: 2116, note: "8s 1080p" },
      { identifier: "seedance-2-6:30s:1080p", credits: 7935, note: "30s 1080p (max)" },
      { identifier: "seedance-2-6:8s:1080p-ref", credits: 1273, note: "8s 1080p with reference video" },
      { identifier: "seedance-2-6:4s:4k", credits: 1718, note: "4s 4K" },
      { identifier: "seedance-2-6:8s:4k", credits: 3436, note: "8s 4K" },
      { identifier: "seedance-2-6:30s:4k", credits: 12885, note: "30s 4K (max)" },
      { identifier: "seedance-2-6:8s:4k-ref", credits: 2115, note: "8s 4K with reference video" },
    ],
  },
  // Seedance 2.6 Flash — the fast tier of 2.6, served only by a route like it:
  // 720p or 1080p, up to 10 images / 5 videos / 5 audio clips, and, unlike
  // 2.6, a clip edited by instruction (Video to Video, one clip of 4–30 s) and
  // a clip extended (its own Extend Video entry, `seedance-2-6-flash-extend`).
  "seedance-2-6-flash": {
    id: "seedance-2-6-flash",
    kind: "video",
    // `v2v`: it edits a clip by instruction through the Seedance reference
    // lane (SEEDANCE_VIDEO_EDIT_PROVIDERS), as Seedance 2.5 Flash does.
    modes: ["i2v", "t2v", "v2v"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2.6 Flash",
    series: "Seedance",
    description: "Seedance 2.6 Flash — the faster, lower-cost tier of Seedance 2.6: 4–30s with native sound at 720p or 1080p, from text, a first frame, first and last frames, or up to 10 image / 5 video / 5 audio references, and video edits by instruction.",
    useCases: ["fast", "narrative", "long-form"],
    features: ["end-frame", "audio", "reference-image", "video-reference", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_SEEDANCE_2,
    // "Adaptive" only beside a frame; 16:9 with none (decided 2026-12-21).
    pictureOnlyAspectRatios: SEEDANCE_2_6_PICTURE_ONLY_RATIOS,
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 8,
    // Auto is its edit's length, the clip's own (an edit runs at Auto, as every
    // Seedance edit does). A generation at Auto is never offered or run: no
    // route takes one (`offersAutoLengthGeneration`, @nodaro/render-rules).
    autoDuration: true,
    referenceTaskTypes: ["reference", "edit", "extend"],
    // Its edit edits ONE clip, the one sent (more are refused before anything is held).
    editSource: { minSec: SEEDANCE_EDIT_REF_VIDEO_SEC.min, maxSec: SEEDANCE_EDIT_REF_VIDEO_SEC.max, oneVideo: true },
    resolutions: ["720p", "1080p"],
    noSeed: true,
    // Served only by a route, which carries no Generate Video Pro segment (decided 2026-12-21).
    gvpExcluded: "It is served only by a route, which takes no Generate Video Pro segment.",
    routeOnly: true,
    pricing: [
      { identifier: "seedance-2-6-flash", credits: 278, note: "default 8s 720p — see :Ns:res variants for exact" },
      { identifier: "seedance-2-6-flash:4s:720p", credits: 139, note: "4s 720p" },
      { identifier: "seedance-2-6-flash:8s:720p", credits: 278, note: "8s 720p" },
      { identifier: "seedance-2-6-flash:30s:720p", credits: 1042, note: "30s 720p (max)" },
      { identifier: "seedance-2-6-flash:8s:720p-ref", credits: 166, note: "8s 720p with reference video" },
      { identifier: "seedance-2-6-flash:4s:1080p", credits: 280, note: "4s 1080p" },
      { identifier: "seedance-2-6-flash:8s:1080p", credits: 559, note: "8s 1080p" },
      { identifier: "seedance-2-6-flash:30s:1080p", credits: 2094, note: "30s 1080p (max)" },
      { identifier: "seedance-2-6-flash:8s:1080p-ref", credits: 333, note: "8s 1080p with reference video" },
    ],
  },

  // ── Wan ──
  // Wan 3.0 (standard + Prime) — a NEW generation, not a tier of the 2.x ladder.
  // One id per SKU serves BOTH modes (no t2v twin, no alias): first/last frame
  // OR an all-purpose reference mode (images/videos/audio, bound in the prompt
  // as Image1/Video1/Audio1 — no space, unlike Wan 2.x), native audio behind a
  // boolean `audio` lever, 2-30s at 480p/720p/1080p.
  // `video-reference` is deliberately NOT declared: KIE accepts reference videos,
  // but the extend chain is unwired and KIE caps input-video + output at 30s,
  // which the segment bounds cannot express. Precedent: gemini-omni-video carries
  // ref limits without the feature. The ref CAPS still live in
  // VIDEO_REF_LIMITS_BY_PROVIDER (model-constants).
  // `resolutions` is ascending (repo convention); the DEFAULT tier (720p) is
  // declared explicitly in PRICING_DEFAULT_RESOLUTION, never by array position.
  "wan-3": {
    id: "wan-3",
    unlistedResolutionRendersAs: "720p",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 3.0",
    series: "Wan",
    description: "Wan 3.0 — multimodal: first/last frame or image/video/audio references, native audio, 2-30s at 480p/720p/1080p.",
    useCases: ["motion", "narrative", "long-form"],
    features: ["end-frame", "audio", "reference-image", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_WAN_3,
    durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 5,
    resolutions: ["480p", "720p", "1080p"],
    pricing: [
      { identifier: "wan-3", credits: 171, note: "default 5s 720p — see :Ns:res variants for exact" },
      { identifier: "wan-3:5s:720p", credits: 171, note: "5s 720p (the default tier)" },
      { identifier: "wan-3:8s:480p", credits: 138, note: "8s 480p" },
      { identifier: "wan-3:8s:720p", credits: 275, note: "8s 720p" },
      { identifier: "wan-3:8s:1080p", credits: 550, note: "8s 1080p" },
      { identifier: "wan-3:30s:480p", credits: 515, note: "30s 480p (max)" },
      { identifier: "wan-3:30s:720p", credits: 1031, note: "30s 720p (max)" },
      { identifier: "wan-3:30s:1080p", credits: 2061, note: "30s 1080p (max)" },
    ],
  },
  "wan-3-prime": {
    id: "wan-3-prime",
    unlistedResolutionRendersAs: "720p",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 3.0 Prime",
    series: "Wan",
    description: "Wan 3.0 Prime — Alibaba's high-speed Wan 3.0 tier: same multimodal surface and 2-30s range, faster turnaround at a higher per-second rate.",
    useCases: ["fast", "motion", "narrative"],
    features: ["end-frame", "audio", "reference-image", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_WAN_3,
    durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 5,
    resolutions: ["480p", "720p", "1080p"],
    pricing: [
      { identifier: "wan-3-prime", credits: 320, note: "default 5s 720p — see :Ns:res variants for exact" },
      { identifier: "wan-3-prime:5s:720p", credits: 320, note: "5s 720p (the default tier)" },
      { identifier: "wan-3-prime:8s:480p", credits: 250, note: "8s 480p" },
      { identifier: "wan-3-prime:8s:720p", credits: 510, note: "8s 720p" },
      { identifier: "wan-3-prime:8s:1080p", credits: 1010, note: "8s 1080p" },
      { identifier: "wan-3-prime:30s:480p", credits: 920, note: "30s 480p (max)" },
      { identifier: "wan-3-prime:30s:720p", credits: 1890, note: "30s 720p (max)" },
      { identifier: "wan-3-prime:30s:1080p", credits: 3780, note: "30s 1080p (max)" },
    ],
  },
  // HappyWan (standard + Prime) — Alibaba's HappyWan video model, a different
  // model from Wan 3.0 (listed beside it; no default, preset or role moves to
  // it). One KIE id per SKU serves every mode it is offered in: text alone,
  // first frame, last frame or both, or reference images / videos / audio
  // (bound in the prompt as Image1 / Video1 / Audio1); frames and reference
  // lists are never combined. Native sound behind a boolean `audio` lever, no
  // seed, 2-45 s or a length the model picks (`autoDuration`: KIE `-1`), at
  // 480p/720p/1080p. KIE's edit task type is offered as a video edit
  // (decided 2026-12-09): `v2v` and `referenceTaskTypes: ["edit"]`, the edit
  // models' lane (SEEDANCE_VIDEO_EDIT_PROVIDERS): one source clip of 2-45 s
  // (`editSource`), the output in the clip's own shape and a length the model
  // picks. Only `edit` is listed: a run with references and nothing declared
  // still sends `reference` (providers/kie/wan-3.ts). Extend runs only through
  // Extend Video (`recipeTaskTypes` below), never as a generation task type.
  // A reference-video run also bills its clips' seconds (KIE): HappyWan at its
  // output rate (its own rows), Prime at an input rate of its own
  // (`happywan-prime-ref-video:<N>s:<res>`), see REF_VIDEO_INPUT_PRICE_HEAD.
  "happywan": {
    id: "happywan",
    unlistedResolutionRendersAs: "720p",
    kind: "video",
    // `v2v`: it edits a clip by instruction on the edit models' route
    // (/v1/video-to-video, through its reference lane, in the clip's own ratio
    // and a length the model picks). It still makes a clip from words, frames
    // or references.
    modes: ["i2v", "t2v", "v2v"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "HappyWan",
    series: "HappyWan",
    description: "HappyWan — multimodal: first and/or last frame or up to 50 image / 10 video / 10 audio references, native sound, 2-45s or a length the model picks, at 480p/720p/1080p; and video edits by instruction.",
    useCases: ["motion", "narrative", "long-form"],
    features: ["end-frame", "audio", "reference-image", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_HAPPYWAN,
    durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45],
    defaultDuration: 5,
    autoDuration: true,
    referenceTaskTypes: ["edit"],
    editSource: { minSec: 2, maxSec: 45, oneVideo: true },
    // Extend Video continues a clip on it (`happywan-extend`, `happywan-prime-extend`,
    // decided 2026-12-10): the declared `extend` only its recipe sends.
    recipeTaskTypes: ["extend"],
    resolutions: ["480p", "720p", "1080p"],
    // KIE's HappyWan schema has no seed — the provider config omits it.
    noSeed: true,
    pricing: [
      { identifier: "happywan", credits: 278, note: "default 5s 720p — see :Ns:res variants for exact" },
      { identifier: "happywan:5s:720p", credits: 278, note: "5s 720p (the default tier)" },
      { identifier: "happywan:5s:480p", credits: 133, note: "5s 480p" },
      { identifier: "happywan:5s:1080p", credits: 625, note: "5s 1080p" },
      { identifier: "happywan:45s:480p", credits: 1197, note: "45s 480p (max)" },
      { identifier: "happywan:45s:720p", credits: 2502, note: "45s 720p (max)" },
      { identifier: "happywan:45s:1080p", credits: 5625, note: "45s 1080p (max)" },
    ],
  },
  "happywan-prime": {
    id: "happywan-prime",
    unlistedResolutionRendersAs: "720p",
    kind: "video",
    // `v2v`: it edits a clip by instruction on the edit models' route
    // (/v1/video-to-video, through its reference lane, in the clip's own ratio
    // and a length the model picks). It still makes a clip from words, frames
    // or references.
    modes: ["i2v", "t2v", "v2v"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "HappyWan Prime",
    series: "HappyWan",
    description: "HappyWan Prime — the higher HappyWan tier: the same inputs, sound, 2-45s range and video edits at a higher per-second rate, plus 4K (with an HDR option and the UHD and DCI frames); reference videos are billed at a lower input rate.",
    useCases: ["motion", "narrative", "long-form"],
    features: ["end-frame", "audio", "reference-image", "reference-to-video", "hdr"],
    aspectRatios: VIDEO_RATIOS_HAPPYWAN_PRIME,
    limitedAspectRatios: HAPPYWAN_PRIME_LIMITED_RATIOS,
    valueLabels: { UHD: "UHD 16:9 (3840×2160)", DCI: "DCI 17:9 (4096×2160)" },
    durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45],
    defaultDuration: 5,
    autoDuration: true,
    referenceTaskTypes: ["edit"],
    editSource: { minSec: 2, maxSec: 45, oneVideo: true },
    // Extend Video continues a clip on it (`happywan-extend`, `happywan-prime-extend`,
    // decided 2026-12-10): the declared `extend` only its recipe sends.
    recipeTaskTypes: ["extend"],
    // 4K (decided 2026-12-19): 10-bit HEVC, kept as the original beside an SDR
    // preview; HDR (PQ) at 4K only. A Generate Video run and Extend Video's own
    // entry render it; an edit and a Generate Video Pro segment never do.
    resolutions: ["480p", "720p", "1080p", "4k"],
    generateOnlyResolutions: ["4k"],
    hdr: HAPPYWAN_PRIME_HDR,
    noSeed: true,
    pricing: [
      { identifier: "happywan-prime", credits: 518, note: "default 5s 720p — see :Ns:res variants for exact" },
      { identifier: "happywan-prime:5s:720p", credits: 518, note: "5s 720p (the default tier)" },
      { identifier: "happywan-prime:5s:480p", credits: 249, note: "5s 480p" },
      { identifier: "happywan-prime:5s:1080p", credits: 1165, note: "5s 1080p" },
      { identifier: "happywan-prime:45s:480p", credits: 2241, note: "45s 480p (max)" },
      { identifier: "happywan-prime:45s:720p", credits: 4662, note: "45s 720p (max)" },
      { identifier: "happywan-prime:45s:1080p", credits: 10485, note: "45s 1080p (max)" },
      { identifier: "happywan-prime-ref-video:5s:720p", credits: 311, note: "5s of reference video at 720p (the input rate, beside the output's own row)" },
      { identifier: "happywan-prime-ref-video:45s:1080p", credits: 6291, note: "45s of reference video at 1080p (max)" },
      { identifier: "happywan-prime:5s:4k", credits: 2122, note: "5s 4K" },
      { identifier: "happywan-prime:45s:4k", credits: 19098, note: "45s 4K (max)" },
      { identifier: "happywan-prime-hdr:5s:4k", credits: 333, note: "HDR add-on, 5s at 4K (on the output seconds, beside the clip's own price)" },
      { identifier: "happywan-prime-ref-video:5s:4k", credits: 1290, note: "5s of reference video at 4K" },
    ],
  },
  "wan-i2v": {
    id: "wan-i2v",
    kind: "video",
    modes: ["i2v"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 2.6 I2V",
    series: "Wan",
    description: "Wan 2.6 image-to-video — 5/10/15s at 720p/1080p.",
    useCases: ["motion", "narrative"],
    durations: [5, 10, 15],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    pricing: [
      { identifier: "wan-i2v", credits: 180, note: "5s 720p default" },
      { identifier: "wan-i2v:5s:720p", credits: 180, note: "5s 720p" },
      { identifier: "wan-i2v:10s:720p", credits: 350, note: "10s 720p" },
      { identifier: "wan-i2v:15s:720p", credits: 530, note: "15s 720p" },
      { identifier: "wan-i2v:5s:1080p", credits: 270, note: "5s 1080p" },
      { identifier: "wan-i2v:10s:1080p", credits: 530, note: "10s 1080p" },
      { identifier: "wan-i2v:15s:1080p", credits: 790, note: "15s 1080p" },
    ],
  },
  "wan-turbo": {
    id: "wan-turbo",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 2.2 Turbo",
    series: "Wan",
    description: "Cheap, fast Wan turbo — 5s. Serves both i2v and t2v under one id.",
    useCases: ["cheap", "fast"],
    aspectRatios: VIDEO_RATIOS_HVS,
    durations: [5],
    defaultDuration: 5,
    resolutions: ["480p", "720p"],
    // Different KIE endpoints (i2v vs t2v) → different costs under
    // composite ids. Route picks endpoint based on whether image was supplied.
    pricing: [
      { identifier: "wan-turbo", credits: 100, note: "i2v 5s 480p" },
      { identifier: "wan-turbo-t2v", credits: 200, note: "t2v 5s 720p" },
      { identifier: "wan-turbo:5s:480p", credits: 100, note: "i2v 5s 480p" },
      { identifier: "wan-turbo:5s:720p", credits: 200, note: "i2v 5s 720p" },
      { identifier: "wan-turbo-t2v:5s:480p", credits: 100, note: "t2v 5s 480p" },
      { identifier: "wan-turbo-t2v:5s:720p", credits: 200, note: "t2v 5s 720p" },
    ],
  },
  "wan": {
    id: "wan",
    kind: "video",
    // "wan" id covers text-to-video AND the Video to Video route under
    // different KIE endpoints; the pricing variants tag which each cost
    // belongs to. No "v2v" mode on purpose: that mode lists the models that
    // EDIT a clip, and this one makes a new clip featuring the input video's
    // subject. It stays a Video to Video provider (VIDEO_TO_VIDEO_PROVIDERS)
    // and is picked there by its id.
    modes: ["t2v"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 2.6",
    series: "Wan",
    description: "Wan 2.6 — text-to-video and video-to-video under a single id. Its video-to-video makes a new clip featuring the subject of the input video, in the scene the prompt describes; it does not edit or restyle the clip.",
    useCases: ["v2v", "t2v", "reference"],
    // Text-to-video lengths; its video-to-video makes 5 or 10 seconds (`wanRun`).
    durations: [5, 10, 15],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    pricing: [
      { identifier: "wan", credits: 270, note: "v2v 5s 1080p" },
      { identifier: "wan-t2v", credits: 270, note: "t2v 5s 1080p" },
      { identifier: "wan:5s:720p", credits: 180, note: "v2v 5s 720p" },
      { identifier: "wan:10s:720p", credits: 350, note: "v2v 10s 720p" },
      { identifier: "wan:5s:1080p", credits: 270, note: "v2v 5s 1080p" },
      { identifier: "wan:10s:1080p", credits: 530, note: "v2v 10s 1080p" },
      { identifier: "wan-t2v:5s:720p", credits: 180, note: "t2v 5s 720p" },
      { identifier: "wan-t2v:10s:720p", credits: 350, note: "t2v 10s 720p" },
      { identifier: "wan-t2v:15s:720p", credits: 530, note: "t2v 15s 720p" },
      { identifier: "wan-t2v:5s:1080p", credits: 270, note: "t2v 5s 1080p" },
      { identifier: "wan-t2v:10s:1080p", credits: 530, note: "t2v 10s 1080p" },
      { identifier: "wan-t2v:15s:1080p", credits: 790, note: "t2v 15s 1080p" },
    ],
  },
  "wan-flash": {
    id: "wan-flash",
    kind: "video",
    // No mode on purpose: "v2v" lists the models that EDIT a clip, and this
    // one makes a new clip featuring the input video's subject. It runs only
    // on the Video to Video route (VIDEO_TO_VIDEO_PROVIDERS), picked by its id.
    modes: [] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 2.6 Flash",
    series: "Wan",
    description: "Faster Wan 2.6 video-to-video: a new clip featuring the subject of the input video, in the scene the prompt describes (not an edit or restyle of the clip); optional audio and multi-shot.",
    useCases: ["v2v", "fast"],
    pricing: [
      { identifier: "wan-flash", credits: 80, note: "5s 1080p, no audio" },
      { identifier: "wan-flash:5s:720p", credits: 50, note: "5s 720p" },
      { identifier: "wan-flash:10s:720p", credits: 100, note: "10s 720p" },
      { identifier: "wan-flash:5s:1080p", credits: 80, note: "5s 1080p" },
      { identifier: "wan-flash:10s:1080p", credits: 150, note: "10s 1080p" },
      { identifier: "wan-flash:5s:720p:audio", credits: 100, note: "5s 720p, with audio" },
      { identifier: "wan-flash:10s:720p:audio", credits: 200, note: "10s 720p, with audio" },
      { identifier: "wan-flash:5s:1080p:audio", credits: 150, note: "5s 1080p, with audio" },
      { identifier: "wan-flash:10s:1080p:audio", credits: 300, note: "10s 1080p, with audio" },
    ],
  },
  "wan-videoedit": {
    id: "wan-videoedit",
    kind: "video",
    modes: ["v2v"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 2.7 VideoEdit",
    series: "Wan",
    description: "Guided video editing of a 2-10s clip with optional reference image, audio control, and prompt expansion; priced per second of the clip it delivers.",
    useCases: ["v2v", "restyle", "reference"],
    resolutions: ["720p", "1080p"],
    pricing: [
      { identifier: "wan-videoedit", credits: 300, note: "5s 1080p — see :Ns:res variants for exact" },
      { identifier: "wan-videoedit:5s:1080p", credits: 300, note: "5s 1080p (1080p is the default size)" },
      { identifier: "wan-videoedit:5s:720p", credits: 200, note: "5s 720p" },
      { identifier: "wan-videoedit:2s:720p", credits: 80, note: "2s 720p (min)" },
      { identifier: "wan-videoedit:10s:1080p", credits: 600, note: "10s 1080p (max)" },
    ],
  },
  // ── Wan 2.7 ──
  "wan-2.7": {
    id: "wan-2.7",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 2.7",
    series: "Wan",
    description: "Wan 2.7 text-to-image — 1K/2K/4K, up to 9 optional style/character reference images.",
    useCases: ["photorealistic", "stylized", "reference"],
    features: ["reference-image"] as const,
    aspectRatios: WAN_27_IMAGE_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    pricing: [
      { identifier: "wan-2.7",    credits: 12,  note: "1K base" },
      { identifier: "wan-2.7:2K", credits: 12,  note: "2K" },
      { identifier: "wan-2.7:4K", credits: 12, note: "4K" },
    ],
  },
  "wan-2.7-pro": {
    id: "wan-2.7-pro",
    kind: "image",
    modes: ["t2i"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 2.7 Pro",
    series: "Wan",
    description: "Wan 2.7 Pro text-to-image — higher quality, 1K/2K/4K, no image input.",
    useCases: ["photorealistic", "premium"],
    aspectRatios: WAN_27_IMAGE_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    pricing: [
      { identifier: "wan-2.7-pro",    credits: 30,  note: "1K base" },
      { identifier: "wan-2.7-pro:2K", credits: 30,  note: "2K" },
      { identifier: "wan-2.7-pro:4K", credits: 30, note: "4K" },
    ],
  },
  "wan-2.7-i2v": {
    id: "wan-2.7-i2v",
    kind: "video",
    modes: ["i2v"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 2.7 I2V",
    series: "Wan",
    description: "Wan 2.7 image-to-video — 2–15s at 720p/1080p, supports start+end frame.",
    useCases: ["motion", "narrative"],
    durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    features: ["end-frame"],
    pricing: [
      { identifier: "wan-2.7-i2v", credits: 300, note: "default 5s 1080p — see :Ns:res variants for exact" },
      { identifier: "wan-2.7-i2v:5s:1080p", credits: 300, note: "5s 1080p (the default tier)" },
      { identifier: "wan-2.7-i2v:5s:720p", credits: 200, note: "5s 720p" },
      { identifier: "wan-2.7-i2v:2s:720p", credits: 80, note: "2s 720p (min)" },
      { identifier: "wan-2.7-i2v:15s:1080p", credits: 900, note: "15s 1080p (max)" },
    ],
  },
  "wan-2.7-t2v": {
    id: "wan-2.7-t2v",
    kind: "video",
    modes: ["t2v"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan 2.7 T2V",
    series: "Wan",
    description: "Wan 2.7 text-to-video — 2–15s at 720p/1080p.",
    useCases: ["motion", "narrative"],
    aspectRatios: VIDEO_RATIOS_HVS345,
    durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    pricing: [
      { identifier: "wan-2.7-t2v", credits: 300, note: "default 5s 1080p — see :Ns:res variants for exact" },
      { identifier: "wan-2.7-t2v:5s:1080p", credits: 300, note: "5s 1080p (the default tier)" },
      { identifier: "wan-2.7-t2v:5s:720p", credits: 200, note: "5s 720p" },
      { identifier: "wan-2.7-t2v:2s:720p", credits: 80, note: "2s 720p (min)" },
      { identifier: "wan-2.7-t2v:15s:1080p", credits: 900, note: "15s 1080p (max)" },
    ],
  },
  // Lightricks LTX 2.5 (KIE) — a different model from LTX 2.3 below, offered
  // beside it (decided 2026-11-22). ONE id per tier over KIE's text-to-video and
  // image-to-video endpoints, picked by whether a start frame is wired (no
  // VIDEO_MODE_ALIASES row): docs.kie.ai/market/ltx/2-5-fast-text-to-video,
  // 2-5-fast-image-to-video, 2-5-pro-text-to-video, 2-5-pro-image-to-video.
  // Picture and sound in one pass, always: there is no audio switch. No end
  // frame, no camera setting, no negative prompt; a seed 0-2147483647; a 1-5000
  // character prompt. Priced per second at each resolution (frame rate does not
  // change the price). Defaults are the schemas' own: 1080p, 10 s, 24 fps.
  "ltx-2.5-fast": {
    id: "ltx-2.5-fast",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Lightricks",
    maker: "lightricks",
    label: "LTX 2.5 Fast",
    series: "LTX",
    description: "Lightricks LTX 2.5 Fast — picture and sound (dialogue, effects, ambience) in one pass, from text or a start frame, or to an audio clip (2–20s, the clip as long as the audio); 6–20s at 720p or 1080p, 6–10s at 1440p or 48/50 fps. Quoted text is spoken; several shots can be written in one prompt.",
    useCases: ["long-form", "fast", "narrative", "dialogue", "audio-driven"],
    // `audio-to-video`: one audio clip drives the picture (docs.kie.ai/market/ltx/2-5-fast-audio-to-video).
    features: ["audio", "audio-to-video"],
    aspectRatios: VIDEO_RATIOS_LTX_2_5,
    resolutions: ["720p", "1080p", "1440p"] as const,
    defaultResolution: "1080p",
    // normalizeLtx25Resolution sends 1080p for anything off the list.
    unlistedResolutionRendersAs: "1080p",
    durations: [6, 8, 10, 12, 14, 16, 18, 20],
    defaultDuration: 10,
    frameRates: [24, 25, 48, 50],
    longClipLimit: { maxSeconds: 10, resolutions: ["1440p"], frameRates: [48, 50] },
    noNegativePrompt: true,
    aspectRatiosTextOnly: true,
    // The audio-to-video endpoint takes 2-20 s of audio (decided 2026-11-23).
    drivingAudio: { minSec: 2, maxSec: 20 },
    pricing: [
      { identifier: "ltx-2.5-fast", credits: 390, note: "default 10s 1080p — see :Ns:res variants for exact" },
      { identifier: "ltx-2.5-fast:10s:1080p", credits: 390, note: "10s 1080p (the default tier)" },
      { identifier: "ltx-2.5-fast:6s:720p", credits: 170, note: "6s 720p (min)" },
      { identifier: "ltx-2.5-fast:20s:720p", credits: 540, note: "20s 720p" },
      { identifier: "ltx-2.5-fast:20s:1080p", credits: 780, note: "20s 1080p" },
      { identifier: "ltx-2.5-fast:10s:1440p", credits: 570, note: "10s 1440p (1440p max)" },
      { identifier: "ltx-2.5-fast:2s:720p", credits: 60, note: "2s 720p — the shortest audio-to-video clip (priced on the audio's length, rounded up)" },
    ],
  },
  "ltx-2.5-pro": {
    id: "ltx-2.5-pro",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Lightricks",
    maker: "lightricks",
    label: "LTX 2.5 Pro",
    series: "LTX",
    description: "Lightricks LTX 2.5 Pro — picture and sound in one pass with finer faces, textures and on-screen text than LTX 2.5 Fast, from text or a start frame; 6/8/10s at 720p or 1080p, 24–50 fps. Quoted text is spoken.",
    useCases: ["premium", "narrative", "dialogue", "typography"],
    features: ["audio"],
    aspectRatios: VIDEO_RATIOS_LTX_2_5,
    resolutions: ["720p", "1080p"] as const,
    defaultResolution: "1080p",
    unlistedResolutionRendersAs: "1080p",
    durations: [6, 8, 10],
    defaultDuration: 10,
    frameRates: [24, 25, 48, 50],
    noNegativePrompt: true,
    aspectRatiosTextOnly: true,
    pricing: [
      { identifier: "ltx-2.5-pro", credits: 510, note: "default 10s 1080p — see :Ns:res variants for exact" },
      { identifier: "ltx-2.5-pro:10s:1080p", credits: 510, note: "10s 1080p (the default tier)" },
      { identifier: "ltx-2.5-pro:6s:720p", credits: 220, note: "6s 720p (min)" },
      { identifier: "ltx-2.5-pro:10s:720p", credits: 360, note: "10s 720p" },
    ],
  },
  // Lightricks LTX 2.3 (Replicate, not KIE). Both variants run one endpoint per
  // variant and switch behaviour with a `task` discriminator, so t2v and i2v are
  // the SAME id — no VIDEO_MODE_ALIASES row. `extend` / `retake` are separate
  // priced ops on the same model (ids below) but are NOT listed in `modes`:
  // they are driven by the Extend Video / Video Retake nodes' own pickers, and
  // adding the mode here would duplicate LTX in those menus.
  // Bands are lowercase to match LTX_DURATION_TIERS' keys in credit-identifiers.ts
  // and QUALITY_MAP in node-default-mappings.ts.
  "ltx-2.3-pro": {
    id: "ltx-2.3-pro",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Lightricks",
    maker: "lightricks",
    label: "LTX 2.3 Pro",
    series: "LTX",
    description: "Lightricks LTX 2.3 Pro — text/image/audio→video up to 4K, 6/8/10s, end-frame interpolation.",
    useCases: ["premium", "high-res", "narrative"],
    features: ["end-frame", "audio-to-video"],
    aspectRatios: ["16:9", "9:16"] as const,
    resolutions: ["1080p", "2k", "4k"] as const,
    durations: [6, 8, 10],
    defaultDuration: 6,
    pricing: [
      { identifier: "ltx-2.3-pro", credits: 240, note: "default 1080p 6s" },
      { identifier: "ltx-2.3-pro:1080p:6s", credits: 240 },
      { identifier: "ltx-2.3-pro:1080p:8s", credits: 320 },
      { identifier: "ltx-2.3-pro:1080p:10s", credits: 400 },
      { identifier: "ltx-2.3-pro:2k:6s", credits: 480 },
      { identifier: "ltx-2.3-pro:2k:8s", credits: 640 },
      { identifier: "ltx-2.3-pro:2k:10s", credits: 800 },
      { identifier: "ltx-2.3-pro:4k:6s", credits: 960 },
      { identifier: "ltx-2.3-pro:4k:8s", credits: 1280 },
      { identifier: "ltx-2.3-pro:4k:10s", credits: 1600 },
      { identifier: "ltx-2.3-pro-extend:per-second", credits: 40, note: "extend, per second of new footage" },
      { identifier: "ltx-2.3-pro-retake:per-second", credits: 40, note: "retake, per second re-rendered" },
    ],
  },
  "ltx-2.3-fast": {
    id: "ltx-2.3-fast",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Lightricks",
    maker: "lightricks",
    label: "LTX 2.3 Fast",
    series: "LTX",
    description: "Lightricks LTX 2.3 Fast — text/image→video up to 20s at 1080p (6/8/10s at 2K and 4K). No audio input, no extend.",
    useCases: ["long-form", "fast", "narrative"],
    features: ["end-frame"],
    aspectRatios: ["16:9", "9:16"] as const,
    resolutions: ["1080p", "2k", "4k"] as const,
    // Flat union across bands — 12–20s exist only at 1080p (LTX_DURATION_TIERS
    // in credit-identifiers.ts is the per-band authority and snaps a 2k/4k
    // request back onto 6/8/10s, so the reservation is always a real tier).
    durations: [6, 8, 10, 12, 14, 16, 18, 20],
    defaultDuration: 6,
    pricing: [
      { identifier: "ltx-2.3-fast", credits: 180, note: "default 1080p 6s" },
      { identifier: "ltx-2.3-fast:1080p:6s", credits: 180 },
      { identifier: "ltx-2.3-fast:1080p:8s", credits: 240 },
      { identifier: "ltx-2.3-fast:1080p:10s", credits: 300 },
      { identifier: "ltx-2.3-fast:1080p:12s", credits: 360 },
      { identifier: "ltx-2.3-fast:1080p:14s", credits: 420 },
      { identifier: "ltx-2.3-fast:1080p:16s", credits: 480 },
      { identifier: "ltx-2.3-fast:1080p:18s", credits: 540 },
      { identifier: "ltx-2.3-fast:1080p:20s", credits: 600 },
      { identifier: "ltx-2.3-fast:2k:6s", credits: 360 },
      { identifier: "ltx-2.3-fast:2k:8s", credits: 480 },
      { identifier: "ltx-2.3-fast:2k:10s", credits: 600 },
      { identifier: "ltx-2.3-fast:4k:6s", credits: 720 },
      { identifier: "ltx-2.3-fast:4k:8s", credits: 960 },
      { identifier: "ltx-2.3-fast:4k:10s", credits: 1200 },
    ],
  },
  // ── HappyHorse (1.1 — ids kept version-less; repointed in place when KIE
  // delisted 1.0, same param surface, so saved workflows keep working) ──
  "happyhorse": {
    id: "happyhorse",
    kind: "video",
    modes: ["t2v"] as const,
    family: "HappyHorse",
    maker: "alibaba",
    label: "HappyHorse 1.1",
    series: "HappyHorse",
    description: "HappyHorse 1.1 text-to-video — 3–15s at 720p/1080p, 9 aspect ratios incl. 21:9/9:21, per-second pricing.",
    useCases: ["motion", "creative"],
    aspectRatios: VIDEO_RATIOS_HAPPYHORSE_11,
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    noSeed: true,  // HappyHorse 1.1 dropped `seed` from its schema
    pricing: [
      { identifier: "happyhorse", credits: 282, note: "5s 720p default — per-second: ~5.7 cr/s @720p, ~7.3 cr/s @1080p" },
    ],
  },
  "happyhorse-i2v": {
    id: "happyhorse-i2v",
    kind: "video",
    modes: ["i2v"] as const,
    family: "HappyHorse",
    maker: "alibaba",
    label: "HappyHorse 1.1 I2V",
    series: "HappyHorse",
    description: "HappyHorse 1.1 image-to-video — 3–15s at 720p/1080p, aspect ratio inferred from input image, per-second pricing.",
    useCases: ["motion", "creative"],
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    noSeed: true,  // HappyHorse 1.1 dropped `seed` from its schema
    pricing: [
      { identifier: "happyhorse-i2v", credits: 282, note: "5s 720p default — per-second: ~5.7 cr/s @720p, ~7.3 cr/s @1080p" },
    ],
  },
  "happyhorse-ref2v": {
    id: "happyhorse-ref2v",
    kind: "video",
    modes: ["i2v"] as const,
    family: "HappyHorse",
    maker: "alibaba",
    label: "HappyHorse 1.1 Ref2V",
    series: "HappyHorse",
    description: "HappyHorse 1.1 reference-to-video — 1–9 reference images, 3–15s at 720p/1080p, per-second pricing.",
    useCases: ["motion", "reference"],
    aspectRatios: VIDEO_RATIOS_HAPPYHORSE_11,
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    features: ["reference-image", "reference-to-video"],
    referenceSyntax: "[Image N]",
    noSeed: true,  // HappyHorse 1.1 dropped `seed` from its schema
    pricing: [
      { identifier: "happyhorse-ref2v", credits: 282, note: "5s 720p default — per-second: ~5.7 cr/s @720p, ~7.3 cr/s @1080p" },
    ],
  },
  "happyhorse-edit": {
    id: "happyhorse-edit",
    kind: "video",
    modes: ["v2v"] as const,
    family: "HappyHorse",
    maker: "alibaba",
    label: "HappyHorse Edit",
    series: "HappyHorse",
    description: "HappyHorse video-edit — video-to-video transformation of a 3-60s clip, 720p/1080p output; priced per started half-second of the clip, above the listed flat price.",
    useCases: ["v2v", "restyle"],
    resolutions: ["720p", "1080p"],
    pricing: [
      { identifier: "happyhorse-edit", credits: 350, note: "flat row of runs priced before per-clip-second pricing" },
      { identifier: "happyhorse-edit:720p:per-4s", credits: 560, note: "720p (default): per 4 seconds of the clip; charged per started half-second" },
      { identifier: "happyhorse-edit:1080p:per-4s", credits: 960, note: "1080p: per 4 seconds of the clip; charged per started half-second" },
    ],
  },
  // ── Vidu (ShengShu Technology) ──
  // Vidu Q4 — ONE id over two KIE endpoints, chosen by what is wired:
  // image-to-video (a start frame, no references; the output inherits the
  // frame's shape) and reference-to-video (1-15 reference images + up to 3
  // MP3 reference audio clips; a wired start frame joins the reference images).
  // KIE has NO text-to-video and NO start/end mode for Q4, so `modes` is i2v
  // only — VIDEO_PROVIDERS_REQUIRING_IMAGE derives the friendly "image
  // required" 400 from that — and there is no "end-frame" feature. Native audio
  // behind a boolean `audio` lever, 3-16s, 540p-4k. `resolutions` is ascending
  // (repo convention); the DEFAULT tier (720p) is declared explicitly in
  // PRICING_DEFAULT_RESOLUTION, never by array position.
  "vidu-q4": {
    id: "vidu-q4",
    unlistedResolutionRendersAs: "720p",
    kind: "video",
    modes: ["i2v"] as const,
    family: "Vidu",
    maker: "shengshu",
    label: "Vidu Q4",
    series: "Vidu",
    description: "Vidu Q4 — start-frame or reference-driven video (up to 15 reference images + 3 MP3 voice/sound clips), native audio, 3-16s at 540p to 4K.",
    useCases: ["motion", "reference"],
    features: ["audio", "reference-image", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_VIDU_Q4,
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
    defaultDuration: 5,
    resolutions: ["540p", "720p", "1080p", "2k", "4k"],
    noSeed: true,  // neither Q4 schema has a `seed` (additionalProperties: false)
    pricing: [
      { identifier: "vidu-q4", credits: 190, note: "default 5s 720p — see :Ns:res variants for exact" },
      { identifier: "vidu-q4:5s:720p", credits: 190, note: "5s 720p (the default tier)" },
      { identifier: "vidu-q4:5s:540p", credits: 90, note: "5s 540p" },
      { identifier: "vidu-q4:5s:1080p", credits: 240, note: "5s 1080p" },
      { identifier: "vidu-q4:5s:2k", credits: 380, note: "5s 2K" },
      { identifier: "vidu-q4:5s:4k", credits: 780, note: "5s 4K" },
      { identifier: "vidu-q4:3s:540p", credits: 60, note: "3s 540p (min)" },
      { identifier: "vidu-q4:16s:4k", credits: 2500, note: "16s 4K (max)" },
    ],
  },
  // ── MAGI (Sand AI) ──
  // MAGI-2 — ONE id over three KIE task models, picked by what is wired
  // (decided 2026-11-26): text-to-video (nothing wired), image-to-video (a first
  // frame, optionally a last frame; the output follows the first frame's shape)
  // and reference-to-video (any reference image, video or audio; wired frames
  // join the reference images, as on Wan 3.0). 1080p only, whole seconds 4-30,
  // sound in the same pass behind `generate_audio` (the same price either way),
  // a seed 0-2147483647, a 1-15,000 character prompt, no negative prompt.
  "magi-2": {
    id: "magi-2",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Sand AI",
    maker: "sand-ai",
    label: "MAGI-2",
    series: "MAGI",
    description: "Sand AI MAGI-2 — 1080p video with its sound in one pass, 4–30s, from text or up to 10 image / 5 video / 5 audio references (audio alone works). A wired first (and last) frame guides the clip; it is not guaranteed to be its exact first frame. Dialogue written in quotes is spoken. No seed. Priced per second of output video: reference images, videos and audio do not change the price.",
    useCases: ["long-form", "narrative", "dialogue", "reference"],
    features: ["end-frame", "audio", "reference-image", "reference-to-video"],
    aspectRatios: VIDEO_RATIOS_MAGI_2,
    aspectRatiosTextOnly: true,
    resolutions: ["1080p"] as const,
    defaultResolution: "1080p",
    unlistedResolutionRendersAs: "1080p",
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 5,
    noNegativePrompt: true,
    // Offered without a seed (decided 2026-11-30): a seed a request carries is ignored.
    noSeed: true,
    gvpExcluded: "Its runs may take no exact start frame (a wired frame can guide the clip as a reference image), and Generate Video Pro chains its segments on exact frames.",
    pricing: [
      { identifier: "magi-2", credits: 200, note: "default 5s 1080p — see :Ns:1080p variants for exact" },
      { identifier: "magi-2:5s:1080p", credits: 200, note: "5s 1080p (the default length)" },
      { identifier: "magi-2:4s:1080p", credits: 160, note: "4s 1080p (min)" },
      { identifier: "magi-2:10s:1080p", credits: 400, note: "10s 1080p" },
      { identifier: "magi-2:15s:1080p", credits: 600, note: "15s 1080p" },
      { identifier: "magi-2:30s:1080p", credits: 1200, note: "30s 1080p (max)" },
    ],
  },
  // ── Muse (Meta) ──
  // Muse Video 2.0 — ONE KIE task model (`muse/video-2-0`, decided 2026-12-19):
  // text alone, or up to 20 image / 5 video (30 s together) / 5 audio
  // references, bound in the prompt as @Image1 / @Video1 / @Audio1. No frame
  // field: a start frame rides as a reference image after the caller's own,
  // named in the prompt as the opening frame, so it guides the clip and is not
  // guaranteed to be its exact first frame. No end frame. 720p only, whole
  // seconds 4-30 or a length the model picks (`autoDuration`: KIE `-1`), its
  // sound in the same pass with no lever, no seed, no negative prompt.
  "muse-video-2": {
    id: "muse-video-2",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Meta",
    maker: "meta",
    label: "Muse Video 2.0",
    series: "Muse",
    description: "Meta Muse Video 2.0 — 720p video with its sound in one pass, 4–30s or a length the model picks, from text or up to 20 image / 5 video / 5 audio references (mention them as @Image1, @Video1, @Audio1). A start frame guides the clip as a reference image; it is not guaranteed to be its exact first frame. No end frame, no seed. Priced per second of output video: reference images, videos and audio do not change the price.",
    useCases: ["narrative", "dialogue", "reference", "long-form"],
    features: ["audio", "reference-image", "reference-to-video"],
    referenceSyntax: "@ImageN",
    aspectRatios: VIDEO_RATIOS_MUSE_VIDEO_2,
    resolutions: ["720p"] as const,
    defaultResolution: "720p",
    unlistedResolutionRendersAs: "720p",
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 10,
    autoDuration: true,
    // Extend Video continues a clip on it (`muse-video-2-extend`, decided
    // 2026-12-20): the declared `extend` only its recipe sends, as the model's
    // previous video (`previous_video`).
    recipeTaskTypes: ["extend"],
    noNegativePrompt: true,
    noSeed: true,
    gvpExcluded: "Its runs take no exact start frame (a wired frame guides the clip as a reference image), and Generate Video Pro chains its segments on exact frames.",
    pricing: [
      { identifier: "muse-video-2", credits: 150, note: "default 10s 720p — see :Ns:720p variants for exact" },
      { identifier: "muse-video-2:10s:720p", credits: 150, note: "10s 720p (the default length)" },
      { identifier: "muse-video-2:4s:720p", credits: 60, note: "4s 720p (min)" },
      { identifier: "muse-video-2:15s:720p", credits: 225, note: "15s 720p" },
      { identifier: "muse-video-2:30s:720p", credits: 450, note: "30s 720p (max, and an automatic length's hold)" },
    ],
  },
  // ── PixVerse ──
  "pixverse-v7": {
    id: "pixverse-v7",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "PixVerse",
    maker: "pixverse",
    label: "PixVerse V7",
    noSeed: true,
    series: "PixVerse",
    description: "Generate 3–60s from text, an exact first frame or Fusion references. Mention @image1, @video1 and @audio1 followed by a space. Reference video adds its combined duration to the price. Native audio is optional.",
    useCases: ["motion", "narrative", "long-form"],
    features: ["audio", "reference-image", "reference-to-video"],
    aspectRatios: [...VIDEO_RATIOS_PIXVERSE_V6_MAX, "auto"],
    durations: Array.from({ length: 58 }, (_, i) => i + 3),
    defaultDuration: 10,
    resolutions: ["480p", "720p", "1080p", "2k"],
    defaultResolution: "1080p",
    unlistedResolutionRendersAs: "1080p",
    pricing: [
      { identifier: "pixverse-v7", credits: 710, note: "10s 1080p" },
      { identifier: "pixverse-v7:3s:480p", credits: 60, note: "3s 480p" },
      { identifier: "pixverse-v7:10s:720p", credits: 360, note: "10s 720p" },
      { identifier: "pixverse-v7:10s:1080p", credits: 710, note: "10s 1080p" },
      { identifier: "pixverse-v7:90s:2k", credits: 12020, note: "60s 2K with 30s of reference video" },
    ],
  },

  // PixVerse V6 Max — ONE id over two KIE endpoints, picked by what is wired
  // (backend kie/pixverse-v6-max.ts): a start frame runs on
  // docs.kie.ai/market/pixverse/v6-max-image-to-video, where it is the exact
  // first frame and the output takes its shape (no aspect ratio is sent); no
  // image runs on docs.kie.ai/market/pixverse/v6-max-text-to-video, with one of
  // eight aspect ratios. No end frame, no reference images, videos or audio.
  // 1-15s, 360p-1080p (`quality` on the wire). Native audio behind the
  // `generate_audio_switch` lever: the price depends on it, so it bills on the
  // `:audio` rows (AUDIO_ADDON_PROVIDERS), and a request that names no audio
  // setting renders and bills audio ON (decided 2026-11-11). `resolutions` is
  // ascending (repo convention); the default tier (720p) is declared, never
  // carried by array position — 360p is the cheapest preview tier.
  "pixverse-v6-max": {
    id: "pixverse-v6-max",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "PixVerse",
    maker: "pixverse",
    label: "PixVerse V6 Max",
    series: "PixVerse",
    description: "PixVerse V6 Max — cinematic video from text or from an exact first frame, 1–15s at 360p to 1080p, with optional native audio (on by default; it changes the price). Strong prompt following, camera control and on-screen text.",
    useCases: ["cinematic", "narrative", "typography", "motion"],
    features: ["audio"],
    aspectRatios: VIDEO_RATIOS_PIXVERSE_V6_MAX,
    durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 5,
    resolutions: ["360p", "540p", "720p", "1080p"],
    defaultResolution: "720p",
    // normalizePixverseV6MaxQuality sends 720p for anything off the list.
    unlistedResolutionRendersAs: "720p",
    // Generate Video Pro runs it from a start anchor or text (decided 2026-11-12).
    gvpWithoutReferences: true,
    pricing: [
      { identifier: "pixverse-v6-max", credits: 150, note: "default 5s 720p with audio — see :Ns:res and :Ns:res:audio variants for exact" },
      { identifier: "pixverse-v6-max:5s:720p:audio", credits: 150, note: "5s 720p with audio (the default tier)" },
      { identifier: "pixverse-v6-max:5s:720p", credits: 110, note: "5s 720p, no audio" },
      { identifier: "pixverse-v6-max:5s:360p", credits: 60, note: "5s 360p, no audio" },
      { identifier: "pixverse-v6-max:5s:1080p:audio", credits: 280, note: "5s 1080p with audio" },
      { identifier: "pixverse-v6-max:1s:360p", credits: 20, note: "1s 360p, no audio (min)" },
      { identifier: "pixverse-v6-max:15s:1080p:audio", credits: 840, note: "15s 1080p with audio (max)" },
    ],
  },
  // ── Bytedance video lite/pro ──
  "bytedance-lite": {
    id: "bytedance-lite",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Bytedance Lite I2V",
    series: "Bytedance",
    description: "Cheapest Bytedance video tier with end-frame support.",
    useCases: ["cheap", "motion"],
    features: ["end-frame"],
    aspectRatios: VIDEO_RATIOS_HVS,
    durations: [5, 10],
    defaultDuration: 5,
    resolutions: ["480p", "720p", "1080p"],
    pricing: [
      { identifier: "bytedance-lite", credits: 30, note: "default 5s 480p from an image" },
      { identifier: "bytedance-lite:5s:480p", credits: 30 },
      { identifier: "bytedance-lite:10s:480p", credits: 50 },
      { identifier: "bytedance-lite:5s:720p", credits: 60 },
      { identifier: "bytedance-lite:10s:720p", credits: 120 },
      { identifier: "bytedance-lite:5s:1080p", credits: 130 },
      { identifier: "bytedance-lite:10s:1080p", credits: 250 },
    ],
  },
  "bytedance-pro": {
    id: "bytedance-pro",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Bytedance Pro I2V",
    series: "Bytedance",
    description: "Pro Bytedance video tier — better quality.",
    useCases: ["motion", "narrative"],
    aspectRatios: VIDEO_RATIOS_HVS,
    durations: [5, 10],
    defaultDuration: 5,
    resolutions: ["480p", "720p", "1080p"],
    pricing: [
      { identifier: "bytedance-pro", credits: 60, note: "default 5s 480p from an image" },
      { identifier: "bytedance-pro:5s:480p", credits: 60 },
      { identifier: "bytedance-pro:10s:480p", credits: 120 },
      { identifier: "bytedance-pro:5s:720p", credits: 130 },
      { identifier: "bytedance-pro:10s:720p", credits: 260 },
      { identifier: "bytedance-pro:5s:1080p", credits: 300 },
      { identifier: "bytedance-pro:10s:1080p", credits: 590 },
    ],
  },
  "bytedance-pro-fast": {
    id: "bytedance-pro-fast",
    kind: "video",
    modes: ["i2v"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Bytedance Pro Fast I2V",
    series: "Bytedance",
    description: "Faster Bytedance Pro variant.",
    useCases: ["fast", "motion"],
    durations: [5, 10],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    pricing: [
      { identifier: "bytedance-pro-fast", credits: 60, note: "default 5s 720p from an image" },
      { identifier: "bytedance-pro-fast:5s:720p", credits: 60 },
      { identifier: "bytedance-pro-fast:10s:720p", credits: 110 },
      { identifier: "bytedance-pro-fast:5s:1080p", credits: 120 },
      { identifier: "bytedance-pro-fast:10s:1080p", credits: 240 },
    ],
  },

  // ── OpenAI Sora ──
  // (Sora2 / Sora2-Pro are listed in KIE models but not in STATIC_CREDIT_COSTS;
  // they're priced at runtime via the per-second tracker, so we omit pricing
  // arrays with composite entries — `list_models` will fall back to whatever
  // base entry exists.)

  // ── Runway ──
  // The three Runway models (this one, Runway Aleph below and Runway Extend
  // under Extend) are withheld since 2026-12-04: the provider they run through
  // no longer serves Runway, and every request fails there. Migration 902
  // switched their ids off (`model_pricing.is_enabled`), which hides them from
  // every menu and from `GET /v1/nodes`, and refuses a run. Turning the rows on
  // at /admin/models brings them back; `docsHidden` keeps them out of the docs,
  // the agent tools' model lists and the node skills' prompting advice until it
  // is removed here.
  "runway-kie": {
    id: "runway-kie",
    kind: "video",
    modes: ["i2v", "t2v"] as const,
    family: "Runway",
    maker: "runway",
    label: "Runway (via KIE)",
    docsHidden: true,
    series: "Runway",
    description: "Runway Gen-3 routed through KIE. 5/10s at 720p/1080p.",
    useCases: ["motion", "narrative"],
    durations: [5, 10],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    pricing: [{ identifier: "runway-kie", credits: 30, note: "5s 720p" }],
  },
  "runway-aleph": {
    id: "runway-aleph",
    kind: "video",
    modes: ["v2v"] as const,
    family: "Runway",
    maker: "runway",
    label: "Runway Aleph V2V",
    docsHidden: true,
    series: "Runway",
    description: "Runway Aleph — video-to-video conversion.",
    useCases: ["v2v", "restyle"],
    pricing: [{ identifier: "runway-aleph", credits: 350, note: "5s clip" }],
  },
  "luma-modify": {
    id: "luma-modify",
    kind: "video",
    modes: ["v2v"] as const,
    family: "Luma",
    maker: "luma",
    label: "Luma Modify",
    series: "Luma",
    description: "Luma Modify — changes or restyles an existing video from a prompt.",
    useCases: ["v2v", "restyle"],
    pricing: [{ identifier: "luma-modify", credits: 320, note: "per clip" }],
  },

  // ── Extend / Upscale ──
  // VEO Extend runs on VEO 3.1 Lite, the one tier the provider still serves
  // (`VEO_EXTEND_TIER`); its `fast` and `quality` tiers were retired on
  // 2026-12-09, and a request or saved node naming either runs, and is
  // priced, as Lite (`RETIRED_VEO_EXTEND_TIERS`). One price row: a flat price
  // per extension. Listed here, but offered only where that row's admin switch
  // (`model_pricing.is_enabled`) is on: migration 952 switched it off, and it
  // stays off until a live run on the Lite tier has passed. While it is off,
  // /v1/models, MCP list_models and the model menus leave it out, and a run is
  // refused before any credits are held.
  "veo-extend": {
    id: "veo-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Google",
    maker: "google",
    label: "VEO Extend",
    series: "VEO",
    description: "Continue a VEO 3.1 clip you made here by another segment, on VEO 3.1 Lite.",
    useCases: ["extend"],
    pricing: [
      { identifier: "veo-extend", credits: 75, note: "VEO 3.1 Lite, per extension (flat)" },
    ],
  },
  // Withheld with the other Runway models (see the note at `runway-kie`).
  "runway-extend": {
    id: "runway-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Runway",
    maker: "runway",
    label: "Runway Extend",
    docsHidden: true,
    series: "Runway",
    description: "Extend a Runway video by another clip.",
    useCases: ["extend"],
    pricing: [{ identifier: "runway-extend", credits: 320 }],
  },
  // Seedance extends ANY video, one provider per model. Seedance 2.5 is charged
  // per second of video sent (the source's last 10 s, all of a shorter one)
  // and added, at its resolution's row, the price of two seconds (decided
  // 2026-11-12). Seedance 2.0 is priced on its own rows
  // (`tailExtendCreditId`), one per second added and resolution.
  // The earlier single id `seedance-2-extend` is retired and runs as Seedance 2.5.
  "seedance-2-5-extend": {
    id: "seedance-2-5-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2.5 Extend",
    series: "Seedance",
    description: "Extend ANY video with Seedance 2.5: a 4–30s continuation (audio included) of the source's last 10 seconds, joined onto it, at 480p, 720p, 1080p or (for a 4K source) 4K. Charged per second of video sent and added; the figure is the default run, 8s added at 720p to a source of 10s or more.",
    useCases: ["extend"],
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 8,
    // 4K extends only a source that is already 4K (short side 2160 or more;
    // decided 2026-11-25): the result is the joined clip at the source's size.
    resolutions: ["480p", "720p", "1080p", "4k"],
    pricing: [
      // The default run (8 s added to a source of 10 s or more: 18 s sent and
      // added, 9 units of the two-second row) at each resolution. A run is
      // charged its own seconds: `seedance-2-5-extend:<res>:per-2s` × (sent + added) ÷ 2.
      { identifier: "seedance-2-5-extend:720p:per-2s:9u", credits: 1710, note: "default run: 8s added at 720p to a source of 10s or more — priced per second sent and added" },
      { identifier: "seedance-2-5-extend:480p:per-2s:9u", credits: 765, note: "8s added at 480p to a source of 10s or more" },
      { identifier: "seedance-2-5-extend:1080p:per-2s:9u", credits: 4275, note: "8s added at 1080p to a source of 10s or more" },
      { identifier: "seedance-2-5-extend:4k:per-2s:9u", credits: 6975, note: "8s added at 4K to a 4K source of 10s or more" },
    ],
  },
  // Seedance 2.5 Flash extends ANY video the way Seedance 2.5 does (the
  // source's last 10 s declared as an extension, no start image), generated
  // on Seedance 2.5 Flash: its own entry, so a deployment can withhold or
  // release it apart from Flash generation, at Flash's own 480p / 720p and
  // 4–30 s. Charged per second of video sent and added, at its resolution's
  // row, the price of two seconds (decided 2026-11-16).
  "seedance-2-5-flash-extend": {
    id: "seedance-2-5-flash-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2.5 Flash Extend",
    series: "Seedance",
    description: "Extend ANY video with Seedance 2.5 Flash, the faster and lower-cost tier: a 4–30s continuation (audio included) of the source's last 10 seconds at 480p or 720p, joined onto it. Charged per second of video sent and added; the figure is the default run, 8s added at 720p to a source of 10s or more.",
    useCases: ["extend", "fast"],
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 8,
    resolutions: ["480p", "720p"],
    pricing: [
      // The default run (8 s added to a source of 10 s or more: 18 s sent and
      // added, 9 units of the two-second row) at each resolution. A run is
      // charged its own seconds: `seedance-2-5-flash-extend:<res>:per-2s` × (sent + added) ÷ 2.
      { identifier: "seedance-2-5-flash-extend:720p:per-2s:9u", credits: 1152, note: "default run: 8s added at 720p to a source of 10s or more — priced per second sent and added" },
      { identifier: "seedance-2-5-flash-extend:480p:per-2s:9u", credits: 522, note: "8s added at 480p to a source of 10s or more" },
    ],
  },
  // Seedance 2.6 Flash extends ANY video the way Seedance 2.5 Flash does (the
  // source's last 10 s declared as an extension, sent at the "adaptive" ratio,
  // no start image), generated on Seedance 2.6 Flash, so it is served only by a
  // route too (decided 2026-12-21). Its own entry, as every extend's is, at
  // Flash's 720p / 1080p and 4–30 s. Charged per second of video sent and
  // added, at its resolution's row, the price of two seconds, never below 5/3
  // of the seconds added (`REF_VIDEO_MIN_BILLED_OUTPUT`).
  "seedance-2-6-flash-extend": {
    id: "seedance-2-6-flash-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2.6 Flash Extend",
    series: "Seedance",
    description: "Extend ANY video with Seedance 2.6 Flash: a 4–30s continuation (audio included) of the source's last 10 seconds at 720p or 1080p, joined onto it. Charged per second of video sent and added; the figure is the default run, 8s added at 720p to a source of 10s or more.",
    useCases: ["extend", "fast"],
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 8,
    resolutions: ["720p", "1080p"],
    noSeed: true,
    routeOnly: true,
    pricing: [
      // The default run (8 s added to a source of 10 s or more: 18 s sent and
      // added) at each resolution, priced per exact second (decided
      // 2026-12-21): 18 ÷ 2,000 of the row that prices 2,000 seconds.
      { identifier: "seedance-2-6-flash-extend:720p:per-2000s:0.009u", credits: 373, note: "default run: 8s added at 720p to a source of 10s or more — priced per second sent and added" },
      { identifier: "seedance-2-6-flash-extend:1080p:per-2000s:0.009u", credits: 748, note: "8s added at 1080p to a source of 10s or more" },
    ],
  },
  // HappyWan (and Prime) extend ANY video the way Seedance 2.5 does (decided
  // 2026-12-10): the source's last 10 s declared as an extension
  // (`reference_task_type: "extend"`), no start image, generated on HappyWan
  // or HappyWan Prime, 2–45 s added at 480p / 720p / 1080p (Prime also 4K,
  // on a 4K source) with a sound switch. Its own entry, so a deployment can
  // withhold or release it apart from HappyWan generation. Charged per second
  // of video sent and added, at its resolution's row, the price of two
  // seconds added; Prime's seconds sent count at 0.6 of a second added, 0.608
  // at 4K (`seedanceExtendSentSecondWeight`).
  "happywan-extend": {
    id: "happywan-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "HappyWan Extend",
    series: "HappyWan",
    description: "Extend ANY video with HappyWan: a 2–45s continuation (sound on unless turned off) of the source's last 10 seconds at 480p, 720p or 1080p, joined onto it. Charged per second of video sent and added; the figure is the default run, 5s added at 720p to a source of 10s or more.",
    useCases: ["extend", "long-form"],
    durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45],
    defaultDuration: 5,
    resolutions: ["480p", "720p", "1080p"],
    pricing: [
      // The default run (5 s added to a source of 10 s or more: 15 s sent and
      // added, 7.5 units of the two-second row) at each resolution. A run is
      // charged its own seconds: `happywan-extend:<res>:per-2s` × (sent + added) ÷ 2.
      { identifier: "happywan-extend:720p:per-2s:7.5u", credits: 750, note: "default run: 5s added at 720p to a source of 10s or more — priced per second sent and added" },
      { identifier: "happywan-extend:480p:per-2s:7.5u", credits: 375, note: "5s added at 480p to a source of 10s or more" },
      { identifier: "happywan-extend:1080p:per-2s:7.5u", credits: 1500, note: "5s added at 1080p to a source of 10s or more" },
    ],
  },
  "happywan-prime-extend": {
    id: "happywan-prime-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "HappyWan Prime Extend",
    series: "HappyWan",
    description: "Extend ANY video with HappyWan Prime, the higher HappyWan tier: a 2–45s continuation (sound on unless turned off) of the source's last 10 seconds at 480p, 720p or 1080p, or at 4K for a source that is already 4K, joined onto it. Charged per second added, and per second of video sent at a lower rate; the figure is the default run, 5s added at 720p to a source of 10s or more.",
    useCases: ["extend", "long-form"],
    durations: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45],
    defaultDuration: 5,
    // 4K (decided 2026-12-19): only for a source that is already 4K, as
    // Seedance 2.5 Extend's (`seedanceExtend4kSourceProblem`).
    resolutions: ["480p", "720p", "1080p", "4k"],
    pricing: [
      // The default run (5 s added to a source of 10 s or more: 10 s sent at
      // 0.6 of a second added, plus 5 s added — 5.5 units of the two-second
      // row) at each resolution. A run is charged its own seconds:
      // `happywan-prime-extend:<res>:per-2s` × (sent × 0.6 + added) ÷ 2; at
      // 4K a second sent counts 0.608 of one added (5.54 units).
      { identifier: "happywan-prime-extend:720p:per-2s:5.5u", credits: 1106, note: "default run: 5s added at 720p to a source of 10s or more — priced per second sent and added" },
      { identifier: "happywan-prime-extend:480p:per-2s:5.5u", credits: 550, note: "5s added at 480p to a source of 10s or more" },
      { identifier: "happywan-prime-extend:1080p:per-2s:5.5u", credits: 2211, note: "5s added at 1080p to a source of 10s or more" },
      { identifier: "happywan-prime-extend:4k:per-2s:5.54u", credits: 4061, note: "5s added at 4K to a 4K source of 10s or more" },
    ],
  },
  // Muse Video 2.0 extends ANY video from its tail (decided 2026-12-20): the
  // source's last 10 s sent as the model's previous video (`previous_video`),
  // no start image, 4–30 s added at 720p with its sound. Its own entry, so a
  // deployment can withhold or release it apart from Muse generation. Its
  // answer is read by its frames, and only its new seconds are joined onto the
  // whole source (`mayReturnSentClip`, the backend's extend recipe). Held per
  // second of video sent and added on its own row, the price of two seconds, a
  // second sent counting as one added (`MUSE_EXTEND_BILLS_SOURCE_SECONDS`), and
  // charged for the seconds its answer holds, never above the hold (decided
  // 2026-12-20).
  "muse-video-2-extend": {
    id: "muse-video-2-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Meta",
    maker: "meta",
    label: "Muse Video 2.0 Extend",
    series: "Muse",
    description: "Extend ANY video with Meta Muse Video 2.0: a 4–30s continuation with its sound, made from the source's last 10 seconds at 720p; only the new seconds are joined onto the whole source. It follows the prompt: describing a new subject or place can start a new shot. Held per second of video sent and added, charged for the seconds the model returns; the figure is the hold of the default run, 10s added to a source of 10s or more.",
    useCases: ["extend", "long-form"],
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 10,
    resolutions: ["720p"],
    pricing: [
      // The default run's hold (10 s added to a source of 10 s or more: 20 s
      // sent and added, 10 units of the two-second row). A run holds its own
      // seconds, `muse-video-2-extend:720p:per-2s` × (sent + added) ÷ 2, and is
      // charged for the seconds returned, never above that.
      { identifier: "muse-video-2-extend:720p:per-2s:10u", credits: 300, note: "default run: 10s added at 720p to a source of 10s or more — held per second sent and added, charged for the seconds returned" },
      { identifier: "muse-video-2-extend:720p:per-2s:7u", credits: 210, note: "4s added at 720p (the fewest) to a source of 10s or more" },
      { identifier: "muse-video-2-extend:720p:per-2s:20u", credits: 600, note: "30s added at 720p (the most) to a source of 10s or more" },
    ],
  },
  "seedance-2-0-extend": {
    id: "seedance-2-0-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2.0 Extend",
    series: "Seedance",
    description: "Extend ANY video with Seedance 2.0: 4–15s continuation (audio included), stitched into one seamless clip.",
    useCases: ["extend"],
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 8,
    resolutions: ["480p", "720p", "1080p"],
    pricing: [
      { identifier: "seedance-2-0-extend:8s:720p", credits: 625, note: "default 8s 720p — see :Ns:res variants for exact" },
      { identifier: "seedance-2-0-extend:8s:480p", credits: 288, note: "8s 480p" },
      { identifier: "seedance-2-0-extend:8s:1080p", credits: 1550, note: "8s 1080p" },
    ],
  },
  // Kling 4 extends ANY video with the same tail recipe, generated on Kling
  // 4.0 (`kling-4`, reference-to-video): its own entry, so a deployment can
  // withhold or release it apart from Kling 4.0 generation, and its own rows
  // (`tailExtendCreditId`), one per second added and resolution. Its sound is
  // always on (Kling 4.0 has no switch).
  "kling-4-extend": {
    id: "kling-4-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 4 Extend",
    series: "Kling",
    description: "Extend ANY video with Kling 4: 3–30s continuation (audio included), stitched into one seamless clip.",
    useCases: ["extend"],
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    defaultDuration: 5,
    resolutions: ["720p", "1080p"],
    pricing: [
      { identifier: "kling-4-extend:5s:720p", credits: 425, note: "default 5s 720p — see :Ns:res variants for exact" },
      { identifier: "kling-4-extend:5s:1080p", credits: 638, note: "5s 1080p" },
    ],
  },
  // Gemini Omni Flash 1.2 extends ANY 16:9 or 9:16 video from its tail
  // (decided 2026-11-17): the source's last 10 s go to fal's extend, which
  // returns them with the new seconds joined on; the run keeps the user's own
  // source and joins only the new seconds to it. Its own entry, so a
  // deployment can withhold it apart from Gemini Omni Flash 1.2 generation.
  // Charged per second sent and added on its own rows; each figure below is
  // a whole run's quote id (the whole 10 s window sent).
  "gemini-omni-flash-1-2-extend": {
    id: "gemini-omni-flash-1-2-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "Google",
    maker: "google",
    label: "Gemini Omni Flash 1.2 Extend",
    series: "Gemini",
    description: "Extend ANY 16:9 or 9:16 video with Gemini Omni Flash 1.2: a 3–10s continuation with sound, from 360p to 4K, of the source's last 10 seconds, joined onto it. Charged per second of video sent and added; the figure is the default run, 8s added at 720p to a source of 10s or more.",
    useCases: ["extend", "fast"],
    durations: [3, 4, 5, 6, 7, 8, 9, 10],
    defaultDuration: 8,
    resolutions: ["360p", "720p", "1080p", "4k"],
    pricing: [
      // Whole-run quotes (`geminiOmniExtendQuoteCreditId`) of runs that send
      // the whole 10 s window. A run is charged its own seconds: its sent row
      // per second sent plus its resolution's row per second added, the total
      // rounded up to the next 10.
      { identifier: "gemini-omni-flash-1-2-extend:720p:sent-10s:added-8s", credits: 390, note: "default run: 8s added at 720p to a source of 10s or more — priced per second sent and added" },
      { identifier: "gemini-omni-flash-1-2-extend:360p:sent-10s:added-3s", credits: 100, note: "3s added at 360p to a source of 10s or more (min)" },
      { identifier: "gemini-omni-flash-1-2-extend:1080p:sent-10s:added-8s", credits: 560, note: "8s added at 1080p to a source of 10s or more" },
      { identifier: "gemini-omni-flash-1-2-extend:4k:sent-10s:added-8s", credits: 1050, note: "8s added at 4K to a source of 10s or more" },
      { identifier: "gemini-omni-flash-1-2-extend:4k:sent-10s:added-10s", credits: 1300, note: "10s added at 4K to a source of 10s or more (max)" },
    ],
  },
  // PixVerse V6 extends ANY video natively (no tail recipe): the whole source
  // goes to its extend, which returns it with the new seconds joined on; the
  // run keeps the user's own source and joins only the new seconds to it. Its
  // own entry, so a deployment can withhold it apart from PixVerse V6 Max, and
  // its own rows (`pixverseExtendCreditId`): one per second added and quality,
  // `:audio` with sound (on unless turned off). `resolutions` is ascending
  // (repo convention); the default quality (720p) is the extend's own, as on
  // the other extend entries (`pixverseExtendQuality`), never declared here.
  "pixverse-v6-extend": {
    id: "pixverse-v6-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "PixVerse",
    maker: "pixverse",
    label: "PixVerse V6 Extend",
    series: "PixVerse",
    description: "Extend ANY video with PixVerse V6: 1–15s continuation at 360p to 1080p, with optional sound, joined onto your original clip.",
    useCases: ["extend"],
    durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 5,
    resolutions: ["360p", "540p", "720p", "1080p"],
    pricing: [
      { identifier: "pixverse-v6-extend:5s:720p:audio", credits: 120, note: "default 5s 720p with sound — see :Ns:quality and :Ns:quality:audio variants for exact" },
      { identifier: "pixverse-v6-extend:5s:720p", credits: 90, note: "5s 720p, no sound" },
      { identifier: "pixverse-v6-extend:5s:540p:audio", credits: 90, note: "5s 540p with sound" },
      { identifier: "pixverse-v6-extend:1s:360p", credits: 10, note: "1s 360p, no sound (min)" },
      { identifier: "pixverse-v6-extend:15s:1080p:audio", credits: 690, note: "15s 1080p with sound (max)" },
    ],
  },
  // Grok extends only its OWN clips: a completed Grok Imagine text-to-video
  // or image-to-video run of the same user, named by its task (KIE takes no
  // clip URL and no other model's task). It adds 6 or 10 s and returns the
  // source with them joined on, delivered as it is. Billed at the SOURCE's
  // resolution, which is never a lever — so no `resolutions` here: the run is
  // priced on the row the source check answers (`grokExtendCreditId`), and a
  // run whose source is not known yet is quoted at the dearer 720p row, the
  // row this entry leads with. Its own entry, so a deployment can withhold it
  // apart from Grok Imagine.
  "grok-extend": {
    id: "grok-extend",
    kind: "video",
    modes: ["extend"] as const,
    family: "xAI",
    maker: "xai",
    label: "Grok Imagine Extend",
    series: "Grok",
    description: "Extend a Grok Imagine video you made here (from text or an image) by 6 or 10 seconds, at the video's own resolution (480p or 720p).",
    useCases: ["extend"],
    durations: [6, 10],
    defaultDuration: 6,
    pricing: [
      { identifier: "grok-extend:6s:720p", credits: 70, note: "6s from a 720p source (the quote while the source is not known)" },
      { identifier: "grok-extend:6s:480p", credits: 40, note: "6s from a 480p source" },
      { identifier: "grok-extend:10s:480p", credits: 60, note: "10s from a 480p source" },
      { identifier: "grok-extend:10s:720p", credits: 120, note: "10s from a 720p source" },
    ],
  },
  "veo-1080p": {
    id: "veo-1080p",
    kind: "video",
    modes: ["video-upscale"] as const,
    family: "Google",
    maker: "google",
    label: "VEO 1080p Upscale",
    series: "VEO",
    description: "Upscale VEO output to 1080p.",
    useCases: ["upscale"],
    pricing: [{ identifier: "veo-1080p", credits: 20 }],
  },
  "veo-4k": {
    id: "veo-4k",
    kind: "video",
    modes: ["video-upscale"] as const,
    family: "Google",
    maker: "google",
    label: "VEO 4K Upscale",
    series: "VEO",
    description: "Upscale VEO output to 4K.",
    useCases: ["upscale", "high-res"],
    pricing: [{ identifier: "veo-4k", credits: 380 }],
  },
  // Seedance 2.5 Draft finalize (seedance-draft.ts): re-renders a Seedance 2.5
  // DRAFT as the same take at 1080p (the default) or 4K (decided 2026-12-19),
  // the size chosen with `targetResolution`. Priced per output second of the
  // draft at its size; a draft made with a reference VIDEO bills its `-ref`
  // rate on input + output seconds. A 4K finish costs what a 4K Seedance 2.5
  // generation of the same length costs. Only works on a completed Seedance
  // 2.5 draft.
  "seedance-2-5-hd": {
    id: "seedance-2-5-hd",
    kind: "video",
    modes: ["video-upscale"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seedance 2.5 HD (from draft)",
    series: "Seedance",
    description: "Finalize a Seedance 2.5 draft: the same take, frame for frame, re-rendered at 1080p or 4K.",
    useCases: ["upscale", "high-res"],
    resolutions: ["1080p", "4k"],
    defaultResolution: "1080p",
    pricing: [
      { identifier: "seedance-2-5-hd", credits: 3160, note: "default 8s at 1080p — see :Ns variants for exact" },
      { identifier: "seedance-2-5-hd:4s", credits: 1580, note: "4s draft at 1080p" },
      { identifier: "seedance-2-5-hd:8s", credits: 3160, note: "8s draft at 1080p" },
      { identifier: "seedance-2-5-hd:30s", credits: 11850, note: "30s draft at 1080p (max)" },
      { identifier: "seedance-2-5-hd:8s-ref", credits: 1900, note: "per-second rate of a draft made with a reference video, at 1080p; billed on input + output seconds" },
      { identifier: "seedance-2-5-hd:4s:4k", credits: 2510, note: "4s draft at 4K" },
      { identifier: "seedance-2-5-hd:8s:4k", credits: 5020, note: "8s draft at 4K" },
      { identifier: "seedance-2-5-hd:30s:4k", credits: 18830, note: "30s draft at 4K (max)" },
      { identifier: "seedance-2-5-hd:8s:4k-ref", credits: 3100, note: "per-second rate of a draft made with a reference video, at 4K; billed on input + output seconds" },
    ],
  },
  "topaz-video": {
    id: "topaz-video",
    kind: "video",
    modes: ["video-upscale"] as const,
    family: "Topaz",
    maker: "topaz-labs",
    label: "Topaz Video Upscale",
    series: "Topaz",
    description: "High-quality video upscale and enhancement to 720p, 1080p or 4K at 15–60 fps (frames are interpolated). Metered: the price is per Topaz unit, and a run uses a few units per output gigapixel.",
    useCases: ["upscale", "premium"],
    // Metered: a run holds its output-gigapixel ceiling and is charged the
    // Topaz units the provider reports, never above the hold.
    pricing: [{ identifier: "topaz-video:per-unit", credits: 40, note: "per Topaz unit (metered)" }],
  },
  // Topaz Rhea (decided 2026-11-24): Topaz's Rhea model, scaled so the output's
  // short side reaches the target, at the source's own frame rate and length.
  // Priced per second of the clip by the target's size; the hold is the
  // charge. Run by the platform as a step of other runs and reachable by
  // the API, never offered by the editor (`pickerHidden`).
  "topaz-rhea": {
    id: "topaz-rhea",
    kind: "video",
    modes: ["video-upscale"] as const,
    family: "Topaz",
    maker: "topaz-labs",
    label: "Topaz Rhea Upscale",
    series: "Topaz",
    description: "Topaz Rhea video upscale: the clip is scaled up to 4× so its short side reaches 720p, 1080p or 4K, at its own frame rate and length, delivered as H.264. Priced per second of the clip by the target size.",
    useCases: ["upscale", "premium"],
    resolutions: ["720p", "1080p", "4k"],
    defaultResolution: "1080p",
    pricing: [
      { identifier: "topaz-rhea:720p:per-sec", credits: 5, note: "per second of the clip at 720p" },
      { identifier: "topaz-rhea:1080p:per-sec", credits: 10, note: "per second of the clip at 1080p" },
      { identifier: "topaz-rhea:4k:per-sec", credits: 30, note: "per second of the clip at 4K" },
    ],
    pickerHidden: true,
  },
  // Nodaro Video Upscale (decided 2026-11-11): offered under the deployment's
  // own label, so it names no maker, and only where the deployment serves it
  // (the backend's house-model seam). Priced per second of the clip
  // (the clip's length rounded up to a whole second): each tier's row is the
  // price of FOUR seconds, so a per-second rate that is not a whole credit
  // still fits a whole-credit row, and a run is charged row × seconds ÷ 4,
  // rounded up once (`@nodaro/render-rules` nodaro-video-upscale-pricing.ts).
  "nodaro-video-upscale": {
    id: "nodaro-video-upscale",
    kind: "video",
    modes: ["video-upscale"] as const,
    family: "Nodaro Upscale",
    ownLabel: true,
    label: "Nodaro Video Upscale",
    series: "Nodaro Upscale",
    description: "Upscale any clip of up to 60 seconds and 50 MB, in one of two modes. Transparent (the default) keeps the clip's original colours and look, the safer choice for people and faces: 720p, 1080p, 2K or 4K, priced per second of the clip at its exact length. Sharp adds crisp detail, suiting objects, products, scenery and text more than people: 1080p, 2K or 4K, priced per whole second. Both keep the clip's shape, frame rate, length and sound. The listed price is one second of the clip at 1080p in Transparent.",
    useCases: ["upscale", "high-res"],
    // The tiers some mode takes: transparent 720p / 1080p / 2K / 4K (the short
    // side reaches the tier's), sharp 1080p / 2K / 4K (an output box,
    // 1920×1080, 2560×1440, 3840×2160, turned for a portrait clip). Which a
    // mode takes: `videoUpscaleResolutionsFor(provider, mode)`.
    resolutions: ["720p", "1080p", "2k", "4k"],
    defaultResolution: "1080p",
    // The first row is the listed price: the default mode's (Transparent) one second at 1080p.
    pricing: [
      { identifier: "nodaro-video-upscale:transparent:1080p:per-sec", credits: 10, note: "Transparent mode: per second of the clip at 1080p, at its exact length" },
      { identifier: "nodaro-video-upscale:transparent:720p:per-sec", credits: 5, note: "Transparent mode: per second of the clip at 720p, at its exact length" },
      { identifier: "nodaro-video-upscale:1080p:per-4s", credits: 15, note: "Sharp mode: per 4 seconds of the clip at 1080p; charged per whole second" },
      { identifier: "nodaro-video-upscale:2k:per-4s", credits: 30, note: "Sharp mode: per 4 seconds of the clip at 2K; charged per whole second" },
      { identifier: "nodaro-video-upscale:4k:per-4s", credits: 60, note: "Sharp mode: per 4 seconds of the clip at 4K; charged per whole second" },
      { identifier: "nodaro-video-upscale:transparent:2k:per-sec", credits: 30, note: "Transparent mode: per second of the clip at 2K, at its exact length" },
      { identifier: "nodaro-video-upscale:transparent:4k:per-sec", credits: 30, note: "Transparent mode: per second of the clip at 4K, at its exact length" },
    ],
  },

  // ── Motion transfer ──
  "motion-transfer": {
    id: "motion-transfer",
    kind: "video",
    modes: ["motion-transfer"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 2.6 Motion Transfer",
    series: "Kling",
    description: "Transfer the motion from a driving video onto a still subject. Kling 2.6 base.",
    useCases: ["motion-transfer"],
    durations: [5, 10, 15, 30],
    resolutions: ["720p", "1080p"],
    pricing: [
      { identifier: "motion-transfer", credits: 150, note: "10s 720p default" },
      { identifier: "motion-transfer:5s", credits: 80 },
      { identifier: "motion-transfer:10s", credits: 150 },
      { identifier: "motion-transfer:15s", credits: 230 },
      { identifier: "motion-transfer:30s", credits: 450 },
      { identifier: "motion-transfer:1080p:10s", credits: 230 },
      { identifier: "motion-transfer:720p:per-4s", credits: 126, note: "720p: per 4 seconds of the driving video; charged per whole second" },
      { identifier: "motion-transfer:1080p:per-4s", credits: 203, note: "1080p: per 4 seconds of the driving video; charged per whole second" },
    ],
  },
  "kling-3.0-motion": {
    id: "kling-3.0-motion",
    kind: "video",
    modes: ["motion-transfer"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling 3.0 Motion Transfer",
    series: "Kling",
    description: "Premium motion transfer via Kling 3.0.",
    useCases: ["motion-transfer", "premium"],
    durations: [5, 10, 15, 30],
    resolutions: ["720p", "1080p"],
    pricing: [
      { identifier: "kling-3.0-motion", credits: 300, note: "10s 720p default" },
      { identifier: "kling-3.0-motion:5s", credits: 150 },
      { identifier: "kling-3.0-motion:10s", credits: 300 },
      { identifier: "kling-3.0-motion:1080p:10s", credits: 500 },
      { identifier: "kling-3.0-motion:720p:per-4s", credits: 228, note: "720p: per 4 seconds of the driving video; charged per whole second" },
      { identifier: "kling-3.0-motion:1080p:per-4s", credits: 302, note: "1080p: per 4 seconds of the driving video; charged per whole second" },
    ],
  },
  // Wan Animate (decided 2026-11-12): catalog entries so a deployment's model
  // restriction can name them. Before, `models.allow` could not withhold them
  // while the Motion Transfer node and /v1/motion-transfer kept running them
  // beside the Kling models. Replace runs at three sizes; Move at 720p only (the
  // one size the provider takes for it). A size a model does not have (Move's
  // 480p / 580p, the route's 1080p) runs, and is charged, as 720p —
  // `defaultResolution`, the size `normalizeModelInput` moves it to
  // (`motionTransferResolution`), and the size a request naming none has always
  // run at. Each is charged per second of the driving video at its `:per-4s`
  // row, never below its flat row for the size it runs at.
  "wan-animate-move": {
    id: "wan-animate-move",
    kind: "video",
    modes: ["motion-transfer"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan Animate Move",
    series: "Wan",
    description: "Wan 2.2 Animate: moves the subject of a still image with the motion of a driving video.",
    useCases: ["motion-transfer", "cheap"],
    resolutions: ["720p"],
    defaultResolution: "720p",
    pricing: [
      // 720p first: the size Move runs at, so its default variant's price.
      { identifier: "wan-animate-move:720p", credits: 410, note: "720p, the only size it runs at" },
      { identifier: "wan-animate-move", credits: 255, note: "480p (runs, and is charged, as 720p)" },
      { identifier: "wan-animate-move:580p", credits: 330, note: "580p (runs, and is charged, as 720p)" },
      { identifier: "wan-animate-move:720p:per-4s", credits: 125, note: "per 4 seconds of the driving video, never below the 720p row; charged per whole second" },
    ],
  },
  "wan-animate-replace": {
    id: "wan-animate-replace",
    kind: "video",
    modes: ["motion-transfer"] as const,
    family: "Alibaba",
    maker: "alibaba",
    label: "Wan Animate Replace",
    series: "Wan",
    description: "Wan 2.2 Animate: replaces the person in a driving video with the subject of a still image, keeping the motion.",
    useCases: ["motion-transfer", "character-swap"],
    resolutions: ["480p", "580p", "720p"],
    defaultResolution: "720p",
    pricing: [
      { identifier: "wan-animate-replace", credits: 255, note: "480p" },
      { identifier: "wan-animate-replace:580p", credits: 330, note: "580p" },
      { identifier: "wan-animate-replace:720p", credits: 410, note: "720p" },
      { identifier: "wan-animate-replace:480p:per-4s", credits: 60, note: "480p: per 4 seconds of the driving video, never below the 480p row; charged per whole second" },
      { identifier: "wan-animate-replace:580p:per-4s", credits: 95, note: "580p: per 4 seconds of the driving video, never below the 580p row; charged per whole second" },
      { identifier: "wan-animate-replace:720p:per-4s", credits: 125, note: "720p: per 4 seconds of the driving video, never below the 720p row; charged per whole second" },
    ],
  },

  // ── Lip sync / talking-head ──
  "kling-avatar": {
    id: "kling-avatar",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling Avatar Standard",
    series: "Kling",
    description: "Lip-sync a still portrait to driving audio. Standard quality.",
    useCases: ["lip-sync", "talking-head"],
    pricing: [
      { identifier: "kling-avatar", credits: 380, note: "15s of audio — one :Ns row per whole second, 1-300s" },
      { identifier: "kling-avatar:1s", credits: 30, note: "1s (min)" },
      { identifier: "kling-avatar:15s", credits: 380, note: "15s" },
      { identifier: "kling-avatar:300s", credits: 7580, note: "5 min (max)" },
    ],
  },
  "kling-avatar-pro": {
    id: "kling-avatar-pro",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "Kuaishou",
    maker: "kuaishou",
    label: "Kling Avatar Pro",
    series: "Kling",
    description: "Premium lip-sync — better mouth shape and timing.",
    useCases: ["lip-sync", "talking-head", "premium"],
    pricing: [
      { identifier: "kling-avatar-pro", credits: 760, note: "15s of audio — one :Ns row per whole second, 1-300s" },
      { identifier: "kling-avatar-pro:1s", credits: 60, note: "1s (min)" },
      { identifier: "kling-avatar-pro:15s", credits: 760, note: "15s" },
      { identifier: "kling-avatar-pro:300s", credits: 15150, note: "5 min (max)" },
    ],
  },
  "infinitalk": {
    id: "infinitalk",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "InfiniTalk",
    maker: "meituan",
    label: "InfiniTalk",
    series: "InfiniTalk",
    description: "Audio-driven talking-head from a still image. 480p / 720p.",
    useCases: ["lip-sync", "talking-head"],
    resolutions: ["480p", "720p"],
    pricing: [
      { identifier: "infinitalk", credits: 450, note: "15s of audio at 720p (the default) — one :<resolution>:Ns row per whole second, 1-15s" },
      { identifier: "infinitalk:480p:1s", credits: 10, note: "480p, 1s (min)" },
      { identifier: "infinitalk:480p:15s", credits: 120, note: "480p, 15s (max)" },
      { identifier: "infinitalk:720p:1s", credits: 30, note: "720p, 1s (min)" },
      { identifier: "infinitalk:720p:15s", credits: 450, note: "720p, 15s (max)" },
    ],
  },
  "omnihuman-1-5": {
    id: "omnihuman-1-5",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "OmniHuman 1.5",
    series: "OmniHuman",
    description: "Premium prompt-directed talking avatar from a still image + audio. 720p / 1080p, up to 60s. People, pets, anime.",
    useCases: ["lip-sync", "talking-head", "premium"],
    resolutions: ["720p", "1080p"],
    pricing: [
      { identifier: "omnihuman-1-5", credits: 4050, note: "60s ceiling (no duration given)" },
      { identifier: "omnihuman-1-5:15s", credits: 1020 },
      { identifier: "omnihuman-1-5:30s", credits: 2030 },
      { identifier: "omnihuman-1-5:60s", credits: 4050 },
    ],
  },
  "longcat-avatar-1-6": {
    id: "longcat-avatar-1-6",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "LongCat",
    maker: "meituan",
    label: "LongCat Avatar 1.6",
    series: "LongCat",
    description: "Animate a portrait or illustrated character to speech or singing for 1–180 seconds. Optional motion and camera direction, repeatable seed and 25 fps output. Price shown for one second at 480p. Default resolution is 720p.",
    useCases: ["lip-sync", "talking-head", "singing"],
    resolutions: ["480p", "720p"],
    defaultResolution: "720p",
    pricing: [
      { identifier: "longcat-avatar-1-6:480p:per-second", credits: 15, note: "480p per second of audio, measured to 0.01 s" },
      { identifier: "longcat-avatar-1-6:720p:per-second", credits: 30, note: "720p per second of audio, measured to 0.01 s" },
    ],
  },
  // A different model from 1.5, offered beside it (decided 2026-11-11): one
  // image, 4 to 300 seconds of audio, 720p output, an optional prompt. It has
  // none of 1.5's levers — no speaker mask, no resolution, no fast mode, no
  // seed — so it declares no `resolutions` (`normalizeModelInput` drops one).
  // Charged per second of its audio at one rate (LIP_SYNC_AUDIO_RATES).
  "omnihuman-2-0": {
    id: "omnihuman-2-0",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "OmniHuman 2.0",
    series: "OmniHuman",
    description: "Talking avatar from one still image + audio, driven by the voice with an optional prompt for the scene, motion and camera. 720p, 4 seconds to 5 minutes, charged per second of audio.",
    useCases: ["lip-sync", "talking-head", "long-form"],
    pricing: [
      { identifier: "omnihuman-2-0:per-second", credits: 35, note: "per second of audio, rounded up; at least 4 seconds" },
    ],
  },
  "hailuo-avatar": {
    id: "hailuo-avatar",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "MiniMax",
    maker: "minimax",
    label: "Hailuo Avatar",
    series: "Hailuo",
    description: "MiniMax avatar lip-sync.",
    useCases: ["lip-sync", "talking-head"],
    pricing: [{ identifier: "hailuo-avatar", credits: 190 }],
    // Not wired in any provider / not in LIP_SYNC_PROVIDERS — hide from MCP
    // list_models so the lip_sync tool can't advertise a model its route
    // rejects with a 400. Re-expose when the provider lands.
    mcpHidden: true,
  },
  "sync-lipsync-v3": {
    id: "sync-lipsync-v3",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "Sync",
    maker: "sync-labs",
    label: "Sync Lipsync v3",
    series: "Sync",
    description: "Dub existing footage — re-syncs lips to a new audio track. Video input, billed per second.",
    useCases: ["lip-sync", "dubbing", "video-to-video"],
    pricing: [
      { identifier: "sync-lipsync-v3", credits: 20000, note: "5-min ceiling (no duration given)" },
      { identifier: "sync-lipsync-v3:15s", credits: 1000 },
      { identifier: "sync-lipsync-v3:30s", credits: 2000 },
      { identifier: "sync-lipsync-v3:60s", credits: 4000 },
      { identifier: "sync-lipsync-v3:120s", credits: 8000 },
      { identifier: "sync-lipsync-v3:300s", credits: 20000, note: "5-min ceiling" },
    ],
  },
  "volcengine-lipsync": {
    id: "volcengine-lipsync",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "Volcengine",
    maker: "bytedance",
    label: "Volcengine Lip Sync",
    series: "Volcengine",
    description: "Video-to-video AI dubbing — re-syncs lips to a new vocal track. Multi-speaker (scene detection + speaker ID) in basic mode. Video input, billed per second.",
    useCases: ["lip-sync", "dubbing", "video-to-video"],
    pricing: [
      { identifier: "volcengine-lipsync", credits: 6000, note: "5-min ceiling (no duration given) — one :Ns row per whole second, 1-300s" },
      { identifier: "volcengine-lipsync:1s", credits: 20, note: "1s (min)" },
      { identifier: "volcengine-lipsync:15s", credits: 300, note: "15s" },
      { identifier: "volcengine-lipsync:300s", credits: 6000, note: "5 min (max)" },
    ],
  },
  // LatentSync, HeyGen Lipsync Precision and Lipsync 2 Pro run on Replicate
  // (providers/replicate/lip-sync.ts). Listed so a deployment's model
  // restriction can name them (decided 2026-11-12). They take no size: the
  // result keeps the size of the video they are given. LatentSync holds the
  // bucket of its audio's length and is charged what the run used
  // (`isLipSyncChargedAtRunCost`, decided 2026-11-18).
  "latentsync": {
    id: "latentsync",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "LatentSync",
    maker: "bytedance",
    label: "LatentSync",
    series: "LatentSync",
    description: "Diffusion lip sync on an existing video — strong on singing and expressive vocals. Video input, charged by what the run uses.",
    useCases: ["lip-sync", "dubbing", "video-to-video"],
    pricing: [
      { identifier: "latentsync:15s", credits: 100, note: "hold — the run is charged what it used" },
      { identifier: "latentsync:30s", credits: 160, note: "hold" },
      { identifier: "latentsync:60s", credits: 280, note: "hold" },
      { identifier: "latentsync:120s", credits: 520, note: "hold" },
      { identifier: "latentsync:300s", credits: 1240, note: "hold, 5-min ceiling" },
    ],
  },
  "heygen-lipsync-precision": {
    id: "heygen-lipsync-precision",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "HeyGen",
    maker: "heygen",
    label: "HeyGen Lipsync Precision",
    series: "HeyGen",
    description: "Dub existing footage with precise lip sync to a new audio track. Video input, billed per second.",
    useCases: ["lip-sync", "dubbing", "video-to-video"],
    pricing: [
      { identifier: "heygen-lipsync-precision", credits: 10010, note: "5-min ceiling (no duration given)" },
      { identifier: "heygen-lipsync-precision:15s", credits: 510 },
      { identifier: "heygen-lipsync-precision:30s", credits: 1010 },
      { identifier: "heygen-lipsync-precision:60s", credits: 2010 },
      { identifier: "heygen-lipsync-precision:120s", credits: 4010 },
      { identifier: "heygen-lipsync-precision:300s", credits: 10010, note: "5-min ceiling" },
    ],
  },
  "lipsync-2-pro": {
    id: "lipsync-2-pro",
    kind: "video",
    modes: ["lip-sync"] as const,
    family: "Sync",
    maker: "sync-labs",
    label: "Lipsync 2 Pro",
    series: "Sync",
    description: "Studio-grade lip sync on existing footage, re-synced to a new audio track. Video input, billed per second.",
    useCases: ["lip-sync", "dubbing", "video-to-video", "premium"],
    pricing: [
      { identifier: "lipsync-2-pro", credits: 12490, note: "5-min ceiling (no duration given)" },
      { identifier: "lipsync-2-pro:15s", credits: 630 },
      { identifier: "lipsync-2-pro:30s", credits: 1250 },
      { identifier: "lipsync-2-pro:60s", credits: 2500 },
      { identifier: "lipsync-2-pro:120s", credits: 5000 },
      { identifier: "lipsync-2-pro:300s", credits: 12490, note: "5-min ceiling" },
    ],
  },
  // ── Video Depth ── (video-depth node; priced by the input clip's length via
  // videoDepthCreditId in video-depth.ts — `<provider>:<n>s`, one row per whole
  // second of the clip (`pricedClipSeconds`), representative rows below: `:1s` …
  // `:300s` on Video Depth Anything, `:1s` … `:80s` on Depth Anything per frame.
  // Bare row = the provider's longest clip: 300 s and 80 s.)
  "video-depth-anything": {
    id: "video-depth-anything",
    kind: "video",
    modes: ["video-depth"] as const,
    family: "Depth Anything",
    maker: "bytedance",
    label: "Video Depth Anything",
    series: "Depth Anything",
    description: "Temporally consistent depth video from any clip. Grayscale or colormapped, up to 2,400 frames or 300 seconds.",
    useCases: ["depth", "video-to-video", "compositing"],
    pricing: [
      { identifier: "video-depth-anything", credits: 6000, note: "5-min ceiling (no duration given)" },
      { identifier: "video-depth-anything:1s", credits: 20, note: "1s (min) — priced per second of the clip at this row's credits, the length rounded up after ignoring up to 0.05 s past a whole second" },
      { identifier: "video-depth-anything:15s", credits: 300, note: "15s" },
      { identifier: "video-depth-anything:60s", credits: 1200, note: "1 min" },
      { identifier: "video-depth-anything:300s", credits: 6000, note: "5-min ceiling (max)" },
    ],
  },
  "depth-anything-frames": {
    id: "depth-anything-frames",
    kind: "video",
    modes: ["video-depth"] as const,
    family: "Depth Anything",
    maker: "bytedance",
    label: "Depth Anything (per frame)",
    series: "Depth Anything",
    description: "Depth Anything v1 run on each frame. Grayscale or inferno colormap; may flicker between frames. Up to 80 s.",
    useCases: ["depth", "video-to-video"],
    pricing: [
      { identifier: "depth-anything-frames", credits: 160, note: "80s ceiling (no duration given)" },
      { identifier: "depth-anything-frames:1s", credits: 2, note: "1s (min) — priced per second of the clip at this row's credits, the length rounded up after ignoring up to 0.05 s past a whole second" },
      { identifier: "depth-anything-frames:15s", credits: 30, note: "15s" },
      { identifier: "depth-anything-frames:60s", credits: 120, note: "1 min" },
      { identifier: "depth-anything-frames:80s", credits: 160, note: "80s ceiling (max)" },
    ],
  },
  // Only public analysis modes belong in discovery. Comparison pricing stays
  // in video-analysis-pricing.ts for authorized runs.
  "lite-video-analysis": {
    id: "lite-video-analysis",
    kind: "video",
    modes: ["video-analysis"] as const,
    family: "Nodaro",
    maker: "nodaro",
    label: "Video Analysis (Lite)",
    series: "Video Analysis",
    description: "Get a shot list, camera moves and audio cues in one tuned pass with automated timing checks. Billed per started second.",
    useCases: ["video-analysis", "shot-list"],
    pricing: [
      { identifier: "video-analysis:lite:1s", credits: 141 },
      { identifier: "video-analysis:lite:60s", credits: 327 },
      { identifier: "video-analysis:lite:180s", credits: 436 },
      { identifier: "video-analysis:lite:360s", credits: 834 },
      { identifier: "video-analysis:lite:600s", credits: 1363, note: "10-min ceiling" },
    ],
  },
  "smart-video-analysis": {
    id: "smart-video-analysis",
    kind: "video",
    modes: ["video-analysis"] as const,
    family: "Nodaro",
    maker: "nodaro",
    label: "Video Analysis (Smart)",
    series: "Video Analysis",
    description: "Plan a recreation with multiple models and passes, plus automated checks for timing and continuity. Billed per started second.",
    useCases: ["video-analysis", "shot-list", "premium", "most-accurate"],
    pricing: [
      { identifier: "video-analysis:smart", credits: 2271, note: "10-min ceiling (no duration given)" },
      { identifier: "video-analysis:smart:1s", credits: 235 },
      { identifier: "video-analysis:smart:60s", credits: 544 },
      { identifier: "video-analysis:smart:180s", credits: 726 },
      { identifier: "video-analysis:smart:360s", credits: 1389 },
      { identifier: "video-analysis:smart:600s", credits: 2271, note: "10-min ceiling" },
    ],
  },
  // ── AI Audit (`video-audit`) ── a SEPARATE node from video-analysis (own
  // node type, own route in the private plugin): it re-watches a clip
  // against its analysis (auto-running a fast analysis first when none is
  // wired), applies video-verified corrections under guards, and returns a
  // disclosed report of what was checked, fixed, and left open. These two
  // rows exist for pricing/MCP-discovery visibility only — the node has no
  // model picker in V1, so their `modes` has no Models-tab mapping (see
  // model-tree.ts's MODE_TO_NODE) — they must never appear as selectable
  // "video-analysis" models. Their `series` ("AI Audit", their own line) only
  // names the line for filtering; the Models tab lists node-creatable models
  // alone, so it never surfaces them. Two credit families, chosen by
  // whether an analysis is wired into the node; the structural formula lives
  // in video-analysis-pricing.ts.
  "video-audit": {
    id: "video-audit",
    kind: "video",
    modes: ["video-audit"] as const,
    family: "Nodaro",
    maker: "nodaro",
    label: "AI Audit",
    series: "AI Audit",
    description: "Re-watches a clip against a wired analysis, applies video-verified corrections under guards, and returns a disclosed report of what changed. Billed per duration bucket.",
    useCases: ["video-audit", "qa", "shot-list", "verification"],
    pricing: [
      { identifier: "video-audit", credits: 1073, note: "10-min ceiling (no duration given)" },
      { identifier: "video-audit:60s", credits: 215 },
      { identifier: "video-audit:180s", credits: 290 },
      { identifier: "video-audit:360s", credits: 663 },
      { identifier: "video-audit:600s", credits: 1073, note: "10-min ceiling" },
    ],
  },
  "video-audit-auto": {
    id: "video-audit-auto",
    kind: "video",
    modes: ["video-audit"] as const,
    family: "Nodaro",
    maker: "nodaro",
    label: "AI Audit (with analysis run)",
    series: "AI Audit",
    description: "Same video-verified audit as AI Audit, but auto-runs a fast analysis first when none is wired in, then applies corrections under guards and returns a disclosed report. Billed per duration bucket.",
    useCases: ["video-audit", "qa", "shot-list", "verification", "auto-analysis"],
    pricing: [
      { identifier: "video-audit:auto", credits: 1953, note: "10-min ceiling (no duration given)" },
      { identifier: "video-audit:auto:60s", credits: 401 },
      { identifier: "video-audit:auto:180s", credits: 483 },
      { identifier: "video-audit:auto:360s", credits: 1197 },
      { identifier: "video-audit:auto:600s", credits: 1953, note: "10-min ceiling" },
    ],
  },
}

// =============================================================================
// AUDIO MODELS
// =============================================================================
// Languages each speech model is offered in. The three lists nest: Multilingual
// v2 ⊂ Flash v2.5 ⊂ v3.
const TTS_LANGS_MULTILINGUAL_V2 = [
  "en", "ja", "zh", "de", "hi", "fr", "ko", "pt", "it", "es", "id", "nl", "tr", "fil", "pl",
  "sv", "bg", "ro", "ar", "cs", "el", "fi", "hr", "ms", "sk", "da", "ta", "uk", "ru",
] as const
const TTS_LANGS_FLASH_V25 = [...TTS_LANGS_MULTILINGUAL_V2, "hu", "no", "vi"] as const
const TTS_LANGS_V3 = [
  ...TTS_LANGS_FLASH_V25,
  "he", "th", "bn", "ur", "fa", "sr", "lt", "lv", "et", "ka", "is", "ca", "af", "sw",
] as const
// Every lever the v2 families are sent today.
const TTS_LEVERS_V2 = ["stability", "similarity", "style", "speed", "speakerBoost"] as const
/**
 * ElevenLabs Dialogue v4's total-character cap across lines — ONE constant, so
 * the live probe's answer lands in one place. Measured 2026-10-06: a
 * 10,000-character v4 dialogue returned 200, voiced its last line and finished
 * whole in 130 s, well inside the funnel's 300 s timeout
 * (`DIALOGUE_GENERATION_TIMEOUT_MS`); decided 2026-10-07 to raise the cap to
 * that number, twice v3 dialogue's 5,000. Length pricing charges
 * `min(total, cap)`, so the same unit rows reach 10,000 characters without a
 * new row. ElevenLabs recommends ≤ 2,000 for quality on either model.
 */
const DIALOGUE_V4_MAX_CHARS = 10000
/**
 * ElevenLabs v4 Turbo's per-request character cap — ONE constant, so a change
 * of the owner's rule lands in one place. The vendor declares 10,000, the same
 * as v4 (`maximum_text_length_per_request`, measured 2026-10-07); live, both a
 * 10,000- and a 10,001-character request returned 200 (the vendor accepts over
 * its declared figure), so the platform clamps at the declared figure — the
 * smaller of the two. Decided 2026-10-07: the model takes that whole cap because
 * it ships priced per started 100 characters. An instance that still prices
 * speech flat charges the flat row for any length (the Text to Speech docs say so).
 */
const V4_TURBO_MAX_CHARS = 10000

/**
 * Gemini 3.8 (Flash-Lite, Flash) speech, one speaker: its own 70 voices, its
 * closed list of `<angle>` tone tags, a free-text style per line. No language
 * field, no timings, no neighbour text, no ElevenLabs levers. From the
 * provider's schema (2026-11-12); whether each tag is performed rather than
 * read aloud is to be checked on staging.
 */
const GEMINI_3_8_TTS_SHEET: TtsCapabilities = {
  audioTags: true,
  tagSyntax: "angle",
  tags: GEMINI_3_8_TONE_TAGS,
  ssmlBreaks: false,
  levers: [],
  languageCode: false,
  timestamps: false,
  stitching: false,
  maxChars: GEMINI_TTS_MAX_CHARS,
  // No picker: the language follows the text.
  languages: [],
  voices: GEMINI_3_8_TTS_VOICES,
  defaultVoice: GEMINI_3_8_DEFAULT_VOICE,
  direction: { styleMaxChars: TTS_DIRECTION_MAX_CHARS },
  ratePer1kChars: true,
  // Two-speaker dialogue (decided 2026-11-12): one or two voices, a style per line, filler words on request.
  dialogueSpeakers: 2,
  fillerWords: true,
  // A dialogue's file is chosen as one speaker's is: MP3 or the WAV as rendered (decided 2026-11-13).
  dialogueAnyOutputFormat: true,
}

/**
 * Gemini 3.1 Flash and 2.5 Pro speech, one speaker: 30 voices, `[square]`
 * tone tags written freely (sent as written), and the speaker's style, pace,
 * accent and audio profile. Otherwise as the 3.8 sheet.
 */
const GEMINI_3_1_TTS_SHEET: TtsCapabilities = {
  audioTags: true,
  ssmlBreaks: false,
  levers: [],
  languageCode: false,
  timestamps: false,
  stitching: false,
  maxChars: GEMINI_TTS_MAX_CHARS,
  languages: [],
  voices: GEMINI_3_1_TTS_VOICES,
  defaultVoice: GEMINI_3_1_DEFAULT_VOICE,
  direction: {
    styles: GEMINI_3_1_TTS_STYLES,
    paces: GEMINI_3_1_TTS_PACES,
    accents: GEMINI_3_1_TTS_ACCENTS,
    audioProfileMaxChars: TTS_DIRECTION_MAX_CHARS,
  },
  ratePer1kChars: true,
  // Two-speaker dialogue (decided 2026-11-12): one or two voices, the style, pace, accent and profile per speaker.
  dialogueSpeakers: 2,
  // A dialogue's file is chosen as one speaker's is: MP3 or the WAV as rendered (decided 2026-11-13).
  dialogueAnyOutputFormat: true,
}

const AUDIO_MODELS: Record<string, ModelCatalogEntry> = {
  // ── ElevenLabs TTS ──
  "elevenlabs-v3": {
    id: "elevenlabs-v3",
    kind: "audio",
    modes: ["tts"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs v3",
    series: "ElevenLabs",
    description: "Expressive ElevenLabs TTS — supports [audio tags] for emotion / pacing. Direct API.",
    useCases: ["tts", "voice-over", "narration", "expressive"],
    features: ["audio-tags", "voice-cloning"],
    pricing: [
      { identifier: "elevenlabs-v3", credits: 30 },
      { identifier: "elevenlabs-v3:per-100-chars", credits: 4, note: SPEECH_UNIT_PRICE_NOTE },
    ],
    tts: {
      audioTags: true,
      ssmlBreaks: false,
      levers: ["stability"],
      languageCode: true,
      timestamps: true, // measured 2026-10-06: /with-timestamps answers 200 at the same character cost
      // Rejects previous_text / next_text with a 400 (probed 2026-10-04).
      stitching: false,
      maxChars: 5000, // official cap (probed: 5,200 chars accepted; keep the clamp)
      languages: TTS_LANGS_V3,
    },
  },
  "elevenlabs-v4": {
    id: "elevenlabs-v4",
    kind: "audio",
    modes: ["tts"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs v4",
    series: "ElevenLabs",
    description: "Newest ElevenLabs TTS — [audio tags], stability and similarity control, up to 10,000 characters per request. Direct API.",
    useCases: ["tts", "voice-over", "narration", "expressive", "long-form"],
    features: ["audio-tags", "voice-cloning"],
    pricing: [
      { identifier: "elevenlabs-v4", credits: 30 },
      { identifier: "elevenlabs-v4:per-100-chars", credits: 4, note: SPEECH_UNIT_PRICE_NOTE },
    ],
    // The default speech model (DEFAULT_TTS_PROVIDER) carries the star.
    featured: true,
    tts: {
      audioTags: true,
      ssmlBreaks: false,
      levers: ["stability", "similarity"],
      languageCode: true,
      timestamps: true, // measured 2026-10-06: /with-timestamps answers 200 at the same character cost
      // Accepts previous_text / next_text (probed 2026-10-04).
      stitching: true,
      maxChars: 10000,
      // The curated picker, the same 46 as v3. The model itself lists 85
      // (it adds e.g. Cantonese, Maltese, Mongolian, Burmese, Uzbek); widening
      // the picker is its own change — it needs a name and a translation per language.
      languages: TTS_LANGS_V3,
    },
  },
  "elevenlabs-v4-turbo": {
    id: "elevenlabs-v4-turbo",
    kind: "audio",
    modes: ["tts"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs v4 Turbo",
    series: "ElevenLabs",
    description: "Faster, cheaper ElevenLabs v4 at lower fidelity — [audio tags], stability and similarity control, at Turbo's credit price. Prefer v4 when quality matters. Direct API.",
    useCases: ["tts", "voice-over", "narration", "expressive", "fast"],
    features: ["audio-tags", "voice-cloning"],
    // Flat per request at parity with Turbo v2.5 (what a run costs where length
    // pricing is off); per started 100 characters at Turbo's rate where it is on
    // (decided 2026-10-06).
    pricing: [
      { identifier: "elevenlabs-v4-turbo", credits: 15 },
      { identifier: "elevenlabs-v4-turbo:per-100-chars", credits: 2, note: SPEECH_UNIT_PRICE_NOTE },
    ],
    tts: {
      // Every value below was measured 2026-10-07 from live calls to eleven_v4_turbo.
      audioTags: true, // measured 2026-10-07: a tagged line → 200; Scribe hears no tag word spoken and lists [chuckles] as an audio event
      ssmlBreaks: false,
      levers: ["stability", "similarity"], // measured 2026-10-07: /v1/models can_use_style / can_use_speaker_boost both false, as v4; stability + similarity_boost → 200
      languageCode: true, // measured 2026-10-07: language_code "he" with Hebrew text → 200
      timestamps: true, // measured 2026-10-07: /with-timestamps answers 200 at the same character cost as the plain call
      stitching: true, // measured 2026-10-07: previous_text / next_text → 200, at the same character cost (context not billed)
      maxChars: V4_TURBO_MAX_CHARS,
      // The curated picker, the same 46 as v4 and v3 (the model lists 85; widening is its own change).
      languages: TTS_LANGS_V3, // measured 2026-10-07: all 46 present in the model's 85-language list
    },
  },
  "elevenlabs-turbo": {
    id: "elevenlabs-turbo",
    kind: "audio",
    modes: ["tts"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Turbo v2.5",
    series: "ElevenLabs",
    description: "Fast, cheap ElevenLabs TTS via the direct ElevenLabs API. Good for narration.",
    useCases: ["tts", "narration", "fast"],
    // The flat row carries no note (a "per 1K chars" note once described a
    // scaling that never existed; the minimum under length pricing is 8 units, 16).
    pricing: [
      { identifier: "elevenlabs-turbo", credits: 15 },
      { identifier: "elevenlabs-turbo:per-100-chars", credits: 2, note: SPEECH_UNIT_PRICE_NOTE },
    ],
    tts: {
      audioTags: false,
      ssmlBreaks: true,
      levers: TTS_LEVERS_V2,
      languageCode: true,
      timestamps: true, // measured 2026-10-06: /with-timestamps answers 200 at the same character cost
      // Measured 2026-10-06: the direct API accepts previous_text / next_text on this model (200).
      stitching: true,
      maxChars: 40000, // == eleven_flash_v2_5 (functionally equivalent)
      languages: TTS_LANGS_FLASH_V25,
    },
  },
  "elevenlabs-multilingual": {
    id: "elevenlabs-multilingual",
    kind: "audio",
    modes: ["tts"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Multilingual v2",
    series: "ElevenLabs",
    description: "Multi-language ElevenLabs TTS via the direct ElevenLabs API.",
    useCases: ["tts", "multilingual"],
    // The flat row carries no note (the old "per 1K chars" described a scaling that never existed).
    pricing: [
      { identifier: "elevenlabs-multilingual", credits: 30 },
      { identifier: "elevenlabs-multilingual:per-100-chars", credits: 4, note: SPEECH_UNIT_PRICE_NOTE },
    ],
    tts: {
      audioTags: false,
      ssmlBreaks: true,
      levers: TTS_LEVERS_V2,
      // The API reference: "This parameter is not supported for multilingual_v2 models."
      languageCode: false,
      timestamps: true, // measured 2026-10-06: /with-timestamps answers 200 at the same character cost
      // Measured 2026-10-06: the direct API accepts previous_text / next_text on this model (200).
      stitching: true,
      maxChars: 10000,
      languages: TTS_LANGS_MULTILINGUAL_V2,
    },
  },

  // ── Google Gemini TTS (through KIE) ──
  // One id per model for both lanes: the same KIE model takes one speaker
  // (Text to Speech) and two (Text to Dialogue), and dialogue costs the same per
  // character as one speaker (decided 2026-11-12) — so `tts` AND `dialogue`,
  // one sheet and one price row, the same rate by construction.
  // Named voices of their own (never ElevenLabs'), no language field (the
  // language follows the text), no timings, no neighbour text. Priced per
  // 1,000 characters on the same count as every speech model (decided
  // 2026-11-12, provisional until measured on staging); the flat row is the
  // price of 1,000 characters.
  "gemini-3-8-flash-lite-tts": {
    id: "gemini-3-8-flash-lite-tts",
    kind: "audio",
    modes: ["tts", "dialogue"] as const,
    family: "Google",
    maker: "google",
    label: "Gemini 3.8 Flash-Lite TTS",
    series: "Gemini",
    description: "Google's lightest Gemini speech model and the cheapest speech on the platform — 70 named voices grouped by use, its own tone tags (laugh, sigh, short pause and more) and a free-text style direction. The language follows the text; up to 10,000 characters per request. Also voices a dialogue of two speakers.",
    useCases: ["tts", "voice-over", "narration", "fast", "budget"],
    features: ["audio-tags"],
    pricing: [
      { identifier: "gemini-3-8-flash-lite-tts", credits: 4 },
      { identifier: "gemini-3-8-flash-lite-tts:per-1k-chars", credits: 4, note: SPEECH_PER_1K_PRICE_NOTE },
    ],
    tts: GEMINI_3_8_TTS_SHEET,
  },
  "gemini-3-8-flash-tts": {
    id: "gemini-3-8-flash-tts",
    kind: "audio",
    modes: ["tts", "dialogue"] as const,
    family: "Google",
    maker: "google",
    label: "Gemini 3.8 Flash TTS",
    series: "Gemini",
    description: "Google's Gemini 3.8 speech model — the same 70 voices, tone tags and free-text style direction as Flash-Lite, from the larger model of the generation. The language follows the text; up to 10,000 characters per request. Also voices a dialogue of two speakers.",
    useCases: ["tts", "voice-over", "narration", "expressive"],
    features: ["audio-tags"],
    pricing: [
      { identifier: "gemini-3-8-flash-tts", credits: 6 },
      { identifier: "gemini-3-8-flash-tts:per-1k-chars", credits: 6, note: SPEECH_PER_1K_PRICE_NOTE },
    ],
    // A one-off clone (`replica`, decided 2026-11-13) on 3.8 Flash alone: its Flash-Lite sibling refuses it.
    tts: { ...GEMINI_3_8_TTS_SHEET, replica: true },
  },
  "gemini-3-1-flash-tts": {
    id: "gemini-3-1-flash-tts",
    kind: "audio",
    modes: ["tts", "dialogue"] as const,
    family: "Google",
    maker: "google",
    label: "Gemini 3.1 Flash TTS",
    series: "Gemini",
    description: "Google's Gemini 3.1 speech model — 30 named voices, [audio tags] written freely, and a speaking style, pace, accent and audio profile for the speaker. The language follows the text; up to 10,000 characters per request. Also voices a dialogue of two speakers.",
    useCases: ["tts", "voice-over", "narration", "expressive"],
    features: ["audio-tags"],
    pricing: [
      { identifier: "gemini-3-1-flash-tts", credits: 13 },
      { identifier: "gemini-3-1-flash-tts:per-1k-chars", credits: 13, note: SPEECH_PER_1K_PRICE_NOTE },
    ],
    tts: GEMINI_3_1_TTS_SHEET,
  },
  "gemini-2-5-pro-tts": {
    id: "gemini-2-5-pro-tts",
    kind: "audio",
    modes: ["tts", "dialogue"] as const,
    family: "Google",
    maker: "google",
    label: "Gemini 2.5 Pro TTS",
    series: "Gemini",
    description: "Google's Gemini 2.5 Pro speech model — the same 30 voices, [audio tags] and speaker controls (style, pace, accent, audio profile) as Gemini 3.1 Flash TTS, from the Pro model. The language follows the text; up to 10,000 characters per request. Also voices a dialogue of two speakers.",
    useCases: ["tts", "voice-over", "narration", "expressive", "long-form"],
    features: ["audio-tags"],
    pricing: [
      { identifier: "gemini-2-5-pro-tts", credits: 16 },
      { identifier: "gemini-2-5-pro-tts:per-1k-chars", credits: 16, note: SPEECH_PER_1K_PRICE_NOTE },
    ],
    tts: GEMINI_3_1_TTS_SHEET,
  },
  "elevenlabs-dialogue": {
    id: "elevenlabs-dialogue",
    kind: "audio",
    // Its own mode, never "tts": the script shape (inputs[]) doesn't fit the
    // single-text generate_speech contract, so list_models must never offer
    // it there. The dialogue-capable MCP verb is `generate_dialogue`.
    modes: ["dialogue"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Dialogue v3",
    series: "ElevenLabs",
    description: "Multi-speaker dialogue via the direct ElevenLabs API — give it a script, it voices each role (any voice: premade, library, or cloned).",
    useCases: ["tts", "dialogue", "multi-speaker"],
    features: ["audio-tags", "voice-cloning"],
    // Flat per request, whatever the length (decided 2026-10-06: the old
    // "per 1K chars" note described a scaling that never existed).
    pricing: [
      { identifier: "elevenlabs-dialogue", credits: 25 },
      { identifier: "elevenlabs-dialogue:per-100-chars", credits: 4, note: SPEECH_UNIT_PRICE_NOTE },
    ],
    tts: {
      audioTags: true,
      ssmlBreaks: false,
      levers: ["stability"],
      // The dialogue route has offered exactly these three since it shipped
      // (routes/text-to-dialogue.ts). Kept as the platform's v3 dialogue contract.
      stabilitySteps: [0, 0.5, 1],
      languageCode: true,
      timestamps: true, // measured 2026-10-06: /with-timestamps answers 200 at the same character cost
      // The dialogue funnel does not read this field (its own lane; phase 2 declares
      // the v4 dialogue model's value). v3 underneath.
      stitching: false,
      // Total across lines. The documented 2,000 is a recommendation, not a
      // limit (2,500 and 5,000 both probed 200); capped like v3, the model underneath.
      maxChars: 5000,
      languages: TTS_LANGS_V3,
    },
  },
  "elevenlabs-dialogue-v4": {
    id: "elevenlabs-dialogue-v4",
    kind: "audio",
    // Its own mode, never "tts" — the same reason as v3 dialogue above.
    modes: ["dialogue"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Dialogue v4",
    series: "ElevenLabs",
    description: "Multi-speaker dialogue on ElevenLabs v4 — [audio tags], stability and similarity control. Direct API.",
    useCases: ["tts", "dialogue", "multi-speaker"],
    features: ["audio-tags", "voice-cloning"],
    // Flat per request, the same as v3 dialogue (decided 2026-10-06).
    pricing: [
      { identifier: "elevenlabs-dialogue-v4", credits: 25 },
      { identifier: "elevenlabs-dialogue-v4:per-100-chars", credits: 4, note: SPEECH_UNIT_PRICE_NOTE },
    ],
    tts: {
      audioTags: true,
      ssmlBreaks: false,
      levers: ["stability", "similarity"],
      languageCode: true,
      timestamps: true, // measured 2026-10-06: /with-timestamps answers 200 at the same character cost
      // Dialogue models never stitch neighbour text (the funnel does not read this).
      stitching: false,
      maxChars: DIALOGUE_V4_MAX_CHARS,
      // The curated picker, v3's 46 (v4 lists 85; widening is its own change).
      languages: TTS_LANGS_V3,
    },
  },

  // ── ElevenLabs voice utilities ──
  // (voice cloning was retired platform-wide on 2026-09-15 — no catalog entry,
  //  no price, no MCP tool; existing clones still resolve as TTS voice ids.)
  "elevenlabs-voice-design": {
    id: "elevenlabs-voice-design",
    kind: "audio",
    modes: ["voice-design"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Voice Design",
    series: "ElevenLabs",
    description: "Design a synthetic voice from a description (no reference clip needed).",
    useCases: ["voice-design", "synthetic"],
    pricing: [{ identifier: "elevenlabs-voice-design", credits: 50 }],
  },
  "elevenlabs-voice-changer": {
    id: "elevenlabs-voice-changer",
    kind: "audio",
    modes: ["voice-changer"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Voice Changer",
    series: "ElevenLabs",
    description: "Speech-to-speech: convert one voice to another while preserving prosody. Audio up to 5 minutes; priced per started 10 seconds of the audio.",
    useCases: ["voice-conversion", "dubbing"],
    pricing: [{ identifier: "elevenlabs-voice-changer:per-10s", credits: 10, note: "per started 10 seconds of the audio, up to 5 minutes" }],
  },
  "elevenlabs-stt": {
    id: "elevenlabs-stt",
    kind: "audio",
    modes: ["stt"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs STT",
    series: "ElevenLabs",
    description: "Speech-to-text with WORD-level timestamps (always on), speaker diarization and audio-event tags. The engine to use when the transcript feeds captions.",
    useCases: ["transcription", "stt", "captions"],
    features: ["word-timestamps", "diarization", "audio-events"],
    pricing: [{ identifier: "elevenlabs-stt", credits: 22 }],
  },
  "incredibly-fast-whisper": {
    id: "incredibly-fast-whisper",
    kind: "audio",
    modes: ["stt"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "Incredibly Fast Whisper",
    series: "Whisper",
    description: "Fast Whisper speech-to-text. Returns WORD-level timestamps when asked, so its transcript can feed captions.",
    useCases: ["transcription", "stt", "captions"],
    features: ["word-timestamps"],
    pricing: [{ identifier: "incredibly-fast-whisper", credits: 40 }],
  },
  "whisper": {
    id: "whisper",
    kind: "audio",
    modes: ["stt"] as const,
    family: "OpenAI",
    maker: "openai",
    label: "Whisper",
    series: "Whisper",
    description: "Whisper speech-to-text — PHRASE-level segments only, NO word timestamps. Fine for a transcript or a static subtitle; not for word-timed (kinetic) captions.",
    useCases: ["transcription", "stt"],
    pricing: [{ identifier: "whisper", credits: 40 }],
  },
  // NVIDIA's speech-to-text on KIE, priced per started minute of the file. Its
  // per-minute base fits no whole-credit row, so the row prices FOUR
  // minutes and a run is charged row × minutes ÷ 4, rounded up once
  // (`@nodaro/shared` credit-estimators/nemotron-transcribe.ts).
  "nemotron-3-5-transcribe": {
    id: "nemotron-3-5-transcribe",
    kind: "audio",
    modes: ["stt"] as const,
    family: "NVIDIA",
    maker: "nvidia",
    label: "Nemotron 3.5 Transcribe",
    series: "Nemotron",
    description: "NVIDIA speech-to-text in 40 languages, detected automatically, with a low word error rate. On request it returns WORD-level timestamps with a speaker label per word, so its transcript can feed captions; or it translates the speech instead (to or from English: other speech into English, or English speech into one of 31 languages), with no word timings. Files up to 60 minutes and 200 MB. Priced per started minute of the file, whatever the options; the listed price is four minutes.",
    useCases: ["transcription", "stt", "captions", "translation"],
    features: ["word-timestamps", "diarization", "translation"],
    pricing: [{ identifier: "nemotron-3-5-transcribe:per-4m", credits: 3, note: "per 4 minutes of the file; charged per started minute, the whole run rounded up" }],
  },
  "elevenlabs-isolation": {
    id: "elevenlabs-isolation",
    kind: "audio",
    modes: ["isolation"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Voice Isolation",
    series: "ElevenLabs",
    description: "Strip background noise / music from a vocal track. Audio up to 30 minutes; priced per started 10 seconds of the audio.",
    useCases: ["cleanup", "isolation"],
    pricing: [{ identifier: "elevenlabs-isolation:per-10s", credits: 10, note: "per started 10 seconds of the audio, up to 30 minutes" }],
  },
  "elevenlabs-dubbing": {
    id: "elevenlabs-dubbing",
    kind: "audio",
    modes: ["dubbing"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Dubbing",
    series: "ElevenLabs",
    description: "Translate + dub audio or a whole video into a new language — video in, dubbed video out. Async.",
    useCases: ["dubbing", "multilingual"],
    pricing: [{ identifier: "elevenlabs-dubbing", credits: 260, note: "per minute of the dubbed span (min 1)" }],
  },
  "elevenlabs-dubbing-v2": {
    id: "elevenlabs-dubbing-v2",
    kind: "audio",
    modes: ["dubbing"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Dubbing v2",
    series: "ElevenLabs",
    description: "Translate + dub audio or a whole video into a new language — video in, dubbed video out. Async.",
    useCases: ["dubbing", "multilingual"],
    pricing: [{ identifier: "elevenlabs-dubbing-v2", credits: 1100, note: "per minute of the dubbed span (min 1)" }],
  },
  "elevenlabs-forced-alignment": {
    id: "elevenlabs-forced-alignment",
    kind: "audio",
    modes: ["forced-alignment"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Forced Alignment",
    series: "ElevenLabs",
    description: "Align an existing transcript to audio with word-level timestamps.",
    useCases: ["alignment", "captions"],
    pricing: [{ identifier: "elevenlabs-forced-alignment", credits: 30 }],
  },

  // ── ElevenLabs SFX ──
  "elevenlabs-sfx": {
    id: "elevenlabs-sfx",
    kind: "audio",
    modes: ["sfx"] as const,
    family: "ElevenLabs",
    maker: "elevenlabs",
    label: "ElevenLabs Sound Effects",
    series: "ElevenLabs",
    description: "Generate short sound effects from a text prompt.",
    useCases: ["sfx", "ambient"],
    // Priced per whole second asked for (`elevenlabs-sfx:<n>s`, 1–30 s, rounded
    // up — textToAudioCreditId); representative rows, every second has its own.
    // First row = the default variant (a request with no duration bills 5 s).
    pricing: [
      { identifier: "elevenlabs-sfx:5s", credits: 5, note: "5s — also the price when no duration is set; 1 credit per second, rounded up" },
      { identifier: "elevenlabs-sfx:1s", credits: 1, note: "1s (min)" },
      { identifier: "elevenlabs-sfx:10s", credits: 10, note: "10s" },
      { identifier: "elevenlabs-sfx:30s", credits: 30, note: "30s (max)" },
    ],
  },

  // ── The default engines of Video SFX and Audio Separation ──
  // Listed so a model restriction can name them beside the Seed Audio 1.5
  // models those nodes also run: a node that runs catalog models runs no model
  // a restriction cannot name. Their rows are the ones each node reserves today.
  "replicate-mmaudio": {
    id: "replicate-mmaudio",
    kind: "audio",
    modes: ["video-to-audio"] as const,
    family: "MMAudio",
    maker: "sony",
    label: "MMAudio",
    series: "MMAudio",
    description: "Synchronized sound effects, foley and ambience for a video clip, from an optional prompt.",
    useCases: ["sfx", "foley", "ambient"],
    // One row per clip-length bucket (`replicate-mmaudio:<bucket>s`); the bare id is the 8 s bucket.
    pricing: [
      { identifier: "replicate-mmaudio", credits: 10, note: "up to 8 s of video" },
      { identifier: "replicate-mmaudio:30s", credits: 20, note: "up to 30 s" },
      { identifier: "replicate-mmaudio:300s", credits: 110, note: "up to 300 s (max)" },
    ],
  },
  "audio-separation": {
    id: "audio-separation",
    kind: "audio",
    modes: ["separation"] as const,
    family: "Demucs",
    maker: "meta",
    label: "Demucs",
    series: "Demucs",
    description: "Separate any audio into vocals and instrumental, or into full stems (drums, bass, other, guitar, piano).",
    useCases: ["separation", "stems"],
    pricing: [
      { identifier: "audio-separation", credits: 30, note: "vocals and instrumental, fast" },
      { identifier: "audio-separation:best", credits: 80, note: "vocals and instrumental, best quality" },
      { identifier: "audio-separation:stems", credits: 60, note: "full stems" },
    ],
  },

  // ── Seed Audio 1.5 (ByteDance, on KIE): four models on four audio nodes ──
  // Priced per second of output (`<id>:<n>s`, @nodaro/shared seed-audio.ts);
  // representative rows, every billed length has its own. First row = the
  // default (the hold for a run whose length is not known before it runs).
  "seed-audio-1-5": {
    id: "seed-audio-1-5",
    kind: "audio",
    modes: ["scene-audio"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seed Audio 1.5",
    series: "Seed Audio",
    description: "A whole scene from one prompt: the spoken lines (in quotes), sound effects and music on a timeline, with up to 6 reference voices or one scene image. MP3 or WAV.",
    useCases: ["dialogue", "scene", "sfx", "music"],
    pricing: [
      { identifier: "seed-audio-1-5", credits: 68, note: "held at 60 s (the 60 s row); charged for the seconds delivered, rounded up (1.125 a second)" },
      { identifier: "seed-audio-1-5:20s", credits: 23, note: "20 s delivered" },
      { identifier: "seed-audio-1-5:180s", credits: 203, note: "180 s (max)" },
    ],
  },
  "seed-audio-1-5-v2a": {
    id: "seed-audio-1-5-v2a",
    kind: "audio",
    modes: ["video-to-audio"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seed Audio 1.5 Video to Audio",
    series: "Seed Audio",
    description: "A soundtrack for a 4–360 s video: speech (the prompt quotes the lines), sound effects and music, with up to 6 reference voices, laid over the video.",
    useCases: ["sfx", "soundtrack", "dialogue"],
    pricing: [
      { identifier: "seed-audio-1-5-v2a", credits: 68, note: "a 10 s video (the 10 s row); per second of the video, rounded up (6.75 a second)" },
      { identifier: "seed-audio-1-5-v2a:60s", credits: 405, note: "60 s video" },
      { identifier: "seed-audio-1-5-v2a:360s", credits: 2430, note: "360 s (max)" },
    ],
  },
  "seed-audio-1-5-dubbing": {
    id: "seed-audio-1-5-dubbing",
    kind: "audio",
    modes: ["dubbing"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seed Audio 1.5 Dubbing",
    series: "Seed Audio",
    description: "Dub a 4–360 s video whose speech is Chinese or English into one of 30 languages; the dubbed speech replaces the video's sound.",
    useCases: ["dubbing", "multilingual"],
    pricing: [
      { identifier: "seed-audio-1-5-dubbing", credits: 45, note: "a 10 s video (the 10 s row); per second of the video, rounded up (4.5 a second)" },
      { identifier: "seed-audio-1-5-dubbing:60s", credits: 270, note: "60 s video" },
      { identifier: "seed-audio-1-5-dubbing:360s", credits: 1620, note: "360 s (max)" },
    ],
  },
  "seed-audio-1-5-separation": {
    id: "seed-audio-1-5-separation",
    kind: "audio",
    modes: ["separation"] as const,
    family: "Bytedance",
    maker: "bytedance",
    label: "Seed Audio 1.5 Separation",
    series: "Seed Audio",
    description: "Split 2–360 s of MP3 or WAV into dialogue or vocals, sound effects and music, or into the tracks a prompt describes.",
    useCases: ["separation", "stems", "cleanup"],
    pricing: [
      { identifier: "seed-audio-1-5-separation", credits: 68, note: "a 60 s clip into 3 tracks (the 180 s row); per started 10 track-seconds of every returned track (0.375 a second)" },
      { identifier: "seed-audio-1-5-separation:30s", credits: 12, note: "a 10 s clip into 3 tracks" },
      { identifier: "seed-audio-1-5-separation:1080s", credits: 405, note: "360 s into 3 tracks" },
    ],
  },

  // ── Suno music ──
  "suno": {
    id: "suno",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno v4",
    series: "Suno",
    dataValue: "V4",
    description: "Suno v4 music generation — full songs with vocals, multiple genres.",
    useCases: ["music", "song", "vocals"],
    pricing: [{ identifier: "suno", credits: 30, note: "per generation" }],
  },
  // Suno v4.5, v4.5 All and v4.5+ (decided 2026-11-12): listed so a
  // deployment's model restriction can name them, each with a price row of its
  // own (SUNO_VERSION_CREDIT_KEYS) at the price those runs were charged before.
  "suno-v4_5": {
    id: "suno-v4_5",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno v4.5",
    series: "Suno",
    dataValue: "V4_5",
    description: "Suno v4.5 — improved quality and coherence over v4.",
    useCases: ["music", "song", "vocals"],
    pricing: [{ identifier: "suno-v4_5", credits: 30, note: "per generation" }],
  },
  "suno-v4_5all": {
    id: "suno-v4_5all",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno v4.5 All",
    series: "Suno",
    dataValue: "V4_5ALL",
    description: "Suno v4.5 All — full instrument and vocal generation.",
    useCases: ["music", "song", "vocals"],
    pricing: [{ identifier: "suno-v4_5all", credits: 30, note: "per generation" }],
  },
  "suno-v4_5plus": {
    id: "suno-v4_5plus",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno v4.5 Plus",
    series: "Suno",
    dataValue: "V4_5PLUS",
    description: "Suno v4.5 Plus — richer production than v4.5.",
    useCases: ["music", "song", "vocals"],
    pricing: [{ identifier: "suno-v4_5plus", credits: 30, note: "per generation" }],
  },
  "suno-v5": {
    id: "suno-v5",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno v5",
    series: "Suno",
    dataValue: "V5",
    description: "Suno v5 — better vocal quality than v4, more genres. Same price.",
    useCases: ["music", "song", "vocals", "premium"],
    pricing: [{ identifier: "suno-v5", credits: 30, note: "per generation" }],
  },
  "suno-v5_5": {
    id: "suno-v5_5",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno v5.5",
    series: "Suno",
    dataValue: "V5_5",
    description: "Suno v5.5 — improved audio quality and expressiveness over v5.",
    useCases: ["music", "song", "vocals", "premium"],
    pricing: [{ identifier: "suno-v5_5", credits: 30, note: "per generation" }],
  },
  "suno-v6_1": {
    id: "suno-v6_1",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno V6.1",
    series: "Suno",
    dataValue: "V6_1",
    description: "Suno V6.1 — Clearer vocals and tighter control over song structure.",
    useCases: ["music", "song", "vocals"],
    pricing: [{ identifier: "suno-v6_1", credits: 30, note: "per generation" }],
  },
  "suno-v6_1_wild": {
    id: "suno-v6_1_wild",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno V6.1 Wild",
    series: "Suno",
    dataValue: "V6_1_WILD",
    description: "Suno V6.1 Wild — More varied arrangements and vocal performances for exploring a song idea.",
    useCases: ["music", "song", "vocals"],
    pricing: [{ identifier: "suno-v6_1_wild", credits: 30, note: "per generation" }],
  },
  "suno-v6": {
    id: "suno-v6",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno V6",
    series: "Suno",
    dataValue: "V6",
    description: "Suno V6 — greater musical expression with more natural vocals and richer details. Used when the API omits the model.",
    useCases: ["music", "song", "vocals", "premium"],
    pricing: [{ identifier: "suno-v6", credits: 30, note: "per generation" }],
    featured: true,
  },
  "suno-v6_wild": {
    id: "suno-v6_wild",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno V6 Wild",
    series: "Suno",
    dataValue: "V6_WILD",
    description: "Suno V6 Wild — pushes creative boundaries for bolder, more distinctive musical expression; more varied, less predictable results.",
    useCases: ["music", "song", "vocals", "experimental"],
    pricing: [{ identifier: "suno-v6_wild", credits: 30, note: "per generation" }],
  },
  "suno-v6_mini": {
    id: "suno-v6_mini",
    kind: "audio",
    modes: ["music"] as const,
    family: "Suno",
    maker: "suno",
    label: "Suno V6 Mini",
    series: "Suno",
    dataValue: "V6_MINI",
    description: "Suno V6 Mini — lightweight and fast, balancing quality and speed for effortless creation.",
    useCases: ["music", "song", "vocals", "fast"],
    pricing: [{ identifier: "suno-v6_mini", credits: 30, note: "per generation" }],
  },
}

// =============================================================================
// COMBINED CATALOG
// =============================================================================
export const MODEL_CATALOG: Record<string, ModelCatalogEntry> = {
  ...IMAGE_MODELS,
  ...VIDEO_MODELS,
  ...AUDIO_MODELS,
}

/**
 * Lookup helpers for MCP and the future frontend migration.
 */
export function listModels(filter?: {
  kind?: ModelKind
  mode?: ModelMode
  family?: string
}): ModelCatalogEntry[] {
  // A model the platform runs on its own is offered nowhere (`pickerHidden`).
  const all = Object.values(MODEL_CATALOG).filter((m) => m.pickerHidden !== true)
  if (!filter) return all
  const keep = (m: ModelCatalogEntry, byMode: boolean): boolean => {
    if (filter.kind && m.kind !== filter.kind) return false
    if (!byMode) return false
    if (filter.family && m.family.toLowerCase() !== filter.family.toLowerCase()) return false
    return true
  }
  const listed = all.filter((m) => keep(m, !filter.mode || m.modes.includes(filter.mode)))
  // The lip-sync filter answers with EVERY model the Lip Sync node takes (decided 2026-11-24): the models of
  // the lip-sync mode, then the node's own list (`LIP_SYNC_PROVIDERS`: the video models it runs a portrait and a
  // voice through, whose own `modes` stay their video modes), in that list's order, each once.
  if (filter.mode === "lip-sync") {
    const ids = new Set(listed.map((m) => m.id))
    for (const id of LIP_SYNC_PROVIDERS) {
      const m = MODEL_CATALOG[id]
      if (m && !ids.has(id) && m.pickerHidden !== true && keep(m, true)) {
        listed.push(m)
        ids.add(id)
      }
    }
  }
  return listed
}


/**
 * Group entries by family, returning a stable order.
 * Returns Array<{ family: string; models: ModelCatalogEntry[] }>.
 */
export function groupByFamily(
  entries: ModelCatalogEntry[],
): Array<{ family: string; models: ModelCatalogEntry[] }> {
  const groups = new Map<string, ModelCatalogEntry[]>()
  for (const m of entries) {
    const list = groups.get(m.family)
    if (list) list.push(m)
    else groups.set(m.family, [m])
  }
  return Array.from(groups.entries()).map(([family, models]) => ({ family, models }))
}

export const MODEL_KINDS = ["image", "video", "audio"] as const satisfies readonly ModelKind[]

/**
 * The Image / Video / Audio envelope every model-discovery surface renders
 * (`GET /v1/models`, MCP `list_models`): each model is filed under ITS OWN
 * kind, then by vendor family within that kind — so a vendor that ships more
 * than one kind (Google: Imagen + VEO, ByteDance: Seedream + Seedance, …)
 * appears once per kind it actually ships.
 *
 * This is the ONE grouping both surfaces call. Grouping by family first and
 * letting the family's first model pick the section filed every VEO, Seedance,
 * Wan and ByteDance video model under "image" whenever the call carried no
 * `kind` filter (#1332) — an explicit `kind` pre-filtered the list and hid it.
 * Empty sections are omitted; section order is fixed image → video → audio.
 */
export function groupByKindAndFamily(
  entries: ModelCatalogEntry[],
): Array<{ kind: ModelKind; families: Array<{ family: string; models: ModelCatalogEntry[] }> }> {
  return MODEL_KINDS
    .map((kind) => ({ kind, families: groupByFamily(entries.filter((m) => m.kind === kind)) }))
    .filter((section) => section.families.length > 0)
}

export function getModel(id: string): ModelCatalogEntry | undefined {
  return MODEL_CATALOG[id]
}

// =============================================================================
// Per-model input validation
// =============================================================================
export type ValidationField =
  | "aspectRatio"
  | "resolution"
  | "quality"
  | "duration"

export interface ModelValidationIssue {
  field: ValidationField
  message: string
  allowed: readonly (string | number)[] | null
}

/**
 * Validate that the user's lever values are supported by the chosen model.
 *
 * Returns null on success or the FIRST issue found. We surface a single issue
 * rather than collecting all so the agent doesn't get a wall of complaints —
 * fix one thing, retry. Order: aspectRatio → resolution → quality → duration.
 *
 * Semantics:
 * - If the field is undefined, it's never an issue.
 * - If the catalog entry doesn't list a corresponding lever (e.g. base
 *   nano-banana has no `resolutions`), passing that field IS an issue —
 *   silently dropping it has caused two bugs already.
 * - If the value is in the allow list, it's valid.
 *
 * Unknown model ids are NOT flagged here — the route handler / Zod model
 * enum is the right gate for that. We just skip validation.
 */
export function validateModelInput(
  modelId: string,
  input: {
    aspectRatio?: string
    resolution?: string
    quality?: string
    duration?: number
  },
): ModelValidationIssue | null {
  const m = MODEL_CATALOG[modelId]
  if (!m) return null

  if (input.aspectRatio !== undefined) {
    if (!m.aspectRatios) {
      return {
        field: "aspectRatio",
        message: `Model "${modelId}" does not have an aspect_ratio lever — omit it.`,
        allowed: null,
      }
    }
    if (!m.aspectRatios.includes(input.aspectRatio)) {
      return {
        field: "aspectRatio",
        message: `Model "${modelId}" does not support aspect_ratio "${input.aspectRatio}". Supported: ${m.aspectRatios.join(", ")}.`,
        allowed: m.aspectRatios,
      }
    }
  }

  if (input.resolution !== undefined) {
    if (!m.resolutions) {
      return {
        field: "resolution",
        message: `Model "${modelId}" does not have a resolution lever — omit it.`,
        allowed: null,
      }
    }
    if (!m.resolutions.includes(input.resolution)) {
      return {
        field: "resolution",
        message: `Model "${modelId}" does not support resolution "${input.resolution}". Supported: ${m.resolutions.join(", ")}.`,
        allowed: m.resolutions,
      }
    }
  }

  if (input.quality !== undefined) {
    if (!m.qualities) {
      return {
        field: "quality",
        message: `Model "${modelId}" does not have a quality lever — omit it.`,
        allowed: null,
      }
    }
    if (!m.qualities.includes(input.quality)) {
      return {
        field: "quality",
        message: `Model "${modelId}" does not support quality "${input.quality}". Supported: ${m.qualities.join(", ")}.`,
        allowed: m.qualities,
      }
    }
  }

  if (input.duration !== undefined) {
    if (!m.durations) {
      return {
        field: "duration",
        message: `Model "${modelId}" does not have a duration lever — omit it.`,
        allowed: null,
      }
    }
    // Auto (-1) is a legal value for the providers that accept it — it is a
    // capability of the model, not a member of its seconds list.
    const isAuto = m.autoDuration === true && isAutoVideoDuration(input.duration)
    if (!isAuto && !m.durations.includes(input.duration)) {
      return {
        field: "duration",
        message: `Model "${modelId}" does not support duration ${input.duration}s. Supported: ${m.durations.join(", ")}s.`,
        allowed: m.durations,
      }
    }
  }

  return null
}

/**
 * The resolution a Flux 2 model should land on when its stored value is absent
 * or invalid. Flux 2 exposes ascending megapixel options ("0.5 MP"…"4 MP"), so
 * snapping to `options[0]` would silently downgrade every node to the cheapest
 * tier; each variant has a sensible mid default instead. A model can also
 * declare one (`defaultResolution`, Gemini Omni Flash 1.2: its cheapest tier is
 * a 360p preview). Returns undefined for every other model (they snap to
 * `options[0]` normally).
 */
export function defaultResolutionFor(modelId: string): string | undefined {
  const declared = MODEL_CATALOG[modelId]?.defaultResolution
  if (declared) return declared
  if (!isFlux2Model(modelId)) return undefined
  return modelId === "flux-2-klein" ? "1 MP" : "2 MP"
}

/**
 * True when two option values denote the same setting written differently.
 * Handles case/whitespace ("4k" vs "4K") and the megapixel form Flux 2 stores
 * as a bare count ("1") against the catalog's display form ("1 MP").
 */
function sameOptionValue(a: string | number, b: string | number): boolean {
  if (a === b) return true
  const norm = (v: string | number) =>
    String(v).trim().toLowerCase().replace(/\s*mp$/, "").replace(/\s+/g, "")
  const na = norm(a)
  const nb = norm(b)
  if (na === nb) return true
  // Numeric equivalence so "1" matches "1.0" and " 1 MP".
  const fa = Number(na)
  const fb = Number(nb)
  return Number.isFinite(fa) && Number.isFinite(fb) && fa === fb
}

/** Every lever `normalizeModelInput` can correct, as an adjustment names it. */
export const MODEL_INPUT_ADJUSTMENT_FIELDS = [
  "aspectRatio", "resolution", "quality", "duration", "background",
  "outputFormat", "gifFrames", "gifFrameDurationMs", "svgLevel", "imageSetCount",
  // A video model's frame rate (catalog `frameRates`, LTX 2.5).
  "fps",
  // A video model's HDR setting (catalog `hdr`, Kling 4.0).
  "dynamicRange",
  // A retired video model id, run as the model it became (`RETIRED_VIDEO_PROVIDERS`,
  // the notice in retired-model-notice.ts): `from` the id named, `to` the id that runs.
  "provider",
  // A retired VEO Extend tier, run as Lite (`RETIRED_VEO_EXTEND_TIERS`, the notice in
  // retired-model-notice.ts): `from` the tier named, as sent, `to` the tier that runs (`lite`).
  "model",
] as const
export type ModelInputAdjustmentField = (typeof MODEL_INPUT_ADJUSTMENT_FIELDS)[number]

/** The pixel size of every frame of a GIF the platform asks for: a GIF is square. */
export const IMAGE_GIF_FRAME_SIZE = 512

/** The output formats that take no inpainting mask: the image routes refuse a mask with them (a 400). */
export const MASKLESS_OUTPUT_FORMATS: readonly string[] = ["gif", "svg"]

/**
 * The output formats that keep a transparent background; with any other a
 * transparent one becomes `auto`. `auto` (Nano Banana 3's default) keeps it:
 * the model then writes a PNG.
 */
export const TRANSPARENT_OUTPUT_FORMATS: readonly string[] = ["png", "webp", "auto"]

/**
 * The format a model writes when a request names none: its catalog
 * `outputFormats` first, PNG for a model with no such list or an id the
 * catalog does not hold. A request naming this format is sent with no format
 * at all, so it is exactly the request of one naming none. Pure.
 */
export function defaultOutputFormatOf(modelId: string | undefined): string {
  const entry = modelId !== undefined && Object.prototype.hasOwnProperty.call(MODEL_CATALOG, modelId) ? MODEL_CATALOG[modelId] : undefined
  return entry?.outputFormats?.[0] ?? "png"
}

/** One correction `normalizeModelInput` made, for disclosure to the user. */
export interface ModelInputAdjustment {
  field: ModelInputAdjustmentField
  /** The value that was asked for. */
  from: string | number
  /** What it became — `undefined` means the lever was dropped entirely. */
  to: string | number | undefined
  reason: string
}

export interface NormalizedModelInput {
  aspectRatio?: string
  resolution?: string
  quality?: string
  duration?: number
  background?: string
  outputFormat?: string
  gifFrames?: number
  gifFrameDurationMs?: number
  svgLevel?: string
  /** The images a set asks for (2 to 10), on a model that makes sets (`imageSet`); undefined for one image. */
  imageSetCount?: number
  /** `"sdr"` / `"hdr"` on a video model with an HDR setting (catalog `hdr`); undefined on every other model. */
  dynamicRange?: string
  /** Empty when the input was already valid. */
  adjustments: ModelInputAdjustment[]
}

/** A source image's pixel size as it is DISPLAYED (EXIF orientation applied). */
export interface SourceImageSize {
  width: number
  height: number
}

/** What a request knows beyond its own levers. */
export interface ModelInputContext {
  /**
   * The image an image-to-image or edit request transforms. Only read to
   * resolve "auto" on a model without a native auto, or whose own auto does
   * not keep the photo's shape (`autoAspectFromSourceImage`); absent or
   * unusable means the size is unknown and "auto" snaps the way it always has.
   * Also read by a masked edit on a model whose result follows its photo
   * (`maskEditMatchesSource`): it decides the ratio and the size.
   */
  sourceImage?: SourceImageSize
  /** The request carries an inpainting mask (`maskUrl`). */
  masked?: boolean
  /**
   * The caller prices a run (a route's credit check and reservation, the
   * workflow run, an estimate). Read only on a model whose own "auto" renders
   * the source image at its own size (`autoRendersSourceSize`): the priced
   * size then follows `sourceImage`, and is the model's large size when that
   * is not known. Absent (a workflow write, a menu snap, where nothing is
   * priced) the size is kept as asked, so a stored node is never rewritten.
   */
  pricesRun?: boolean
  /**
   * The request carries an inpainting mask, read ONLY for the set lever (a
   * masked edit returns one picture, so a set is dropped and said). For a
   * caller that does not pass `masked` because it moves other levers.
   */
  imageSetMasked?: boolean
  /**
   * The video run sends a start or end frame: a ratio its model never takes
   * beside one (`limitedAspectRatios`) runs as its `otherwise`. Absent: the
   * frames are not known here, and only the size is judged.
   */
  framed?: boolean
  /**
   * The video run sends a picture (`videoRunSendsPicture`): false runs a ratio
   * its model renders only from one (`pictureOnlyAspectRatios`) as the ratio
   * named for it. Absent: not known here, and the ratio is kept.
   */
  pictured?: boolean
  /**
   * The person turned HDR on, on this node (the config panel's switch, the
   * run strip's HDR choice): at a size HDR does not render, the size moves up
   * to the first that does. Absent — a model switch, a workflow or MCP write,
   * an import — HDR is turned off there and the size is kept (decided
   * 2026-12-19), so nothing the person did not choose raises the price.
   */
  hdrRaisesSize?: boolean
}

/**
 * True when a masked request on `modelId` follows its photo
 * (`maskEditMatchesSource`): its ratio and size come from the photo's size.
 */
export function maskEditMatchesSource(modelId: string | undefined, masked: unknown): boolean {
  return masked === true && !!modelId && MODEL_CATALOG[modelId]?.maskEditMatchesSource === true
}

/**
 * True when the photo's size can change what a request on `modelId` sends:
 * "auto" that keeps the photo's shape (`autoAspectNeedsSourceImage`, at the
 * size the request asks: `resolution`, unset for its default), or a masked
 * edit that follows its photo (`maskEditMatchesSource`). A caller that has to
 * fetch the size asks this first.
 */
export function sourceImageSizeNeeded(modelId: string | undefined, aspectRatio: unknown, masked: unknown, resolution?: unknown): boolean {
  return autoAspectNeedsSourceImage(modelId, aspectRatio, resolution) || maskEditMatchesSource(modelId, masked) || autoRendersSourceSize(modelId, aspectRatio)
}

/**
 * True when a run of `modelId` at `aspectRatio` renders its source image at
 * the image's own size and is priced by it: "auto" on a model that declares
 * `autoRendersSourceSize` (Ideogram 4.6 Dev's edit).
 */
export function autoRendersSourceSize(modelId: string | undefined, aspectRatio: unknown): boolean {
  return !!modelId && isAutoAspectToken(aspectRatio) && MODEL_CATALOG[modelId]?.autoRendersSourceSize !== undefined
}

/** True when a picture of `size` is above the rule's billing line, its sides rounded up to the rule's multiple. */
function autoSourceAboveLine(rule: { readonly largeAbovePixels: number; readonly sideMultiple?: number }, size: SourceImageSize): boolean {
  const m = rule.sideMultiple ?? 1
  const up = (side: number) => Math.ceil(side / m) * m
  return up(size.width) * up(size.height) > rule.largeAbovePixels
}

/**
 * The size a run of `modelId` on "auto" is PRICED at once its source image is
 * known or known to be unreadable (`autoRendersSourceSize`), what
 * `normalizeModelInput` answers for it: for an estimate that prices a node
 * without that function (the editor's badge, a workflow estimate).
 * `undefined` for every other model and ratio: the caller keeps its own size.
 */
export function autoSourcePricedResolution(
  modelId: string,
  levers: { aspectRatio?: unknown; resolution?: unknown },
  sourceImage: SourceImageSize | undefined,
): string | undefined {
  if (!autoRendersSourceSize(modelId, levers.aspectRatio)) return undefined
  const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)
  return normalizeModelInput(modelId, { aspectRatio: "auto", resolution: str(levers.resolution) }, { sourceImage, pricesRun: true }).resolution
    ?? defaultResolutionFor(modelId)
}

/**
 * The credit id a run settles on once its picture exists, when it was HELD at
 * `heldId` on a model whose "auto" renders the source image at its own size
 * (`autoRendersSourceSize`). A run held at the large size whose picture came
 * out at or below the line settles at the standard size's row: the size the
 * provider billed. `undefined` (the hold is the charge) for every other id, a
 * hold already at a standard size, a picture above the line, or one whose
 * size is not known. Never above the hold.
 */
export function autoSizeSettledCreditId(heldId: unknown, result: SourceImageSize | undefined): string | undefined {
  if (typeof heldId !== "string" || !usableSize(result)) return undefined
  const at = heldId.indexOf(":")
  if (at < 0) return undefined
  const modelId = heldId.slice(0, at)
  const rule = Object.prototype.hasOwnProperty.call(MODEL_CATALOG, modelId) ? MODEL_CATALOG[modelId]?.autoRendersSourceSize : undefined
  if (!rule || heldId.slice(at + 1) !== rule.large) return undefined
  return autoSourceAboveLine(rule, result) ? undefined : `${modelId}:${rule.standard}`
}
/**
 * The size a MASKED request on `modelId` runs, and is priced, at once its
 * photo's size is known — what `normalizeModelInput` sends for it. For an
 * estimate that knows the photo's size (the editor's badge, a workflow
 * estimate). `undefined` when the model does not follow its photo
 * (`maskEditMatchesSource`) or the size is unusable: the caller keeps its own.
 */
export function maskedEditResolution(
  modelId: string,
  levers: { aspectRatio?: unknown; resolution?: unknown; background?: unknown; outputFormat?: unknown },
  sourceImage: SourceImageSize | undefined,
): string | undefined {
  if (!maskEditMatchesSource(modelId, true) || !usableSize(sourceImage)) return undefined
  const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)
  return normalizeModelInput(
    modelId,
    { aspectRatio: str(levers.aspectRatio), resolution: str(levers.resolution), background: str(levers.background), outputFormat: str(levers.outputFormat) },
    { sourceImage, masked: true },
  ).resolution
}

/**
 * The size of `modelId` whose rendered long side, at `aspectRatio`, is nearest
 * the photo's long side (`outputSizes`; nearest by ratio, so 1500 px is nearer
 * 2048 than 1024; a tie goes to the larger size). `undefined` when the model
 * has no size table for that ratio or the photo's size is unusable.
 */
export function resolutionNearestSource(
  modelId: string,
  aspectRatio: unknown,
  source: SourceImageSize | undefined,
): string | undefined {
  const m = MODEL_CATALOG[modelId]
  const table = m?.outputSizes
  if (!table || typeof aspectRatio !== "string" || !usableSize(source)) return undefined
  // Own keys only: a ratio such as "constructor" must not read the prototype.
  if (!Object.prototype.hasOwnProperty.call(table, aspectRatio)) return undefined
  const sizes = table[aspectRatio]!
  const long = Math.max(source.width, source.height)
  let best: string | undefined
  let bestDist = Infinity
  for (const resolution of m.resolutions ?? Object.keys(sizes)) {
    const px = Object.prototype.hasOwnProperty.call(sizes, resolution) ? sizes[resolution] : undefined
    if (!px) continue
    const dist = Math.abs(Math.log(Math.max(px[0], px[1]) / long))
    if (dist <= bestDist + ASPECT_TIE_EPSILON) { bestDist = dist; best = resolution }
  }
  return best
}

/** True for the "auto" aspect token in any case or padding. */
export function isAutoAspectToken(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === "auto"
}

/**
 * True for the video request's "Auto" ratio — the unified node's
 * provider-agnostic token — in exactly the spellings a video provider adapter
 * receives it as (`"Auto"`, `"auto"`). Narrower than {@link isAutoAspectToken}
 * on purpose: it is the wire rule's own match, so a reader of it agrees with
 * what is sent.
 */
export function isVideoAutoAspectToken(value: string | undefined): boolean {
  return value === "Auto" || value === "auto"
}

/**
 * The ratio a video model runs the "Auto" token ({@link isVideoAutoAspectToken})
 * at: `"adaptive"` (match the input) when the request has a visual input to
 * match — a frame, a reference image or a reference video — and the model's
 * catalog lists `"adaptive"`; otherwise `undefined`, and the provider adapter
 * sends its own fixed default. The ONE mapping: the KIE adapter sends what it
 * says, and the Seedance reference task type resolver reads it to tell a ratio
 * it would replace from one that already runs at the ratio it forces.
 */
export function videoAutoAspectRunsAt(modelId: string | undefined, hasVisualInput: boolean): "adaptive" | undefined {
  if (!hasVisualInput || !modelId) return undefined
  return MODEL_CATALOG[modelId]?.aspectRatios?.includes("adaptive") ? "adaptive" : undefined
}

function usableSize(size: SourceImageSize | undefined): size is SourceImageSize {
  return (
    size !== undefined &&
    Number.isFinite(size.width) && size.width > 0 &&
    Number.isFinite(size.height) && size.height > 0
  )
}

/**
 * Log-space distances closer than this are a tie. Mirror pairs that are
 * mathematically equidistant (4:3 and 3:4 from a square) differ in the last
 * bit once `Math.log` rounds them, so an exact comparison would let rounding,
 * not the catalog's order, pick between them. Real catalog ratios sit at least
 * ~1e-2 apart, far above this.
 *
 * Source-size path ONLY. The ratio-TOKEN fit (`nearestAspectRatio` behind
 * `fitAspectRatioToModel`) keeps its strict comparison on purpose: it mirrors
 * the video adapters' `snapAspectRatioToken` exactly (pinned by
 * `video-normalizer-totality.test.ts`), and a request must snap to one ratio
 * whichever door it came through.
 */
const ASPECT_TIE_EPSILON = 1e-9

/**
 * The ratio in `ratios` nearest a `sourceWidth` x `sourceHeight` image:
 * minimises |ln(w/h) - ln(rw/rh)|, so a portrait and its landscape mirror are
 * equally far from a square. Entries that are not ratios ("auto", "adaptive",
 * "match_input_image") are skipped, and a tie goes to the ratio listed first
 * (`ASPECT_TIE_EPSILON`). `undefined` for unusable dimensions or a list
 * without a single ratio.
 */
export function nearestCatalogAspectRatio(
  sourceWidth: number,
  sourceHeight: number,
  ratios: readonly string[],
): string | undefined {
  if (!usableSize({ width: sourceWidth, height: sourceHeight })) return undefined
  const target = Math.log(sourceWidth / sourceHeight)
  let best: string | undefined
  let bestDist = Infinity
  for (const ratio of ratios) {
    const [rw, rh] = ratio.split(":").map(Number)
    if (!rw || !rh || rw < 0 || rh < 0) continue
    const dist = Math.abs(Math.log(rw / rh) - target)
    if (dist < bestDist - ASPECT_TIE_EPSILON) { bestDist = dist; best = ratio }
  }
  return best
}

/**
 * True when `aspectRatio` is "auto" and `modelId`'s catalog ratio list does not
 * carry "auto", or carries it but the model's own auto does not keep the
 * photo's shape (`autoAspectFromSourceImage`), or is not taken at the size the
 * run renders (`nativeAutoAspect`: Seedream 5.5's edit at 3K) — the cases where
 * the source image's size decides the ratio. `resolution` is the size the
 * request asks, as it asks it (unset: the model's default). A caller that has
 * to fetch the size asks this first, so a request that will not use it never
 * pays for the read.
 */
export function autoAspectNeedsSourceImage(modelId: string | undefined, aspectRatio: unknown, resolution?: unknown): boolean {
  return autoAspectFromPhotoAtEverySize(modelId, aspectRatio) ||
    (!!modelId && isAutoAspectToken(aspectRatio) && nativeAutoAspectRefusedAt(modelId, resolution))
}

/** `autoAspectNeedsSourceImage` at every size: no native auto, or one that does not keep the photo's shape. */
function autoAspectFromPhotoAtEverySize(modelId: string | undefined, aspectRatio: unknown): boolean {
  if (!modelId || !isAutoAspectToken(aspectRatio)) return false
  const entry = MODEL_CATALOG[modelId]
  const ratios = entry?.aspectRatios
  if (ratios === undefined || ratios.length === 0) return false
  return entry?.autoAspectFromSourceImage === true || !ratios.some(isAutoAspectToken)
}

/**
 * True when a run of `modelId` asking the size `resolution` (as it asks it;
 * unset: the model's default) renders at a size where the model's own "auto"
 * ratio is refused (`nativeAutoAspect`: Seedream 5.5's edit at 3K). The size is
 * the one `normalizeModelInput` sends, so "8K" or a stray spelling is judged
 * at the size it runs at. False for a model without the declaration.
 */
export function nativeAutoAspectRefusedAt(modelId: string | undefined, resolution: unknown): boolean {
  const m = modelId ? MODEL_CATALOG[modelId] : undefined
  const rule = m?.nativeAutoAspect
  if (!modelId || !m || !rule) return false
  const asked = typeof resolution === "string" && resolution.trim().length > 0 ? resolution : undefined
  const size = normalizeModelInput(modelId, { resolution: asked }).resolution ?? defaultResolutionFor(modelId) ?? m.resolutions?.[0]
  return size !== undefined && !rule.resolutions.some((r) => sameOptionValue(r, size))
}

/**
 * The ratio "auto" (or no ratio) is sent as on a run of `modelId` at a size
 * where its own auto is refused (`nativeAutoAspectRefusedAt`): the listed ratio
 * nearest the photo's shape when its size is known, else the model's
 * `withoutPhoto` (Seedream 5.5's edit: 1:1, decided 2026-12-19). `undefined`
 * for a model without `nativeAutoAspect`. The ONE pick `normalizeModelInput`
 * and the provider's last-mile check both make.
 */
export function ratioForRefusedNativeAuto(modelId: string, sourceImage: SourceImageSize | undefined): string | undefined {
  const m = MODEL_CATALOG[modelId]
  const rule = m?.nativeAutoAspect
  if (!m || !rule) return undefined
  const fromPhoto = usableSize(sourceImage)
    ? nearestCatalogAspectRatio(sourceImage.width, sourceImage.height, m.aspectRatios ?? [])
    : undefined
  return fromPhoto ?? rule.withoutPhoto
}

/**
 * The ratio "auto" with a photo is sent as on a model with ratios of its own
 * for "auto" (`autoAspectRatios`): the one nearest the photo's shape among
 * those that render at the size the run is sent at, so the size, and with it
 * the price, is never moved by the resolution. That size is the one
 * `normalizeModelInput` sends without a ratio (the asked size, snapped), or
 * the model's default when none is asked; with neither known, only a ratio
 * that renders every size is picked. `nearerNotAt` names the size when a
 * ratio nearer the photo was passed over because it does not render there.
 * When no ratio of the map renders that size, the listed ratios decide, as
 * on a model without the map.
 */
function autoAspectRatioAtSize(
  modelId: string,
  m: ModelCatalogEntry,
  sized: Readonly<Record<string, readonly string[]>>,
  source: SourceImageSize,
  input: { resolution?: string; background?: string; outputFormat?: string },
): { ratio: string | undefined; nearerNotAt?: string } {
  const size =
    normalizeModelInput(modelId, { resolution: input.resolution, background: input.background, outputFormat: input.outputFormat }).resolution ??
    defaultResolutionFor(modelId)
  const ratios = Object.keys(sized)
  const rendersSize = (ratio: string): boolean => {
    const sizes = sized[ratio]!
    return size !== undefined ? sizes.includes(size) : (m.resolutions ?? []).every((r) => sizes.includes(r))
  }
  const fitting = ratios.filter(rendersSize)
  if (fitting.length === 0) {
    return { ratio: nearestCatalogAspectRatio(source.width, source.height, m.aspectRatios ?? []) }
  }
  const ratio = nearestCatalogAspectRatio(source.width, source.height, fitting)
  const nearest = nearestCatalogAspectRatio(source.width, source.height, ratios)
  return ratio !== nearest && size !== undefined ? { ratio, nearerNotAt: size } : { ratio }
}

/**
 * The sizes `modelId` renders at `aspectRatio`, in the catalog's order: its
 * `resolutions`, narrowed where `resolutionsByAspectRatio` lists that ratio.
 * `undefined` for an unknown model or one with no size setting. What a menu
 * offers once a ratio is chosen.
 */
export function resolutionsAtAspectRatio(modelId: string, aspectRatio: unknown): readonly string[] | undefined {
  const m = MODEL_CATALOG[modelId]
  const all = m?.resolutions
  if (!all || all.length === 0) return undefined
  const byRatio = m.resolutionsByAspectRatio
  const ratio = typeof aspectRatio === "string" ? aspectRatio.trim() : undefined
  // Own keys only: a ratio such as "constructor" must not read the prototype.
  const only = byRatio && ratio !== undefined && Object.prototype.hasOwnProperty.call(byRatio, ratio)
    ? byRatio[ratio]
    : undefined
  return only ? all.filter((r) => only.includes(r)) : all
}

/**
 * The size `modelId` renders `resolution` at, at `aspectRatio`: the same size
 * where that ratio renders it (or the model limits no ratio), else the largest
 * size the ratio renders at or below it, else its smallest. A size the model
 * does not list comes back as it is: snapping the lever itself is
 * `normalizeModelInput`'s. A route that prices a run without that function
 * prices and sends the size this returns, so the two agree.
 */
export function resolutionAtAspectRatio(
  modelId: string,
  aspectRatio: unknown,
  resolution: string | undefined,
): string | undefined {
  if (resolution === undefined) return undefined
  const all = MODEL_CATALOG[modelId]?.resolutions
  const offered = resolutionsAtAspectRatio(modelId, aspectRatio)
  if (!all || !offered || offered.length === 0 || offered.includes(resolution)) return resolution
  const at = all.indexOf(resolution)
  if (at < 0) return resolution
  const atOrBelow = offered.filter((r) => all.indexOf(r) <= at)
  return atOrBelow.length > 0 ? atOrBelow[atOrBelow.length - 1]! : offered[0]!
}

/** `"8K"` → 8, `"1.5k"` → 1.5; anything not a K size is undefined. */
function kTier(token: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)K$/i.exec(token.trim())
  return m ? Number(m[1]) : undefined
}

/**
 * The model's largest K size when `asked` is 8K and the model does not list
 * it, else undefined. Only 8K: it is the one size this vocabulary gained for
 * Kling Image 4.0, and every value that was valid before keeps its old snap.
 * A size the model offers only by name (`resolutionsByNameOnly`: Seedream
 * 5.5's 3K) is never the answer, so an 8K run keeps the size it had before
 * that size was offered (decided 2026-12-19).
 */
function largestSizeFor8K(asked: string | undefined, listed: readonly string[] | undefined, byNameOnly?: readonly string[]): string | undefined {
  if (asked === undefined || !listed?.length || asked.trim().toUpperCase() !== "8K") return undefined
  if (listed.some((r) => r.toUpperCase() === "8K")) return undefined
  let best: string | undefined
  let bestTier = -Infinity
  for (const r of listed) {
    if (byNameOnly?.some((only) => sameOptionValue(only, r))) continue
    const t = kTier(r)
    if (t !== undefined && t > bestTier) { bestTier = t; best = r }
  }
  return best
}

/**
 * The size an "8K" request runs at on image model `model` when the model does
 * not list 8K: its largest K size (the catalog snap of `normalizeModelInput`).
 * Undefined for any other value, a model that lists 8K, or a model without K
 * sizes. Read by every place that shows or prices a node's size, so the badge,
 * the estimate, the hold and the charge agree.
 */
export function imageResolutionFor8K(model: string | undefined, asked: unknown): string | undefined {
  if (typeof asked !== "string" || !model) return undefined
  const m = getModel(model)
  return m?.kind === "image" ? largestSizeFor8K(asked, m.resolutions, m.resolutionsByNameOnly) : undefined
}

/**
 * A set's image count as the model takes it (`imageSet` on its entry): a whole
 * number in its range, or undefined for one image. 0 and 1 are one image, said
 * nothing about. On a model that makes no sets, or on a masked edit (which
 * returns one picture), a count of 2 or more is dropped and the drop is said;
 * a count past the most is moved to the most.
 */
function normalizeImageSetCount(
  m: ModelCatalogEntry,
  asked: number | undefined,
  masked: boolean,
  adjustments: ModelInputAdjustment[],
): number | undefined {
  if (asked === undefined || !Number.isFinite(asked)) return undefined
  const whole = Math.trunc(asked)
  if (whole < 2) return undefined
  if (!m.imageSet || masked) {
    adjustments.push({
      field: "imageSetCount",
      from: whole,
      to: undefined,
      reason: masked && m.imageSet
        ? `A masked edit on ${m.label} returns one picture, so the set was dropped.`
        : `${m.label} makes no sets of images, so the set was dropped.`,
    })
    return undefined
  }
  const next = Math.min(Math.max(whole, m.imageSet.min), m.imageSet.max)
  if (next !== whole) {
    adjustments.push({
      field: "imageSetCount",
      from: whole,
      to: next,
      reason: `${m.label} makes sets of ${m.imageSet.min} to ${m.imageSet.max} images — using ${next}.`,
    })
  }
  return next
}

/**
 * The ratio and background a masked edit on `m` is sent with (its catalog
 * `maskedEdit`): the one ratio it takes, whether or not one was named, and no
 * background setting. A ratio or a `transparent` / `opaque` background the
 * request named is reported; `auto` is what the model does anyway. The size,
 * and so the price, is the request's own.
 */
function maskedEditInput<T extends { aspectRatio?: string; background?: string }>(
  m: ModelCatalogEntry,
  rule: NonNullable<ModelCatalogEntry["maskedEdit"]>,
  input: T,
  adjustments: ModelInputAdjustment[],
): T {
  let { aspectRatio, background } = input
  if (rule.aspectRatio !== undefined) {
    const named = typeof aspectRatio === "string" && aspectRatio.trim() !== ""
    const same = named && (sameOptionValue(aspectRatio!, rule.aspectRatio) || (isAutoAspectToken(aspectRatio) && isAutoAspectToken(rule.aspectRatio)))
    if (named && !same) {
      adjustments.push({
        field: "aspectRatio",
        from: aspectRatio!,
        to: rule.aspectRatio,
        reason: isAutoAspectToken(rule.aspectRatio)
          ? `A masked edit on ${m.label} keeps the photo's shape — using "${rule.aspectRatio}".`
          : `A masked edit on ${m.label} takes only the "${rule.aspectRatio}" aspect ratio — using it.`,
      })
    }
    aspectRatio = rule.aspectRatio
  }
  if (rule.noBackground === true && background !== undefined) {
    if (background.trim() !== "" && background.trim().toLowerCase() !== "auto") {
      adjustments.push({
        field: "background",
        from: background,
        to: undefined,
        reason: `A masked edit on ${m.label} takes no background setting — the "${background}" background was not sent.`,
      })
    }
    background = undefined
  }
  return { ...input, aspectRatio, background }
}

/**
 * Coerce a model's parameters into a combination the model actually accepts.
 *
 * The correcting twin of `validateModelInput`. Validation is right when a
 * human/agent is composing a single call and can retry (MCP verbs do this).
 * It is the WRONG answer at a persistence or execution boundary: rejecting
 * there turns a fixable typo into a failed run — and a failed run takes every
 * already-generated, already-billed sibling node down with it. Incident
 * 2026-08-09: one node carrying `gpt-image` + `16:9` (a pair the config panel
 * cannot produce, written straight into workflow JSON by a non-UI author)
 * aborted a run whose five other nodes had already produced images.
 *
 * Rules, mirroring the config panels' provider-change snap:
 *  - Model has no such lever → drop the value (sending it 400s upstream).
 *  - "auto" on a model whose list lacks it, or whose own auto does not keep
 *    the photo's shape (`autoAspectFromSourceImage`), with a known
 *    `context.sourceImage` → the listed ratio nearest the source's shape
 *    (`nearestCatalogAspectRatio`), or, on a model with ratios of its own for
 *    "auto" (`autoAspectRatios`), the nearest of those that renders at the size
 *    asked. "auto" asks to keep the source photo's shape; the first listed
 *    ratio would reframe every source of another shape.
 *  - Value outside the model's allow-list → snap to the model's default
 *    (`defaultResolutionFor`) or the first valid option.
 *  - Then apply the cross-field constraints the catalog declares: a size the
 *    ratio does not render (`resolutionsByAspectRatio`), and the size a
 *    background setting renders at (`transparentResolution`).
 *
 * Unknown model ids pass through untouched — the route's Zod model enum is the
 * right gate for those, exactly as in `validateModelInput`.
 *
 * Every correction is reported in `adjustments` so callers can disclose what
 * changed rather than silently handing back something else.
 */
export function normalizeModelInput(
  modelId: string,
  input: {
    aspectRatio?: string
    resolution?: string
    quality?: string
    duration?: number
    background?: string
    outputFormat?: string
    gifFrames?: number
    gifFrameDurationMs?: number
    svgLevel?: string
    imageSetCount?: number
    /** A video model's HDR setting (`"sdr"` | `"hdr"`), as the request names it. */
    dynamicRange?: string
  },
  context: ModelInputContext = {},
): NormalizedModelInput {
  const m = MODEL_CATALOG[modelId]
  const adjustments: ModelInputAdjustment[] = []
  if (!m) return { ...input, adjustments }

  // A masked edit on a model whose own mask limits the request (`maskedEdit`)
  // first: every rule below sees the ratio and background it is sent with.
  if (context.masked === true && m.maskedEdit) input = maskedEditInput(m, m.maskedEdit, input, adjustments)

  const out: NormalizedModelInput = { ...input, adjustments }
  out.imageSetCount = normalizeImageSetCount(m, input.imageSetCount, context.masked === true || context.imageSetMasked === true, adjustments)

  const snap = <T extends string | number>(
    field: ModelInputAdjustment["field"],
    value: T | undefined,
    allowed: readonly T[] | undefined,
    preferred?: T,
  ): T | undefined => {
    if (value === undefined) return undefined
    if (!allowed || allowed.length === 0) {
      adjustments.push({
        field,
        from: value,
        to: undefined,
        reason: `${m.label} has no ${field} setting — the value was dropped.`,
      })
      return undefined
    }
    if (allowed.includes(value)) return value
    // Same value, different spelling — canonicalize instead of "correcting".
    // Stored data is not uniform with the catalog's display form: Flux 2 bills
    // off a bare megapixel count ("1") while the catalog lists "1 MP", and "4k"
    // appears alongside "4K". Treating those as invalid would snap a perfectly
    // good value to a DIFFERENT tier — i.e. silently re-price the node — which
    // is worse than the bug this function exists to fix.
    const canonical = allowed.find((a) => sameOptionValue(a, value))
    if (canonical !== undefined) return canonical
    const next = preferred !== undefined && allowed.includes(preferred) ? preferred : allowed[0]
    adjustments.push({
      field,
      from: value,
      to: next,
      reason: `${m.label} does not support ${field} "${value}" — using "${next}" instead. Supported: ${allowed.join(", ")}.`,
    })
    return next
  }

  // The file first: a GIF's ratio and size, and every format's background, follow it.
  const format = normalizeOutputFormat(m, input, adjustments)
  out.outputFormat = format.levers.outputFormat
  out.gifFrames = format.levers.gifFrames
  out.gifFrameDurationMs = format.levers.gifFrameDurationMs
  out.svgLevel = format.levers.svgLevel
  const gif = format.levers.outputFormat === "gif"
  // A masked edit that follows its photo runs at "auto" whatever ratio it
  // names, and at the size nearest the photo (`maskEditMatchesSource`).
  const followsSource = !gif && maskEditMatchesSource(modelId, context.masked)
  const askedRatio = followsSource ? "auto" : input.aspectRatio

  // A model with ratios of its own for "auto" (`autoAspectRatios`) picks among
  // those that render at the size the run is sent at; a masked edit that
  // follows its photo keeps the listed ratios (its size follows the ratio).
  const fromSource =
    !gif && autoAspectFromPhotoAtEverySize(modelId, askedRatio) && usableSize(context.sourceImage)
      ? !followsSource && m.autoAspectRatios
        ? autoAspectRatioAtSize(modelId, m, m.autoAspectRatios, context.sourceImage, input)
        : { ratio: nearestCatalogAspectRatio(context.sourceImage.width, context.sourceImage.height, m.aspectRatios ?? []) }
      : undefined
  const sourceRatio = fromSource?.ratio
  if (followsSource && input.aspectRatio !== undefined && !isAutoAspectToken(input.aspectRatio)) {
    const to = sourceRatio ?? "auto"
    if (to !== input.aspectRatio) {
      adjustments.push({
        field: "aspectRatio",
        from: input.aspectRatio,
        to,
        reason: sourceRatio !== undefined
          ? `A masked edit on ${m.label} keeps the photo's shape — using "${sourceRatio}", the supported ratio closest to the source image (${context.sourceImage!.width}x${context.sourceImage!.height}).`
          : `A masked edit on ${m.label} keeps the photo's shape — using "auto".`,
      })
    }
    out.aspectRatio = to
  } else if (followsSource && input.aspectRatio === undefined) {
    out.aspectRatio = sourceRatio ?? "auto"
  } else if (gif) {
    // A GIF is square, IMAGE_GIF_FRAME_SIZE a frame: neither lever applies.
    // "auto" leaves the shape to the model, and square is its answer.
    if (input.aspectRatio !== undefined && input.aspectRatio !== "1:1" && !isAutoAspectToken(input.aspectRatio)) {
      adjustments.push({
        field: "aspectRatio",
        from: input.aspectRatio,
        to: "1:1",
        reason: `A GIF from ${m.label} is square (${IMAGE_GIF_FRAME_SIZE}x${IMAGE_GIF_FRAME_SIZE} a frame), so the aspect ratio does not apply.`,
      })
    }
    out.aspectRatio = input.aspectRatio === undefined ? undefined : "1:1"
  } else if (sourceRatio !== undefined && askedRatio !== undefined) {
    const { width, height } = context.sourceImage!
    const why = m.autoAspectFromSourceImage === true
      ? `${m.label}'s own "auto" does not keep the photo's shape`
      : `${m.label} has no "auto" aspect ratio`
    const limitedAt = fromSource?.nearerNotAt
    adjustments.push({
      field: "aspectRatio",
      from: input.aspectRatio ?? askedRatio,
      to: sourceRatio,
      reason: limitedAt !== undefined
        ? `${why} — using "${sourceRatio}", the ratio closest to the source image's shape (${width}x${height}) that ${m.label} renders at ${limitedAt}.`
        : `${why} — using "${sourceRatio}", the supported ratio closest to the source image's shape (${width}x${height}).`,
    })
    out.aspectRatio = sourceRatio
  } else {
    out.aspectRatio = snap("aspectRatio", input.aspectRatio, m.aspectRatios)
  }
  if (followsSource) {
    // The size whose long side is nearest the photo's: the result is the
    // photo's own size, so the run is rendered, and priced, near it.
    // 8K on a model without it is its largest size here too (decided 2026-11-23).
    const largestFor8K = m.kind === "image" ? largestSizeFor8K(input.resolution, m.resolutions, m.resolutionsByNameOnly) : undefined
    const asked = snap("resolution", input.resolution, m.resolutions, largestFor8K ?? defaultResolutionFor(modelId))
    const nearest = resolutionNearestSource(modelId, out.aspectRatio, context.sourceImage)
    const from = asked ?? m.defaultResolution ?? m.resolutions?.[0]
    if (nearest !== undefined && from !== undefined && nearest !== from) {
      const { width, height } = context.sourceImage!
      adjustments.push({
        field: "resolution",
        from,
        to: nearest,
        reason: `A masked edit on ${m.label} is delivered at the photo's own size (${width}x${height}) — rendering at ${nearest}, the size nearest it.`,
      })
    }
    out.resolution = nearest ?? asked
  } else if (gif) {
    if (input.resolution !== undefined) {
      adjustments.push({
        field: "resolution",
        from: input.resolution,
        to: undefined,
        reason: `A GIF from ${m.label} is ${IMAGE_GIF_FRAME_SIZE}x${IMAGE_GIF_FRAME_SIZE} a frame, so the size does not apply.`,
      })
    }
    out.resolution = undefined
  } else {
    // 8K, which only Kling Image 4.0 and Nano Banana 3 list, runs at an image model's largest
    // size, as MCP's normaliser sends it. Every other value snaps exactly as
    // it always has (its default fallback), so no price that was valid before
    // 8K joined the vocabulary moves.
    const largest = m.kind === "image" ? largestSizeFor8K(input.resolution, m.resolutions, m.resolutionsByNameOnly) : undefined
    // Seedance 2.5: a 4K spelling (`2160p`, `UHD`, any case) is 4K (decided 2026-11-27).
    const fourK = explicitFourKOf(modelId, input.resolution)
    if (fourK !== undefined && m.resolutions?.includes(fourK)) {
      if (input.resolution!.trim().toLowerCase() !== fourK) {
        adjustments.push({ field: "resolution", from: input.resolution!, to: fourK, reason: fourKSpellingReason(m.label, input.resolution!) })
      }
      out.resolution = fourK
    } else {
      out.resolution = snap(
        "resolution",
        input.resolution,
        m.resolutions,
        largest ?? defaultResolutionFor(modelId),
      )
    }
  }
  out.quality = snap("quality", input.quality, m.qualities, m.defaultQuality)
  out.background = snap("background", input.background, m.backgrounds)
  // A transparent background is kept only by a format with an alpha channel the
  // provider fills (PNG, WebP); an SVG takes no background setting at all.
  const writes = format.levers.outputFormat
  if (writes !== undefined && out.background !== undefined && out.background !== "auto") {
    const dropped = writes === "svg" || (out.background === "transparent" && !TRANSPARENT_OUTPUT_FORMATS.includes(writes))
    if (dropped) {
      adjustments.push({
        field: "background",
        from: out.background,
        to: "auto",
        reason: writes === "svg"
          ? `An SVG from ${m.label} takes no background setting.`
          : `${m.label} only keeps a transparent background in PNG or WebP, not ${writes.toUpperCase()}.`,
      })
      out.background = "auto"
    }
  }
  out.duration =
    m.autoDuration === true && isAutoVideoDuration(input.duration)
      ? input.duration
      : snap("duration", input.duration, m.durations)

  // A size the chosen ratio does not render (`resolutionsByAspectRatio`: GPT
  // Image 2.5's four 1K-only ratios) moves to the largest one it does at or
  // below it. After the snaps above, so it sees the
  // ratio and size as they will be sent; before the background rules below,
  // which read the size this leaves, and before any price is built.
  const sized = resolutionAtAspectRatio(modelId, out.aspectRatio, out.resolution)
  if (out.resolution !== undefined && sized !== undefined && sized !== out.resolution) {
    const offered = resolutionsAtAspectRatio(modelId, out.aspectRatio) ?? [sized]
    adjustments.push({
      field: "resolution",
      from: out.resolution,
      to: sized,
      reason: `${m.label} only renders ${offered.join(" or ")} at the "${out.aspectRatio}" aspect ratio.`,
    })
    out.resolution = sized
  }

  // A transparent background only renders at the size the provider allows it.
  // Priced after this, so the run pays for the size it renders.
  if (
    out.background === "transparent" &&
    m.transparentResolution !== undefined &&
    out.resolution !== undefined &&
    out.resolution !== m.transparentResolution
  ) {
    adjustments.push({
      field: "resolution",
      from: out.resolution,
      to: m.transparentResolution,
      reason: `${m.label} only renders a transparent background at ${m.transparentResolution}.`,
    })
    out.resolution = m.transparentResolution
  }

  // Above that size such a model takes no background setting at all. `auto` is
  // what it does anyway, so only `opaque` is a change worth saying.
  if (
    m.backgroundOnlyAtTransparentResolution &&
    out.background !== undefined &&
    out.resolution !== undefined &&
    out.resolution !== m.transparentResolution
  ) {
    if (out.background !== "auto") {
      adjustments.push({
        field: "background",
        from: out.background,
        to: undefined,
        reason: `${m.label} only takes a background setting at ${m.transparentResolution}.`,
      })
    }
    out.background = undefined
  }

  normalizeDynamicRange(m, input.dynamicRange, out, adjustments, context.hdrRaisesSize === true)

  // A ratio this model takes only at some sizes, or never with a frame
  // (`limitedAspectRatios`): after the size is final (HDR may have moved it).
  out.aspectRatio = limitedAspectRatioAtRun(modelId, m, out.aspectRatio, out.resolution, { framed: context.framed === true, pictured: context.pictured }, adjustments)

  // "auto" at a size where the model's own auto is refused (`nativeAutoAspect`:
  // Seedream 5.5's edit at 3K): the photo's nearest ratio, else its fallback.
  // After the size is final; the size never moves for it.
  out.aspectRatio = nativeAutoAspectAtRun(modelId, m, out.aspectRatio, out.resolution, context.sourceImage, adjustments)

  // "auto" on a model that renders its source image at the image's own size
  // (`autoRendersSourceSize`: Ideogram 4.6 Dev's edit): the size it is priced
  // at follows that image. Last, so it reads the ratio as it is sent.
  if (context.pricesRun === true) {
    out.resolution = autoSourceSizeAtRun(modelId, m, out.aspectRatio, out.resolution, context.sourceImage, adjustments)
  }

  return out
}

/**
 * The size a run on "auto" is priced at on a model whose own "auto" renders
 * the source image at its own size (`autoRendersSourceSize`), the change said
 * in `adjustments`: a source above the provider's billing line is priced at
 * the model's large size whatever was asked; a smaller one at the size asked,
 * or the standard one when the large size was asked; and one whose size is not
 * known at the large size, the dearer case (the run is then settled on the
 * picture it made). Every other ratio, size and model comes back as it is.
 */
function autoSourceSizeAtRun(
  modelId: string,
  m: ModelCatalogEntry,
  aspectRatio: string | undefined,
  resolution: string | undefined,
  sourceImage: SourceImageSize | undefined,
  adjustments: ModelInputAdjustment[],
): string | undefined {
  const rule = m.autoRendersSourceSize
  if (!rule || aspectRatio === undefined || !isAutoAspectToken(aspectRatio)) return resolution
  const asked = resolution ?? defaultResolutionFor(modelId) ?? rule.standard
  const known = usableSize(sourceImage)
  const large = !known || autoSourceAboveLine(rule, sourceImage)
  const to = large ? rule.large : sameOptionValue(asked, rule.large) ? rule.standard : asked
  if (to === asked) return resolution
  adjustments.push({
    field: "resolution",
    from: asked,
    to,
    reason: known
      ? `${m.label} on "auto" renders the source image at its own size (${sourceImage.width}x${sourceImage.height}), so the run is priced at ${to}, not ${asked}.`
      : `${m.label} on "auto" renders the source image at its own size, which could not be read: the run is held at ${to} and charged for the size of the picture it makes.`,
  })
  return to
}

/**
 * `aspectRatio` as a run at `resolution` sends it on a model whose own "auto"
 * is refused at some sizes (`nativeAutoAspect`): "auto" at such a size becomes
 * `ratioForRefusedNativeAuto`'s pick, the change said in `adjustments`. Every
 * other ratio, size and model comes back as it is.
 */
function nativeAutoAspectAtRun(
  modelId: string,
  m: ModelCatalogEntry,
  aspectRatio: string | undefined,
  resolution: string | undefined,
  sourceImage: SourceImageSize | undefined,
  adjustments: ModelInputAdjustment[],
): string | undefined {
  if (!m.nativeAutoAspect || aspectRatio === undefined || !isAutoAspectToken(aspectRatio)) return aspectRatio
  if (!nativeAutoAspectRefusedAt(modelId, resolution)) return aspectRatio
  const size = resolution ?? defaultResolutionFor(modelId) ?? m.resolutions?.[0]
  const to = ratioForRefusedNativeAuto(modelId, sourceImage) ?? m.nativeAutoAspect.withoutPhoto
  const shape = usableSize(sourceImage) ? ` (${sourceImage.width}x${sourceImage.height})` : ""
  adjustments.push({
    field: "aspectRatio",
    from: aspectRatio,
    to,
    reason: shape
      ? `${m.label} takes no "auto" aspect ratio at ${size} — using "${to}", the supported ratio closest to the source image's shape${shape}.`
      : `${m.label} takes no "auto" aspect ratio at ${size}, and the source image's size is not known — using "${to}".`,
  })
  return to
}

/**
 * `aspectRatio` as a run at `resolution`, with or without a frame and a
 * picture (`run`), renders it (`videoAspectRatioThatRenders`), the change said
 * in `adjustments` when a limited or picture-only ratio moves.
 */
function limitedAspectRatioAtRun(
  modelId: string,
  m: ModelCatalogEntry,
  aspectRatio: string | undefined,
  resolution: string | undefined,
  run: { readonly framed: boolean; readonly pictured: boolean | undefined },
  adjustments: ModelInputAdjustment[],
): string | undefined {
  if (aspectRatio === undefined) return undefined
  const renders = videoAspectRatioThatRenders(modelId, aspectRatio, { resolution, ...run })
  if (renders === aspectRatio) return aspectRatio
  const rule = m.limitedAspectRatios?.[aspectRatio]
  adjustments.push({
    field: "aspectRatio",
    from: aspectRatio,
    to: renders,
    reason: rule
      ? `${m.label} renders "${aspectRatio}" at ${rule.resolutions.map((r) => r.toUpperCase()).join(" or ")} only, with no start or end frame — using "${renders}".`
      : `${m.label} renders "${aspectRatio}" from a start frame or a reference image only, and this run sends none — using "${renders}".`,
  })
  return renders
}

/**
 * Whether a video run sends a picture, the `pictured` the ratio rules read: a
 * start or end frame, or a reference image (a frame the run folds in among its
 * references is one too). A run that sends none (text only, or reference
 * clips and audio only) is rendered in no picture's shape.
 */
export function videoRunSendsPicture(run: { readonly frame: boolean; readonly referenceImages: number }): boolean {
  return run.frame || run.referenceImages > 0
}

/**
 * `aspectRatio` on a run that sends a picture (`pictured` true,
 * `videoRunSendsPicture`), sends none (false), or whose inputs are not known
 * (undefined): a ratio the model renders only from a picture (catalog
 * `pictureOnlyAspectRatios`, Seedance 2.6's "adaptive", decided 2026-12-21; an
 * Auto token reads as "adaptive") on a run with none is the ratio named for
 * it; every other ratio, and any ratio while the inputs are not known, comes
 * back as it is.
 */
export function pictureOnlyAspectRatioAt(provider: string | undefined, aspectRatio: string, pictured: boolean | undefined): string {
  if (pictured !== false) return aspectRatio
  const ratios = provider ? MODEL_CATALOG[provider]?.pictureOnlyAspectRatios : undefined
  if (!ratios) return aspectRatio
  return ratios[isVideoAutoAspectToken(aspectRatio) ? "adaptive" : aspectRatio] ?? aspectRatio
}

/**
 * The aspect ratio a run of `provider` renders for the one it asks: the ratio
 * itself, except a ratio the model renders only from a picture, on a run that
 * sends none (`pictured` false, {@link pictureOnlyAspectRatioAt}), and a ratio
 * the model takes only at some sizes and with no frame (catalog
 * `limitedAspectRatios`, HappyWan Prime's `UHD` and `DCI`: 4K only, decided
 * 2026-12-19) asked at another size (`resolution`, catalog spelling; none, or
 * one not listed, renders the model's unlisted size) or beside a start or end
 * frame (`framed`; absent: judged as none), which renders its `otherwise`
 * ratio. The ONE rule the request builder, `normalizeModelInput` and the
 * editor's menu read.
 */
export function videoAspectRatioThatRenders(
  provider: string | undefined,
  aspectRatio: string,
  run: { readonly resolution: string | undefined; readonly framed?: boolean; readonly pictured?: boolean },
): string {
  const withoutPicture = pictureOnlyAspectRatioAt(provider, aspectRatio, run.pictured)
  if (withoutPicture !== aspectRatio) return withoutPicture
  const entry = provider ? MODEL_CATALOG[provider] : undefined
  const rule = entry?.limitedAspectRatios?.[aspectRatio]
  if (!entry || !rule) return aspectRatio
  const asked = explicitFourKOf(provider, run.resolution) ?? run.resolution?.trim().toLowerCase()
  const listed = asked ? entry.resolutions?.find((r) => r.toLowerCase() === asked) : undefined
  const rendered = listed ?? entry.unlistedResolutionRendersAs ?? entry.defaultResolution ?? entry.resolutions?.[0]
  return !run.framed && rendered !== undefined && rule.resolutions.includes(rendered) ? aspectRatio : rule.otherwise
}

/**
 * The sizes an edit (Video to Video) of `provider` renders: its catalog
 * `resolutions` less its `generateOnlyResolutions` (HappyWan Prime's 4K,
 * decided 2026-12-19). An edit asking another is refused before anything is
 * held (`/v1/video-to-video`), and the editor's edit menu offers these only.
 */
export function videoEditResolutions(provider: string | undefined): readonly string[] {
  const entry = provider ? MODEL_CATALOG[provider] : undefined
  const all = entry?.resolutions ?? []
  const only = entry?.generateOnlyResolutions ?? []
  return only.length === 0 ? all : all.filter((r) => !only.includes(r))
}

/**
 * A video model's HDR setting (catalog `hdr`), after the size: dropped on a
 * model without the setting, an unknown value read as SDR, and HDR on a size
 * that does not render it (Kling 4.0 at 720p, HappyWan Prime below 4K, or no
 * size named: the size it renders) is turned off and the size kept (decided
 * 2026-12-19): a model switch, a workflow or MCP write, an import never raise
 * the size, and so the price, on their own. Only the person turning HDR on
 * (`hdrRaisesSize`) moves the size up to the first HDR renders at. The run
 * itself refuses the pair rather than fit it (`videoHdrResolutionProblem`);
 * this is the write boundary's correction, so a node written straight into
 * workflow JSON shows the size and price it will run at.
 */
function normalizeDynamicRange(m: ModelCatalogEntry, asked: string | undefined, out: NormalizedModelInput, adjustments: ModelInputAdjustment[], hdrRaisesSize: boolean): void {
  if (asked === undefined) return
  if (!m.hdr) {
    adjustments.push({ field: "dynamicRange", from: asked, to: undefined, reason: `${m.label} has no HDR setting — the value was dropped.` })
    out.dynamicRange = undefined
    return
  }
  const value = asked.trim().toLowerCase()
  if (value !== "sdr" && value !== "hdr") {
    adjustments.push({ field: "dynamicRange", from: asked, to: "sdr", reason: `${m.label} takes dynamicRange "sdr" or "hdr" — using "sdr".` })
    out.dynamicRange = "sdr"
    return
  }
  out.dynamicRange = value
  if (value !== "hdr") return
  const hdrSizes = m.hdr.resolutions
  const rendered = out.resolution ?? m.unlistedResolutionRendersAs ?? m.defaultResolution ?? m.resolutions?.[0]
  if (rendered !== undefined && hdrSizes.some((r) => sameOptionValue(r, rendered))) return
  if (!hdrRaisesSize) {
    adjustments.push({
      field: "dynamicRange",
      from: asked,
      to: "sdr",
      reason: `${m.label} renders HDR at ${hdrSizes.join(" or ")} only, not ${rendered ?? "this size"} — HDR was turned off and the size kept.`,
    })
    out.dynamicRange = "sdr"
    return
  }
  const to = hdrSizes[0]!
  adjustments.push({
    field: "resolution",
    from: rendered ?? "",
    to,
    reason: `${m.label} renders HDR at ${hdrSizes.join(" or ")} only — using ${to}.`,
  })
  out.resolution = to
}

/** The format levers of a request after `normalizeOutputFormat`: a GIF's and an SVG's only when that is the file written. */
interface NormalizedFormatLevers {
  outputFormat?: string
  gifFrames?: number
  gifFrameDurationMs?: number
  svgLevel?: string
}

/**
 * The file a request writes, snapped to what the model writes, and the levers
 * of that file: a GIF's frames and speed, an SVG's level. Each takes its
 * default when the file is written and it is not named (so what is sent and
 * priced is what is recorded), and is left out for any other file, a value
 * the canvas keeps on a node for when GIF is chosen again. No format named is
 * the model's own (`defaultOutputFormatOf`: PNG, or Nano Banana 3's auto), and
 * nothing is set.
 */
function normalizeOutputFormat(
  m: ModelCatalogEntry,
  input: { outputFormat?: string; gifFrames?: number; gifFrameDurationMs?: number; svgLevel?: string },
  adjustments: ModelInputAdjustment[],
): { levers: NormalizedFormatLevers } {
  if (input.outputFormat === undefined) return { levers: {} }
  const asked = input.outputFormat.trim().toLowerCase()
  const value = asked === "jpg" ? "jpeg" : asked
  const formats = m.outputFormats
  if (!formats || formats.length === 0) {
    adjustments.push({
      field: "outputFormat",
      from: input.outputFormat,
      to: undefined,
      reason: `${m.label} has no outputFormat setting — the value was dropped.`,
    })
    return { levers: {} }
  }
  let outputFormat = formats.find((f) => f === value)
  if (outputFormat === undefined) {
    outputFormat = formats[0]!
    adjustments.push({
      field: "outputFormat",
      from: input.outputFormat,
      to: outputFormat,
      reason: `${m.label} does not write "${input.outputFormat}" — using "${outputFormat}" instead. Supported: ${formats.join(", ")}.`,
    })
  }
  if (outputFormat === "gif") {
    return { levers: { outputFormat, gifFrames: gifFramesFor(m, input.gifFrames, adjustments), gifFrameDurationMs: gifFrameDurationFor(m, input.gifFrameDurationMs, adjustments) } }
  }
  if (outputFormat === "svg") {
    const levels = m.svgLevels ?? []
    const askedLevel = input.svgLevel?.trim().toLowerCase()
    let svgLevel = askedLevel === undefined ? levels[0] : levels.find((l) => l === askedLevel)
    if (input.svgLevel !== undefined && svgLevel === undefined && levels.length > 0) {
      svgLevel = levels[0]
      adjustments.push({
        field: "svgLevel",
        from: input.svgLevel,
        to: svgLevel,
        reason: `${m.label} does not draw an SVG at level "${input.svgLevel}" — using "${svgLevel}" instead. Supported: ${levels.join(", ")}.`,
      })
    }
    return { levers: { outputFormat, ...(svgLevel !== undefined && { svgLevel }) } }
  }
  return { levers: { outputFormat } }
}

/** A GIF's frames on `m`: the default when none, else a whole number in its range, or the nearest it takes. */
function gifFramesFor(m: ModelCatalogEntry, asked: number | undefined, adjustments: ModelInputAdjustment[]): number | undefined {
  const spec = m.gifFrames
  if (!spec) return asked
  if (asked === undefined || !Number.isFinite(asked)) return spec.default
  const inRange = Math.min(Math.max(Math.round(asked), spec.min), spec.max)
  const frames = spec.values && spec.values.length > 0
    ? spec.values.reduce((best, v) => (Math.abs(v - inRange) < Math.abs(best - inRange) ? v : best), spec.values[0]!)
    : inRange
  if (frames !== asked) {
    adjustments.push({
      field: "gifFrames",
      from: asked,
      to: frames,
      reason: spec.values && spec.values.length > 0
        ? `A GIF from ${m.label} has ${spec.values.join(", ")} frames — using ${frames}.`
        : `A GIF from ${m.label} has ${spec.min} to ${spec.max} frames — using ${frames}.`,
    })
  }
  return frames
}

/** How long each GIF frame shows on `m`: the default when none, else inside its range, rounded to its step. */
function gifFrameDurationFor(m: ModelCatalogEntry, asked: number | undefined, adjustments: ModelInputAdjustment[]): number | undefined {
  const spec = m.gifFrameDurationMs
  if (!spec) return asked
  if (asked === undefined || !Number.isFinite(asked)) return spec.default
  const ms = Math.min(Math.max(Math.round(asked / spec.step) * spec.step, spec.min), spec.max)
  if (ms !== asked) {
    adjustments.push({
      field: "gifFrameDurationMs",
      from: asked,
      to: ms,
      reason: `${m.label} shows each GIF frame ${spec.min} to ${spec.max} ms, in steps of ${spec.step} — using ${ms}.`,
    })
  }
  return ms
}

/** Aspect tokens that mean "match the input" or "let the provider decide". They
 *  are NOT concrete ratios, so snapping them onto one is always wrong — the
 *  provider adapter (applySeedance2Params, applyMinimaxH3Params) resolves them
 *  once it knows the run's mode. */
const PASSTHROUGH_ASPECT_TOKENS = new Set(["auto", "adaptive"])

/** Approximate vertical pixel count per band token, for nearest-band matching.
 *  Anything of the form `<N>p` is parsed directly; these are the named bands
 *  the catalogs use that do not follow that form. */
const RESOLUTION_BAND_PIXELS: Record<string, number> = {
  "2k": 1440,
  "4k": 2160,
  "8k": 4320,
}

export function bandPixels(token: string): number | undefined {
  const t = token.trim().toLowerCase()
  if (RESOLUTION_BAND_PIXELS[t] !== undefined) return RESOLUTION_BAND_PIXELS[t]
  const m = /^(\d+)p$/.exec(t)
  return m ? Number(m[1]) : undefined
}

/** Nearest member of `allowed` to `token` by vertical pixels. An UNPARSEABLE
 *  request falls back to the highest declared band — never the cheapest, which
 *  is what a catalog-order fallback would give (R7). Highest is computed from
 *  the pixel counts, not from the array position: most video catalogs list
 *  ascending but not all do (minimax-h3 is `["2K", "768P"]`), and an ordering
 *  convention is not something a money path should depend on. */
export function nearestResolutionBand<T extends string>(token: string, allowed: readonly T[]): T {
  let highest = allowed[allowed.length - 1]!
  let highestPx = -Infinity
  for (const a of allowed) {
    const px = bandPixels(a)
    if (px !== undefined && px > highestPx) { highestPx = px; highest = a }
  }
  const want = bandPixels(token)
  if (want === undefined) return highest
  let best = highest
  let bestDist = Infinity
  for (const a of allowed) {
    const px = bandPixels(a)
    if (px === undefined) continue
    const d = Math.abs(px - want)
    if (d < bestDist) { bestDist = d; best = a }
  }
  return best
}

/** Nearest aspect ratio in log space. Mirrors
 *  `backend/src/providers/video/aspect-ratio.ts` exactly — that helper cannot
 *  be imported here (wrong package), and the totality test in
 *  `backend/src/lib/mcp/__tests__/video-normalizer-totality.test.ts` pins the
 *  two implementations to the same answer for every catalogued model. */
function nearestAspectRatio(token: string, allowed: readonly string[]): string | undefined {
  const [w, h] = token.split(":").map(Number)
  if (!w || !h) return undefined
  const target = Math.log(w / h)
  let best: string | undefined
  let bestDist = Infinity
  for (const c of allowed) {
    const [cw, ch] = c.split(":").map(Number)
    if (!cw || !ch) continue
    const d = Math.abs(Math.log(cw / ch) - target)
    if (d < bestDist) { bestDist = d; best = c }
  }
  return best
}

/**
 * `ratio` as `modelId` renders it: the catalog's own spelling when the model
 * lists it (any case), else the nearest ratio it lists (log space — a portrait
 * request stays portrait). "auto" / "adaptive", an empty token, a model without
 * a ratio list and an unknown model pass through unchanged. The ONE fitting
 * rule: the video lane's normalizer applies it, and so does a node's Settings
 * input for a wired Aspect Ratio (settings-input.ts), image models included.
 */
export function fitAspectRatioToModel(modelId: string, ratio: string): string {
  const token = ratio.trim()
  const allowed = MODEL_CATALOG[modelId]?.aspectRatios
  if (!allowed?.length || token === "" || PASSTHROUGH_ASPECT_TOKENS.has(token.toLowerCase())) return token
  const exact = allowed.find((a) => a === token) ?? allowed.find((a) => a.toLowerCase() === token.toLowerCase())
  if (exact !== undefined) return exact
  return nearestAspectRatio(token, allowed.filter((a) => !PASSTHROUGH_ASPECT_TOKENS.has(a.toLowerCase()))) ?? allowed[0]!
}

/**
 * Read a catalog lever off an UNVALIDATED input as a trimmed string.
 *
 * `normalizeVideoRequestParams` runs in both routes' creditGuard preHandler —
 * which fires BEFORE the route's Zod parse — and in all four `buildPayload`
 * branches, whose `data` is persisted workflow JSON that an agent/import/
 * FieldMapping can write any JSON type into. A bare `.trim()` therefore throws
 * `TypeError` on `{"resolution": 1080}`: a 500 where the route used to return a
 * clean Zod 400, and in the DAG a thrown lever takes the WHOLE run down after
 * sibling nodes have already reserved and generated. So coerce rather than
 * assume — same posture as `sameOptionValue`, which has always used `String(v)`.
 *
 * `null`/`undefined`/blank mean "absent" (there is nothing to snap) and read as
 * `undefined`, so the priced fill downstream supplies the band the identifier
 * assumes — price and wire still agree. Everything else is stringified: a
 * numeric `1080` becomes `"1080"` and snaps like its string form.
 */
function readOptionToken(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  const s = (typeof value === "string" ? value : String(value)).trim()
  return s === "" ? undefined : s
}

/** The sizes Grok Imagine renders a text- or image-to-video clip at, each at a per-second rate of its own. */
export const GROK_IMAGINE_RESOLUTIONS = ["480p", "720p", "1080p"] as const

/**
 * The sizes and lengths a VIDEO run on `modelId` takes: its catalog entry's.
 * `grok` is the one id whose entry is another model's: it is Grok Imagine's
 * text-to-video id, and the catalog's `grok` is the image model, which lists
 * neither. From text it takes every size Grok Imagine renders, and the lengths
 * of its image-to-video id. A reader that fits a video request asks this, never
 * the entry itself, which would drop both for `grok`.
 */
export function videoRunLevers(modelId: string): Pick<ModelCatalogEntry, "resolutions" | "durations"> {
  if (modelId === "grok") return { resolutions: GROK_IMAGINE_RESOLUTIONS, durations: MODEL_CATALOG["grok-i2v"]?.durations }
  const m = MODEL_CATALOG[modelId]
  return { resolutions: m?.resolutions, durations: m?.durations }
}

export interface NormalizedVideoRequest {
  aspectRatio?: string
  resolution?: string
  adjustments: ModelInputAdjustment[]
}

/**
 * The video lane's LIMITED normalizer: `aspectRatio` + `resolution` only, and
 * only when the catalog actually declares the option list.
 *
 * Three deliberate differences from `normalizeModelInput`:
 *   1. It never DROPS a lever. `normalizeModelInput` removes a value whose list
 *      the catalog doesn't declare; on the video lane `resolution` is a pricing
 *      input, so dropping it would lower the reserved tier and `commit_credits`
 *      never collects an upward delta — a params fix would become a money bug.
 *   2. "Auto" / "adaptive" pass through (see PASSTHROUGH_ASPECT_TOKENS).
 *   3. It snaps to the NEAREST option, not to `allowed[0]`. `normalizeModelInput`
 *      would turn a portrait 9:21 into landscape 16:9 and a 4k request into the
 *      cheapest 480p; nearest matches what the provider adapters and the MCP
 *      normalizer already do, so all three give ONE answer. Its snap policy is
 *      deliberately left alone — it is shared with the image lane and the
 *      copilot, and PR 4 defers changing it.
 *
 * `duration` is deliberately NOT normalized here: the LTX bands make duration
 * legality resolution-dependent, which a flat catalog list can't express, and
 * `buildVideoCreditModelIdentifier` already snaps duration onto a seeded tier.
 * Carrying THAT tier to the wire is `pricedVideoSelection`'s job
 * (`credit-identifiers.ts`), which runs after this one, once resolution is known.
 *
 * An OMITTED lever stays omitted here — filling it is a pricing decision, not a
 * catalog one, and likewise belongs to `pricedVideoSelection`.
 *
 * Case is canonicalised to the catalog's own spelling — the credit identifiers
 * key their tables case-SENSITIVELY (LTX_DURATION_TIERS), so this is the single
 * place a "4K" becomes "4k", and it runs before every identifier site.
 *
 * Pure — so the credit-identifier preHandler, `computeCredits`, the reservation
 * site and the payload build can all call it and cannot disagree (spec §4).
 */
export function normalizeVideoRequestParams(
  modelId: string,
  input: {
    aspectRatio?: string
    resolution?: string
    draft?: boolean
    /** The run sends a picture (`videoRunSendsPicture`); undefined: not known (`pictureOnlyAspectRatios` then keeps its ratio). */
    pictured?: boolean
  },
): NormalizedVideoRequest {
  const m = MODEL_CATALOG[modelId]
  // Seeded from the COERCED tokens, never the raw input: this function's own
  // return type promises `string | undefined`, and its callers feed it straight
  // to the credit identifier and the provider wire. Handing back the caller's
  // `1080` or `[]` verbatim would break that promise at exactly the sites that
  // must agree on one value.
  const rawAspect = readOptionToken(input.aspectRatio)
  const aspect = modelId === "kling-4-5-preview" && /^(auto|adaptive)$/i.test(rawAspect ?? "") ? "auto" : rawAspect
  const requestedRes = readOptionToken(input.resolution)
  // Seedance Draft renders at 480p only (the provider rejects anything else),
  // so a draft is PRICED and SENT at 480p whatever resolution came with it — an
  // agent, an import or a FieldMapping can pair `draft` with 720p, and the
  // reservation must not follow the stale value. An omitted resolution is a
  // fill, not a correction, so it reports nothing.
  const draft = input.draft === true && isSeedanceDraftCapable(modelId)
  const res = draft ? SEEDANCE_DRAFT_RESOLUTION : requestedRes
  const out: NormalizedVideoRequest = { aspectRatio: aspect, resolution: res, adjustments: [] }
  if (draft && requestedRes !== undefined && requestedRes.toLowerCase() !== SEEDANCE_DRAFT_RESOLUTION) {
    out.adjustments.push({
      field: "resolution", from: requestedRes, to: SEEDANCE_DRAFT_RESOLUTION,
      reason: `A draft renders at ${SEEDANCE_DRAFT_RESOLUTION} only — using "${SEEDANCE_DRAFT_RESOLUTION}" instead of "${requestedRes}". Finalize the draft to get the same take at 1080p.`,
    })
  }
  if (!m) return out

  if (m.aspectRatios?.length && aspect && !PASSTHROUGH_ASPECT_TOKENS.has(aspect.toLowerCase())) {
    const next = fitAspectRatioToModel(modelId, aspect)
    // A case-only difference is the same ratio canonicalised, not a correction.
    if (next.toLowerCase() !== aspect.toLowerCase()) {
      out.adjustments.push({
        field: "aspectRatio", from: aspect, to: next,
        reason: `${m.label} does not support aspect ratio "${aspect}" — using "${next}" instead. Supported: ${m.aspectRatios.join(", ")}.`,
      })
    }
    out.aspectRatio = next
  }

  // The video run's own sizes: the catalog's `grok` is the image model, which lists none.
  const { resolutions } = videoRunLevers(modelId)
  if (resolutions?.length && res) {
    const allowed = resolutions
    const exact = allowed.find((a) => a === res) ?? allowed.find((a) => a.toLowerCase() === res.toLowerCase())
    // Seedance 2.5: a 4K spelling (`2160p`, `UHD`, any case) is 4K (decided 2026-11-27).
    const fourK = exact === undefined ? explicitFourKOf(modelId, res) : undefined
    if (exact !== undefined) {
      out.resolution = exact
    } else if (fourK !== undefined && allowed.includes(fourK)) {
      out.adjustments.push({ field: "resolution", from: res, to: fourK, reason: fourKSpellingReason(m.label, res) })
      out.resolution = fourK
    } else {
      // A provider that COLLAPSES an unrecognised band renders its declared
      // default no matter what we send, so that default — not the nearest band
      // — is the value the wire and the price must both carry.
      // On a model where only an explicit 4K is 4K (Seedance 2.5, decided
      // 2026-11-25), an off-list value snaps among the bands below 4K, where it
      // landed before the model listed 4K (a 2k or a 1440p is 1080p).
      const next = m.unlistedResolutionRendersAs ?? nearestResolutionBand(res, resolutionsALooseRequestMayLandOn(modelId, res, allowed))
      out.adjustments.push({
        field: "resolution", from: res, to: next,
        reason: `${m.label} does not support resolution "${res}" — using "${next}" instead. Supported: ${allowed.join(", ")}.`,
      })
      out.resolution = next
    }
  }

  // A ratio the model renders only at some sizes (HappyWan Prime's UHD and
  // DCI, 4K only): judged on the size alone here; the request builder also
  // judges the frames the run sends. A ratio it renders only from a picture
  // (Seedance 2.6's "adaptive") is judged when the caller knows the run's
  // pictures (`pictured`).
  out.aspectRatio = limitedAspectRatioAtRun(modelId, m, out.aspectRatio, out.resolution, { framed: false, pictured: input.pictured }, out.adjustments)

  return out
}

/**
 * The frame rate a run of `modelId` sends and renders: `fps` when the model
 * lists it (`frameRates`; a numeric string is read as its number), else the
 * model's default (the first listed). Undefined for a model with no frame-rate
 * setting, whatever `fps` says, so nothing is forwarded for it. THE one reading
 * of a request's frame rate: the routes, the workflow run, the KIE runner and
 * the length cap ({@link videoDurationsAt}) all read it.
 */
export function videoFrameRateFor(modelId: string | undefined, fps: unknown): number | undefined {
  const rates = modelId ? MODEL_CATALOG[modelId]?.frameRates : undefined
  if (!rates?.length) return undefined
  const n = typeof fps === "number" ? fps : typeof fps === "string" && fps.trim() !== "" ? Number(fps.trim()) : Number.NaN
  return rates.includes(n) ? n : rates[0]
}

/**
 * The lengths `modelId` renders at a resolution and a frame rate: its
 * `durations`, less those past `longClipLimit.maxSeconds` when the resolution
 * (any case) or the frame rate ({@link videoFrameRateFor}) is one the limit
 * names. A model without a limit answers its `durations` unchanged (undefined
 * when it lists none). Pass the resolution the run is sent at.
 */
export function videoDurationsAt(
  modelId: string,
  at: { resolution?: string; fps?: unknown },
): readonly number[] | undefined {
  const m = MODEL_CATALOG[modelId]
  const all = m?.durations
  const limit = m?.longClipLimit
  if (!all || !limit) return all
  const res = typeof at.resolution === "string" ? at.resolution.trim().toLowerCase() : undefined
  const fps = videoFrameRateFor(modelId, at.fps)
  const limited =
    (res !== undefined && (limit.resolutions ?? []).some((r) => r.toLowerCase() === res)) ||
    (fps !== undefined && (limit.frameRates ?? []).includes(fps))
  return limited ? all.filter((d) => d <= limit.maxSeconds) : all
}

// =============================================================================
// Frontend picker helpers — return `{value, label}[]` shapes that the
// existing config-panel components expect, derived from the catalog so we
// don't duplicate registries between backend and frontend.
// =============================================================================

/**
 * Global value-label decorations. Per-model overrides live on
 * `ModelCatalogEntry.valueLabels` (e.g. Hailuo's "1080P (6s max)").
 *
 * Add entries here when a value should render with a richer human label.
 * Plain values (3:2, 4:3, 720p, etc.) can stay undecorated — the value
 * itself is the label and we fall back to `value` automatically.
 */
const MODEL_VALUE_LABELS: Record<string, string> = {
  // aspect ratios
  "1:1": "1:1 (Square)",
  "16:9": "16:9 (Landscape)",
  "9:16": "9:16 (Portrait)",
  "21:9": "21:9 (Ultra-wide)",
  "9:21": "9:21 (Tall ultra-wide)",
  "auto": "Auto",
  "adaptive": "Adaptive",
  // image resolutions
  "1K": "1K (Standard)",
  // Only Seedream 5.5 lists it.
  "1.5K": "1.5K (Medium)",
  "2K": "2K (High)",
  // Only Seedream 5.5 lists it, as its largest size.
  "3K": "3K (Ultra)",
  "4K": "4K (Ultra)",
  "4k": "4K",
  "2k": "2K",
  "8K": "8K (Ultra)",
  // qualities
  "low": "Low (Fast)",
  "medium": "Medium (Balanced)",
  "high": "High (Detailed)",
  "basic": "Basic (2K)",
  "TURBO": "Turbo (fast)",
  "BALANCED": "Balanced",
  "QUALITY": "Quality (best)",
}

function decorateLabel(model: ModelCatalogEntry, value: string): string {
  return model.valueLabels?.[value] ?? MODEL_VALUE_LABELS[value] ?? value
}

export interface LabeledOption {
  value: string
  label: string
}

/** Return `{value, label}[]` for the model's aspect ratios, or `null` if none. */
export function getAspectRatioOptions(modelId: string): LabeledOption[] | null {
  const m = MODEL_CATALOG[modelId]
  if (!m?.aspectRatios) return null
  return m.aspectRatios.map((v) => ({ value: v, label: decorateLabel(m, v) }))
}

/** Return `{value, label}[]` for the model's resolution lever, or `null` if none. */
export function getResolutionOptions(modelId: string): LabeledOption[] | null {
  const m = MODEL_CATALOG[modelId]
  if (!m?.resolutions) return null
  return m.resolutions.map((v) => ({ value: v, label: decorateLabel(m, v) }))
}

/** Return `{value, label}[]` for the model's quality lever, or `null` if none. */
export function getQualityOptions(modelId: string): LabeledOption[] | null {
  const m = MODEL_CATALOG[modelId]
  if (!m?.qualities) return null
  return m.qualities.map((v) => ({ value: v, label: decorateLabel(m, v) }))
}

/** Return the model's allowed durations (in seconds), or `null` if none. */
export function getDurationsForModel(modelId: string): number[] | null {
  const m = MODEL_CATALOG[modelId]
  if (!m?.durations) return null
  return [...m.durations]
}

/**
 * Min/max credits across all pricing variants — used by the frontend's
 * "5–8 cr" range badge in the model dropdown. `null` for models with a
 * single price point.
 */
export function getCreditRange(modelId: string): { min: number; max: number } | null {
  const m = MODEL_CATALOG[modelId]
  if (!m || m.pricing.length < 2) return null
  let min = Infinity
  let max = -Infinity
  for (const p of m.pricing) {
    if (p.credits < min) min = p.credits
    if (p.credits > max) max = p.credits
  }
  return { min, max }
}

/** Whether the model declares a given capability flag in its `features` array. */
export function hasFeature(modelId: string, feature: string): boolean {
  return MODEL_CATALOG[modelId]?.features?.includes(feature) ?? false
}

/**
 * Whether a seed on this model does anything — false only for a catalog entry
 * that declares `noSeed`. An unknown or missing id answers true, so a surface
 * never hides a Seed field for a model it knows nothing about.
 */
export function modelTakesSeed(modelId: string | undefined): boolean {
  if (!modelId) return true
  return MODEL_CATALOG[modelId]?.noSeed !== true
}

/**
 * All ids in the catalog whose `features` includes the given flag. Used by
 * frontend to build PROVIDERS_WITH_END_FRAME / PROVIDERS_WITH_REFERENCES
 * lists derived from the catalog.
 */
export function modelsWithFeature(feature: string): string[] {
  return Object.values(MODEL_CATALOG)
    .filter((m) => m.features?.includes(feature))
    .map((m) => m.id)
}

/**
 * Map of `{modelId: durations[]}` for every catalog entry whose `modes`
 * includes the given mode. Used to derive KIE_VIDEO_DURATIONS (mode i2v)
 * and KIE_T2V_DURATIONS (mode t2v) on the frontend.
 */
export function durationsByMode(mode: ModelMode): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const m of Object.values(MODEL_CATALOG)) {
    if (!m.modes.includes(mode)) continue
    if (!m.durations) continue
    out[m.id] = [...m.durations]
  }
  return out
}

/**
 * Map of `{modelId: LabeledOption[]}` for every catalog entry of the given
 * kind that exposes a resolution lever. Used to derive
 * IMAGE_RESOLUTION_OPTIONS / VIDEO_RESOLUTION_OPTIONS on the frontend.
 */
export function resolutionOptionsByKind(kind: ModelKind): Record<string, LabeledOption[]> {
  const out: Record<string, LabeledOption[]> = {}
  for (const m of Object.values(MODEL_CATALOG)) {
    if (m.kind !== kind) continue
    if (!m.resolutions) continue
    out[m.id] = m.resolutions.map((v) => ({ value: v, label: decorateLabel(m, v) }))
  }
  return out
}

/**
 * Map of `{modelId: LabeledOption[]}` for every catalog entry of the given
 * kind that exposes an aspect_ratio lever.
 */
export function aspectRatioOptionsByKind(kind: ModelKind): Record<string, LabeledOption[]> {
  const out: Record<string, LabeledOption[]> = {}
  for (const m of Object.values(MODEL_CATALOG)) {
    if (m.kind !== kind) continue
    if (!m.aspectRatios) continue
    out[m.id] = m.aspectRatios.map((v) => ({ value: v, label: decorateLabel(m, v) }))
  }
  return out
}

/** Same shape as `aspectRatioOptionsByKind` but for `qualities`. */
export function qualityOptionsByKind(kind: ModelKind): Record<string, LabeledOption[]> {
  const out: Record<string, LabeledOption[]> = {}
  for (const m of Object.values(MODEL_CATALOG)) {
    if (m.kind !== kind) continue
    if (!m.qualities) continue
    out[m.id] = m.qualities.map((v) => ({ value: v, label: decorateLabel(m, v) }))
  }
  return out
}

/** Same shape as `qualityOptionsByKind` but for `backgrounds`. */
export function backgroundOptionsByKind(kind: ModelKind): Record<string, LabeledOption[]> {
  const out: Record<string, LabeledOption[]> = {}
  for (const m of Object.values(MODEL_CATALOG)) {
    if (m.kind !== kind) continue
    if (!m.backgrounds) continue
    out[m.id] = m.backgrounds.map((v) => ({ value: v, label: decorateLabel(m, v) }))
  }
  return out
}

/** How an output format is named in a menu. */
export const IMAGE_OUTPUT_FORMAT_LABELS: Readonly<Record<string, string>> = {
  auto: "Auto",
  png: "PNG",
  jpeg: "JPEG",
  webp: "WebP",
  gif: "GIF (animated)",
  svg: "SVG (vector)",
}

/** How an SVG level of detail is named in a menu (its own table: `max` is also a quality). */
export const IMAGE_SVG_LEVEL_LABELS: Readonly<Record<string, string>> = {
  standard: "SVG Standard",
  detailed: "SVG Detailed",
  max: "SVG Max",
}

/** The output formats per model of a kind, the model's default first. No entry: a single format, not a setting. */
export function outputFormatOptionsByKind(kind: ModelKind): Record<string, LabeledOption[]> {
  const out: Record<string, LabeledOption[]> = {}
  for (const m of Object.values(MODEL_CATALOG)) {
    if (m.kind !== kind || !m.outputFormats || m.outputFormats.length < 2) continue
    out[m.id] = m.outputFormats.map((v) => ({ value: v, label: IMAGE_OUTPUT_FORMAT_LABELS[v] ?? v }))
  }
  return out
}

/** The SVG levels per model of a kind that writes SVG. */
export function svgLevelOptionsByKind(kind: ModelKind): Record<string, LabeledOption[]> {
  const out: Record<string, LabeledOption[]> = {}
  for (const m of Object.values(MODEL_CATALOG)) {
    if (m.kind !== kind || !m.outputFormats?.includes("svg") || !m.svgLevels) continue
    out[m.id] = m.svgLevels.map((v) => ({ value: v, label: IMAGE_SVG_LEVEL_LABELS[v] ?? v }))
  }
  return out
}

/** One shaped model row for a picker — capabilities derived from the catalog. */
export interface ModelMenuOption {
  /** Catalog id (the API enum value). */
  id: string
  /** Human-readable display name from the catalog. */
  label: string
  /** Resolution levers, `[]` when the model exposes none. */
  resolutions: LabeledOption[]
  /** Aspect-ratio levers, `[]` when the model exposes none. */
  aspectRatios: LabeledOption[]
  /** Duration levers in seconds (union of i2v+t2v modes); `[]` for image / fixed-duration models. */
  durations: { value: number; label: string }[]
}

/**
 * Build shaped picker rows for one catalog `kind` from a caller-supplied id
 * allowlist (the curation — which ids, in what order, stays the caller's). Every
 * CAPABILITY is derived from the catalog accessors, never hardcoded, so the menu
 * can't drift as the catalog evolves. Ids absent from the catalog or of the
 * wrong kind are skipped (so a stale allowlist entry drops out cleanly). Pure;
 * returns fresh arrays (never aliases the accessor maps).
 */
export function buildModelMenu(
  kind: ModelKind,
  allowlist: readonly string[],
): ModelMenuOption[] {
  const resByModel = resolutionOptionsByKind(kind)
  const arByModel = aspectRatioOptionsByKind(kind)
  const i2v = durationsByMode("i2v")
  const t2v = durationsByMode("t2v")
  const out: ModelMenuOption[] = []
  for (const id of allowlist) {
    const entry = MODEL_CATALOG[id]
    if (!entry || entry.kind !== kind) continue
    const durations = Array.from(new Set([...(i2v[id] ?? []), ...(t2v[id] ?? [])]))
      .sort((a, b) => a - b)
      .map((n) => ({ value: n, label: `${n}s` }))
    out.push({
      id: entry.id,
      label: entry.label,
      resolutions: [...(resByModel[id] ?? [])],
      aspectRatios: [...(arByModel[id] ?? [])],
      durations,
    })
  }
  return out
}

/** All `{modelId: {min, max}}` entries that have variable pricing (>1 variant). */
export function creditRangesAll(): Record<string, { min: number; max: number }> {
  const out: Record<string, { min: number; max: number }> = {}
  for (const m of Object.values(MODEL_CATALOG)) {
    const range = getCreditRange(m.id)
    if (range) out[m.id] = range
  }
  return out
}

/**
 * Tuple of model ids for a given kind + one or more modes. Built for use as
 * a Zod `z.enum()` argument so MCP tool input schemas stay in sync with the
 * catalog without manual maintenance.
 *
 * Filters out `mcpHidden: true` entries by default — pass `includeHidden`
 * to surface legacy versions (used internally by validators that still need
 * to recognize older ids forwarded by direct API callers).
 *
 * Pass `kind: null` to skip the kind filter — useful for cross-kind ids
 * like "grok" (catalog kind=image, modes include both t2i and t2v).
 */
export function modelIdsByKindMode(
  kind: ModelKind | null,
  modes: readonly ModelMode[],
  opts: { includeHidden?: boolean } = {},
): [string, ...string[]] {
  const includeHidden = opts.includeHidden === true
  const ids = Object.values(MODEL_CATALOG)
    .filter((m) => (kind === null ? true : m.kind === kind))
    .filter((m) => m.modes.some((md) => modes.includes(md)))
    .filter((m) => includeHidden || !m.mcpHidden)
    .filter((m) => !m.docsHidden && m.pickerHidden !== true)
    .map((m) => m.id)
    .sort()
  if (ids.length === 0) {
    throw new Error(
      `modelIdsByKindMode: no models match kind=${kind ?? "*"} modes=[${modes.join(",")}]`,
    )
  }
  return ids as [string, ...string[]]
}
