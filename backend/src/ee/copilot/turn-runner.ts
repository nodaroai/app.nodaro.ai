/**
 * One turn, end to end: reserve → run the loop → stream → settle.
 *
 * The route owns HTTP (auth, caps, SSE); this owns the turn's lifecycle so
 * the credit rules live in one place:
 *   - reserve a CEILING before the first token (the ceiling is a hard cap —
 *     `commit_credits` refunds a surplus but never charges above it);
 *   - persist cost after every iteration, so a crashed turn can still be
 *     settled by `reconcile.ts`;
 *   - commit the metered actual on any outcome that produced work, refund
 *     only when nothing was spent and nothing changed.
 */
import type Anthropic from "@anthropic-ai/sdk"
import type { WiredAsset } from "./tools/edit-workflow.js"
import type { FastifyInstance, FastifyRequest } from "fastify"
import { insertAppReport } from "../../lib/app-reports.js"
import { LlmLaneError } from "../../lib/llm-errors.js"
import { supabase } from "../../lib/supabase.js"
import { refundReservedCreditsForJob } from "../../lib/credits-job-lifecycle.js"
import { commitJobCredits } from "../../workers/shared.js"
import { buildMcpServer } from "../../lib/mcp/server.js"
import { createMcpInvoker } from "../../lib/mcp/invoke.js"
import { COPILOT_TIERS, DEFAULT_COPILOT_TIER, HEARTBEAT_INTERVAL_MS, TURN_CAPS, type CopilotModelTier , type CopilotSurface, type TierCaps} from "./constants.js"
import { resolveTurnBudget } from "./budget.js"
import { buildSystemPrompt } from "./system-prompt.js"
import { buildContextPreamble } from "./context-snapshot.js"
import { withReplyLanguage } from "./reply-language.js"
import { buildStudioPreamble } from "./studio-preamble.js"
import { studioSkillTails } from "./studio-skill.js"
import { copilotSurface } from "./surfaces.js"
import { buildHistory, buildUserContent, extractImageRefIds, extractUserLinks } from "./history.js"
import { runAgentLoop, type LoopResult } from "./agent-loop.js"
import { kieKeySet, pickClaudeLane } from "../../lib/llm/anthropic-availability.js"
import { CopilotDirectRefusedError, type CopilotLane } from "./lane.js"
import { describeImageUrls } from "./kie-vision.js"
import { applyDescriptions, imagesAsText, undescribedImageUrls, withoutDescriptions } from "./image-descriptions.js"
import { buildToolSurface } from "./tools/registry.js"
import { registerTurnAbort, unregisterTurnAbort } from "./cancel-registry.js"
import {
  appendMessage,
  bumpThreadActivity,
  finishTurn,
  isCancelRequested,
  listRecentMessages,
  nextSeq,
  recordTurnLane,
  touchTurnHeartbeat,
  updateMessageContent,
  updateTurnProgress,
  threadAllowsPublishing,
  type CopilotMessageRow,
  type CopilotThread,
  type CopilotTurn,
} from "./store.js"
import { resolveCopilotAssetRefs } from "./tools/asset-refs.js"
import { anthropicVisionAccepts, mediaTypeFromUrl } from "../../lib/anthropic-image.js"
import type { ActionProposal, CopilotToolContext } from "./tools/types.js"

export interface TurnEmit {
  (event: { type: string; data: Record<string, unknown> }): void
}

