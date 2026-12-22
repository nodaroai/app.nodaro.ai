/**
 * How each tail-recipe Extend Video provider continues a clip: it generates a
 * new clip from the LAST `tailSec` seconds of the source (sent as the
 * `@video_1` reference; all of a shorter source's picture, `tailCutSec`),
 * then the two are stitched into one.
 *
 * - Seedance 2.5 (decided 2026-11-12, the provider guide's recipe, rated best
 *   in a blind comparison): the source's last 10 seconds (the whole source
 *   when it is shorter), declared as an extension (`omni_reference_task_type:
 *   "extend"`), with NO start image; the extension is new footage only, so
 *   the stitch is a hard cut at the source's end with a sound crossfade.
 *   Charged per second sent and added (@nodaro/render-rules
 *   `seedance-extend-pricing.ts`).
 * - Seedance 2.5 Flash (decided 2026-11-16): Seedance 2.5's recipe on the
 *   Flash model, MP4 only, from a source of at least 2 s. Charged per second
 *   sent and added on its own rows.
 * - Seedance 2.0 (unchanged since the 2026-07-12 spike): the last 2 seconds
 *   and the source's last frame as the opening image, undeclared; the stitch
 *   finds and drops the duplicated boundary frame. Priced on its per-length rows.
 * - Kling 4: the last 3 seconds and the source's last frame as the opening
 *   image, with its own prompt, and the same stitch as Seedance 2.0. Priced on
 *   its per-length rows.
 * - HappyWan and HappyWan Prime (decided 2026-12-10): Seedance 2.5's recipe on
 *   HappyWan — the source's last 10 seconds declared as an extension
 *   (`reference_task_type: "extend"`), no start image, the same hard cut —
 *   from a source of at least 2 s (HappyWan's shortest reference video).
 *   Charged per second sent and added on their own rows; Prime's seconds sent
 *   at its lower reference-video rate (`seedanceExtendSentSecondWeight`).
 * - Gemini Omni Flash 1.2 (decided 2026-11-17, on fal): the last 10 seconds
 *   (all of a shorter source) as the clip to continue, the user's prompt as
 *   written. The model returns the clip it was sent, its last frames
 *   re-rendered for the join, with the new seconds after it: only the new
 *   seconds are kept (cut at the sent clip's length) and joined onto the
 *   original source by PixVerse V6's native-extend stitch. Charged per second
 *   sent and added on its own rows (`gemini-omni-extend-rate.ts`).
 * - Muse Video 2.0 (decided 2026-12-20): the last 10 seconds (all of a shorter
 *   source, at least 2 s) as the model's previous video, no start image. Its
 *   answer is either the new seconds alone or the sent clip followed by them,
 *   read from its opening frames and, where they do not settle it, the smart
 *   cut (`mayReturnSentClip`): only its new seconds are joined onto the whole
 *   source. Held for the seconds sent and added on its own row, charged for
 *   the seconds its answer holds.
 *
 * The tail length lives here and nowhere else (2.5's is the window its price
 * counts, `SEEDANCE_EXTEND_CONTEXT_MAX_SEC`): the run cuts it, and the
 * provider's price rows are held to what a run with it bills
 * (`ee/billing/__tests__/extend-price-rows.test.ts`). The seconds a run may
 * add (each recipe's `window`) and the seconds it adds for a request
 * (`tailRecipeSeconds`) are `@nodaro/render-rules`', so the editor's and the
 * server's estimates read the same extension the run generates.
 */
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import {
  EXTEND_VIDEO_PROVIDERS,
  isSeedanceExtendProvider,
  SEEDANCE_2_EXTEND_STITCH,
  SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC,
  VIDEO_REF_VIDEO_DURATION_LIMITS,
  type DeclaredSeedanceTaskType,
  type SeedanceExtendProvider,
  type TailExtendProvider,
} from "@nodaro/shared/models"
import { SEEDANCE_EXTEND_CONTEXT_MAX_SEC, SEEDANCE_EXTEND_MIN_SOURCE_SEC } from "@nodaro/shared/credits"
import { GEMINI_OMNI_EXTEND_MIN_SOURCE_SEC, TAIL_RECIPE_WINDOWS } from "@nodaro/render-rules"

export { isTailRecipeProvider, tailRecipeSeconds } from "@nodaro/render-rules"

