/**
 * Typed request bodies and results for the image routes beside
 * `generate-image`: `image-to-image`, `edit-image`, `split-image` and
 * `generate-mask` — the overloads live on `NodesResource.run` / `runAndWait`.
 *
 * Every vocabulary is the platform's own (`@nodaro/shared`), never a copy:
 * the route Zod enums are built from the same tuples. The field lists are held
 * to the route bodies by `backend/src/routes/__tests__/sdk-image-params-contract.test.ts`.
 */
import type {
  ImageAspectRatio,
  ImageBackground,
  ImageEditProvider,
  ImageOutputFormatRequest,
  ImageSvgLevel,
  ImageEditTargetResolution,
  ImageQuality,
  ImageRenderingSpeed,
  ImageResolution,
  ModifyImageProvider,
  TaskChainedEditProvider,
} from "@nodaro/shared/models"
import type { UpscaleFactor } from "@nodaro/shared/credits"
import type { ImageToImageAttachColumn } from "@nodaro/shared/entities"
import type { GenerateMaskOutput, GenerateMaskRequest } from "@nodaro/shared/media"
import type { GenerationSessionParams, NodeJobOutput, RunNodeAdjustment } from "./nodes.js"

/**
 * What `nodes.run("image-to-image" | "edit-image" | "generate-mask", …)`
 * answers: the job it started. Wait for it with `runAndWait` (or poll
 * `jobs.getStatus(jobId)`).
 */
export type ImageJobStarted = {
  jobId: string
  /** Parameters the server corrected for the chosen model (an aspect ratio it does not draw, …); the run used the corrected values. */
  adjustments?: RunNodeAdjustment[]
  [k: string]: unknown
}

/**
 * Typed request body for `nodes.run("image-to-image", …)` / `runAndWait` —
 * restyle or edit one image with a prompt (`POST /v1/image-to-image`). The
 * completed job writes `imageUrl`. (`modify-image` runs through this route.)
 *
 * Levers a model does not take are corrected to one it does, and reported in
 * the answer's `adjustments` — never rejected. Any other route field passes
 * through.
 */
