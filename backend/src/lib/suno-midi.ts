import { SUNO_MIDI_MAX_BYTES, validSunoMidi, sunoMidiProblem } from "@nodaro/shared/models"
import { linkImportRefusal } from "./link-imports.js"
import { safeFetchBytes } from "./safe-fetch-bytes.js"

/** Check the bytes even for links supplied by an API caller or a mapped field.
 * The route and workflow both await this before reserving credits. */
export async function midiRefusal(input: Record<string, unknown>): Promise<string | undefined> {
  const { midiUrl } = input
  const problem = sunoMidiProblem(input)
  if (problem || typeof midiUrl !== "string" || !midiUrl) return problem
  const denied = linkImportRefusal(midiUrl)
  if (denied) return denied.message
  try {
    if (validSunoMidi(await safeFetchBytes(midiUrl, SUNO_MIDI_MAX_BYTES))) return undefined
  } catch { /* Do not echo private URLs or download errors. */ }
  return "Use a readable .mid or .midi file up to 256 KB with a standard MIDI header."
}