export interface RunTurnInput {
  req: FastifyRequest
  fastify: FastifyInstance
  thread: CopilotThread
  turn: CopilotTurn
  userId: string
  workflowId: string
  projectId: string
  workflowName: string
  version: number | null
  nodes: unknown
  edges: unknown
  message: string
  /**
   * Which surface this thread runs on — the canvas, or the studio editor. It
   * comes from the THREAD ROW, read by the route; nothing here decides it. It
   * resolves one bundle (scopes, request name, tools, pinned id, doctrine,
   * dispatch) and everything else about the turn is shared.
   */
  surface?: CopilotSurface
  /** What the person has selected in the editor, when the surface has a selection. */
  focus?: { shotId?: string } | null
  /**
   * The interface locale the composer was showing when the message was sent
   * ("he", "en", …). Becomes one machine-authored reply-language line after
   * the per-turn context; English or absent adds nothing.
   */
  locale?: string | null
  /** The thread's model ladder rung — resolved by the route from the thread row. */
  tier: CopilotModelTier
  /** Effective caps for this turn (admin overrides merged over the defaults). */
  caps: TierCaps
  usageLogId: string | null
  reservedCredits: number
  /**
   * Was this turn started by a browser (JWT) request? DERIVED BY THE ROUTE,
   * carried here — never decided in this file. It reaches the MCP session as
   * `firstParty` and is what lets a deployment payer's own in-app Copilot read
   * the pool balance; hard-coding it true here would keep that open the day the
   * entry route starts accepting a programmatic credential.
   */
  firstParty: boolean
  emit: TurnEmit
  signal: AbortSignal
}

export interface TurnOutcome {
  status: "completed" | "capped" | "cancelled" | "failed"
  assistantMessageId: string | null
  finalVersion: number | null
  creditsCharged: number | null
  usage: LoopResult["usage"]
  /**
   * The one card this turn ended on, when it ended on one. Carried out rather
   * than emitted here: the route owns the wire, and a proposal is the last
   * thing the person is shown before the turn's usage and its close.
   */
  proposal?: ActionProposal
  error?: { code: string; message: string }
}

/** Error codes the client may see. SSE bypasses the 500 sanitizer, so the wire text comes from here — never from a thrown error. */
export const TURN_ERROR_TEXT: Readonly<Record<string, string>> = {
  llm_error: "The assistant could not complete this turn. Try again.",
  model_refused: "The assistant declined to answer that.",
  turn_timeout: "This turn took too long and was stopped.",
  internal_error: "Something went wrong on our side. Try again.",
  studio_not_available: "The studio service is not available on this deployment, so nothing can be read or changed.",
}

/**
 * A verdict the turn reached before the model was called.
 *
 * Thrown rather than branched so the one exit path — settle, finish, bump —
 * keeps running exactly as it does for a failure: nothing was spent, the
 * reservation comes back, and the code reaches the person as itself instead of
 * as a generic internal error.
 */
class TurnVerdict extends Error {
  constructor(readonly code: keyof typeof TURN_ERROR_TEXT & string) {
    super(code)
  }
}