/** How the extension is joined onto the source (`stitchExtension`'s boundary options). */
export interface TailRecipeStitch {
  /** Search the boundary with the smart-cut matcher over these windows. Absent: no search, the trims below. */
  smartCut?: { framesFromPrev: number; framesFromNext: number }
  /** Frames dropped from the source's end and the extension's start when no match is applied. */
  fallbackTrims: { trimEndFrames: number; trimStartFrames: number }
  /** The sound's crossfade at the join, in seconds. */
  audioFadeSec: number
  /** Drop the new part's leading repeated frames after the cut (a brief hold it can open on). */
  dropLeadingRepeats?: boolean
}

export interface TailRecipe {
  /** The video model that generates the continuation. */
  genModel: "seedance-2-5" | "seedance-2-5-flash" | "seedance-2-6-flash" | "seedance-2" | "kling-4" | "gemini-omni-flash-1-2" | "happywan" | "happywan-prime" | "muse-video-2"
  /**
   * Where the continuation is generated: KIE through the capability router
   * (absent, every Seedance and Kling recipe), or fal's extend endpoint called
   * directly (`providers/fal/gemini-omni-extend.ts`).
   */
  transport?: "fal"
  /**
   * Whether the model returns the clip it was sent with the new seconds after
   * it (true), rather than the new seconds alone: the run then keeps only what
   * follows the sent clip's picture (`cutNativeExtension`) before the stitch.
   */
  returnsSentClip?: boolean
  /**
   * The model answers with either the new seconds alone or the clip it was
   * sent followed by the new seconds, in one file (Muse Video 2.0, measured
   * 2026-12-20): the run reads which from the returned file's opening frames
   * (`compareOpening` and `readReturnedClip`,
   * providers/video/extend-joined-return.ts), its length breaking a tie, and,
   * where a smart-cut matcher is registered, from where the source's last
   * frame turns up in it when the frames do not settle it
   * (`readJoinedAnswer`, providers/video/extend-joined-match.ts, decided
   * 2026-12-21). It keeps the source whole either way (decided 2026-12-20).
   * `newOnlyPastSec`: how far past the seconds added an answer of new seconds
   * alone may run before its length disagrees with that reading.
   * `sentClipStitch`: how the new part cut from a sent-clip-first answer is
   * joined (the recipe's own `stitch` joins a new-only answer).
   */
  mayReturnSentClip?: { readonly newOnlyPastSec: number; readonly sentClipStitch: TailRecipeStitch }
  /**
   * Whether the run asks the model for a MOV extension (`seedance25OutputFormat`)
   * and, when the source is an earlier MOV extension of ours, sends that MOV's
   * last seconds instead of the cut tail (`findChainedMovReference`). Seedance
   * 2.5 only: Seedance 2.5 Flash renders MP4 only.
   */
  movChain?: boolean
  /**
   * Seconds of the source's end sent as the `@video_1` reference — at most:
   * a source with less picture sends all of it (`tailCutSec`).
   */
  tailSec: number
  /**
   * The shortest source (its picture) a run can continue: the shortest
   * reference clip the model takes. A source between this and `tailSec` sends
   * all it has. The route refuses a shorter one before anything is reserved,
   * and the worker again before it generates.
   */
  minSourceSec: number
  /** The seconds a run may add (`TAIL_RECIPE_WINDOWS`, @nodaro/render-rules). */
  window: { readonly min: number; readonly max: number }
  /**
   * Whether the source's last frame is sent as the extension's opening image
   * (an anchor the stitch then drops as a duplicate). False: the request
   * carries no image of its own beside the user's references.
   */
  startImage: boolean
  /** The reference task type the request declares (`resolveSeedanceTaskType` decides it is sent), or none. */
  referenceTaskType?: DeclaredSeedanceTaskType
  /** The prompt sent to the model, from the user's own (absent in untyped job data reads as empty) and the seconds added. */
  prompt(userPrompt: string | null | undefined, addedSec: number): string
  /** How the extension is joined onto the source. */
  stitch: TailRecipeStitch
}

const userText = (userPrompt: string | null | undefined): string => String(userPrompt ?? "").trim()

/** Seedance 2.0's prompt (the 2026-07-12 spike's template). */
const seedance20Prompt = (userPrompt: string | null | undefined): string =>
  "extend @video_1 as follows:\n" + userText(userPrompt)

/** Seedance 2.5's prompt: the provider guide's extension trigger, then what happens next. */
const seedance25Prompt = (userPrompt: string | null | undefined, addedSec: number): string =>
  `Extend @video_1 forward by ${addedSec} seconds: ${userText(userPrompt)}`

/** HappyWan's prompt: its own reference token (Video1, no space), then what happens next. */
const happywanPrompt = (userPrompt: string | null | undefined, addedSec: number): string =>
  `Continue Video1 forward by ${addedSec} seconds: ${userText(userPrompt)}`

