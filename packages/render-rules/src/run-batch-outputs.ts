/**
 * What the outputs of a node hold after it ran once per item of a list. A
 * picture, a clip, a sound or a text is a value per run, whichever output a
 * wire leaves: both engines gather it from every run. JSON is not. The JSON of
 * a node unit that lines up with its list output (a split picture's layer data)
 * has an entry for each item of every run; any other JSON is the first run's;
 * and a node that writes JSON alone has no value per run at all, so a wire that
 * reads one item per run finds one run's JSON there, or nothing.
 */
import { getOutputType } from "@nodaro/shared/apps"
import { COMPOSER_PLAN_MAP } from "@nodaro/shared/models"
import { FAN_OUT_EACH_HANDLES, isRenderNodeType, listResultsServeHandle, rendersLatestBatch } from "@nodaro/shared/nodes"
import { UNIT_FIRST_RUN_JSON, UNIT_LIST_OUTPUTS } from "./unit-list-outputs.generated"
import { isUseCaseNodeType } from "./use-case-graph"

/** The list output of a node unit whose items this output has one of each for: itself, or the one its JSON lines up with. */
export const listOutputBehind = (type: string, pip: string | null | undefined): string | undefined =>
  UNIT_LIST_OUTPUTS.find((row) => row.type === type && (row.pip === pip || row.aligned?.includes(pip ?? "")))?.pip

/** Whether this is a unit's JSON that lines up with no list: the first run's, however many there were. */
export const holdsFirstRunJson = (type: string, pip: string | null | undefined): boolean =>
  UNIT_FIRST_RUN_JSON.some((row) => row.type === type && row.pip === pip) || (pip === "json" && isUseCaseNodeType(type))

/** Whether what this output lists is the batch of its last run once per item: after a run of its own it holds a value, and no list. */
export const listsItsBatch = (type: string, pip: string | null | undefined): boolean =>
  (Object.hasOwn(FAN_OUT_EACH_HANDLES, type) && listResultsServeHandle(type, pip)) ||
  (rendersLatestBatch(type) && pip !== "json") ||
  UNIT_LIST_OUTPUTS.some((row) => row.type === type && row.take !== undefined && (!pip || row.take === pip))

/** 3D Render Pro makes its film beside the plan. */
const PLANS_WITH_A_FILM: ReadonlySet<string> = new Set(["pro-3d-render"])

const JSON_ALONE_TYPES: ReadonlySet<string> = new Set([
  "audio-sync",
  "composite",
  "describe-to-picker",
  "edit-plan",
  "image-critic",
  "qa-check",
  "silence-detect",
  "ugc-script",
  "video-analysis",
  "video-audit",
  "web-scrape",
  ...Object.keys(COMPOSER_PLAN_MAP).filter((type) => !PLANS_WITH_A_FILM.has(type)),
  ...UNIT_FIRST_RUN_JSON.flatMap(({ type, alone }) => (alone ? [type] : [])),
])

/**
 * Whether the runs of a node write JSON and no picture, clip, sound or text
 * beside it. A type is listed only once that is known of its jobs: the runs of
 * one left out are counted as a value each, the higher of the two numbers.
 */
export const writesJsonAlone = (type: string): boolean => JSON_ALONE_TYPES.has(type)

/** The nodes, beside every render, whose `json` output is one object beside the clip, sound or text they make: after several runs a wire reads the first run's. */
const ONE_OBJECT_TYPES: ReadonlySet<string> = new Set(["collection-write", "content-recipe", "text-to-dialogue", "transcribe"])

/** Whether this output is one object however often the node runs: such a JSON, or a 3D model, which is no value of a list. A step that gathers takes a value of each run in all the same. */
export const isOneObject = (type: string, pip: string | null | undefined): boolean =>
  (pip === "json" && (isRenderNodeType(type) || ONE_OBJECT_TYPES.has(type))) || getOutputType(type) === "model3d"
