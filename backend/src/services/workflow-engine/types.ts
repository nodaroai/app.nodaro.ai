/**
 * Shared types for the backend workflow execution engine.
 */

import type { MediaItem } from "../social/platforms/index.js"
import type { BillingContext } from "../../lib/billing-context.js"
import type { Caption } from "@remotion/captions"
import type { ErrorHint } from "../../lib/safety-block.js"
import type { NodeExecutionStatus, NodeExecutionStateWire, NodeSkipReason } from "@nodaro/shared/workflow"
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import type { VideoOverlayWarning } from "@nodaro/shared/video"
import type { RenderQuality, RunResultRowStamp } from "@nodaro/shared/nodes"
import type { UnitInputValue, UseCaseCamerasReport, WiredPicture } from "@nodaro/render-rules"

// ---------------------------------------------------------------------------
// Node execution state (stored in workflow_executions.node_states JSONB)
// ---------------------------------------------------------------------------

/** The supplier's ids of one result. */
export type ResultTask = Pick<NodeOutput, "kieTaskId" | "sunoTrackId" | "sunoTaskId" | "sunoStemIds">

export interface NodeOutput {
  imageUrl?: string
  /** What the production of a Scene made, by the pip that hands it on. */
  sceneOutputs?: Readonly<Record<string, string>>
  /** A 3D model result (decided 2026-12-27; `Model3dJobOutput`, @nodaro/shared):
   *  the model as one file — what a `model3d` pip hands on — or, for a format
   *  that is several files, its ZIP package (`modelArchiveUrl`, never handed
   *  on: an input reads a model file, not a package). */
  modelUrl?: string
  modelArchiveUrl?: string
  modelFormat?: string
  modelFileName?: string
  modelBytes?: number
  /** A GLB only: the stored file is one a viewer may open (`Model3dJobOutput`). */
  modelPreviewable?: boolean
  /** generate-mask second output — the generated mask PNG. Routed to the "mask"
   *  source handle by getPrimaryOutput (the "image" handle returns imageUrl). */
  maskUrl?: string
  /** image-overlay's extra platform renders — one per "export also for"
   *  platform, routed to the `variant:<platformId>` source handles. */
  variants?: ReadonlyArray<{ id: string; label?: string; url: string; width?: number; height?: number }>
  videoUrl?: string
  /** Playable delivery copies, also kept after background assembly succeeds. */
  unassembledClips?: ReadonlyArray<{ segment: number; url: string }>
  clipJobId?: string
  audioUrl?: string
  /** Multi-variant URLs from a single job. Primary at index 0. Singular
   *  `imageUrl`/`audioUrl` stays populated for downstream chaining. */
  imageUrls?: readonly string[]
  /** The stored files this job published, each with the pixel size the
   *  completion measured from its bytes (`lib/job-output-dimensions.ts`). An
   *  answer about those addresses: never copied into a workflow's data. */
  storedImages?: ReadonlyArray<{ url: string; width: number; height: number }>
  audioUrls?: readonly string[]
  /** Split into Chunks' video parts (its audio parts ride `audioUrls`); read
   *  per pip through `splitMediaParts` (@nodaro/shared). */
  videoUrls?: readonly string[]
  text?: string
  /** Single aggregated output value (used by fan-in nodes like reduce). */
  result?: string
  /** Reduce strategy metadata beside `result` — the AI judge's
   *  `selectedIndex` / `reasoning` / `summary` (concat etc. carry `summary`
   *  only). The canvas node shows the reasoning and highlights the winner from
   *  it, exactly as the single-node Run does from the route response. */
  reduceMeta?: Record<string, unknown>
  /** JSON output for web-scrape and future JSON-emitting nodes. */
  json?: unknown
  /** A render's remapped transcript when it comes out on its OWN pip
   *  (`RENDER_NODE_TYPES` `transcriptOutput`: Speaker View's `transcript`,
   *  decided 2026-10-08) — Apply EDL's rides `json`. */
  transcript?: unknown
  /** An Edit Plan state whose `json` is NOT the plan as planned — a seed (from
   *  saved data, or from an earlier execution) with the person's review
   *  applied — carries the plan as planned here, so a later continuation
   *  judges a newer review against the plan it was made on. Absent: `json` IS
   *  the plan as planned (the plan ran, or no review applied). See
   *  `run-continuation.ts`. */
  plannedJson?: unknown
  /** Extract Field node output — newline-joined list of extracted values. */
  extractedText?: string
  /** Generate Text (llm-chat) second output — the result split on `===NEXT===`
   *  (via `splitGeneratedItems`) so downstream nodes can fan out per item. */
  items?: string[]
  /** JSON Process node output — filtered/transformed JSON value. */
  processedResult?: unknown
  plan?: Record<string, unknown>
  /** motion-graphics (lottie engine) second output — the authored Lottie JSON's
   *  R2 URL. Routed to the "lottie" source handle by getPrimaryOutput (the
   *  default "composition" handle returns the plan marker). */
  lottieUrl?: string
  thumbnailUrl?: string
  sunoTrackId?: string
  sunoTaskId?: string
  /** Every Suno track's id + media, in variant order (#819) — `sunoTrackId` alone is always track #1. */
  sunoTracks?: Array<{ id?: string; title?: string; duration?: number; imageUrl?: string; audioUrl?: string }>
  /** Voice Design's PREVIEW id at the speech provider: not a voice, and never handed on by a wire. */
  generatedVoiceId?: string
  /** Voice Design: the voice the result the node shows was saved as — what its `voiceId` handle hands on. */
  savedVoiceId?: string
  alignment?: unknown
  script?: unknown
  vocalUrl?: string
  instrumentalUrl?: string
  /** audio-separation (Demucs) full-stems outputs. */
  drumsUrl?: string
  bassUrl?: string
  otherUrl?: string
  guitarUrl?: string
  pianoUrl?: string
  /** suno-separate's other full-stems outputs (`SUNO_SEPARATE_STEM_FIELDS`). */
  backingVocalsUrl?: string
  keyboardUrl?: string
  percussionUrl?: string
  stringsUrl?: string
  synthUrl?: string
  fxUrl?: string
  brassUrl?: string
  woodwindsUrl?: string
  /** suno-separate one-instrument mode: take 1 (the `isolated` / `without`
   *  handles) and take 2 (kept, not wireable) — `SUNO_SEPARATE_TAKE_FIELDS`. */
  isolatedUrl?: string
  withoutUrl?: string
  isolated2Url?: string
  without2Url?: string
  /** How a suno-separate run ran (`SUNO_SEPARATE_META_FIELDS`). */
  separateType?: string
  stemName?: string
  engineUsed?: string
  /** A suno-separate run's stem ids by result field (`SUNO_SEPARATE_ID_FIELDS`); its task is `sunoTaskId`. */
  sunoStemIds?: Record<string, string>
  sunoRefused?: boolean
  fallbackReason?: string
  splitResults?: string[]
  combinedText?: string
  kieTaskId?: string
  /** The resolution the job recorded beside its task (`input_data.resolution`, as stored). */
  recordedResolution?: string
  paramOutputs?: Record<string, string>
  /** What the supplier calls each of `listResults`, by position; null where it names none. Read by a step that works on one of them (Extend, Upscale, the Suno steps). */
  listResultTasks?: ReadonlyArray<ResultTask | null>
  /** Accumulated results from fan-out (list/loop/split-text) execution */
  listResults?: string[]
  /** content-ideas: the own brand whose lessons the run leaned on, and how
   *  many — the node's "leaned on" line, kept on a server run too. */
  brandLessons?: { brand: string; lessons: number }
  /** social-search: EVERY post the search found (the editor's picker grid);
   *  `json` holds only the posts the node passes on. Lets a server-side run
   *  repaint the node card the way the editor's own run does. */
  searchResults?: unknown[]
  /**
   * The same list ROW-ALIGNED with the array it was cut from: one entry per
   * element, "" where the element has no value (Extract Field, List output).
   * Of a node that ran once per row of a list with blank rows, its results by row.
   * Read ONLY by the fan-out, so two lists cut from one array pair by row.
   * `listResults` stays the public list — the values that exist — which is what
   * item / item:N / range / Bundle and every list node index.
   */
  alignedListResults?: string[]
  /**
   * Video Overlay list fan-out: each row's own freshness key
   * (`videoOverlayCompositionKey` of the composition that produced that row),
   * ROW-ALIGNED with `listResults` — "" where the row has none. Absent when no
   * iteration carried a key. The canvas stamps each result row with it.
   */
  listResultCompositionKeys?: string[]
  /**
   * Each row's identity — its job, thumbnail and, for a render, `quality`,
   * `clipKey`, `planBasis` and `renderBasis` — ROW-ALIGNED with `listResults` (`{}` where the row has none).
   * The editor stamps each result row with it; pairing rows with `jobIds` by
   * position mis-paired once a row failed or finished out of order.
   */
  listResultStamps?: RunResultRowStamp[]
  /**
   * Each row's notes (warnings + real length), ROW-ALIGNED with `listResults`.
   * Written only for all-or-nothing fan-out types (UGC Clip); UGC Cards'
   * `notes` input reads it (spec §6.4.3).
   */
  listResultMeta?: import("@nodaro/shared/nodes").FanOutItemMeta[]
  /** apply-edl: the quality the render was made at ("proxy" is a Preview). */
  quality?: RenderQuality
  /** apply-edl: the plan clip the render cut (`edlSpanKey`), as its payload gave it. */
  clipKey?: string
  /** apply-edl: the plan value the render cut (`renderReadBasis`), when it read the plan's own value. */
  planBasis?: string
  /** apply-edl: the render's own settings and effective sources (`effectiveRenderBasis`). */
  renderBasis?: string
  /** A use-case node (Tighten Episode): the settings its run was built from, as stored with it. */
  useCaseSettings?: Readonly<Record<string, unknown>>
  /** A use-case node's refused Render final: the final already under way or made, which it names. */
  useCaseFinalJobId?: string
  /** A use-case node whose result is a list (Trailer): each delivery's file and its format, in delivery order — what the editor's per-row chips read. */
  formats?: ReadonlyArray<{ readonly format: string; readonly url: string }>
  /** Trailer: the formats whose render failed (the others were delivered). */
  failedFormats?: readonly string[]
  /** A use-case run on several recordings or a Master audio: who was put on which camera, and Audio Sync's and Speaker Map's notes (the node's saved `useCaseCameras`). */
  useCaseCameras?: UseCaseCamerasReport
  /** A use-case node whose result is a clip set (Clip Pack): each clip's file and take stamps, with its title and hook, in plan order. */
  clips?: ReadonlyArray<{
    readonly url: string
    readonly quality?: RenderQuality
    readonly clipKey?: string
    readonly planBasis?: string
    readonly renderBasis?: string
    readonly title?: string
    readonly hook?: string
    /** The still of the file it delivers (none for an audio clip). */
    readonly thumbnailUrl?: string
    /** Its captions could not be added: the clip is its render, uncaptioned. */
    readonly captionsFailed?: true
  }>
  /** Clip Pack: how many planned clips could not be rendered (the others were delivered). */
  failedClips?: number
  /** Clip Pack: what a deployment's wallet said about the first clip it kept from being rendered (why, or a next step). */
  failedClipsWalletRefusal?: ExternalWalletRefusal
  /** Clip Pack: how many delivered clips came without captions. */
  failedCaptions?: number
  /** Selector node `picked` output channel (selected items). */
  pickedResults?: string[]
  /** Selector node `rest` output channel (items NOT picked). */
  restResults?: string[]
  /** Sub-workflow output port values for handle-based routing in getPrimaryOutput */
  _outputResults?: Record<string, string>
  /** Sub-workflow visible output port ID (from routeSnapshot.visibleOutputPortId) */
  _visibleOutputPortId?: string
  /** Sub-workflow-input injected port values for handle-based routing */
  _injectedPortValues?: Record<string, string>
  /** Preview node collected upstream items */
  previewItems?: Array<{
    type: "image" | "video" | "audio" | "data" | "text"
    value: string
    sourceNodeId: string
    sourceNodeLabel: string
  }>
  /** Adjust-volume: tracks whether last input was audio or video for correct output routing */
  _lastInputType?: "audio" | "video"
  /** QA-check: whether content passed the quality check */
  approved?: boolean
  /** QA-check: explanation text */
  reason?: string
  /** QA-check: quality score 0.0-1.0 */
  score?: number
  /** Image-critic: 1-3 imperative sentences. */
  feedback?: string
  /** Image-critic: per-mode breakdown + issues array. */
  details?: {
    perMode?: Record<string, { score: number; feedback: string }>
    issues?: Array<{ category: string; severity: "blocking" | "warning" | "info"; description: string }>
  }
  /** Router: list of active route IDs */
  activeRoutes?: string[]
  /** Router: route ID -> output value (undefined for inactive routes) */
  routeOutputs?: Record<string, string | undefined>
  /** Webhook-output: whether the POST returned a 2xx status */
  webhookSuccess?: boolean
  /** Webhook-output: HTTP status code from the destination */
  webhookStatusCode?: number
  /** Webhook-output: first 2000 chars of the response body */
  webhookResponseBody?: string
  /** Word-timed captions output (transcribe node when wordTimestamps enabled). */
  captions?: Caption[]
  /** Suno-voice source node — custom voice persona identifier. Consumed by
   *  `getPrimaryOutput` and routed to `personaId` on music nodes by the input
   *  resolver. */
  voiceId?: string
  /** Reference Sheet — clean panel URLs emitted on the `panels` output handle.
   *  `imageUrl` carries the composited sheet (the `sheet` handle); `panelUrls`
   *  is the multi-image reference set spread into a downstream node's
   *  `referenceImageUrls`. */
  panelUrls?: readonly string[]
  /** 3D Render Pro: one still per shot of the exported composition, in shot order. */
  shotStills?: ReadonlyArray<{ shotIndex: number; frame: number; assetId: string; url: string }>
  /** Video Overlay: the worker's warnings (clipped / skipped / …) — the node's "Last run" line. */
  warnings?: ReadonlyArray<VideoOverlayWarning>
  /** Video Overlay: the output canvas and length. */
  width?: number
  height?: number
  durationSec?: number
  /** UGC Clip: the clip's own warnings. `warnings` stays Video Overlay's typed list. */
  clipWarnings?: readonly string[]
  /**
   * The UGC nodes' outputs, by pip: output handle id → the value that pip hands
   * on (a JSON wire, a text or a URL). `getPrimaryOutput` reads a UGC source's
   * edge from here; UGC Creator's image is also `imageUrl`, UGC Clip's clip
   * also `videoUrl`, for the readers that take any image or video.
   */
  ugcOutputs?: import("@nodaro/shared/ugc").UgcOutputs
  /** A worker node unit's JSON (look) outputs, by output id: each the JSON
   *  string its pip hands on (`unitPipValue`, lib/unit-compose.ts). The first
   *  one's value also rides `json`, for the readers that read that. */
  unitOutputs?: Readonly<Record<string, string>>
  /** A node unit with side outputs that ran once per upstream item: each row's
   *  side outputs (`unitLists` / `unitOutputs` / `unitListsNotSaved`), row-aligned
   *  with `listResults`, null where a row carries none — so each row's take keeps its own.
   *  The output's own `unitLists` / `unitOutputs` / `unitListsNotSaved` then hold
   *  every row's, row-aligned (`unitBatchSideOutputs`, @nodaro/render-rules). */
  listResultSideOutputs?: ReadonlyArray<{ readonly unitLists?: Readonly<Record<string, readonly string[]>>; readonly unitOutputs?: Readonly<Record<string, string>>; readonly unitListsNotSaved?: Readonly<Record<string, number>> } | null>
  /** Beside a batch (`listResults` of a node unit with side outputs): the side
   *  outputs of the take a plain wire reads — the primary row's on a fan-out
   *  output, the active take's on a saved one — present exactly while the node
   *  holds a batch, `{}` when that take made none (`unitPipValue`, and
   *  `unitPipJson` "take": a plain wire follows the active take). Each, Bundle,
   *  item:N and the list operators read `unitLists` / `unitOutputs`: every row's. */
  unitTakeSide?: { readonly unitLists?: Readonly<Record<string, readonly string[]>>; readonly unitOutputs?: Readonly<Record<string, string>>; readonly unitListsNotSaved?: Readonly<Record<string, number>> }
  /** A node unit's list outputs, by output id: how many items the run made on
   *  that pip but could not store (the job's `<id>NotSaved`; 0 when it stored
   *  every one) — so every lane can say "2 of 9 … could not be saved". */
  unitListsNotSaved?: Readonly<Record<string, number>>
  /** A node unit's LIST outputs (`handles.outputs[].list`), by output id: the
   *  files one run made on that pip, in order — never empty (an empty list is
   *  no value, the key is absent). A plain wire from the pip carries the first
   *  (`unitPipValue`), an Each wire runs the next node once per item, a Bundle
   *  hands every item, each as its own file (input-resolver.ts). */
  unitLists?: Readonly<Record<string, readonly string[]>>
  /** UGC Script: the job's result, as the node's `result` holds it (plan, category, warnings, notes, rounds). */
  ugcResult?: Record<string, unknown>
  /** UGC Creator, a run where a person picks: the options that passed, waiting for the pick. A COMPLETED state
   *  holding two or more gates everything forward of it (`computeGatedIds`, "awaiting_pick"); a FAILED one
   *  (a credits stop) retains the options already checked. */
  ugcCandidates?: readonly import("@nodaro/shared/ugc").UgcCreatorCandidate[]
  /** UGC Creator: an option of this draw could not be made (a failure that was not a moderation block). */
  ugcOptionFailed?: boolean
  /** UGC Creator or UGC Cards, a credits stop: the refusing route's `required` and `balance`, for the buy-credits dialog. */
  ugcShortfall?: { readonly required: number; readonly balance: number }
  /** Video Overlay: the freshness key the DAG payload stamped (`videoOverlayCompositionKey`). */
  resultCompositionKey?: string
  /** A public video node that had nothing to do and passed its input through (R14). */
  passThroughWarning?: import("@nodaro/shared/nodes").PassThroughWarning
}

