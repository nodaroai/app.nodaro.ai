import { describe, it, expect } from "vitest"
import { createUpstreamFailureError, KieError } from "../../providers/kie/client.js"
import {
  audioRefusedOf,
  promptRefusedOf,
  safetyBlockOf,
  isFinalAttemptFor,
  errorHintFor,
  inputRefusedHint,
  inputVideoRefusedOf,
  inputImageRefusedOf,
  sentVideoInput,
  refusalHintFor,
  jobModelIdOf,
  safetyBlockMessage,
  sentAudioInput,
  fallbackLabelOf,
  hasUserSafeMessage,
  type SafetyBlock,
} from "../safety-block.js"

function kieError(contentPolicyClass: "copyright" | "likeness" | "safety", message = "blocked"): KieError {
  return new KieError(message, "internal detail", "test-context", true, true, contentPolicyClass)
}

function duckTypedError(contentPolicyClass: "copyright" | "likeness" | "safety"): Error {
  return Object.assign(new Error("blocked"), { contentPolicyClass })
}

describe("safetyBlockOf", () => {
  it("classifies a safety block on a flagged model with the catalog's maxAttempts + fallback", () => {
    expect(safetyBlockOf(kieError("safety"), "gpt-image-2")).toEqual({
      class: "safety",
      maxAttempts: 2,
      fallback: "nano-banana-pro",
    })
  })

  it("classifies a safety block on an unflagged model with a single attempt and no fallback", () => {
    expect(safetyBlockOf(kieError("safety"), "nano-banana-pro")).toEqual({
      class: "safety",
      maxAttempts: 1,
    })
  })

  it("classifies copyright with a single attempt and no fallback, regardless of the model's safety policy", () => {
    expect(safetyBlockOf(kieError("copyright"), "gpt-image-2")).toEqual({
      class: "copyright",
      maxAttempts: 1,
    })
  })

  it("classifies likeness with a single attempt and no fallback", () => {
    expect(safetyBlockOf(kieError("likeness"), "gpt-image-2")).toEqual({
      class: "likeness",
      maxAttempts: 1,
    })
  })

  it("returns null for a plain Error", () => {
    expect(safetyBlockOf(new Error("boom"), "gpt-image-2")).toBeNull()
  })

  it("returns null for a non-Error value", () => {
    expect(safetyBlockOf("boom", "gpt-image-2")).toBeNull()
    expect(safetyBlockOf(null, "gpt-image-2")).toBeNull()
    expect(safetyBlockOf(undefined, "gpt-image-2")).toBeNull()
  })

  it("recognises the plugin-toolkit duck-type (an Error carrying contentPolicyClass, not a KieError instance)", () => {
    expect(safetyBlockOf(duckTypedError("safety"), "gpt-image-2")).toEqual({
      class: "safety",
      maxAttempts: 2,
      fallback: "nano-banana-pro",
    })
  })

  it("treats a missing/null modelId as an unrecognized model (single attempt)", () => {
    expect(safetyBlockOf(kieError("safety"), null)).toEqual({ class: "safety", maxAttempts: 1 })
    expect(safetyBlockOf(kieError("safety"), undefined)).toEqual({ class: "safety", maxAttempts: 1 })
  })
})

describe("isFinalAttemptFor", () => {
  const twoAttemptBlock: SafetyBlock = { class: "safety", maxAttempts: 2, fallback: "nano-banana-pro" }
  const oneAttemptBlock: SafetyBlock = { class: "copyright", maxAttempts: 1 }

  it("is not final on the first attempt of a two-attempt policy", () => {
    expect(isFinalAttemptFor({ attemptsMade: 0 }, twoAttemptBlock)).toBe(false)
  })

  it("is final on the second attempt of a two-attempt policy", () => {
    expect(isFinalAttemptFor({ attemptsMade: 1 }, twoAttemptBlock)).toBe(true)
  })

  it("is final immediately for a one-attempt policy", () => {
    expect(isFinalAttemptFor({ attemptsMade: 0 }, oneAttemptBlock)).toBe(true)
  })
})

