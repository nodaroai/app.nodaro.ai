/**
 * A voice the speech provider does not have.
 *
 * Every lane that names a voice (speech, the voice changer, a dialogue line,
 * and the plugin lanes that run through them) answers it with one sentence a
 * person can act on, instead of the provider's raw answer. The commonest cause
 * is an id that was never a voice: a Voice Design run returns a PREVIEW id, and
 * only saving the designed voice makes a voice with an id of its own.
 *
 * The failure depends on the request alone (the same voice is missing on every
 * attempt), so it is a `DeterministicJobError`: the job is failed and refunded
 * on its first attempt instead of after three.
 *
 * No imports beyond that error, so every provider file can depend on it.
 */
import { DeterministicJobError } from "../../lib/deterministic-job-error.js"

/** The code a request that named a missing voice fails with. */
export const VOICE_NOT_FOUND_CODE = "voice_not_found"

/**
 * The words of the sentence that tell a reader of a failed job's message the
 * same request will fail again (`lib/mcp/tools/_job-error.ts`), lowercased.
 */
export const VOICE_NOT_FOUND_FRAGMENT = "pick a different voice"

/** The provider's own codes for a voice id it does not know, and for a string that is no id at all. */
const PROVIDER_CODES: readonly string[] = ["voice_not_found", "invalid_uid"]

/**
 * Whether the provider's answer says the voice the request named does not
 * exist. Only a refusal of the request (4xx) counts: the same words inside a
 * server error or a rate limit are not a verdict on the voice.
 */
export function isVoiceNotFoundResponse(status: number, bodyText: string): boolean {
  if (status < 400 || status >= 500 || status === 401 || status === 403 || status === 429) return false
  return PROVIDER_CODES.some((code) => bodyText.includes(code))
}

/** The sentence. `voice` is the voice as the caller named it; absent when the lane cannot tell which of several it was. */
export function voiceNotFoundMessage(voice: string | undefined): string {
  const subject = voice ? `Voice "${voice}"` : "A voice in this request"
  return (
    `${subject} was not found. It may have been removed from the Voice Library or deleted from your saved voices. ` +
    "An id that came from Voice Design is a preview, not a voice: only a designed voice that was saved has a voice id. " +
    "Pick a different voice and try again."
  )
}

/** The request named a voice the provider does not have. */
export class VoiceNotFoundError extends DeterministicJobError {
  readonly code = VOICE_NOT_FOUND_CODE

  constructor(readonly voice?: string) {
    super(voiceNotFoundMessage(voice))
    this.name = "VoiceNotFoundError"
  }
}