export async function runCopilotTurn(input: RunTurnInput): Promise<TurnOutcome> {
  const controller = new AbortController()
  const forward = (): void => controller.abort()
  input.signal.addEventListener("abort", forward, { once: true })
  registerTurnAbort(input.turn.id, controller)

  // The surface bundle, resolved once: scopes, request name, tool surface,
  // pinned id, doctrine, dispatch. Everything the two surfaces share — the
  // loop, the budget, the memories, the cancel, the heartbeat, the credits —
  // is shared by construction, because it is simply not in here.
  const profile = copilotSurface(input.surface ?? "workflow")
  const server = await buildMcpServer({
    userId: input.userId,
    scopes: [...profile.scopes],
    // Request provenance, never a job stamp: the copilot's own sub-requests
    // start no jobs on the studio surface, and every job the rail starts is
    // submitted by the editor as a manual press would be.
    clientName: profile.clientName,
    fastify: input.fastify,
    projectScope: { projectId: input.projectId },
    firstParty: input.firstParty,
    // The person's own sign-in: every Copilot route requires it.
    callerAuthKind: "jwt",
  })
  const invoker = createMcpInvoker(server)

  const addedNodeTypes = new Set<string>()
  const wiredAssets: WiredAsset[] = []

  let finalVersion: number | null = null
  const emitWithVersion: TurnEmit = (event) => {
    if (event.type === "workflow_updated" && typeof event.data.version === "number") {
      finalVersion = event.data.version
    }
    input.emit(event)
  }

  let result: LoopResult | null = null
  let failure: { code: string; message: string } | undefined
  // The last usage the loop reported. If the loop THROWS mid-turn, `result`
  // is null but the earlier iterations really were billed by the vendor —
  // settling from zero would refund spend that happened.
  let lastUsage: LoopResult["usage"] = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }

  // The heartbeat proves the turn's PROCESS is alive, so it must tick on its
  // own clock — not once per model call. A single call with adaptive thinking
  // routinely runs longer than the stale window, and a "stale" turn is
  // refunded and cancelled out from under itself.
  const heartbeat = setInterval(() => {
    void touchTurnHeartbeat(input.turn.id)
  }, HEARTBEAT_INTERVAL_MS)

  // Which lane served the turn; null while no model call was attempted.
  let turnLane: CopilotLane | null = null

  try {
    const isStudio = profile.surface === "studio"
    const [budget, context, priorRows, tools, tails] = await Promise.all([
      resolveTurnBudget(input.reservedCredits),
      isStudio
        ? buildStudioPreamble({
            invoker,
            userId: input.userId,
            productionId: input.workflowId,
            focus: input.focus ?? null,
          })
        : buildContextPreamble({
            userId: input.userId,
            workflowId: input.workflowId,
            workflowName: input.workflowName,
            version: input.version,
            nodes: input.nodes,
            edges: input.edges,
          }),
      listRecentMessages(input.thread.id, TURN_CAPS.historyMessageLimit),
      buildToolSurface(invoker, profile),
      isStudio ? studioSkillTails(invoker, input.req.log) : Promise.resolve(undefined),
    ])

    // A deployment that does not serve the production has no turn to run: the
    // verdict is reached here, before a token is spent, and the reservation
    // comes back untouched.
    if (typeof context !== "string" && context.available === false) throw new TurnVerdict(context.code)
    const preamble = withReplyLanguage(typeof context === "string" ? context : context.text, input.locale)

    const ctx: CopilotToolContext = {
      userId: input.userId,
      // The user’s own per-thread choice. Absent means the column has not been
      // promoted yet (migrations run on push to main, staging shares the
      // production database) — and absent must read as OFF.
      allowPublishing: threadAllowsPublishing(input.thread),
      // Provenance for the one URL-lock exception: links the USER pasted in
      // this thread's messages (their prose only — never tool results, the
      // context preamble, or the machine glossary). Built after the history
      // load because the prior turns' prose is part of that provenance.
      userLinks: extractUserLinks(priorRows, input.message),
      workflowId: input.workflowId,
      projectId: input.projectId,
      threadId: input.thread.id,
      turnId: input.turn.id,
      fastify: input.fastify,
      emit: input.emit,
    }

    // Vision: the message's own [references] glossary names the attached
    // files; image ids that resolve as the CALLER'S OWN become image blocks,
    // so the model sees what the user attached. A foreign or non-image id
    // simply does not resolve — the text mention still stands, and the
    // assetId write path stays the only way media reaches a node.
    let imageUrls: string[] = []
    const imageRefIds = extractImageRefIds(input.message)
    if (imageRefIds.length > 0) {
      try {
        const resolvedRefs = await resolveCopilotAssetRefs(imageRefIds, input.userId)
        const images = imageRefIds
          .map((id) => resolvedRefs.get(id))
          .filter((ref): ref is NonNullable<typeof ref> => Boolean(ref && ref.kind === "image" && ref.url))
        // This platform stores image formats Anthropic cannot read (an
        // `image/avif` upload is accepted by routes/upload.ts and kept as
        // AVIF). One of those in the content array 400s the ENTIRE request —
        // and because the turn's blocks are persisted and replayed, it 400s
        // every LATER turn in the thread too, which is a dead conversation
        // rather than one lost answer. Vision is an enhancement, so an
        // unreadable attachment is dropped and the text turn still runs.
        const unreadable = images.filter((ref) => !anthropicVisionAccepts(ref.url, ref.mimeType))
        if (unreadable.length > 0) {
          input.req.log.warn(
            { turnId: input.turn.id, mediaTypes: unreadable.map((ref) => ref.mimeType || mediaTypeFromUrl(ref.url)) },
            "[copilot] attachment format the model cannot read; sending the turn without it",
          )
        }
        imageUrls = images
          .filter((ref) => anthropicVisionAccepts(ref.url, ref.mimeType))
          .map((ref) => ref.url)
      } catch (err) {
        // Vision is an enhancement, never a turn-blocker: a resolver hiccup
        // downgrades to the text-only turn the copilot always supported.
        input.req.log.warn({ err, turnId: input.turn.id }, "[copilot] vision resolve failed; text-only turn")
      }
    }

    const userContent = buildUserContent(preamble, input.message, imageUrls)
    const seq = await nextSeq(input.thread.id)
    const userRow = await appendMessage({
      threadId: input.thread.id,
      turnId: input.turn.id,
      userId: input.userId,
      seq,
      role: "user",
      content: userContent as unknown[],
      contextPreamble: preamble,
      textPreview: input.message,
    })

    const tierSpec = { ...COPILOT_TIERS[input.tier ?? DEFAULT_COPILOT_TIER], caps: input.caps }
    // The turn's wall clock starts here, once: a restart on KIE runs on what is left of it.
    const turnStartedAt = Date.now()
    const runOn = async (lane: CopilotLane): Promise<LoopResult> => {
      const prepared = lane === "kie"
        ? await prepareKieTurn({
            registryId: tierSpec.registryId,
            userRowId: userRow.id,
            userContent: userContent as Anthropic.Messages.ContentBlockParam[],
            priorRows,
            signal: controller.signal,
          })
        : {
            history: buildHistory(priorRows, "direct"),
            userContent: withoutDescriptions(userContent as Anthropic.Messages.ContentBlockParam[]),
            costUsd: 0,
          }
      // The descriptions are paid for before the loop: a loop that then fails still settles them.
      lastUsage = { ...lastUsage, costUsd: prepared.costUsd }
      return runAgentLoop({
        lane,
        startedAt: turnStartedAt,
        priorCostUsd: prepared.costUsd,
        tier: tierSpec,
        system: buildSystemPrompt(profile.surface, tails),
        tools: tools.definitions,
        history: prepared.history,
        userContent: prepared.userContent,
        budget,
        signal: controller.signal,
        // `created` starts at zero per TURN, which is what bounds it: a fresh
        // object here means one conversation cannot accumulate creations across
        // messages by keeping the loop alive.
        deps: {
          ctx: { ...ctx, emit: emitWithVersion },
          invoker,
          addedNodeTypes,
          wiredAssets,
          created: { count: 0 },
          surface: profile,
          // Per-turn state, never a module: two concurrent turns share nothing.
          // What list time learned about the tools rides here because the
          // definitions no longer say it — the marks are dropped with `_meta`.
          ...(isStudio
            ? {
                studio: {
                  tools: { confirmClasses: tools.confirmClasses, quotable: tools.quotable },
                  proposed: false,
                  previewUnavailable: false,
                },
              }
            : {}),
        },
        events: {
          onToken: (delta) => input.emit({ type: "token", data: { text: delta } }),
          onToolCall: (event) => input.emit({ type: "tool_call", data: { ...event } }),
          onIteration: async (state) => {
            lastUsage = state.usage
            await updateTurnProgress(input.turn.id, {
              iterations: state.iterations,
              tool_calls: state.toolCalls,
              input_tokens: state.usage.inputTokens,
              output_tokens: state.usage.outputTokens,
              cache_read_tokens: state.usage.cacheReadTokens,
              cache_write_tokens: state.usage.cacheWriteTokens,
              cost_usd: state.usage.costUsd,
            })
          },
        },
        isCancelRequested: () => isCancelRequested(input.turn.id),
      })
    }

    // The turn's lane, chosen once: the platform's Anthropic account while it
    // is usable, KIE otherwise. A refusal of the turn's FIRST call before any
    // token restarts it on KIE — nothing was spent and no tool ran. With no KIE
    // key there is nowhere to move, and the refusal ends the turn as it always did.
    turnLane = pickClaudeLane()
    console.info(`[copilot] turn ${input.turn.id} on lane ${turnLane}`)
    try {
      result = await runOn(turnLane)
    } catch (err) {
      if (!(err instanceof CopilotDirectRefusedError)) throw err
      if (!kieKeySet()) throw err.refusal
      console.warn(`[copilot] turn ${input.turn.id}: the Anthropic account refused before the first token — restarting on KIE`)
      turnLane = "kie"
      result = await runOn(turnLane)
    }
  } catch (err) {
    if (err instanceof TurnVerdict) {
      // Not a fault, so not an incident: the deployment cannot serve this
      // conversation's subject, and the person is told so in the words the
      // wire carries. `result` stays null, which is what refunds the
      // reservation below — nothing was spent, nothing is charged.
      failure = { code: err.code, message: TURN_ERROR_TEXT[err.code]! }
    } else {
      // The operator's report keeps the vendor's own reply: a lane error's
      // `message` is the person's sentence, its `internalDetails` the wire text.
      const message = err instanceof LlmLaneError ? err.internalDetails : err instanceof Error ? err.message : String(err)
      failure = { code: "llm_error", message: TURN_ERROR_TEXT.llm_error! }
      input.req.log.error({ err, turnId: input.turn.id }, "[copilot] turn failed")
      void insertAppReport({
        node: "workflow-copilot",
        kind: "copilot-turn-failure",
        severity: "error",
        title: "Copilot turn failed",
        payload: { turnId: input.turn.id, threadId: input.thread.id, error: message.slice(0, 500) },
        userId: input.userId,
      })
    }
  } finally {
    clearInterval(heartbeat)
    input.signal.removeEventListener("abort", forward)
    unregisterTurnAbort(input.turn.id)
    await invoker.close().catch(() => undefined)
  }

  // Best-effort and its own write (store.ts): a missing column never costs the turn.
  if (turnLane) await recordTurnLane(input.turn.id, turnLane)

  const usage = result?.usage ?? lastUsage
  const status = resolveStatus(result, failure)

  // Persist whatever the model produced, even on a cancel — the user keeps
  // the partial answer, and the stored blocks stay replayable. A persistence
  // failure (e.g. the 256 KB content CHECK) must NOT skip settlement below,
  // or the reservation dangles until the reconcile sweep and the thread stays
  // 409 in the meantime.
  let assistantMessageId: string | null = null
  try {
    if (result && result.messages.length > 1) {
      let seq = await nextSeq(input.thread.id)
      for (const message of result.messages.slice(1)) {
        const row = await appendMessage({
          threadId: input.thread.id,
          turnId: input.turn.id,
          userId: input.userId,
          seq: seq++,
          role: message.role,
          content: (Array.isArray(message.content) ? message.content : [{ type: "text", text: message.content }]) as unknown[],
          textPreview: message.role === "assistant" ? result.assistantText : null,
        })
        if (message.role === "assistant") assistantMessageId = row.id
      }
    }
  } catch (err) {
    input.req.log.error({ err, turnId: input.turn.id }, "[copilot] failed to persist turn messages")
  }

  const creditsCharged = await settleCredits({
    jobId: input.turn.job_id,
    usageLogId: input.usageLogId,
    costUsd: usage.costUsd,
  })

  await updateTurnProgress(input.turn.id, { final_version: finalVersion })
  await finishTurn(input.turn.id, status === "failed" ? "failed" : status, {
    error: failure ? failure.code : null,
    credits_charged: creditsCharged,
  })
  await bumpThreadActivity(input.thread.id, 1)

  // The two proposal shapes are told apart by the discriminant the studio's
  // own carries: a run proposal deliberately has none, and only an action
  // proposal reaches the wire as a card.
  const proposal = result?.proposal && "kind" in result.proposal ? result.proposal : undefined

  return {
    status,
    assistantMessageId,
    finalVersion,
    creditsCharged,
    usage,
    ...(proposal ? { proposal } : {}),
    ...(failure ? { error: failure } : {}),
  }
}

