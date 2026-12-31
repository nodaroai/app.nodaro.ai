import type { NodaroClientCore } from "../core.js"
import type { ExternalWalletDenyReason, ExternalWalletOffer } from "@nodaro/shared/credits"

/**
 * A job's lifecycle status. Hand-copied mirror of `JOB_STATUSES` in the
 * platform's `backend/src/lib/job-status.ts` — nothing links the two at build
 * time, so a new member has to be added here in the same change.
 *
 * `pending_review` is IN-FLIGHT, NOT TERMINAL: a job policy registered by the
 * deployment held the output for a human reviewer. Treat it like `processing`
 * in a `switch` — keep waiting, do not re-run — and it resolves to `completed`
 * (approved), `failed` (rejected, carrying an `error_hint` with
 * `kind: "policy-block"`) or `cancelled` (a held job is cancellable like any
 * in-flight job). `credit_status` reads `"reserved"` for the whole hold. Only
 * appears on deployments that register a job policy; `runAndWait` throws
 * {@link JobHeldError} on the first held tick rather than waiting it out.
 */
export type JobStatus =
  | "pending"
  | "queued"
  | "processing"
  | "pending_review"
  | "completed"
  | "failed"
  | "cancelled"

/**
 * A PROVIDER's verdict: the model's own safety filter refused the output.
 * `class` distinguishes a deterministic block (copyright/likeness — retrying
 * the same request never helps) from `safety`, whose filter is known to be
 * non-deterministic for some models: `retried` says whether the worker
 * already spent its one extra attempt, and `suggestedProvider` — present
 * only when the catalog declares a fallback for the model that failed — is a
 * real model id the SAME prompt/references can be retried on.
 */
export type SafetyBlockHint = {
  kind: "safety-block"
  class: "copyright" | "likeness" | "safety"
  retried: boolean
  suggestedProvider?: string
  /**
   * Present when the provider named what it refused. `"input_video"`: the
   * input video itself; sending a different clip is the fix. `"input_image"`:
   * one of the input images, refused as possibly copyrighted (with
   * `class: "copyright"`); sending a different picture is the fix. `"prompt"`:
   * the provider's own words named the prompt; changing the prompt is the fix.
   * `"audio"`: the provider's own words blamed the generated audio, not the
   * picture. Treat an unknown value as absent.
   */
  subject?: "input_video" | "input_image" | "prompt" | "audio"
}

/**
 * A NODARO-side verdict, not a provider's: a job policy registered by the
 * deployment rejected the request (`hookPoint: "request"` — nothing ran, and
 * the call itself failed with {@link JobBlockedError}) or the finished output
 * (`hookPoint: "result"` — the result was blocked and never published).
 *
 * `reason` is USER-SAFE BY CONTRACT — the platform guarantees the policy's
 * machine text (scores, labels) never reaches it — so show it to the person
 * who made the request as-is. `policyId` identifies the deployment's policy,
 * not a Nodaro product feature. Only occurs on deployments that register a
 * job policy.
 */
export type PolicyBlockHint = {
  kind: "policy-block"
  policyId: string
  reason: string
  hookPoint: "request" | "result"
  /**
   * `true` on a blocked RESULT whose charge was kept: the run was charged as
   * if it had completed, and its credits are not returned. Absent on every
   * block that was refunded.
   */
  creditsKept?: true
}

/**
 * The job ran out of credits partway: a step that reserves its own credits
 * (for example, a step of a Video Remake or trend run) was refused —
 * the balance could not cover it, or a plan or workspace cap was reached. The
 * job failed and its credits were refunded; ask the person to top up (or raise
 * the cap), then run it again.
 *
 * `code` is the refusal's own code, a lowercase snake_case token — for
 * example `insufficient_credits`, `free_video_limit`, `instance_cap_reached`,
 * `budget_exceeded`, `member_cap_exceeded` or `user_allowance_exceeded`. Treat
 * an unknown code like `insufficient_credits`.
 *
 * With `code` `external_wallet_denied` (a deployment's external wallet
 * declined the charge), the hint may also say why (`reason`) and the next
 * step the wallet offers (`offer`, always with `actionUrl`, the `https`
 * address where the person takes it). Each is present only when the wallet
 * said it; a hint without them reads exactly as before.
 */
export type CreditsHint = {
  kind: "credits"
  code: string
  reason?: ExternalWalletDenyReason
  offer?: ExternalWalletOffer
  actionUrl?: string
}

/**
 * The provider refused the job's input video without naming a content-policy
 * class (its message is about the file, not a policy). Treat it like any
 * other failure — no fallback model is offered — except that the input to
 * change is known: send a different clip.
 */
