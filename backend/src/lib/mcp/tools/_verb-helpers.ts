/**
 * Shared helpers for verb tools — JSON-RPC response builders + job-id parsing.
 *
 * Widget rendering: per the MCP Apps spec (SEP-1865), tools that produce UI
 * declare `_meta.ui.resourceUri` on the tool definition (in `verbs-*.ts`).
 * This module is responsible for the tool RESULT shape: text content + a
 * `structuredContent` payload that the iframe consumes via the host's
 * `ui/notifications/tool-result` event.
 *
 * The `widgetKind` parameter routes the task into the in-process registry
 * (so `tasks/get` can look up the job's media kind) AND chooses the
 * structuredContent shape the iframe expects.
 */
import { z } from "zod"
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js"
import type { FastifyInstance } from "fastify"
import type { McpSession } from "../session.js"
import { mcpInject } from "../internal-request.js"
import { registerTask } from "../tasks.js"
import { resolveAssetId } from "../asset-resolver.js"
import { validateModelInput } from "@nodaro/shared/model-catalog"
import { WAIT_FOR_JOB_CALL_CEILING_S } from "./_wait-for-job.js"
import { abandonFlowNode, commitFlowNode, flowJobFields, flowLinkText, prepareFlowNode } from "../flows/record.js"
import { balanceRefusal } from "../amounts.js"
import { walletRefusalNoteOf } from "../wallet-refusal-note.js"
import { statedName } from "../deployment-name.js"

/**
 * Path-1 structured-field input shared by the image AND video generation
 * verbs. The keys here MUST stay aligned with what `renderStructuredFields`
 * (@nodaro/shared) actually reads (person/styling/setting/camera/lens + the
 * `mood` shorthand) — a typed `z.object` so the tool advertises exactly the
 * honored keys to the client. (Previously generate_video used an open
 * `z.record(z.string(), z.unknown())`, which accepted plausible keys the
 * renderer silently ignored — e.g. `camera.angle` — dropping the directive.)
 */
export const StructuredFields = z
  .object({
    person: z
      .object({
        age: z.number().int().min(0).max(120).optional(),
        gender: z.enum(["man", "woman", "child", "non-binary"]).optional(),
        hair: z.string().optional(),
        eyes: z.string().optional(),
        expression: z.string().optional(),
        profession: z.string().optional(),
        warriorType: z.string().optional(),
      })
      .optional(),
    styling: z
      .object({
        mood: z.string().optional(),
        lighting: z.string().optional(),
        aesthetic: z.string().optional(),
        colorLook: z.string().optional(),
      })
      .optional(),
    setting: z
      .object({
        era: z.string().optional(),
        atmosphere: z.string().optional(),
        backdrop: z.string().optional(),
      })
      .optional(),
    camera: z
      .object({
        framing: z.string().optional(),
        motion: z.string().optional(),
        format: z.string().optional(),
      })
      .optional(),
    lens: z
      .object({
        focalLength: z.string().optional(),
        aperture: z.string().optional(),
      })
      .optional(),
    mood: z.string().optional(),
  })
  .partial()

/**
 * Shared output schema (raw Zod shape) for verb tools that return a single job
 * via {@link jobResultWithWidget}. It is a SUPERSET of every key `widgetData`
 * can carry (the {@link SingleJobStructuredContent} fields). `zod-to-json-schema`
 * emits `additionalProperties:false` for a plain object, so strict MCP clients
 * (Cursor) that cache the schema from `tools/list` reject any result carrying
 * an undeclared key. Tools that emit `prompt`/`model`/etc. in their
 * structuredContent MUST declare them here — using this shared shape keeps the
 * declared keys and the emitted keys in lockstep.
 */
export const JOB_OUTPUT_SCHEMA = {
  jobId: z.string(),
  outputUrl: z.string().optional(),
  prompt: z.string().optional(),
  model: z.string().optional(),
  aspectRatio: z.string().optional(),
  resolution: z.string().optional(),
  duration: z.number().optional(),
  userDefaults: z
    .object({
      model: z.string().optional(),
      aspectRatio: z.string().optional(),
      resolution: z.string().optional(),
      quality: z.string().optional(),
    })
    .optional(),
}

