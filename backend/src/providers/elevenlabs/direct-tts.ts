import { config } from "../../lib/config.js"
import { requireProviderKey } from "../provider-keys.js"
import { providerFetch, type EgressMeta } from "../egress.js"
import { providerDeadline, readProviderBytes, readProviderJsonOrUndefined } from "../transport-error.js"
import { ELEVENLABS_BASE_URL } from "./client.js"
import { defaultAllowedVoiceId } from "../../lib/voice-policy.js"
import { FALLBACK_VOICES, PREMADE_VOICE_IDS } from "../../lib/premade-voices.js"
import { languageCodeForModel } from "./language-code.js"
import { ttsWireModel, ttsModelKey } from "./tts-models.js"
import { normalizeTtsVoiceSettings } from "./voice-settings.js"
import { normalizeTtsNeighbourText } from "./neighbour-text.js"
import { getTtsCapabilities, ttsSupportsTimestamps } from "@nodaro/shared/model-catalog"
import { TTS_OUTPUT_FORMAT_FILES, type TtsOutputFormat } from "@nodaro/shared/models"
import type { Transcript } from "@nodaro/shared/edl"
import { transcriptFromSpeechTimestamps } from "./alignment-transcript.js"
import { isVoiceNotFoundResponse, VoiceNotFoundError } from "./voice-not-found.js"

// The premade name → voice_id map lives with the premade catalog
// (lib/premade-voices.ts `PREMADE_VOICE_IDS`).

/**
 * Resolve a voice name → ElevenLabs UUID. UUIDs pass through unchanged.
 *
 * No voice (undefined or empty) is the policy's default voice, the first
 * allowed-gender premade voice under a voice lock (B4c) and Rachel without one.
 * The lock judges every NAMED voice and leaves an unnamed one to this default,
 * so it must be the policy's: every funnel resolves here (text-to-speech,
 * dialogue lines, the voice changer's target), and a Voice Changer node with no
 * target voice used to speak in Rachel's on a deployment locked to male voices.
 */
export function resolveDirectVoiceId(voice: string | undefined): string {
  if (!voice) {
    const name = defaultAllowedVoiceId(FALLBACK_VOICES, "Rachel")
    return PREMADE_VOICE_IDS[name] ?? name
  }
  return PREMADE_VOICE_IDS[voice] ?? voice
}

/** Set of all known-good premade UUIDs. Used to distinguish a known
 *  premade pass-through from an unknown UUID we shouldn't trust. */
const KNOWN_PREMADE_UUIDS = new Set(Object.values(PREMADE_VOICE_IDS))

/**
 * True when the identifier is one of the 21 premade voice names or their
 * UUIDs. Lets callers (e.g. the community snapshot adapter) classify legacy
 * voice records that predate `voiceType` without keeping a second voice list.
 */
export function isKnownPremadeVoiceRef(voice: string): boolean {
  return PREMADE_VOICE_IDS[voice] !== undefined || KNOWN_PREMADE_UUIDS.has(voice)
}

/** Heuristic: ElevenLabs UUIDs are 20 alphanumeric chars. Anything
 *  matching the shape but NOT in our known list is either a custom
 *  voice (might be valid) or LLM hallucination (definitely invalid).
 *  We pass it through but the caller should fall back if it 404s. */
function looksLikeUuid(s: string): boolean {
  return /^[A-Za-z0-9]{20}$/.test(s)
}

/** Strip [audio tags] from text — v2 models speak them as literal text. Lives in
 *  audio-tags.ts (dependency-free) so the credit counter can read it; re-exported
 *  here for the worker's existing import. */
export { stripAudioTags } from "./audio-tags.js"

export interface DirectTTSOptions {
  stability?: number
  similarityBoost?: number
  style?: number
  speed?: number
  languageCode?: string
  /**
   * What is spoken just BEFORE / just AFTER this clip in the finished piece (the neighbouring
   * clips' lines) — context for one continuous intonation across clips produced separately.
   * Sent as `previous_text` / `next_text` ONLY to a model whose sheet says it conditions on
   * them (`tts.stitching`); the others reject the fields, so for them nothing is sent. Trimmed
   * to TTS_NEIGHBOUR_TEXT_MAX_CHARS at this exit (neighbour-text.ts); garbage is absent.
   */
  previousText?: string
  nextText?: string
  /**
   * The file to ask the vendor for (`TTS_OUTPUT_FORMATS`), sent as the request's
   * `output_format`. Absent ⇒ the field is not sent and the vendor's default MP3
   * comes back, exactly as before the option existed.
   */
  outputFormat?: TtsOutputFormat
  /**
   * Retry with the default premade voice (Rachel) when ElevenLabs reports
   * voice_not_found for an id-shaped voice. ONLY for an internal pipeline
   * whose voice an LLM picked (the film pipeline's speech, a voiced video),
   * where the id may be hallucinated and one bad line would fail the whole
   * run. A REQUEST never sets it, a person's or an agent's (decided
   * 2026-12-01): there the voice was named on purpose and must fail loudly —
   * silently substituting a different voice is how "the voice sounds wrong"
   * bugs hide.
   */
  allowDefaultVoiceFallback?: boolean
  /**
   * What the caller said the voice is. A `library` or `custom` voice is a
   * deliberate pick, never a guess, so it is never replaced by the default
   * voice even where the fallback above is on. Absent or `premade` keeps it.
   */
  voiceType?: "premade" | "custom" | "library"
}