/**
 * Re-exported from `@nodaro/shared` so the orchestrator, the SDK and the editor
 * partition node status against ONE union. Local members used to be free to
 * drift; the rule that a `failed` node may carry `output` (and a `pending` one
 * may not) lives beside it there, as `OUTPUT_BEARING_NODE_STATUSES`.
 */
export type { NodeExecutionStatus }

/** Where a node waiting for a concurrency slot stands in its line (`NodeExecutionState.queueInfo`). */
export interface NodeQueueInfo {
  lane: "provider" | "llm" | "local" | "run"
  /** 1-based place in its line. */
  position: number
  limit: number
  running: number
  reason: "user_lane" | "provider_ceiling" | "server_busy"
  waitedSeconds: number
}

export interface NodeExecutionState {
  status: NodeExecutionStatus
  nodeType?: string
  jobId?: string
  /** All job IDs from fan-out iterations (when node runs multiple times via list/loop). */
  jobIds?: string[]
  /** A failed all-or-nothing fan-out (UGC Clip): the row each of `jobIds` ran (from 0), index-aligned with it. */
  jobRows?: number[]
  usageLogId?: string
  creditsUsed?: number
  output?: NodeOutput
  /** Resolved inputs fed to this node (stored for debugging). */
  inputs?: Record<string, unknown>
  error?: string
  /** Stable code for a refusal the UI may branch on, never on text. Two
   *  producers today: a mapped billing refusal (reserve-errors.ts — P16's
   *  budget UI) and the pre-dispatch reference-video duration gate
   *  (`video_too_long`). PRESENCE alone does not mean "billing" — read the
   *  specific code, the way `isInputWarningCode` does on the frontend. */
  errorCode?: string
  /** With `errorCode` `external_wallet_denied`: what the deployment's wallet
   *  said (its reason, and an offer with its link), carried from the throw
   *  site like `errorCode` — present only when it said so. */
  walletRefusal?: ExternalWalletRefusal
  /** PR9 (2026-09-03): the worker's structured content-policy verdict
   *  (`jobs.error_hint`, migration 376), carried through unchanged from
   *  `pollJobToCompletion`'s thrown Error the same way `errorCode` rides a
   *  mapped billing refusal — never re-derived from `error`'s free text. */
  errorHint?: ErrorHint
  /** The provider's own words for the failure (`jobs.error_detail`, redacted
   *  at the write), carried from `pollJobToCompletion`'s thrown Error like
   *  `errorHint`. Display only, for the owner; a published app's runner never
   *  receives it (`appRunViewStates`). */
  errorDetail?: string
  startedAt?: string
  completedAt?: string
  /** Total fan-out iterations (when node runs via list/loop) */
  iterationTotal?: number
  /** Completed fan-out iterations so far */
  iterationCompleted?: number
  /** Current job progress (0-100) — surfaced by pollJobToCompletion so the
   *  UI can render a progress bar during backend runs. */
  progress?: number
  /** True while this node's job sits in `jobs.status = 'pending_review'`:
   *  generated, but the output is withheld pending a human decision.
   *
   *  Deliberately a SIDECAR and NOT a new `NodeExecutionStatus` member
   *  (spec 2026-09-03-job-policy-hook-design D15): `status` stays `"running"`
   *  so every hand-rolled partition of that union keeps counting the node as
   *  active — most importantly `lib/reconcile/workflow-executions-cron.ts`'s
   *  `anyActive`, where a fourth status member would go false and
   *  `anyFailed && !anyActive` would flip the whole execution to `failed`
   *  while a child is legitimately under review. Cleared when the job leaves
   *  review. */
  awaitingReview?: boolean
  /** Concurrency lanes: where a sync-HTTP node stands while it waits in the
   *  orchestrator for its route's slot (sync-node-slot.ts) — set on every
   *  check of the wait, cleared once the slot is granted (or the wait ends).
   *  Absent whenever the node is not waiting. */
  queueInfo?: NodeQueueInfo
  /** The run built this state from the node's saved data (or its own config)
   *  instead of running it: a source or parameter node, a node frozen with
   *  Skip, a node outside a partial run's subset. Only then may a reader fall
   *  back to the node's saved results — see `saved-data.ts`. */
  fromSavedData?: true
  /** A continued run (`WorkflowExecutionJob.continueFromExecutionId`) built
   *  this state from that EARLIER execution's state of the node, not by
   *  running it: the id of that execution. Saved data only where that
   *  execution's own state was (`fromSavedData`: a frozen node, or one outside
   *  its subset — a source, parameter or Edit Plan only in a continuation of
   *  an app run whose own overrides do not name it); otherwise no reader
   *  falls back to the node's saved results — see `run-continuation.ts`. */
  seededFromExecution?: string
  /** A seed (`seededFromExecution`) of a node the earlier execution did NOT
   *  complete, where an earlier generation's attempt at it FAILED: that
   *  attempt's job id (a use-case node's wrapper), carried forward from seed to
   *  seed so a continue-from-failed built on a later generation still resumes
   *  it (`failedAttemptOf`) instead of starting it — and charging it — again.
   *  Never `jobId`: this execution ran no job for the node, and the state hands
   *  on no output (it stays `skipped`). Not on the wire contract. */
  failedAttemptJobId?: string
  /** A seed (`seededFromExecution`, status `skipped`) of a node the earlier
   *  execution left UNFINISHED — failed there, still `pending`/`running` when
   *  it stopped, or itself seeded so — never one a router or an empty input
   *  skipped. Carried seed to seed, so a continue-from-failed built on this
   *  execution still counts the node as left (`leftUnfinishedBy`) and retries
   *  it, however many narrower hops lie between. Not on the wire contract. */
  carriedUnfinished?: true
  /** A seed (`seededFromExecution`, status `completed`) of a node the earlier
   *  execution never RAN — it handed the node on from its saved data (no
   *  `startedAt`, no `jobId`), or was itself handed it so. Carried seed to
   *  seed, so a continue-from-failed that names the node still runs it
   *  (`completedFor`, `@nodaro/render-rules`) instead of reading it as done.
   *  Not on the wire contract. */
  carriedPlaceholder?: true
  /** Why the RUN skipped this node (`empty-input-skips.ts`); a router-gated node carries none. */
  skipReason?: NodeSkipReason
}