export type InputRefusedHint = {
  kind: "input-refused"
  subject: "input_video"
}

/**
 * The job never got a slot to run in, so it did not run, and its credits were
 * refunded. `reason`: `timeout` — it waited longer than the platform's queue
 * timeout for one of the account's concurrency slots; `lost` — its place in
 * line was lost and could not be restored; `live-wait` — a synchronous call
 * could not get a slot within its wait limit. `waitedMinutes` is the whole
 * minutes it waited, rounded down. Run it again; treat an unknown `reason`
 * like `timeout`.
 */
export type QueueTimeoutHint = {
  kind: "queue-timeout"
  reason: "timeout" | "lost" | "live-wait"
  waitedMinutes: number
}

/**
 * The provider refused the request as it was sent, naming a fault of it (a
 * setting, a file's format or size, the prompt's length). The same request is
 * refused the same way, so do not run it again unchanged: change the input
 * images, the video, the prompt or the settings. Not a content-policy block. On a
 * job made of steps (a Video Remake or trend run), one step's refusal.
 * `subject: "input_video"`: the provider's words name the input video as the
 * fault (its length or size, or no character found in it), so a different clip
 * is what can change.
 */
export type RequestRefusedHint = {
  kind: "request-refused"
  subject?: "input_video"
}

/**
 * The platform refused the job's input file from what the file is, before any
 * provider call, so the same file is refused the same way on every run: do not
 * run it again unchanged, send a different file. The job's credits are
 * refunded. `reason`: `image` — a picture or a GIF where audio or a video with
 * sound is needed (a separation's source); `no-sound` — a video with no sound
 * in it, where its sound is what the job uses; `too-large` — a video over the
 * size the job can take its sound out of (send a shorter clip, or its audio).
 * Treat an unknown `reason` as a refusal of the input file.
 */
export type InputUnusableHint = {
  kind: "input-unusable"
  reason: "no-sound" | "image" | "too-large"
}

/**
 * A job's `jobs.error_hint` (migration 376) — a user-safe, machine-readable
 * failure verdict, so a caller can act on it without parsing `error_message`
 * prose. One column, several verdict sources; `kind` is the discriminant.
 *
 * HAND-COPIED MIRROR of `ErrorHint` in the platform's
 * `backend/src/lib/safety-block.ts` (which names this file in its own
 * comment). Nothing links the two at build time: a new arm there has to be
 * pasted here verbatim in the same change, with a changeset.
 * `packages/client/dist/index.d.ts` is REBUILT, never hand-edited.
 */
export type JobErrorHint = SafetyBlockHint | PolicyBlockHint | CreditsHint | InputRefusedHint | QueueTimeoutHint | RequestRefusedHint | InputUnusableHint

/**
 * The billing lifecycle of a job's credit reservation — `usage_logs.status`
 * for the job's `usage_log_id`. `null` when the job has no usage log (e.g. a
 * free run) or hasn't reserved credits yet.
 */
export type CreditStatus = "reserved" | "committed" | "refunded"

/**
 * Where a job (or a workflow run) that is waiting for a free concurrency slot
 * stands in line — the `queue` field of a status read. Present ONLY while it
 * waits (a job's `status` is `queued`); absent on every other read, and when
 * the server could not read the line at that moment.
 *
 * HAND-COPIED MIRROR of `QueueInfo` in the platform's
 * `backend/src/lib/concurrency-lanes/queue-info.ts` (its `lane`, `reason` and
 * `upgradeHint` lists are `vocabulary.ts` there). Nothing links the two at
 * build time: a change there has to be pasted here in the same change, with a
 * changeset. Treat an unknown `lane` or `reason` like a known one you do not
 * special-case.
 */
export interface JobQueueInfo {
  /**
   * The kind of work it waits to run as: `provider` (a call to an AI
   * provider), `llm` (a text model call), `local` (processing on the
   * platform's servers) or `run` (a whole workflow run or pipeline).
   */
  lane: "provider" | "llm" | "local" | "run"
  /** Its place in line: `1` runs next. */
  position: number
  /** How many of that kind its line runs at once (`0` for a `server_busy` wait). */
  limit: number
  /** How many run in that line now (`0` for a `server_busy` wait). */
  running: number
  /**
   * `user_lane`: the line (yours, or the workspace's) is full. `provider_ceiling`:
   * the provider is busy across the platform. `server_busy`: the server is busy
   * across the platform.
   */
  reason: "user_lane" | "provider_ceiling" | "server_busy"
  /** How long it has waited so far, in whole seconds, from when it first started waiting for a slot. */
  waitedSeconds: number
  /**
   * What would let more run at once — set only when the line itself is full
   * (`reason: "user_lane"`): `"plan"`, a bigger plan; `"workspace"`, the
   * workspace's plan (the work is billed to a workspace). `null` otherwise.
   */
  upgradeHint: "plan" | "workspace" | null
}

