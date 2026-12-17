import { describe, expect, it } from "vitest"
import { SUNO_MIDI_MAX_BYTES, validSunoMidi } from "@nodaro/shared/models"
import { getExtensionFromMime, validateFile } from "../../../utils/file-validation.js"
import { sunoMidiInput } from "../suno-market.js"

const midiUrl = "https://cdn.example.com/music.midi"
const good = Buffer.from("4d546864000000060000000100604d54726b0000000400ff2f00", "hex")

describe("MIDI references", () => {
  it("requires a complete MIDI header and enforces the byte cap", () => {
    expect(validSunoMidi(good)).toBe(true)
    expect(validSunoMidi(good.subarray(0, 8))).toBe(false)
    expect(validSunoMidi(Buffer.concat([good, Buffer.alloc(SUNO_MIDI_MAX_BYTES)]))).toBe(false)
    expect(validSunoMidi(Buffer.alloc(32))).toBe(false)
  })
  it.each(["audio/midi", "audio/x-midi", "application/octet-stream"])("stores %s as data with a MIDI extension", (mime) => {
    const validation = validateFile(mime, good.length, "song.midi")
    expect(validation).toMatchObject({ valid: true, mimeType: "audio/midi", category: "data" })
    expect(getExtensionFromMime("audio/midi")).toBe("mid")
    expect(validateFile(mime, SUNO_MIDI_MAX_BYTES + 1, "song.mid").valid).toBe(false)
  })
  it("sends the exact Simple Mode body without custom controls", () => {
    const run = { midiUrl, model: "V6_1", instrumental: true, prompt: "Piano" }
    expect(sunoMidiInput(run)).toEqual({
      model: "V6_1", custom_mode: false, instrumental: true, prompt: "Piano", midi_urls: [midiUrl],
    })
    expect(() => sunoMidiInput({ ...run, model: "V6" })).toThrow(/V6.1/)
    expect(() => sunoMidiInput({ ...run, maxMode: true })).toThrow(/Simple/)
  })
})