/**
 * The orchestrator's state must stay a SUPERSET of the published wire contract
 * — a compile error here means the two have drifted (a renamed field, a
 * narrowed status, an `output` that stopped being an object) and every client
 * reading `nodeStates` is already wrong.
 */
const _nodeExecutionStateIsWireCompatible: NodeExecutionStateWire<NodeOutput> =
  undefined as unknown as NodeExecutionState
void _nodeExecutionStateIsWireCompatible

// ---------------------------------------------------------------------------
// Orchestrator job data (enqueued to BullMQ)
// ---------------------------------------------------------------------------

export interface WorkflowExecutionJob {
  executionId: string
  /** The saved workflow this run executes; null for an inline (use-case) run, whose graph is the execution's own snapshot. */
  workflowId: string | null
  userId: string
  triggerType: "manual" | "webhook" | "schedule" | "api" | "telegram" | "telegram_account" | "app_run" | "use_case"
  /**
   * An inline run: its graph is the execution's own stored snapshot
   * (`lib/execution-inline-graph.ts`), not a saved workflow or a published
   * app version. Set only by `services/use-case-execution.ts`.
   */
  inlineGraph?: true
  /** The use-case wrapper job this inline run reports to. */
  wrapperJobId?: string
  /**
   * The running execution whose node started this one (a component node or a
   * use-case node of a run, sent by the node executor on the internal lane and
   * honoured only there — lib/concurrency-lanes/parent-execution.ts). Such a
   * run takes no run slot and is never refused by the orchestrator's server
   * share: its parent holds the slot and waits for it. Absent = top-level.
   */
  parentExecutionId?: string
  /** A continuation that re-runs what a FAILED inline run did not finish. */
  continueMode?: "from-failed"
  /**
   * An app run's Retry that continues its failed execution (routes/app-run-resume.ts): the app
   * run going on, not a continuation outside it (a Render final). The run's pointer names this
   * execution, so it settles the creator's markup on what it runs, as the run would have — the
   * failed execution settled none.
   */
  appRunResume?: true
  /**
   * An inline run started for a node inside an APP run (the route's
   * `X-App-Run`): its steps reserve under the app-run rules (the free-tier app
   * allowance gate), as every other node of that run does. An inline run never
   * carries an `appVersionId`, so this is the only way it knows. Set only by
   * `services/use-case-execution.ts`.
   */
  appRun?: boolean
  triggerData?: Record<string, unknown>
  /**
   * How the run was started (`lib/import-via.ts`): a person's own session, a
   * personal API key, a connected app, or an AI agent through the MCP server.
   * A link the run imports (a Video URL node's fetch, a node that fetches a
   * link through a route) is held to the content rights rules of that way in:
   * a key's or an agent's import stands on the account's standing
   * authorization. Absent for a trigger's run and a server's own relay: no
   * way in, no standing authorization.
   */
  importVia?: "session" | "api" | "app" | "mcp"
  /** Optional subset of node IDs to execute (for "run from here" / "run selected"). */
  nodeIds?: string[]
  /**
   * Continue from an earlier execution of this workflow (Render final after a
   * run that stopped at a preview): the run executes `nodeIds` only, and every
   * other node hands on what THAT execution produced (its `node_states`, an
   * Edit Plan with the person's review applied), never the workflow's saved
   * results. The execution must be the caller's own, of this workflow and
   * this version of its graph (`appVersionId`, or the live workflow on both
   * sides), and ended `completed`; the worker refuses otherwise, with the
   * stable codes in `@nodaro/shared` run-continuation. The run re-applies
   * the input overrides that execution applied — pinned on it when it started
   * (`lib/execution-input-overrides.ts`); an execution from before the pin
   * falls back to an app run's `app_runs.input_values` — and `inputOverrides`
   * here win over them, field by field. See
   * `services/workflow-engine/run-continuation.ts`.
   */
  continueFromExecutionId?: string
  /**
   * A continue-from-failed of a saved workflow's run (`continueMode`) that
   * BUILDS ON a newer generation of its lineage (decided 2026-10-18): the one
   * that completed only part of what `continueFromExecutionId` left. The run
   * is seeded from THIS execution's states, takes its pinned overrides, and
   * runs only what it did not complete; `continueFromExecutionId` is still
   * the failed run asked for, and is checked as before. Decided once by the
   * route (lib/continue-from-failed-lineage.ts) — the worker never resolves
   * the lineage again, it checks this one (`continuationHeadRefusal`).
   */
  seedFromExecutionId?: string
  /**
   * With `seedFromExecutionId`: the caller sent explicit `nodeIds`, and that
   * newest generation is one a default continue-from-failed is never built
   * on — `"done"`: it completed all it was left; `"failed"`: it ended failed
   * (explicit `nodeIds` always win: the run builds on it rather than
   * redirecting the caller). Decided by the route, which alone knows the
   * `nodeIds` were sent; the worker passes it to `continuationHeadRefusal`
   * and never re-derives it. Absent: such a head is refused.
   */
  reopenHead?: "done" | "failed"
  /**
   * A continue-from-failed (`continueMode`) the caller sent explicit `nodeIds`:
   * those ids (of nodes of the workflow; a frozen one left out, it never
   * runs). A node among them that no run of the chain ever ran — its state is
   * only a placeholder, handed on from saved data (`isPlaceholder`,
   * `@nodaro/render-rules`) — runs rather than being read as completed
   * (`fromFailedRunSet`'s `named`). `nodeIds` alone cannot say it: the route
   * sends the closed run set there, sent and defaulted alike. Decided by the
   * route; the worker never re-derives it. Absent: none named (a default
   * continue-from-failed, or a job queued before the field existed), and every
   * `completed` state counts as completed, as before.
   */
  namedNodeIds?: string[]
  /**
   * For a triggered run: the trigger node that fired (the trigger row's
   * `config.nodeId`). The worker runs the branch behind it — see
   * `triggerRunScope` — or the whole workflow when the node is wired to nothing.
   */
  triggerNodeId?: string
  /** Presentation mode: override source node data before execution.
   *  Keys are node IDs, values are partial data to merge into node.data. */
  inputOverrides?: Record<string, Record<string, unknown>>
  /** When running a published app version, load snapshot from published_apps instead of workflows. */
  appVersionId?: string
  /**
   * The workflow's OWNER started this run themselves and no external input
   * can reach the graph: true only for the editor's own run (a browser
   * session) and the owner's own schedule. Decided at ENQUEUE, where the token
   * kind and the trigger source are known — never re-derived from uuid
   * equality, because an OAuth / API token and a public webhook trigger both
   * run AS the owner. Gates a PLAIN stored credential (plan D3).
   */
  ownerInitiated?: boolean
  /** Spend-surface flag captured at run creation (see OrchestratorContext.webFreeMode). */
  webFreeMode?: boolean
  /**
   * Every model call this run makes stays on the aggregator lane: a KIE
   * failure is NOT re-asked on the vendor's own, pricier API — it fails, and
   * the schedule's retry sweep runs the workflow again later (decided
   * 2026-10-20: scheduled automations should wait for the cheap lane instead
   * of paying the direct fallback). The primary lane is never changed: a call
   * that must run direct by its own settings (Advanced mode, a Claude model
   * with a reasoning effort) still does. Set only by the schedule fire path
   * (`lib/schedule-fire.ts`) from the trigger's retry policy
   * (`config.retry.cheapLanesOnly`), on the scheduled run and its retries
   * alike; absent = today's behaviour. Reaches the LLM routes as the body
   * field `cheapLanesOnly` and the worker handlers as a payload key
   * (`OrchestratorContext.cheapLanesOnly`).
   */
  cheapLanesOnly?: boolean
  /**
   * Who pays for this execution, resolved ONCE at enqueue (P14) — a new
   * producer is compile-forced to answer it, which is why the field is
   * REQUIRED here. On the wire it may still be absent (a payload enqueued by
   * pre-P14 code, or a rollback window): the worker coalesces an absent
   * field to `{ payer: "user", userId }`, unconditionally and permanently —
   * see `payloadBillingContext` in lib/billing-context.ts. Workers never
   * re-resolve; they read this.
   */
  billingContext: BillingContext
  /**
   * A person who can review a Preview render is at this run: true only for
   * the editor's own run (a browser session on /run). Every other lane — a
   * trigger, an API / SDK / MCP call, a present link, an app run — has nobody
   * to press Render final, so a run of a Preview render there is refused
   * before any node runs unless it overrides the render to Final (decided
   * 2026-10-04). Decided at ENQUEUE, like `ownerInitiated` and
   * `billingContext`, and REQUIRED so a new producer is compile-forced to
   * answer it. Absent on the wire (a job queued before the deploy) means the
   * stop rule does not apply to that run at all: no gate, no refusal, the
   * whole graph runs (decided 2026-10-05).
   */
  reviewerPresent: boolean
  /**
   * A component's inner run is a NEW job, so it would otherwise always carry
   * `reviewerPresent` and fall under the stop rule even when its parent does
   * not (a parent queued before the deploy). The parent's answer
   * (`OrchestratorContext.previewStopRule`) rides the internal
   * `/v1/component/execute` hop and lands here; `false` exempts this run from
   * the rule exactly as its parent is exempt (decided 2026-10-05). Absent =
   * the rule's own answer (flag on + `reviewerPresent` present). Honored only
   * on the internal lane, so no API caller can set it.
   */
  previewStopRule?: boolean
  /**
   * A presentation share link's viewer (not the workflow's owner) runs this, on the
   * graph a viewer is shown (ugc-composed-graph.ts), as a published app's runner runs
   * its snapshot. Set only by `POST /v1/present/:token/run`; absent means the live graph.
   */
  shareLinkViewer?: boolean
  /** Marks a component's inner execution (`executeAppRun({isComponentExecution})`):
   *  a nested graph with no Render final path. */
  isComponentExecution?: boolean
  /** Current component nesting depth (limit 5, like sub-workflows) */
  componentDepth?: number
  /** Slugs of ancestor components in the execution chain — used for cycle detection */
  executingComponentIds?: string[]
}

