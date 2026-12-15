import { describe, it, expect } from "vitest"
import {
  PROVIDER_BUSY_MESSAGE,
  PROVIDER_CONTENT_POLICY_MESSAGE,
  PROVIDER_ERROR_MESSAGE,
  PROVIDER_INPUT_MEDIA_MESSAGE,
  PROVIDER_REJECTED_SETTINGS_MESSAGE,
  PROVIDER_TIMED_OUT_MESSAGE,
  providerFailureSentence,
} from "../provider-failure-sentences.js"
import { PLATFORM_CAPACITY_MESSAGE } from "../../lib/llm-platform-exhaustion.js"
import { isContentRejection, isRetryableFailure } from "../../lib/mcp/tools/_job-error.js"
import { readableFailureText } from "../../lib/network-errors.js"
import {
  REPLICATE_BUSY_MESSAGE,
  REPLICATE_PROVIDER_ERROR_MESSAGE,
  REPLICATE_REJECTED_MESSAGE,
} from "../replicate/failure-messages.js"

describe("providerFailureSentence", () => {
  it.each([
    [429, "Too Many Requests", PROVIDER_BUSY_MESSAGE],
    [401, "Unauthorized", PLATFORM_CAPACITY_MESSAGE],
    [402, "Payment Required", PLATFORM_CAPACITY_MESSAGE],
    [403, "User is locked. Reason: Exhausted balance.", PLATFORM_CAPACITY_MESSAGE],
    [400, "bad request body", PROVIDER_REJECTED_SETTINGS_MESSAGE],
    [422, '[{"loc":["body","video_url"],"msg":"Failed to propagate masks after loading frames.","type":"value_error"}]', PROVIDER_REJECTED_SETTINGS_MESSAGE],
    [422, '[{"loc":["body","prompt"],"msg":"flagged","type":"content_policy_violation"}]', PROVIDER_CONTENT_POLICY_MESSAGE],
    [422, '[{"loc":["body","video_url"],"msg":"x","type":"file_download_error"}]', PROVIDER_INPUT_MEDIA_MESSAGE],
    [422, "video_url could not be fetched", PROVIDER_INPUT_MEDIA_MESSAGE],
    [500, "Internal Server Error", PROVIDER_ERROR_MESSAGE],
    [undefined, "model exploded", PROVIDER_ERROR_MESSAGE],
    [undefined, "the safety checker flagged the nsfw output", PROVIDER_CONTENT_POLICY_MESSAGE],
  ])("status %s with %j", (status, words, sentence) => {
    expect(providerFailureSentence(status, words)).toBe(sentence)
  })

  it("an account refusal wins over what the words name: it is the platform's to fix", () => {
    expect(providerFailureSentence(403, "content_policy_violation")).toBe(PLATFORM_CAPACITY_MESSAGE)
  })

  it("no sentence repeats the provider's words, a status or an id", () => {
    const words = 'fal request failed (0a1b2c3d-0000-4000-8000-000000000001): HTTP 422: [{"loc":["body","video_url"],"msg":"Failed to propagate masks","type":"value_error"}]: Unprocessable Entity'
    const sentence = providerFailureSentence(422, words)
    expect(sentence).not.toMatch(/fal\b|422|0a1b2c3d|loc|value_error|Unprocessable/)
  })
})

describe("how the sentences are read downstream", () => {
  it("a refused request and a content block are not retryable; every other sentence is", () => {
    expect(isRetryableFailure(PROVIDER_REJECTED_SETTINGS_MESSAGE)).toBe(false)
    expect(isRetryableFailure(PROVIDER_CONTENT_POLICY_MESSAGE)).toBe(false)
    for (const sentence of [PROVIDER_BUSY_MESSAGE, PROVIDER_ERROR_MESSAGE, PROVIDER_TIMED_OUT_MESSAGE, PROVIDER_INPUT_MEDIA_MESSAGE]) {
      expect(isRetryableFailure(sentence), sentence).toBe(true)
    }
  })

  it("only the content block reads as a content rejection", () => {
    expect(isContentRejection(PROVIDER_CONTENT_POLICY_MESSAGE)).toBe(true)
    for (const sentence of [PROVIDER_BUSY_MESSAGE, PROVIDER_ERROR_MESSAGE, PROVIDER_TIMED_OUT_MESSAGE, PROVIDER_INPUT_MEDIA_MESSAGE, PROVIDER_REJECTED_SETTINGS_MESSAGE]) {
      expect(isContentRejection(sentence), sentence).toBe(false)
    }
  })

  it("the job-failure funnel leaves every sentence as it is", () => {
    for (const sentence of [PROVIDER_BUSY_MESSAGE, PROVIDER_ERROR_MESSAGE, PROVIDER_TIMED_OUT_MESSAGE, PROVIDER_INPUT_MEDIA_MESSAGE, PROVIDER_REJECTED_SETTINGS_MESSAGE, PROVIDER_CONTENT_POLICY_MESSAGE]) {
      expect(readableFailureText(sentence)).toBe(sentence)
    }
  })

  it("the other provider's sentences are these same ones", () => {
    expect(REPLICATE_BUSY_MESSAGE).toBe(PROVIDER_BUSY_MESSAGE)
    expect(REPLICATE_REJECTED_MESSAGE).toBe(PROVIDER_REJECTED_SETTINGS_MESSAGE)
    expect(REPLICATE_PROVIDER_ERROR_MESSAGE).toBe(PROVIDER_ERROR_MESSAGE)
  })
})