/** A job owner's rating of their job — set with {@link JobsResource.rate}. */
export type JobRating = "good" | "bad"

/**
 * The `rating` filter of {@link JobsResource.list}: one rating, any rating
 * (`"rated"`) or none (`"unrated"`).
 */
export type JobRatingFilter = JobRating | "rated" | "unrated"

/**
 * The `output_data` of a completed video job (narrow `Job.output_data` to it
 * when the job produced a video).
 *
 * `videoUrl` is always a file a browser can play. When the provider's file is
 * one the browser-safe step would change (it is not H.264 in yuv420p: an HEVC
 * 10-bit or HDR file, say), that file is kept untouched as `originalVideoUrl`
 * and `videoUrl` is its 8-bit H.264 preview (an HDR original's is tone-mapped
 * to SDR). Download `originalVideoUrl` when it is there; play `videoUrl`. A
 * watermarked run keeps no original.
 *
 * `videoPreviewUnavailable` is `true` when the preview could not be made:
 * `videoUrl` is then the original itself, which some browsers cannot play.
 */
export interface VideoJobOutput {
  videoUrl: string
  thumbnailUrl?: string | null
  originalVideoUrl?: string
  videoPreviewUnavailable?: true
  [key: string]: unknown
}

/** The file format of a 3D model result. */
export type Model3dFormat = "glb" | "usdz" | "3mf" | "stl" | "obj" | "fbx" | "usd"

/**
 * The `output_data` of a completed job that made a 3D model (narrow
 * `Job.output_data` to it for a node whose `outputType` is `model3d`).
 *
 * Exactly one of `modelUrl` and `modelArchiveUrl` is present: a format that
 * is one file (`glb`, `usdz`, `3mf`, `stl`) answers the model file as
 * `modelUrl`; a format that is several files (`obj`, `fbx`, `usd`: the model
 * with its material and texture files) answers their ZIP package as
 * `modelArchiveUrl`. `modelFileName` is the download's name and `modelBytes`
 * its size in bytes. `modelPreviewable` is present for a `glb` only: `true`
 * when the stored file is a self-contained glTF 2.0 binary a viewer may open
 * (it names no file outside itself, needs no decoder and is within the
 * preview's limits), `false` when it is delivered as a download only.
 */
export interface Model3dJobOutput {
  modelUrl?: string
  modelArchiveUrl?: string
  modelFormat: Model3dFormat
  modelFileName: string
  modelBytes?: number
  modelPreviewable?: boolean
  [key: string]: unknown
}

/**
 * Job record returned to non-admin SDK consumers. Field names are snake_case
 * to match the wire format (per the OpenAPI fix in Phase 1).
 *
 * Sensitive fields stripped server-side for non-admin callers:
 * `provider`, `provider_cost`, `display_cost`, `credits_actual`. USD
 * pricing is admin-only across api/sdk/mcp — non-admin consumers see
 * only the `credits` abstraction. Server-only nested job data (including
 * Recast's private remux base) is stripped for every caller, including admins.
 */