/**
 * A turn on KIE, made ready. KIE's model cannot see an image while the request
 * carries tools, so this turn's images and the newest earlier ones still
 * without a description (at most TURN_CAPS.maxVisionImages of each) are
 * described first — in ONE parallel batch, inside the turn's wall clock and
 * under its cancel — each description is stored on its image block (the row
 * keeps the image), and the model is sent the descriptions in the images'
 * place. What the descriptions cost is the turn's from the start.
 */
async function prepareKieTurn(opts: {
  registryId: string
  userRowId: string
  userContent: Anthropic.Messages.ContentBlockParam[]
  priorRows: readonly CopilotMessageRow[]
  signal: AbortSignal
}): Promise<{ history: Anthropic.Messages.MessageParam[]; userContent: Anthropic.Messages.ContentBlockParam[]; costUsd: number }> {
  const cap = TURN_CAPS.maxVisionImages
  const currentUrls = undescribedImageUrls(opts.userContent).slice(0, cap)
  const historyUrls: string[] = []
  for (let i = opts.priorRows.length - 1; i >= 0 && historyUrls.length < cap; i--) {
    const row = opts.priorRows[i]!
    if (row.role !== "user" || !Array.isArray(row.content)) continue
    // An earlier image the model cannot read is dropped from the history
    // (`buildHistory`), as this turn's are at admission — never paid to describe.
    for (const url of undescribedImageUrls(row.content).filter((u) => anthropicVisionAccepts(u))) {
      if (historyUrls.length < cap && !historyUrls.includes(url) && !currentUrls.includes(url)) historyUrls.push(url)
    }
  }
  const { descriptions, costUsd } = await describeImageUrls(opts.registryId, [...currentUrls, ...historyUrls], {
    signal: opts.signal,
    limit: cap * 2,
  })

  const current = applyDescriptions(opts.userContent, descriptions)
  if (current.changed) await updateMessageContent(opts.userRowId, current.content)
  const rows = await Promise.all(
    opts.priorRows.map(async (row) => {
      if (row.role !== "user" || !Array.isArray(row.content)) return row
      const applied = applyDescriptions(row.content, descriptions)
      if (!applied.changed) return row
      await updateMessageContent(row.id, applied.content)
      return { ...row, content: applied.content }
    }),
  )
  return {
    history: buildHistory(rows, "kie"),
    userContent: imagesAsText(current.content as Anthropic.Messages.ContentBlockParam[]),
    costUsd,
  }
}

