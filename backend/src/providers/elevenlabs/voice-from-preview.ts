/**
 * A Voice Design preview, saved as a voice.
 *
 * `POST /v1/text-to-voice/design` (voice-design.ts) answers an audio sample and
 * a `generated_voice_id`. That id is a PREVIEW handle: until the preview is
 * saved, no speech or voice changer call accepts it. `POST /v1/text-to-voice`
 * turns the preview into a voice, and answers the id the account then uses.
 *
 * What the provider answers, as observed on 2026-12-01 (the unit test holds
 * these bodies):
 *  - a preview it does not have: 400, `invalid_generated_voice_id`;
 *  - a preview that is already a voice of the account: 400, "has already been
 *    created". Nothing is added, and the voice it names is the preview's own
 *    id (a saved voice keeps its preview's id);
 *  - after that voice is deleted the same preview can be saved again, and each
 *    save counts as one of the account's voice additions for the period.
 * The provider states no lifetime for a preview, so "the preview is no longer
 * there" is an ordinary answer with its own error, as are a preview still being
 * prepared and an account with no room for another voice. Each is a class the
 * caller turns into its own sentence; the provider's raw answer never reaches a
 * message, and rides on `internalDetails` for the log.
 *
 * No call here generates anything or is billed, so each leaves through the
 * egress as a non-billing call (`modelKey: null`): they take no concurrency slot.
 */
import { ELEVENLABS_BASE_URL, getElevenLabsHeaders } from "./client.js"
import { providerFetch } from "../egress.js"
import { providerDeadline, providerTransportErrorIn, sendFailureLogOf } from "../transport-error.js"
import { isVoiceNotFoundResponse } from "./voice-not-found.js"

/** Enough for the provider to build a voice; a hung connection must not hold a request open. */
const SAVE_TIMEOUT_MS = 60_000
const DELETE_TIMEOUT_MS = 30_000
const LOOKUP_TIMEOUT_MS = 30_000

/** The preview named by the save is not at the provider (any more). */
export class VoicePreviewGoneError extends Error {
  constructor() {
    super("The voice preview is no longer available at the provider")
    this.name = "VoicePreviewGoneError"
  }
}

/** The provider is still preparing this preview (its 409). */
export class VoicePreviewBusyError extends Error {
  constructor() {
    super("The voice preview is still being prepared at the provider")
    this.name = "VoicePreviewBusyError"
  }
}

/** The preview is already a voice of the provider account: nothing was added by this call. */
export class VoiceAlreadySavedError extends Error {
  constructor() {
    super("The voice preview is already a voice of the provider account")
    this.name = "VoiceAlreadySavedError"
  }
}

/** The provider account has no room for another voice: no free slot, or no voice addition left this period. */
export class VoiceStoreFullError extends Error {
  constructor(readonly internalDetails: string) {
    super("The speech provider account has no room for another voice")
    this.name = "VoiceStoreFullError"
  }
}

/**
 * Any other failure of the save. `internalDetails` is the provider's own
 * answer, for the log only. `voiceMayExist` is true when the provider may have
 * made the voice although this call learned no id for it: the call gave up
 * waiting, or the provider said it succeeded without a usable answer.
 */
export class VoiceSaveFailedError extends Error {
  constructor(
    readonly status: number | undefined,
    readonly internalDetails: string,
    readonly voiceMayExist = false,
  ) {
    super("The speech provider could not save the voice")
    this.name = "VoiceSaveFailedError"
  }
}

export interface VoiceFromPreviewInput {
  /** The preview to save: a Voice Design run's `generatedVoiceId`. */
  readonly generatedVoiceId: string
  /** The name the voice is kept under. */
  readonly name: string
  /** The description the preview was designed from. */
  readonly description: string
}

export interface ProviderVoice {
  /** The voice's own id: what speech and the voice changer take. */
  readonly voiceId: string
  /** The provider's own sample of the voice, when it sends one. */
  readonly previewUrl: string | null
}

const detailOf = (status: number, bodyText: string): string => `[text-to-voice ${status}] ${bodyText}`.slice(0, 2000)

/** The account's own ceilings: custom-voice slots, and voice additions per billing period. */
const STORE_FULL = /voice_limit_reached|voice_add_edit|maximum amount of custom voices/
/** The preview is already a voice (the provider's own sentence). */
const ALREADY_A_VOICE = /has already been created/
/** The preview is not there (the provider's own code and sentence). */
const PREVIEW_UNKNOWN = /invalid_generated_voice_id|no voice preview found/

/** Whether a validation answer (the provider's 422 list) is about the preview id rather than the name or the description. */
function validationNamesPreview(bodyText: string): boolean | undefined {
  try {
    const parsed = JSON.parse(bodyText) as { detail?: unknown }
    if (!Array.isArray(parsed.detail)) return undefined
    return parsed.detail.some((item) => {
      const loc = (item as { loc?: unknown } | null)?.loc
      return Array.isArray(loc) && loc.includes("generated_voice_id")
    })
  } catch {
    return undefined
  }
}