/**
 * Build the MCP-Apps `_meta` block that binds a tool to a widget template
 * (SEP-1865). The host reads `ui/resourceUri` from the cached tool definition
 * and fetches the iframe HTML via resources/read. Use with a WIDGET_URI
 * constant from ../widgets/registrar.js:
 *
 *   _meta: uiMeta(WIDGET_URI.jobAuto),
 */
/**
 * IDEMPOTENCY ON MCP-TRIGGERED SPEND (audit 2026-09-06 fix #1 — D-2 / A-15 /
 * B-3, open since the June audit). A client that retries a spending call
 * after a timeout or a dropped connection used to run — and pay for — the
 * work twice: `mcpInject` forwarded no `idempotency-key`, and the routes
 * treat "no header" as "no dedup" on purpose (two distinct clicks must be two
 * rows — `routes/workflow-execution.ts`). The routes already dedup on the
 * header, unique per `(user_id, idempotency_key)` (migration 163), minimum
 * length `MIN_IDEMPOTENCY_KEY_LENGTH` (8).
 *
 * The MCP layer forwards the client's own token, namespaced `mcp:` so it can
 * never collide with the app UI's per-click UUIDs, and NEVER derives one: a
 * derived key would silently collapse two genuine "again" requests into one
 * run. Explicit retry token, or nothing.
 */
export const CLIENT_REQUEST_ID_DESCRIPTION =
  "Optional retry token (8–128 chars of letters, digits, `_ - . :`). If a call times out or the connection drops, " +
  "reuse the same value when retrying so the run is not started or charged twice; use a fresh value for a genuinely new run."

export const clientRequestIdSchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9_.:-]+$/)
  .describe(CLIENT_REQUEST_ID_DESCRIPTION)

/** The `idempotency-key` header for a client retry token — `{}` when none was given. */
export function idempotencyHeaders(clientRequestId: string | undefined): Record<string, string> {
  const id = clientRequestId?.trim() ?? ""
  return id ? { "idempotency-key": `mcp:${id}` } : {}
}

/**
 * ONE CADENCE SENTENCE (audit 2026-09-06 fix #2, A-9): "poll get_job with this
 * id" named no cadence, no expected duration and no blocking alternative, so
 * agents polled in tight loops or gave up. Every job-returning verb says this.
 */
export const GET_JOB_POLL_HINT =
  "poll get_job with this id every 5–10 s (an image usually finishes within a minute, a video in 2–10 minutes), " +
  `or call wait_for_job to block for the result (up to ${WAIT_FOR_JOB_CALL_CEILING_S} s a call — call it again while the job runs)`

export function uiMeta(uri: string) {
  return {
    "ui/resourceUri": uri,
    ui: { resourceUri: uri, visibility: ["model", "app"] },
  } as const
}

interface ParsedJobBody {
  jobId?: string
  job_id?: string
  id?: string
}

export function parseJobId(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as ParsedJobBody
    return parsed.jobId ?? parsed.job_id ?? parsed.id ?? null
  } catch {
    return null
  }
}

/**
 * Build a tool-error result from an internal route's response, classified by
 * status. 4xx are caller-actionable, so we surface the route's
 * `error.message` (lets the LLM self-correct on a validation/credit error).
 * 5xx / 503 bodies can carry internal detail (DB/SQL strings, internal
 * hostnames, operator-only remediation text), so we NEVER forward the raw
 * body — only a generic, classified message.
 */
export function errorResult(statusCode: number, body: string) {
  return {
    content: [{ type: "text" as const, text: formatRouteError(statusCode, body) }],
    isError: true as const,
  }
}

/** A machine code as an older route writes it bare: lower snake_case, never a reason phrase. */
const BARE_ERROR_CODE = /^[a-z][a-z0-9_]*$/