// ---------------------------------------------------------------------------
// Lightweight node/edge types (no React Flow dependency)
// ---------------------------------------------------------------------------

export interface WorkflowNodeData {
  label?: string
  skipped?: boolean
  [key: string]: unknown
}

export interface SimpleNode {
  id: string
  type: string
  data: WorkflowNodeData
  parentId?: string
}

export interface SimpleEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
  data?: Record<string, unknown>
}

// ---------------------------------------------------------------------------
// Resolved inputs (output of input-resolver)
// ---------------------------------------------------------------------------

export interface ResolvedInputs {
  /** Every picture the wires brought as a frame, the main picture or a reference, with the wire and the
   *  drawn source of each, in wire order. What an order set by hand, a picture's name and `{image:N}`
   *  are read against, so no source is asked again. */
  wiredPictures?: readonly WiredPicture[]
  /** The wires whose lists make this node's runs, the driving one last (`FanOutPlan.wireIds`). */
  drivingWires?: readonly string[]
  /** Slideshow: transition pick from a wired transition PARAMETER node
   *  (value routing, not a prompt hint — the suno-voice personaId precedent).
   *  Resolved to the combine/xfade vocabulary in the payload builder. */
  transition?: string
  prompt?: string
  /** Highest-precedence prompt for list fan-out — set per-item by
   *  overrideInputWithListItem; consumed as computeNodePrompt's `override` so a
   *  typed data.prompt cannot swallow the per-item value after the typed-primary
   *  flip. Set ONLY for text items, never URL items. */
  overridePrompt?: string
  /** Negative prompt wired through the `negative` typed handle on
   *  generate-video. Distinct from `prompt` so the orchestrator can override
   *  the config-panel `data.negativePrompt` without clobbering positive
   *  prompt routing. */
  negativePrompt?: string
  imageUrl?: string
  /** face-swap: the face photo wired into its `face` handle (an image
   *  producer's file or an entity's portrait). Its own lane, like the editor's
   *  `faceImageUrl`, so the face never lands in `imageUrl` or
   *  `referenceImageUrls` where the face-swap payload does not look. */
  faceImageUrl?: string
  videoUrl?: string
  /** Upstream video duration (seconds) — used for accurate credit estimation
   *  on trim-video / loop-video. Set when the upstream node exposes a
   *  generatedResults[*].duration or data.duration. */
  videoDuration?: number
  videoUrls?: string[]
  /** Video URLs with source node IDs for ordering (combine-videos).
   *  `duration` is the upstream node's video duration in seconds (when known) —
   *  used to build aligned upstreamDurations on the combine-videos payload. */
  videoUrlsWithSourceIds?: Array<{ nodeId: string; url: string; duration?: number }>
  /** Image URLs accumulated from every upstream image producer, in wire order
   *  (image-collage). Mirrors videoUrls for combine-videos. */
  imageUrls?: string[]
  /** Image URLs with source node IDs (image-collage) — lets the payload
   *  builder align the node's per-source size hints (imageSizeBySource) into
   *  the wire's index-aligned imageSizes array. Mirrors
   *  videoUrlsWithSourceIds; pushed in lockstep with imageUrls. */
  imageUrlsWithSourceIds?: Array<{ nodeId: string; url: string }>
  /** Image Overlay and Video Overlay: layer image URLs keyed by HANDLE index —
   *  overlay → [0], overlay2 → [1], … overlay12 → [11]. Sparse when a middle
   *  handle is unwired; the payload builder skips the holes and aligns
   *  data.layers[i] by index. */
  overlayImageUrls?: (string | undefined)[]
  /** Video Overlay: the 1-based slots whose wired source is a video
   *  (`videoOverlayWiredLayerKind`), ascending — the assembly's
   *  `wiredVideoSlots`. Absent when every wired layer is an image. */
  overlayVideoSlots?: number[]
  /** Video Overlay's reserved JSON layer-plan input (VIDEO_OVERLAY_LAYER_PLAN_HANDLE).
   *  Read by the assembly (plan layers first). */
  layerPlan?: string
  /** Add Captions: a wired CaptionPlan (string). Wins over text, segments and transcript. */
  captionPlan?: string
  /** UGC Cards' `notes` input: each clip's warnings and real length (A7). */
  clipNotes?: import("@nodaro/shared/nodes").ClipNote[]
  /**
   * A UGC node's inputs, by target handle: each edge's resolved value (a JSON
   * wire, a text or a URL; the fan-out iteration's item when one was picked).
   * `pickers` (UGC Creator's look) is `{ [pickerType]: its own set fields }`.
   * UGC Cards' `notes` stays `clipNotes`.
   */
  ugc?: Record<string, unknown>
  /**
   * Replace Audio's inputs, by the edge's target handle: the video wired into
   * `in` (`video`) and every source wired into `music` — an audio or a video
   * whose sound is used — in wire order (`music`; one is a run, more is refused).
   */
  replaceAudio?: { readonly video?: string; readonly music: readonly string[] }
  /** Text wired into an image-overlay node's "qrText" handle (fills its fromInput QR layers). */
  overlayQrText?: string