/** The words that close Muse Video 2.0's prompt after the user's text ({@link musePrompt}). */
const MUSE_PROMPT_CLOSE = "same framing, same camera."

/**
 * Muse Video 2.0's prompt (decided 2026-12-20): the lead of the direct probes
 * whose answers were the new seconds alone, "Continue the same shot without any
 * cut: ", then what happens next, then ", same framing, same camera.". It names
 * neither the clip it continues nor a number of seconds: the lead that said
 * "Continue the previous video forward by N seconds" is the one difference from
 * those probes in the runs that came back with the sent clip joined on. The
 * user's own closing punctuation is dropped so the sentence ends once; an empty
 * prompt sends the lead and the close alone. Muse follows its prompt: a prompt
 * that brings in a new subject or place can open on a new shot.
 */
const musePrompt = (userPrompt: string | null | undefined): string => {
  const text = userText(userPrompt).replace(/[\s.,;:!?…]+$/u, "")
  return text === "" ? `Continue the same shot without any cut, ${MUSE_PROMPT_CLOSE}` : `Continue the same shot without any cut: ${text}, ${MUSE_PROMPT_CLOSE}`
}

/** Kling 4's prompt. */
const klingPrompt = (userPrompt: string | null | undefined): string =>
  "Continue @video_1 as one continuous shot, starting exactly where it ends: " + userText(userPrompt)

/** Gemini Omni Flash 1.2's prompt: the user's, as written (fal's extend has no reference syntax). */
const geminiOmniPrompt = (userPrompt: string | null | undefined): string => userText(userPrompt)

/** The stitch of a recipe whose extension opens on the source's last frame: find and drop the duplicate. */
const ANCHORED_STITCH: TailRecipeStitch = {
  smartCut: { framesFromPrev: 8, framesFromNext: 8 },
  fallbackTrims: {
    trimEndFrames: SEEDANCE_2_EXTEND_STITCH.trimTailFrames,
    trimStartFrames: SEEDANCE_2_EXTEND_STITCH.trimHeadFrames,
  },
  audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
}