export interface Job {
  id: string
  status: JobStatus
  progress: number
  user_id: string
  input_data: unknown
  output_data: unknown
  error_message: string | null
  /** The provider's own words for a failure, as the server stored them with
   *  links cut to their host and secrets removed; `null` when the failure had
   *  no provider text (a platform refusal, a timeout, a queue wait that ran
   *  out), on a job of a workflow run whose workflow you cannot open (someone
   *  else's share link or published app you ran — the words can quote its
   *  prompt), on a deployment that keeps these words for its administrators,
   *  and on a job of a feature whose technical detail is kept for the
   *  deployment's administrators (who read it with `[admin only]` at its
   *  start). Display it beside `error_message`; branch on `error_hint`, never
   *  on these words. Absent on an older server. */
  error_detail?: string | null
  /** Present on a failed job the worker classified as a provider
   *  content-policy block (`kind: "safety-block"`) or that a deployment's job
   *  policy rejected (`kind: "policy-block"`); absent/null otherwise.
   *  User-safe by construction — narrow on `kind` before reading the rest. */
  error_hint?: JobErrorHint | null
  /** PR9: the job's credit reservation lifecycle, derived server-side from
   *  `usage_logs.status`. `null` when there is no usage log to report. Never
   *  changes the meaning of `credits` (the reserved amount) below. */
  credit_status?: CreditStatus | null
  /** The credits the job itself HELD when it was accepted. Never changes — a
   *  job can settle below it; read {@link Job.credits_charged} for what it cost. */
  credits: number | null
  /**
   * What the job actually cost once its hold settled, INCLUDING the steps it
   * ran: a job that runs other jobs for you (a Video Remake or trend run) is
   * charged for each of its steps, and they are not listed on their own. A step adds its charge once it settles. Can be lower than
   * {@link Job.credits_held} (the unused part goes back to the balance). `0`
   * when the run's own hold was refunded, plus any settled steps (a refunded
   * Video Remake run some of whose steps settled reads
   * `credit_status: "refunded"` with `credits_charged: 165`). `null` while the
   * job's own hold is still open (even when some steps have settled), when
   * nothing in the run was reserved, or when its steps could not be read for a
   * moment (unknown — never a lower figure). Sum this — not `credits` — to
   * total spend. Returned by `get()` and `list()`.
   */
  credits_charged?: number | null
  /** The run's hold: the job's own `credits` plus its steps' holds (equals `credits` for a job with no steps). */
  credits_held?: number | null
  /** What went back from `credits_held` once every hold in the run settled; `null` until then. */
  credits_released?: number | null
  job_type: string | null
  created_at: string
  started_at: string | null
  completed_at: string | null
  /**
   * Provenance: which kind of caller created the job — one of
   * `"internal" | "mcp" | "app" | "cli" | "sdk" | "extension" | "web" | "api"`.
   * `source_detail` narrows it (origin host, `extension/<name>` label,
   * `sdk/<version>`, MCP client name, developer-app id). Descriptive only;
   * lets a library view label or filter media by origin.
   */
  source?: string | null
  source_detail?: string | null
  /** The generation session this job was born in (the `sessionId` sent with
   *  the generation request), or null. See `client.sessions`. */
  session_id?: string | null
  /**
   * With `list({ withSessions: true })`: every session that holds the job now,
   * each linkable — empty when it is in no session (General). Absent otherwise.
   */
  sessions?: JobSessionRef[]
  /**
   * When the job was deleted, on a job read from the Trash
   * (`client.trash.list()`). A deleted job is left out of every other read, so
   * this is otherwise absent or `null`.
   */
  deleted_at?: string | null
  /**
   * Whether the job's owner favorited it (`client.gallery.toggleFavorite`).
   * Returned by `get()` and `list()`. Absent from an older server, and when
   * the server could not read it for a moment — treat absent as unknown,
   * never as `false`.
   */
  favorited?: boolean
  /**
   * The owner's rating of the job ({@link JobsResource.rate}), or `null` when
   * unrated. Returned by `get()` and `list()`; absent like `favorited`.
   */
  rating?: JobRating | null
  /**
   * The owner's own name for the job ({@link JobsResource.rename}) — "Wedding
   * toast, final" — or `null` until named. One line of plain text, up to 120
   * characters. Returned wherever the job is: `get()`, `list()`, a session's
   * items, the Trash. Absent from an older server.
   */
  title?: string | null
  /**
   * The job's picture: the owner's cover ({@link JobsResource.update}), else
   * the art the provider made with the result (a Suno song's cover), else
   * `null`. Show it in place of any provider art. Returned wherever the job
   * is: `get()`, `list()`, a session's items, the Trash, the library's rows,
   * a share. Absent from an older server.
   */
  coverUrl?: string | null
  /**
   * Where the job stands in line while it waits for a free slot: present on
   * `get()` only while `status` is `queued` (never on `list()`). See
   * {@link JobQueueInfo}.
   */
  queue?: JobQueueInfo
}

export interface CancelJobResult {
  success: true
  cancelled: number
  /**
   * `true` when the job could not be stopped because its provider call is
   * already running — a metered LLM job's call, an external provider task. It
   * finishes and is charged only what it used.
   */
  inFlight?: boolean
}

/**
 * The kind of caller that created a job (`Job.source`). Hand-copied mirror of
 * `JOB_SOURCES` in the platform's `backend/src/lib/job-source.ts`.
 */
export type JobSource = "internal" | "mcp" | "app" | "cli" | "sdk" | "extension" | "web" | "api"

export interface DeleteJobResult {
  success: true
}

/** A session that holds a job now (`Job.sessions`). */
export interface JobSessionRef {
  id: string
  title: string | null
  /** The session's project, or `null` when it has none. */
  projectId: string | null
}