/**
 * Our own 503 codes whose message is written by us and carries no internal
 * detail: the agent gets the message itself instead of "this model is not
 * available", which would send it to another model or make it give up.
 *  - Trim, Loop and Combine Videos measuring a clip before the charge
 *    (retryable: "run it again").
 *  - A feature the deployment has not switched on (`feature_disabled`),
 *    saved voices with no room left (`saved_voices_full`) and a plan that
 *    could not be read just now (`plan_unavailable`): no model is at fault,
 *    and the sentence says what is.
 */
const FORWARDED_503_CODES: ReadonlySet<string> = new Set([
  "probe_timeout",
  "source_unreachable",
  "probe_unavailable",
  "feature_disabled",
  "saved_voices_full",
  "plan_unavailable",
])

function formatRouteError(statusCode: number, body: string): string {
  let code: string | undefined
  let message: string | undefined
  try {
    const parsed = JSON.parse(body) as { error?: unknown; message?: unknown; issues?: unknown }
    if (parsed?.error && typeof parsed.error === "object") {
      const envelope = parsed.error as { code?: unknown; message?: unknown }
      if (typeof envelope.code === "string") code = envelope.code
      if (typeof envelope.message === "string") message = envelope.message
    } else if (typeof parsed?.error === "string" && BARE_ERROR_CODE.test(parsed.error)) {
      // An older route's `{ error: "<code>", message? }` (character training,
      // a few others) — the SDK's throwFromResponse reads the same shapes.
      code = parsed.error
    } else if (parsed?.error === undefined && statusCode === 400 && Array.isArray(parsed?.issues)) {
      // A bare validation answer: `{ message, issues }`.
      code = "validation_error"
    }
    // A top-level message: the older routes' and the framework's own (whose
    // `error` is a reason phrase like "Bad Request", read as neither).
    if (message === undefined && typeof parsed?.message === "string" && parsed.message) message = parsed.message
  } catch {
    // non-JSON body — fall through to a generic message (never echoed for 5xx)
  }
  // A deployment wallet's decline adds why, and its offer's link (walletRefusalNoteOf; "" otherwise).
  if (statusCode === 402) return (balanceRefusal("this generation", code) ?? "Nodaro: insufficient credits for this generation.") + walletRefusalNoteOf(body)
  if (statusCode === 429) return "Nodaro: rate limited — wait a moment and try again."
  if (statusCode >= 400 && statusCode < 500) {
    // Surface the structured code (a safe API-contract identifier, e.g.
    // "validation_error") + the human message so the LLM can self-correct —
    // but never the raw body.
    const detail = message ?? "invalid request"
    return `Nodaro rejected the request (${statusCode}${code ? ` ${code}` : ""}): ${detail}`
  }
  if (statusCode === 503 && code !== undefined && FORWARDED_503_CODES.has(code) && message) return `Nodaro: ${message} [${code}]`
  if (statusCode === 503) return `Nodaro: this model is not available right now.${code ? ` [${code}]` : ""}`
  return `Nodaro had a server error (${statusCode}) — usually transient, please try again.${code ? ` [${code}]` : ""}`
}

export function parseFailure(body: string) {
  return {
    content: [
      {
        type: "text" as const,
        text: `Submitted but couldn't parse job_id from response: ${body}`,
      },
    ],
    isError: true,
  }
}

/**
 * Coerce a tolerant ref-array input into a clean string[].
 *
 * MCP clients sometimes serialize array params as a JSON-encoded STRING
 * (`"[\"https://…\"]"`) or pass a single bare URL. Ref-array schemas accept
 * `array | string` so those calls don't hard-reject; this helper normalizes
 * whatever arrived into a trimmed, capped string array (the "tool calls
 * should never reject — normalize" principle).
 */
export function coerceStringArray(value: unknown, max: number): string[] {
  let items: unknown[]
  if (Array.isArray(value)) {
    items = value
  } else if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) return []
    if (trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(trimmed)
        items = Array.isArray(parsed) ? parsed : [trimmed]
      } catch {
        items = [trimmed]
      }
    } else {
      items = [trimmed]
    }
  } else {
    return []
  }
  return items
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v.length > 0)
    .slice(0, max)
}