export const TAIL_RECIPES: Record<TailExtendProvider, TailRecipe> = {
  "seedance-2-5-extend": {
    genModel: "seedance-2-5",
    movChain: true,
    tailSec: SEEDANCE_EXTEND_CONTEXT_MAX_SEC,
    minSourceSec: SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC,
    window: TAIL_RECIPE_WINDOWS["seedance-2-5-extend"],
    startImage: false,
    referenceTaskType: "extend",
    prompt: seedance25Prompt,
    // A declared extension is new footage only: its first frame follows the
    // source's last, it does not repeat it. Nothing is a duplicate, so nothing
    // is searched for or trimmed (a smart cut would "match" two neighbouring
    // frames and cut real footage): a hard cut at the source's end, the sound
    // crossfaded across it.
    stitch: {
      fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 },
      audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
    },
  },
  // Seedance 2.5's recipe on Seedance 2.5 Flash (decided 2026-11-16): the
  // same 10 s window declared as an extension, no start image, the same hard
  // cut. MP4 only (no `movChain`). Its shortest source is Flash's documented
  // 2 s reference video, not the 2.0 family's measured 1.8 s. The tail is
  // fitted to the size and frame rate Flash takes for a reference video by the
  // provider's reference-video re-encode, as every Flash reference video is.
  "seedance-2-5-flash-extend": {
    genModel: "seedance-2-5-flash",
    tailSec: SEEDANCE_EXTEND_CONTEXT_MAX_SEC,
    minSourceSec: SEEDANCE_EXTEND_MIN_SOURCE_SEC["seedance-2-5-flash-extend"],
    window: TAIL_RECIPE_WINDOWS["seedance-2-5-flash-extend"],
    startImage: false,
    referenceTaskType: "extend",
    prompt: seedance25Prompt,
    stitch: {
      fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 },
      audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
    },
  },
  // Seedance 2.5 Flash's recipe on Seedance 2.6 Flash (decided 2026-12-21),
  // served only by a route: the same 10 s window declared as an extension at
  // "adaptive" (the source's own shape), no start image, the same hard cut.
  // MP4 only. Its shortest source is the 2 s reference video the route takes.
  "seedance-2-6-flash-extend": {
    genModel: "seedance-2-6-flash",
    tailSec: SEEDANCE_EXTEND_CONTEXT_MAX_SEC,
    minSourceSec: SEEDANCE_EXTEND_MIN_SOURCE_SEC["seedance-2-6-flash-extend"],
    window: TAIL_RECIPE_WINDOWS["seedance-2-6-flash-extend"],
    startImage: false,
    referenceTaskType: "extend",
    prompt: seedance25Prompt,
    stitch: {
      fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 },
      audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
    },
  },
  "seedance-2-0-extend": {
    genModel: "seedance-2",
    tailSec: 2,
    minSourceSec: SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC,
    window: TAIL_RECIPE_WINDOWS["seedance-2-0-extend"],
    startImage: true,
    prompt: seedance20Prompt,
    stitch: ANCHORED_STITCH,
  },
  // Kling 4.0 refuses a reference clip under 2 s, and a 2 s cut can measure a
  // frame short of it (1.958 s), so a Kling run sends a 3 s tail; a source
  // with between 2 and 3 s of picture sends all of it. Its price rows hold the
  // 3 s, and no shorter tail changes them: Kling bills the seconds added plus
  // the longer of those and the reference, and it adds 3 s or more.
  "kling-4-extend": {
    genModel: "kling-4",
    tailSec: 3,
    minSourceSec: VIDEO_REF_VIDEO_DURATION_LIMITS["kling-4"]!.minSec,
    window: TAIL_RECIPE_WINDOWS["kling-4-extend"],
    startImage: true,
    prompt: klingPrompt,
    stitch: ANCHORED_STITCH,
  },
  // Gemini Omni Flash 1.2 on fal (decided 2026-11-17): the source's last 10 s
  // (the context the model reads), no start image, no declared task type. It
  // returns the clip it was sent with the new seconds joined on, the sent
  // clip's last frames re-rendered for the join, so only what follows the sent
  // clip's picture is kept. That new part is joined onto the source the way
  // PixVerse V6's native extend joins its new seconds: the 8 × 8 smart cut
  // (the re-rendered join can repeat or nearly repeat the source's last
  // frames), no trims when it finds no match, then the new part's leading
  // repeats dropped, with the extends' sound crossfade.
  "gemini-omni-flash-1-2-extend": {
    genModel: "gemini-omni-flash-1-2",
    transport: "fal",
    returnsSentClip: true,
    tailSec: SEEDANCE_EXTEND_CONTEXT_MAX_SEC,
    minSourceSec: GEMINI_OMNI_EXTEND_MIN_SOURCE_SEC,
    window: TAIL_RECIPE_WINDOWS["gemini-omni-flash-1-2-extend"],
    startImage: false,
    prompt: geminiOmniPrompt,
    stitch: {
      smartCut: { framesFromPrev: 8, framesFromNext: 8 },
      fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 },
      audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
      dropLeadingRepeats: true,
    },
  },
  // Seedance 2.5's recipe on HappyWan (decided 2026-12-10): the same 10 s
  // window declared as an extension (HappyWan's `reference_task_type:
  // "extend"`, `buildWan3Request`; the catalog's `recipeTaskTypes`, so only
  // this recipe declares it), no start image, the same hard cut. MP4 only. Its
  // shortest source is HappyWan's shortest reference video, 2 s. Prime's below
  // is the same recipe.
  "happywan-extend": {
    genModel: "happywan",
    tailSec: SEEDANCE_EXTEND_CONTEXT_MAX_SEC,
    minSourceSec: SEEDANCE_EXTEND_MIN_SOURCE_SEC["happywan-extend"],
    window: TAIL_RECIPE_WINDOWS["happywan-extend"],
    startImage: false,
    referenceTaskType: "extend",
    prompt: happywanPrompt,
    stitch: {
      fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 },
      audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
    },
  },
  "happywan-prime-extend": {
    genModel: "happywan-prime",
    tailSec: SEEDANCE_EXTEND_CONTEXT_MAX_SEC,
    minSourceSec: SEEDANCE_EXTEND_MIN_SOURCE_SEC["happywan-prime-extend"],
    window: TAIL_RECIPE_WINDOWS["happywan-prime-extend"],
    startImage: false,
    referenceTaskType: "extend",
    prompt: happywanPrompt,
    stitch: {
      fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 },
      audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
    },
  },
  // Muse Video 2.0 (decided 2026-12-20): the same 10 s window sent as the
  // model's previous video (`previous_video`, `buildMuseVideo2Request`: the
  // declared `extend`, its catalog `recipeTaskTypes`, so only this recipe
  // declares it), no start image, the same hard cut. Its answer has been the
  // new seconds alone and the sent clip with the new seconds after it
  // (measured 2026-12-20), so the run reads which (`mayReturnSentClip`): by
  // its opening frames, then, where they do not settle it, by where the smart
  // cut finds the source's last frame in it, else by its length. Either way
  // the source is kept whole (decided 2026-12-20): a new-only answer is joined
  // onto it as it is (one that runs more than 1.5 s past the seconds added is
  // logged), and a sent-clip-first answer gives up only what follows its copy
  // of the source's last frame. Its shortest source is
  // MUSE_EXTEND_MIN_SOURCE_SEC (the model states none), which also keeps the
  // two readings' lengths apart.
  "muse-video-2-extend": {
    genModel: "muse-video-2",
    mayReturnSentClip: {
      newOnlyPastSec: 1.5,
      // The new part cut from an answer that opens with the sent clip, joined
      // as Gemini Omni Flash 1.2's is: the sent clip comes back re-rendered, so
      // its last frames can repeat or nearly repeat the source's at the join.
      sentClipStitch: {
        smartCut: { framesFromPrev: 8, framesFromNext: 8 },
        fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 },
        audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
        dropLeadingRepeats: true,
      },
    },
    tailSec: SEEDANCE_EXTEND_CONTEXT_MAX_SEC,
    minSourceSec: SEEDANCE_EXTEND_MIN_SOURCE_SEC["muse-video-2-extend"],
    window: TAIL_RECIPE_WINDOWS["muse-video-2-extend"],
    startImage: false,
    referenceTaskType: "extend",
    prompt: musePrompt,
    stitch: {
      fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 },
      audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
    },
  },
}