  audioUrl?: string
  audioUrl2?: string
  audioUrls?: string[]
  /** Audio URLs with source node IDs for ordering (mix-audio) */
  audioUrlsWithSourceIds?: Array<{ nodeId: string; url: string }>
  audioSources?: Array<{
    url: string
    sourceNodeId: string
    sourceType?: "audio" | "video"
  }>
  referenceImageUrls?: string[]
  /**
   * The part of `referenceImageUrls` that arrived through an Image References
   * handle (`imageReferences` / `references`), in edge order — without the
   * images a wired asset (character, location, object, …) adds. A `keyframes`
   * model takes exactly these as its in-between frames (decided 2026-11-11).
   */
  imageReferenceHandleUrls?: string[]
  /** Singular reference image for nodes that take exactly one (image-critic).
   *  Distinct from referenceImageUrls (array) — wired by the "reference"
   *  target handle in input-resolver. */
  referenceImageUrl?: string
  referenceVideoUrls?: string[]
  referenceAudioUrls?: string[]
  /** Media items for multi-media social posts (Instagram carousel, etc.).
   *  Accumulated by routeOutput when the target node's action expects N items. */
  mediaItems?: MediaItem[]
  /** Verbatim TTS script for the ai-avatar node, wired via the "script"
   *  target handle. Distinct from `prompt` — must never be folded with
   *  cinematography or identity hints. */
  script?: string
  scriptData?: unknown
  dialogueLines?: Array<{ speaker: string; text: string; emotion?: string }>
  scriptCharacters?: Array<{ name: string; description: string; mood?: string; action?: string; position?: string }>
  scriptLocations?: Array<{ name: string; description: string; timeOfDay: string; weather?: string; lighting?: string }>
  sunoTrackId?: string
  sunoTaskId?: string
  /**
   * Suno Convert to WAV, wired from a Suno Separate stem that has no Suno ids to
   * convert by: Demucs made the separation, or it was saved before stem ids were
   * kept. The payload refuses the run on it, before anything is held.
   */
  sunoStemUnavailable?: "demucs" | "no-ids"
  /** Custom Suno voice persona id wired from an upstream suno-voice node. */
  personaId?: string
  /** Persona kind, defaults to "voice_persona" when personaId is set. */
  personaModel?: string
  uploadUrl?: string
  uploadUrlList?: string[]
  startFrameUrl?: string
  endFrameUrl?: string
  /** Cinematic-avatar reference inputs — one upstream producer per handle.
   *  Wired via the `ref-video` / `ref-audio` / `ref-image` target handles.
   *  payload-builder assembles these (plus any data.references) into the
   *  cinematic-avatar `references` array. Distinct from videoUrl/audioUrl/
   *  imageUrl so a cinematic node's reference wires never collide with a
   *  generic media input slot. */
  refVideoUrl?: string
  refAudioUrl?: string
  refImageUrl?: string
  maskUrl?: string
  /** Mask Composite's `background` handle — the video the foreground is placed over. */
  backgroundVideoUrl?: string
  /** Inpaint base image (the canvas being edited) wired for generate-image
   *  inpainting. Distinct from imageUrl/referenceImageUrls so an inpaint base
   *  never collides with a generic image input or reference. Mirrors maskUrl. */
  baseImageUrl?: string
  kieTaskId?: string
  caption?: string
  systemPrompt?: string
  componentInputMap?: Record<string, string>
  /** Lottie asset URLs from upstream nodes connected to the "lottie" handle */
  lottieAssets?: Array<{ id?: string; url: string; name?: string }>
  /** Word-timed captions wired from upstream transcribe.words for kinetic captions. */
  captions?: Caption[]
  /** Fan-in input list — populated by the resolver for reduce-style targets.
   *  Carries the full upstream list (or `[singleOutput]` when upstream wasn't
   *  fanned out) so the reduce strategy can fold it into a single value. */
  inputs?: string[]
  /** Reference Sheet — the connected upstream entity's kind + DB id. Mirror of
   *  the frontend FrontendResolvedInputs.entityKind / entityDbId. The orchestrator
   *  resolves these directly from the graph in payload-builder (the sheet job
   *  composes from the entity's stored panels, not a wired image URL), so these
   *  are kept for parity / future routing rather than consumed by routeOutput. */
  entityKind?: "character" | "object" | "location"
  entityDbId?: string
  /** The upstream analysis wired into video-audit's `analysis` target — the
   *  canonical VideoAnalysisResult OBJECT (not the stringified form every other
   *  consumer gets), because the audit forwards it verbatim to the plugin's
   *  schema. Mirror of the frontend FrontendResolvedInputs.analysis.
   *  Left `undefined` when nothing resolved: presence is what picks the credit
   *  family (resolved → `video-audit`, absent → the pricier `video-audit:auto`,
   *  where the node runs its own fast analysis first), so it must never be
   *  coerced to null/{}. */
  analysis?: unknown
  /** TTS voice auto-wired from an upstream Character node's stored voice
   *  (input-resolver). `voice` is the ElevenLabs voice id/name the TTS route's
   *  Zod reads as `voice`; `voiceType` mirrors the character's resolution mode;
   *  `provider` is the recommended TTS provider. Consumed by payload-builder's
   *  text-to-speech case (data fields still win when explicitly set on the node). */
  voice?: string
  voiceType?: "premade" | "library" | "custom"
  provider?: string
  /** apply-edl: the EDL wired into the required `edl` (json) handle — the
   *  stringified Edl from getPrimaryOutput's json branch. The payload builder
   *  parses + normalizes it into the effective EDL. */
  edl?: string
  /** apply-edl: an optional upstream Transcript (json) wired into the
   *  `transcript` handle, remapped through the cut for the `json` output. */
  transcript?: string
  /** apply-edl: optional media-URL overrides for `EdlSource[i].url`, positional
   *  in wire order (the `sources` handle). */
  sources?: string[]
  /** A use-case node's `media` input (Tighten Episode: one recording for now). */
  useCaseMedia?: Array<{ nodeId: string; url: string }>
  /** A use-case node's optional `music` bed. */
  useCaseMusic?: string
  /** A use-case node's optional `introCard` video (a type whose descriptor takes one). */
  useCaseIntroCard?: string
  /** A use-case node's optional `masterAudio` — the separate audio its recordings are synced to (a type whose descriptor takes it). */
  useCaseMasterAudio?: string
  /** The upstream node `useCaseMasterAudio` comes from: a master from the node a recording comes from is no master (`usecaseRunRecordings`). */
  useCaseMasterAudioNodeId?: string
  /** A node unit's JSON inputs (accepts "look": the wired JSON string; "" when
   *  wired but its upstream produced nothing — the unit refuses the run) and
   *  many-wire inputs (one row per upstream node, in edge-list order), by
   *  input id (`unitInputLanding`, unit-inputs.ts). Absent when none is wired. */
  unitInputs?: Readonly<Record<string, UnitInputValue>>
  /** speaker-view (P3.9): Speaker Frames' output descriptor wired into the
   *  `tracks` handle (stringified json) — `null` when the wire is there but
   *  its Speaker Frames has no output (refused, never rendered as v1) — and
   *  the manual corrections held on that Speaker Frames node (P3-18 (a)),
   *  applied at read time. */
  tracks?: string | null
  trackAssignments?: unknown
  /** camera-switch: a Speaker Map result wired into the `speakerMap` handle
   *  (stringified json; "" when the wire is there but its upstream produced
   *  nothing — refused, never read as unwired). Absent when nothing is wired. */
  speakerMapResult?: string
  /** edit-plan: an optional upstream silence-ranges object (json) wired into the
   *  `silence` handle — the stringified `{version, ranges}` from a silence-detect
   *  node's json output. Parsed in the payload builder. */
  silence?: string
  /** edit-plan: the wired media sources (the `sources` handle), each carrying its
   *  source NODE id (minted once as the EdlSource id, never re-derived), its URL,
   *  a kind derived from the producer type, and (when the producer exposes it) the
   *  source's duration in seconds — the payload builder picks the master source's
   *  duration for the reserve bucket so an orchestrated run is not forced to the
   *  ceiling. The builder also annotates each row with the node's per-source config
   *  (role/speakers/offsetMs/kind override) into the plugin's `sources[]`. Richer
   *  than apply-edl's positional `sources`. */
  editPlanSources?: Array<{ nodeId: string; url: string; kind: "video" | "audio"; duration?: number; label?: string }>
  /** edit-plan: audio-sync's result (stringified json) from the `offsets`
   *  handle — the payload builder writes it onto the sources' `offsetMs`
   *  (`applyAudioSyncOffsets`, B4). */
  editPlanOffsets?: unknown
  /** edit-plan: the node the transcript was made from, when the canvas shows
   *  it (`editPlanTranscriptOrigin`) — checked against the master's clock. */
  editPlanTranscriptOrigin?: string
  /** audio-sync: the recordings wired into the `sources` handle, in wire order,
   *  each carrying its source NODE id — which becomes the result's `sourceId`
   *  (the same id an edit plan mints as that recording's EdlSource id). The
   *  payload builder orders them by the node's `sourceOrder`. */
  audioSyncSources?: Array<{ nodeId: string; url: string }>
  /** content-recipe: the post's own link, from a wire into the node's `link`
   *  handle — a Video URL node's PAGE link (never its downloaded file) or a
   *  text node's text. Cited on the recipe, never fetched. */
  sourceLink?: string
  /** video-analysis: a post's link from a TEXT output wired into the node's
   *  `video` handle (the Telegram Account Trigger's Video link, a Text node).
   *  Read like the node's own link field, and before it; a wired video file
   *  still wins over both. Only an http(s) link is kept. */
  videoPageUrl?: string
  /** video-analysis: `videoUrl` is a Social Search post's own video file. Its
   *  length is read from the file before the reserve (video-analysis-post-probe),
   *  never taken from the post. */
  videoFromSocialPost?: boolean
  /** video-analysis: the wired Social Search post's video link has expired, so
   *  there is nothing to analyze until the search runs again. */
  socialPostVideoExpired?: boolean
  /** video-analysis: `videoPageUrl` is a Social Search post's page (a post
   *  that came without its own file). A page that gives no length is refused,
   *  never priced at the ceiling. */
  videoPageFromSocialPost?: boolean
  /** video-analysis: the wired Social Search post is an image or a text
   *  post — there is no video to analyze. */
  socialPostNoVideo?: boolean
}