/**
 * The most entries an MCP image tool takes in one image list
 * (`reference_image_urls`, `connected_references`, `reference_order`) that it
 * passes on whole, on any model (decided 2026-11-15). Such a list is passed on
 * to a model with a request image limit of its own, for the route to count and
 * say how many to remove, so its length is otherwise unbounded, and each entry
 * costs an asset lookup or a pass of prompt assembly (which grows faster than
 * the list) before the route sees it. The ceiling sits well above every
 * model's limit (`MAX_REQUEST_IMAGE_LIMIT`), so a realistic overshoot still
 * reaches the route and gets its "remove N"; a list past it is refused before
 * any lookup or assembly. A list cut to a model's own limit before its lookups
 * (a model held to the default limit) is cut as before.
 */
export const MCP_IMAGE_LIST_CEILING = 64

/**
 * Refuse a call any of whose lists is longer than its `max`, before anything
 * is looked up or sent, with the answer a bound in the tool's schema gives:
 * the SDK's input-validation error, thrown as the SDK throws it (the SDK turns
 * it into the tool's error result).
 */
export function refuseListsOver(
  tool: string,
  lists: Readonly<Record<string, { readonly entries: readonly unknown[] | undefined; readonly max: number }>>,
): void {
  const names = Object.keys(lists)
  const schema = z.object(Object.fromEntries(names.map((name) => [name, z.array(z.unknown()).max(lists[name]!.max).optional()])))
  const checked = schema.safeParse(Object.fromEntries(names.map((name) => [name, lists[name]!.entries])))
  if (!checked.success) {
    throw new McpError(ErrorCode.InvalidParams, `Input validation error: Invalid arguments for tool ${tool}: ${checked.error.message}`)
  }
}

/**
 * Normalize a mixed ref input (array | JSON-string | lone string) where each
 * item is either a public URL or a Nodaro asset id. Asset ids are resolved via
 * `resolveAssetId` (kind-typed). LOUD-FAIL contract: an unresolvable id
 * (not-found / forbidden / wrong-kind / not-yet-complete) THROWS — the whole
 * call rejects with a clear error rather than silently proceeding with fewer
 * refs than the user specified (silently dropping a forbidden/other-user id
 * would be a privacy/UX trap; dropping a required ref would change the
 * operation, e.g. image_to_image degrading to text2img). Shared by
 * generate_image / animate_image so every ref param tolerates the same client
 * quirks (array vs JSON-string vs lone string).
 */
export async function resolveRefArray(
  value: unknown,
  userId: string,
  expectedKind: "image" | "video" | "audio",
  max: number,
): Promise<string[]> {
  const items = coerceStringArray(value, max)
  // Resolve asset ids concurrently (up to ~15 per call across the verb tools);
  // order is preserved. resolveAssetId throws on an unresolvable id, so
  // Promise.all rejects the whole call (loud-fail — see contract above).
  const resolved = await Promise.all(
    items.map((item) =>
      /^https?:\/\//.test(item)
        ? item
        : resolveAssetId({ assetId: item, userId, expectedKind }),
    ),
  )
  return resolved.filter((r): r is string => typeof r === "string" && r.length > 0)
}

/**
 * Cross-check the user's lever values against the chosen model's catalog
 * entry. Returns an MCP error result if the combo is invalid; null if OK.
 *
 * Surfaces the allowed values in the error so Claude can self-correct on
 * retry instead of guessing. Without this gate, sending an unsupported
 * aspect_ratio (e.g. 21:9 to GPT Image, which only allows 1:1/3:2/2:3) was
 * silently dropped by the provider and the user got a 1:1 back.
 */
export function checkModelLevers(
  modelId: string,
  input: { aspectRatio?: string; resolution?: string; quality?: string; duration?: number },
) {
  const issue = validateModelInput(modelId, input)
  if (!issue) return null
  return {
    content: [{ type: "text" as const, text: `Invalid input: ${issue.message}` }],
    isError: true as const,
  }
}

export type WidgetKind = "image" | "video" | "audio" | "generic"

const TASK_KIND_MAP: Record<WidgetKind, "image" | "video" | "audio"> = {
  image: "image",
  video: "video",
  audio: "audio",
  generic: "image", // map generic → image for task registry (jobs.kind enum has no generic)
}

