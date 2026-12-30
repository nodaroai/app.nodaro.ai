/**
 * The base-prompt ceiling a video provider keeps. One implementation, in
 * `@nodaro/prompts` beside the video composer, so the routes, the canvas run and
 * the editor read the same number; re-exported here for the backend callers.
 */
import { effectiveVideoPromptCeiling } from "@nodaro/prompts/assembly"

export { effectiveVideoPromptCeiling }

/** The run a prompt goes out with, for {@link appendToVideoPrompt}. */
export interface VideoPromptRun {
  readonly provider: string | undefined
  readonly negativePrompt?: string
  /** The run sends its frames together with reference images, on a model that makes such a run apart (`requestSendsFramesWithReferences`). */
  readonly framesWithReferences?: boolean
  /** How many reference images the run sends: a model may take a shorter prompt beside them (Kling 4.5 Preview). */
  readonly referenceImages?: number
}

/**
 * `prompt` with a text the run cannot do without after it (the line a character
 * speaks, the sentence that names a picture as the opening frame). The provider
 * runner cuts a prompt over the model's limit at its END, which would cut that
 * text away first: here the prompt before it gives the room instead. A prompt
 * that fits is joined as it is, and so is a text that has no room of its own.
 */
export function appendToVideoPrompt(prompt: string | undefined, separator: string, addition: string, run: VideoPromptRun): string {
  const base = (prompt ?? "").trim()
  if (!base) return addition
  const whole = `${base}${separator}${addition}`
  // A run made apart is sent as it is: its runner cuts nothing.
  if (!run.provider || run.framesWithReferences) return whole
  const ceiling = effectiveVideoPromptCeiling(run.provider, run.negativePrompt, { referenceImages: run.referenceImages ?? 0 })
  const room = ceiling - separator.length - addition.length
  return whole.length <= ceiling || room <= 0 ? whole : `${base.slice(0, room).trimEnd()}${separator}${addition}`
}
