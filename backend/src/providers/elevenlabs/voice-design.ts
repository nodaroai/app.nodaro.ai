import { ELEVENLABS_BASE_URL, getElevenLabsHeaders } from "./client.js"
import { DEFAULT_VOICE_DESIGN_MODEL } from "@nodaro/shared/models"
import { providerFetch, type EgressMeta } from "../egress.js"
import { readProviderJson } from "../transport-error.js"

export interface VoiceDesignOptions {
  model?: string
  loudness?: number
  guidanceScale?: number
  seed?: number
  quality?: number
  shouldEnhance?: boolean
}

interface DesignResponse {
  previews: Array<{
    audio_base_64: string
    generated_voice_id: string
    media_type: string
    duration_secs: number
  }>
}

export async function designVoice(
  text: string,
  voiceDescription: string,
  options?: VoiceDesignOptions,
  meta?: EgressMeta,
): Promise<{ audioBuffer: Buffer; generatedVoiceId: string }> {
  const headers = getElevenLabsHeaders()

  const body: Record<string, unknown> = {
    voice_description: voiceDescription,
    text,
  }
  // eleven_ttv_v3 is ElevenLabs' newest text-to-voice model (all languages);
  // default in-handler when the caller omits it, same as the route above.
  body.model_id = options?.model ?? DEFAULT_VOICE_DESIGN_MODEL
  if (options?.loudness != null) body.loudness = options.loudness
  if (options?.guidanceScale != null) body.guidance_scale = options.guidanceScale
  if (options?.seed != null) body.seed = options.seed
  if (options?.quality != null) body.quality = options.quality
  if (options?.shouldEnhance != null) body.should_enhance = options.shouldEnhance

  const response = await providerFetch(
    // Single-purpose funnel → default OUR key inside (caller passes no meta).
    { provider: "elevenlabs", operation: "voiceDesign", modelKey: meta?.modelKey ?? "elevenlabs-voice-design", body, dimensions: meta?.dimensions ?? {} },
    `${ELEVENLABS_BASE_URL}/v1/text-to-voice/design`,
    {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  )

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Unknown error")
    throw new Error(`ElevenLabs Voice Design failed (${response.status}): ${errorText}`)
  }

  // A connection that drops while the answer arrives is typed by the egress (readProviderJson):
  // a send that started paid work is never sent again.
  const result = await readProviderJson<DesignResponse>(response)

  if (!result.previews || result.previews.length === 0) {
    throw new Error("ElevenLabs Voice Design returned no previews")
  }

  const preview = result.previews[0]
  return {
    audioBuffer: Buffer.from(preview.audio_base_64, "base64"),
    generatedVoiceId: preview.generated_voice_id,
  }
}