export interface SingleJobStructuredContent {
  jobId: string
  prompt?: string
  model?: string
  aspectRatio?: string
  resolution?: string
  duration?: number
  outputUrl?: string
  /**
   * Snapshot of the user's currently-saved MCP image preferences. The
   * widget reads it to render the favorite-settings star next to the
   * metadata badges — filled when the values used for this generation
   * match the saved defaults, empty when they diverge.
   *
   * NOTE on schema cache: this field is declared in each verb tool's
   * `outputSchema`; strict clients (Cursor) cache schemas via
   * `tools/list` and reject results containing fields the cached
   * version doesn't know about. Refresh / reconnect the client after
   * any change here.
   */
  userDefaults?: {
    model?: string
    aspectRatio?: string
    resolution?: string
    quality?: string
  }
}

interface JobResultOpts {
  jobId: string
  label: string
  session: McpSession
  widgetKind?: WidgetKind
  /**
   * Per-call data delivered to the iframe via tool-result. The iframe's
   * widget script reads this from `e.detail.structuredContent` on the
   * `mcp-tool-result` event.
   */
  widgetData?: Omit<SingleJobStructuredContent, "jobId">
}

/**
 * The ONE place the card-first result-text contract is worded ("prefer the
 * card, do not send the user to the gallery"). Consumed by
 * {@link jobResultWithWidget} plus the two bespoke dispatchers whose response
 * shapes cannot go through it (run_component in components.ts, run_app in
 * apps.ts) — so a wording change lands everywhere at once instead of drifting
 * across three hand-copied paragraphs.
 *
 * `noun` is "result" for single-output jobs, "outputs" for multi-output runs;
 * `pollHint` names the programmatic fallback ("poll get_job with this id" for
 * job ids, get_app_run phrasing for execution ids).
 */
export function cardResultText(opts: {
  started: string
  noun: "result" | "outputs"
  pollHint: string
}): string {
  const verb = opts.noun === "outputs" ? "are" : "is"
  // The library in the deployment's own name (deployment-name.ts).
  return statedName(
    `${opts.started} Hosts with interactive tool cards show live progress and ` +
      `the finished ${opts.noun} in the card — prefer the card; do not send the user to the gallery. ` +
      `Clients without tool cards: ${opts.pollHint}. ` +
      `The ${opts.noun} ${verb} also saved to the user's Nodaro library.`,
  )
}

/**
 * Build the standard verb-tool result: text + structuredContent.
 *
 * Async-friendly: we DO NOT include `_meta.task_id` and we DO NOT mention
 * `tasks/get` in the text. Some clients (Cursor in particular) interpret
 * either signal as "this tool is still pending, poll until it finishes" and
 * cancel the request when the async generation doesn't complete within a
 * few seconds. The widget (in MCP Apps hosts like Claude.ai) reads the
 * jobId from `structuredContent` and polls `get_asset` itself; clients
 * without widget support get a clean sync result with the jobId in text.
 */
export function jobResultWithWidget(opts: JobResultOpts) {
  const { jobId, label, session, widgetKind, widgetData } = opts
  if (widgetKind) {
    registerTask({
      taskId: jobId,
      userId: session.userId,
      kind: TASK_KIND_MAP[widgetKind],
    })
  }

  const text = {
    type: "text" as const,
    text: cardResultText({
      started: `${label} started (id ${jobId}).`,
      noun: "result",
      pollHint: GET_JOB_POLL_HINT,
    }),
  }

  if (!widgetKind) {
    return { content: [text] }
  }

  const structuredContent: SingleJobStructuredContent = {
    jobId,
    ...widgetData,
  }

  return {
    content: [text],
    structuredContent: structuredContent as unknown as Record<string, unknown>,
  }
}

/**
 * Dispatch a generation job to an internal route and build the standard
 * verb-tool result. Collapses the repeated `fastify.inject` → statusCode →
 * parseJobId → parseFailure → jobResultWithWidget tail that every generation
 * verb handler shares (identical constant headers; only url/payload/label/
 * widgetKind/widgetData differ). Behavior is identical to the inline form.
 */
