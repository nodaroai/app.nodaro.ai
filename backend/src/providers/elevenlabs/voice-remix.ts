import { ELEVENLABS_BASE_URL, getElevenLabsHeaders } from "./client.js"
import { providerFetch, type EgressMeta } from "../egress.js"
import { readProviderJson } from "../transport-error.js"

export interface VoiceRemixOptions {
  outputFormat?: string
}

interface CreatePreviewsResponse {
  previews: Array<{
    audio_base_64: string
    generated_voice_id: string
    media_type: string
    duration_secs: number
  }>
}

export async function remixVoice(
  text: string,
  voiceDescription: string,
  options?: VoiceRemixOptions,
  meta?: EgressMeta,
): Promise<Buffer> {
  const headers = getElevenLabsHeaders()

  const body: Record<string, unknown> = {
    voice_description: voiceDescription,
    text,
  }
  if (options?.outputFormat) {
    body.output_format = options.outputFormat
  }

  const response = await providerFetch(
    // Single-purpose funnel → default OUR key inside (caller passes no meta).
    { provider: "elevenlabs", operation: "voiceRemix", modelKey: meta?.modelKey ?? "elevenlabs-voice-remix", body, dimensions: meta?.dimensions ?? {} },
    `${ELEVENLABS_BASE_URL}/v1/text-to-voice/create-previews`,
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
    throw new Error(`ElevenLabs Voice Remix failed (${response.status}): ${errorText}`)
  }

  // A connection that drops while the answer arrives is typed by the egress (readProviderJson):
  // a send that started paid work is never sent again.
  const result = await readProviderJson<CreatePreviewsResponse>(response)

  if (!result.previews || result.previews.length === 0) {
    throw new Error("ElevenLabs Voice Remix returned no previews")
  }

  const audioBase64 = result.previews[0].audio_base_64
  return Buffer.from(audioBase64, "base64")
}
