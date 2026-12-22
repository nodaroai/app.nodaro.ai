import { isRemixShotChild } from "../lib/job-submission-context.js"
import { completeRemixShots, RemixRefusal } from "../lib/remix-shot-writer.js"
import { LLM_ROUTE_REQUEST_TIMEOUT_MS, extendSocketTimeout } from "../lib/llm-route-timeout.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { maybeProxyLlmRouteToCloud, maybeProxyLlmStreamToCloud, shouldProxyLlmToCloud } from "../lib/cloud-llm-proxy.js"
import { z } from "zod"
import { supabase } from "../lib/supabase.js"
import { insertSyncJob, insertSyncJobIdempotent } from "../lib/insert-job.js"
import { announceCreatedJob } from "../lib/job-submission-context.js"
import { honouredHoldCap, honouredHoldCapOfBody } from "../lib/llm-hold-cap.js"
import { IDEMPOTENCY_WINNER_GONE, IdempotencyWinnerGoneError } from "../lib/idempotent-insert.js"
import { KEYED_CHAT_COLUMNS, answerKeyedChat, claimKeyedChatCall, keyedChatCallOf, relayIdempotencyKeyOf, type KeyedChatRow } from "../lib/llm-chat-keyed.js"
import { config } from "../lib/config.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { CreditsService } from "../ee/billing/credits.js"
import { createSSEStream, type SSEController } from "../lib/sse.js"
import { acquireLiveLane, laneGuard, sendLaneAnswer } from "../lib/concurrency-lanes/request-scope.js"
import { syncRouteLane } from "../lib/concurrency-lanes/sync-route-lanes.js"
import { acquireStreamLane, restampProviderCallStart, type StreamLaneRefusal } from "../lib/concurrency-lanes/live-routes.js"
import { primaryProviderOfLlm } from "../lib/concurrency-lanes/provider-of.js"
import { completeWithLabelRecovery } from "../lib/photo-label-recovery.js"
import { llmComplete, llmStream } from "../lib/llm-client.js"
import type { LlmContentBlock, LlmRequest, LlmResponse } from "../lib/llm-client.js"
import { LLM_VIDEO_FPS_MAX } from "../lib/llm/types.js"
import { LlmSpend, reserveLlmCall, settleLlmJob, type LlmReserveResult, stampSyncLlmCallStart } from "../lib/llm-billing.js"
import { abortOnClientDisconnect, addCallToSpend, billedEvidence, meteredFailureMessage, meteredTextPrecheck, recordMeteredJobOutput } from "../lib/metered-text-route.js"
import { withLiveStreamHeartbeat } from "../lib/live-stream-heartbeat.js"
import { LLM_FILE_MODELS, LLM_MODEL_IDS, LLM_REASONING_EFFORTS, LLM_REFERENCE_FILES_MAX, buildLlmCreditIdentifier, resolveLlmCreditId, LLM_FEATURE_DEFAULTS, getLlmModalityCaps, llmAcceptsFiles, llmMaxAttachments, llmFileWire } from "@nodaro/shared/llm-models"
import { LlmFileError, prepareLlmFiles, type LlmFileBlock } from "../lib/llm-files.js"
import { discardLlmFileLinks, planLlmFileLinks, storeLlmFileLinks, type LlmFileLinkStep } from "../lib/llm-file-link.js"
import { kieKeySet } from "../lib/llm/anthropic-availability.js"
import { CLIENT_CLOSED, clientGoneSignal } from "../lib/client-gone.js"
import { LLM_TEXT_INPUT_MAX } from "@nodaro/shared/models"
import { advancedModeError, resolveLlmParams } from "../lib/llm-advanced-mode.js"
import { LLM_CHEAP_LANES_SHAPE, cheapLanesParam } from "../lib/llm-cheap-lanes.js"
import { MEDIA_NOT_READ_CODE, MEDIA_NOT_READ_MESSAGE, isMediaNotRead, mediaLaneParams } from "../lib/llm-media-lane.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { CONTENT_RESTRICTED_MESSAGE, restrictedInputKey } from "../lib/content-restriction-gate.js"
import { jobBlockedBody } from "../lib/job-policy.js"
import { markProviderCallStart } from "../lib/reconcile/persistence.js"
import { billedProviderCost } from "../lib/llm-errors.js"
import { llmErrorCode, userFacingMessage } from "../lib/user-facing-error.js"
import { completedJobColumns } from "../lib/job-status.js"
import { markJobFailed } from "../lib/job-failure.js"
import { completeSettledSyncJob } from "../lib/metered-sync-completion.js"
import { llmRunModel } from "../lib/run-model.js"
import { jobCostColumns } from "../lib/job-cost-columns.js"

/** What a row whose answer could not be written records (the call itself answered its caller). */
const ANSWER_NOT_RECORDED = "The answer was sent but could not be saved. Send the request again with a new key."

