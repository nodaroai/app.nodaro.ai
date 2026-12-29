/**
 * What a Generate Video run starts from by where its pictures go: the input a
 * wire lands on says so, except for a whole set of pictures (references wherever
 * it lands), for the sources whose picture goes by its kind in a run that no list
 * makes, and on an input that names no place for one (the prompt, Assets).
 */
import { outputPipSourceType } from "@nodaro/shared/entities"
import { IMAGE_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { declaredOutputMediaType, listColumnMediaType } from "@nodaro/shared/video"
import { FRAME_TARGET_HANDLES, parseGroupHandle, referenceModalityForHandle, TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE, TELEGRAM_TRIGGER_NODE_TYPE } from "@nodaro/shared/workflow"
import type { ListWire } from "./node-run-lists"
import { isPictureSet } from "./output-medium"
import { joinsReferences } from "./video-start-outputs"
import { isItemsPip } from "./video-start-rows"
import { countsAsWords, pictureWithNoPlace, placedAs } from "./wire-landing"

/**
 * `frame`: a start or end frame (a lone end frame is sent as the start frame);
 * else `images`: a reference image; else `text`. A primitive, so an editor
 * store selector may return it.
 */
export type VideoRunStart = "frame" | "images" | "text"

/** What a run may start from, the dearest first. */
const DEAREST_FIRST: readonly VideoRunStart[] = ["text", "images", "frame"]

/** The dearest of these starts: text before reference images before a frame. None: undefined. */
export const dearestOf = (starts: ReadonlySet<VideoRunStart | undefined>): VideoRunStart | undefined => DEAREST_FIRST.find((start) => starts.has(start))

/** What a value is where it lands: nothing at all, a value the input does not take, words, or a file. */
export type Landing = "" | "none" | "words" | "image" | "video" | "audio"

const VIDEO = "generate-video"
const isFrameInput = (handle: string): boolean => FRAME_TARGET_HANDLES.has(handle) || handle === "image" // `image` is the start frame's older id, which a run still reads as one.
const namesNoPlace = (handle: string): boolean => handle === "" || handle === "prompt" || handle === "assets"

/** Whether the wire leaves the output that hands on its node's pictures by their kind, not by the input it is on. */
function isPictureOfItsKind(type: string, pip: string | null | undefined): boolean {
  if (type === "group" || type === "collect") return parseGroupHandle(pip) === "image"
  return type === "reference-sheet" || ((type === "meta-ads-scrape" || type === "instagram-scrape") && pip === "image")
}

/** What a video starts from by a value that lands as `lands`, of a run that a list makes (`byRow`) or of one that none does. */
export function startByWire({ edge, source, pip }: Pick<ListWire, "edge" | "source" | "pip">, lands: Landing, byRow: boolean): VideoRunStart {
  if (lands === "" || lands === "none") return "text"
  // A pip that hands on a plain picture although its node makes none (a site's still, a creator's image) is one like an upload's.
  const type = source.type === "site-capture" && !pip ? "upload-image" : outputPipSourceType(source.type, pip)
  const handle = edge.targetHandle ?? ""
  const modality = referenceModalityForHandle(handle)
  if (isPictureSet(type, pip)) return "images"
  // A script's scenes bring their pictures: as references where the input is for words too.
  if (type === "generate-script" && isItemsPip(type, pip)) return lands !== "image" ? "text" : isFrameInput(handle) ? "frame" : modality === "image" || namesNoPlace(handle) || handle === "negative" ? "images" : "text"
  // A message goes by its kind, which comes with the run: words until then. A frame input takes any.
  if ((type === TELEGRAM_TRIGGER_NODE_TYPE || type === TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE) && !FRAME_TARGET_HANDLES.has(handle)) return "text"
  if (isFrameInput(handle)) return "frame"
  if (modality !== null) return modality === "image" ? "images" : "text"
  if (!byRow && isPictureOfItsKind(type, pip)) return "frame"
  if (!namesNoPlace(handle)) return "text"
  if (type === "scene") return pip === "last_frame" ? "frame" : "text"
  if (countsAsWords(placedAs({ type: source.type ?? "", data: source.data }, pip))) return lands === "image" ? "frame" : "text"
  return startWithNoPlace(type, source.data, pip, handle)
}

/**
 * Where a picture goes when the input it lands on names no place for one: an
 * entity's joins the references, any other is the start frame. A port or a List's
 * column is a picture's when it says so.
 */
function startWithNoPlace(type: string, data: unknown, pip: string | null | undefined, handle: string): VideoRunStart {
  if (joinsReferences(type, pip)) return "images"
  if (type === "generate-mask") return pictureWithNoPlace({ type: VIDEO, handle }, pip !== "image") === "main" ? "frame" : "text"
  if (isPictureOfItsKind(type, pip)) return "frame"
  // A 3D render's own output is its clip.
  if (type === "pro-3d-render") return "text"
  const declared = declaredOutputMediaType(type, data, pip) ?? listColumnMediaType(type, data, pip)
  if (declared !== undefined) return declared === "image" ? "frame" : "text"
  return IMAGE_PRODUCER_TYPES.has(type) ? "frame" : "text"
}