export interface ListJobsParams {
  /** One status or several (a job matching any of them). An unknown status is a 400. */
  status?: JobStatus | readonly JobStatus[]
  /** Exact match on `input_data.type` — the route that created the job
   *  (`"llm-structured"`, `"video-analysis"`, …). One value or several (up to 50). */
  type?: string | readonly string[]
  /** Exact match on `input_data.origin` — the client app that sent it. */
  origin?: string
  /** The surface that created the job (`Job.source`): `"mcp"` lists what your
   *  MCP clients (Claude, ChatGPT, …) made. One value or several. */
  source?: JobSource | readonly JobSource[]
  /** `true`: only jobs you favorited; `false`: only jobs you did not. */
  favorited?: boolean
  /** Your rating: `"good"`, `"bad"`, any (`"rated"`) or none (`"unrated"`). */
  rating?: JobRatingFilter
  /** The jobs of one generate-image batch (`count` / `models`) — its `batchId`. */
  batchId?: string
  /**
   * The jobs a session of this project holds now — or, `"none"`, a session
   * with no project. Each job once, however many sessions hold it. Not with
   * `inSession: false`.
   */
  projectId?: string | "none"
  /**
   * `false`: the jobs no session holds now (General), whatever session they
   * were born in. `true`: the jobs at least one session holds.
   */
  inSession?: boolean
  /** `true`: each job carries `sessions`, the sessions that hold it now. */
  withSessions?: boolean
  /** Include completed programmatic video results alongside the session type slugs. */
  videoHistory?: "video" | "remake" | "both"
  /** Page size, 1–100 (server default 50). */
  limit?: number
  /** The previous page's `next`. */
  cursor?: string
}

/** What {@link JobsResource.rate} answers: the job's rating now. */
export interface RateJobResult {
  data: { jobId: string; rating: JobRating | null }
}

/** What {@link JobsResource.rename} answers: the job's name now (`null` once cleared). */
export interface RenameJobResult {
  data: { jobId: string; title: string | null }
}

/**
 * A job's cover picture as {@link JobsResource.update} takes it: one of YOUR
 * images on Nodaro — a library asset by its id, or its address on Nodaro's
 * storage — or `null` to clear it (the job then shows the provider's art, or
 * none). Any other address is refused.
 */
export type JobCoverInput = { assetId: string } | { url: string } | null

/** {@link JobsResource.update}'s changes; each optional, at least one. */
export interface UpdateJobParams {
  /** The name, or `null` (or `""`) to clear it. Trimmed; one line of plain text, 1–120 characters. */
  title?: string | null
  /** The cover picture, or `null` to clear it. */
  cover?: JobCoverInput
}

/** What {@link JobsResource.update} answers: each field it was sent, as the job now has it. */
export interface UpdateJobResult {
  data: { jobId: string; title?: string | null; coverUrl?: string | null }
}

/**
 * {@link JobsResource.fromUpload}'s body: an image edited in the browser,
 * already stored with `client.uploads.upload`, and what it was made from.
 */
export interface JobFromUploadParams {
  /** The edited image's `assetId`, as `client.uploads.upload` returned it. */
  assetId: string
  /** The job whose image was edited. */
  sourceJobId?: string
  /** Which of `sourceJobId`'s images was edited, when it made several. Default: its `imageUrl`. */
  sourceImageUrl?: string
  /** The upload that was edited, when the source is not a job. Not with `sourceJobId`. */
  sourceAssetId?: string
  /** The editor's design state, stored with `client.uploads.uploadJson`, so the edit can be reopened. */
  editStateUrl?: string
  /** The generation session to file the job in. */
  sessionId?: string
}

/** A list filter value as the query string carries it: several are comma-separated. */
function listParam(value: string | readonly string[] | undefined): string | undefined {
  if (value === undefined) return undefined
  return typeof value === "string" ? value : value.join(",")
}

export interface ListJobsPage {
  /**
   * A page may hold fewer than `limit` rows — even none — and still carry a
   * `next`. Page on `next`, never on `data.length`.
   */
  data: Job[]
  /** Pass back as `cursor` for the next page; `null` on the last one. */
  next: string | null
}

/**
 * Lean job status returned by `GET /v1/jobs/:id/status`. Skips the
 * `input_data` JSONB and cost columns. Its `output_data` still goes
 * through the server-only nested-field redaction. Intended for poll loops that
 * only need progress/output/error, and when the job finished.
 */
export interface JobStatusResult {
  id: string
  status: JobStatus
  progress?: number
  output_data?: unknown
  error_message?: string | null
  /** See {@link Job.error_detail}. */
  error_detail?: string | null
  /** PR9: see {@link Job.error_hint}. */
  error_hint?: JobErrorHint | null
  /** PR9: see {@link Job.credit_status}. */
  credit_status?: CreditStatus | null
  /** When the job finished, on the server's clock; null until it has. */
  completed_at?: string | null
  /** Present only while `status` is `queued` (the job waits for a free slot). See {@link JobQueueInfo}. */
  queue?: JobQueueInfo
}

