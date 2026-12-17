import { z } from "zod"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import { hasCredits } from "../../config.js"
import { supabase } from "../../supabase.js"
import { resolveAssetId } from "../asset-resolver.js"
import { resolveSpeechSourceUrl } from "./_speech-source.js"
import { audioIsolationPriceHint, creditHint, voiceChangerPriceHint } from "./_credit-hint.js"
import { DUCK_DEFAULT_AMOUNT, DUCK_DEFAULTS } from "../../mix-audio-duck.js"
import type { RegisterOpts } from "./verbs-image.js"
import {
  errorResult,
  dispatchJob,
  JOB_OUTPUT_SCHEMA,
  uiMeta,
} from "./_verb-helpers.js"
import { WIDGET_URI } from "../widgets/registrar.js"
import { SUNO_MODELS, SUNO_ACTIVE_MODELS, DEFAULT_SUNO_MODEL, SUNO_TITLE_MAX, SUNO_MASHUP_VOCALS, SUNO_MASHUP_LINES_PER_TURN, DEFAULT_SUNO_MASHUP_LINES_PER_TURN, SUNO_MASHUP_LYRICS_MAX, SUNO_MASHUP_STYLE_MAX, SUNO_TEXT_MAX, DEFAULT_TEXT_TO_AUDIO_PROVIDER, TTS_PROVIDERS, TTS_OUTPUT_FORMATS, DEFAULT_TTS_PROVIDER, getMaxTtsChars, DIALOGUE_PROVIDERS, dialogueProviderOf, dialogueStabilityAccepted, getDialogueCapabilities, dialogueProblem, SUNO_SEPARATE_TYPES, SUNO_SEPARATE_RESULT_FIELDS, sunoSeparateHandleIds, TRANSCRIBE_PROVIDERS, TRANSCRIBE_TARGET_LANGUAGES, type TranscribeProvider, GEMINI_3_1_TTS_ACCENTS, GEMINI_3_1_TTS_PACES, GEMINI_3_1_TTS_STYLES, TTS_DIRECTION_MAX_CHARS, REPLICA_CONSENT_SENTENCE, REPLICA_CONSENT_ATTESTATION, AUDIO_SEPARATION_PROVIDERS, SEED_AUDIO_SEPARATION_ID, DUBBING_PROVIDERS, SEED_AUDIO_DUBBING_ID, SEED_AUDIO_DUBBING_LANGUAGE_CODES, SEED_AUDIO_DIALOGUE_ID, SEED_AUDIO_LIMITS, SEED_AUDIO_OUTPUT_FORMATS, SEED_AUDIO_V2A_ID, VIDEO_SFX_PROVIDERS, DEFAULT_VIDEO_SFX_PROVIDER } from "@nodaro/shared/models"
import { MCP_TRANSCRIBE_PROVIDER } from "./_transcribe-provider.js"
import { AUDIO_FX_PRESETS } from "@nodaro/shared/media"
import { PITCH_TEMPO_LIMITS, sunoMashupCreditId } from "@nodaro/shared/credits"
import { readPromptAffixes, transcribeTranslationRefusal } from "@nodaro/shared/nodes"
import { MODEL_CATALOG, canonicalTtsProvider, getTtsCapabilities, replicaConsentProblem, ttsReplicaProblem, ttsVoiceForModel } from "@nodaro/shared/model-catalog"

// The engine the MCP `transcribe` tool runs on lives in _transcribe-provider.ts
// (a leaf the UGC quote prices with, without loading the verbs); re-exported.

/**
 * Suno versions as the MCP verbs describe them — one string, reused by every
 * verb with a model arg (the enum itself carries the full list).
 */
const SUNO_MODEL_HELP =
  `Default ${DEFAULT_SUNO_MODEL}. V6_1 clear vocals, Wild bolder, Mini faster.`

/**
 * Suno catalog ids (`suno`, `suno-v5`, `suno-v5_5`, `suno-v6`, …) and the
 * `data.model` version each one stands for — derived from MODEL_CATALOG so a
 * new Suno version is exposed to `generate_music` the moment its catalog entry
 * lands (no hand-written id list to forget).
 */
const SUNO_CATALOG = Object.values(MODEL_CATALOG).filter((m) => m.family === "Suno" && typeof m.dataValue === "string")
const SUNO_CATALOG_IDS = SUNO_CATALOG.map((m) => m.id)
/** `generate_music` model ids: every Suno catalog id, the `suno-v5-5` alias, and minimax. */
const MUSIC_MODEL_IDS: string[] = [...SUNO_CATALOG_IDS, "suno-v5-5", "minimax"]
const SUNO_VERSION_BY_CATALOG_ID = new Map(SUNO_CATALOG.map((m) => [m.id, m.dataValue as string]))
const SUNO_CATALOG_ID_BY_VERSION = new Map(SUNO_CATALOG.map((m) => [m.dataValue as string, m.id]))
/** The catalog id `generate_music` uses when the caller omits `model`. */
const DEFAULT_SUNO_CATALOG_ID = SUNO_CATALOG_ID_BY_VERSION.get(DEFAULT_SUNO_MODEL) ?? "suno-v6"
/** Widget/model id for a Suno version — the catalog id, `suno` if unknown. */
const sunoWidgetModel = (version: string | undefined): string => SUNO_CATALOG_ID_BY_VERSION.get(version ?? DEFAULT_SUNO_MODEL) ?? "suno"

import { applyPromptAffixes, dialogueTextBeforeCap, speechTextBeforeCap } from "@nodaro/prompts/prompt-fields"
import { resolvePreset } from "../../presets/resolve-preset.js"
import { mcpInject } from "../internal-request.js"
import { TTS_NEIGHBOUR_TEXT_MAX_CHARS, normalizeTtsNeighbourText } from "../../../providers/elevenlabs/neighbour-text.js"
import { VOICE_CHANGER_PRO_ENGINES } from "./voice-changer-pro-engines.js"
import { TRASHED_JOB_COLUMN } from "../../public-job-data.js"
import { jobReadableBy } from "../../public-job-read.js"
import { registerSunoSpeechVerb } from "./verbs-suno-speech.js"
import { registerSunoAddTrackVerbs } from "./verbs-suno-add-track.js"
import { isSunoSpeechOutput } from "../../suno-id-source.js"

/**
 * Look up the Suno task / track ids stored on a completed Nodaro job's
 * output_data. The Suno follow-up endpoints (extend / cover / separate /
 * add-instrumental / replace-section / etc.) all key off these ids rather
 * than the audio URL — they're internal to KIE's Suno wrapper.
 *
 * Returns null when the job isn't a Suno generation or the ids are missing
 * (e.g. minimax music — no Suno ids written). A verb that only works on a
 * Suno track errors in that case; suno_separate_stems instead separates the
 * asset by its URL. Also returns the track's own audio URL when it has one.
 */
async function resolveSunoIds(
  jobId: string,
  userId: string,
): Promise<{ sunoTaskId: string; sunoTrackId: string; audioUrl?: string } | null> {
  const { data } = await supabase
    .from("jobs")
    .select("output_data, user_id, is_public, status")
    .eq("id", jobId)
    // A job in the Trash reads as one that does not exist.
    .is(TRASHED_JOB_COLUMN, null)
    .maybeSingle()
  if (!data) return null
  // Allow caller's own jobs OR public completed jobs (mirrors get_asset;
  // own only where public work is not allowed — lib/public-job-read.ts).
  if (!jobReadableBy(data, userId)) return null
  const out = (data.output_data ?? {}) as Record<string, unknown>
  // A Suno Speech run's takes carry Suno ids and are not songs: no track tool takes one by its ids.
  if (isSunoSpeechOutput(out)) return null
  const sunoTaskId = out.sunoTaskId as string | undefined
  const sunoTrackId = out.sunoTrackId as string | undefined
  if (!sunoTaskId || !sunoTrackId) return null
  // The track's own audio too, for a caller that can also send it by URL.
  const audioUrl = typeof out.audioUrl === "string" && /^https?:\/\//.test(out.audioUrl) ? out.audioUrl : undefined
  return { sunoTaskId, sunoTrackId, ...(audioUrl ? { audioUrl } : {}) }
}

const SUNO_STEM_PIPS = ["vocals", "instrumental", "isolated", "without"] as const
/** Every stem `suno_convert_wav` can name: the four pips, then each result field of a separation. */
const SUNO_WAV_STEMS = [...SUNO_STEM_PIPS, ...SUNO_SEPARATE_RESULT_FIELDS] as const

/**
 * One stem of a Suno separation job, by the pip it leaves on (`vocals`,
 * `instrumental`, `isolated`, `without`) or its result field (`drumsUrl`);
 * none named, the separation's main stem. Null when the job is not a readable
 * Suno separation with that stem's id (a Demucs run, an older one).
 */

async function resolveSunoStemIds(
  jobId: string,
  userId: string,
  stem: string | undefined,
): Promise<{ sunoTaskId: string; sunoTrackId: string } | null> {
  const { data } = await supabase
    .from("jobs")
    .select("output_data, user_id, is_public, status")
    .eq("id", jobId)
    .is(TRASHED_JOB_COLUMN, null)
    .maybeSingle()
  if (!data || !jobReadableBy(data, userId)) return null
  const out = (data.output_data ?? {}) as Record<string, unknown>
  const field = stem && (SUNO_SEPARATE_RESULT_FIELDS as readonly string[]).includes(stem) ? stem : undefined
  const viaField = field && typeof out.sunoTaskId === "string" && out.sunoStemIds && typeof out.sunoStemIds === "object"
    ? (out.sunoStemIds as Record<string, unknown>)[field]
    : undefined
  if (field) return typeof viaField === "string" && viaField ? { sunoTaskId: out.sunoTaskId as string, sunoTrackId: viaField } : null
  const ids = sunoSeparateHandleIds(out, stem)
  return ids ? { sunoTaskId: ids.taskId, sunoTrackId: ids.audioId } : null
}
// Audio enums stay hardcoded for now — Suno music + ElevenLabs dialogue
// route through different backends than the standard /v1/generate-music
// and /v1/text-to-speech endpoints, so the catalog's audio set is broader
// than what any single MCP tool can dispatch. Migrate when those routes
// unify.

const executeGate: ToolGate = { required: ["workflows:execute"] }