const llmChatBody = z.object({
  // LLM_TEXT_INPUT_MAX (100K): the "Generate Text" node feeds an LLM whose
  // context is huge, so the old flat 10000 falsely blocked pasting a document
  // to summarize/rewrite ("cannot use generate-text for longer than 10K").
  systemPrompt: z.string().max(LLM_TEXT_INPUT_MAX),
  userInput: z.string().min(1).max(LLM_TEXT_INPUT_MAX),
  userPrompt: z.string().max(LLM_TEXT_INPUT_MAX).optional(),
  referenceImageUrls: z.array(z.string().url()).max(5).optional(),
  referenceVideoUrls: z.array(z.string().url()).max(3).optional(),
  // Frames per second sampled from each reference video (the model's own
  // default is 1): more frames of the same clip, charged per token as any
  // input. Only the provider's own API carries a sampling rate, so it needs
  // `advancedMode` (`videoFpsError`). It does not change how the sound is read.
  referenceVideoFps: z.number().gt(0).max(LLM_VIDEO_FPS_MAX).optional(),
  referenceAudioUrls: z.array(z.string().url()).max(3).optional(),
  // Documents (PDF), read by a model whose caps say `file` (`llmAcceptsFiles`).
  // Each is fetched, checked and its pages counted before anything is held
  // (`prepareLlmFiles`).
  referenceFileUrls: z.array(z.string().url()).max(LLM_REFERENCE_FILES_MAX).optional(),
  temperature: z.number().min(0).max(2).default(0.7),
  // 32768 matches LLM_ADVANCED_SHAPE and the Advanced-mode input's ceiling.
  // At 16384 a value the panel accepts hard-400s every later run of that node.
  maxTokens: z.number().min(1).max(32768).default(8192),
  userId: z.string().uuid().optional(),
  llmModel: z.enum(LLM_MODEL_IDS as [string, ...string[]]).optional(),
  reasoningEffort: z.enum(LLM_REASONING_EFFORTS).optional(),
  advancedMode: z.boolean().optional(),
  ...LLM_CHEAP_LANES_SHAPE,
  // A plugin's hold cap on this call, in credits (`lib/llm-hold-cap.ts`): honoured on the generate route only, and only
  // for a trusted plugin worker request with a parent job; ignored for every other caller. Never stored.
  holdCapCredits: z.number().int().positive().optional(),
})

/** The body without its hold cap: never stored (the hold it leaves is the usage log's own). */
function withoutHoldCap<T extends { holdCapCredits?: unknown }>(body: T): Omit<T, "holdCapCredits"> {
  const { holdCapCredits: _cap, ...rest } = body
  return rest
}

function buildUserContent(
  userInput: string,
  refs: { images?: string[]; videos?: string[]; videoFps?: number; audios?: string[]; files?: LlmFileBlock[] },
): string | LlmContentBlock[] {
  const hasMedia = ((refs.images?.length ?? 0) + (refs.videos?.length ?? 0) + (refs.audios?.length ?? 0) + (refs.files?.length ?? 0)) > 0
  if (!hasMedia) return userInput
  const blocks: LlmContentBlock[] = []
  for (const file of refs.files ?? []) blocks.push(file)
  for (const url of refs.images ?? []) blocks.push({ type: "image", url })
  // No rate asked: the block carries none, exactly as before the field existed.
  for (const url of refs.videos ?? []) blocks.push(refs.videoFps === undefined ? { type: "video", url } : { type: "video", url, fps: refs.videoFps })
  for (const url of refs.audios ?? []) blocks.push({ type: "audio", url })
  blocks.push({ type: "text", text: userInput })
  return blocks
}

/**
 * Null when the request may carry its video frame rate (or asks for none),
 * else the refusal. A sampling rate rides only on the provider's own API
 * (`LlmContentBlock`'s `fps`), which is what Advanced mode pins the call to;
 * without it the model would sample at its default and the answer would look
 * the same, so the request is refused rather than quietly run at 1 fps.
 */
function videoFpsError(body: { referenceVideoFps?: number; referenceVideoUrls?: string[]; advancedMode?: boolean }): { code: string; message: string } | null {
  if (body.referenceVideoFps === undefined) return null
  if (!body.referenceVideoUrls?.length) {
    return { code: "video_fps_without_video", message: "referenceVideoFps sets how a reference video is sampled. Send referenceVideoUrls with it, or leave it out." }
  }
  if (!body.advancedMode) {
    return {
      code: "video_fps_needs_advanced_mode",
      message: "A video frame rate is carried only by the provider's own API. Turn Advanced mode on (advancedMode: true) with a Gemini model, or leave referenceVideoFps out to sample 1 frame per second.",
    }
  }
  return null
}

/**
 * The call's documents, read before anything is held, or the answer that
 * refuses them: `400` naming the file (`LlmFileError`), `503` when every PDF
 * reader is busy, `499` when the client went away mid-read (`signal`: its
 * fetches and page counts stop). None asked for: none fetched.
 */
async function filesOrRefusal(
  urls: string[] | undefined,
  signal: AbortSignal,
  owner: string,
): Promise<{ files: LlmFileBlock[] } | { status: number; error: { code: string; message: string } }> {
  if (!urls?.length) return { files: [] }
  try {
    return { files: await prepareLlmFiles(urls, { signal, owner }) }
  } catch (err) {
    if (signal.aborted) return { status: 499, error: { ...CLIENT_CLOSED } }
    if (err instanceof LlmFileError) {
      return { status: err.code === "file_reader_busy" ? 503 : 400, error: { code: err.code, message: err.message } }
    }
    throw err
  }
}

/** The pages of the call's documents in all, as a reader shows them. */
function filePagesOf(files: readonly LlmFileBlock[]): number {
  return files.reduce((n, f) => n + f.pages, 0)
}

/**
 * How the call's documents reach the aggregator's lane, decided before
 * anything is held (`planLlmFileLinks`, which stores nothing). A model whose
 * aggregator lane reads documents inline only up to a limit and the rest by
 * link (`fileWire.kie: "image-url"`) gets a plan whenever that lane can serve
 * the call, as its first lane or as a fallback; where a link cannot be given
 * the file is refused here, `400`, rather than failing a held call. No plan
 * (the bytes go as they are) for every other model, for a call pinned to the
 * vendor's own API (`pinnedDirect`: Advanced mode, which the aggregator never
 * serves, or a video or audio pin, which it cannot carry), and on an install
 * with no aggregator key.
 */
