import { DEFAULT_VOICE_CHANGER_MODEL } from "@nodaro/shared/models"
import { ELEVENLABS_BASE_URL, getElevenLabsHeaders, fetchAudioFromUrl } from "./client.js"
import { resolveDirectVoiceId } from "./direct-tts.js"
import { providerFetch, type EgressMeta } from "../egress.js"
import { readProviderBytes } from "../transport-error.js"
import { isVoiceNotFoundResponse, VoiceNotFoundError } from "./voice-not-found.js"

export interface VoiceChangerOptions {
  modelId?: string
  removeBackgroundNoise?: boolean
  stability?: number
  similarityBoost?: number
  /** Style exaggeration (0–1). Amplifies the source speaker's stylistic
   *  delivery; >0 adds latency and can reduce stability, so 0 is the default. */
  style?: number
  /** Boosts similarity to the target speaker at a small latency cost. */
  useSpeakerBoost?: boolean
  /** Deterministic STS seed (integer 0–4294967295). Same seed + same input +
   *  same settings ⇒ reproducible conversion. Sent as a form field when set. */
  seed?: number
}

export async function directVoiceChanger(
  audioBuffer: Buffer,
  voiceId: string,
  options?: VoiceChangerOptions,
  meta?: EgressMeta,
): Promise<Buffer> {
  const headers = getElevenLabsHeaders()

  // Same name→UUID resolution the direct-TTS path applies: the codebase (and
  // the public docs/CLI) pass premade voice NAMES ("Rachel", "Aria") around,
  // but /v1/speech-to-speech/{voice_id} 404s on anything that isn't a UUID.
  // Resolving here — the single choke point — covers every caller: the
  // voice-changer worker (audio + video modes), video-ai, and the plugin
  // toolkit's Voice Changer Pro recasts. UUIDs pass through unchanged.
  const targetVoiceId = resolveDirectVoiceId(voiceId)

  const formData = new FormData()
  const blob = new Blob([audioBuffer as BlobPart], { type: "audio/mpeg" })
  formData.append("audio", blob, "audio.mp3")
  // ElevenLabs recommends Multilingual v2 even for English source audio (it
  // often outperforms the English-only model) and it's required for
  // non-English audio, so it's the default when the caller omits modelId.
  formData.append("model_id", options?.modelId ?? DEFAULT_VOICE_CHANGER_MODEL)

  if (options?.removeBackgroundNoise) {
    formData.append("remove_background_noise", "true")
  }

  // Deterministic seed (top-level STS form field, not part of voice_settings).
  // `!= null` so a 0 seed is honored.
  if (options?.seed != null) {
    formData.append("seed", String(options.seed))
  }

  if (
    options?.stability != null ||
    options?.similarityBoost != null ||
    options?.style != null ||
    options?.useSpeakerBoost != null
  ) {
    const voiceSettings: Record<string, number | boolean> = {
      stability: options?.stability ?? 0.5,
      similarity_boost: options?.similarityBoost ?? 0.75,
    }
    // Only send style/speaker-boost when explicitly set, so default requests stay
    // byte-for-byte identical to before these levers existed.
    if (options?.style != null) voiceSettings.style = options.style
    if (options?.useSpeakerBoost != null) voiceSettings.use_speaker_boost = options.useSpeakerBoost
    formData.append("voice_settings", JSON.stringify(voiceSettings))
  }

  const response = await providerFetch(
    // Single-purpose funnel → default OUR key inside (core + VCP callers pass
    // no meta); a plugin that bills differently can still override via meta.
    { provider: "elevenlabs", operation: "voiceChanger", modelKey: meta?.modelKey ?? "elevenlabs-voice-changer", body: undefined, dimensions: meta?.dimensions ?? {} },
    `${ELEVENLABS_BASE_URL}/v1/speech-to-speech/${targetVoiceId}`,
    {
      method: "POST",
      headers: {
        ...headers,
        Accept: "audio/mpeg",
      },
      body: formData,
    },
  )

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Unknown error")
    // A target voice the provider does not have (most often a Voice Design
    // preview id, or a voice's display name): the one sentence every voice lane
    // answers with, final on this attempt. This is the single choke point, so
    // it covers the worker's audio and video modes and Voice Changer Pro.
    if (isVoiceNotFoundResponse(response.status, errorText)) throw new VoiceNotFoundError(voiceId)
    throw new Error(`ElevenLabs Voice Changer failed (${response.status}): ${errorText}`)
  }

  // A connection that drops while the audio arrives is typed by the egress (readProviderBytes):
  // the conversion was made and billed, so it is never sent again.
  return readProviderBytes(response)
}

export async function voiceChangerFromUrl(
  audioUrl: string,
  voiceId: string,
  options?: VoiceChangerOptions,
): Promise<Buffer> {
  const audioBuffer = await fetchAudioFromUrl(audioUrl)
  return directVoiceChanger(audioBuffer, voiceId, options)
}