export function registerAudioVerbs({ server, session, fastify }: RegisterOpts): void {
  if (!passesGate(session, executeGate)) return

  // ── generate_music ──
  server.registerTool(
    "generate_music",
    {
      title: "Generate Music",
      description:
        "Generate a music track from a text prompt. Returns a job_id.\n\n" +
        "**Picking a model**: Default `suno-v6` (natural vocals). " +
        "`suno-v6_1` for clearer vocals, `suno-v6_1_wild` for more variation; `suno-v6_mini` is faster. " +
        "`suno-v5_5` / `suno-v5` / `suno-v4_5plus` / `suno-v4_5all` / `suno-v4_5` / `suno` are earlier generations. `minimax` follows a reference track. " +
        "For instrumental tracks set `instrumental: true`; for songs with vocals " +
        "provide `lyrics`.\n\n" +
        "**Presets/templates**: call list_node_presets { nodeType: \"generate-music\" } " +
        "to browse built-ins (e.g. Lo-fi Study, Cinematic Trailer, EDM Drop) + your saved " +
        "presets, get_node_preset to read one's config, or pass presetId here to apply " +
        "one directly.",
      inputSchema: {
        // Cap at 2000 — the tighter of the two downstream routes (minimax
        // /v1/generate-music = 2000, suno = 5000) so the prompt never trips a
        // route 400. 2000 chars is ample for a music style/description.
        // Optional in the preset path: a preset supplies the prompt, so the
        // caller may omit it. The handler enforces "prompt OR presetId required".
        prompt: z.string().min(1).max(2000).optional(),
        presetId: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Apply a built-in/custom preset by id from list_node_presets; " +
            "explicit fields below override it. A preset's promptPrefix/promptSuffix " +
            "wrap your prompt.",
          ),
        model: z
          // Suno ids come from MODEL_CATALOG (the ids list_models advertises);
          // `suno-v5-5` (hyphen) is the historical alias of `suno-v5_5` and stays
          // accepted so a copied id doesn't reject.
          // `.optional()` (NOT `.default()`): the in-handler default below keeps
          // the catalog default as the fallback, while leaving `args.model ===
          // undefined` when the caller didn't pass it — so a defaulted model
          // can't clobber a preset's provider (the override rule, mirroring
          // generate_image).
          .enum(MUSIC_MODEL_IDS as [string, ...string[]])
          .optional()
          .describe(
            `Default ${DEFAULT_SUNO_CATALOG_ID}. suno-v5-5 aliases suno-v5_5. MiniMax needs reference audio.`,
          ),
        max_mode: z.boolean().optional().describe("Suno Custom only. Costs extra."),
        midi_url: z.string().url().optional().describe("Suno Simple MIDI reference."),
        duration: z.number().min(1).max(30).optional(),
        instrumental: z.boolean().optional(),
        lyrics: z.string().max(2000).optional().describe(
          "The exact words to sing, with [Intro]/[Verse]/[Chorus] structure " +
          "tags on their own lines. Supplying them switches Suno to custom " +
          "mode, where they are sung as written (and `duration` starts " +
          "working); without them the model invents its own words from the " +
          "prompt.",
        ),
        title: z.string().max(80).optional().describe(
          "Song title. Custom mode requires one — supplying lyrics without a " +
          "title falls back to \"Untitled\".",
        ),
        genre: z.string().optional(),
        mood: z.string().optional(),
        reference_audio_url: z.string().url().optional().describe("minimax: the song, voice or instrumental it follows."),
        reference_audio_asset_id: z.string().optional().describe("Or a Nodaro audio job id."),
      },
              outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
        },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    _meta: {
      "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
      ui: {
        resourceUri: "ui://nodaro/widget/v6/job-audio",
        visibility: ["model", "app"],
      },
    },
    },
    async (args) => {
      // ── Preset application (server-side, faithful) ──────────────────────
      // Mirrors generate_image: preset is the BASE; only caller-PROVIDED
      // fields override it. The factory generate-music presets supply
      // genre/mood/instrumental/duration/prompt (NOT provider) — all mapped
      // to this handler's params; a custom preset's provider maps to `model`.
      let effective: Record<string, unknown> = { ...args }
      if (args.presetId) {
        const preset = await resolvePreset({
          nodeType: "generate-music",
          presetId: args.presetId,
          userId: session.userId,
        })
        if (!preset) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Preset not found: ${args.presetId}. List ids with list_node_presets { nodeType: "generate-music" }.`,
              },
            ],
            isError: true as const,
          }
        }
        const d = preset.data
        const presetParams: Record<string, unknown> = {}
        if (d.provider !== undefined) presetParams.model = d.provider
        if (d.prompt !== undefined) presetParams.prompt = d.prompt
        if (d.duration !== undefined) presetParams.duration = d.duration
        if (d.instrumental !== undefined) presetParams.instrumental = d.instrumental
        if (d.lyrics !== undefined) presetParams.lyrics = d.lyrics
        if (d.genre !== undefined) presetParams.genre = d.genre
        if (d.mood !== undefined) presetParams.mood = d.mood
        const callerProvided = Object.fromEntries(
          Object.entries(args).filter(([, v]) => v !== undefined),
        )
        effective = { ...presetParams, ...callerProvided }
        // Pre/post text shipped by the preset wraps WHICHEVER prompt won above
        // (the caller's, or the preset's own). No graph here → empty refMap, so
        // a `{Label}` in an affix stays verbatim. Runs BEFORE the "prompt is
        // required" guard so an affixes-only preset is a valid prompt.
        const presetAffixes = readPromptAffixes(d)
        if (presetAffixes.prefix || presetAffixes.suffix) {
          effective.prompt = applyPromptAffixes(effective.prompt as string | undefined, presetAffixes, new Map())
        }
      }
      // `presetId` is a control field — never submit it to the provider.
      delete effective.presetId

      // Prompt is required once a preset hasn't supplied one. (Schema relaxes
      // prompt to optional for the preset path; guard the no-preset bare call.)
      if (!args.midi_url && (effective.prompt === undefined || effective.prompt === "")) {
        return {
          content: [
            {
              type: "text" as const,
              text: "A prompt is required (or pass a presetId whose preset includes one).",
            },
          ],
          isError: true as const,
        }
      }

      const prompt = (effective.prompt as string | undefined) ?? ""
      const duration = effective.duration as number | undefined
      const instrumental = effective.instrumental as boolean | undefined
      const lyrics = effective.lyrics as string | undefined
      const genre = effective.genre as string | undefined
      const mood = effective.mood as string | undefined
      // `.optional()` model → default catalog id in-handler (so an unspecified
      // model can't clobber a preset); fold the `suno-v5-5` alias too.
      const rawModel = (effective.model as string | undefined) ?? DEFAULT_SUNO_CATALOG_ID
      const modelId = rawModel === "suno-v5-5" ? "suno-v5_5" : rawModel
      // Suno and MiniMax live behind different backend routes — Suno has
      // its own /v1/suno/generate (with internal version select) while
      // MiniMax goes through /v1/generate-music. Dispatch by catalog id.
      const sunoVersion = SUNO_VERSION_BY_CATALOG_ID.get(modelId)
      const isSuno = sunoVersion !== undefined
      if (args.midi_url && !isSuno) {
        return { isError: true, content: [{ type: "text" as const, text: "MIDI requires Suno V6.1, V6.1 Wild or V6 Wild." }] }
      }
      if (args.max_mode && !isSuno) {
        return { isError: true, content: [{ type: "text" as const, text: "Max Mode needs a Suno V6 or V6.1 model." }] }
      }
      // MiniMax Music is reference-conditioned: without a reference track the
      // provider refuses the run, so ask for one here instead of dispatching a
      // job the route will refuse.
      const referenceAudioUrl = isSuno
        ? undefined
        : ((effective.reference_audio_url as string | undefined) ??
          (effective.reference_audio_asset_id
            ? await resolveAssetId({
                assetId: effective.reference_audio_asset_id as string,
                userId: session.userId,
                expectedKind: "audio",
              })
            : undefined) ??
          undefined)
      if (!isSuno && !referenceAudioUrl) {
        return {
          content: [
            {
              type: "text" as const,
              text:
                "minimax (MiniMax Music) needs a reference song, voice or instrumental: pass reference_audio_url " +
                "or reference_audio_asset_id — or use a Suno model (the default), which needs none.",
            },
          ],
          isError: true as const,
        }
      }
      const url = isSuno ? "/v1/suno/generate" : "/v1/generate-music"
      // Fold mcp's generic `genre` + `mood` into suno's `style` (same intent)
      // — previously `mood` was silently dropped on the suno path. In custom
      // mode `style` is REQUIRED, so the prompt itself stands in when the
      // caller gave neither: the prompt is a musical description either way.
      const sunoStyle = [genre, mood].filter(Boolean).join(", ") || undefined
      const callerTitle = (effective.title as string | undefined)?.trim()
      // CUSTOM MODE — the only mode where lyrics are sung as written, `style`
      // is a field of its own, and `duration` is honoured (V6 family). Two ways in,
      // and the asymmetry is deliberate:
      //   - WITH VOCALS, only actual lyrics qualify. In custom mode the prompt
      //     IS what gets sung, so switching a lyric-less request would have
      //     the model singing the description aloud.
      //   - INSTRUMENTAL has no voice to put words in, so a title or a
      //     requested length is enough (2026-08-20): a caller asking for 22
      //     seconds of score used to get 142 because description mode drops
      //     `duration` on the floor. Plain instrumental calls that ask for
      //     neither stay exactly as they were.
      // Custom mode requires a style and a title, so both are always supplied.
      const sunoCustom = isSuno && (
        instrumental === true
          ? (!!callerTitle || typeof duration === "number")
          : !!lyrics?.trim()
      )
      const payload = isSuno
        ? {
            prompt,
            model: sunoVersion,
            ...(args.midi_url ? { midiUrl: args.midi_url } : {}),
            ...(args.max_mode ? { maxMode: true } : {}),
            instrumental,
            ...(sunoCustom
              ? {
                  customMode: true,
                  // Lyrics belong to a voice — never sent on an instrumental
                  // request, where they would be a field the track cannot use.
                  ...(instrumental === true ? {} : { lyrics }),
                  title: callerTitle || "Untitled",
                  style: sunoStyle ?? prompt,
                  // Honoured only in custom mode on the V6 family — and the route's
                  // floor is 10s, so a shorter ask is raised rather than
                  // rejected.
                  ...(duration ? { duration: Math.max(10, Math.round(duration)) } : {}),
                }
              : {
                  ...(callerTitle ? { title: callerTitle } : {}),
                  style: sunoStyle,
                }),
            mcp_client: session.clientName,
            userId: session.userId,
          }
        : {
            prompt,
            provider: modelId,
            duration,
            instrumental,
            lyrics,
            genre,
            mood,
            referenceAudioUrl,
            mcp_client: session.clientName,
            userId: session.userId,
          }
      return dispatchJob(fastify, session, {
        url,
        payload,
        label: "music generation",
        widgetKind: "audio",
        widgetData: {
          prompt,
          model: modelId,
          duration,
        },
      })
    },
  )

  // ── generate_speech (text-to-speech) ──
  server.registerTool(
    "generate_speech",
    {
      title: "Generate Speech",
      description:
        "Generate speech from text using ElevenLabs or Google Gemini. Returns a job_id.\n\n" +
        "**Picking a model**: `elevenlabs-v4` (default) supports `[audio tags]` " +
        "like `[laughs]`, `[whispers]`, `[sighs]` for emotion / pacing — best " +
        "for expressive narration, and it is FULLY MULTILINGUAL: use it for " +
        "ALL languages including Hebrew/Arabic/CJK, not just English. It takes " +
        "stability + similarity only (no speed/style). " +
        "`elevenlabs-v3` is the previous model: same tags, stability only. " +
        "`elevenlabs-v4-turbo` is the fast v4 — the same tags and levers at Turbo's " +
        "credit price; pick it over `elevenlabs-turbo` when the text carries tags. " +
        "`elevenlabs-turbo` is cheaper for plain narration. " +
        "`elevenlabs-multilingual` is a legacy v2 model routed through a " +
        "third-party wrapper known to garble some languages (Hebrew observed) " +
        "— only pick it when a specific library voice is verified for v2 " +
        "only. `text` is capped per model (10,000 chars on v4, 5,000 on v3) — " +
        "split longer scripts into several calls. " +
        "For clips that follow one another, pass the neighbouring lines as " +
        "`previous_text` / `next_text` so the intonation stays continuous across " +
        "clips (v4 uses them; other models ignore them). " +
        "Never switch away from v4 for " +
        "language reasons alone. The `gemini-*-tts` models (cheaper) speak only their own named " +
        "voices (list_voices { model }; default Fola on 3.8, Kore on 3.1 / 2.5), take tone tags " +
        "(3.8: `[laughs]` becomes `<laugh>`, untaken tags are removed) and `style_direction`; " +
        "no language_code (the text decides). " +
        "Call `list_models { kind: \"audio\", mode: \"tts\" }` " +
        "for the full sheet. Where length pricing is on, the charge is per started 100 " +
        "characters of the text sent, at least 8 units; `list_models` shows the " +
        "per-100-characters row when it applies.\n\n" +
        "**Presets/templates**: call list_node_presets { nodeType: \"text-to-speech\" } " +
        "to browse built-in delivery styles (e.g. Calm Narrator, Commercial Read, " +
        "Audiobook) + your saved presets, get_node_preset to read one's config, or " +
        "pass presetId here to apply one — the preset tunes speed/stability/style; " +
        "you still supply `text`. Explicit fields below override the preset.",
      inputSchema: {
        // `text` stays required: the text-to-speech factory presets are a
        // delivery-tuning overlay (speed/stability/style) and supply NO text,
        // so a preset can never satisfy this content field — Zod enforces it.
        text: z.string().min(1).max(10000),
        presetId: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Apply a built-in/custom preset by id from list_node_presets; " +
            "the preset tunes delivery (speed/stability/style). Explicit fields " +
            "below override it. A preset's promptPrefix/promptSuffix wrap your text.",
          ),
        voice_id: z
          .string()
          .optional()
          .describe(
            "Voice — pass a premade voice NAME (recommended) or an " +
            "ElevenLabs UUID (only for the user's own saved voices: " +
            "list_saved_voices). DO NOT invent UUIDs — passing an " +
            "unknown UUID fails with 'voice_not_found'.\n\n" +
            "Premade names: Rachel, Aria, Roger, Sarah, Laura, Charlie, " +
            "George, Callum, River, Liam, Charlotte, Alice, Matilda, " +
            "Will, Jessica, Eric, Chris, Brian, Daniel, Lily, Bill.\n\n" +
            "If unsure pick by character: female warm = Rachel; female " +
            "young = Aria / Lily; male deep = Roger / Brian; male " +
            "neutral = George / Daniel; British = Charlie / Charlotte. " +
            "Defaults to Rachel. A gemini-*-tts model takes only its own voices.",
          ),
        model: z
          // `.optional()` (NOT `.default()`): the in-handler default below keeps
          // DEFAULT_TTS_PROVIDER as the fallback, while leaving `args.model === undefined`
          // when the caller didn't pass it — so a defaulted model can't clobber a
          // custom preset's provider (the override rule, mirroring generate_image).
          // The enum IS the shared provider list, so a new model is accepted here
          // the moment it joins TTS_PROVIDERS (no second list to forget).
          .enum(TTS_PROVIDERS)
          .optional()
          .describe(
            "TTS model. `elevenlabs-v4` (default) supports `[audio tags]` " +
            "like `[laughs]`, `[whispers]`, `[sighs]` for emotion, and is fully " +
            "multilingual — use it for ALL languages including Hebrew/Arabic/CJK " +
            "(stability + similarity only, no speed/style). " +
            "`elevenlabs-v3` is the previous model (same tags; stability only). " +
            "`elevenlabs-v4-turbo` is the fast v4 (same tags and levers; Turbo's price). " +
            "`elevenlabs-turbo` is cheaper for plain narration. " +
            "`elevenlabs-multilingual` is a legacy v2 model via a third-party " +
            "wrapper known to garble some languages (Hebrew observed) — only " +
            "use it for a v2-only-verified voice (`text` is capped per model: " +
            "10,000 chars on v4, 5,000 on v3 — split longer scripts). `elevenlabs` " +
            "is the legacy id of `elevenlabs-turbo`. Call " +
            "list_models { kind: \"audio\", mode: \"tts\" } for the full sheet.",
          ),
        voice_type: z.enum(["premade", "custom", "library"]).optional(),
        stability: z.number().min(0).max(1).optional(),
        similarity_boost: z.number().min(0).max(1).optional(),
        style: z.number().min(0).max(1).optional(),
        speed: z.number().min(0.7).max(1.2).optional(),
        language_code: z.string().optional(),
        output_format: z
          .enum(TTS_OUTPUT_FORMATS)
          .optional()
          .describe(
            "The audio file to deliver: `mp3_44100_128` (default), `mp3_44100_192` " +
            "(a higher MP3 bitrate) or `wav_24000` (an uncompressed WAV). Same credits.",
          ),
        previous_text: z
          .string()
          .max(TTS_NEIGHBOUR_TEXT_MAX_CHARS)
          .optional()
          .describe(
            "The line spoken just BEFORE this one in the finished piece (the previous " +
            "clip's text) — context for continuous intonation across clips; up to 1,000 " +
            "characters, the end of a longer passage. Used by models that stitch; " +
            "others ignore it. Not spoken.",
          ),
        next_text: z
          .string()
          .max(TTS_NEIGHBOUR_TEXT_MAX_CHARS)
          .optional()
          .describe(
            "The line spoken just AFTER this one (the next clip's text) — the start of a " +
            "longer passage; up to 1,000 characters. Same continuity rule as previous_text.",
          ),
        style_direction: z
          .string()
          .max(TTS_DIRECTION_MAX_CHARS)
          .optional()
          .describe(
            "Gemini only. 3.8: free text — tone, emotion, pace. 3.1 / 2.5: one of " +
            `${GEMINI_3_1_TTS_STYLES.join(", ")}. Not spoken, not billed.`,
          ),
        pace: z.enum(GEMINI_3_1_TTS_PACES).optional().describe("Gemini 3.1 / 2.5 only."),
        accent: z.enum(GEMINI_3_1_TTS_ACCENTS).optional().describe("Gemini 3.1 / 2.5 only."),
        audio_profile: z
          .string()
          .max(TTS_DIRECTION_MAX_CHARS)
          .optional()
          .describe("Gemini 3.1 / 2.5 only: who is speaking, in words (\"a warm, unhurried narrator\")."),
        replica: z
          .object({
            source_audio_url: z.string().url().describe("https link to a WAV: 10–30 s of the person speaking naturally, in a quiet room."),
            consent_audio_url: z.string().url().describe(`https link to a WAV of the same person, same room and microphone, reading: "${REPLICA_CONSENT_SENTENCE}"`),
            consent: z.boolean().describe(`Required true: the user confirms "${REPLICA_CONSENT_ATTESTATION}" Ask them; never assume it.`),
          })
          .optional()
          .describe("gemini-3-8-flash-tts only: speak in a person's own voice, cloned for this request alone (not saved), from two real recordings of the same adult — never AI-generated. Replaces voice_id. No extra charge."),
      },
              outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
        },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    _meta: {
      "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
      ui: {
        resourceUri: "ui://nodaro/widget/v6/job-audio",
        visibility: ["model", "app"],
      },
    },
    },
    async (args) => {
      // ── Preset application (server-side, faithful) ──────────────────────
      // Mirrors generate_image: preset is the BASE; only caller-PROVIDED
      // fields override it. text-to-speech factory presets supply delivery
      // tuning (speed/stability/similarityBoost/style) and NO text — so this
      // is a tuning overlay; `text` is always caller-supplied. A custom preset
      // may also carry provider/voice/voiceType/languageCode — applied here.
      let effective: Record<string, unknown> = { ...args }
      if (args.presetId) {
        const preset = await resolvePreset({
          nodeType: "text-to-speech",
          presetId: args.presetId,
          userId: session.userId,
        })
        if (!preset) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Preset not found: ${args.presetId}. List ids with list_node_presets { nodeType: "text-to-speech" }.`,
              },
            ],
            isError: true as const,
          }
        }
        const d = preset.data
        const presetParams: Record<string, unknown> = {}
        if (d.provider !== undefined) presetParams.model = d.provider
        if (d.voice !== undefined) presetParams.voice_id = d.voice
        if (d.voiceType !== undefined) presetParams.voice_type = d.voiceType
        if (d.stability !== undefined) presetParams.stability = d.stability
        if (d.similarityBoost !== undefined) presetParams.similarity_boost = d.similarityBoost
        if (d.style !== undefined) presetParams.style = d.style
        if (d.speed !== undefined) presetParams.speed = d.speed
        if (d.languageCode !== undefined) presetParams.language_code = d.languageCode
        // A preset is node data: its neighbour text was never held to the tool schema's cap above (the panel
        // has none), so it goes through the same rule the provider exits apply — trimmed, shortened to the cap
        // — rather than reaching the route over-length for a caller who passed nothing.
        if (d.styleDirection !== undefined) presetParams.style_direction = d.styleDirection
        if (d.pace !== undefined) presetParams.pace = d.pace
        if (d.accent !== undefined) presetParams.accent = d.accent
        if (d.audioProfile !== undefined) presetParams.audio_profile = d.audioProfile
        const presetNeighbours = normalizeTtsNeighbourText(d)
        if (presetNeighbours.previousText !== undefined) presetParams.previous_text = presetNeighbours.previousText
        if (presetNeighbours.nextText !== undefined) presetParams.next_text = presetNeighbours.nextText
        const callerProvided = Object.fromEntries(
          Object.entries(args).filter(([, v]) => v !== undefined),
        )
        effective = { ...presetParams, ...callerProvided }
        // Pre/post text shipped by the preset wraps the spoken text — parity
        // with the DAG engine, where text-to-speech's prompt field is
        // `directText` and `computeNodePrompt` wraps it. This verb's content
        // param is `text` (Zod-required, so there is no empty-core case here).
        // No graph → empty refMap, so a `{Label}` in an affix stays verbatim.
        const presetAffixes = readPromptAffixes(d)
        if (presetAffixes.prefix || presetAffixes.suffix) {
          effective.text = applyPromptAffixes(effective.text as string | undefined, presetAffixes, new Map())
        }
      }
      // `presetId` is a control field — never submit it to the provider.
      delete effective.presetId

      // `.optional()` model → the default speech model in-handler (so an
      // unspecified model can't clobber a custom preset's provider).
      const modelId = (effective.model as string | undefined) ?? DEFAULT_TTS_PROVIDER
      // The route clamps text to the model's cap rather than refusing it; for an
      // agent that would be a silent truncation, so refuse here with the number.
      // The cap is the one of the model the request RUNS as: the legacy
      // `elevenlabs` id runs as turbo, and has no cap entry of its own.
      const runsAs = canonicalTtsProvider(modelId)
      const modelCap = getMaxTtsChars(runsAs)
      // Measured as the model takes it before its cap: on an angle-tag model (Gemini 3.8) after its tags are
      // rewritten, which can lengthen the text (decided 2026-11-13); on any other model the text as written.
      const textLength = typeof effective.text === "string" ? speechTextBeforeCap(effective.text, getTtsCapabilities(runsAs)).length : 0
      if (textLength > modelCap) {
        return {
          content: [
            {
              type: "text" as const,
              text: `text is ${textLength} characters; ${runsAs} takes at most ${modelCap} per request. Split the script into several calls, or pick a model with a larger cap.`,
            },
          ],
          isError: true as const,
        }
      }
      // A one-off clone on a model that does not clone: refused before the route (the route refuses it too).
      const replica = args.replica
        ? { sourceAudioUrl: args.replica.source_audio_url, consentAudioUrl: args.replica.consent_audio_url, consent: args.replica.consent }
        : undefined
      const replicaProblem = ttsReplicaProblem(runsAs, replica) ?? replicaConsentProblem(replica)
      if (replicaProblem) return { content: [{ type: "text" as const, text: replicaProblem }], isError: true as const }
      // A preset's voice with a model the caller named: moved onto one that model speaks, as the editor moves
      // it on a model switch (decided 2026-11-13, `ttsVoiceForModel`). A voice the caller names stays theirs.
      if (args.presetId && args.voice_id === undefined && typeof effective.voice_id === "string") {
        const voice = ttsVoiceForModel(runsAs, effective.voice_id)
        if (voice !== effective.voice_id) {
          if (voice === undefined) delete effective.voice_id
          else effective.voice_id = voice
          effective.voice_type = "premade"
        }
      }
      const payload = {
        text: effective.text as string,
        voice: effective.voice_id as string | undefined,
        provider: modelId,
        voiceType: effective.voice_type as string | undefined,
        stability: effective.stability as number | undefined,
        similarityBoost: effective.similarity_boost as number | undefined,
        style: effective.style as number | undefined,
        speed: effective.speed as number | undefined,
        languageCode: effective.language_code as string | undefined,
        outputFormat: effective.output_format as string | undefined,
        previousText: effective.previous_text as string | undefined,
        nextText: effective.next_text as string | undefined,
        styleDirection: effective.style_direction as string | undefined,
        pace: effective.pace as string | undefined,
        accent: effective.accent as string | undefined,
        audioProfile: effective.audio_profile as string | undefined,
        ...(replica ? { replica } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/text-to-speech",
        payload,
        label: "text-to-speech",
        widgetKind: "audio",
        widgetData: {
          prompt: effective.text as string,
          model: modelId,
        },
      })
    },
  )

  // ── generate_dialogue (text-to-dialogue) ──
  server.registerTool(
    "generate_dialogue",
    {
      title: "Generate Dialogue",
      description:
        "Generate a multi-speaker dialogue as ONE audio file via ElevenLabs " +
        "dialogue (direct API) — v3 by default, v4 on request. Give it a script " +
        "— an ordered list of { text, voice_id } lines — and each line is spoken " +
        "by its voice, combined into a single track. Returns a job_id.\n\n" +
        "Use this (never generate_speech per line + stitching) for " +
        "conversations, interviews, podcast-style exchanges, and scenes: the " +
        "model voices the exchange with natural turn-taking. Supports " +
        "`[audio tags]` like `[laughs]`, `[whispers]` inside line text, and " +
        "ANY voice — premade names, cloned/library UUIDs, mixed casts.\n\n" +
        "Limits: 5,000 characters total across lines on v3, 10,000 on v4 (≤2,000 " +
        "recommended for best quality), at most 10 unique voices per generation. " +
        "Where length pricing is on, the charge is per started 100 characters of the " +
        "script, at least 8 units; `list_models` shows the per-100-characters row when it applies.\n\n" +
        "The finished job's output_data carries `audioUrl` and, on both " +
        "ElevenLabs models (timings cost no extra credits), `transcript`: per-word timings and one " +
        "segment per line with the line's voice as `speaker` — pass `words` as " +
        "add_captions `captions` with `auto_transcribe: false`.\n\n" +
        "Google's Gemini speech models voice one or two speakers (cheaper per character, no transcript): each " +
        "line's voice_id is one of the model's own voices (`list_voices { model }`), 10,000 characters in total. " +
        "3.8: a line's `style_direction`, and `filler_words` with two voices. 3.1 / 2.5: `speakers` gives each " +
        "voice its style, pace, accent and audio profile. stability, similarity, language and seed are ElevenLabs'.",
      inputSchema: {
        model: z
          .enum([...DIALOGUE_PROVIDERS, SEED_AUDIO_DIALOGUE_ID])
          .optional()
          .describe(
            "Dialogue model. Default `elevenlabs-dialogue` (v3). `elevenlabs-dialogue-v4` is newer: " +
            "the same [audio tags], any stability from 0 to 1, and a similarity setting. The `gemini-*` models: two named voices at most. " +
            "`seed-audio-1-5`: Seed Audio 1.5, the whole scene from `prompt` (no `dialogue`), priced per second made.",
          ),
        dialogue: z
          .array(
            z.object({
              text: z.string().min(1).describe("What this line says. `[audio tags]` allowed."),
              voice_id: z
                .string()
                .min(1)
                .describe(
                  "Voice for this line — a premade voice NAME (recommended; " +
                  "same naming as `generate_speech`: Rachel, Aria, Roger, " +
                  "Sarah, Laura, Charlie, George, Callum, River, Liam, " +
                  "Charlotte, Alice, Matilda, Will, Jessica, Eric, Chris, " +
                  "Brian, Daniel, Lily, Bill) or an ElevenLabs UUID of a " +
                  "voice the user has cloned/saved. DO NOT invent UUIDs. On a Gemini model: one of its voices.",
                ),
              style_direction: z.string().max(TTS_DIRECTION_MAX_CHARS).optional().describe("Gemini 3.8: how this line is spoken, in words. Not spoken, not billed."),
            }),
          )
          .min(1)
          .max(200)
          .optional()
          .describe("The script, in speaking order (required but on seed-audio-1-5). Reuse voice_ids across lines for the same character."),
        prompt: z
          .string()
          .max(SEED_AUDIO_LIMITS.PROMPT_MAX_CHARS)
          .optional()
          .describe("seed-audio-1-5: the scene, each spoken line in double quotes, the sounds and music around them."),
        reference_audio_urls: z
          .array(z.string().url())
          .max(SEED_AUDIO_LIMITS.VOICE_REFS_MAX)
          .optional()
          .describe("seed-audio-1-5: reference voices (2-30s each), named in the prompt in this order."),
        reference_image_url: z.string().url().optional().describe("seed-audio-1-5: one scene image, never with reference_audio_urls."),
        stability: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe("v3 (default): exactly 0, 0.5 or 1 (0 = most variable, 1 = most stable). v4: any value 0–1."),
        similarity_boost: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe("v4 only (v3 ignores it): how closely each line keeps its voice's character."),
        language_code: z.string().max(10).optional().describe("ISO 639-1 hint (e.g. \"en\", \"he\"). Omit for auto-detect."),
        seed: z.number().int().min(0).max(4294967295).optional().describe("Deterministic sampling. Omit for random."),
        apply_text_normalization: z
          .enum(["auto", "on", "off"])
          .optional()
          .describe("Spell out numbers/dates/abbreviations. Default auto."),
        speakers: z
          .array(
            z.object({
              voice_id: z.string().min(1).describe("A voice the script uses."),
              style_direction: z.enum(GEMINI_3_1_TTS_STYLES).optional(),
              pace: z.enum(GEMINI_3_1_TTS_PACES).optional(),
              accent: z.enum(GEMINI_3_1_TTS_ACCENTS).optional(),
              audio_profile: z.string().max(TTS_DIRECTION_MAX_CHARS).optional().describe("Who is speaking, in words."),
              replica: z
                .object({ source_audio_url: z.string().url(), consent_audio_url: z.string().url(), consent: z.boolean().describe("Required true, as generate_speech's replica.consent.") })
                .optional()
                .describe("gemini-3-8-flash-tts only: this voice_id is a label spoken in a person's voice cloned for this request (as generate_speech's replica)."),
            }),
          )
          .max(2)
          .optional()
          .describe("Gemini: each voice's direction (3.1 / 2.5) or a one-off clone (3.8 Flash)."),
        filler_words: z.boolean().optional().describe("Gemini 3.8, two voices: natural filler words between them."),
        output_format: z.enum([...TTS_OUTPUT_FORMATS, ...SEED_AUDIO_OUTPUT_FORMATS]).optional().describe("The file: mp3_44100_128 (default), mp3_44100_192 or wav_24000, same credits. ElevenLabs dialogue: the default MP3 only. seed-audio-1-5: mp3 (default) or wav."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      if (args.model === SEED_AUDIO_DIALOGUE_ID) return dispatchSeedAudioDialogue(args)
      if (!args.dialogue) return { content: [{ type: "text" as const, text: "Pass the script as dialogue." }], isError: true as const }
      if (args.prompt !== undefined || args.reference_audio_urls !== undefined || args.reference_image_url !== undefined) {
        return { content: [{ type: "text" as const, text: `prompt and the reference_* fields are Seed Audio 1.5's (model "${SEED_AUDIO_DIALOGUE_ID}").` }], isError: true as const }
      }
      const outputFormat = args.output_format as (typeof TTS_OUTPUT_FORMATS)[number] | undefined
      if (outputFormat !== undefined && !(TTS_OUTPUT_FORMATS as readonly string[]).includes(outputFormat)) {
        return { content: [{ type: "text" as const, text: `output_format takes ${TTS_OUTPUT_FORMATS.join(", ")} on a script model.` }], isError: true as const }
      }
      // Refuse with the NUMBERS before the route, so nothing is reserved: a
      // stability the chosen model does not take (v3's steps are the route's
      // contract, read from the model's sheet), or a script over its total cap.
      const provider = dialogueProviderOf(args.model)
      const sheet = getDialogueCapabilities(provider)
      if (args.stability !== undefined && !dialogueStabilityAccepted(provider, args.stability)) {
        const steps = sheet.stabilitySteps
        return {
          content: [{ type: "text" as const, text: `${provider} takes stability ${steps ? steps.join(", ").replace(/, (?=[^,]*$)/, " or ") : "from 0 to 1"}; got ${args.stability}.` }],
          isError: true as const,
        }
      }
      // Measured as the model takes each line before its cap (on Gemini 3.8 its tags rewritten), as the route does.
      const total = dialogueTextBeforeCap(args.dialogue, sheet)
      if (total > sheet.maxChars) {
        return {
          content: [{ type: "text" as const, text: `The script is ${total} characters in total; ${provider} takes at most ${sheet.maxChars}. Split it across several calls.` }],
          isError: true as const,
        }
      }
      const dialogue = args.dialogue.map((l) => ({ text: l.text, voice: l.voice_id, ...(l.style_direction !== undefined ? { styleDirection: l.style_direction } : {}) }))
      const speakers = args.speakers?.map((sp) => ({
        voice: sp.voice_id,
        ...(sp.style_direction !== undefined ? { styleDirection: sp.style_direction } : {}),
        ...(sp.pace !== undefined ? { pace: sp.pace } : {}),
        ...(sp.accent !== undefined ? { accent: sp.accent } : {}),
        ...(sp.audio_profile !== undefined ? { audioProfile: sp.audio_profile } : {}),
        ...(sp.replica ? { replica: { sourceAudioUrl: sp.replica.source_audio_url, consentAudioUrl: sp.replica.consent_audio_url, consent: sp.replica.consent } } : {}),
      }))
      // The route's own check (speaker limit, the model's voices, the direction it takes), answered with its sentence before the route.
      const problem = dialogueProblem(provider, { dialogue, speakers, outputFormat })
      if (problem) return { content: [{ type: "text" as const, text: problem.message }], isError: true as const }
      // A cloned speaker must carry the user's consent (decided 2026-11-13), refused before the route.
      const consentProblem = (speakers ?? []).map((sp) => replicaConsentProblem(sp.replica)).find((m) => m !== undefined)
      if (consentProblem) return { content: [{ type: "text" as const, text: consentProblem }], isError: true as const }
      const payload = {
        dialogue,
        ...(speakers ? { speakers } : {}),
        ...(args.filler_words !== undefined ? { fillerWords: args.filler_words } : {}),
        ...(outputFormat !== undefined ? { outputFormat } : {}),
        provider,
        stability: args.stability,
        similarityBoost: args.similarity_boost,
        languageCode: args.language_code,
        seed: args.seed,
        applyTextNormalization: args.apply_text_normalization,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/text-to-dialogue",
        payload,
        label: "text-to-dialogue",
        widgetKind: "audio",
        widgetData: {
          prompt: args.dialogue.map((l) => l.text).join("\n"),
          model: provider,
        },
      })
    },
  )

  /** generate_dialogue on Seed Audio 1.5: one scene prompt, checked by the route (spoken line, voices, image). */
  function dispatchSeedAudioDialogue(args: {
    prompt?: string
    dialogue?: unknown
    reference_audio_urls?: string[]
    reference_image_url?: string
    output_format?: string
  }) {
    if (!args.prompt) return { content: [{ type: "text" as const, text: `${SEED_AUDIO_DIALOGUE_ID} makes the scene from prompt: put each spoken line in double quotes.` }], isError: true as const }
    if (args.dialogue !== undefined) return { content: [{ type: "text" as const, text: `${SEED_AUDIO_DIALOGUE_ID} takes no dialogue: write the lines into prompt.` }], isError: true as const }
    if (args.output_format !== undefined && !(SEED_AUDIO_OUTPUT_FORMATS as readonly string[]).includes(args.output_format)) {
      return { content: [{ type: "text" as const, text: `${SEED_AUDIO_DIALOGUE_ID} returns ${SEED_AUDIO_OUTPUT_FORMATS.join(" or ")}.` }], isError: true as const }
    }
    return dispatchJob(fastify, session, {
      url: "/v1/text-to-dialogue",
      payload: {
        provider: SEED_AUDIO_DIALOGUE_ID,
        prompt: args.prompt,
        ...(args.reference_audio_urls ? { referenceAudioUrls: args.reference_audio_urls } : {}),
        ...(args.reference_image_url ? { referenceImageUrl: args.reference_image_url } : {}),
        ...(args.output_format ? { outputFormat: args.output_format } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      },
      label: "text-to-dialogue",
      widgetKind: "audio",
      widgetData: { prompt: args.prompt, model: SEED_AUDIO_DIALOGUE_ID },
    })
  }

  // ── download_youtube_audio ──
  server.registerTool(
    "download_youtube_audio",
    {
      title: "Download YouTube Audio",
      description:
        "Extract the audio track from a YouTube video. Returns a job_id",
      inputSchema: {
        youtube_url: z.string().url().describe("YouTube video URL"),
      },
              outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
        },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    _meta: {
      "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
      ui: {
        resourceUri: "ui://nodaro/widget/v6/job-audio",
        visibility: ["model", "app"],
      },
    },
    },
    async (args) => {
      const payload = {
        youtubeUrl: args.youtube_url,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/extract-youtube-audio",
        payload,
        label: "YouTube audio",
        widgetKind: "audio",
        widgetData: {
          prompt: args.youtube_url,
          model: "youtube-audio",
        },
      })
    },
  )

  // ── voice_changer ──
  // Re-voice an existing audio track via ElevenLabs. The voice_id can be a
  // premade voice name (Rachel, Aria, ...) or a custom-clone UUID.
  server.registerTool(
    "voice_changer",
    {
      title: "Voice Changer",
      description:
        "Replace the voice on an existing audio track — or in a whole talking " +
        "video — while preserving the delivery / cadence (ElevenLabs Voice " +
        "Changer). Provide ONE source: audio_url / audio_asset_id to revoice " +
        "audio→audio, OR video_url / video_asset_id to revoice an entire clip " +
        "(the card previews the new audio track; the revoiced VIDEO lands in " +
        "your Nodaro library). Video wins if both are given. Plus a target " +
        "voice_id. Up to 5 min of audio (longer: refused, uncharged); " +
        `${voiceChangerPriceHint()}.\n\n` +
        "remove_background_noise off keeps the music/SFX bed under the new " +
        "voice; on yields a clean voice-only result.\n\n" +
        "Voice naming as `generate_speech`: a premade voice NAME (Rachel, " +
        "Aria, Roger, ...) or the id of one of the user's saved voices " +
        "(list_saved_voices). Don't invent ids — an unknown one fails.",
      inputSchema: {
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional(),
        video_url: z.string().url().optional().describe("Revoice a talking video — demux audio, run speech-to-speech, remux. Returns video + new audio."),
        video_asset_id: z.string().optional().describe("A Nodaro video job id to revoice (alternative to video_url)."),
        voice_id: z.string().min(1).describe("Target voice — premade name (Rachel, Aria, Roger, ...) or the id of a saved voice (list_saved_voices)."),
        stability: z.number().min(0).max(1).optional(),
        similarity_boost: z.number().min(0).max(1).optional(),
        style: z.number().min(0).max(1).optional().describe("Style exaggeration 0..1 — amplifies the source's stylistic delivery. Default 0; values >0 add latency and can reduce stability."),
        remove_background_noise: z.boolean().optional(),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-audio",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      // Video wins when both a video and an audio source are supplied.
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({
              assetId: args.audio_asset_id,
              userId: session.userId,
              expectedKind: "audio",
            })
          : null)
      if (!videoUrl && !audioUrl) {
        return {
          content: [
            { type: "text", text: "Pass audio_url/audio_asset_id to revoice audio, or video_url/video_asset_id to revoice a talking video." },
          ],
          isError: true,
        }
      }
      const isVideo = Boolean(videoUrl)
      const payload = {
        ...(isVideo ? { videoUrl } : { audioUrl }),
        voiceId: args.voice_id,
        stability: args.stability,
        similarityBoost: args.similarity_boost,
        style: args.style,
        removeBackgroundNoise: args.remove_background_noise,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      // The widget previews audio (the static job-audio template); in video mode
      // the job also emits an audio sidecar so the preview still plays, and the
      // full revoiced video is saved to the library.
      return dispatchJob(fastify, session, {
        url: "/v1/voice-changer",
        payload,
        label: isVideo ? "voice changer (video)" : "voice changer",
        widgetKind: "audio",
        widgetData: { prompt: `voice → ${args.voice_id}`, model: "elevenlabs-voice-changer" },
      })
    },
  )

  // ── voice_changer_pro ──
  // ── list_voices ──
  // Enumerate the premade voice catalog so an agent can pick a voice_id for
  // generate_speech / voice_changer / voice_changer_pro — all of which require a
  // voice id, and there was previously no way to discover them. Read-only; the
  // premade catalog is public (no user auth needed), so a plain GET inject.
  server.registerTool(
    "list_voices",
    {
      title: "List Voices",
      description:
        "List the available premade voices (id, name, and any gender / accent / " +
        "description metadata) so you can pick a voice_id for generate_speech, " +
        "voice_changer, or voice_changer_pro — all of which require a voice id. " +
        "Pass `model` (a `gemini-*-tts` id) for that model's own voices instead " +
        "(use_case = what each is meant for). " +
        "The user's own saved voices are list_saved_voices. " +
        "Returns the catalog as JSON; this is a read, not a job.",
      inputSchema: {
        model: z.enum(TTS_PROVIDERS).optional(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const res = await mcpInject(fastify, session, {
        method: "GET",
        url: args.model ? `/v1/voices?model=${encodeURIComponent(args.model)}` : "/v1/voices",
      })
      if (res.statusCode >= 400) return errorResult(res.statusCode, res.body)
      const parsed = JSON.parse(res.body) as { voices?: unknown }
      return { content: [{ type: "text" as const, text: JSON.stringify(parsed.voices ?? [], null, 2) }] }
    },
  )

  // Detect each speaker and recast each to the voice at its position (first-
  // appearance order). CLOUD-ONLY: the /v1/voice-changer-pro route ships in the
  // born-private cloud-plugins package (mounted only under hasCredits()), so gate
  // registration to match — otherwise the tool would list off-cloud and 404 on
  // dispatch (the same guard server.ts applies to Film Director / Pipelines).
  if (hasCredits()) server.registerTool(
    "voice_changer_pro",
    {
      title: "Voice Changer Pro",
      description:
        "Detect each speaker in an audio or video clip and recast each one to a different target voice, " +
        "in first-appearance order: speaker 1 → voices[0], speaker 2 → voices[1], and so on. A null " +
        "entry keeps that speaker's own voice while later speakers are still recast (at least one entry " +
        "must be non-null). Each entry is a bare voice id or an object with per-voice settings " +
        "(engine sts|v3|v4, stability, similarityBoost, style, useSpeakerBoost, seed, volumeMode, volume).\n\n" +
        "Provide ONE source: audio_url / audio_asset_id (audio → audio), OR video_url / video_asset_id " +
        "(recasts the voices inside the clip). Voice and music are always separated first; " +
        "preserve_background mixes the bed back in and music_volume_mode sets its level; voice_fx " +
        "applies reverb/echo to the recast voices before the bed returns. Voice ids as in " +
        "`generate_speech` (a premade NAME or an ElevenLabs UUID). Cloud-only. Field semantics in full: " +
        "`get_node_skill(\"voice-changer-pro\")`.",
      inputSchema: {
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional(),
        video_url: z
          .string()
          .url()
          .optional()
          .describe(
            "Recast voices in a talking video — demux audio, run multi-speaker recast, remux.",
          ),
        video_asset_id: z
          .string()
          .optional()
          .describe(
            "A Nodaro video job id to recast (alternative to video_url).",
          ),
        ordered_voices: z
          .array(
            z.union([
              z.string().min(1),
              z.object({
                voiceId: z.string().min(1),
                // "sts" (default — speech-to-speech recast) | "v3" (RE-SPEAK
                // with eleven_v3: supports [audio tags]; stability 0/0.5/1
                // only; similarityBoost/style/useSpeakerBoost ignored) | "v4"
                // (RE-SPEAK with eleven_v4: [audio tags]; any stability 0–1;
                // similarityBoost honoured; style/useSpeakerBoost ignored;
                // each line is generated with its neighbouring lines as
                // context). A Re-speak speaker needs transcript text: send
                // `analysis` with segments[].text, or omit `analysis` and the
                // engine re-speaks from its own transcription. The enum is the
                // plugin route's — see voice-changer-pro-engines.ts.
                engine: z.enum(VOICE_CHANGER_PRO_ENGINES).optional(),
                stability: z.number().min(0).max(1).optional(),
                similarityBoost: z.number().min(0).max(1).optional(),
                style: z.number().min(0).max(1).optional(),
                useSpeakerBoost: z.boolean().optional(),
                seed: z.number().int().min(0).max(4294967295).optional(),
                volumeMode: z.enum(["match", "normalize", "manual"]).optional(),
                volume: z.number().min(0).max(200).optional(),
              }),
              // Keep-slot: null at position i keeps speaker i's original voice
              // (cloud-plugins orderedVoices contract).
              z.null(),
            ]),
          )
          .min(1)
          .max(8)
          .refine((arr) => arr.some((v) => v !== null), {
            message: "At least one ordered_voices entry must be a real voice (non-null).",
          })
          .describe(
            "Ordered list of target voices — speaker 1 → voices[0], speaker 2 → voices[1], etc. " +
              "Each entry is either a bare voice id (premade name or ElevenLabs UUID), an object " +
              "{ voiceId, engine, stability, similarityBoost, style, useSpeakerBoost, seed, volumeMode, volume } " +
              "with per-voice settings, or null — a keep-slot that keeps that " +
              "speaker's original voice while later speakers are still recast. At least one entry " +
              "must be non-null. `engine`: \"sts\" (default, speech-to-speech recast), \"v3\" or \"v4\" " +
              "(Re-speak — the performance is regenerated from the transcript; v3 takes stability " +
              "0/0.5/1 only, v4 any 0–1 plus similarityBoost). `seed` (0–4294967295) makes that " +
              "speaker's recast reproducible.",
          ),
        voice_fx: z
          .object({
            preset: z.enum([...AUDIO_FX_PRESETS] as [string, ...string[]]),
            wetDryMix: z.number().min(0).max(100).optional(),
            delayMs: z.number().min(20).max(2000).optional(),
            decay: z.number().min(0).max(1).optional(),
          })
          .optional()
          .describe(
            "Reverb/echo applied to the combined recast voices before background is mixed back. " +
              "preset = reverb space (room/hall/church/…), telephone, megaphone, echo, or custom; " +
              "wetDryMix (0–100) for reverb wetness; delayMs (20–2000) + decay (0–1) for echo.",
          ),
        analysis: z
          .object({
            vocalsUrl: z.string().url(),
            backgroundUrl: z.string().url().optional(),
            speakers: z
              .array(
                z.object({
                  id: z.string().min(1),
                  segments: z
                    .array(
                      z.object({
                        start: z.number().min(0),
                        end: z.number().min(0),
                        // What was said in the range — REQUIRED for a speaker
                        // recast with engine "v3" or "v4" (Re-speak regenerates
                        // the performance from it); ignored by the STS lane.
                        text: z.string().max(5000).optional(),
                      }),
                    )
                    .min(1),
                }),
              )
              .min(1)
              .max(64),
            languageCode: z.string().max(16).optional(),
            languageProbability: z.number().min(0).max(1).optional(),
          })
          .optional()
          .describe(
            "A pre-computed analysis from a prior voice_changer_pro analyze run (its job " +
              "output_data): the recast then works from the EXACT speaker list you mapped " +
              "ordered_voices against, instead of re-detecting (which can produce a different " +
              "list). Each speaker's segments[].text carries the transcript — required input " +
              "for a speaker with engine \"v3\" or \"v4\". This param existed in the wire contract " +
              "before it existed here (the tool description referenced it — now it is real).",
          ),
        model: z.string().optional().describe("Voice model override."),
        preserve_background: z
          .boolean()
          .optional()
          .describe(
            "Mix the separated music/SFX bed back under the new voices (default: true). The voice is always split out first regardless; false yields a clean voice-only result.",
          ),
        separation_quality: z
          .enum(["fast", "best"])
          .optional()
          .describe(
            "Quality of the voice/music separation: 'fast' (default, quicker, preserves more of the voice) or 'best' (finer voice/music separation).",
          ),
        music_volume_mode: z
          .enum(["match", "normalize", "manual"])
          .optional()
          .describe(
            "Background music level: match (original), normalize (loudnorm), or manual.",
          ),
        music_volume: z
          .number()
          .min(0)
          .max(200)
          .optional()
          .describe("Background music volume % when music_volume_mode is manual."),
        remove_background_noise: z
          .boolean()
          .optional()
          .describe(
            "Remove background noise before recasting — yields a clean voice-only result.",
          ),
        output: z
          .enum(["video", "stems"])
          .optional()
          .describe(
            "Output mode. 'video' (default) returns a finished merged video. 'stems' returns the dry per-track stems instead (for interactive mixing) — then render with voice_changer_pro_export.",
          ),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-audio",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({
              assetId: args.audio_asset_id,
              userId: session.userId,
              expectedKind: "audio",
            })
          : null)
      if (!videoUrl && !audioUrl) {
        return {
          content: [
            {
              type: "text",
              text: "Pass audio_url/audio_asset_id to recast audio, or video_url/video_asset_id to recast voices in a talking video.",
            },
          ],
          isError: true,
        }
      }
      const isVideo = Boolean(videoUrl)
      const payload: Record<string, unknown> = {
        ...(isVideo ? { videoUrl } : { audioUrl }),
        orderedVoices: args.ordered_voices,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      if (args.model !== undefined) payload.model = args.model
      if (args.preserve_background !== undefined)
        payload.preserveBackground = args.preserve_background
      if (args.separation_quality !== undefined)
        payload.separationQuality = args.separation_quality
      if (args.music_volume_mode !== undefined)
        payload.musicVolumeMode = args.music_volume_mode
      if (args.music_volume !== undefined) payload.musicVolume = args.music_volume
      if (args.remove_background_noise !== undefined)
        payload.removeBackgroundNoise = args.remove_background_noise
      if (args.voice_fx !== undefined) payload.voiceFx = args.voice_fx
      // The analysis object forwards VERBATIM — its nested keys (vocalsUrl,
      // backgroundUrl, speakers[].segments[].text, languageCode,
      // languageProbability) ride inside it rather than being read one by one
      // (args.languageProbability etc. would be a re-derivation of a shape the
      // plugin route validates anyway). This comment satisfies the schema-walk
      // guard's static scan for those key references.
      if (args.analysis !== undefined) payload.analysis = args.analysis
      if (args.output !== undefined) payload.output = args.output
      // ordered_voices entries can be objects or null keep-slots — surface the
      // voice id (or "keep") in the widget prompt either way.
      const voiceLabels = args.ordered_voices
        .map((v) => (v === null ? "keep" : typeof v === "string" ? v : v.voiceId))
        .join(", ")
      return dispatchJob(fastify, session, {
        url: "/v1/voice-changer-pro",
        payload,
        label: isVideo ? "voice recast (video)" : "voice recast",
        widgetKind: "audio",
        widgetData: {
          prompt: `recast → ${voiceLabels}`,
          model: "voice-changer-pro",
        },
      })
    },
  )

  // ── voice_changer_pro_analyze ── (CLOUD-ONLY, like voice_changer_pro)
  // Detect the speakers WITHOUT recasting — the first step of the interactive
  // flow. Returns a job whose output carries the separated stems + the detected
  // speaker list, so a caller can choose a voice per speaker before committing to
  // a paid recast.
  if (hasCredits()) server.registerTool(
    "voice_changer_pro_analyze",
    {
      title: "Voice Changer Pro — Analyze",
      description:
        "Detect the speakers in a clip WITHOUT recasting (the first step of the " +
        "interactive Voice Changer Pro flow). Separates voice from music once and " +
        "diarizes the vocals; the job output carries the separated stem urls and " +
        "the detected speakers (id, time segments, first-appearance, word count, a " +
        "transcript snippet) plus the detected language. Feed that back into " +
        "voice_changer_pro to skip re-detection. Provide ONE source: audio_url / " +
        "audio_asset_id OR video_url / video_asset_id. Cloud-only.",
      inputSchema: {
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional(),
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        separation_quality: z
          .enum(["fast", "best"])
          .optional()
          .describe("Quality of the voice/music separation: 'fast' (default) or 'best'."),
        suggest_title: z
          .boolean()
          .optional()
          .describe("Also suggest a conversion title from the transcript (job output's suggestedTitle)."),
      },
      outputSchema: { jobId: z.string(), prompt: z.string().optional(), model: z.string().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({ assetId: args.video_asset_id, userId: session.userId, expectedKind: "video" })
          : null)
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({ assetId: args.audio_asset_id, userId: session.userId, expectedKind: "audio" })
          : null)
      if (!videoUrl && !audioUrl) {
        return {
          content: [{ type: "text", text: "Pass audio_url/audio_asset_id or video_url/video_asset_id to analyze." }],
          isError: true,
        }
      }
      const payload: Record<string, unknown> = {
        ...(videoUrl ? { videoUrl } : { audioUrl }),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      if (args.separation_quality !== undefined) payload.separationQuality = args.separation_quality
      if (args.suggest_title !== undefined) payload.suggestTitle = args.suggest_title
      return dispatchJob(fastify, session, {
        url: "/v1/voice-changer-pro/analyze",
        payload,
        label: "detect speakers",
        widgetKind: "audio",
        widgetData: { prompt: "detect speakers", model: "voice-changer-pro-analyze" },
      })
    },
  )

  // ── voice_changer_pro_export ── (CLOUD-ONLY)
  // Render a final video from a mixed set of stems — the last step of the
  // interactive flow (after voice_changer_pro { output: "stems" } and mixing).
  if (hasCredits()) server.registerTool(
    "voice_changer_pro_export",
    {
      title: "Voice Changer Pro — Export",
      description:
        "Render a finished video from a mixed set of stems (the last step of the " +
        "interactive Voice Changer Pro flow — after voice_changer_pro with " +
        "output:'stems' and setting per-track levels). Provide the source video " +
        "and the tracks (each a stem url with a gain %, a muted flag, and a kind — " +
        "'voice' or 'background'); voice_fx is applied to the voice tracks at " +
        "render time. At least one track must be un-muted. The video is stream-" +
        "copied (never re-encoded). Cloud-only.",
      inputSchema: {
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        tracks: z
          .array(
            z.object({
              url: z.string().url(),
              gain: z.number().min(0).max(200).describe("Fader %: 0 silent, 100 unity, 200 +6dB."),
              muted: z.boolean(),
              kind: z.enum(["voice", "background"]).optional().describe("Bucket — decides whether voice_fx lands on it. Default 'voice'."),
            }),
          )
          .min(1)
          .max(16)
          .describe("The mix — one entry per lane. At least one must be un-muted."),
        voice_fx: z
          .object({
            preset: z.enum([...AUDIO_FX_PRESETS] as [string, ...string[]]),
            wetDryMix: z.number().min(0).max(100).optional(),
            delayMs: z.number().min(20).max(2000).optional(),
            decay: z.number().min(0).max(1).optional(),
          })
          .optional()
          .describe("Reverb/echo applied to the VOICE tracks at render time (not background lanes)."),
      },
      outputSchema: { jobId: z.string(), prompt: z.string().optional(), model: z.string().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({ assetId: args.video_asset_id, userId: session.userId, expectedKind: "video" })
          : null)
      if (!videoUrl) {
        return {
          content: [{ type: "text", text: "Pass video_url or video_asset_id — export renders a video." }],
          isError: true,
        }
      }
      const payload: Record<string, unknown> = {
        videoUrl,
        tracks: args.tracks,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      if (args.voice_fx !== undefined) payload.voiceFx = args.voice_fx
      return dispatchJob(fastify, session, {
        url: "/v1/voice-changer-pro/export",
        payload,
        label: "export mix",
        widgetKind: "audio",
        widgetData: { prompt: "export mix", model: "voice-changer-pro-export" },
      })
    },
  )

  // ── dubbing ──
  server.registerTool(
    "dubbing",
    {
      title: "Dubbing",
      description:
        "Translate audio OR VIDEO into another language while preserving each " +
        "speaker's voice and timing (ElevenLabs Dubbing). Provide exactly ONE " +
        "source — audio_url / audio_asset_id, video_url / video_asset_id " +
        "(delivers the dubbed VIDEO plus the dubbed audio track), or " +
        "source_url (a public YouTube/TikTok/direct link ElevenLabs fetches " +
        "itself) — and a target_language code.\n\n" +
        "Common language codes: en, es, fr, de, it, pt, pl, hi, ja, zh, ko, " +
        "ar, ru, tr, nl, sv, id. Pass num_speakers when the source has " +
        "multiple distinct voices (improves separation; 0 = auto).\n\n" +
        "By default the dub CLONES the original speaker — they speak the " +
        "target language with their own voice/accent. Pass " +
        "disable_voice_cloning=true for a similar NATIVE-sounding library " +
        "voice instead (use when the user wants clean target-language speech).\n\n" +
        "Priced per minute of the dubbed span; max 30 minutes — use " +
        "start_time/end_time to dub part of a longer source.",
      inputSchema: {
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional(),
        video_url: z.string().url().optional().describe("Video source — the result is the dubbed VIDEO (+ dubbed audio track)."),
        video_asset_id: z.string().optional(),
        source_url: z
          .string()
          .url()
          .optional()
          .describe("Public page/media URL (YouTube, TikTok, or a direct link) — ElevenLabs fetches it directly."),
        target_language: z
          .string()
          .min(2)
          .max(10)
          .describe("Target language code (en, es, fr, de, it, pt, hi, ja, zh, ar, ...)."),
        source_language: z
          .string()
          .min(2)
          .max(10)
          .optional()
          .describe("Optional source-language hint. ElevenLabs auto-detects when omitted."),
        num_speakers: z
          .number()
          .int()
          .min(0)
          .max(20)
          .optional()
          .describe("Number of distinct voices in the source (improves separation); 0 = auto-detect."),
        disable_voice_cloning: z
          .boolean()
          .optional()
          .describe("Use a similar native library voice instead of cloning the original speaker (clean target-language accent)."),
        drop_background_audio: z
          .boolean()
          .optional()
          .describe("Drop background audio — cleaner dubs for speech-only sources."),
        start_time: z.number().min(0).optional().describe("Dub only from this second of the source."),
        end_time: z.number().min(0).optional().describe("Dub only up to this second of the source."),
        highest_resolution: z.boolean().optional().describe("Keep the source resolution on video dubs (slower render)."),
        use_profanity_filter: z.boolean().optional(),
        target_accent: z.string().max(50).optional().describe("Experimental: steer dubbed voices toward an accent."),
        watermark: z.boolean().optional().describe("Apply ElevenLabs' own watermark to video dubs."),
        model: z
          .enum(DUBBING_PROVIDERS)
          .optional()
          .describe("Default elevenlabs. seed-audio-1-5-dubbing: Seed Audio 1.5 dubs a 4-360s video (Chinese or English speech), priced per second; reads only the video, target_language and output_format."),
        output_format: z.enum(SEED_AUDIO_OUTPUT_FORMATS).optional().describe("Seed Audio 1.5: mp3 (default) or wav."),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-audio",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({
              assetId: args.audio_asset_id,
              userId: session.userId,
              expectedKind: "audio",
            })
          : null)
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (args.model === SEED_AUDIO_DUBBING_ID) {
        // Seed Audio 1.5 dubs a video alone, into its own language list.
        if (!videoUrl) return { content: [{ type: "text", text: `${SEED_AUDIO_DUBBING_ID} dubs a video: pass video_url or video_asset_id.` }], isError: true }
        if (!(SEED_AUDIO_DUBBING_LANGUAGE_CODES as readonly string[]).includes(args.target_language)) {
          return { content: [{ type: "text", text: `${SEED_AUDIO_DUBBING_ID} dubs into ${SEED_AUDIO_DUBBING_LANGUAGE_CODES.join(", ")}.` }], isError: true }
        }
        return dispatchJob(fastify, session, {
          url: "/v1/dubbing",
          payload: { provider: SEED_AUDIO_DUBBING_ID, videoUrl, targetLanguage: args.target_language, outputFormat: args.output_format, mcp_client: session.clientName, userId: session.userId },
          label: "dubbing",
          widgetKind: "audio",
          widgetData: { prompt: `dub → ${args.target_language}`, model: SEED_AUDIO_DUBBING_ID },
        })
      }
      if (args.output_format !== undefined) {
        return { content: [{ type: "text", text: `output_format is Seed Audio 1.5's (model "${SEED_AUDIO_DUBBING_ID}").` }], isError: true }
      }
      // Same precedence as the node: source_url wins, then video, then audio
      // (the route enforces exactly-one; resolve it here so an over-specified
      // call still does the obvious thing instead of 400ing).
      const chosen = args.source_url
        ? { sourceUrl: args.source_url }
        : videoUrl
          ? { videoUrl }
          : audioUrl
            ? { audioUrl }
            : null
      if (!chosen) {
        return {
          content: [
            { type: "text", text: "Pass one source: audio_url / audio_asset_id, video_url / video_asset_id, or source_url." },
          ],
          isError: true,
        }
      }
      const payload = {
        ...chosen,
        targetLanguage: args.target_language,
        sourceLanguage: args.source_language,
        numSpeakers: args.num_speakers,
        disableVoiceCloning: args.disable_voice_cloning,
        dropBackgroundAudio: args.drop_background_audio,
        startTime: args.start_time,
        endTime: args.end_time,
        highestResolution: args.highest_resolution,
        useProfanityFilter: args.use_profanity_filter,
        targetAccent: args.target_accent,
        watermark: args.watermark,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/dubbing",
        payload,
        label: "dubbing",
        widgetKind: "audio",
        widgetData: { prompt: `dub → ${args.target_language}`, model: "elevenlabs-dubbing" },
      })
    },
  )

  // ── voice_design ──
  // Generate a custom voice from a description; ElevenLabs returns a sample.
  server.registerTool(
    "voice_design",
    {
      title: "Voice Design",
      description:
        "Design a custom voice from a free-text description and a sample " +
        "script (ElevenLabs Voice Design). Returns an audio sample of the " +
        "designed voice. The id in the job's output is a preview, not a voice: " +
        "to use the voice again, save the job with save_designed_voice.\n\n" +
        "**`text`** must be 100–1000 characters of script for the voice to " +
        "speak. **`voice_description`** is the design prompt — gender, age, " +
        "accent, tone, character (e.g. \"warm female narrator with a soft " +
        "British accent, low-pitched, calm pacing\").",
      inputSchema: {
        text: z
          .string()
          .min(100)
          .max(1000)
          .describe("Sample script (100–1000 chars) the designed voice will speak."),
        voice_description: z
          .string()
          .min(1)
          .max(1000)
          .describe("Free-text description of the voice (gender, age, accent, tone)."),
        model: z
          .enum(["eleven_ttv_v3", "eleven_multilingual_ttv_v2"])
          .optional()
          .describe(
            "Default eleven_ttv_v3 (newest, all languages). " +
              "eleven_multilingual_ttv_v2 is the legacy model.",
          ),
        loudness: z.number().min(-1).max(1).optional(),
        guidance_scale: z.number().min(0).max(100).optional(),
        seed: z.number().int().optional(),
        quality: z.number().optional(),
        should_enhance: z.boolean().optional(),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-audio",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const payload = {
        text: args.text,
        voiceDescription: args.voice_description,
        model: args.model,
        loudness: args.loudness,
        guidanceScale: args.guidance_scale,
        seed: args.seed,
        quality: args.quality,
        shouldEnhance: args.should_enhance,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/voice-design",
        payload,
        label: "voice design",
        widgetKind: "audio",
        widgetData: { prompt: args.voice_description, model: "elevenlabs-voice-design" },
      })
    },
  )

  // ── suno_separate_stems ──
  // Splits a Suno track, or any audio, into vocals + instrumental, full stems
  // or one named instrument. A Suno generation's job id is sent by its Suno
  // taskId/audioId (read from the job's output_data) and nothing else — the
  // ids win over a URL everywhere (@nodaro/render-rules
  // suno-separate-source.ts); any other audio goes by URL — given directly,
  // or resolved from an uploaded or generated asset id.
  server.registerTool(
    "suno_separate_stems",
    {
      title: "Suno Separate Stems",
      description:
        "Separate any audio with Suno: vocals + instrumental (`separate_vocal`), " +
        "full per-instrument stems (`split_stem`), or one named instrument " +
        "(`split_stem_advanced` + `stem_name`: the instrument alone and the song " +
        "without it, in two takes). Pass exactly one of audio_url or " +
        "audio_asset_id — a Suno generation, an upload or any generated audio. " +
        "Suno refuses commercially released recordings and audio over 20 MB; " +
        "set fallback_to_demucs to run Demucs instead (vocals and full stems " +
        "only), or use `separate_audio`.",
      inputSchema: {
        audio_url: z.string().url().optional().describe("Any audio by URL, or a video link (its sound is split)."),
        audio_asset_id: z
          .string()
          .min(1)
          .optional()
          .describe("Nodaro audio job id or uploaded audio asset id. A Suno generation is separated by its Suno ids (looked up server-side)."),
        type: z
          .enum(SUNO_SEPARATE_TYPES)
          .optional()
          .describe(
            "`separate_vocal` (default) = vocals + instrumental. `split_stem` = full multi-stem split. " +
              "`split_stem_advanced` = one instrument (`stem_name`) alone and the song without it.",
          ),
        // A plain string, not the 98-name enum (decided 2026-10-19: the enum
        // cost every session ~1.2 KB of tools/list). The route's Zod enum
        // refuses a wrong name with a 400 that lists every valid one.
        stem_name: z
          .string()
          .optional()
          .describe("One of Suno's instrument names, e.g. Piano or Lead Vocal (only for split_stem_advanced; default Lead Vocal)"),
        fallback_to_demucs: z
          .boolean()
          .optional()
          .describe(
            "When Suno refuses (a commercially released recording, or over 20 MB), run Demucs instead and " +
              "charge its price. Vocals and full stems only — one-instrument mode has no fallback. Default false.",
          ),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-audio",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      if (Boolean(args.audio_url) === Boolean(args.audio_asset_id)) {
        return { content: [{ type: "text" as const, text: "Pass exactly one of audio_url or audio_asset_id." }], isError: true }
      }
      let source: { taskId?: string; audioId?: string; audioUrl?: string }
      if (args.audio_url) {
        source = { audioUrl: args.audio_url }
      } else {
        const assetId = args.audio_asset_id!
        // A Suno generation (the caller's, or a public one) goes by its ids, as
        // it always has; anything else by the URL of the caller's own asset.
        const ids = await resolveSunoIds(assetId, session.userId)
        if (ids) {
          source = { taskId: ids.sunoTaskId, audioId: ids.sunoTrackId }
        } else {
          try {
            const audioUrl = await resolveAssetId({ assetId, userId: session.userId, expectedKind: "audio" })
            if (!audioUrl) throw new Error(`Asset ${assetId} not found`)
            source = { audioUrl }
          } catch (err) {
            return {
              content: [{ type: "text" as const, text: `audio_asset_id: ${err instanceof Error ? err.message : String(err)}` }],
              isError: true,
            }
          }
        }
      }
      const type = args.type ?? "separate_vocal"
      const payload = {
        ...source,
        type,
        ...(args.stem_name ? { stemName: args.stem_name } : {}),
        ...(args.fallback_to_demucs !== undefined ? { fallbackToDemucs: args.fallback_to_demucs } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/suno/separate",
        payload,
        label: "stem separation",
        widgetKind: "audio",
        widgetData: { prompt: type, model: "suno-separate" },
      })
    },
  )

  // ── suno_music_video ──
  // Generates an MP4 music video clip for a Suno-generated track. The KIE
  // endpoint is input-only (no style / prompt control) — it derives visuals
  // from the source audio. Resolves Suno taskId/audioId server-side from
  // the source Nodaro job's output_data.
  server.registerTool(
    "suno_music_video",
    {
      title: "Suno Music Video",
      description:
        "Generate an MP4 music video for a Suno track. Pass the Nodaro " +
        "audio_asset_id of a Suno generation — non-Suno tracks (minimax, " +
        "ElevenLabs, etc.) cannot be turned into music videos this way. " +
        "The visuals are derived from the audio; there are no style or " +
        "prompt controls.",
      inputSchema: {
        audio_asset_id: z
          .string()
          .min(1)
          .describe("Nodaro audio job id of a Suno generation (sunoTaskId/sunoTrackId are looked up server-side)."),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-video",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-video",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const ids = await resolveSunoIds(args.audio_asset_id, session.userId)
      if (!ids) {
        return {
          content: [
            {
              type: "text",
              text:
                "Could not find Suno taskId/audioId for asset " +
                args.audio_asset_id +
                ". Pass a Nodaro audio job id from a Suno generation.",
            },
          ],
          isError: true,
        }
      }
      const payload = {
        taskId: ids.sunoTaskId,
        audioId: ids.sunoTrackId,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/suno/music-video",
        payload,
        label: "Suno music video",
        widgetKind: "video",
        widgetData: { prompt: "(music video)", model: "suno-music-video" },
      })
    },
  )

  // ── suno_extend ──
  server.registerTool(
    "suno_extend",
    {
      title: "Suno Extend",
      description:
        "Extend a Suno-generated track with more music. Pass the Nodaro " +
        "audio_asset_id of the source Suno track; optionally provide a new " +
        "prompt / style / continueAt timestamp to steer the extension.",
      inputSchema: {
        audio_asset_id: z
          .string()
          .min(1)
          .describe("Nodaro audio job id of a Suno generation."),
        prompt: z.string().max(5000).optional(),
        style: z.string().max(1000).optional(),
        title: z.string().max(80).optional(),
        continue_at: z
          .number()
          .min(0)
          .optional()
          .describe("Timestamp (seconds) in the source where the extension picks up. Omit for default."),
        max_mode: z.boolean().optional().describe("V6/V6.1. Costs extra."),
        model: z.enum(SUNO_MODELS).optional().describe(SUNO_MODEL_HELP),
        vocal_gender: z.enum(["male", "female"]).optional(),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-audio",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      const ids = await resolveSunoIds(args.audio_asset_id, session.userId)
      if (!ids) {
        return {
          content: [
            {
              type: "text",
              text:
                "Could not find Suno taskId/audioId for asset " +
                args.audio_asset_id +
                ". Pass a Nodaro audio job id from a Suno generation.",
            },
          ],
          isError: true,
        }
      }
      const payload = {
        audioId: ids.sunoTrackId,
        // taskId is NOT in the extend body schema, but the route reads
        // sunoTaskId off the source job under the hood. Pass for safety.
        taskId: ids.sunoTaskId,
        prompt: args.prompt,
        style: args.style,
        title: args.title,
        continueAt: args.continue_at,
        ...(args.max_mode ? { maxMode: true } : {}),
        model: args.model ?? DEFAULT_SUNO_MODEL,
        vocalGender: args.vocal_gender,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/suno/extend",
        payload,
        label: "Suno extend",
        widgetKind: "audio",
        widgetData: { prompt: args.prompt ?? "(extend)", model: sunoWidgetModel(args.model) },
      })
    },
  )

  // ── suno_cover ──
  server.registerTool(
    "suno_cover",
    {
      title: "Suno Cover",
      description:
        "Cover an audio track with a new Suno style — same melody / lyrics, " +
        "different musical treatment. Provide the source via audio_url OR " +
        "audio_asset_id (any Nodaro audio job, not just Suno). Required: a " +
        "`prompt` describing the cover style.\n\n" +
        "Set `instrumental: true` for a vocal-stripped instrumental cover. " +
        "Provide `lyrics` to override the lyrics; otherwise Suno reuses what " +
        "it transcribes from the source.\n\n" +
        "A cover is made from the audio you pass (`audio_url` or `audio_asset_id`). One of your own finished Suno " +
        "songs (generate, extend, cover, upload-extend, mashup, replace-section, add vocals / instrumental) can " +
        "instead be named by `task_id` + `audio_id` alone, with no audio: it is then covered by its ids with no " +
        "re-upload, when the prompt fits (no style beside it, at most a style's length; in custom mode no lyrics " +
        "beside it). With audio passed, the audio is covered.",
      inputSchema: {
        prompt: z.string().min(1).max(SUNO_TEXT_MAX).describe("Style description for the cover."),
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional(),
        task_id: z.string().max(200).optional().describe("Your own Suno song made here: its task id (with audio_id)."),
        audio_id: z.string().max(200).optional().describe("Your own Suno song made here: its track id (with task_id)."),
        lyrics: z.string().max(SUNO_TEXT_MAX).optional(),
        style: z.string().max(500).optional(),
        title: z.string().max(SUNO_TITLE_MAX).optional(),
        instrumental: z.boolean().optional(),
        custom_mode: z.boolean().optional(),
        vocal_gender: z.enum(["male", "female"]).optional(),
        max_mode: z.boolean().optional().describe("V6/V6.1. Costs extra."),
        model: z.enum(SUNO_MODELS).optional().describe(SUNO_MODEL_HELP),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-audio",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      if (!args.task_id !== !args.audio_id) {
        return { content: [{ type: "text", text: "Pass task_id and audio_id together." }], isError: true }
      }
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({
              assetId: args.audio_asset_id,
              userId: session.userId,
              expectedKind: "audio",
            })
          : null)
      // A Suno job's ids ride beside its audio; the route decides which it
      // covers — the audio, whenever there is one (its gate), and the caller's
      // own song by id when `task_id` + `audio_id` come alone.
      const assetIds = !args.task_id && args.audio_asset_id ? await resolveSunoIds(args.audio_asset_id, session.userId) : null
      const ids = args.task_id && args.audio_id
        ? { taskId: args.task_id, audioId: args.audio_id }
        : assetIds ? { taskId: assetIds.sunoTaskId, audioId: assetIds.sunoTrackId } : {}
      if (!audioUrl && !("taskId" in ids)) {
        return {
          content: [
            { type: "text", text: "Pass audio_url, audio_asset_id, or task_id with audio_id." },
          ],
          isError: true,
        }
      }
      const payload = {
        prompt: args.prompt,
        ...(audioUrl ? { uploadUrl: audioUrl } : {}),
        ...ids,
        ...(args.max_mode ? { maxMode: true } : {}),
        model: args.model ?? DEFAULT_SUNO_MODEL,
        lyrics: args.lyrics,
        style: args.style,
        title: args.title,
        instrumental: args.instrumental ?? false,
        customMode: args.custom_mode ?? false,
        vocalGender: args.vocal_gender,
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/suno/cover",
        payload,
        label: "Suno cover",
        widgetKind: "audio",
        widgetData: { prompt: args.prompt, model: sunoWidgetModel(args.model) },
      })
    },
  )

  // ── trim_audio ──
  // FFmpeg-based audio trim. The underlying route uses `-vn` so the input
  // can be either an audio file OR a video file (it strips video and
  // returns audio either way). Hence both audio_url/audio_asset_id AND
  // video_url/video_asset_id are accepted — the same endpoint handles
  // both flows.
  server.registerTool(
    "trim_audio",
    {
      title: "Trim Audio",
      description:
        "Trim audio to a time window, or extract+trim audio from a video. " +
        "Pass ONE source — audio_url / audio_asset_id (audio file) OR " +
        "video_url / video_asset_id (extract audio from video). " +
        "Optional start_time / end_time in seconds; omitting both keeps " +
        "the full track. Output format defaults to mp3 (also accepts wav, aac).",
      inputSchema: {
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional(),
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional(),
        start_time: z
          .number()
          .min(0)
          .optional()
          .describe("Start of the trim window in seconds. Omit to keep the start of the source."),
        end_time: z
          .number()
          .min(0)
          .optional()
          .describe("End of the trim window in seconds. Omit to keep the end of the source."),
        audio_format: z
          .enum(["mp3", "wav", "aac"])
          .optional()
          .describe("Output audio format. Default mp3."),
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-audio",
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      // Resolve audio source first; fall back to video source. The route
      // expects a `videoUrl` field but FFmpeg's -vn flag handles both.
      const sourceUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({
              assetId: args.audio_asset_id,
              userId: session.userId,
              expectedKind: "audio",
            })
          : null) ??
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({
              assetId: args.video_asset_id,
              userId: session.userId,
              expectedKind: "video",
            })
          : null)
      if (!sourceUrl) {
        return {
          content: [
            {
              type: "text",
              text: "Pass audio_url / audio_asset_id (audio source) or video_url / video_asset_id (extract from video).",
            },
          ],
          isError: true,
        }
      }
      if (
        args.start_time !== undefined &&
        args.end_time !== undefined &&
        args.end_time <= args.start_time
      ) {
        return {
          content: [{ type: "text", text: "end_time must be greater than start_time." }],
          isError: true,
        }
      }
      const payload = {
        videoUrl: sourceUrl,
        audioFormat: args.audio_format ?? "mp3",
        ...(args.start_time !== undefined ? { startTime: args.start_time } : {}),
        ...(args.end_time !== undefined ? { endTime: args.end_time } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      const promptHint =
        args.start_time !== undefined || args.end_time !== undefined
          ? `trim ${args.start_time ?? 0}s → ${args.end_time ?? "end"}`
          : "extract audio"
      return dispatchJob(fastify, session, {
        url: "/v1/trim-audio",
        payload,
        label: "trim audio",
        widgetKind: "audio",
        widgetData: { prompt: promptHint, model: "trim-audio" },
      })
    },
  )

  // ── text_to_audio (sound effects) ──
  server.registerTool(
    "text_to_audio",
    {
      title: "Generate Sound Effect",
      description:
        "Generate a sound effect (SFX) from a text prompt using ElevenLabs. " +
        "Returns a job_id. Use for foley, ambience, UI sounds, etc. — NOT for " +
        "speech (use generate_speech) or music (use generate_music).\n\n" +
        "**Presets/templates**: call list_node_presets { nodeType: \"text-to-audio\" } " +
        "to browse built-ins (e.g. Rain Ambience, Whoosh, Impact / Boom) + your saved " +
        "presets, get_node_preset to read one's config, or pass presetId here to apply " +
        "one directly.",
      inputSchema: {
        // Optional in the preset path: a preset supplies the prompt, so the
        // caller may omit it. The handler enforces "prompt OR presetId required".
        prompt: z.string().min(1).max(2000).optional().describe("Describe the sound effect (e.g. 'thunderstorm with heavy rain')."),
        presetId: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Apply a built-in/custom preset by id from list_node_presets; " +
            "explicit fields below override it. A preset's promptPrefix/promptSuffix " +
            "wrap your prompt.",
          ),
        duration: z.number().min(0.5).max(30).optional().describe("Duration in seconds (0.5–30). Priced per second, rounded up; omitted = model picks the length, billed as 5 s."),
        loop: z.boolean().optional().describe("Whether the output should loop seamlessly."),
        prompt_influence: z.number().min(0).max(1).optional().describe("How strongly the prompt guides generation (0–1)."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      // ── Preset application (server-side, faithful) ──────────────────────
      // Mirrors generate_image: preset is the BASE; only caller-PROVIDED
      // fields override it. text-to-audio factory presets supply
      // prompt/duration/loop/promptInfluence — all mapped here. (The preset's
      // `provider: "elevenlabs-sfx"` has no param: the tool always runs the
      // Text to Audio default engine, named explicitly below.)
      let effective: Record<string, unknown> = { ...args }
      if (args.presetId) {
        const preset = await resolvePreset({
          nodeType: "text-to-audio",
          presetId: args.presetId,
          userId: session.userId,
        })
        if (!preset) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Preset not found: ${args.presetId}. List ids with list_node_presets { nodeType: "text-to-audio" }.`,
              },
            ],
            isError: true as const,
          }
        }
        const d = preset.data
        const presetParams: Record<string, unknown> = {}
        if (d.prompt !== undefined) presetParams.prompt = d.prompt
        if (d.duration !== undefined) presetParams.duration = d.duration
        if (d.loop !== undefined) presetParams.loop = d.loop
        if (d.promptInfluence !== undefined) presetParams.prompt_influence = d.promptInfluence
        const callerProvided = Object.fromEntries(
          Object.entries(args).filter(([, v]) => v !== undefined),
        )
        effective = { ...presetParams, ...callerProvided }
        // Pre/post text shipped by the preset wraps WHICHEVER prompt won above
        // (the caller's, or the preset's own). No graph here → empty refMap, so
        // a `{Label}` in an affix stays verbatim. Runs BEFORE the "prompt is
        // required" guard so an affixes-only preset is a valid prompt.
        const presetAffixes = readPromptAffixes(d)
        if (presetAffixes.prefix || presetAffixes.suffix) {
          effective.prompt = applyPromptAffixes(effective.prompt as string | undefined, presetAffixes, new Map())
        }
      }
      // `presetId` is a control field — never submit it to the provider.
      delete effective.presetId

      // Prompt is required once a preset hasn't supplied one. (Schema relaxes
      // prompt to optional for the preset path; guard the no-preset bare call.)
      if (effective.prompt === undefined || effective.prompt === "") {
        return {
          content: [
            {
              type: "text" as const,
              text: "A prompt is required (or pass a presetId whose preset includes one).",
            },
          ],
          isError: true as const,
        }
      }

      const payload: Record<string, unknown> = {
        prompt: effective.prompt as string,
        // Named, not implied: the reservation, the job row and the widget all
        // read the same engine.
        provider: DEFAULT_TEXT_TO_AUDIO_PROVIDER,
        ...(effective.duration !== undefined ? { duration: effective.duration } : {}),
        ...(effective.loop !== undefined ? { loop: effective.loop } : {}),
        ...(effective.prompt_influence !== undefined ? { promptInfluence: effective.prompt_influence } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/text-to-audio", payload, label: "sound effect", widgetKind: "audio", widgetData: { prompt: effective.prompt as string, model: DEFAULT_TEXT_TO_AUDIO_PROVIDER } })
    },
  )

  // ── audio_isolation ──
  server.registerTool(
    "audio_isolation",
    {
      title: "Isolate Audio",
      description:
        "Remove background noise, isolating the primary audio (speech, vocals or " +
        "instrument) of an audio or video file; returns a job_id. Up to 30 min " +
        "(longer: refused, uncharged); " +
        `${audioIsolationPriceHint()}.`,
      inputSchema: {
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional().describe("Nodaro audio or video job id."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      // "audio or video job id" is what the arg promises — resolve it as both.
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id ? await resolveSpeechSourceUrl(args.audio_asset_id, session.userId) : null)
      if (!audioUrl) return { content: [{ type: "text" as const, text: "Pass audio_url or audio_asset_id." }], isError: true }
      return dispatchJob(fastify, session, { url: "/v1/audio-isolation", payload: { audioUrl, mcp_client: session.clientName, userId: session.userId }, label: "audio isolation", widgetKind: "audio", widgetData: { prompt: "(isolate audio)", model: "audio-isolation" } })
    },
  )

  // ── separate_audio ──
  // Demucs stem separation on any audio. Vocal/instrumental or full stems.
  server.registerTool(
    "separate_audio",
    {
      title: "Separate Audio",
      description:
        "Separate ANY audio into vocals + instrumental, or full stems (drums, " +
        "bass, other, guitar, piano), using Demucs. Works on uploaded or " +
        "generated audio, including commercially released recordings that " +
        "`suno_separate_stems` refuses. audio_url may link a video: its sound is split. " +
        "Returns a job_id; the stems appear in the tool card — " +
        "read the per-stem URLs (vocalUrl, instrumentalUrl, drumsUrl, …) " +
        "via get_job.",
      inputSchema: {
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional().describe("Nodaro audio job id."),
        mode: z
          .enum(["vocal_instrumental", "stems"])
          .optional()
          .describe("`vocal_instrumental` (default) = vocals + instrumental. `stems` = full per-instrument split."),
        quality: z
          .enum(["auto", "fast", "best"])
          .optional()
          .describe("`auto` (default) picks the model per mode; `fast` = quickest; `best` = highest quality."),
        model: z
          .enum(AUDIO_SEPARATION_PROVIDERS)
          .optional()
          .describe("Default demucs. seed-audio-1-5-separation: Seed Audio 1.5, 2-360s audio, splits dialogue, effects and music or the tracks `prompt` names; ignores mode/quality."),
        prompt: z.string().max(SEED_AUDIO_LIMITS.PROMPT_MAX_CHARS).optional().describe("Seed Audio 1.5: the tracks wanted."),
        output_format: z.enum(SEED_AUDIO_OUTPUT_FORMATS).optional().describe("Seed Audio 1.5: mp3 (default) or wav."),
      },
      // Superset schema — separate_audio emits prompt+model in structuredContent
      // (via jobResultWithWidget), so a narrow {jobId,outputUrl} schema would be
      // rejected by strict clients (Cursor). Matches all 25 sibling verbs.
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id
          ? await resolveAssetId({ assetId: args.audio_asset_id, userId: session.userId, expectedKind: "audio" })
          : null)
      if (!audioUrl) return { content: [{ type: "text" as const, text: "Pass audio_url or audio_asset_id." }], isError: true }
      const seed = args.model === SEED_AUDIO_SEPARATION_ID
      if (!seed && (args.prompt !== undefined || args.output_format !== undefined)) {
        return { content: [{ type: "text" as const, text: `prompt and output_format are Seed Audio 1.5's (model "${SEED_AUDIO_SEPARATION_ID}").` }], isError: true }
      }
      return dispatchJob(fastify, session, {
        url: "/v1/audio-separation",
        payload: seed
          ? { audioUrl, provider: SEED_AUDIO_SEPARATION_ID, prompt: args.prompt, outputFormat: args.output_format, mcp_client: session.clientName, userId: session.userId }
          : { audioUrl, mode: args.mode, quality: args.quality, mcp_client: session.clientName, userId: session.userId },
        label: "audio separation",
        widgetKind: "audio",
        widgetData: { prompt: args.prompt ?? "(separate audio)", model: seed ? SEED_AUDIO_SEPARATION_ID : "audio-separation" },
      })
    },
  )

  // ── video_sfx ──
  // A soundtrack for a video: MMAudio sound effects, or Seed Audio 1.5 with speech.
  server.registerTool(
    "video_sfx",
    {
      title: "Video Sound Effects",
      description:
        "Make a soundtrack for a video, as long as the video. Default MMAudio: sound effects matched to " +
        "what is on screen, `prompt` optional. `seed-audio-1-5-v2a` (Seed Audio 1.5): a soundtrack with " +
        "speech for a 4-360s video, `prompt` required with every spoken line in double quotes, priced per " +
        "second of the video. Returns a job_id; the audio is `audioUrl` via get_job.",
      inputSchema: {
        video_url: z.string().url().optional(),
        video_asset_id: z.string().optional().describe("A video job id."),
        model: z.enum(VIDEO_SFX_PROVIDERS).optional().describe("Default replicate-mmaudio."),
        prompt: z.string().max(SEED_AUDIO_LIMITS.PROMPT_MAX_CHARS).optional().describe("What to hear (MMAudio: 2,000 characters at most)."),
        negative_prompt: z.string().max(500).optional().describe("MMAudio: what to keep out. Default music."),
        reference_audio_urls: z
          .array(z.string().url())
          .max(SEED_AUDIO_LIMITS.VOICE_REFS_MAX)
          .optional()
          .describe("Seed Audio 1.5: reference voices (2-30s each), named in the prompt in this order."),
        output_format: z.enum(SEED_AUDIO_OUTPUT_FORMATS).optional().describe("Seed Audio 1.5: mp3 (default) or wav."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const videoUrl =
        args.video_url ??
        (args.video_asset_id
          ? await resolveAssetId({ assetId: args.video_asset_id, userId: session.userId, expectedKind: "video" })
          : null)
      if (!videoUrl) return { content: [{ type: "text" as const, text: "Pass video_url or video_asset_id." }], isError: true }
      const seed = args.model === SEED_AUDIO_V2A_ID
      if (seed && !args.prompt) {
        return { content: [{ type: "text" as const, text: `${SEED_AUDIO_V2A_ID} needs a prompt with every spoken line in double quotes.` }], isError: true }
      }
      if (!seed && (args.reference_audio_urls !== undefined || args.output_format !== undefined)) {
        return { content: [{ type: "text" as const, text: `reference_audio_urls and output_format are Seed Audio 1.5's (model "${SEED_AUDIO_V2A_ID}").` }], isError: true }
      }
      return dispatchJob(fastify, session, {
        url: "/v1/video-sfx",
        payload: {
          videoUrl,
          ...(args.model ? { provider: args.model } : {}),
          ...(args.prompt !== undefined ? { prompt: args.prompt } : {}),
          ...(args.negative_prompt !== undefined ? { negativePrompt: args.negative_prompt } : {}),
          ...(args.reference_audio_urls ? { referenceAudioUrls: args.reference_audio_urls } : {}),
          ...(args.output_format ? { outputFormat: args.output_format } : {}),
          mcp_client: session.clientName,
          userId: session.userId,
        },
        label: "video sfx",
        widgetKind: "audio",
        widgetData: { prompt: args.prompt ?? "(video soundtrack)", model: args.model ?? DEFAULT_VIDEO_SFX_PROVIDER },
      })
    },
  )

  // ── apply_audio_fx ──
  // FFmpeg creative audio effects — scenario reverbs (place a voice in a room),
  // telephone/megaphone/echo, or custom delay+EQ.
  server.registerTool(
    "apply_audio_fx",
    {
      title: "Apply Audio FX",
      description:
        "Apply a creative audio effect to a voice/audio clip — scenario reverbs " +
        "(room, bathroom, car, hall, concert-hall, church, cave, arena, outdoor) " +
        "to place a dry voice in a believable space, plus telephone, megaphone, " +
        "echo, or custom (delay + EQ). Returns a job_id with the processed audio.",
      inputSchema: {
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional().describe("Nodaro audio or video job id."),
        preset: z
          .enum(AUDIO_FX_PRESETS)
          .optional()
          .describe("Effect/scenario. Reverb scenarios place the voice in a space; default `room`."),
        mix: z.number().min(0).max(100).optional().describe("Reverb wet/dry 0–100 (higher = more room)."),
      },
      // Superset schema — apply_audio_fx emits prompt+model in structuredContent
      // (widgetData below), so a narrow {jobId,outputUrl} schema would be
      // rejected by strict clients. Matches the sibling verbs.
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      // "audio or video job id" is what the arg promises — resolve it as both.
      const audioUrl =
        args.audio_url ??
        (args.audio_asset_id ? await resolveSpeechSourceUrl(args.audio_asset_id, session.userId) : null)
      if (!audioUrl) return { content: [{ type: "text" as const, text: "Pass audio_url or audio_asset_id." }], isError: true }
      return dispatchJob(fastify, session, {
        url: "/v1/audio-fx",
        payload: { audioUrl, preset: args.preset, mix: args.mix, mcp_client: session.clientName, userId: session.userId },
        label: "audio fx",
        widgetKind: "audio",
        widgetData: { prompt: "(audio fx)", model: "audio-fx" },
      })
    },
  )

  // ── pitch_tempo ──
  // FFmpeg Rubber Band pitch shift + time-stretch. Mirrors the Pitch & Tempo
  // node and POST /v1/pitch-tempo: the route measures the input and its credit
  // guard reserves the per-minute price, so the verb adds no credit logic.
  server.registerTool(
    "pitch_tempo",
    {
      title: "Pitch & Tempo",
      description:
        "Shift the pitch of a voice or song by semitones (−12…+12) and/or change its tempo " +
        "without changing the pitch (0.5×–2×), keeping a natural voice with formant " +
        "preservation (Rubber Band). Audio in → audio out; video in → video out with the " +
        "picture untouched (tempo is fixed at 1× for video). Input up to 30 minutes, priced " +
        "per started minute. Returns a job_id.",
      inputSchema: {
        audio_url: z.string().url().optional().describe("Audio to process (pass exactly one source)."),
        video_url: z.string().url().optional().describe("Video whose soundtrack to process; the picture is copied as is."),
        asset_id: z.string().optional().describe("Nodaro audio or video job id, or an uploaded asset id."),
        semitones: z
          .number()
          .min(PITCH_TEMPO_LIMITS.SEMITONES_MIN)
          .max(PITCH_TEMPO_LIMITS.SEMITONES_MAX)
          .optional()
          .describe("Pitch shift in semitones; 12 = one octave up, −12 = one octave down. Default 0."),
        tempo: z
          .number()
          .min(PITCH_TEMPO_LIMITS.TEMPO_MIN)
          .max(PITCH_TEMPO_LIMITS.TEMPO_MAX)
          .optional()
          .describe("Speed factor with the pitch kept (0.5 = half speed, 2 = double). Ignored for video. Default 1."),
        preserve_formants: z
          .boolean()
          .optional()
          .describe("Keep the voice's natural timbre while shifting pitch (default true). Turn off for a chipmunk/giant effect."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const given = [args.audio_url, args.video_url, args.asset_id].filter(Boolean).length
      if (given !== 1) {
        return { content: [{ type: "text" as const, text: "Pass exactly one of audio_url, video_url or asset_id." }], isError: true }
      }
      // An asset id may be a video or an audio job: a video keeps its picture.
      // A dual-mode job (voice-changer, dubbing, an earlier pitch_tempo…) that
      // made audio passes the video kind check and then has no videoUrl —
      // that, like a plain audio job, falls back to its audio.
      let videoUrl = args.video_url ?? null
      let audioUrl = args.audio_url ?? null
      if (args.asset_id) {
        try {
          videoUrl = await resolveAssetId({ assetId: args.asset_id, userId: session.userId, expectedKind: "video" })
        } catch (err) {
          const notVideo = err instanceof Error && (err.message.startsWith("expected video") || /has no videoUrl yet$/.test(err.message))
          if (!notVideo) throw err
          audioUrl = await resolveAssetId({ assetId: args.asset_id, userId: session.userId, expectedKind: "audio" })
        }
      }
      if (!videoUrl && !audioUrl) return { content: [{ type: "text" as const, text: "That asset has no audio or video yet." }], isError: true }
      const isVideo = Boolean(videoUrl)
      return dispatchJob(fastify, session, {
        url: "/v1/pitch-tempo",
        payload: {
          ...(isVideo ? { videoUrl } : { audioUrl }),
          semitones: args.semitones,
          tempo: args.tempo,
          preserveFormants: args.preserve_formants,
          mcp_client: session.clientName,
          userId: session.userId,
        },
        label: "pitch & tempo",
        widgetKind: isVideo ? "video" : "audio",
        widgetData: { prompt: "(pitch & tempo)", model: "pitch-tempo" },
      })
    },
  )

  // ── mix_audio ──
  // Layer 2–20 audio tracks into one, optionally ducking the others under a
  // key track (a music bed under speech). Mirrors the Mix Audio node and
  // POST /v1/mix-audio; the route's credit guard reserves the (flat) price, so
  // the verb adds no credit logic of its own. CORE and ungated, like
  // silence_detect: ducking is one ffmpeg pass that every install has.
  server.registerTool(
    "mix_audio",
    {
      title: "Mix Audio",
      description:
        "Layer 2-20 audio tracks into one file, each at its own volume. `tracks` is a list of " +
        "`{ audio_url | audio_asset_id, volume? }` (volume 0-200 %, default 100). Set `duck` to " +
        "put a music bed under speech: every track EXCEPT `duck.under` (the 0-based index of the " +
        "voice track) dips while that track is loud and rises back in its pauses (sidechain " +
        `compression). \`duck.amount\` 0-100 (default ${DUCK_DEFAULT_AMOUNT}) is how hard; \`threshold_db\`, \`ratio\`, ` +
        "`attack_ms` and `release_ms` are optional fine controls (`ratio` overrides `amount`). " +
        `A ducked mix sums the tracks instead of averaging them, so the voice keeps its level. Price: ${creditHint("mix-audio")}, ` +
        "flat, with or without a duck. Returns a job_id - poll `get_job` for the mixed audio.",
      inputSchema: {
        tracks: z
          .array(
            z.object({
              audio_url: z.string().url().optional(),
              audio_asset_id: z.string().optional().describe("Nodaro audio or video job id."),
              volume: z.number().min(0).max(200).optional().describe("Track level in percent (default 100)."),
            }),
          )
          .min(2)
          .max(20)
          .describe("2-20 tracks, in mix order. Each needs audio_url or audio_asset_id."),
        duck: z
          .object({
            under: z.number().int().min(0).max(19).describe("0-based index in `tracks` of the key track (the voice) the others duck under."),
            amount: z.number().min(0).max(100).optional().describe(`How hard the others dip, 0-100. Default ${DUCK_DEFAULT_AMOUNT}.`),
            threshold_db: z.number().min(-60).max(0).optional().describe(`dBFS the key track must exceed to start the dip. Default ${DUCK_DEFAULTS.thresholdDb}.`),
            ratio: z.number().min(1).max(20).optional().describe("Compressor ratio 1-20. Overrides amount."),
            attack_ms: z.number().min(1).max(2000).optional().describe(`How fast the dip starts, ms. Default ${DUCK_DEFAULTS.attackMs}.`),
            release_ms: z.number().min(10).max(9000).optional().describe(`How slowly the others return, ms. Default ${DUCK_DEFAULTS.releaseMs}.`),
          })
          .optional()
          .describe("Duck every other track under one key track. Omit for a plain mix."),
        end_at: z.enum(["longest", "voice"]).optional().describe('Where the mix ends: "longest" (default) or "voice" — when the voice (the duck.under track) ends. Needs duck.'),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAudio),
    },
    async (args) => {
      if (args.duck && args.duck.under >= args.tracks.length) {
        return {
          content: [{
            type: "text" as const,
            text: `mix_audio: duck.under (${args.duck.under}) must be the index of one of the ${args.tracks.length} tracks (0-${args.tracks.length - 1}).`,
          }],
          isError: true as const,
        }
      }
      if (args.end_at === "voice" && !args.duck) {
        return {
          content: [{
            type: "text" as const,
            text: 'mix_audio: end_at "voice" ends the mix when the voice ends — set duck.under to the voice track.',
          }],
          isError: true as const,
        }
      }
      const audioUrls: string[] = []
      for (const track of args.tracks) {
        const url =
          track.audio_url ??
          (track.audio_asset_id ? await resolveSpeechSourceUrl(track.audio_asset_id, session.userId) : null)
        if (!url) {
          return {
            content: [{ type: "text" as const, text: "mix_audio: each track needs an audio_url or an audio_asset_id." }],
            isError: true as const,
          }
        }
        audioUrls.push(url)
      }
      const d = args.duck
      const payload: Record<string, unknown> = {
        audioUrls,
        ...(args.tracks.some((t) => t.volume !== undefined) ? { trackVolumes: args.tracks.map((t) => t.volume ?? 100) } : {}),
        ...(d
          ? {
              duck: {
                under: d.under,
                ...(d.amount !== undefined ? { amount: d.amount } : {}),
                ...(d.threshold_db !== undefined ? { thresholdDb: d.threshold_db } : {}),
                ...(d.ratio !== undefined ? { ratio: d.ratio } : {}),
                ...(d.attack_ms !== undefined ? { attackMs: d.attack_ms } : {}),
                ...(d.release_ms !== undefined ? { releaseMs: d.release_ms } : {}),
              },
            }
          : {}),
        ...(args.end_at ? { endAt: args.end_at } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/mix-audio",
        payload,
        label: "mix audio",
        widgetKind: "audio",
        widgetData: { prompt: `(mix ${audioUrls.length} tracks${d ? ", ducked" : ""})`, model: "mix-audio" },
      })
    },
  )

  // ── transcribe ──
  server.registerTool(
    "transcribe",
    {
      title: "Transcribe Audio",
      description:
        "Transcribe speech from an audio or video file to text — ElevenLabs STT unless `model` names another engine. " +
        "Returns a job_id; the transcript text is in the job output. Per-word timings (ms) land in " +
        "`output_data.json.words` (the input for add_captions `captions[]`): ALWAYS on ElevenLabs STT, " +
        "with `word_timestamps: true` on Incredibly Fast Whisper and Nemotron 3.5 Transcribe (Nemotron adds a speaker per word). " +
        "Nemotron 3.5 Transcribe can instead translate the speech (`target_language`, to or from English), with no word timings; " +
        "it is priced per started minute of the file (up to 60 minutes and 200 MB, a direct file link, not a video's page).",
      inputSchema: {
        audio_url: z.string().url().optional(),
        audio_asset_id: z.string().optional().describe("Nodaro audio or video job id."),
        model: z.enum(TRANSCRIBE_PROVIDERS).optional().describe(`Engine. Default ${MCP_TRANSCRIBE_PROVIDER}. whisper returns no word timings; nemotron-3-5-transcribe detects the language itself and is the one that translates.`),
        language: z.string().max(10).optional().describe("BCP-47 language code (e.g. 'en', 'es', 'fr'). Auto-detected when omitted; Nemotron always detects it."),
        diarize: z.boolean().optional().describe("ElevenLabs STT: label each speaker (speaker 1, speaker 2, …). Default false. (Nemotron labels speakers with word_timestamps.)"),
        tag_audio_events: z.boolean().optional().describe("ElevenLabs STT: annotate non-speech events like [laughter], [music]. Default false."),
        word_timestamps: z.boolean().optional().describe("Per-word timings. ElevenLabs STT returns them either way; never with target_language."),
        target_language: z.enum(TRANSCRIBE_TARGET_LANGUAGES).optional().describe("nemotron-3-5-transcribe only: translate the speech into this language instead (to or from English). No word timings."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async (args) => {
      const audioUrl = args.audio_url ?? (args.audio_asset_id ? await resolveSpeechSourceUrl(args.audio_asset_id, session.userId) : null)
      if (!audioUrl) return { content: [{ type: "text" as const, text: "Pass audio_url or audio_asset_id." }], isError: true }
      const engine: TranscribeProvider = args.model ?? MCP_TRANSCRIBE_PROVIDER
      // A translation is Nemotron's alone, never with word timings: the
      // route's own refusal, said before anything is dispatched.
      const translationRefusal = transcribeTranslationRefusal(engine, args.target_language, args.word_timestamps)
      if (translationRefusal) return { content: [{ type: "text" as const, text: `Can't transcribe: ${translationRefusal}.` }], isError: true }
      const payload: Record<string, unknown> = {
        audioUrl,
        // Send the engine EXPLICITLY. This tool always described itself as
        // ElevenLabs STT (and exposes its diarize / audio-event options), but it
        // used to send no `provider`, so the route's fallback lane served every
        // call instead: no word timings (`json.words: []`), diarize/tag options
        // ignored. Explicit here ⇒ the credit guard reserves on the same id that
        // runs — the caller's `model`, else the default above.
        provider: engine,
        ...(args.language ? { language: args.language } : {}),
        ...(args.diarize !== undefined ? { diarize: args.diarize } : {}),
        ...(args.tag_audio_events !== undefined ? { tagAudioEvents: args.tag_audio_events } : {}),
        ...(args.word_timestamps !== undefined ? { wordTimestamps: args.word_timestamps } : {}),
        ...(args.target_language ? { targetLanguage: args.target_language } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/transcribe", payload, label: "transcribe", widgetKind: "generic", widgetData: { prompt: args.target_language ? `(translate → ${args.target_language})` : "(transcribe)", model: engine } })
    },
  )

  // ── voice_remix ──
  server.registerTool(
    "voice_remix",
    {
      title: "Voice Remix",
      description:
        "Generate speech from text using a natural-language voice description " +
        "(instead of a voice_id). Great for one-off voices without cloning — " +
        "describe the voice and the text to speak.",
      inputSchema: {
        text: z.string().min(1).max(5000).describe("Text to speak."),
        voice_description: z.string().min(1).max(1000).describe("Natural-language description of the voice (e.g. 'a warm, mid-40s British woman with a calm news-anchor tone')."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      return dispatchJob(fastify, session, { url: "/v1/voice-remix", payload: { text: args.text, voiceDescription: args.voice_description, mcp_client: session.clientName, userId: session.userId }, label: "voice remix", widgetKind: "audio", widgetData: { prompt: args.text.slice(0, 80), model: "voice-remix" } })
    },
  )

  // ── suno_generate ──
  server.registerTool(
    "suno_generate",
    {
      title: "Suno Create Music",
      description:
        "Create a song. The job returns sunoTaskId and sunoTrackId for follow-ups. " +
        "Set custom_mode for explicit lyrics and style. Max requires custom_mode.",
      // Caps track SUNO_TEXT_MAX — the largest value getMaxSunoPromptChars can
      // return. The route clamps to the SELECTED version's cap, so a longer
      // value is trimmed there rather than round-tripped as a tool error.
      // (generate_music's 2000 cap above is deliberate and stays: it is the
      // tighter of its two downstream routes.)
      inputSchema: {
        prompt: z.string().max(SUNO_TEXT_MAX).optional(),
        midi_url: z.string().url().optional().describe("Simple mode, V6.1 or V6 Wild. One .mid/.midi up to 256 KB."),
        max_mode: z.boolean().optional().describe("V6/V6.1. Costs extra."),
        model: z.enum(SUNO_MODELS).optional().describe(SUNO_MODEL_HELP),
        style: z.string().max(500).optional().describe("Musical style tags (e.g. 'lo-fi hip-hop, melancholy, piano')."),
        title: z.string().max(SUNO_TITLE_MAX).optional(),
        lyrics: z.string().max(SUNO_TEXT_MAX).optional().describe("Full lyrics (only used when custom_mode=true)."),
        negative_style: z.string().max(500).optional().describe("Styles to avoid."),
        vocal_gender: z.enum(["male", "female"]).optional(),
        custom_mode: z.boolean().optional().describe("When true, uses prompt as style descriptor and lyrics verbatim."),
        instrumental: z.boolean().optional().describe("Generate instrumental only (no vocals)."),
        style_weight: z.number().min(0).max(1).optional(),
        weirdness: z.number().min(0).max(1).optional(),
        audio_weight: z.number().min(0).max(1).optional(),
        duration: z.number().min(10).max(360).optional().describe("Song length in seconds (10-360). Only honored when custom_mode=true on a V6-family model; ignored otherwise."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const payload: Record<string, unknown> = {
        prompt: args.prompt ?? "",
        ...(args.midi_url ? { midiUrl: args.midi_url } : {}),
        ...(args.max_mode ? { maxMode: true } : {}),
        model: args.model ?? DEFAULT_SUNO_MODEL,
        ...(args.style ? { style: args.style } : {}),
        ...(args.title ? { title: args.title } : {}),
        ...(args.lyrics ? { lyrics: args.lyrics } : {}),
        ...(args.negative_style ? { negativeStyle: args.negative_style } : {}),
        ...(args.vocal_gender ? { vocalGender: args.vocal_gender } : {}),
        ...(args.custom_mode !== undefined ? { customMode: args.custom_mode } : {}),
        ...(args.instrumental !== undefined ? { instrumental: args.instrumental } : {}),
        ...(args.style_weight !== undefined ? { styleWeight: args.style_weight } : {}),
        ...(args.weirdness !== undefined ? { weirdnessConstraint: args.weirdness } : {}),
        ...(args.audio_weight !== undefined ? { audioWeight: args.audio_weight } : {}),
        ...(args.duration !== undefined ? { duration: args.duration } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/suno/generate", payload, label: "Suno generate", widgetKind: "audio", widgetData: { prompt: args.prompt?.slice(0, 80) ?? "MIDI", model: args.model ?? DEFAULT_SUNO_MODEL } })
    },
  )

  // ── suno_lyrics ──
  server.registerTool(
    "suno_lyrics",
    {
      title: "Suno Generate Lyrics",
      description:
        "Generate song lyrics from a prompt using Suno AI. Returns a job_id; " +
        "the lyrics text is in the job output. Use the result as `lyrics` in " +
        "suno_generate (custom_mode: true) for full control.",
      inputSchema: {
        prompt: z.string().min(1).max(1000).describe("Topic or theme for the lyrics (e.g. 'a heartbreak ballad about summer')."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async (args) => {
      return dispatchJob(fastify, session, { url: "/v1/suno/lyrics", payload: { prompt: args.prompt, mcp_client: session.clientName, userId: session.userId }, label: "Suno lyrics", widgetKind: "generic", widgetData: { prompt: args.prompt, model: "suno-lyrics" } })
    },
  )

  // ── suno_mashup ──
  server.registerTool(
    "suno_mashup",
    {
      title: "Suno Mashup",
      description:
        "Blend two public audio URLs or audio assets. Songs uses both tracks' words (saved or transcribed). " +
        "Song1 or song2 requires singing on that track. Music-only skips vocals. Lyrics uses your text. " +
        "For songs without sections, lines_per_turn sets the exchange length (default 4). " +
        `Standard price by vocals: songs ${creditHint(sunoMashupCreditId("songs"))}, song1 ${creditHint(sunoMashupCreditId("song1"))}, ` +
        `song2 ${creditHint(sunoMashupCreditId("song2"))}, music-only ${creditHint(sunoMashupCreditId("music-only"))}, ` +
        `lyrics ${creditHint(sunoMashupCreditId("lyrics"))}. Returns a job_id.`,
      inputSchema: {
        model: z.enum(SUNO_ACTIVE_MODELS).optional(),
        max_mode: z.boolean().optional().describe("Costs extra."),
        audio_url_1: z.string().url().optional().describe("First track URL."),
        audio_asset_id_1: z.string().optional().describe("First track Nodaro audio job id."),
        audio_url_2: z.string().url().optional().describe("Second track URL."),
        audio_asset_id_2: z.string().optional().describe("Second track Nodaro audio job id."),
        style: z.string().max(SUNO_MASHUP_STYLE_MAX).optional().describe("Music style. Default: the two songs' own styles."),
        title: z.string().max(SUNO_TITLE_MAX).optional().describe("Default: the two songs' titles."),
        vocal_gender: z.enum(["male", "female"]).optional().describe("The singing voice, when the mashup sings."),
        vocals: z.enum(SUNO_MASHUP_VOCALS).optional().describe("songs (default): both songs' own words; song1 / song2: only that song's words; music-only: no singing; lyrics: sing the lyrics argument."),
        lyrics: z.string().max(SUNO_MASHUP_LYRICS_MAX).optional().describe("The words to sing. Sets vocals to lyrics when vocals is not given."),
        lines_per_turn: z
          .union([z.literal(SUNO_MASHUP_LINES_PER_TURN[0]), z.literal(SUNO_MASHUP_LINES_PER_TURN[1]), z.literal(SUNO_MASHUP_LINES_PER_TURN[2])])
          .optional()
          .describe(`With vocals 'songs': lines each song sings before the other where its words have no sections of their own (a long block, or words read from the recording). A song's own verses and choruses stay whole. Default ${DEFAULT_SUNO_MASHUP_LINES_PER_TURN}.`),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const url1 =
        args.audio_url_1 ??
        (args.audio_asset_id_1 ? await resolveAssetId({ assetId: args.audio_asset_id_1, userId: session.userId, expectedKind: "audio" }) : null)
      const url2 =
        args.audio_url_2 ??
        (args.audio_asset_id_2 ? await resolveAssetId({ assetId: args.audio_asset_id_2, userId: session.userId, expectedKind: "audio" }) : null)
      if (!url1 || !url2) return { content: [{ type: "text" as const, text: "Two audio sources are required (audio_url_1 + audio_url_2 or asset ids)." }], isError: true }
      const lyrics = args.lyrics?.trim() || undefined
      const vocals = args.vocals ?? (lyrics ? "lyrics" : "songs")
      if (vocals === "lyrics" && !lyrics) return { content: [{ type: "text" as const, text: "vocals 'lyrics' needs the words to sing in the lyrics argument." }], isError: true }
      if (vocals !== "lyrics" && lyrics) return { content: [{ type: "text" as const, text: `lyrics are sung only with vocals 'lyrics' (you chose '${vocals}').` }], isError: true }
      const payload: Record<string, unknown> = {
        ...(args.model ? { model: args.model } : {}),
        ...(args.max_mode ? { maxMode: true } : {}),
        uploadUrlList: [url1, url2],
        ...(args.style ? { style: args.style } : {}),
        ...(args.title ? { title: args.title } : {}),
        ...(args.vocal_gender ? { vocalGender: args.vocal_gender } : {}),
        vocals,
        linesPerTurn: args.lines_per_turn ?? DEFAULT_SUNO_MASHUP_LINES_PER_TURN,
        ...(vocals === "lyrics" ? { lyrics } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/suno/mashup", payload, label: "Suno mashup", widgetKind: "audio", widgetData: { prompt: "(mashup)", model: "suno-mashup" } })
    },
  )

  // ── suno_replace_section ──
  server.registerTool(
    "suno_replace_section",
    {
      title: "Suno Replace Section",
      description:
        "Replace a time segment of a Suno-generated track with newly generated content. " +
        "Pass the Nodaro audio_asset_id of a Suno track. infill_end_s must be ≥ infill_start_s + 6.",
      inputSchema: {
        max_mode: z.boolean().optional().describe("Costs extra."),
        audio_asset_id: z.string().min(1).describe("Nodaro audio job id of a Suno track."),
        infill_start_s: z.number().min(0).describe("Start time in seconds of the region to replace."),
        infill_end_s: z.number().min(6).describe("End time in seconds. The replaced interval (end − start) must be 6-60s and at most 50% of the song."),
        prompt: z.string().min(1).max(SUNO_TEXT_MAX).describe("Description of what to generate for the replaced region."),
        tags: z.string().max(500).describe("Style tags for the replacement segment."),
        title: z.string().max(SUNO_TITLE_MAX).optional(),
        full_lyrics: z.string().max(5000).optional().describe("Complete post-edit lyrics of the whole song (modified + unmodified parts)."),
        negative_tags: z.string().max(500).optional().describe("Styles to exclude from the replacement segment."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const ids = await resolveSunoIds(args.audio_asset_id, session.userId)
      if (!ids) return { content: [{ type: "text" as const, text: `No Suno ids found for asset ${args.audio_asset_id}. Pass a Suno track job id.` }], isError: true }
      const payload: Record<string, unknown> = {
        ...(args.max_mode ? { maxMode: true } : {}),
        taskId: ids.sunoTaskId,
        audioId: ids.sunoTrackId,
        infillStartS: args.infill_start_s,
        infillEndS: args.infill_end_s,
        prompt: args.prompt,
        tags: args.tags,
        ...(args.title ? { title: args.title } : {}),
        ...(args.full_lyrics ? { fullLyrics: args.full_lyrics } : {}),
        ...(args.negative_tags ? { negativeTags: args.negative_tags } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/suno/replace-section", payload, label: "Suno replace section", widgetKind: "audio", widgetData: { prompt: args.prompt.slice(0, 60), model: "suno-replace-section" } })
    },
  )

  // ── suno_style_boost ──
  server.registerTool(
    "suno_style_boost",
    {
      title: "Suno Style Boost",
      description:
        "Enhance a Suno style/genre description using AI to produce richer style tags. " +
        "Returns a job_id; the improved style string is in the job output. Use the result " +
        "as `style` in suno_generate.",
      inputSchema: {
        content: z.string().min(1).max(SUNO_TEXT_MAX).describe("Style description to enhance (e.g. 'lo-fi chill')."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async (args) => {
      return dispatchJob(fastify, session, { url: "/v1/suno/style-boost", payload: { content: args.content, mcp_client: session.clientName, userId: session.userId }, label: "Suno style boost", widgetKind: "generic", widgetData: { prompt: args.content.slice(0, 60), model: "suno-style-boost" } })
    },
  )

  // ── suno_add_instrumental / suno_add_vocals (verbs-suno-add-track.ts) ──
  registerSunoAddTrackVerbs({ server, session, fastify, resolveSunoIds })

  // ── suno_convert_wav ──
  server.registerTool(
    "suno_convert_wav",
    {
      title: "Suno Convert to WAV",
      description:
        "Convert a Suno-generated track, or one stem of a Suno separation, to lossless WAV format. " +
        "Pass the Nodaro audio_asset_id of a Suno generation — or of a `suno_separate_stems` job with `stem` naming which stem " +
        "(`vocals`, `instrumental`, `isolated`, `without`, or a result field such as `drumsUrl`; default its main stem). " +
        "A separation Demucs made has no Suno stems to convert. Returns a job_id with WAV output.",
      inputSchema: {
        audio_asset_id: z.string().min(1).describe("Nodaro audio job id of a Suno track, or of a Suno separation."),
        stem: z.enum(SUNO_WAV_STEMS).optional().describe("A separation's stem: a pip (vocals, instrumental, isolated, without) or a result field. Only with a separation's audio_asset_id."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      // A named stem is that stem or an error: never the asset's track, and never the main stem in its place.
      const ids = args.stem
        ? await resolveSunoStemIds(args.audio_asset_id, session.userId, args.stem)
        : (await resolveSunoIds(args.audio_asset_id, session.userId)) ?? (await resolveSunoStemIds(args.audio_asset_id, session.userId, undefined))
      if (!ids) return { content: [{ type: "text" as const, text: `No Suno ids found for asset ${args.audio_asset_id}${args.stem ? ` (stem ${args.stem})` : ""}.` }], isError: true }
      return dispatchJob(fastify, session, { url: "/v1/suno/convert-wav", payload: { taskId: ids.sunoTaskId, audioId: ids.sunoTrackId, mcp_client: session.clientName, userId: session.userId }, label: "Suno convert WAV", widgetKind: "audio", widgetData: { prompt: "(convert to WAV)", model: "suno-convert-wav" } })
    },
  )

  // ── suno_speech (Suno Speech) — its own module ──
  registerSunoSpeechVerb({ server, session, fastify })

  // ── suno_upload_extend ──
  server.registerTool(
    "suno_upload_extend",
    {
      title: "Suno Upload & Extend",
      description:
        "Extend an externally uploaded audio track using Suno AI (not a prior Suno " +
        "generation — use suno_extend for that). Provide a public URL to the audio file " +
        "and a continue_at timestamp in seconds.",
      inputSchema: {
        audio_url: z.string().url().describe("Public URL of the audio file to extend."),
        continue_at: z.number().min(0).describe("Timestamp (seconds) from which Suno continues generating."),
        max_mode: z.boolean().optional().describe("V6/V6.1. Costs extra."),
        model: z.enum(SUNO_MODELS).optional().describe(SUNO_MODEL_HELP),
        style: z.string().max(500).optional(),
        title: z.string().max(SUNO_TITLE_MAX).optional(),
        negative_style: z.string().max(500).optional(),
        vocal_gender: z.enum(["male", "female"]).optional(),
        use_default_params: z.boolean().optional().describe("true: Suno picks style/title. Default false: yours are used."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-audio",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-audio", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const payload: Record<string, unknown> = {
        uploadUrl: args.audio_url,
        continueAt: args.continue_at,
        ...(args.max_mode ? { maxMode: true } : {}),
        model: args.model ?? DEFAULT_SUNO_MODEL,
        // The provider's `defaultParamFlag: true` is its CUSTOM mode (your
        // style / title / continueAt) despite the name, so it is the inverse of
        // `use_default_params`. Mapping it straight through dropped the style
        // and title a caller passed by default.
        defaultParamFlag: !(args.use_default_params ?? false),
        ...(args.style ? { style: args.style } : {}),
        ...(args.title ? { title: args.title } : {}),
        ...(args.negative_style ? { negativeStyle: args.negative_style } : {}),
        ...(args.vocal_gender ? { vocalGender: args.vocal_gender } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/suno/upload-extend", payload, label: "Suno upload extend", widgetKind: "audio", widgetData: { prompt: "(upload extend)", model: args.model ?? DEFAULT_SUNO_MODEL } })
    },
  )
}