async function fileLinkPlanOrRefusal(
  llmModel: string,
  urls: string[] | undefined,
  files: LlmFileBlock[],
  pinnedDirect: boolean,
  owner: string,
): Promise<{ plan?: LlmFileLinkStep[] } | { status: number; error: { code: string; message: string } }> {
  if (!files.length || pinnedDirect || !kieKeySet() || llmFileWire(llmModel)?.kie !== "image-url") return {}
  try {
    return { plan: await planLlmFileLinks(urls ?? [], files, { owner }) }
  } catch (err) {
    if (err instanceof LlmFileError) return { status: 400, error: { code: err.code, message: err.message } }
    throw err
  }
}

/**
 * Runs `call` with the request's documents as `plan` sends them: a file that
 * goes by link carries it, and a copy the plan asks for is stored in the
 * job's own scratch folder first and deleted when the call ends, however it
 * ends. With no plan, or one that sends every file inline, `call` gets the
 * request as it is. The hold was sized from `request` before this: a link
 * changes nothing it counts.
 */
async function withFileLinks<T>(jobId: string, request: LlmRequest, plan: LlmFileLinkStep[] | undefined, call: (request: LlmRequest) => Promise<T>): Promise<T> {
  if (!plan || plan.every((step) => step.via === "inline")) return call(request)
  const stored: string[] = []
  try {
    const files = await storeLlmFileLinks(plan, jobId, stored)
    let next = 0
    const messages = request.messages.map((m) =>
      typeof m.content === "string" ? m : { ...m, content: m.content.map((b) => (b.type === "file_base64" ? files[next++] ?? b : b)) },
    )
    return await call({ ...request, messages })
  } finally {
    await discardLlmFileLinks(stored, jobId)
  }
}

/** Sends a refusal from {@link filesOrRefusal}; a busy reader says when to try again. */
function sendFilesRefusal(reply: FastifyReply, refusal: { status: number; error: { code: string; message: string } }) {
  if (refusal.status === 503) reply.header("Retry-After", "5")
  return reply.status(refusal.status).send({ error: refusal.error })
}

/**
 * Return null if refs are valid for the model, or an error payload when the
 * caller passed video/audio refs to a model that doesn't support them, or
 * more attachments in all than the model takes in one call
 * (`llmMaxAttachments`, a per-model registry figure).
 */
function checkModalityOrError(
  llmModel: string,
  refs: { images?: string[]; videos?: string[]; audios?: string[]; files?: string[] },
): { code: string; message: string } | null {
  const maxAttachments = llmMaxAttachments(llmModel)
  const attachments = (refs.images?.length ?? 0) + (refs.videos?.length ?? 0) + (refs.audios?.length ?? 0) + (refs.files?.length ?? 0)
  if (maxAttachments !== undefined && attachments > maxAttachments) {
    return {
      code: "too_many_attachments",
      message: `Model ${llmModel} takes at most ${maxAttachments} images, videos, audio clips and files in one call; this call has ${attachments}. Send fewer, or switch models.`,
    }
  }
  const caps = getLlmModalityCaps(llmModel)
  if (refs.videos?.length && !caps.video) {
    return { code: "modality_not_supported", message: `Model ${llmModel} does not support video references. Switch to a model that reads video.` }
  }
  if (refs.audios?.length && !caps.audio) {
    return { code: "modality_not_supported", message: `Model ${llmModel} does not support audio references. Switch to a model that reads audio.` }
  }
  if (refs.files?.length && !llmAcceptsFiles(llmModel)) {
    const names = LLM_FILE_MODELS.map((m) => m.displayName)
    const readers = names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : names.join("")
    return { code: "modality_not_supported", message: `Model ${llmModel} does not read files. Switch to ${readers}.` }
  }
  return null
}

/** A request refused for what it asks alone: the status and the `error` its answer carries. `advancedMode` marks Advanced mode's own refusal. */
interface ChatRefusal {
  readonly status: number
  readonly error: object
  readonly advancedMode?: true
}

/**
 * What both chat routes ask of the request alone (nothing read, held or
 * waited for), in the order they answer: its body, its caller, a provider
 * key, what the model reads, Advanced mode, the video frame rate. The first
 * that fails is the refusal; with none, the parsed body, the caller and the
 * model the call runs on.
 *
 * One list for the handlers and for `refuseAdvancedModeBeforeLane`, so the
 * answer sent ahead of the lane is always the one the handler would send.
 */
function checkChatRequest(
  req: FastifyRequest,
): { refusal: ChatRefusal } | { parsed: { readonly data: z.infer<typeof llmChatBody> }; userId: string; llmModel: string } {
  const parsed = llmChatBody.safeParse(req.body)
  if (!parsed.success) return { refusal: { status: 400, error: { code: "validation_error", ...formatZodError(parsed.error) } } }
  const userId = req.userId
  if (!userId) return { refusal: { status: 401, error: { code: "unauthorized", message: "Authentication required" } } }
  if (!config.KIE_API_KEY && !config.ANTHROPIC_API_KEY) {
    return { refusal: { status: 503, error: { code: "provider_unavailable", message: "LLM API key not configured" } } }
  }
  const { referenceImageUrls, referenceVideoUrls, referenceAudioUrls, referenceFileUrls } = parsed.data
  const llmModel = parsed.data.llmModel ?? LLM_FEATURE_DEFAULTS["llm-chat"]
  const modalityError = checkModalityOrError(llmModel, { images: referenceImageUrls, videos: referenceVideoUrls, audios: referenceAudioUrls, files: referenceFileUrls })
  if (modalityError) return { refusal: { status: 400, error: modalityError } }
  const advancedError = advancedModeError(parsed.data, llmModel)
  if (advancedError) return { refusal: { status: 400, error: advancedError, advancedMode: true } }
  const fpsError = videoFpsError(parsed.data)
  if (fpsError) return { refusal: { status: 400, error: fpsError } }
  return { parsed, userId, llmModel }
}