// ---------------------------------------------------------------------------
// Execution context passed to orchestrator internals
// ---------------------------------------------------------------------------

/** Where an ADOPTED job's poll clocks start (podcast Track 0.11 follow-up).
 *  A live budgeted render re-attached on an orchestrator resume is timed from
 *  its row, not from the adoption: the poll-absolute clock from the original
 *  dispatch (`jobs.created_at`), the processing clock from the worker's pickup
 *  (`jobs.started_at`). A resume therefore never grants a fresh budget — a
 *  render adopted after its budget is spent times out on the first tick, as
 *  it would have without the re-pick. Absent fields fall back to today's
 *  "now" / first-seen-processing. */
export interface AdoptedJobClocks {
  readonly dispatchedAtMs?: number
  readonly processingStartedAtMs?: number
  /** The row's `slot_wait_ms` when adopted: its earlier ffmpeg-slot wait,
   *  credited from the first tick (Track 0.13). */
  readonly slotWaitMs?: number
  /** A job adopted while it still waits for a concurrency slot (`queued`):
   *  how long it has waited so far (now − `jobs.lane_queued_at`), credited
   *  from the first tick, so the resume neither restarts its clocks nor
   *  counts its wait against them. */
  readonly queuedMs?: number
}

/** An in-flight child job a re-picked orchestrator ADOPTS — polls to its end —
 *  instead of making a new one (`cancelInFlightChildJobs` decides which). */
