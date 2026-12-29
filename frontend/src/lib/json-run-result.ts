// @registry-enumerates JSON_RUN_RESULT_TYPES carries every worker node unit whose outputs are JSON (look) or a 3D model
// (unitSideRunFields / unitSideJobFields / unitSideBatchFields / unitBatchClearFields land the side outputs of the one node unit a lane writes — unitDefinitionOf(nodeType))
import { editPlanResultPatch, unwrapEditPlanOutput } from "@nodaro/shared/edl"
import { telegramPostsFrom } from "@nodaro/shared/social"
import { COLLECTION_READ_TYPE, collectionReadOutputText } from "@nodaro/render-rules"
import { UNIT_NODE_DEFINITIONS, unitDefinitionOf } from "./unit-definitions"
import { composeSet, UNIT_MODEL_RESULT_FIELD, unitBatchClearPatch, unitJsonRunPatch, unitJsonWorkers, unitModelRunPatch, unitModelWorkers, unitSideBatchPatch, unitSideJobPatch, unitSideRunPatch } from "./unit-compose"

/**
 * A finished node's JSON result, under the fields its card and its output
 * handles read — ONE mapping for every lane that lands a run's result on a
 * node:
 *   - the live server run (`run-handlers.ts :: syncNodeStatesToStore`),
 *   - the two load-time lanes (`use-workflow-persistence.ts ::
 *     applyBackendExecutionState` for a run still going when the editor
 *     reopens, `applyCompletedExecutionResults` for one that ended while it was
 *     closed),
 *   - a job poll restored after a reload (`run-handlers.ts ::
 *     applyRestoredJobCompletion`), the recovery of a single-node job that
 *     finished while the editor was closed (`reconcile-completed-jobs.ts ::
 *     buildCompletedResultPatch`) and the persisted-run-state lane
 *     (`use-workflow-persistence.ts :: syncNodeResultsFromDB`).
 *
 * In the three lanes that land a server run (the live run and the two
 * load-time lanes), as in the two job restores, a type listed here takes this
 * mapping ONLY — never the lane's generic media / text / list writes — so a
 * server run writes
 * exactly what the node's canvas run writes (decided 2026-10-05). The generic
 * text write used to add a text history to `generatedResults` (and a list of
 * links one entry per link) that no canvas run writes, which the list readers
 * then preferred over the node's own list. `json-run-result-canvas-shape.test.ts`
 * runs each type's real canvas executor and fails on any field a server-run
 * lane writes that it does not.
 *
 * The lanes used to map media URLs, text and a few named outputs and never
 * `json`. So a workflow run (Run, Run from here, a reopen after either) left
 * Edit Plan's plan, Transcribe's transcript and Silence Detect's ranges on the
 * canvas as the last CANVAS run had left them, or empty — and the next Run from
 * here seeded the orchestrator from that stale value, because the server reads
 * these nodes' saved output back from the very fields written here
 * (`output-extractor.ts :: extractSavedNodeOutput`). The canvas run's own write
 * (execute-node.ts) is the shape each type follows.
 *
 * The types whose whole result is json on `generatedJson` are here; Transcribe,
 * whose result is a text AND a json on each take; and three whose result lives
 * under a field of its own (decided 2026-10-05): Describe to Picker's picker
 * json (`generatedPickerJson`), JSON Process's value (`processedResult`) and
 * Extract Field's text, list and json (`extractedText`, `__listResults`,
 * `generatedJson`) — each as its canvas run writes it. Other json producers
 * keep a mapping of their own that already reaches every lane: Camera Switch
 * (`perHandleRunFields`), Apply EDL (`applyEdlRunCutFields`), Content Recipe /
 * Ideas (`contentRunResultPatch`), the scrapers and Social Search
 * (`scrapeServerRunPatch`). The census test (`json-run-result-census.test.ts`)
 * holds every node type whose saved json the server reads against these, from
 * a list a backend test computes.
 */