export interface ImageToImageParams extends GenerationSessionParams {
  /** The source image — a public http(s) URL. */
  imageUrl: string
  prompt: string
  /** The prompt as your user typed it, when `prompt` is a version your app expanded. Stored on the job; never sent to the model. */
  userPrompt?: string
  /** Omitted: the platform's default edit model for the requested `aspectRatio`. */
  provider?: ModifyImageProvider
  /** Extra reference images, up to 13 (15 on GPT Image 2.6, 9 on Seedream 5.5 or FLUX 3 Klein, 4 on Ideogram 4.6 Dev). On models priced per reference, `imageUrl` counts as one. */
  referenceImageUrls?: string[]
  resolution?: ImageResolution
  quality?: ImageQuality
  /** Image background, on the models that take one. On GPT Image `transparent` renders at 1K; Seedream 5.5 renders it at any size, as a PNG. */
  background?: ImageBackground
  /**
   * The file the run writes, on the models that list `outputFormats`:
   * `png` (the default), `jpeg`, `webp`, `gif` (an animation of square frames,
   * 512 pixels a side: the ratio and size do not apply) or `svg` (a vector
   * drawing), or `auto` (Nano Banana 3's default: the model writes a JPEG, or a
   * PNG when the background is transparent). A transparent background is kept
   * only in `png`, `webp` and `auto`. A GIF or an SVG takes no mask. What
   * changed is said in `adjustments`.
   */
  outputFormat?: ImageOutputFormatRequest
  /** A GIF's frames, 2–16 (9 by default); read only with `outputFormat: "gif"`. */
  gifFrames?: number
  /** How long each GIF frame shows, in ms: 20–2000 in steps of 10 (200 by default); read only with `outputFormat: "gif"`. */
  gifFrameDurationMs?: number
  /** An SVG's level of detail, `standard` (default), `detailed` or `max`; read only with `outputFormat: "svg"`. */
  svgLevel?: ImageSvgLevel
  /** 0–1: how far the result may move from the source (taken by the models in `I2I_STRENGTH_SUPPORT`). */
  strength?: number
  /** `"auto"` keeps the source image's shape: on a model without a native auto, and on GPT Image 2.6 (whose own auto renders square), as the model's nearest ratio. */
  aspectRatio?: ImageAspectRatio
  /** Up to 5,000 characters. */
  negativePrompt?: string
  /** A whole number ≥ 0 (taken by the models in `SEED_SUPPORT`). */
  seed?: number
  /** Ideogram's speed tier (the models in `RENDERING_SPEED_SUPPORT`). */
  renderingSpeed?: ImageRenderingSpeed
  /** 0–30: prompt adherence (taken by the models in `GUIDANCE_SCALE_SUPPORT`). */
  guidanceScale?: number
  /**
   * Inpainting mask — white = the area to change, black = keep, aligned to
   * `imageUrl`. Sent to the model as its own mask (in the form that model
   * reads), so only the mask-capable image-to-image models use it (`I2I_MASK_SUPPORT`:
   * `ideogram-edit`, `flux-fill`, `gpt-image-2-6-flare-i2i`,
   * `gpt-image-2-6-sunburst-i2i`, `nano-banana-3`); others ignore it. On GPT
   * Image 2.6 the rest of the picture is kept as it was: the source is pasted
   * back outside the mask, and the result is the source's size: the run keeps
   * the photo's shape and is rendered, and priced, at the size nearest the
   * photo (both reported in `adjustments`). On Nano Banana 3 the run keeps the
   * photo's shape (`aspectRatio` "auto"), sends no `background`, and takes at
   * most 13 images, the source included (a 14th is refused with `400` before
   * anything is charged); the size and price are the run's own. Not with a GIF
   * or an SVG `outputFormat` (`400`). It costs nothing extra and is not an
   * input image.
   * For a mask on any image model, see `GenerateImageParams.maskUrl`.
   */
  maskUrl?: string
  /**
   * One video the model reads as a reference beside the prompt and images, on
   * the models whose `videoReference` (from `models.list`) says so
   * (`nano-banana-3`): an MP4, MOV or WebM file of up to 100 MB and 10 minutes
   * that records its length, as a public http(s) URL to the file itself. A
   * YouTube or other page link is refused: give its video through the Video
   * URL node or as an uploaded file. Refused with `400` before anything is
   * charged on a model that takes no video, beside `maskUrl`, with more than
   * one video, or for a file it cannot use. Costs nothing extra.
   */
  referenceVideoUrls?: string[]
  /** Character Studio: the asset's one-line description (up to 1,000 characters); drafted for you when omitted on the studio path. */
  description?: string
  /** Character Studio: real-life reference photos, up to 5. Used on the studio path only. */
  realLifeRefs?: string[]
  /** Character Studio: with `attachToColumn` and `attachName`, the result is added to this character (one of yours). */
  attachToCharacterId?: string
  attachToColumn?: ImageToImageAttachColumn
  /** 1–200 characters. */
  attachName?: string
  /** Append the character's identity description to the prompt (not on the studio path). Default `false`. */
  injectCharacterContext?: boolean
  [k: string]: unknown
}

/**
 * The fields both forms of an `edit-image` request take. See
 * {@link EditImageParams}.
 */
export interface EditImageCommonParams extends GenerationSessionParams {
  /**
   * The edit instruction. REQUIRED for `nano-banana-edit` and `grok-2-edit`
   * (a `400 validation_error` without one); the upscalers and background
   * removal take none.
   */
  prompt?: string
  /** The prompt as your user typed it. Stored on the job; never sent to the model. */
  userPrompt?: string
  /**
   * The upscale factor. `topaz-image-upscale`: 1, 2 or 4, and it wins over
   * `targetResolution`. `nodaro-image-upscale`: 1, 2, 4 or 8 (default 2; 1 enhances
   * at the same size) — a factor the model does not take is a `400 validation_error`.
   * `nano-banana-3-upscale` takes none (its lever is `targetResolution`).
   */
  upscaleFactor?: UpscaleFactor
  /**
   * The upscalers' output tier. On `nano-banana-3-upscale` it is the target
   * size (2K by default) and its price. On `topaz-image-upscale` it maps to a
   * factor (2K → 2, 4K and 8K → 4) when `upscaleFactor` is absent.
   * `nodaro-image-upscale` ignores it: its price follows the output's size.
   */
  targetResolution?: ImageEditTargetResolution
  /** Corrected per model; dropped for the models that take none (the upscalers, background removal, the Grok task ops). */
  aspectRatio?: ImageAspectRatio
  /** Up to 5,000 characters. */
  negativePrompt?: string
  /** Up to 500 characters. */
  style?: string
  /** A whole number ≥ 0. */
  seed?: number
  /** Up to 13. */
  referenceImageUrls?: string[]
  /** Inpainting mask, passed to the model as its mask; a model that takes none ignores it. */
  maskUrl?: string
  [k: string]: unknown
}

