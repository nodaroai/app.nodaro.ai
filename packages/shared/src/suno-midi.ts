/** Simple generation must preserve the chosen model. The upstream service
 * silently switches unsupported versions when given a MIDI reference. */
export const SUNO_MIDI_MODELS = ["V6_1", "V6_1_WILD", "V6_WILD"] as const
export const SUNO_MIDI_MAX_BYTES = 256 * 1024
const HEADER = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6]

export function validSunoMidi(bytes: Uint8Array): boolean {
  return bytes.length >= 14 && bytes.length <= SUNO_MIDI_MAX_BYTES && HEADER.every((value, i) => bytes[i] === value)
}

export function sunoMidiProblem(input: { midiUrl?: unknown; model?: unknown; customMode?: unknown; maxMode?: unknown }): string | undefined {
  if (input.midiUrl === undefined || input.midiUrl === "") return undefined
  if (input.customMode || input.maxMode) return "MIDI requires Simple Mode with Max Mode off."
  if (!SUNO_MIDI_MODELS.some((model) => model === input.model)) return "For MIDI choose V6.1, V6.1 Wild or V6 Wild."
  if (typeof input.midiUrl === "string") {
    try {
      const url = new URL(input.midiUrl)
      if (url.protocol === "https:" && !url.username && !url.password && /\.midi?$/i.test(url.pathname)) return undefined
    } catch { /* show the same guidance for a malformed address */ }
  }
  return "Use an HTTPS link to one .mid or .midi file."
}
