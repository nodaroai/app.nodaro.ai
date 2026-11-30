import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/config.js", () => ({
  config: { KIE_API_KEY: "test-key", NODE_ENV: "test" },
}))

import { createUpstreamFailureError } from "../../providers/kie/client.js"
import { RoutedContentRefusalError } from "../routed-content-refusal.js"
import { audioRefusedOf, errorHintFor, safetyBlockOf } from "../safety-block.js"

/**
 * A routed run's content refusal names the audio on exactly the words the default route does (decided 2026-11-30):
 * "generated audio", "output audio" or the supplier's `OutputAudioSensitiveContentDetected`; a picture, the video or an
 * input refused never does. One test (`blamesGeneratedAudio`), so the two routes cannot drift.
 */
const AUDIO = [
  "The request failed because the output audio may be related to copyright restrictions.",
  "copyright_violation: OutputAudioSensitiveContentDetected.PolicyViolation: The request failed because the output audio may be related to copyright restrictions.",
  "OutputAudioSensitiveContentDetected",
  "The generated audio may involve copyright restrictions",
]
const NOT_AUDIO = [
  "The request failed because the output video may be related to copyright restrictions.",
  "The output image may contain protected or restricted IP content.",
  "The request failed because the input image may be related to copyright restrictions.",
  "Input video may be related to copyright restrictions. Please try a different video.",
  "The request failed because the input audio may be related to copyright restrictions.",
  "InputAudioSensitiveContentDetected.PolicyViolation: the input audio may be related to copyright restrictions.",
  "content refused",
]

describe("RoutedContentRefusalError: the audio named", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("on each wording that blames the take's sound, and the hint says so", () => {
    for (const words of AUDIO) {
      const err = new RoutedContentRefusalError(words)
      expect(err.audioRefused, words).toBe(true)
      expect(audioRefusedOf(err), words).toBe(true)
      const block = safetyBlockOf(err, "seedance-2-5")
      expect(block, words).not.toBeNull()
      expect(errorHintFor(block!, false, { inputVideoRefused: err.inputVideoRefused, inputImageRefused: err.inputImageRefused, promptRefused: err.promptRefused, audioRefused: err.audioRefused }).subject, words).toBe("audio")
    }
  })

  it("never on a picture, the video or an input refused", () => {
    for (const words of NOT_AUDIO) {
      expect(new RoutedContentRefusalError(words).audioRefused, words).toBe(false)
    }
    // An input named wins the hint over the audio, as on the default route.
    const both = new RoutedContentRefusalError("The input image may be related to copyright restrictions, and the output audio too.")
    expect(both.inputImageRefused).toBe(true)
    expect(errorHintFor(safetyBlockOf(both, "seedance-2-5")!, false, { inputImageRefused: both.inputImageRefused, audioRefused: both.audioRefused }).subject).toBe("input_image")
  })

  it("agrees with the default route on every wording, for the audio and the prompt alike", () => {
    for (const words of [...AUDIO, ...NOT_AUDIO, "The prompt may involve copyright restrictions", "Your prompts were flagged"]) {
      const routed = new RoutedContentRefusalError(words)
      const direct = createUpstreamFailureError(`task failed: [400] ${words}`, "Generation", { contentPolicy: true })
      expect(routed.audioRefused, words).toBe(direct.audioRefused)
      expect(routed.promptRefused, words).toBe(direct.promptRefused)
    }
  })
})