export interface AdoptedChildJob {
  jobId: string
  usageLogId?: string
  creditsReserved?: number
  /** The budget the job's row declares (`lib/job-budget.ts`, read off
   *  `job_type` + `input_data` exactly as the orchestrator read the dispatched
   *  payload), so the adopting poll runs under the ceilings the original
   *  dispatch had. Undefined → the default ceilings. */
  budgetMs?: number
  /** Where the adopting poll's clocks start — set for a live budgeted render
   *  (and a job still waiting for its slot) only: the row's ORIGINAL dispatch
   *  and pickup, so a re-pick never hands the render a fresh budget.
   *  Undefined for a provider-task adoption, whose clocks start at adoption. */
  clocks?: AdoptedJobClocks
  /** A send whose task id had not come back when it was adopted, on the
   *  default provider (decided 2026-12-09): the adopting poll watches its
   *  worker's heartbeat, and once it is stale with still no task id the job is
   *  failed and refunded and the step runs fresh (`lib/reconcile/dead-send.ts`). */
  watchDeadSend?: boolean
}

export interface OrchestratorContext {
  /** The nodes that try every one of their kind (`usecaseTriesEvery`): a
   *  node named here that runs over a list tries every item (a Clip Pack's
   *  render and captions), and a stage whose nodes are all named here runs
   *  every one, each checking for a Stop before it starts (a Trailer's
   *  formats) — whichever fails. Absent, or a node not named: the default —
   *  the first failure stops what has not started yet. */
  triesEvery?: ReadonlySet<string>
  /** A continued run (`continueFromExecutionId`): the node states of the run it
   *  continues. A use-case node that failed there continues its own inner run
   *  rather than starting a new one (use-case-node.ts). */
  continuedFromStates?: Readonly<Record<string, NodeExecutionState>>
  /** The top-level nodes this run executes (an explicit subset, minus preview-gated
   *  ones). Lets a dispatch check ask "is that node part of this run?" so a partial
   *  run is not refused for a node it leaves out. Absent: no scoping known. */
  speakerViewRunIds?: ReadonlySet<string>
  executionId: string
  /** Null for an inline (use-case) run: it executes a stored snapshot, not a saved workflow. */
  workflowId: string | null
  userId: string
  triggerType: "manual" | "webhook" | "schedule" | "api" | "telegram" | "telegram_account" | "app_run" | "use_case"
  triggerData?: Record<string, unknown>
  /** How the run was started (`WorkflowExecutionJob.importVia`): what its imports of links are held to. */
  importVia?: "session" | "api" | "app" | "mcp"
  /** Abort signal — set when execution is cancelled */
  cancelled: boolean
  /** Epoch ms of last cancel-check DB query (shared across parallel nodes to avoid duplicate queries) */
  lastCancelCheckMs?: number
  /** Workflow settings (character definitions, prompt templates) */
  workflowSettings?: Record<string, unknown>
  /** Called when a worker-queued node creates its job — allows the orchestrator
   *  to surface the jobId on nodeStates before execution completes. */
  onJobCreated?: (nodeId: string, jobId: string) => void
  /** Called as a worker-queued job's progress changes (0-100). Used to drive
   *  per-node progress bars in the UI during backend orchestrator runs.
   *
   *  `awaitingReview` (spec 2026-09-03-job-policy-hook-design §17.10) is the
   *  job-policy sidecar: true while the row sits in `pending_review`, so the
   *  canvas can paint "awaiting review" chrome instead of a bar that will
   *  never move again. It is passed on EVERY tick, including the false one
   *  that clears it when the review resolves. */
  onJobProgress?: (jobId: string, progress: number, awaitingReview?: boolean) => void
  /** Called while a sync-HTTP node waits for its route's concurrency slot
   *  (sync-node-slot.ts): its place in line on every check, then null once
   *  the wait is over. The orchestrator shows it as the node's `queueInfo`. */
  onNodeQueued?: (nodeId: string, queue: NodeQueueInfo | null) => void
  /** The largest `pending_review` dwell time (ms) any child job of this
   *  execution has accumulated so far, written by `pollJobToCompletion`.
   *
   *  The orchestrator subtracts it from the 120-minute WORKFLOW_TIMEOUT_MS
   *  (spec §6.3): a review queue's clock is not a worker's, and without this
   *  a run whose only laggard is a human review gets failed at the execution
   *  level even though every node-level clock was correctly frozen. MAX, not
   *  sum: sibling holds overlap in wall-clock time, so summing would
   *  over-credit a fan-out. */
  maxChildHeldMs?: number
  /** Σ over this execution's budgeted dispatches of how far each declared
   *  budget reaches past `NODE_TIMEOUT_MS` (podcast Track 0.11 —
   *  `lib/job-budget.ts`). The orchestrator's cap is `WORKFLOW_TIMEOUT_MS`
   *  plus this (`workflowCapMs`). Grown by `addBudgetExcess`: at dispatch of a
   *  node whose job declares a budget (apply-edl), on adopting such a job, and
   *  when a component node's inner execution finishes (its own summed excess).
   *  Inline sub-workflows share this context, so their long nodes count too.
   *  Undefined (= 0) for a run with nothing budgeted — today's 120 minutes. */
  budgetExcessMs?: number
  /** The wall-clock time (ms) during which at least one of this run's child
   *  jobs waited for a concurrency slot (`queued`) since this orchestrator
   *  attempt started — the UNION of their waits, so siblings waiting at once
   *  count once and waits one after another count in full. Grown by
   *  `pollJobToCompletion` and by a component or use-case node for its inner
   *  run (`lib/concurrency-lanes/execution-wait.ts :: addRunLaneWait`).
   *  Queued time never counts against a workflow clock (decided 2026-10-30:
   *  nothing fails for waiting): the orchestrator takes it off the elapsed
   *  time its cap is measured against, and persists it to
   *  `workflow_executions.lane_wait_ms` (only while non-zero) for the stale
   *  sweeps. Undefined (= 0) while nothing waits. */
  laneWaitMs?: number
  /** The waits `laneWaitMs` counts, as merged `[from, to]` intervals (epoch
   *  ms), sorted and non-overlapping, at most `MAX_LANE_WAIT_INTERVALS`
   *  (`addRunLaneWait`). Undefined while nothing waits. */
  laneWaitIntervals?: Array<[number, number]>
  /**
   * How many nodes this run dispatches at once, decided ONCE when the run
   * starts (`dispatchWidth` in workers/orchestrator-worker.ts) and fixed for
   * the run, so turning concurrency lanes on or off mid-run never changes a
   * run's width halfway. `lanesEnforced` false: `width` is today's
   * per-execution limit, and an inline sub-workflow keeps
   * `MAX_CONCURRENT_NODES_PER_EXECUTION`. True: `width` is
   * `ORCHESTRATOR_DISPATCH_WIDTH` for the run's levels, its list fan-outs and
   * its sub-workflows, and the user's lanes do the limiting. Absent (a context
   * built outside the orchestrator): today's limits.
   */
  runDispatch?: { lanesEnforced: boolean; width: number }
  /**
   * What each node's figure already counts of its job's STEPS (child jobs),
   * by job id (`run-step-charges.ts`): `included` is the steps' settled charge
   * it added, `final` whether every step had settled and been read then. When
   * the run ends, `settleRunStepCharges` reads the jobs again whose steps were
   * not final (and the failed nodes' jobs), so a step that settles after its
   * parent completed still reaches the execution total, the app-run total and
   * the creator fee base. Run-scoped, never persisted.
   */
  stepCharges?: Map<string, { included: number; final: boolean }>
  /** Node IDs that have upload-* ancestors — their jobs should be force_private */
  uploadDescendantIds?: Set<string>
  /** In-flight child jobs from a prior (crashed) orchestrator attempt that the
   *  node executor ADOPTS (polls the existing job) instead of creating a new
   *  one: a provider job whose call already went out (audit A2 — no second
   *  provider charge), or a budgeted render whose worker is still heartbeating
   *  (Track 0.11 follow-up — the render never restarts; `clocks` carry its
   *  original start). Keyed by the owning node's adoption slot — its id at
   *  the top level, its sub-workflow path and id inside a sub-workflow
   *  (`adoptionSlot`, decided 2026-12-09); populated on re-pick by
   *  cancelInFlightChildJobs. A node's single run only — a fan-out's
   *  iterations are in `adoptableIterations`. */
  adoptableJobs?: Map<string, AdoptedChildJob>
  /** The same for a fan-out's ITERATIONS (decided 2026-12-09): node slot →
   *  iteration index → the job the prior attempt started for that iteration,
   *  whose paid call already went out and which the stop rule leaves to finish.
   *  The resumed fan-out polls it for that index instead of dispatching the
   *  iteration again (`takeAdoptedJob`), so no one pays for it twice. Kept
   *  apart from `adoptableJobs`, whose entries a Stop finishes before the run
   *  ends: a re-picked run claimed `stopping` does not wait for these — they
   *  finish in the owner's library, charged, and nothing is run again. */
  adoptableIterations?: Map<string, Map<number, AdoptedChildJob>>
  /** Single-run adoptions of rows made before the sub-workflow stamp existed,
   *  by node id: the first node of that id to ask takes one, at the top level
   *  or inside any sub-workflow, as before the stamp (decided 2026-12-09;
   *  `setAsideUnstampedAdoptions`). */
  unstampedJobs?: Map<string, AdoptedChildJob>
  /** A Stop after current is finishing this re-picked run's adopted jobs
   *  (the orchestrator's `finishingAdopted`): nothing new may start, so a dead
   *  send it replaces is not run again (decided 2026-12-09). */
  finishingAdoptedOnly?: boolean
  /** A step whose adopted send died found the run already ended — another
   *  writer (a sweep onto a live run) wrote its end (decided 2026-12-09). This
   *  attempt ends at its level boundary and writes no status over that end. */
  runAlreadyEnded?: boolean
  /** Whether this execution is running a published app (affects free-tier app credit allowance) */
  isAppRun?: boolean
  /**
   * An app run's continuation (`continueFromExecutionId`): the root of its
   * chain — the chain's first run, the same for every generation
   * (lib/continuation-run-root.ts). Set at pickup. Absent: not an app run's
   * continuation. Its UGC Clip names it (`ugcClipRunKey`), so a continuation
   * hands back the clips its earlier attempts finished.
   */
  runRootExecutionId?: string
  /** Pool-aware spend-surface mode (D1 v2): true when the run was triggered
   *  from a first-party consumer surface while the flag is on. Payg-ness
   *  resolves downstream (credits layer / RPC self-gate); free users and
   *  subscribers are unaffected, so the flag threads unconditionally. */
  webFreeMode?: boolean
  /**
   * The podcast pack that paid for this run (lib/covered-step.ts): every step
   * reserves and settles 0 credits. Read at pickup from the use-case run's
   * wrapper job (`input_data._coveredBy`), never from the queue payload, so a
   * run picked up again is still covered. Absent for every other run.
   */
  coveredBy?: string
  /** Copied from the job at pickup — see WorkflowExecutionJob.cheapLanesOnly.
   *  Inline sub-workflows share this context; a component's inner run is a
   *  new job, so the component dispatch sends it across the HTTP hop. */
  cheapLanesOnly?: boolean
  /**
   * The execution's resolved payer (P14), coalesced from the payload by the
   * worker — never absent past that point. Sub-workflows and every node
   * dispatch read THIS; nothing below the worker re-resolves (one payer per
   * execution, even across a mid-run membership change).
   */
  billingContext: BillingContext
  /** Current component nesting depth (limit 5, like sub-workflows) */
  componentDepth?: number
  /** Slugs of ancestor components in the execution chain — used for cycle detection */
  executingComponentIds?: string[]
  /** Owner of the top-level workflow being executed (workflows.user_id or
   *  published_apps.creator_id). Distinct from `userId`, which is the runner:
   *  a shared workflow or an app run executes under the runner's identity but
   *  must only resolve sub-workflow references belonging to the owner. */
  workflowOwnerId?: string
  /**
   * Per top-level node id, the palette / moodboard values (`palette:<id>`,
   * `moodboard:<id>`) its SAVED direction held — recorded by the orchestrator
   * BEFORE it merges the run request's `inputOverrides` into the graph. A value
   * listed here was supplied by the workflow's owner and resolves among the
   * owner's rows; any other value on a listed node was supplied by the run and
   * resolves among the runner's (`node-user-direction.ts`). Absent = no record:
   * every value is the runner's.
   */
  savedDirectionRefs?: ReadonlyMap<string, ReadonlySet<string>>
  /**
   * The run executes its graph as published: a share link's viewer, or a run of a published
   * version (an app's runner, a component's caller, the author included). Set once at pickup.
   */
  runsAsPublished?: boolean
  /** With `runsAsPublished`: the strip set every graph the run loads is stripped by (ugc-composed-graph.ts), by sub-workflow path. */
  ugcStripSet?: import("@nodaro/render-rules").UgcStripSet
  /** Copied from the job at pickup — see WorkflowExecutionJob.ownerInitiated. */
  ownerInitiated?: boolean
  /** Copied from the job at pickup — see WorkflowExecutionJob.reviewerPresent. UGC Creator draws every option
   *  for a person to pick, and a run that would execute one with options waiting is refused, only on such a run. */
  reviewerPresent?: boolean
  /** Does the preview stop rule apply to this run? Set once at pickup: the
   *  rollout flag (`PREVIEW_STOP_RULE_ENABLED`) is on AND the job carries
   *  `reviewerPresent` (one queued before the deploy does not, and runs as it
   *  would have then) AND the job does not carry `previewStopRule: false`.
   *  Absent = it does not apply. Inline sub-workflows share this context, so
   *  their backstop follows the same answer; a component's inner run is a new
   *  job, so the component dispatch sends this answer across the HTTP hop
   *  (`WorkflowExecutionJob.previewStopRule`). */
  previewStopRule?: boolean
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Max time for a single node to process after the worker picks it up (ms).
 *  Sized to cover the longest legitimate KIE poll budget (`kie-lip-sync` is
 *  ~60min at MAX_POLL_ATTEMPTS_LIP_SYNC_LONG=360 × 10s cap) plus 30-min
 *  headroom. Without this, lip-sync nodes time out the orchestrator before
 *  the upstream completes, and the workflow_execution row stays `failed`
 *  even when reconcile later recovers the underlying job.
 *
 *  The DEFAULT: a node whose job declares a budget (apply-edl — a final render
 *  of a long episode is hours of ffmpeg) is held to that budget instead, and
 *  the execution's cap grows by the same excess (`lib/job-budget.ts ::
 *  nodeCeilings` / `workflowCapMs`, podcast Track 0.11). */
export const NODE_TIMEOUT_MS = 90 * 60 * 1000 // 90 minutes

/** Max time for an entire workflow execution (ms). Sized to cover a
 *  generate-video-pro multi-segment stitch (each segment a full KIE
 *  generation, up to NODE_TIMEOUT_MS=90min for the node itself) landing
 *  inside a workflow alongside other nodes, with headroom beyond the
 *  per-node ceiling. This is the EXECUTION ceiling only —
 *  it no longer mirrors the BullMQ `lockDuration`, which is short and
 *  auto-renewed (ORCHESTRATOR_LOCK_MS in orchestrator-worker.ts). Shrinking
 *  the lock does NOT shrink how long an execution may run.
 *
 *  The cap for a run with nothing budgeted. A run that dispatched long renders
 *  gets this plus the sum of their excesses (`OrchestratorContext.
 *  budgetExcessMs`, `lib/job-budget.ts :: workflowCapMs`). */
export const WORKFLOW_TIMEOUT_MS = 120 * 60 * 1000 // 120 minutes

/** Polling interval for checking job completion (ms) */
export const JOB_POLL_INTERVAL_MS = 3_000 // 3 seconds

/** Absolute max time a single poll loop can run, including queue wait (ms).
 *  Safety net — even if the job stays "pending" forever (worker down), we bail out.
 *  Grows by a budgeted node's excess exactly like `NODE_TIMEOUT_MS`
 *  (`lib/job-budget.ts :: nodeCeilings`). */
export const POLL_ABSOLUTE_TIMEOUT_MS = 90 * 60 * 1000 // 90 minutes

/** Max depth for sub-workflow nesting */
export const MAX_SUB_WORKFLOW_DEPTH = 5