export async function dispatchJob(
  fastify: FastifyInstance,
  session: McpSession,
  opts: {
    url: string
    payload: unknown
    label: string
    widgetKind?: WidgetKind
    widgetData?: Omit<SingleJobStructuredContent, "jobId">
    /** The client's retry token → `idempotency-key` header (see idempotencyHeaders). */
    clientRequestId?: string
    /** A route's own wording for a refusal (null falls back to the standard error text). */
    formatRefusal?: (statusCode: number, body: string) => string | null
    /** Append the route's `warnings[].message` (something asked for was not
     *  sent — e.g. a moodboard's images past the model's limit) to the text.
     *  Opt-in, so every other verb's answer stays as it is. */
    surfaceWarnings?: boolean
    /** The verb's own notes for the caller (a retired model it named runs as
     *  another), each a `Note:` line after the result text, said once and
     *  only when the job started. */
    notes?: readonly string[]
  },
) {
  // A call of an MCP conversation becomes a node of its flow (flows/record.ts):
  // the node id travels in the body like the editor's own single-node Run, so
  // the job row is tied to the node. Best-effort — null leaves the call as it was.
  const flow = await prepareFlowNode(session, opts.url, opts.payload)
  const payload = flow && isPlainObject(opts.payload) ? { ...opts.payload, ...flowJobFields(flow) } : opts.payload
  const res = await mcpInject(fastify, session, {
    method: "POST",
    url: opts.url,
    payload: payload as string | object | Buffer | undefined,
    headers: idempotencyHeaders(opts.clientRequestId),
  })
  if (res.statusCode >= 400) {
    if (flow) void abandonFlowNode(flow)
    const text = opts.formatRefusal?.(res.statusCode, res.body)
    return text ? { content: [{ type: "text" as const, text }], isError: true as const } : errorResult(res.statusCode, res.body)
  }
  const jobId = parseJobId(res.body)
  if (!jobId) {
    if (flow) void abandonFlowNode(flow)
    return parseFailure(res.body)
  }
  const result = jobResultWithWidget({ jobId, label: opts.label, session, widgetKind: opts.widgetKind, widgetData: opts.widgetData })
  const notes = [
    ...(opts.notes ?? []).map((n) => `Note: ${n}`),
    ...(opts.surfaceWarnings
      ? [...routeWarnings(res.body).map((n) => `Note: ${n}`), ...routeAdjustments(res.body).map((n) => `Adjusted: ${n}`)]
      : []),
  ]
  if (flow && (await commitFlowNode(flow, jobId))) notes.push(flowLinkText(flow, session.addresses))
  if (notes.length === 0) return result
  const [first, ...rest] = result.content
  return { ...result, content: [{ ...first, text: `${first.text}\n\n${notes.join("\n")}` }, ...rest] }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !Buffer.isBuffer(value)
}

/** The messages of a route answer's `warnings` array (none when absent or malformed). */
function routeWarnings(body: string): string[] {
  try {
    const parsed = JSON.parse(body) as { warnings?: unknown }
    if (!Array.isArray(parsed.warnings)) return []
    return parsed.warnings
      .map((w) => (w && typeof w === "object" && typeof (w as { message?: unknown }).message === "string" ? (w as { message: string }).message : ""))
      .filter((m) => m.length > 0)
  } catch {
    return []
  }
}


/**
 * The reasons of a route answer's `adjustments` array: each lever the server
 * fitted to the model (an 8K size moved to the model's largest, a set dropped).
 * None when absent or malformed.
 */
export function routeAdjustments(body: string | { adjustments?: unknown }): string[] {
  try {
    const parsed = (typeof body === "string" ? JSON.parse(body) : body) as { adjustments?: unknown }
    if (!Array.isArray(parsed.adjustments)) return []
    return parsed.adjustments
      .map((a) => (a && typeof a === "object" && typeof (a as { reason?: unknown }).reason === "string" ? (a as { reason: string }).reason : ""))
      .filter((m) => m.length > 0)
  } catch {
    return []
  }
}