// ---------------------------------------------------------------------------
// Stored voice settings (preview fidelity)
// ---------------------------------------------------------------------------
// When the caller doesn't override any slider we OMIT voice_settings so
// ElevenLabs applies the voice's own stored/tuned settings — the ones its
// Voice Library preview was rendered with (confirmed API semantics: settings
// in the request "override stored settings for the given voice ... applied
// only on the given request"). When the caller overrides only SOME sliders we
// merge them over the stored settings; otherwise one tweaked slider would
// silently reset the rest (incl. use_speaker_boost) to generic defaults and
// the output drifts audibly from the preview.

interface StoredVoiceSettings {
  stability?: number
  similarity_boost?: number
  style?: number
  speed?: number
  use_speaker_boost?: boolean
}

const SETTINGS_CACHE_TTL_MS = 5 * 60 * 1000
const SETTINGS_CACHE_MAX = 500
const storedSettingsCache = new Map<string, { value: StoredVoiceSettings | null; expiresAt: number }>()

// Metadata GET — short bound, it's just a fidelity lookup (never worth hanging a worker for).
const VOICE_SETTINGS_TIMEOUT_MS = 15_000
// Generous bound: 40,000-char turbo narrations legitimately take minutes to synthesize.
// Too-short would be worse than none — better to let real long-form jobs finish than to
// abort them prematurely. Still finite so a hung connection can't idle a worker slot
// until undici's ~300s implicit bound (this IS that bound, made explicit and attributable).
const TTS_GENERATION_TIMEOUT_MS = 300_000

async function fetchStoredVoiceSettings(voiceId: string, apiKey: string): Promise<StoredVoiceSettings | null> {
  const cached = storedSettingsCache.get(voiceId)
  if (cached && Date.now() < cached.expiresAt) return cached.value
  let value: StoredVoiceSettings | null = null
  const deadline = providerDeadline(VOICE_SETTINGS_TIMEOUT_MS)
  try {
    const res = await providerFetch(
      { provider: "elevenlabs", operation: "tts.voiceSettings", modelKey: null, body: undefined, dimensions: {} },
      `${ELEVENLABS_BASE_URL}/v1/voices/${voiceId}/settings`,
      {
        headers: { "xi-api-key": apiKey },
        signal: deadline.signal,
      },
    )
    if (res.ok) value = (await res.json()) as StoredVoiceSettings
  } catch {
    // Network failure OR timeout → fall back to API defaults below; never fail the job
    // over a fidelity lookup.
  } finally {
    deadline.clear()
  }
  if (storedSettingsCache.size >= SETTINGS_CACHE_MAX) storedSettingsCache.clear()
  storedSettingsCache.set(voiceId, { value, expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS })
  return value
}

/** What a timed render hands back: the MP3 bytes and, when the model returns timings, their transcript (words only). */
export interface SpeechResult {
  audio: Buffer
  transcript?: Transcript
}

/**
 * The one request builder behind both exports. `wantTimestamps` asks for the
 * `/with-timestamps` form; the model's sheet decides whether it is honoured.
 */