export const JSON_RUN_RESULT_TYPES: ReadonlySet<string> = composeSet("JSON_RUN_RESULT_TYPES", new Set<string>([
  "edit-plan",
  "transcribe",
  "silence-detect",
  "audio-sync",
  "video-analysis",
  "video-audit",
  "describe-to-picker",
  "json-process",
  "extract-field",
  // Telegram Channel Feed: the posts on generatedJson, their digest on generatedText.
  "telegram-channel-feed",
  // Collections: Read Collection's records on generatedJson, their digest on generatedText;
  // Save to Collection's saved record on generatedJson, its headline on generatedText.
  "collection-read",
  "collection-write",
  // The post readers: the posts on generatedJson, their digest on generatedText.
  "inspiration-read",
  "competitor-read",
  // Text to Dialogue: the audio AND, on a model that returns timings, the
  // Transcript (its `json` handle) — on generatedJson and on the take, as the
  // canvas run writes them (execute-node.ts).
  "text-to-dialogue",
  // Speaker Frames: the stored face-track file's descriptor on generatedJson.
  "speaker-frames",
  // …and every worker node unit whose outputs are JSON: each output's value on
  // its own field (unitJobLanding), from the job row or the node output's
  // per-pip carrier `unitOutputs`.
  // …and every worker node unit whose result is a 3D model file (decided
  // 2026-12-27): its model fields on `generatedModel`, the model file on its
  // output's field (unitModelRunPatch), from the job row or the node output.
]), [...unitJsonWorkers(UNIT_NODE_DEFINITIONS), ...unitModelWorkers(UNIT_NODE_DEFINITIONS)].map((u) => u.type))

/** The JSON worker unit of `nodeType`, if it is one. */
function jsonUnitOf(nodeType: string | null | undefined) {
  const u = typeof nodeType === "string" ? unitDefinitionOf(nodeType) : undefined
  return u && unitJsonWorkers([u]).length > 0 ? u : undefined
}

/** The 3D model worker unit of `nodeType`, if it is one. */
function modelUnitOf(nodeType: string | null | undefined) {
  const u = typeof nodeType === "string" ? unitDefinitionOf(nodeType) : undefined
  return u && unitModelWorkers([u]).length > 0 ? u : undefined
}

/**
 * The field that says "this node holds a result" — what the saved-output
 * reader reads first (`output-extractor.ts :: extractSavedNodeOutput`).
 * `generatedJson` for every type not listed.
 */
const RESULT_FIELD: Readonly<Record<string, string>> = {
  "describe-to-picker": "generatedPickerJson",
  "json-process": "processedResult",
  "extract-field": "extractedText",
}

export function isJsonRunResultType(nodeType: string | null | undefined): boolean {
  return typeof nodeType === "string" && JSON_RUN_RESULT_TYPES.has(nodeType)
}

/** What a lane reads off a finished run: the orchestrator's node output
 *  (`NodeExecutionState.output`). A job row's `output_data` goes through
 *  {@link jobRunOutput} first. */
export interface JsonRunOutput {
  readonly json?: unknown
  /** Transcribe: the plain transcript. */
  readonly text?: unknown
  /** Text to Dialogue: the rendered audio (its json is the model's timings). */
  readonly audioUrl?: unknown
  /** Transcribe: the detected language (a job row carries it; a node output
   *  does not, and the transcript json does). */
  readonly language?: unknown
  /** Video Audit's fix-and-disclose report. Only a job row carries it — the
   *  orchestrator never promotes it onto the node output (it is node-local UI,
   *  not a graph output). */
  readonly report?: unknown
  /** Extract Field: the newline-joined values (its `text` handle). */
  readonly extractedText?: unknown
  /** JSON Process: the filtered / transformed value. */
  readonly processedResult?: unknown
  /** Extract Field (List) / JSON Process: one item per value. */
  readonly listResults?: unknown
  /** Extract Field (List): the same list, one entry per array element. */
  readonly alignedListResults?: unknown
  /** A JSON worker unit: its values by output id — the server's per-pip
   *  carrier (each a JSON string), or a job row's output_data. */
  readonly unitOutputs?: unknown
  /** A 3D model unit: the model fields (`Model3dJobOutput`), as the job row and the node output both carry them. */
  readonly modelUrl?: unknown
  readonly modelArchiveUrl?: unknown
  readonly modelFormat?: unknown
  readonly modelFileName?: unknown
  readonly modelBytes?: unknown
  readonly modelPreviewable?: unknown
}

