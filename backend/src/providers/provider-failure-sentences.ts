/**
 * The sentences a person reads for a provider's own failure answer.
 *
 * A provider's client chooses one by what the answer was (its HTTP status, or
 * what its words name), never by repeating the provider's words: those are the
 * job's stored detail (`internalDetails` on the thrown error, read by
 * lib/provider-error-detail.ts `providerDetailOf`). One table, so the same
 * failure reads the same whichever provider answered it, and
 * lib/mcp/tools/_job-error.ts classifies it the same way: a refused request is
 * not retryable through "rejected these settings", a content block through
 * "content policy", and every other sentence here reads as worth another try.
 *
 * Light on purpose (one constant imported): provider clients, the reconcile
 * writers and their tests all load it.
 */
import { PLATFORM_CAPACITY_MESSAGE } from "../lib/llm-platform-exhaustion.js"

/** A 429: the provider is throttling the account. Worth another try. */
export const PROVIDER_BUSY_MESSAGE = "The provider is busy right now. Try again in a minute."

/** A 400 / 422: the provider refused the request as it was sent. The same request fails again. */
export const PROVIDER_REJECTED_SETTINGS_MESSAGE =
  "Generation failed: the provider rejected these settings for this model. " +
  "Retrying the same request will fail again — change the settings or the input media and try again."

/** Any other failure answer (a 5xx, a failed run that named nothing of the request). Worth another try. */
export const PROVIDER_ERROR_MESSAGE = "Generation failed on the provider. Please try again."

/** The wait for the provider's answer ran out. */
export const PROVIDER_TIMED_OUT_MESSAGE = "Generation timed out. Please try again."

/** The provider could not read a file the request named. Usually passing. */
export const PROVIDER_INPUT_MEDIA_MESSAGE =
  "Generation failed: the provider couldn't load the input media. This is usually temporary — try again."

/** The provider's own filter refused the request or its result. */
export const PROVIDER_CONTENT_POLICY_MESSAGE =
  "Content policy violation: The output was blocked by the provider's safety filter. Try modifying your prompt or input image."

/** The provider's words for a file it could not read (its own error types, or the sentence it writes for one). */
const INPUT_MEDIA_WORDS = /\b(?:file_download_error|image_load_error|video_load_error|audio_load_error)\b|could not be (?:fetched|downloaded|loaded)|failed to (?:download|fetch|load) (?:the )?(?:file|image|video|audio|url)/i

/** The provider's words for a block by its own content filter. */
const CONTENT_POLICY_WORDS = /\bcontent[_ ]policy(?:[_ ]violation)?\b|\bsafety[_ ](?:filter|checker)\b|\bnsfw\b/i

/**
 * The sentence for a provider's failure answer: `status` is the answer's HTTP
 * status when it had one, `words` what the provider said (read only to tell a
 * content block and an unreadable input file from a refused request, never
 * repeated). An account refusal (401 / 402 / 403) is the platform's to fix and
 * reads as the platform being out of capacity, as every provider's does.
 */
export function providerFailureSentence(status: number | undefined, words: string): string {
  if (status === 429) return PROVIDER_BUSY_MESSAGE
  if (status === 401 || status === 402 || status === 403) return PLATFORM_CAPACITY_MESSAGE
  if (CONTENT_POLICY_WORDS.test(words)) return PROVIDER_CONTENT_POLICY_MESSAGE
  if (INPUT_MEDIA_WORDS.test(words)) return PROVIDER_INPUT_MEDIA_MESSAGE
  if (status === 400 || status === 422) return PROVIDER_REJECTED_SETTINGS_MESSAGE
  return PROVIDER_ERROR_MESSAGE
}