/** A box on a picture, in shares of it: 0 to 1000 of its width and height, `x1`/`y1` the top left corner. */
export interface LayerEditBox { x1: number; y1: number; x2: number; y2: number }

/** One layer of a {@link LayerEdit}. */
export interface LayerEditLayer {
  /** The split job the layer is from: the edit's own, or another completed split of yours. */
  split: string
  /** The layer's place in that split's `output_data.layerData`, 1-based. */
  key: number
  /** False keeps the layer in the edit but leaves it out of the picture. */
  visible: boolean
  /**
   * Where the layer is drawn, in shares of the picture; a corner may sit up to
   * one whole picture outside it (-1000 to 2000). Absent: where its split put it.
   */
  box?: LayerEditBox
  /**
   * The part of the layer's own file that is drawn into `box`, in shares of
   * that file: 0 to 1000 of its width and height, inside it, each side at
   * least 1. The box is then the box of what is seen (an element in a layer
   * that is a whole transparent canvas), not of the whole file, and `rotation`
   * turns about that element's centre. Measured on the whole file as it is
   * stored; it takes the place of the part the layer's `fit` names. Only with
   * `box`. Absent: what the layer draws by itself.
   */
  part?: LayerEditBox
  /** Degrees about the centre of the layer's box, positive clockwise, -180 to 180. Absent: not turned. */
  rotation?: number
  /** Only on a read: the layer's split was deleted, or is in the Trash. Never sent. */
  missing?: true
}

/**
 * A saved edit of a Split into Layers job (decided 2026-12-30): a picture
 * composed by hand from its layers, kept under a name in the account. The
 * order of `layers` is the stacking order, the first lowest.
 */
export interface LayerEdit {
  id: string
  /** The split the edit is kept under. */
  jobId: string
  name: string
  /** The split whose background the picture uses; `missing` when that split was deleted, or is in the Trash. */
  background: { split: string; missing?: true }
  /** True leaves the background out: the picture is transparent wherever no layer is drawn. */
  backgroundHidden: boolean
  layers: LayerEditLayer[]
  createdAt: string
  updatedAt: string
}

/** A layer as {@link JobsResource.createLayerEdit} and {@link JobsResource.updateLayerEdit} take it (`visible` defaults to true). */
export type LayerEditLayerInput = Omit<LayerEditLayer, "missing" | "visible"> & { visible?: boolean }

/** What {@link JobsResource.createLayerEdit} takes. */
export interface CreateLayerEditParams {
  /** Trimmed; 1–80 characters of plain text on one line. */
  name: string
  /** Default: the split's own background. */
  background?: { split: string }
  /** Default false. */
  backgroundHidden?: boolean
  /** Bottom to top; at most 100, from at most 10 splits, each layer once. */
  layers: LayerEditLayerInput[]
}

/** What {@link JobsResource.updateLayerEdit} takes: only the fields to change (`layers` replaces the whole list). */
export type UpdateLayerEditParams = Partial<CreateLayerEditParams> & {
  /**
   * The `updatedAt` of the edit as you last read it. The change is then
   * written only when the edit has not changed since: when it has (in another
   * tab, on another device), the call throws the 409 `conflict` and writes
   * nothing. Pass the `updatedAt` string exactly as you received it, never
   * one rebuilt through a `Date` (a millisecond clock): the value carries
   * microseconds, and one that lost them is a different instant and is
   * refused. Left out, the change is written onto whatever the edit is now.
   */
  ifUpdatedAt?: string
}

export class JobsResource {
  constructor(private client: NodaroClientCore) {}

  /** Get a single job by ID. */
  get(id: string): Promise<{ data: Job }> {
    return this.client.request("GET", `/v1/jobs/${encodeURIComponent(id)}`)
  }

  /**
   * Your jobs, newest first (`GET /v1/jobs`), cursor-paginated. `type` and
   * `origin` filter on the job's own `input_data`, which every job carries —
   * a client app lists its runs with `{ type: "llm-structured", origin: "studio" }`.
   * `status` and `type` take one value or a list; `favorited` and `rating`
   * filter on your own marks, `source` on the surface that created the job.
   * `projectId` / `inSession` filter on where the job is now (a project's
   * sessions, or General), and `withSessions` says which sessions each job is
   * in — for "everything in this project". Every filter combines with AND,
   * and each job carries `favorited` and `rating`. A deleted job is never
   * listed: read the Trash with `client.trash.list()`.
   */
  list(params: ListJobsParams = {}): Promise<ListJobsPage> {
    const { status, type, source, inSession, withSessions, ...rest } = params
    return this.client.request<ListJobsPage>("GET", "/v1/jobs", {
      query: {
        ...rest,
        status: listParam(status),
        type: listParam(type),
        source: listParam(source),
        inSession: inSession === undefined ? undefined : String(inSession),
        withSessions: withSessions ? "true" : undefined,
      },
    })
  }