function resolveStatus(result: LoopResult | null, failure: { code: string } | undefined): TurnOutcome["status"] {
  if (failure) return "failed"
  if (!result) return "failed"
  switch (result.stopReason) {
    case "cancelled":
      return "cancelled"
    case "capped":
    case "budget":
    // The model hit `max_tokens` mid-answer. Reporting that as "completed"
    // hands the user a sentence that stops mid-word and calls it done.
    case "truncated":
      return "capped"
    case "refused":
      return "failed"
    default:
      return "completed"
  }
}

/**
 * Commit the metered actual, or refund when the turn produced nothing. The
 * commit is `ceilingReservation`, so a normal turn (actual well under the
 * reservation) does not log an anomaly.
 */
async function settleCredits(input: {
  jobId: string | null
  usageLogId: string | null
  costUsd: number
}): Promise<number | null> {
  if (!input.jobId) return null
  // costUsd > 0 is the ONLY commit condition. A metered commit with a
  // zero cost falls through `commitJobCredits`'s branches to a bare
  // `commitCredits(usageLogId)`, which charges the FULL reservation — so a
  // turn cancelled two seconds in (no iteration finished, no usage yet) would
  // bill the user's whole balance. Nothing spent, nothing charged.
  if (input.costUsd > 0) {
    await commitJobCredits(input.usageLogId, input.jobId, input.costUsd, 0, true, true)
    const { data } = await supabase.from("jobs").select("credits_actual").eq("id", input.jobId).maybeSingle()
    await markJobSettled(input.jobId, "completed")
    return (data as { credits_actual: number | null } | null)?.credits_actual ?? null
  }
  await refundReservedCreditsForJob(input.jobId)
  await markJobSettled(input.jobId, "completed")
  return 0
}

/**
 * A copilot turn's job row must reach a terminal state here. Left at
 * `processing` with `provider_kind = "copilot-turn"`, every finished turn
 * would be re-scanned by the reconcile cron 15 minutes later, crowding
 * genuinely stuck provider jobs out of its batch.
 */
async function markJobSettled(jobId: string, status: "completed" | "failed"): Promise<void> {
  await supabase
    .from("jobs")
    .update({ status, completed_at: new Date().toISOString() })
    .eq("id", jobId)
    .in("status", ["pending", "processing"])
}
