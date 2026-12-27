// @vitest-environment node
import { describe, it, expect } from "vitest"
import { estimateDurationSec, estimateModelKey } from "../execution-estimate-key"

describe("estimateModelKey: the key a node's run time is estimated by", () => {
  it("is the node's type when the node names no model, the key the server times such runs under", () => {
    expect(estimateModelKey("ai-avatar", { label: "AI Avatar", engine: "avatar-iv", resolution: "720p" })).toBe("ai-avatar")
    expect(estimateModelKey("cinematic-avatar", { label: "Cinematic Avatar" })).toBe("cinematic-avatar")
  })

  it("is never the node's label", () => {
    expect(estimateModelKey("ai-avatar", { label: "AI Avatar" })).not.toBe("ai avatar")
  })

  it("prefers the provider, then the speech model, then the language model, over the type", () => {
    expect(estimateModelKey("image-to-video", { provider: "kling-3.0", llmModel: "x" })).toBe("kling-3.0")
    expect(estimateModelKey("text-to-speech", { ttsModel: "eleven_v3", llmModel: "x" })).toBe("eleven_v3")
    expect(estimateModelKey("llm-chat", { llmModel: "gemini-3.8-flash" })).toBe("gemini-3.8-flash")
  })

  it("passes over an empty or non-text value", () => {
    expect(estimateModelKey("ai-avatar", { provider: "", ttsModel: null, llmModel: 3 })).toBe("ai-avatar")
  })

  it("is 'unknown' when there is nothing to go on", () => {
    expect(estimateModelKey(undefined, {})).toBe("unknown")
    expect(estimateModelKey("", {})).toBe("unknown")
  })
})

describe("estimateDurationSec: the clip length a node's run time is estimated by", () => {
  it("is the node's own length, a text one included, and none when it has none", () => {
    expect([8, "8", undefined, "", 0].map((duration) => estimateDurationSec({ provider: "kling-3.0", duration }))).toEqual([8, 8, undefined, undefined, undefined])
  })

  it("is the shots' total on a Kling 3.0 multi-shot node, the length its run renders", () => {
    const data = { provider: "kling-3.0", duration: 4, multiShot: true, shots: [{ prompt: "a", duration: 5 }, { prompt: "b", duration: 6 }] }
    expect(estimateDurationSec(data)).toBe(11)
    expect(estimateDurationSec({ ...data, provider: "kling" })).toBe(4)
  })
})