  /**
   * Record an image edited in the browser as a job (`POST /v1/jobs/from-upload`):
   * a completed, private, free `image-edit` job whose `output_data.imageUrl` is
   * the upload, linked to its source in `input_data` (`sourceJobId` /
   * `sourceAssetId`, `sourceImageUrl`). It then lists, rates, favorites and
   * files into a session like any image job. One upload is one job: the same
   * `assetId` again returns the same job. OAuth apps need the `assets:write`
   * scope. A deployment's job policy can refuse the image ({@link JobBlockedError}).
   */
  fromUpload(params: JobFromUploadParams): Promise<{ data: Job }> {
    return this.client.request<{ data: Job }>("POST", "/v1/jobs/from-upload", { body: params })
  }

  /**
   * Rate one of your jobs `"good"` or `"bad"`, or clear the rating with
   * `null` (`PUT /v1/jobs/:id/rating`). Only the job's owner rates it — anyone
   * else's job is a `NotFoundError`. The rating reads back as `Job.rating`
   * and filters {@link list}. OAuth apps need the `assets:write` scope.
   */
  rate(id: string, rating: JobRating | null): Promise<RateJobResult> {
    return this.client.request<RateJobResult>("PUT", `/v1/jobs/${encodeURIComponent(id)}/rating`, {
      body: { rating },
    })
  }

  /**
   * Name one of your jobs — "Wedding toast, final" on a picture, a clip, a
   * track or a speech take — or clear its name with `null` (`PATCH
   * /v1/jobs/:id`). Trimmed; one line of plain text, 1–120 characters, any
   * language: a longer or multi-line name is a `NodaroError`
   * (`validation_error`). Only the job's owner names it — anyone else's job is
   * a `NotFoundError`. Free; any job type and status, the Trash included;
   * nothing else about the job changes. The name reads back as `Job.title`
   * wherever the job is returned. OAuth apps need the `assets:write` scope.
   */
  rename(id: string, title: string | null): Promise<RenameJobResult> {
    return this.client.request<RenameJobResult>("PATCH", `/v1/jobs/${encodeURIComponent(id)}`, {
      body: { title },
    })
  }

  /**
   * Change one of your jobs: its name, its cover picture, or both, in one call
   * (`PATCH /v1/jobs/:id`). Any kind of result — a song, a speech take, a
   * sound effect, a video, an image, a dubbing, a Remake run.
   *
   * `cover` is one of your images on Nodaro: `{ assetId }` (a library asset,
   * e.g. from `client.uploads.upload`) or `{ url }` (its address on Nodaro's
   * storage); `null` clears it. The picture must be PNG, JPEG, WebP or GIF, at
   * most 10 MB, 64–8192 pixels on each side; anything else, or another user's
   * file, is a `NodaroError` (`validation_error`). The job keeps its own copy,
   * so deleting the original later does not break it. The picture reads back
   * as `Job.coverUrl` wherever the job is returned — your cover, else the
   * provider's art (a Suno song's), else `null`.
   *
   * Only the job's owner changes it: anyone else's job is a `NotFoundError`.
   * Free. OAuth apps need the `assets:write` scope. `rename` still works.
   */
  update(id: string, changes: UpdateJobParams): Promise<UpdateJobResult> {
    const body = {
      ...(changes.title !== undefined ? { title: changes.title } : {}),
      ...(changes.cover !== undefined ? { cover: changes.cover } : {}),
    }
    return this.client.request<UpdateJobResult>("PATCH", `/v1/jobs/${encodeURIComponent(id)}`, { body })
  }

  /**
   * Get the lean status of a single job (poll-loop friendly).
   * Hits `GET /v1/jobs/:id/status` — returns only id/status/progress/
   * output_data/error_message, with far less wire/CPU cost than `get()`.
   * Same auth + ownership semantics as {@link get}.
   */
  getStatus(id: string): Promise<{ data: JobStatusResult }> {
    return this.client.request(
      "GET",
      `/v1/jobs/${encodeURIComponent(id)}/status`,
    )
  }

  /**
   * Cancel a job. Server route is `POST /v1/jobs/:jobId/cancel`.
   * A job not yet sent to its model is cancelled and its reserved credits are
   * refunded, except for what an earlier attempt of the same job already used
   * (a retry after a billed attempt): that is charged. A job already sent to
   * its model is not cancelled and not refunded (the provider bills that call
   * whatever we do): it answers `{ success: true, cancelled: 0, inFlight: true }`,
   * finishes into My Library and is charged. A running LLM job priced per
   * model (metered) whose call has started answers the same and is charged
   * only what it used.
   */
  cancel(id: string): Promise<CancelJobResult> {
    return this.client.request(
      "POST",
      `/v1/jobs/${encodeURIComponent(id)}/cancel`,
    )
  }

