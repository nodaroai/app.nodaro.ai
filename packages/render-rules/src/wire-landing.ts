/**
 * Where what a wire hands a run (`wire-reading.ts`) lands: what its source counts as
 * on that input, whether a link among words is a file there, and which value stands
 * where an input holds one.
 */
import { outputPipSourceType } from "@nodaro/shared/entities"
import { AUDIO_PRODUCER_TYPES, IMAGE_PRODUCER_TYPES, isLoneMediaLinkSource, loneMediaUrlKind, VIDEO_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { listColumnMediaType } from "@nodaro/shared/video"
import { FRAME_TARGET_HANDLES, REFERENCE_HANDLE_MAP, fanOutTextFeedsPrompt, fanOutUrlItemIsText, isFanOutUrlItem, parseGroupHandle, referenceModalityForHandle } from "@nodaro/shared/workflow"
import { drivingLinkMedium } from "./driving-item"
import { IMAGE_MODEL3D_IMAGE_INPUTS } from "./image-model3d"
import { UNIT_FILE_INPUTS } from "./unit-file-inputs.generated"
import type { WirePick } from "./wire-reading"

/** One place among a run's inputs that holds one value: a field, or a key (or an index) of a field that holds several. */
export interface PlacedSlot {
  readonly field: string
  readonly key?: string | number
}
/** What a wire put in one of them. */
export interface PlacedValue extends PlacedSlot {
  readonly value: unknown
}

type Fields = Record<string, unknown>
const isSet = (value: unknown): value is object => typeof value === "object" && value !== null
const isSame = (a: PlacedSlot, b: PlacedSlot): boolean => a.field === b.field && a.key === b.key

function valueIn(into: Fields, { field, key }: PlacedSlot): unknown {
  const held = into[field]
  return key === undefined ? held : isSet(held) ? (held as Fields)[key] : undefined
}
function writeIn(into: Fields, { field, key }: PlacedSlot, value: unknown): void {
  if (key === undefined) {
    into[field] = value
    return
  }
  const held = into[field]
  const copy = (Array.isArray(held) ? [...held] : { ...(held as Fields | undefined) }) as Fields
  copy[key] = value
  into[field] = copy
}

/**
 * Places the values one wire hands a run, in order, into the inputs an engine
 * fills. A field that holds one value keeps the wire's first; a list takes every
 * one. `place` is the engine's own code for one value. It returns the slot it
 * filled where that is a key of a field (a component's port, a layer of an
 * overlay, a UGC input): nothing here can tell such a field from a list that grew.
 * It writes a changed list or map as a copy, never in place.
 *
 * Returns what this wire put in the slots that hold one value, or would have put
 * there had no wire stood in them before it, so that a wire whose list makes the
 * runs can be given the last word (`writePlaced`).
 */
export function placeWire<I extends object>(inputs: I, values: readonly string[], place: (into: I, value: string, index: number) => PlacedSlot | void): readonly PlacedValue[] {
  const into = inputs as Fields
  const own: PlacedValue[] = []
  let took = false
  values.forEach((value, index) => {
    const before = { ...into }
    // A value of this wire already stands in its slot: the next one adds to lists only.
    const isFull = own.length > 0
    const slot = place(inputs, value, index)
    const filled: PlacedSlot[] = Object.keys(into)
      .filter((field) => !Object.is(into[field], before[field]) && !isSet(into[field]))
      .map((field) => ({ field }))
    if (slot && !filled.some((one) => isSame(one, slot)) && !Object.is(valueIn(into, slot), valueIn(before, slot))) filled.push(slot)
    took ||= filled.length > 0 || Object.keys(into).some((field) => !Object.is(into[field], before[field]))
    for (const each of filled) {
      if (!isFull) own.push({ ...each, value: valueIn(into, each) })
      else if (each.key === undefined && !(each.field in before)) delete into[each.field]
      else if (each.key !== undefined && !isSet(before[each.field])) delete into[each.field]
      else writeIn(into, each, valueIn(before, each))
    }
  })
  if (took || values.length === 0) return own
  // Nothing took it: a wire drawn earlier stands there, which no later one moves.
  const alone: Fields = {}
  const slot = place(alone as I, values[0]!, 0)
  const fields = Object.keys(alone).filter((field) => !isSet(alone[field])).map((field): PlacedValue => ({ field, value: alone[field] }))
  return slot && !fields.some((one) => isSame(one, slot)) ? [...fields, { ...slot, value: valueIn(alone, slot) }] : fields
}

/** Writes what a wire placed once more, after every other wire: the last word. */
export function writePlaced(inputs: object, placed: readonly PlacedValue[]): void {
  for (const { value, ...slot } of placed) writeIn(inputs as Fields, slot, value)
}

type Medium = "image" | "video" | "audio"
type OnInput = { readonly type: string; readonly handle: string | null | undefined }

const UPLOAD_OF: Readonly<Record<string, string>> = { image: "upload-image", video: "upload-video", audio: "upload-audio", text: "text-prompt" }
/** Steps whose pips are named by what leaves them. */
const PIP_NAMES_ITS_KIND: ReadonlyMap<string, readonly string[]> = new Map([
  ["meta-ads-scrape", ["image", "video", "text"]],
  ["instagram-scrape", ["image", "video", "text"]],
  ["split-media", ["video", "audio"]],
])
const AGGREGATES: ReadonlySet<string> = new Set(["group", "collect"])

/**
 * What a source counts as on the input its wire is on: a plain upload of its kind,
 * or a Text, where its pip or its column names a kind; else its own type. The
 * picture pip of a node unit is the engine's to tell, and so is an older wire that
 * names no pip, but for a Site Capture's, which hands on its still.
 */
export function placedAs(source: { readonly type: string; readonly data?: unknown }, pip: string | null | undefined): string {
  const { type, data } = source
  const byPip = outputPipSourceType(type, pip)
  if (byPip && byPip !== type) return byPip
  const lane = AGGREGATES.has(type) ? parseGroupHandle(pip) : undefined
  if (lane) return UPLOAD_OF[lane]!
  if (pip && PIP_NAMES_ITS_KIND.get(type)?.includes(pip)) return UPLOAD_OF[pip]!
  if (type === "site-capture" && !pip) return "upload-image"
  // The panels of a sheet and a render's stills are whole sets, which the engines place as such.
  if (type === "reference-sheet" && pip === "sheet") return "upload-image"
  const column = listColumnMediaType(type, data, pip)
  return column ? UPLOAD_OF[column]! : type
}

export const LISTS_WORDS: ReadonlySet<string> = new Set(["list", "filter-list", "sort-list", "merge-lists", "deduplicate", "selector", "json-process", "extract-field", "split-text", "text-prompt"])
/** Whether what `placedAs` names is words, a link among which may be a file where it lands (`linkLandsAs`). */
export const countsAsWords = (type: string): boolean => LISTS_WORDS.has(type) || isLoneMediaLinkSource(type)

const TAKES_FILES_AND_WORDS: ReadonlySet<string> = new Set(["", "prompt", "in", "assets", "look"])
/** The inputs for a file that `REFERENCE_HANDLE_MAP` and `FRAME_TARGET_HANDLES` do not name; those below may carry a number. */
const FILE_INPUTS: ReadonlySet<string> = new Set([
  "images", "reference", "ref-image", "ref-video", "ref-audio", "prev_last_frame", "mask", "mask-video", "marked", "base", "background", "background-video", "face",
  "videos", "photo", "product", "styleImage", "subjectImage", "media", "introCard", "clip", "clips", "sources", "music", "masterAudio",
  ...IMAGE_MODEL3D_IMAGE_INPUTS,
])
const NUMBERED_FILE_INPUT = /^(?:image|video|audio|overlay|screenshot|productImage)\d*$/
/** Steps whose In is a file and nothing else, with what a link is there when its ending does not say. */
const IN_IS_A_FILE: ReadonlyMap<string, Medium> = new Map([
  ...["trim-video", "loop-video", "resize-video", "extract-frame", "extract-audio", "add-captions", "combine-videos", "merge-video-audio", "replace-audio", "transcode-video", "speed-ramp", "fade-video", "manual-edit"]
    .map((type): [string, Medium] => [type, "video"]),
  ...["trim-audio", "combine-audio", "mix-audio", "audio-fx", "adjust-volume", "pitch-tempo", "silence-detect"].map((type): [string, Medium] => [type, "audio"]),
  ["image-collage", "image"],
  ["save-to-storage", "image"],
  ...UNIT_FILE_INPUTS,
])
/** Inputs on which the address of a page is what the step reads. */
const READS_A_PAGE: ReadonlyMap<string, readonly string[]> = new Map([["llm-chat", ["", "prompt"]], ["video-analysis", ["video"]]])

const takesAFile = (handle: string): boolean =>
  Object.hasOwn(REFERENCE_HANDLE_MAP, handle) || FRAME_TARGET_HANDLES.has(handle) || FILE_INPUTS.has(handle) || NUMBERED_FILE_INPUT.test(handle)
const kindTakenBy = (handle: string): Medium => (/video|clip|sources|introCard/i.test(handle) ? "video" : /audio|music/i.test(handle) ? "audio" : "image")

/**
 * What a lone link out of a list of words is where it lands: the file it links to,
 * the words it is, or both. Asked only for a value that `isFanOutUrlItem` calls a
 * link. `makesTheRuns`: its list supplies the item of each run, and a link that
 * does not say its kind is then a picture, as it is to the run itself.
 */
export function linkLandsAs(link: string, target: OnInput, makesTheRuns: boolean): { readonly file?: Medium; readonly words: boolean } {
  const handle = target.handle ?? ""
  const takesBoth = TAKES_FILES_AND_WORDS.has(handle)
  if (fanOutUrlItemIsText(target.type, handle) || !(takesBoth || takesAFile(handle))) return { words: true }
  const medium = drivingLinkMedium(link) ?? "image"
  const saysItsKind = medium !== "image" || loneMediaUrlKind(link) === "image"
  if (!saysItsKind && READS_A_PAGE.get(target.type)?.includes(handle)) return { words: true }
  const onlyFor = !takesBoth ? kindTakenBy(handle) : handle === "in" || handle === "" ? IN_IS_A_FILE.get(target.type) : undefined
  if (onlyFor) return { file: saysItsKind ? medium : onlyFor, words: false }
  return saysItsKind || makesTheRuns ? { file: medium, words: true } : { words: true }
}

/**
 * Whether the item a run is made for is its prompt too. Not where its list is on an
 * input whose words go elsewhere, nor for a link that is a file there. A link on the
 * Voice of a Suno node is neither: that input takes a voice, and the prompt stays.
 */
export function isPromptOfRun(item: string, target: OnInput): boolean {
  if (!fanOutTextFeedsPrompt(target.type, target.handle)) return false
  if (!isFanOutUrlItem(item)) return true
  const isOnAVoice = target.handle === "voice" && target.type.startsWith("suno-")
  return !isOnAVoice && !linkLandsAs(item, target, true).file
}

/** `value` when it is an address, as an input for a file takes it; its kind is not judged. */
export function fileAddress(value: string | undefined): string | undefined {
  const address = value?.trim()
  return address && (isFanOutUrlItem(address) || /^(?:data:|blob:|\/)\S*$/.test(address)) ? address : undefined
}

/** Whether an input takes a file and nothing else. */
export const isOnlyForAFile = (type: string, handle: string | null | undefined): boolean => !linkLandsAs("https://file.invalid/a.png", { type, handle }, false).words

const LOOKS_AT: Readonly<Record<Medium, string>> = { image: "references", video: "reference-videos", audio: "reference-audio" }

/**
 * Where Generate Text looks at a file that its Prompt or its References brings: a
 * picture, a clip and a sound each on the input of its own kind, which a link's
 * ending says before the type its source counts as. Undefined for words, for any
 * other input and for any other node: the wire then lands where it is drawn.
 */
export function lookedAtOn(target: OnInput, countsAs: string, value: string): { readonly medium: Medium; readonly handle: string } | undefined {
  const isOnPrompt = !target.handle || target.handle === "prompt"
  if (target.type !== "llm-chat" || !(isOnPrompt || target.handle === "references") || !fileAddress(value)) return undefined
  const made: Medium | undefined = VIDEO_PRODUCER_TYPES.has(countsAs) ? "video" : AUDIO_PRODUCER_TYPES.has(countsAs) ? "audio" : IMAGE_PRODUCER_TYPES.has(countsAs) ? "image" : undefined
  // A link out of a step that writes is words on the Prompt: the page to read.
  if (isOnPrompt && !made) return undefined
  const said = drivingLinkMedium(value)
  const medium = said && said !== "image" ? said : made
  return medium && { medium, handle: LOOKS_AT[medium] }
}

/** The nodes that hold references by the kind; they share the names of their inputs. */
const HOLDS_REFERENCES: ReadonlySet<string> = new Set(["generate-video", "generate-video-pro", "image-to-video"])
/** The inputs on which a Group hands on every member of a kind without being told to. */
const takesEveryMember = ({ type, handle }: OnInput): boolean => HOLDS_REFERENCES.has(type) && referenceModalityForHandle(handle) !== null

/**
 * The pick a wire is read with: what is saved on it. One case differs: a Group or
 * a Collect with no mode, or on Selected, hands the reference inputs of a video
 * every member, as a Bundle does.
 */
export function pickOnWire(source: { readonly type: string }, target: OnInput, pick: WirePick | undefined): WirePick | undefined {
  const isUnset = (pick?.outputMode ?? "last") === "last"
  return isUnset && AGGREGATES.has(source.type) && takesEveryMember(target) ? { ...pick, outputMode: "all" } : pick
}

const PICTURES_ARE_REFERENCES: ReadonlySet<string> = new Set(["generate-image", "reference-board", "video-to-video", "switchx", "modify-image", "edit-image", "image-to-image"])
const PLACELESS: ReadonlySet<string> = new Set(["prompt", "assets", "look"])

/** What a picture is on an input that names no place for it: the one the node works on, a reference, or, of a mask, nothing. */
export function pictureWithNoPlace(target: OnInput, isMask: boolean): "main" | "reference" | "none" {
  if (isMask && PLACELESS.has(target.handle ?? "")) return "none"
  return PICTURES_ARE_REFERENCES.has(target.type) ? "reference" : "main"
}
