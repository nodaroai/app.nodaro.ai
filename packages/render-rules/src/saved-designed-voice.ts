/**
 * What a Voice Design node's `voiceId` output hands on.
 *
 * A run of the node leaves an audio sample and a PREVIEW id at the speech
 * provider, which no speech or voice changer call accepts. A result becomes a
 * voice only when it is saved, and the node then keeps, for that result (under
 * the result's job id), the voice it was saved as: `savedVoices`.
 *
 * The output hands on the saved voice of the result the node SHOWS, and nothing
 * for a result that was not saved. A preview id is never handed on. One rule
 * for the editor's engine and the server's, so a wire means the same on both.
 */

/** The voice one result of a Voice Design node was saved as. */
export interface SavedDesignedVoice {
  /** The saved voice's own id at the speech provider: what a speech node takes as its voice. */
  readonly voiceId: string
  /** The name it was saved under. */
  readonly name: string
}

/** A Voice Design node's saved voices, by the job id of the result each was saved from. */
export type SavedDesignedVoices = Readonly<Record<string, SavedDesignedVoice>>

/** The node data key the saved voices are kept under. */
export const SAVED_DESIGNED_VOICES_KEY = "savedVoices"

function isSavedDesignedVoice(value: unknown): value is SavedDesignedVoice {
  if (!value || typeof value !== "object") return false
  const { voiceId, name } = value as { voiceId?: unknown; name?: unknown }
  return typeof voiceId === "string" && voiceId.length > 0 && typeof name === "string"
}

/** The job id of the result a node shows: `generatedResults[activeResultIndex]`, the first one by default. */
export function shownResultJobId(data: Readonly<Record<string, unknown>>): string | undefined {
  const results = data.generatedResults
  if (!Array.isArray(results)) return undefined
  const index = typeof data.activeResultIndex === "number" ? data.activeResultIndex : 0
  const jobId = (results[index] as { jobId?: unknown } | null | undefined)?.jobId
  return typeof jobId === "string" && jobId.length > 0 ? jobId : undefined
}

/** The voice the result a Voice Design node shows was saved as; undefined when that result was not saved. */
export function savedDesignedVoice(data: Readonly<Record<string, unknown>>): SavedDesignedVoice | undefined {
  const jobId = shownResultJobId(data)
  if (jobId === undefined) return undefined
  const saved = data[SAVED_DESIGNED_VOICES_KEY]
  if (!saved || typeof saved !== "object" || Array.isArray(saved) || !Object.hasOwn(saved, jobId)) return undefined
  const voice = (saved as Record<string, unknown>)[jobId]
  return isSavedDesignedVoice(voice) ? voice : undefined
}

/** What the `voiceId` output hands on: the shown result's saved voice id, or nothing. */
export function savedDesignedVoiceId(data: Readonly<Record<string, unknown>>): string | undefined {
  return savedDesignedVoice(data)?.voiceId
}

/** `saved` with `jobId`'s result recorded as saved under `voice`. A new object: the input is not changed. */
export function withSavedDesignedVoice(saved: unknown, jobId: string, voice: SavedDesignedVoice): SavedDesignedVoices {
  const kept: Record<string, SavedDesignedVoice> = {}
  if (saved && typeof saved === "object" && !Array.isArray(saved)) {
    for (const [key, value] of Object.entries(saved)) {
      if (isSavedDesignedVoice(value)) kept[key] = { voiceId: value.voiceId, name: value.name }
    }
  }
  return { ...kept, [jobId]: { voiceId: voice.voiceId, name: voice.name } }
}