async function renderElevenLabsTTS(
  text: string,
  voiceId: string,
  provider: string | undefined,
  options: DirectTTSOptions | undefined,
  meta: EgressMeta | undefined,
  wantTimestamps: boolean,
): Promise<SpeechResult> {
  const apiKey = config.ELEVENLABS_API_KEY
  if (!apiKey) {
    requireProviderKey(apiKey, "ELEVENLABS_API_KEY")
  }

  const capabilities = getTtsCapabilities(provider)
  const levers = capabilities.levers
  const resolvedVoiceId = resolveDirectVoiceId(voiceId)
  // The sheet gates the endpoint: a caller may ASK for timings on any model,
  // but only a model that returns them posts /with-timestamps — the others
  // stay byte-identical (plain URL, Accept: audio/mpeg, same body).
  const withTimestamps = wantTimestamps && ttsSupportsTimestamps(provider)
  // The file asked for: only an explicit choice reaches the wire (`?output_format=`). Without one the
  // request is byte-identical to before the option existed and the vendor's default MP3 comes back.
  const outputFormat = options?.outputFormat
  const outputFormatQuery = outputFormat ? `?output_format=${encodeURIComponent(outputFormat)}` : ""
  const acceptMime = outputFormat ? TTS_OUTPUT_FORMAT_FILES[outputFormat].mime : "audio/mpeg"

  const body: Record<string, unknown> = {
    text,
    model_id: ttsWireModel(provider),
  }
  // Single funnel: 639-3 -> 639-1 (Scribe answers in 639-3, this API wants
  // 639-1) and omission on models that reject the field. See language-code.ts.
  const languageCode = languageCodeForModel(provider, options?.languageCode)
  if (languageCode) {
    body.language_code = languageCode
  }

  // The four sliders arrive from every lane exactly as their enqueuer wrote them
  // (only the REST route validates): a numeric string becomes its number, an
  // out-of-range one is clamped, anything else is absent — so garbage never
  // counts as an explicit setting nor reaches the wire. See voice-settings.ts.
  const settings = normalizeTtsVoiceSettings(options)
  const hasExplicitSettings =
    settings.stability != null || settings.similarityBoost != null ||
    settings.style != null || settings.speed != null

  // No explicit sliders → omit voice_settings entirely so ElevenLabs applies
  // the voice's stored/tuned settings (preview fidelity). With sliders, merge
  // them over the stored settings (API-default fallbacks when unavailable).
  if (hasExplicitSettings) {
    const stored = await fetchStoredVoiceSettings(resolvedVoiceId, apiKey)
    // Only the levers the model honours (`MODEL_CATALOG[id].tts.levers`) are
    // sent: v3 takes stability alone, the v2 families all five. A lever the
    // model ignores is never put on the wire.
    const voiceSettings: Record<string, number | boolean> = {}
    if (levers.includes("stability")) {
      voiceSettings.stability = settings.stability ?? stored?.stability ?? 0.5
    }
    if (levers.includes("similarity")) {
      voiceSettings.similarity_boost = settings.similarityBoost ?? stored?.similarity_boost ?? 0.75
    }
    if (levers.includes("style")) {
      voiceSettings.style = settings.style ?? stored?.style ?? 0
    }
    if (levers.includes("speakerBoost")) {
      voiceSettings.use_speaker_boost = stored?.use_speaker_boost ?? true
    }
    if (levers.includes("speed")) {
      const speed = settings.speed ?? stored?.speed
      if (speed != null) voiceSettings.speed = speed
    }
    body.voice_settings = voiceSettings
  }

  // Neighbouring text for continuity across separately produced clips — appended LAST, so a
  // request without it is byte-identical to before. Only a model whose sheet conditions on it
  // gets the fields: a model that does not (eleven_v3) rejects the request with a 400, which
  // would fail a paid job. The sheet, never a model-id comparison, decides.
  if (capabilities.stitching) {
    const neighbours = normalizeTtsNeighbourText(options)
    if (neighbours.previousText !== undefined) body.previous_text = neighbours.previousText
    if (neighbours.nextText !== undefined) body.next_text = neighbours.nextText
  }

  async function attempt(vid: string): Promise<Response> {
    // Hard timeout so a stalled connection can never idle a worker slot until undici's
    // ~300s implicit bound — this makes that bound explicit and attributable. Generous
    // because 40k-char turbo narrations legitimately take minutes to synthesize.
    const deadline = providerDeadline(TTS_GENERATION_TIMEOUT_MS)
    try {
      return await providerFetch(
        {
          provider: "elevenlabs",
          operation: "tts",
          // Single-purpose funnel → default OUR key inside (production callers
          // pass no meta); names the model `ttsWireModel` actually sends.
          modelKey: meta?.modelKey ?? ttsModelKey(provider),
          body,
          dimensions: meta?.dimensions ?? {},
        },
        `${ELEVENLABS_BASE_URL}/v1/text-to-speech/${vid}${withTimestamps ? "/with-timestamps" : ""}${outputFormatQuery}`,
        {
          method: "POST",
          headers: {
            "xi-api-key": apiKey,
            "Content-Type": "application/json",
            Accept: withTimestamps ? "application/json" : acceptMime,
          },
          body: JSON.stringify(body),
          signal: deadline.signal,
        },
      )
    } catch (err) {
      if (deadline.timedOut()) {
        // The egress's failure stays the cause: a timed-out send may have
        // reached the provider, and its mark ends the job rather than send it again.
        throw new Error(`ElevenLabs TTS timed out after ${TTS_GENERATION_TIMEOUT_MS / 1000}s`, { cause: err })
      }
      throw err
    } finally {
      deadline.clear()
    }
  }

  let response = await attempt(resolvedVoiceId)

  // A voice the provider does not have. An internal pipeline whose voice an LLM
  // picked (the only callers that opt in) retries once with the policy's
  // default voice when the id is merely id-shaped: there the id may be
  // hallucinated and a whole film would otherwise fail on one line. Everywhere
  // else, a person's own request and an agent's alike, the voice was named on
  // purpose, so it fails with the sentence every voice lane answers with
  // (voice-not-found.ts): silently speaking in a different voice is how "the
  // voice sounds wrong" bugs hide.
  if (!response.ok) {
    const errPreview = await response.clone().text().catch(() => "")
    if (isVoiceNotFoundResponse(response.status, errPreview)) {
      const pickedOnPurpose = options?.voiceType === "library" || options?.voiceType === "custom"
      const mayBeInvented = response.status === 404 && looksLikeUuid(resolvedVoiceId) && !KNOWN_PREMADE_UUIDS.has(resolvedVoiceId)
      if (!options?.allowDefaultVoiceFallback || pickedOnPurpose || !mayBeInvented) {
        throw new VoiceNotFoundError(voiceId)
      }
      // B4c: the default fallback is policy-owned — the first allowed-gender
      // premade voice (Rachel when unrestricted). Resolve its name → id for
      // the direct API. Byte-identical to the old Rachel fallback when
      // voice.allowedGenders is [].
      const fallbackId = resolveDirectVoiceId(defaultAllowedVoiceId(FALLBACK_VOICES, "Rachel"))
      // eslint-disable-next-line no-console
      console.warn(
        `[elevenlabs] voice_not_found for "${resolvedVoiceId}" (likely ` +
          `LLM hallucination); falling back to the policy default voice`,
      )
      response = await attempt(fallbackId)
    }
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Unknown error")
    throw new Error(`ElevenLabs TTS failed (${response.status}): ${errorText}`)
  }

  if (!withTimestamps) {
    // A connection that drops while the audio arrives is typed by the egress
    // (readProviderBytes): the speech was made and billed, so it is never sent again.
    return { audio: await readProviderBytes(response) }
  }

  // JSON branch: the audio must be there — a body without it delivered nothing,
  // so fail HERE, before any upload. The timings are best-effort: a shape the
  // builder cannot read leaves `transcript` absent and the audio still ships.
  // A malformed body reads as none; a dropped connection is typed (readProviderJsonOrUndefined).
  const json = await readProviderJsonOrUndefined<{ audio_base64?: unknown; alignment?: unknown }>(response)
  if (!json || typeof json.audio_base64 !== "string" || json.audio_base64.length === 0) {
    throw new Error("ElevenLabs TTS (with-timestamps) returned no audio")
  }
  const audio = Buffer.from(json.audio_base64, "base64")
  // A string that is not base64 decodes to zero bytes without throwing — that is no audio either.
  if (audio.length === 0) throw new Error("ElevenLabs TTS (with-timestamps) returned no audio")
  const transcript = transcriptFromSpeechTimestamps(json.alignment, { language: languageCode })
  if (!transcript) {
    // eslint-disable-next-line no-console
    console.warn("[elevenlabs] tts with-timestamps: alignment unreadable; delivering audio without timings")
  }
  return transcript ? { audio, transcript } : { audio }
}

/** Speech bytes — today's funnel, byte-identical for every caller. */
export async function directElevenLabsTTS(
  text: string,
  voiceId: string,
  provider?: string,
  options?: DirectTTSOptions,
  meta?: EgressMeta,
): Promise<Buffer> {
  return (await renderElevenLabsTTS(text, voiceId, provider, options, meta, false)).audio
}

/**
 * Speech bytes plus per-word timings when the model's sheet says it returns
 * them (otherwise exactly {@link directElevenLabsTTS}'s request, with no transcript).
 */
export async function directElevenLabsTTSWithTimestamps(
  text: string,
  voiceId: string,
  provider?: string,
  options?: DirectTTSOptions,
  meta?: EgressMeta,
): Promise<SpeechResult> {
  return renderElevenLabsTTS(text, voiceId, provider, options, meta, true)
}