/**
 * The Extend Video providers that take the user's reference images
 * (`referenceImageUrls` / `connectedReferences`): Seedance's, whose transport
 * seats them beside the last-frame anchor. Kling 4's extend takes none. The
 * route refuses them on any other provider, and the MCP tool names exactly
 * these: one list.
 */
export const EXTEND_REFERENCE_IMAGE_PROVIDERS: readonly SeedanceExtendProvider[] = EXTEND_VIDEO_PROVIDERS.filter(isSeedanceExtendProvider)

/** The refusal for a source shorter than its provider's `minSourceSec`, in the route's and the worker's words alike. */
export function extendSourceTooShortMessage(provider: keyof typeof TAIL_RECIPES, pictureSec: number): string {
  const label = MODEL_CATALOG[provider]?.label ?? provider
  return `Source video is too short to extend: ${label} needs at least ${TAIL_RECIPES[provider].minSourceSec}s of footage to continue from (got ${pictureSec.toFixed(2)}s).`
}

/**
 * Whether an extension's picture is too short to deliver: shorter than half
 * the seconds the run is billed for (`billedSec`). Exactly half is delivered.
 * No picture (none, zero, or a length that does not read) is too short. Such a
 * run fails with a full refund (`extensionTooShortMessage`), so neither the
 * source alone nor the source with the short extension is ever delivered. For
 * every extend that generates its extension: the tail recipes here, and the
 * native extends.
 */
export function extensionTooShort(pictureSec: number | undefined, billedSec: number): boolean {
  return !(pictureSec !== undefined && pictureSec > 0 && pictureSec >= billedSec / 2)
}

/** Seconds as the extend's messages write them: a whole number as it is, else to one decimal. */
const secondsText = (sec: number): string => (Number.isInteger(sec) ? String(sec) : sec.toFixed(1))

/**
 * The failure an extension refused by `extensionTooShort` reports, word for
 * word what the user sees. Its length is rounded down to one decimal, so a
 * refused length never reads as the half that passes (2.46 s of 5 s: "2.4s");
 * the 1e-9 keeps a tenth that floats a hair below itself (2.3 × 10) whole.
 */
export function extensionTooShortMessage(pictureSec: number | undefined, billedSec: number): string {
  const got = Math.floor((pictureSec !== undefined && pictureSec > 0 ? pictureSec : 0) * 10 + 1e-9) / 10
  return `The model returned only ${got.toFixed(1)}s of the ${secondsText(billedSec)}s extension, so nothing was charged. Try again.`
}

/**
 * The seconds of picture a run cuts as its tail from a source whose picture
 * lasts `pictureSec`: the recipe's `tailSec`, or all of a shorter picture (a
 * source between `minSourceSec` and `tailSec`), so the tail always ends on the
 * last frame.
 */
export function tailCutSec(provider: keyof typeof TAIL_RECIPES, pictureSec: number): number {
  return Math.min(TAIL_RECIPES[provider].tailSec, pictureSec)
}