/** The error a refused save is, read from the provider's status and answer. */
export function saveFailureOf(status: number, bodyText: string): Error {
  const lower = bodyText.toLowerCase()
  if (status === 409) return new VoicePreviewBusyError()
  // A rate limit (429) is neither of the account's ceilings.
  if (status !== 429 && STORE_FULL.test(lower)) return new VoiceStoreFullError(detailOf(status, bodyText))
  if (ALREADY_A_VOICE.test(lower)) return new VoiceAlreadySavedError()
  if (status === 404 || PREVIEW_UNKNOWN.test(lower)) return new VoicePreviewGoneError()
  if (status === 422) {
    const namesPreview = validationNamesPreview(bodyText)
    if (namesPreview !== undefined) {
      return namesPreview ? new VoicePreviewGoneError() : new VoiceSaveFailedError(status, detailOf(status, bodyText))
    }
  }
  // A wording this file has not seen: an answer about the preview that says it is not there.
  if ((status === 400 || status === 422) && /generated[_ ]voice|preview/.test(lower) && /not[_ ]found|does not exist|expired|unknown|no longer/.test(lower)) {
    return new VoicePreviewGoneError()
  }
  return new VoiceSaveFailedError(status, detailOf(status, bodyText))
}

/**
 * Save a Voice Design preview as a voice of the provider account. Answers the
 * new voice's id. Throws `VoicePreviewGoneError`, `VoicePreviewBusyError`,
 * `VoiceAlreadySavedError`, `VoiceStoreFullError` or `VoiceSaveFailedError`; a
 * missing provider key throws as every provider call does (`getElevenLabsHeaders`).
 */
export async function createVoiceFromPreview(input: VoiceFromPreviewInput): Promise<ProviderVoice> {
  const headers = getElevenLabsHeaders()
  const body = {
    voice_name: input.name,
    voice_description: input.description,
    generated_voice_id: input.generatedVoiceId,
  }
  const deadline = providerDeadline(SAVE_TIMEOUT_MS)
  let response: Response
  try {
    response = await providerFetch(
      { provider: "elevenlabs", operation: "voiceDesign.save", modelKey: null, body, dimensions: {} },
      `${ELEVENLABS_BASE_URL}/v1/text-to-voice`,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: deadline.signal,
      },
    )
  } catch (err) {
    // A call that gave up waiting may still be carried out by the provider; one
    // that never connected made nothing.
    const timedOut = deadline.timedOut()
    // So may one whose connection dropped after the request left (the egress's mark).
    const mayHaveReached = providerTransportErrorIn(err)?.neverDelivered === false
    // The detail goes to an admin's report and the log, never to the caller:
    // it may keep the whole cause chain.
    const reason = timedOut ? `timed out after ${SAVE_TIMEOUT_MS / 1000}s` : sendFailureLogOf(err)
    throw new VoiceSaveFailedError(undefined, `[text-to-voice] ${reason}`.slice(0, 2000), timedOut || mayHaveReached)
  } finally {
    deadline.clear()
  }

  if (!response.ok) {
    throw saveFailureOf(response.status, await response.text().catch(() => ""))
  }

  const voice = (await response.json().catch(() => undefined)) as { voice_id?: unknown; preview_url?: unknown } | undefined
  if (!voice || typeof voice.voice_id !== "string" || voice.voice_id.length === 0) {
    throw new VoiceSaveFailedError(response.status, "[text-to-voice] the answer carried no voice id", true)
  }
  return {
    voiceId: voice.voice_id,
    previewUrl: typeof voice.preview_url === "string" && voice.preview_url.length > 0 ? voice.preview_url : null,
  }
}

/**
 * Whether the provider account holds a voice with this id: true, false, or
 * undefined when the provider could not say (refused, unreachable). Never throws.
 */
export async function providerVoiceExists(voiceId: string): Promise<boolean | undefined> {
  const deadline = providerDeadline(LOOKUP_TIMEOUT_MS)
  try {
    const response = await providerFetch(
      { provider: "elevenlabs", operation: "voices.get", modelKey: null, body: undefined, dimensions: {} },
      `${ELEVENLABS_BASE_URL}/v1/voices/${encodeURIComponent(voiceId)}`,
      { method: "GET", headers: getElevenLabsHeaders(), signal: deadline.signal },
    )
    if (response.ok) return true
    return isVoiceNotFoundResponse(response.status, await response.text().catch(() => "")) ? false : undefined
  } catch {
    return undefined
  } finally {
    deadline.clear()
  }
}

/**
 * Remove a voice from the provider account, which frees its slot. True when the
 * voice is gone afterwards (removed now, or not there to begin with); false
 * when the provider refused or could not be reached. Never throws: every caller
 * decides for itself what a voice that could not be removed means.
 */
export async function deleteProviderVoice(voiceId: string): Promise<boolean> {
  const deadline = providerDeadline(DELETE_TIMEOUT_MS)
  try {
    const response = await providerFetch(
      { provider: "elevenlabs", operation: "voices.delete", modelKey: null, body: undefined, dimensions: {} },
      `${ELEVENLABS_BASE_URL}/v1/voices/${encodeURIComponent(voiceId)}`,
      { method: "DELETE", headers: getElevenLabsHeaders(), signal: deadline.signal },
    )
    if (response.ok) return true
    return isVoiceNotFoundResponse(response.status, await response.text().catch(() => ""))
  } catch {
    return false
  } finally {
    deadline.clear()
  }
}