/** The run a Transcribe take records. */
export interface JsonRunTake {
  /** The node's data now — the takes it already holds. */
  readonly data?: Readonly<Record<string, unknown>>
  /** The job the run was. Two landings of one job make one take. */
  readonly jobId?: string
  /** When the run ended (the take's timestamp). */
  readonly timestamp?: string
}

/**
 * A job row's `output_data` as the run's node output — the json half of the
 * backend's `buildNodeOutputFromJobData`. Edit Plan's plan sits at the TOP of
 * its output_data and is unwrapped here, exactly once: `unwrapEditPlanOutput`
 * is not idempotent on a Clips plan's bare `Edl[]` (it would spread it into
 * numeric keys), so it must never run on a node output's `json`.
 */
export function jobRunOutput(nodeType: string | null | undefined, outputData: unknown): JsonRunOutput {
  if (!outputData || typeof outputData !== "object") return {}
  const o = outputData as Record<string, unknown>
  // A JSON worker unit writes each output's value under the output's id.
  if (jsonUnitOf(nodeType)) return { unitOutputs: o }
  // A 3D model unit's row carries the model fields a node output carries, under the same names.
  if (modelUnitOf(nodeType)) return o
  if (nodeType === "edit-plan") return { json: unwrapEditPlanOutput(o) }
  // Text to Dialogue: the worker writes the timings as `transcript` (the public
  // job-output key) — the backend's buildNodeOutputFromJobData reads it as json.
  if (nodeType === "text-to-dialogue") return { json: o.transcript, audioUrl: o.audioUrl }
  // Read Collection stores its records and the digest format, not the digest:
  // derived here as every server reader derives it (an older row keeps its text).
  if (nodeType === COLLECTION_READ_TYPE) return { json: o.json, text: collectionReadOutputText(o) }
  return { json: o.json, text: o.text, language: o.language, report: o.report }
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null

/** A Transcribe take, as the canvas run writes it (execute-node.ts). */
interface TranscribeTake {
  readonly text: string
  readonly language: string
  readonly jobId: string
  readonly timestamp: string
  readonly transcript?: unknown
}

function transcribeLanguage(output: JsonRunOutput): string {
  if (typeof output.language === "string" && output.language) return output.language
  const fromJson = isObject(output.json) ? (output.json as { language?: unknown }).language : undefined
  return typeof fromJson === "string" && fromJson ? fromJson : "unknown"
}

/**
 * Transcribe's result: the text, the transcript json, and a TAKE carrying
 * both. The take is what matters most: both engines read a Transcribe's json
 * as the ACTIVE take's `transcript` before `generatedJson`, so a take without
 * one hands the next node whatever an earlier take or the bare field held.
 */
function transcribePatch(output: JsonRunOutput, take: JsonRunTake): Record<string, unknown> | undefined {
  const text = typeof output.text === "string" && output.text.trim() ? output.text : undefined
  const transcript = isObject(output.json) ? output.json : undefined
  if (!text) return transcript ? { generatedJson: transcript } : undefined
  const prev = Array.isArray(take.data?.generatedResults) ? (take.data.generatedResults as TranscribeTake[]) : []
  const jobId = take.jobId ?? ""
  const already = prev.findIndex((r) => (jobId ? r.jobId === jobId : r.text === text))
  const landed: TranscribeTake = {
    text,
    language: transcribeLanguage(output),
    jobId,
    timestamp: take.timestamp ?? new Date().toISOString(),
    ...(transcript ? { transcript } : {}),
  }
  if (already < 0) {
    return { generatedText: text, generatedJson: transcript, generatedResults: [landed, ...prev], activeResultIndex: 0 }
  }
  // This run landed before (a second look at the same run): the node has moved
  // on from it as the person chose, so only the transcript an older landing
  // left off its take is added.
  if (!transcript || prev[already]!.transcript !== undefined) return undefined
  return { generatedResults: prev.map((r, i) => (i === already ? { ...r, transcript } : r)) }
}

/** A Text to Dialogue take, as the canvas run writes it (poll-job's result plus its own `transcript`). */
interface DialogueTake {
  readonly url: string
  readonly jobId: string
  readonly timestamp: string
  readonly transcript?: unknown
}

/**
 * Text to Dialogue's result: the audio, the Transcript its model returned (or
 * none — a model without timings), and a TAKE carrying both. `generatedJson`
 * is ALWAYS written when the audio landed, so a run without timings clears an
 * earlier run's transcript (both engines read the ACTIVE take's `transcript`
 * first, then the bare field — a stale bare field would time captions by
 * another render). An output with no audio is a census probe: the json alone.
 */
function dialoguePatch(output: JsonRunOutput, take: JsonRunTake): Record<string, unknown> | undefined {
  const transcript = isObject(output.json) ? output.json : undefined
  const url = typeof output.audioUrl === "string" && output.audioUrl ? output.audioUrl : undefined
  if (!url) return transcript ? { generatedJson: transcript } : undefined
  const prev = Array.isArray(take.data?.generatedResults) ? (take.data.generatedResults as DialogueTake[]) : []
  const jobId = take.jobId ?? ""
  const already = prev.findIndex((r) => (jobId ? r.jobId === jobId : r.url === url))
  if (already >= 0) {
    // This run landed before (a second look at the same run): only a transcript
    // an older landing left off its take is added.
    if (!transcript || prev[already]!.transcript !== undefined) return undefined
    return { generatedResults: prev.map((r, i) => (i === already ? { ...r, transcript } : r)) }
  }
  const landed: DialogueTake = {
    url,
    timestamp: take.timestamp ?? new Date().toISOString(),
    jobId,
    ...(transcript ? { transcript } : {}),
  }
  return { generatedAudioUrl: url, generatedJson: transcript, generatedResults: [landed, ...prev], activeResultIndex: 0 }
}

const stringList = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : undefined

/**
 * Extract Field, as its canvas run writes it: the text, the list in List mode
 * and the value in JSON mode — the other two cleared, so a mode switched since
 * an earlier run leaves nothing of it behind.
 */
function extractFieldPatch(output: JsonRunOutput): Record<string, unknown> | undefined {
  if (typeof output.extractedText !== "string") return undefined
  return {
    extractedText: output.extractedText,
    __listResults: stringList(output.listResults),
    __alignedListResults: stringList(output.alignedListResults),
    generatedJson: output.json,
  }
}

/** JSON Process, as its canvas run writes it: the value and one item per element. */
function jsonProcessPatch(output: JsonRunOutput): Record<string, unknown> | undefined {
  if (output.processedResult === undefined) return undefined
  return { processedResult: output.processedResult, __listResults: stringList(output.listResults) ?? [] }
}

/**
 * The node-data patch for a finished run's json, or `undefined` for a node
 * type this mapping does not cover and for an output with no result to land.
 * In a lane that lands a server run it is the node's WHOLE result patch (beside
 * the status), never mixed with the lane's generic writes.
 */
export function jsonRunResultPatch(
  nodeType: string | null | undefined,
  output: JsonRunOutput | null | undefined,
  take: JsonRunTake = {},
): Record<string, unknown> | undefined {
  if (!output || !isJsonRunResultType(nodeType)) return undefined
  const unit = jsonUnitOf(nodeType)
  if (unit) return unitJsonRunPatch(unit, output)
  const modelUnit = modelUnitOf(nodeType)
  if (modelUnit) return unitModelRunPatch(modelUnit, output)
  if (nodeType === "transcribe") return transcribePatch(output, take)
  if (nodeType === "text-to-dialogue") return dialoguePatch(output, take)
  if (nodeType === "extract-field") return extractFieldPatch(output)
  if (nodeType === "json-process") return jsonProcessPatch(output)
  if (nodeType === "telegram-channel-feed") {
    // The posts beside their digest — exactly what the canvas run writes (execute-node.ts).
    const posts = telegramPostsFrom(output.json)
    if (posts.length === 0) return undefined
    return { generatedJson: posts, ...(typeof output.text === "string" ? { generatedText: output.text } : {}) }
  }
  if (nodeType === "collection-read") {
    // The records beside their digest — what the canvas run writes (execute-node.ts).
    if (!Array.isArray(output.json)) return undefined
    return { generatedJson: output.json, ...(typeof output.text === "string" ? { generatedText: output.text } : {}) }
  }
  if (nodeType === "inspiration-read" || nodeType === "competitor-read") {
    // The posts beside their digest — what the canvas run writes (execute-node.ts).
    // An empty read writes [] too, so the card says "no posts" instead of keeping the last run's.
    if (!Array.isArray(output.json)) return undefined
    return { generatedJson: output.json, ...(typeof output.text === "string" ? { generatedText: output.text } : {}) }
  }
  if (nodeType === "collection-write") {
    // The one record saved, beside its headline.
    if (!isObject(output.json)) return undefined
    return { generatedJson: output.json, ...(typeof output.text === "string" ? { generatedText: output.text } : {}) }
  }
  if (!isObject(output.json)) return undefined
  if (nodeType === "describe-to-picker") {
    // The run's gaps never reach the job row or the node output (the route
    // records them server-side), so an earlier canvas run's are cleared rather
    // than left beside a picker json they do not describe.
    // The run id makes a server run an upstream change for every wired picker
    // (use-picker-json-consumer.ts), as the canvas run's job id does.
    return { generatedPickerJson: output.json, generatedPickerRunId: take.jobId, generatedGaps: undefined }
  }
  if (nodeType === "video-audit") {
    // The report travels beside the corrected analysis, so the node never
    // renders a payload with an earlier run's disclosure strip. A node output
    // carries no report: the strip is cleared rather than left stale, and the
    // lanes read it back off the job row (lib/audit-report-recovery.ts).
    return { generatedJson: output.json, lastAuditReport: isObject(output.report) ? output.report : undefined }
  }
  // Edit Plan: a different plan clears the person's review of the old one; the
  // same plan landing again keeps it (decided 2026-10-05). `take.data` is the
  // node's data now, the review included.
  if (nodeType === "edit-plan") return { ...editPlanResultPatch(output.json, take.data?.editedEdl) }
  return { generatedJson: output.json }
}

/**
 * The side outputs a lane lands beside a node unit's media take (a list output,
 * JSON beside the media — `unitSideOutputs`), from a server run's node output:
 * the JSON pips off `unitOutputs`, the list pips off `unitLists`. Such a unit is
 * NOT a JSON run result type: the lane writes its media take as for any media
 * node, then these — on the node AND on the take it writes, as the canvas run
 * does (`runProcessingNode`). A side output the output does not carry is
 * written as undefined, so an earlier run's never stays beside this take.
 * Undefined for every other node type.
 */
export function unitSideRunFields(
  nodeType: string | null | undefined,
  // Any lane's node output: its side outputs ride on `unitOutputs` / `unitLists` / `unitListsNotSaved` when it carries them.
  output: object | null | undefined,
): Record<string, unknown> | undefined {
  const unit = typeof nodeType === "string" ? unitDefinitionOf(nodeType) : undefined
  return unit ? unitSideRunPatch(unit, output as { readonly unitOutputs?: unknown; readonly unitLists?: unknown; readonly unitListsNotSaved?: unknown } | null | undefined) : undefined
}

/**
 * The node-only patch a lane lands beside a SINGLE run of a node unit whose
 * take carries side outputs (`unitBatchClearPatch`): the batch of an earlier
 * run once per upstream item is over — its fields emptied, never left for the
 * take pip and the side pips' lists to read. `output` is the run's node output
 * or job row; one carrying `listResults` is a batch and clears nothing.
 * Undefined for every other node type and for a batch. Every lane that lands
 * `unitSideRunFields` / `unitSideJobFields` on the node lands this beside it
 * (run-result-identity-sites.test.ts).
 */
export function unitBatchClearFields(nodeType: string | null | undefined, output: unknown): Record<string, undefined> | undefined {
  const unit = typeof nodeType === "string" ? unitDefinitionOf(nodeType) : undefined
  return unit ? unitBatchClearPatch(unit, output) : undefined
}

/** `unitSideRunFields` from a job row's `output_data` (each side output's value under its id): a restored poll, a reconciled job. */
export function unitSideJobFields(nodeType: string | null | undefined, outputData: unknown): Record<string, unknown> | undefined {
  const unit = typeof nodeType === "string" ? unitDefinitionOf(nodeType) : undefined
  return unit ? unitSideJobPatch(unit, outputData) : undefined
}

/**
 * A node unit with side outputs that a canvas run ran once per upstream item
 * (list-execution.ts): the node's side fields after the batch — every row's,
 * row-aligned (`unitSideBatchPatch`: the rule the server's fan-out output
 * applies, so a wire reads the same whole on both engines). `takes[i]` is row
 * i's take as its poll landed it (its own side fields), undefined for a row
 * that made none. Undefined for every other node type.
 */
export function unitSideBatchFields(
  nodeType: string | null | undefined,
  takes: ReadonlyArray<object | null | undefined>,
): Record<string, unknown> | undefined {
  const unit = typeof nodeType === "string" ? unitDefinitionOf(nodeType) : undefined
  return unit ? unitSideBatchPatch(unit, takes) : undefined
}

/**
 * A node unit with side outputs that a server run ran once per upstream item:
 * each row's take carries THAT row's side outputs. The server writes them as
 * `listResultSideOutputs`, row-aligned with `listResults` (each
 * `{ unitLists?, unitOutputs?, unitListsNotSaved? }`, null where the row carries none —
 * backend fan-out-result.ts); this looks a row up by its URL (the first row with
 * it wins, as `videoOverlayListRowFields` does) and maps it as
 * `unitSideRunFields` maps a node output. A row with none, or a URL no row
 * names, gets the all-null patch — never no keys, which a take reader would
 * fill from the node's fields (the batch's whole). The three lanes that build
 * fan-out rows (the live sync and both load-time lanes) spread `rowFields(url)`
 * onto each row; the node's own fields take the output's (every row's,
 * row-aligned — `unitSideRunFields`). `{}` for every other node type.
 */
export function unitSideListRowFields(
  nodeType: string | null | undefined,
  output: { readonly listResults?: unknown; readonly listResultSideOutputs?: unknown } | null | undefined,
): (url: string) => Record<string, unknown> {
  if (unitSideRunFields(nodeType, null) === undefined) return () => ({})
  const urls = Array.isArray(output?.listResults) ? output.listResults : []
  const rows = Array.isArray(output?.listResultSideOutputs) ? output.listResultSideOutputs : []
  const byUrl = new Map<string, object | null>()
  urls.forEach((url, row) => {
    if (typeof url !== "string" || !url || byUrl.has(url)) return
    const side: unknown = rows[row]
    byUrl.set(url, typeof side === "object" && side !== null ? side : null)
  })
  return (url) => unitSideRunFields(nodeType, byUrl.get(url) ?? null) ?? {}
}

/**
 * Whether the node already holds a json result — the "fill only what is
 * empty" lane (`applyCompletedExecutionResults`) leaves such a node alone.
 */
export function holdsJsonRunResult(nodeType: string | null | undefined, data: Readonly<Record<string, unknown>>): boolean {
  // A JSON worker unit: any of its outputs' fields.
  const unit = jsonUnitOf(nodeType)
  if (unit) return unit.handles.outputs.some((h) => h.from !== undefined && data[h.from] !== undefined)
  // A 3D model unit: its whole result (a package leaves the output's own field empty).
  if (modelUnitOf(nodeType)) return data[UNIT_MODEL_RESULT_FIELD] !== undefined
  const field = (typeof nodeType === "string" && RESULT_FIELD[nodeType]) || "generatedJson"
  if (data[field] !== undefined) return true
  const takes = Array.isArray(data.generatedResults) && data.generatedResults.length > 0
  if (nodeType === "text-to-dialogue") {
    // A run on a model without timings holds its audio and no json.
    const url = data.generatedAudioUrl
    return (typeof url === "string" && url !== "") || takes
  }
  if (nodeType !== "transcribe") return false
  const text = data.generatedText
  return (typeof text === "string" && text.trim() !== "") || takes
}