  /**
   * Delete a job: it goes to the Trash (`client.trash.list()`). It is left out
   * of every read from then on, stays restorable for 30 days ({@link restore},
   * back into the sessions it was in), and is then deleted for good, as a
   * delete always was (a copy saved to the Library stays). `{ forever: true }` deletes a job already in the Trash for good now;
   * on a live job it fails with a 409 `NodaroError` whose `code` is
   * `"not_in_trash"`. Only the job's owner (or an admin) may delete it; a job
   * that is still running keeps running — cancel it first when its worker
   * should stop ({@link cancel}). Nothing is refunded. OAuth apps need the
   * `assets:write` scope.
   */
  delete(id: string, options: { forever?: boolean } = {}): Promise<DeleteJobResult> {
    return this.client.request(
      "DELETE",
      `/v1/jobs/${encodeURIComponent(id)}`,
      options.forever ? { query: { forever: "true" } } : {},
    )
  }

  /**
   * The saved edits of one of your completed Split into Layers jobs, oldest
   * first (`GET /v1/jobs/:id/layer-edits`). An edit is a picture composed by
   * hand from the split's layers: see {@link LayerEdit}. A layer whose split
   * was since deleted, or is in the Trash, reads back with `missing: true`. Any
   * other job (another type, not completed, in the Trash, not yours) is a
   * `NotFoundError`. OAuth apps
   * need the `jobs:read` scope.
   */
  listLayerEdits(jobId: string): Promise<{ data: LayerEdit[] }> {
    return this.client.request<{ data: LayerEdit[] }>("GET", `/v1/jobs/${encodeURIComponent(jobId)}/layer-edits`)
  }

  /**
   * Keep a new edit of one of your completed splits (`POST
   * /v1/jobs/:id/layer-edits`). Free. A split keeps at most 50 edits
   * (`limit_reached`). Every layer names a completed split of yours and a
   * layer that split has; anything else, a layer listed twice, or a name that
   * is empty or over 80 characters, is a `NodaroError` (`validation_error`).
   * OAuth apps need the `assets:write` scope.
   */
  createLayerEdit(jobId: string, params: CreateLayerEditParams): Promise<{ data: LayerEdit }> {
    return this.client.request<{ data: LayerEdit }>("POST", `/v1/jobs/${encodeURIComponent(jobId)}/layer-edits`, { body: params })
  }

  /**
   * Change a saved edit: only the fields sent (`PATCH
   * /v1/jobs/:id/layer-edits/:editId`); `layers` replaces the whole list.
   * Refused as {@link createLayerEdit} refuses, judged as the edit it will
   * store. Pass `ifUpdatedAt` (the `updatedAt` you last read) so a change made
   * from an edit that has changed since is refused. When another change to the
   * same edit landed first, or the edit is no longer the one `ifUpdatedAt`
   * names, a `NodaroError` with `status` 409 and `code` `conflict`, and nothing
   * is written: its `details.current` is the edit as it is now (a
   * {@link LayerEdit}), to make the change from and send again. OAuth apps need
   * the `assets:write` scope.
   */
  updateLayerEdit(jobId: string, editId: string, changes: UpdateLayerEditParams): Promise<{ data: LayerEdit }> {
    return this.client.request<{ data: LayerEdit }>(
      "PATCH",
      `/v1/jobs/${encodeURIComponent(jobId)}/layer-edits/${encodeURIComponent(editId)}`,
      { body: changes },
    )
  }

  /**
   * Delete a saved edit (`DELETE /v1/jobs/:id/layer-edits/:editId`). The split
   * and its layers are untouched. OAuth apps need the `assets:write` scope.
   */
  deleteLayerEdit(jobId: string, editId: string): Promise<{ data: { id: string; deleted: true } }> {
    return this.client.request<{ data: { id: string; deleted: true } }>(
      "DELETE",
      `/v1/jobs/${encodeURIComponent(jobId)}/layer-edits/${encodeURIComponent(editId)}`,
    )
  }

  /**
   * Bring a deleted job back from the Trash: it reappears in every read and in
   * every session it was in. A job that is not in the Trash succeeds too.
   * OAuth apps need the `assets:write` scope.
   */
  restore(id: string): Promise<{ success: true }> {
    return this.client.request("POST", `/v1/jobs/${encodeURIComponent(id)}/restore`)
  }
}