describe("errorHintFor", () => {
  it("includes suggestedProvider when the block carries a fallback", () => {
    const block: SafetyBlock = { class: "safety", maxAttempts: 2, fallback: "nano-banana-pro" }
    expect(errorHintFor(block, true)).toEqual({
      kind: "safety-block",
      class: "safety",
      retried: true,
      suggestedProvider: "nano-banana-pro",
    })
  })

  it("omits suggestedProvider when the block carries no fallback", () => {
    const block: SafetyBlock = { class: "copyright", maxAttempts: 1 }
    expect(errorHintFor(block, false)).toEqual({
      kind: "safety-block",
      class: "copyright",
      retried: false,
    })
    expect(errorHintFor(block, false)).not.toHaveProperty("suggestedProvider")
  })
})

describe("errorHintFor — input-video refusal", () => {
  const copyright: SafetyBlock = { class: "copyright", maxAttempts: 1 }

  it("marks the subject when the provider refused the input video", () => {
    expect(errorHintFor(copyright, false, { inputVideoRefused: true })).toEqual({
      kind: "safety-block",
      class: "copyright",
      retried: false,
      subject: "input_video",
    })
  })

  it("leaves today's hint untouched otherwise", () => {
    expect(errorHintFor(copyright, false, { inputVideoRefused: false })).toEqual({
      kind: "safety-block",
      class: "copyright",
      retried: false,
    })
    expect(errorHintFor(copyright, false, {})).not.toHaveProperty("subject")
  })
})

describe("inputRefusedHint", () => {
  it("is the input-refused arm for the input video", () => {
    expect(inputRefusedHint()).toEqual({ kind: "input-refused", subject: "input_video" })
  })
})

describe("inputVideoRefusedOf", () => {
  it("reads the flag off a KieError", () => {
    const err = new KieError("m", "d", "c", true, false, null, true)
    expect(inputVideoRefusedOf(err)).toBe(true)
    expect(inputVideoRefusedOf(new KieError("m", "d", "c", true))).toBe(false)
  })

  it("reads a duck-typed flag anywhere on the cause chain", () => {
    const inner = Object.assign(new Error("refused"), { inputVideoRefused: true })
    expect(inputVideoRefusedOf(new Error("outer", { cause: new Error("mid", { cause: inner }) }))).toBe(true)
  })

  it("accepts only `true`", () => {
    expect(inputVideoRefusedOf(Object.assign(new Error("x"), { inputVideoRefused: "true" }))).toBe(false)
    expect(inputVideoRefusedOf(Object.assign(new Error("x"), { inputVideoRefused: 1 }))).toBe(false)
    expect(inputVideoRefusedOf(new Error("x"))).toBe(false)
    expect(inputVideoRefusedOf(null)).toBe(false)
    expect(inputVideoRefusedOf("File processing failed")).toBe(false)
  })

  it("never throws", () => {
    const hostile = new Proxy(new Error("x"), {
      get() {
        throw new Error("boom")
      },
    })
    expect(() => inputVideoRefusedOf(hostile)).not.toThrow()
    expect(inputVideoRefusedOf(hostile)).toBe(false)
  })
})

describe("sentVideoInput", () => {
  it("is true when the job sent a source or reference video", () => {
    expect(sentVideoInput({ videoUrl: "https://x/a.mp4" })).toBe(true)
    expect(sentVideoInput({ referenceVideoUrl: "https://x/a.mp4" })).toBe(true)
    expect(sentVideoInput({ referenceVideoUrls: ["https://x/a.mp4"] })).toBe(true)
    expect(sentVideoInput({ referenceVideoUrls: ["", "https://x/b.mp4"] })).toBe(true)
  })

  it("is false without one", () => {
    expect(sentVideoInput({ imageUrl: "https://x/a.png", prompt: "p" })).toBe(false)
    expect(sentVideoInput({ videoUrl: "", referenceVideoUrls: [] })).toBe(false)
    expect(sentVideoInput({ videoUrl: 3, referenceVideoUrls: [null, " "] })).toBe(false)
    expect(sentVideoInput(null)).toBe(false)
    expect(sentVideoInput(undefined)).toBe(false)
  })
})