/** An `edit-image` request on an image URL — every provider but the Grok task ops. */
export interface EditImageFromUrlParams extends EditImageCommonParams {
  /** The image to edit — a public http(s) URL. */
  imageUrl: string
  /** Default `recraft-upscale`. */
  provider?: Exclude<ImageEditProvider, TaskChainedEditProvider>
  taskId?: never
}

/**
 * An `edit-image` request on a prior Grok 2 generation — `grok-2-edit` and
 * `grok-2-segment` take that generation's task id instead of an image URL
 * (`TASK_CHAINED_EDIT_PROVIDER_IDS`).
 */
export interface EditImageFromTaskParams extends EditImageCommonParams {
  /** The prior Grok generation's task id — its job's `output_data.providerTaskId`. 1–200 characters. */
  taskId: string
  provider: TaskChainedEditProvider
  imageUrl?: never
  /**
   * `grok-2-edit` only: limit the edit to these segments — the `index` values
   * a `grok-2-segment` run returned, passed through as they are. 1–64 whole
   * numbers ≥ 0.
   */
  maskIndexes?: number[]
}

/**
 * Typed request body for `nodes.run("edit-image", …)` / `runAndWait` —
 * upscale, remove the background, or prompt-edit (`POST /v1/edit-image`).
 * Exactly one source: `imageUrl` for every provider except the Grok task ops,
 * which take `taskId` (and must name their `provider`). The provider defaults
 * to `recraft-upscale`. The completed job writes `imageUrl`.
 *
 * The union is checked when the body is typed as `EditImageParams`
 * (`const params: EditImageParams = …` or `{ … } satisfies EditImageParams`). A
 * body written inline that fails it falls through to the untyped
 * `run(type: string, …)` overload, compiles, and resolves `RunNodeResult`.
 */
export type EditImageParams = EditImageFromUrlParams | EditImageFromTaskParams

/**
 * Typed request body for `nodes.run("split-image", …)` — cut one image into a
 * grid of tiles (`POST /v1/split-image`). Free and SYNCHRONOUS: no job is
 * created, so `runAndWait` does not apply (it would throw: the answer has no
 * `jobId`) and there are no session fields; the answer is the tiles
 * themselves ({@link SplitImageResult}).
 */
export interface SplitImageParams {
  /** The image to cut — a public http(s) URL; at most 60 MB and 100 million pixels (`400 image_too_large`). */
  imageUrl: string
  /** Columns, 1–6. */
  gridCols: number
  /** Rows, 1–6. */
  gridRows: number
  /**
   * One name per tile, row by row (1–36). Must hold exactly
   * `gridCols × gridRows` entries (`gridCols` and `gridRows` each 1–6) — a
   * `400 validation_error` otherwise.
   */
  names: string[]
  /**
   * Where to cut between rows. `"equal"` (the default): rows of the same
   * height. `"gap"`: at the empty band between one row and the next, near
   * the equal line, so uneven rows do not lose a head. Columns are always
   * equal, and an image taller than 8,192 pixels is cut at equal heights.
   * Needs a platform that has it; an older one cuts equal rows and
   * answers no `rowsFound`.
   */
  rowCut?: "equal" | "gap"
  [k: string]: unknown
}

/** One tile of a split — see {@link SplitImageResult}. */
export type SplitImageTile = { name: string; url: string }

/**
 * What `nodes.run("split-image", …)` answers: every tile as a PNG, in `names`
 * order. `rowsFound` comes with `rowCut: "gap"` only: `false` when a boundary
 * had no clear gap and was cut at the equal height, so show the tiles first.
 */
export type SplitImageResult = { images: SplitImageTile[]; rowsFound?: boolean }

/**
 * Typed request body for `nodes.run("generate-mask", …)` / `runAndWait` — a
 * black-and-white mask of the subject a prompt names (`POST /v1/generate-mask`),
 * ready for `maskUrl` on the inpainting routes. The SDK's one way to start it.
 * The completed job writes {@link GenerateMaskJobOutput}.
 *
 * The fields are `@nodaro/shared`'s {@link GenerateMaskRequest} — the route's
 * one wire contract, bounds in `GENERATE_MASK_LIMITS` — plus the session
 * fields every job-creating request takes. Any other route field passes
 * through.
 */
export interface GenerateMaskParams extends GenerateMaskRequest, GenerationSessionParams {
  [k: string]: unknown
}

/**
 * The completed `generate-mask` job's `output_data`: `@nodaro/shared`'s
 * {@link GenerateMaskOutput} — `maskUrl`, the mask PNG (white = the subject),
 * and `imageUrl`, the source passed through unchanged — on top of the common
 * {@link NodeJobOutput} fields.
 */
export type GenerateMaskJobOutput = NodeJobOutput & GenerateMaskOutput