/**
 * The generate route's preHandler just ahead of its lane (decided 2026-11-30):
 * a request whose Advanced mode cannot be honoured here is answered at once,
 * with the 400 its handler would send, instead of after it waited for a slot
 * it would never use. A caller that asks again without Advanced mode on that
 * answer then pays one quick round trip, not a full slot wait.
 *
 * Only that refusal moves. A request refused for anything checked before it
 * (`checkChatRequest`) is left to the handler, so which answer wins never
 * changes; and an install that relays its LLM calls to the cloud refuses
 * nothing here, since its handler forwards the body unchecked.
 *
 * A preHandler ahead of this one may already have answered without ending
 * the chain: the credit guard sets its status and sends, and its response is
 * still on its way out when this runs. That answer stands, and nothing is
 * sent over it.
 */
async function refuseAdvancedModeBeforeLane(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
  // Only a body that asks for Advanced mode is ever refused for it: every other request is not parsed twice.
  if ((req.body as { advancedMode?: unknown } | null | undefined)?.advancedMode !== true) return undefined
  const checked = checkChatRequest(req)
  if (!("refusal" in checked) || !checked.refusal.advancedMode) return undefined
  if (await shouldProxyLlmToCloud()) return undefined
  if (reply.sent || reply.statusCode !== 200) return undefined
  return reply.status(checked.refusal.status).send({ error: checked.refusal.error })
}

/** The guard's metered pre-check: the text the route sends (system + user input). */
const llmChatPrecheck = meteredTextPrecheck("llm-chat", {
  schema: llmChatBody,
  textOf: (b) => [b.systemPrompt, b.userInput],
  // The cap the route sends: resolveLlmParams over the (schema-defaulted) body maxTokens.
  maxTokensOf: (b) => resolveLlmParams(b, { maxTokens: b.maxTokens }).maxTokens,
})

type MeteredReserve = Extract<NonNullable<LlmReserveResult>, { metered: true }>

/**
 * Settle a metered job whose call answered, then — unless the settle is
 * `unsettled` (the row is left non-terminal for the reconcile sweep, C3) —
 * mark it completed. The caller recorded the output and its billed evidence
 * (`recordMeteredJobOutput`) before the settle, so the terminal write carries
 * the status only and never clobbers the billing columns. A spend that could not record
 * the call (`!recorded`) is not settled: the row is left to the sweep, which
 * charges its hold from the evidence. Never throws — a settle that crashes
 * leaves the row to the sweep the same way.
 */
async function completeMetered(jobId: string, reserve: MeteredReserve, spend: LlmSpend, recorded: boolean): Promise<void> {
  if (!recorded) return
  try {
    const settled = await settleLlmJob(jobId, reserve, spend)
    if (settled.outcome === "unsettled") return
    await completeSettledSyncJob(jobId)
  } catch (err) {
    console.error(`[llm-chat] settling job ${jobId} failed — left to the reconcile sweep:`, err)
  }
}

/**
 * Settle a metered job whose call failed (a billed failure is charged, an
 * unbilled one refunded), then — unless `unsettled` — mark it failed. Returns
 * the sentence the person reads: `message`, with the charge stated only when
 * the settle confirmed it (`meteredFailureMessage`). Never throws.
 */
async function failMetered(jobId: string, reserve: MeteredReserve, spend: LlmSpend, recorded: boolean, err: unknown, message: string, onRefund?: () => void): Promise<string> {
  if (!recorded) return message
  try {
    const settled = await settleLlmJob(jobId, reserve, spend)
    if (settled.outcome === "unsettled") return message
    if (settled.outcome === "refunded") onRefund?.()
    const shown = meteredFailureMessage(err, message, settled)
    await markJobFailed(jobId, { error_message: shown })
    return shown
  } catch (settleErr) {
    console.error(`[llm-chat] settling failed job ${jobId} failed — left to the reconcile sweep:`, settleErr)
    return message
  }
}

/** A stream's llm slot: its provider, the job named on every queue event, and its call's start stamped again after a wait. */
function streamLane(jobId: string, request: LlmRequest) {
  return { lane: "llm" as const, provider: primaryProviderOfLlm(request), metadata: { jobId }, afterWait: restampProviderCallStart(jobId) }
}

/**
 * End a stream that never got its llm slot. Nothing was sent, so the job fails
 * and nothing is charged: a metered hold is settled as billing nothing, a tier
 * reservation refunded. The stream ends with the refusal (`lane_busy`).
 */