describe("safetyBlockMessage", () => {
  it("names the fallback label verbatim when one is given", () => {
    expect(safetyBlockMessage("Nano Banana Pro")).toBe(
      "The provider's safety filter blocked this output. This filter is not always consistent, so the request was retried once. You can try the same prompt and references on Nano Banana Pro, or adjust the prompt.",
    )
  })

  it("does not claim a retry when none happened (retried = false)", () => {
    expect(safetyBlockMessage("Nano Banana Pro", false)).toBe(
      "The provider's safety filter blocked this output. You can try the same prompt and references on Nano Banana Pro, or adjust the prompt.",
    )
    expect(safetyBlockMessage(undefined, false)).toBe(
      "The provider's safety filter blocked this output. Try adjusting the prompt or the input image.",
    )
  })

  it("falls back to the generic prompt/image nudge verbatim when there is no label", () => {
    expect(safetyBlockMessage()).toBe(
      "The provider's safety filter blocked this output. This filter is not always consistent, so the request was retried once. Try adjusting the prompt or the input image.",
    )
  })
})

describe("safetyBlockMessage on a job that sent audio", () => {
  it("names the audio among the inputs to change", () => {
    expect(safetyBlockMessage(undefined, false, true)).toBe(
      "The provider's safety filter blocked this output. Try adjusting the prompt, the input image or the audio.",
    )
  })

  it("keeps the fallback sentence when a fallback model is offered", () => {
    expect(safetyBlockMessage("Nano Banana Pro", false, true)).toBe(
      "The provider's safety filter blocked this output. You can try the same prompt and references on Nano Banana Pro, or adjust the prompt.",
    )
  })
})

describe("sentAudioInput", () => {
  it("is true for a lip-sync payload's driving audio and for reference audio", () => {
    expect(sentAudioInput({ type: "lip-sync", audioUrl: "https://cdn.example/a.mp3", imageUrl: "https://cdn.example/i.png" })).toBe(true)
    expect(sentAudioInput({ referenceAudioUrls: ["https://cdn.example/a.mp3"] })).toBe(true)
    expect(sentAudioInput({ audioUrls: ["", "https://cdn.example/a.mp3"] })).toBe(true)
  })

  it("is false for a payload with no audio", () => {
    expect(sentAudioInput({ imageUrl: "https://cdn.example/i.png", audioUrl: " " })).toBe(false)
    expect(sentAudioInput({ referenceAudioUrls: [] })).toBe(false)
    expect(sentAudioInput(null)).toBe(false)
  })
})

describe("fallbackLabelOf", () => {
  it("resolves a catalog model id to its display label", () => {
    expect(fallbackLabelOf("nano-banana-pro")).toBe("Nano Banana Pro")
  })

  it("returns undefined for an unknown model id", () => {
    expect(fallbackLabelOf("totally-not-a-real-model-id")).toBeUndefined()
  })
})

describe("hasUserSafeMessage", () => {
  it("is true only for a strict own `userSafeMessage: true` on the error itself", () => {
    expect(hasUserSafeMessage(Object.assign(new Error("x"), { userSafeMessage: true }))).toBe(true)
    expect(hasUserSafeMessage(Object.assign(new Error("x"), { userSafeMessage: "true" }))).toBe(false)
    expect(hasUserSafeMessage(Object.assign(new Error("x"), { userSafeMessage: 1 }))).toBe(false)
    expect(hasUserSafeMessage(new Error("x"))).toBe(false)
    expect(hasUserSafeMessage({ message: "x", userSafeMessage: true })).toBe(false)
    expect(hasUserSafeMessage(undefined)).toBe(false)
  })

  it("ignores a marker on the cause chain or the prototype", () => {
    const cause = Object.assign(new Error("safe"), { userSafeMessage: true })
    expect(hasUserSafeMessage(new Error("wrapper", { cause }))).toBe(false)
    class Marked extends Error {}
    ;(Marked.prototype as { userSafeMessage?: boolean }).userSafeMessage = true
    expect(hasUserSafeMessage(new Marked("x"))).toBe(false)
  })

  it("never throws: a throwing getter reads as not marked", () => {
    const err = new Error("x")
    Object.defineProperty(err, "userSafeMessage", { get() { throw new Error("boom") } })
    expect(hasUserSafeMessage(err)).toBe(false)
  })
})

