import { SUNO_MIDI_MAX_BYTES, validSunoMidi, sunoMidiProblem } from "@nodaro/shared/models"
import { applyPromptPolicies } from "./prompt-policy.js"
import { linkImportRefusal } from "./link-imports.js"
import { safeFetchBytes } from "./safe-fetch-bytes.js"

export const MIDI_VOCAL_REFUSAL = "MIDI cannot enforce this deployment's voice settings. Choose Instrumental or remove the MIDI reference."

/** Simple Mode has no vocal-gender parameter. Ask without a user preference
 * so that only a restriction imposed by the deployment can block vocals. */
export function midiVocalRefusal(input: Record<string, unknown>): string | undefined {
  if (!input.midiUrl || input.instrumental === true) return undefined
  const policy = applyPromptPolicies({
    prompt: typeof input.prompt === "string" ? input.prompt : "",
    negativePrompt: typeof input.negativeStyle === "string" ? input.negativeStyle : "",
    kind: "audio",
  })
  return policy.vocalGender ? MIDI_VOCAL_REFUSAL : undefined
}

/** Check the bytes even for links supplied by an API caller or a mapped field.
 * The route and workflow both await this before reserving credits. */
export async function midiRefusal(input: Record<string, unknown>): Promise<string | undefined> {
  const { midiUrl } = input
  const problem = sunoMidiProblem(input)
  if (problem || typeof midiUrl !== "string" || !midiUrl) return problem
  const vocals = midiVocalRefusal(input)
  if (vocals) return vocals
  const denied = linkImportRefusal(midiUrl)
  if (denied) return denied.message
  try {
    if (validSunoMidi(await safeFetchBytes(midiUrl, SUNO_MIDI_MAX_BYTES))) return undefined
  } catch { /* Do not echo private URLs or download errors. */ }
  return "Use a readable .mid or .midi file up to 256 KB with a standard MIDI header."
}