async function endRefusedStream(
  jobId: string,
  billing: { reserve: MeteredReserve } | { usageLogId: string | undefined },
  sse: SSEController,
  refusal: StreamLaneRefusal,
): Promise<void> {
  let shown = refusal.message
  if ("reserve" in billing) {
    await recordMeteredJobOutput(jobId, { error: refusal.message }, null)
    shown = await failMetered(jobId, billing.reserve, new LlmSpend(), true, refusal.error, refusal.message)
  } else {
    await markJobFailed(jobId, { error_message: refusal.message, extra: { output_data: { error: refusal.message } } })
    if (billing.usageLogId) await CreditsService.refundCredits(billing.usageLogId)
  }
  sse.sendEvent({ type: "error", data: { code: refusal.code, message: shown } })
  sse.close()
}

export async function llmChatRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------------------------
  // POST /v1/llm-chat/generate  (Synchronous — used by backend orchestrator)
  // ---------------------------------------------------------------------------

  app.post(
    "/v1/llm-chat/generate",
    {
      // A plugin's keyed child call is answered from its key's row before the
      // guard checks or holds anything (`lib/llm-chat-keyed.ts`). An Advanced
      // mode this install cannot honour is refused after the guard, before the
      // lane. The lane last: the request waits for its slot before the handler
      // reserves.
      preHandler: [
        claimKeyedChatCall,
        // A plugin child call's hold cap (`lib/llm-hold-cap.ts`) holds the pre-check to it as the reserve below is.
        creditGuard((req) => resolveLlmCreditId("llm-chat", req.body), { computeCredits: llmChatPrecheck, capCredits: honouredHoldCapOfBody, runModel: llmRunModel("llm-chat") }),
        refuseAdvancedModeBeforeLane,
        laneGuard(...syncRouteLane("/v1/llm-chat/generate")),
      ],
      config: { slowRoute: true, requestTimeout: LLM_ROUTE_REQUEST_TIMEOUT_MS } as Record<string, unknown>,
    },
    async (req, reply) => {
      // Keyless install with a live connection: the cloud runs the same
      // code, so forward the body and pass its answer straight back.
      // A keyed child call relayed from a keyless install forwards its key: the
      // cloud is its one dedupe point (`lib/llm-chat-keyed.ts`).
      const relayKey = relayIdempotencyKeyOf(req)
      if (await maybeProxyLlmRouteToCloud(req, reply, "/v1/llm-chat/generate", "llm-chat", relayKey ? { idempotencyKey: relayKey } : {})) return

      // The socket's idle timeout is what closes the connection on a long
      // answer — `config.requestTimeout` above is read by nothing.
      extendSocketTimeout(req, reply, LLM_ROUTE_REQUEST_TIMEOUT_MS)

      const checked = checkChatRequest(req)
      if ("refusal" in checked) return reply.status(checked.refusal.status).send({ error: checked.refusal.error })
      const { parsed, userId, llmModel } = checked
      const { systemPrompt, userInput, referenceImageUrls, referenceVideoUrls, referenceVideoFps, referenceAudioUrls, referenceFileUrls, temperature, maxTokens } = parsed.data
      // No job row here, so the insert funnel's gate never sees the request:
      // a restricted file (migration 581) is not sent to the model either.
      if (await restrictedInputKey({ referenceImageUrls, referenceVideoUrls, referenceAudioUrls, referenceFileUrls }, { userId })) {
        return reply.status(422).send(jobBlockedBody({ userMessage: CONTENT_RESTRICTED_MESSAGE }))
      }
      // Documents are read here, before any job row or hold: the hold is sized
      // by their pages, and a file that cannot be read is a 400, not a charge.
      const prepared = await filesOrRefusal(referenceFileUrls, clientGoneSignal(reply), userId)
      if ("error" in prepared) return sendFilesRefusal(reply, prepared)
      // Where the call runs is settled before the way its documents reach
      // that lane, and both before anything is held.
      const mediaLane = mediaLaneParams({ modelId: llmModel, videos: referenceVideoUrls, audios: referenceAudioUrls, filePages: filePagesOf(prepared.files), text: [systemPrompt, userInput], cheapLanesOnly: parsed.data.cheapLanesOnly })
      const llmParams = resolveLlmParams(parsed.data, { maxTokens, temperature })
      const links = await fileLinkPlanOrRefusal(llmModel, referenceFileUrls, prepared.files, { ...mediaLane, ...llmParams }.requireLane === "direct", userId)
      if ("error" in links) return sendFilesRefusal(reply, links)
      const modelIdentifier = buildLlmCreditIdentifier("llm-chat", llmModel, parsed.data.reasoningEffort, parsed.data.advancedMode)
      // Built once: the metered hold is sized from the very request the lane is sent.
      const request: LlmRequest = {
        modelId: llmModel,
        system: systemPrompt,
        messages: [{ role: "user", content: buildUserContent(userInput, { images: referenceImageUrls, videos: referenceVideoUrls, videoFps: referenceVideoFps, audios: referenceAudioUrls, files: prepared.files }) }],
        // A video or audio reference runs where it is surely read (lib/llm-media-lane.ts). Advanced mode's own pin follows and wins.
        ...mediaLane,
        ...llmParams,
        ...cheapLanesParam(parsed.data),
        reasoningEffort: parsed.data.reasoningEffort,
      }

      const jobRow = {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: { ...buildJobInputData(withoutHoldCap(parsed.data), "llm-chat"), resolvedModel: llmModel },
      }
      let job: { id: string }
      const keyed = keyedChatCallOf(req)
      if (keyed) {
        // The key and the body's fingerprint land with the row, so a request
        // racing this one finds a whole row: it waits for this call's answer.
        let inserted: Awaited<ReturnType<typeof insertSyncJobIdempotent<KeyedChatRow>>>
        try {
          inserted = await insertSyncJobIdempotent<KeyedChatRow>(
            req,
            { ...jobRow, input_fingerprint: keyed.fingerprint },
            keyed.key,
            KEYED_CHAT_COLUMNS,
          )
        } catch (err) {
          // Lost the race to a row that is gone already: retryable, as the guard's lost race.
          if (err instanceof IdempotencyWinnerGoneError) {
            return reply.status(503).header("Retry-After", "2").send({ error: IDEMPOTENCY_WINNER_GONE })
          }
          return sendInternalError(reply, req, err, "Failed to create job")
        }
        if (!inserted.created) return answerKeyedChat(req, reply, inserted.row, "retry")
        job = inserted.row
      } else {
        const { data, error: jobError } = await insertSyncJob(req, jobRow)
        if (jobError) {
          return sendInternalError(reply, req, jobError, "Failed to create job")
        }
        job = data
      }
      // A caller that cannot wait for the answer (an MCP tool) learns the job now.
      announceCreatedJob(req, job.id)

      // Metered (the default): hold one attempt of this call. A reference
      // video/audio of unknown length is held at the 60 s default (B3). A
      // plugin child call's hold cap (`lib/llm-hold-cap.ts`): never held above
      // it, still charged what it costs.
      const holdCap = honouredHoldCap(req, parsed.data.holdCapCredits)
      const reserve = await reserveLlmCall(req, reply, job.id, { feature: "llm-chat", calls: [{ modelId: llmModel, request }], ...(holdCap !== undefined ? { holdCapCredits: holdCap } : {}) })
      if (!reserve || reply.sent) return
      if (reserve.metered) {
        if (!(await stampSyncLlmCallStart(job.id, reserve, reply))) return
        const spend = new LlmSpend()
        let response: LlmResponse
        try {
          response = await withFileLinks(job.id, request, links.plan, sent => completeRemixShots(req, sent, input => completeWithLabelRecovery(req, input, llmComplete)))
        } catch (err) {
          const message = isMediaNotRead(err) ? MEDIA_NOT_READ_MESSAGE : userFacingMessage(err, "LLM API call failed")
          const recorded = addCallToSpend(spend, llmModel, request, { error: err })
          await recordMeteredJobOutput(job.id, { error: message }, billedEvidence(spend, billedProviderCost(err)))
          let refunded = false
          const shown = await failMetered(job.id, reserve, spend, recorded, err, message, () => { refunded = true })
          const code = isMediaNotRead(err) ? MEDIA_NOT_READ_CODE : err instanceof RemixRefusal ? err.code : llmErrorCode(err)
          // Only the trusted audio reader may use a confirmed refund to meter a visual read instead.
          return reply.status(502).send({ error: { code, message: shown,
            ...(refunded && isRemixShotChild(req, "remixAudio") ? { refunded: true } : {}),
          } })
        }
        // Outside the call's catch: a ledger error is never read as a provider failure.
        const recorded = addCallToSpend(spend, llmModel, request, { response })
        await recordMeteredJobOutput(
          job.id,
          { generatedText: response.text, model: llmModel, usage: response.usage },
          billedEvidence(spend, response.providerCost),
          recorded ? undefined : reserve.chargeId,
        )
        await completeMetered(job.id, reserve, spend, recorded)
        return reply.send({ jobId: job.id, generatedText: response.text })
      }

      // LLM_TIER_PRICING_ROLLBACK (or no credits): the tier id, exactly as before.
      const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      // Reconciliation: mark this job inflight before invoking the LLM. The
      // sync-sweep cron uses this to detect stuck rows that the route
      // handler never completed. Best-effort — never throws.
      await markProviderCallStart(job.id, "anthropic-sync")

      try {
        const response = await withFileLinks(job.id, request, links.plan, sent => completeRemixShots(req, sent, input => completeWithLabelRecovery(req, input, llmComplete)))

        const generatedText = response.text

        try {
          // The row is what a keyed repeat replays: a failed write is tried once
          // more, then the row is failed, so a repeat answers a prompt 502
          // instead of waiting out the whole limit on a row with no answer.
          const writeAnswer = async (): Promise<boolean> => {
            try {
              const { error } = await supabase
                .from("jobs") // tenant-scope-ignore: job.id is server-generated in this request
                .update({
                  status: "completed",
                  ...completedJobColumns(),
                  output_data: { generatedText, model: llmModel, usage: response.usage },
                  ...(await jobCostColumns(response.providerCost ?? null)),
                })
                .eq("id", job.id)
              return !error
            } catch {
              return false
            }
          }
          if (!(await writeAnswer()) && !(await writeAnswer())) {
            console.error(`[llm-chat] job ${job.id}: its answer could not be recorded — the row is failed`)
            await markJobFailed(job.id, {
              error_message: ANSWER_NOT_RECORDED,
              extra: { output_data: { error: ANSWER_NOT_RECORDED }, provider_cost: response.providerCost ?? null },
            })
          }

          if (usageLogId) {
            await CreditsService.commitCredits(usageLogId)
          }
        } catch {
          // Best-effort job finalization — credit commit failure is non-fatal
        }

        return reply.send({ jobId: job.id, generatedText })
      } catch (err) {
        const message = isMediaNotRead(err) ? MEDIA_NOT_READ_MESSAGE : userFacingMessage(err, "LLM API call failed")

        await markJobFailed(job.id, { error_message: message, extra: { output_data: { error: message }, provider_cost: billedProviderCost(err) } })

        if (usageLogId) {
          await CreditsService.refundCredits(usageLogId)
        }

        return reply.status(502).send({
          error: { code: isMediaNotRead(err) ? MEDIA_NOT_READ_CODE : err instanceof RemixRefusal ? err.code : llmErrorCode(err), message },
        })
      }
    },
  )

  // ---------------------------------------------------------------------------
  // POST /v1/llm-chat/generate-stream  (SSE streaming — used by frontend)
  // ---------------------------------------------------------------------------

  app.post(
    "/v1/llm-chat/generate-stream",
    {
      preHandler: creditGuard((req) => resolveLlmCreditId("llm-chat", req.body), { computeCredits: llmChatPrecheck, runModel: llmRunModel("llm-chat") }),
      config: { requestTimeout: LLM_ROUTE_REQUEST_TIMEOUT_MS } as Record<string, unknown>,
    },
    async (req, reply) => {
      // Keyless install with a live connection: the cloud runs the same
      // code, so forward the body and pass its answer straight back.
      if (await maybeProxyLlmStreamToCloud(req, reply, "/v1/llm-chat/generate-stream")) return

      // The socket's idle timeout is what closes the connection on a long
      // answer — `config.requestTimeout` above is read by nothing.
      extendSocketTimeout(req, reply, LLM_ROUTE_REQUEST_TIMEOUT_MS)

      const checked = checkChatRequest(req)
      if ("refusal" in checked) return reply.status(checked.refusal.status).send({ error: checked.refusal.error })
      const { parsed, userId, llmModel } = checked
      const { systemPrompt, userInput, referenceImageUrls, referenceVideoUrls, referenceVideoFps, referenceAudioUrls, referenceFileUrls, temperature, maxTokens } = parsed.data
      // No job row here, so the insert funnel's gate never sees the request:
      // a restricted file (migration 581) is not sent to the model either.
      if (await restrictedInputKey({ referenceImageUrls, referenceVideoUrls, referenceAudioUrls, referenceFileUrls }, { userId })) {
        return reply.status(422).send(jobBlockedBody({ userMessage: CONTENT_RESTRICTED_MESSAGE }))
      }
      // Documents are read here, before any job row or hold: the hold is sized
      // by their pages, and a file that cannot be read is a 400, not a charge.
      // The user's llm slot first, as the synchronous route takes it before
      // its handler: one user's calls never queue more document reads than
      // their slots allow. The stream's own take below then holds it.
      if (referenceFileUrls?.length) {
        const laneProvider = primaryProviderOfLlm({ modelId: llmModel, system: "", messages: [], ...mediaLaneParams({ modelId: llmModel, videos: referenceVideoUrls, audios: referenceAudioUrls, filePages: referenceFileUrls.length, text: [], cheapLanesOnly: parsed.data.cheapLanesOnly }), ...resolveLlmParams(parsed.data, { maxTokens, temperature }), ...cheapLanesParam(parsed.data), reasoningEffort: parsed.data.reasoningEffort })
        try {
          await acquireLiveLane(req, { lane: "llm", provider: laneProvider, onWaiting: () => {} })
        } catch (err) {
          if (sendLaneAnswer(reply, err)) return reply
          throw err
        }
      }
      const prepared = await filesOrRefusal(referenceFileUrls, clientGoneSignal(reply), userId)
      if ("error" in prepared) return sendFilesRefusal(reply, prepared)
      // Where the call runs is settled before the way its documents reach
      // that lane, and both before anything is held.
      const mediaLane = mediaLaneParams({ modelId: llmModel, videos: referenceVideoUrls, audios: referenceAudioUrls, filePages: filePagesOf(prepared.files), text: [systemPrompt, userInput], cheapLanesOnly: parsed.data.cheapLanesOnly })
      const llmParams = resolveLlmParams(parsed.data, { maxTokens, temperature })
      const links = await fileLinkPlanOrRefusal(llmModel, referenceFileUrls, prepared.files, { ...mediaLane, ...llmParams }.requireLane === "direct", userId)
      if ("error" in links) return sendFilesRefusal(reply, links)
      const modelIdentifier = buildLlmCreditIdentifier("llm-chat", llmModel, parsed.data.reasoningEffort, parsed.data.advancedMode)
      // Built once: the metered hold is sized from the very request the lane is sent.
      const request: LlmRequest = {
        modelId: llmModel,
        system: systemPrompt,
        messages: [{ role: "user", content: buildUserContent(userInput, { images: referenceImageUrls, videos: referenceVideoUrls, videoFps: referenceVideoFps, audios: referenceAudioUrls, files: prepared.files }) }],
        // A video or audio reference runs where it is surely read (lib/llm-media-lane.ts). Advanced mode's own pin follows and wins.
        ...mediaLane,
        ...llmParams,
        ...cheapLanesParam(parsed.data),
        reasoningEffort: parsed.data.reasoningEffort,
      }

      const { data: job, error: jobError } = await insertSyncJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
          force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: { ...buildJobInputData(withoutHoldCap(parsed.data), "llm-chat-stream"), resolvedModel: llmModel },
        })

      if (jobError) {
        return sendInternalError(reply, req, jobError, "Failed to create job")
      }

      // Metered (the default): hold one attempt of this call.
      const reserve = await reserveLlmCall(req, reply, job.id, { feature: "llm-chat", calls: [{ modelId: llmModel, request }] })
      if (!reserve || reply.sent) return
      if (reserve.metered) {
        if (!(await stampSyncLlmCallStart(job.id, reserve, reply))) return
        const sse = await createSSEStream(req, reply)
        sse.sendEvent({ type: "metadata", data: { jobId: job.id, model: llmModel, maxTokens } })
        // The llm slot, told to the client while it waits; no slot ends the stream.
        const laneRefusal = await acquireStreamLane(req, sse, streamLane(job.id, request))
        if (laneRefusal) return endRefusedStream(job.id, { reserve }, sse, laneRefusal)
        const abortController = new AbortController()
        // The CLIENT's disconnect (the response closing early) stops the stream:
        // charged its estimated usage (D2), or refunded if not yet dispatched.
        abortOnClientDisconnect(reply, abortController)

        let fullText = ""
        const spend = new LlmSpend()
        let finalResponse: LlmResponse
        try {
          // The heartbeat keeps a call still in flight from reading as dead to the sweep.
          finalResponse = await withLiveStreamHeartbeat(job.id, () => withFileLinks(job.id, request, links.plan, (sent) => llmStream(
            sent,
            (delta) => {
              if (sse.isClosed) return
              fullText += delta
              sse.sendEvent({ type: "token", data: delta })
            },
            abortController.signal,
          )))
        } catch (err) {
          // A stream the person stopped is charged its estimated usage (D2:
          // `LlmStreamAbortedError`); one stopped before it was sent billed
          // nothing and is refunded.
          const message = isMediaNotRead(err) ? MEDIA_NOT_READ_MESSAGE : userFacingMessage(err, "LLM API stream failed")
          const recorded = addCallToSpend(spend, llmModel, request, { error: err })
          if (err instanceof Error && err.message !== message) console.error("[llm-chat-stream] Error:", err.message)
          await recordMeteredJobOutput(job.id, { error: message }, billedEvidence(spend, billedProviderCost(err)))
          const shown = await failMetered(job.id, reserve, spend, recorded, err, message)
          if (!sse.isClosed) {
            sse.sendEvent({ type: "error", data: { code: isMediaNotRead(err) ? MEDIA_NOT_READ_CODE : llmErrorCode(err), message: shown } })
            sse.close()
          }
          return
        }
        // Outside the call's catch: a ledger error is never read as a provider failure.
        const recorded = addCallToSpend(spend, llmModel, request, { response: finalResponse })
        await recordMeteredJobOutput(
          job.id,
          { generatedText: fullText, model: llmModel, usage: finalResponse.usage },
          billedEvidence(spend, finalResponse.providerCost),
          recorded ? undefined : reserve.chargeId,
        )
        await completeMetered(job.id, reserve, spend, recorded)
        if (!sse.isClosed) {
          sse.sendEvent({ type: "done", data: { jobId: job.id, generatedText: fullText, usage: finalResponse.usage } })
          sse.close()
        }
        return
      }

      // LLM_TIER_PRICING_ROLLBACK (or no credits): the tier id, exactly as before.
      const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      // Reconciliation: mark this job inflight before invoking the LLM. The
      // sync-sweep cron uses this to detect stuck rows that the route
      // handler never completed. Best-effort — never throws.
      await markProviderCallStart(job.id, "anthropic-sync")

      const sse = await createSSEStream(req, reply)

      sse.sendEvent({
        type: "metadata",
        data: { jobId: job.id, model: llmModel, maxTokens },
      })

      // The llm slot, told to the client while it waits; no slot ends the stream.
      const laneRefusal = await acquireStreamLane(req, sse, streamLane(job.id, request))
      if (laneRefusal) return endRefusedStream(job.id, { usageLogId }, sse, laneRefusal)

      const abortController = new AbortController()
      req.raw.once("close", () => abortController.abort())

      let fullText = ""

      try {
        const finalResponse = await withLiveStreamHeartbeat(job.id, () => withFileLinks(job.id, request, links.plan, (sent) => llmStream(
          sent,
          (delta) => {
            if (sse.isClosed) return
            fullText += delta
            sse.sendEvent({ type: "token", data: delta })
          },
          abortController.signal,
        )))

        await supabase
          .from("jobs") // tenant-scope-ignore: job.id is server-generated in this request
          .update({
            status: "completed",
            ...completedJobColumns(),
            output_data: {
              generatedText: fullText,
              model: llmModel,
              usage: finalResponse.usage,
            },
            ...(await jobCostColumns(finalResponse.providerCost ?? null)),
          })
          .eq("id", job.id)

        if (usageLogId) {
          await CreditsService.commitCredits(usageLogId)
        }

        if (!sse.isClosed) {
          sse.sendEvent({
            type: "done",
            data: {
              jobId: job.id,
              generatedText: fullText,
              usage: finalResponse.usage,
            },
          })
          sse.close()
        }
      } catch (err) {
        // The person reads a model-lane failure's user-safe sentence; the full
        // diagnostic goes to the log.
        const message = isMediaNotRead(err) ? MEDIA_NOT_READ_MESSAGE : userFacingMessage(err, "LLM API stream failed")
        if (err instanceof Error && err.message !== message) console.error("[llm-chat-stream] Error:", err.message)

        await markJobFailed(job.id, { error_message: message, extra: { output_data: { error: message }, provider_cost: billedProviderCost(err) } })

        if (usageLogId) {
          await CreditsService.refundCredits(usageLogId)
        }

        if (!sse.isClosed) {
          sse.sendEvent({
            type: "error",
            data: { code: isMediaNotRead(err) ? MEDIA_NOT_READ_CODE : llmErrorCode(err), message },
          })
          sse.close()
        }
      }
    },
  )
}