// The one mapping both failure writers use (the worker's catch and the
// reconcile path) — a re-picked job must carry the same hint as a live one.
describe("refusalHintFor", () => {
  const copyright: SafetyBlock = { class: "copyright", maxAttempts: 1 }

  it("a classified block → its safety-block hint, naming the input video when it was refused", () => {
    expect(refusalHintFor(copyright, false, true)).toEqual({
      kind: "safety-block", class: "copyright", retried: false, subject: "input_video",
    })
    expect(refusalHintFor(copyright, true, false)).toEqual({ kind: "safety-block", class: "copyright", retried: true })
  })

  it("a refused input video with no class → the input-refused hint", () => {
    expect(refusalHintFor(null, false, true)).toEqual({ kind: "input-refused", subject: "input_video" })
  })

  it("neither → null", () => {
    expect(refusalHintFor(null, false, false)).toBeNull()
  })

  it("a copyright block on an input image → the copyright hint names the input image", () => {
    expect(refusalHintFor(copyright, false, false, true)).toEqual({
      kind: "safety-block", class: "copyright", retried: false, subject: "input_image",
    })
  })

  it("an input-image flag on a non-copyright class, or with no block, names nothing", () => {
    const safety: SafetyBlock = { class: "safety", maxAttempts: 2 }
    expect(refusalHintFor(safety, true, false, true)).toEqual({ kind: "safety-block", class: "safety", retried: true })
    expect(refusalHintFor(null, false, false, true)).toBeNull()
  })
})

describe("a real refusal, from the funnel to the hint", () => {
  const hintOf = (words: string) => {
    const err = createUpstreamFailureError(`task failed: [400] ${words}`, "Generation")
    return refusalHintFor(safetyBlockOf(err, "seedance-2"), false, false, false, null, promptRefusedOf(err), audioRefusedOf(err))
  }
  const hint = (subject?: "prompt" | "audio") => ({
    kind: "safety-block", class: "copyright", retried: false, ...(subject ? { subject } : {}),
  })

  it("names the prompt, or the generated audio, or neither", () => {
    expect(hintOf("The prompt may involve copyright restrictions")).toEqual(hint("prompt"))
    expect(hintOf("The generated audio may involve copyright restrictions")).toEqual(hint("audio"))
    expect(hintOf("The generated video may involve copyright restrictions")).toEqual(hint())
  })

  it("the prompt wins when a string names both", () => {
    expect(hintOf("The prompt's generated audio may involve copyright restrictions")).toEqual(hint("prompt"))
  })
})

describe("inputImageRefusedOf", () => {
  it("reads KieError.inputImageRefused, on the error or its cause chain", () => {
    const inner = new KieError("m", "d", "c", true, true, "copyright", false, true)
    expect(inputImageRefusedOf(inner)).toBe(true)
    expect(inputImageRefusedOf(new Error("outer", { cause: inner }))).toBe(true)
    expect(inputImageRefusedOf(new KieError("m", "d", "c", true, true, "copyright"))).toBe(false)
  })

  it("only a strict true counts, and it never throws", () => {
    expect(inputImageRefusedOf(Object.assign(new Error("x"), { inputImageRefused: "true" }))).toBe(false)
    expect(inputImageRefusedOf(null)).toBe(false)
    const hostile = new Proxy({}, { get() { throw new Error("boom") } })
    expect(() => inputImageRefusedOf(hostile)).not.toThrow()
    expect(inputImageRefusedOf(hostile)).toBe(false)
  })
})

describe("jobModelIdOf", () => {
  it("prefers model over provider, as the worker always has", () => {
    expect(jobModelIdOf({ model: "lora-x", provider: "flux" })).toBe("lora-x")
    expect(jobModelIdOf({ provider: "seedance-2" })).toBe("seedance-2")
    // An image job's input_data: the model the worker ran wins over the one asked for.
    expect(jobModelIdOf({ resolvedModel: "gpt-image-2-i2i", provider: "gpt-image-2" })).toBe("gpt-image-2-i2i")
    expect(jobModelIdOf({ model: "lora-x", resolvedModel: "lora-x", provider: "flux" })).toBe("lora-x")
    expect(jobModelIdOf({ resolvedModel: 7, provider: "flux" })).toBe("flux")
  })

  it("null for a payload without a model, or no payload", () => {
    expect(jobModelIdOf({})).toBeNull()
    expect(jobModelIdOf(null)).toBeNull()
    expect(jobModelIdOf({ provider: 42 })).toBeNull()
  })
})
