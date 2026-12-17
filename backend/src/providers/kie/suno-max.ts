import { SUNO_MIDI_MODELS } from "@nodaro/shared/models"
import { KIE_MUSIC_MODELS } from "./models.js"
import { sunoMaxCreditId } from "@nodaro/shared/credits"

/** Per request, including both takes. Mashup adds any transcription separately. */
export function sunoMaxCostUsd(operation: string | null, maxMode: unknown): number | undefined {
  if (!operation || sunoMaxCreditId(operation, maxMode) === operation) return undefined
  return operation === "suno-replace-section" ? 0.05 : 0.12
}

/** One supplier charge covers both generated takes, including on recovery. */
export function sunoRequestCostUsd(operation: string | null, maxMode: unknown, model: unknown, midiUrl?: unknown): number | undefined {
  const max = sunoMaxCostUsd(operation, maxMode)
  if (max !== undefined || operation !== "suno-generate") return max
  if (typeof model !== "string") return undefined
  const midi = !!midiUrl && SUNO_MIDI_MODELS.some(version => version === model)
  if (!midi && model !== "V6_1" && model !== "V6_1_WILD") return undefined
  return KIE_MUSIC_MODELS["suno-" + model.toLowerCase()]?.cost
}
