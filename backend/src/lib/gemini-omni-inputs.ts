import { VIDEO_REF_LIMITS_BY_PROVIDER, isGeminiOmniPerSecondProvider, isGeminiOmniProvider } from "@nodaro/shared/models"

/** The input places a source clip takes; a picture takes one. */
const SOURCE_CLIP_PLACES = 2

/**
 * Why a Gemini Omni model cannot take a run's inputs, as a finished sentence, or
 * undefined: it edits one source clip, and its pictures share the model's input
 * places with that clip. ONE rule for the video routes and the workflow run,
 * which refuse such a run before anything is held, and for the runner that
 * builds the request (`runGeminiOmni`, `runGeminiOmni12`).
 *
 * Pictures are never refused where the run cuts its list to fit: beside a start
 * frame (`resolveGeminiOmniI2vInputs`), and on Gemini Omni Flash 1.2, whose
 * request builder does it. A run's characters are `videoCharacterRefProblem`'s.
 */
export function geminiOmniInputProblem(args: {
  provider: string | undefined
  /** The pictures the run sends, repeats included. */
  imageCount: number
  videoCount: number
  hasStartFrame: boolean
}): string | undefined {
  const { provider, imageCount, videoCount } = args
  if (!provider || !isGeminiOmniProvider(provider)) return undefined
  const over = (sent: number, cap: number) => `this request sends ${sent}. Remove ${sent - cap}.`
  if (videoCount > 1) return `${provider} takes at most 1 reference video (the clip it edits); ${over(videoCount, 1)}`
  if (args.hasStartFrame || isGeminiOmniPerSecondProvider(provider)) return undefined
  const places = VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images ?? 7
  const cap = places - videoCount * SOURCE_CLIP_PLACES
  if (imageCount <= cap) return undefined
  const beside = videoCount > 0 ? ` beside a source video, which takes ${SOURCE_CLIP_PLACES} of its ${places} input places` : ""
  return `${provider} takes at most ${cap} reference images${beside}; ${over(imageCount, cap)}`
}
