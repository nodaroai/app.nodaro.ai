import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { agentOf, onlyTheMcpHop, ownSessionOf, perUser, type Agent, type SessionRequest } from "../lib/editor-agent/agent-gate.js"
import { EditorAgentStoreError, sendRefusal, type Details } from "../lib/editor-agent/errors.js"
import { tabAnswerForApp, tabFieldsForApp } from "../lib/editor-agent/tab-answers.js"
import {
  AWAY_END_S,
  COMMAND_BUDGET_MS,
  EDITOR_WRITE_SCOPE,
  QUOTE_ID_PATTERN,
  QUOTE_TTL_S,
  RUN_ID_PATTERN,
  RUNS_PER_MINUTE,
  newQuoteId,
  newRunId,
  type RunCommandKind,
} from "../lib/editor-agent/keys.js"
import { editorAgentRelay, neverReachedTab, type Relay, type RelayOutcome } from "../lib/editor-agent/relay.js"
import { bodyOf, editorAgentHandler } from "../lib/editor-agent/route-kit.js"
import { quoteBalanceOf } from "../lib/editor-agent/run-charge.js"
import { runChargeRead, settleEndedRun, settleEndedRuns, type RunChargeReader } from "../lib/editor-agent/run-settle.js"
import { runsOn } from "../lib/editor-agent/run-kinds.js"
import { normalizedPlan, planHash, runPlan, runVideo, type RunPlan } from "../lib/editor-agent/run-plan.js"
import { editorAgentRuns, isEndState, type RunQuote, type RunStore, type StartResult } from "../lib/editor-agent/run-store.js"
import { planProblemOf, type RunPricing } from "../lib/editor-agent/run-pricing.js"
import { priceTabQuote, quoteView, runCommandArgs, runView, serverPriced, tabQuoteOf, type RunCharge } from "../lib/editor-agent/run-wire.js"
import { editorAgentSessions, type SessionRecord, type SessionStore } from "../lib/editor-agent/sessions.js"

/**
 * An agent's Edit with AI runs in the person's editor tab (Cloud), where the
 * deployment turns them on (`EDITOR_AGENT_FEATURES` lists `runs`; elsewhere
 * none of these routes is registered, and a call finds no route, 404).
 * Reached only by the MCP hop, checked as every route of the agent's side is
 * (`ee/lib/editor-agent/agent-gate.ts`): an OAuth app's MCP session, on a
 * session of its own account AND app that has not ended. Quoting, starting,
 * answering and stopping a run need the grant's `editor:write` and a session
 * opened for editing; reading a run needs `editor:read`. An agent sees and
 * controls only its own session's runs: another's reads as not found.
 *
 *   POST /v1/editor-agent/internal/sessions/:sid/runs
 *        { action: "quote", plan, video? }           → the quote (free: nothing is charged)
 *        { action: "start", quoteId, plan, video? }  → { runId, state: "starting" | "awaiting_person", limit }
 *   GET  /v1/editor-agent/internal/sessions/:sid/runs/:rid?feedAfter=<seq> → the run
 *   POST /v1/editor-agent/internal/sessions/:sid/runs/:rid/answer { answer: "yes" | "no" } → { runId, questionId, answer }
 *   POST /v1/editor-agent/internal/sessions/:sid/runs/:rid/stop {}                   → { runId, state }
 *
 * The run itself is the panel's, in the person's browser: the tab prices a
 * plan (`run_quote`), starts it (`run_start`), takes an answer (`run_answer`)
 * and stops it (`run_stop`), each a command answered within its budget; then
 * the run goes on, and the panel posts its state to the server
 * (`editor-agent-runs.ts`), which is what reading a run answers, whether the
 * tab is busy, hidden or gone.
 *
 * Credits are spent only within the spending limit the person allowed for
 * the session, in the panel (`run-store.ts`): a start names a quote, bound to
 * its plan and video and used once, and debits the quote's total against the
 * limit in the same step that makes the run — or, when what is left does not
 * cover it, the run waits for the person (`awaiting_person`) and nothing is
 * debited. The tab prices the plan again before it starts and refuses a
 * higher price (`quote_changed`, with the new quote). A start that cannot read
 * the limit refuses (503 `store_unavailable`): nothing starts without it.
 * What a start or an agent's answer debited is credited back only when the
 * command never reached a tab, or the tab refused it: when the outcome is not
 * known (no answer in time, an answer lost), the tab may have carried it out,
 * so the debit stays and the run stays the panel's to report. When the store
 * fails once the run is made, the agent is told the run's id (503
 * `store_unavailable` with it), to read the run first: it may hold its debit.
 *
 * Stopping a run that waits for the person ends it on the server at once
 * (`stopped`, credited back what was recorded for it: nothing), and the tab is
 * told, to close the question it shows. A run is read the same way after its
 * session ended, for the hour the ended session is kept (`tab: "ended"`):
 * read-only, as every other call on an ended session is refused.
 *
 * Every part of a quote is priced by this server from what the tab says it
 * needs (`run-pricing.ts`): a part's credits are the most it can cost, and its
 * jobs may hold no more (`run-claims.ts`). A quote with a part the server could
 * not price says so (`unpriced`), and is not started (`run_unpriced`).
 *
 * A quote's `balance` (the person's balance, `available`, and whether it
 * covers the quote, `sufficient`) is answered only to a grant holding
 * `credits:read`, as reading the balance asks; to any other the quote carries
 * no `balance` at all, and the balance is not read.
 *
 * Quotes and starts are held to `RUNS_PER_MINUTE` together per session
 * (`runs_rate_limited`; a refused one is not counted). Nothing is logged of a
 * request's body: plans and texts can be personal.
 */

const startOrQuote = z.discriminatedUnion("action", [
  z.object({ action: z.literal("quote"), plan: runPlan, video: runVideo.optional() }).strict(),
  z.object({ action: z.literal("start"), quoteId: z.string().regex(QUOTE_ID_PATTERN), plan: runPlan, video: runVideo.optional() }).strict(),
])
const answerBody = z.object({ answer: z.enum(["yes", "no"]) }).strict()
const stopBody = z.object({}).strict()
const readQuery = z.object({ feedAfter: z.coerce.number().int().min(0).optional() }).strict()
/** What an agent sends the run routes, which the run commands a tab gets are built from: read by the guard that no operation reaches a tab unchecked (`op-addresses-guard.test.ts`). */
export const RUN_BODIES = [startOrQuote, answerBody, stopBody] as const

type RunRequest = SessionRequest & { params: { sid: string; rid: string } }

export interface EditorAgentInternalRunsRouteDeps {
  store?: SessionStore
  relay?: Relay
  runs?: RunStore
  /** Whether runs are on; read from `EDITOR_AGENT_FEATURES` when the routes register, unless given. */
  runsOn?: boolean
  /** What a run's holds charged, read from its own usage logs (tests give their own). */
  runCharge?: RunChargeReader
  /** Whether the balance covers a quote (tests give their own). */
  balance?: (userId: string, total: number) => Promise<{ available: number | null; sufficient: boolean | null }>
  /** How the quote's parts are priced (tests give their own; by default the routes' own prices). */
  pricing?: RunPricing
}

export async function editorAgentInternalRunsRoutes(app: FastifyInstance, deps: EditorAgentInternalRunsRouteDeps = {}): Promise<void> {
  if (!(deps.runsOn ?? runsOn())) return
  const store = () => deps.store ?? editorAgentSessions()
  const relay = () => deps.relay ?? editorAgentRelay()
  const runs = () => deps.runs ?? editorAgentRuns()
  const runCharge = deps.runCharge ?? runChargeRead
  const balance = deps.balance ?? quoteBalanceOf
  const ownSession = ownSessionOf(store)

  /** A run command may be sent: the grant and the session may edit, the tab is paired, ready, and says it runs the kind. Answered here when not. */
  const mayRun = async (reply: FastifyReply, agent: Agent, record: SessionRecord, kind: RunCommandKind): Promise<boolean> => {
    if (!agent.mayEdit) return void (await sendRefusal(reply, "editor_not_granted", { scope: EDITOR_WRITE_SCOPE })), false
    if (record.grant !== "edit") return void (await sendRefusal(reply, "read_only_session")), false
    if (record.state !== "paired") return void (await sendRefusal(reply, "not_paired_yet", { linkExpiresAt: record.linkExpiresAt })), false
    if (!record.editorReady) return void (await sendRefusal(reply, "editor_too_old")), false
    // A tab that did not say it runs the kind (a panel older than runs) would refuse one it does not know.
    if (!record.panelKinds.includes(kind)) return void (await sendRefusal(reply, "tab_outdated")), false
    return true
  }

  /** The tab's answer to a run command that was not a result: its refusal, or the relay's, with the command's kind and run. */
  const refuseOutcome = (reply: FastifyReply, outcome: RelayOutcome, command: Details) => {
    if (outcome.status === "refused") return sendRefusal(reply, outcome.code, { ...outcome.details, ...command })
    if (outcome.reply.ok) return sendRefusal(reply, "editor_error")
    // The tab's refusal reaches the app only as the read allowlist passes its words and details (`tab-answers.ts`).
    const answer = tabAnswerForApp(String(command.kind), outcome.reply, command)
    if (answer.ok) return sendRefusal(reply, "editor_error")
    return reply.status(answer.status).header("cache-control", "no-store").send(answer.body)
  }

  const send = <T>(reply: FastifyReply, body: T) => reply.header("cache-control", "no-store").send(body)

  /**
   * A quote kept for its start, made from the tab's answer for `plan` on
   * `video`: every part priced by this server from what the tab says it needs
   * (`run-pricing.ts`), never at a figure of the tab's.
   */
  const keepQuote = async (sessionId: string, plan: RunPlan, video: string | null, result: unknown): Promise<RunQuote | null | "ended"> => {
    const answer = tabQuoteOf(result)
    if (!answer) return null
    // What the tab says the parts need is held to what the plan can need (no part twice, none of a step it does not take).
    if (planProblemOf(answer.parts, plan) !== null) return null
    const tab = await priceTabQuote(answer, deps.pricing)
    const at = Date.now()
    const quote: RunQuote = { ...tab, quoteId: newQuoteId(), planHash: planHash(plan, video), plan, asked: video, createdAt: at, expiresAt: at + QUOTE_TTL_S * 1000 }
    const kept = await runs().putQuote(sessionId, quote)
    return kept === "set" ? quote : "ended"
  }

  /** A quote as the agent is answered it; the person's balance is read only for a grant that may read it (`credits:read`). */
  const quoteAnswer = async (record: SessionRecord, quote: RunQuote, agent: Agent) => {
    const { limit } = await runs().sessionRuns(record.sessionId)
    // What the tab quoted reaches the app only as the read allowlist passes it.
    return tabFieldsForApp(quoteView(quote, limit, agent.mayReadCredits ? await balance(record.userId, quote.total) : null))
  }

  /** The store failed once a run was made: the agent is told the run's id, to read it first (it may hold its debit and the tab). */
  const madeRunUnreachable = (req: FastifyRequest, reply: FastifyReply, err: unknown, runId: string) => {
    req.log.warn({ err: err instanceof Error ? err.message : "unknown" }, "editor agent store did not answer after a run was made")
    return sendRefusal(reply, "store_unavailable", { kind: "run_start", runId })
  }

  /** Tells the tab to start a run the store made, and answers the agent from what the tab did. */
  const startInTab = async (
    reply: FastifyReply,
    agent: Agent,
    record: SessionRecord,
    run: { runId: string; quote: RunQuote; plan: RunPlan; video: string | null; started: Extract<StartResult, { state: string }> },
    outcome: RelayOutcome,
    /** Set once the run is settled (credited back, or ended by the session): a store error after it is a plain 503. */
    progress: { settled: boolean },
  ) => {
    const { runId, quote, plan, video, started } = run
    if (outcome.status === "answered" && outcome.reply.ok) return send(reply, { runId, state: started.state, limit: { set: started.limitSet, left: started.left } })
    if (neverReachedTab(outcome)) {
      // Never reached a tab: the run did not start, nothing it debited stays, and its quote may start again.
      progress.settled = (await runs().abort(record.sessionId, runId, outcome.code, quote)) !== "kept"
      return refuseOutcome(reply, outcome, { kind: "run_start", runId })
    }
    const refused = tabRefusalOf(outcome)
    if (refused) {
      // The tab answered that it did not start the run: nothing it debited stays.
      progress.settled = (await runs().abort(record.sessionId, runId, typeof refused.code === "string" ? refused.code.slice(0, 64) : "editor_error")) !== "kept"
      if (refused.code === "quote_changed") {
        // The price went up: the tab's new quote is kept for the same plan, for the person to see and confirm.
        const fresh = await keepQuote(record.sessionId, plan, video, refused.details?.quote)
        if (fresh && fresh !== "ended") return sendRefusal(reply, "quote_changed", { runId, quote: await quoteAnswer(record, fresh, agent) })
        return sendRefusal(reply, "quote_changed", { runId })
      }
      return refuseOutcome(reply, outcome, { kind: "run_start", runId })
    }
    // Any other outcome may hide a run the tab started (decided 2026-12-12): no answer in time (its pending entry
    // taken back or not), an answer lost, or one this server could not pass on. The run keeps its debit and stays as
    // it is, the panel's to report, until a report ends it, a stop does (the tab no longer holding it: interrupted),
    // a reloaded tab names another run as the one it holds, or the session ends. Its refusal says to read it first.
    return refuseOutcome(reply, outcome, { kind: "run_start", runId })
  }

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/runs",
    { preHandler: [onlyTheMcpHop], config: perUser("runs", 120) },
    editorAgentHandler("Failed to quote or start the Edit with AI run", async (req: SessionRequest, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const body = bodyOf(startOrQuote, req, reply)
      if (!body) return reply
      const record = await ownSession(req, reply, agent, { live: true })
      if (!record) return reply
      const kind = body.action === "quote" ? "run_quote" : "run_start"
      if (!(await mayRun(reply, agent, record, kind))) return reply
      const plan = normalizedPlan(body.plan)
      const video = body.video ?? null
      let quote: RunQuote | null = null
      if (body.action === "start") {
        // Cheap refusals first: none of them may use up the quote or count against the allowance.
        // (The start itself checks the quote again, in the step that uses it.)
        quote = await runs().quoteOf(record.sessionId, body.quoteId)
        if (!quote) return sendRefusal(reply, "quote_expired", { quoteId: body.quoteId })
        if (quote.planHash !== planHash(plan, video)) return sendRefusal(reply, "quote_mismatch", { quoteId: body.quoteId })
        // A part this server could not price would run unbound: such a run is not started by an agent.
        if (!serverPriced(quote)) return sendRefusal(reply, "quote_expired", { quoteId: body.quoteId })
        if (quote.unpriced.length > 0) return sendRefusal(reply, "run_unpriced", { quoteId: body.quoteId, parts: quote.unpriced })
        if (!(await store().liveStream(record.sessionId))) {
          return sendRefusal(reply, "tab_not_connected", { rejoinableUntil: (record.lastSeenAt ?? record.pairedAt ?? Date.now()) + AWAY_END_S * 1000 })
        }
      }
      // Counted last, so a call refused above costs the session none of its allowance.
      const counted = await store().countPerMinute("runs", record.sessionId, RUNS_PER_MINUTE)
      if (!counted.ok) return sendRefusal(reply, "runs_rate_limited", { retryAfterSeconds: counted.retryAfterSeconds })
      // What ended runs did not use is back in the limit before this quote or start is measured against it.
      await settleEndedRuns(runs(), runCharge, record.userId, record.sessionId)

      if (body.action === "quote" || !quote) {
        const outcome = await relay().send(record, "run_quote", runCommandArgs.quote(plan, video), { budgetMs: COMMAND_BUDGET_MS.run_quote })
        if (outcome.status !== "answered" || !outcome.reply.ok) return refuseOutcome(reply, outcome, { kind: "run_quote" })
        const quote = await keepQuote(record.sessionId, plan, video, outcome.reply.result)
        if (quote === null) return sendRefusal(reply, "editor_error", { editorMessage: "The editor tab answered with a quote this server cannot read." })
        if (quote === "ended") return sendEndedOf(reply, store(), record.sessionId)
        return send(reply, await quoteAnswer(record, quote, agent))
      }

      const runId = newRunId()
      const started = await runs().start(record.sessionId, {
        quoteId: body.quoteId,
        planHash: planHash(plan, video),
        meta: { runId, quote, by: { sessionId: record.sessionId, userId: record.userId, appId: record.appId, clientName: record.clientName }, createdAt: Date.now() },
      })
      if ("refused" in started) {
        if (started.refused === "run_busy") return sendRefusal(reply, "run_busy", { runId: started.runId })
        if (started.refused === "export_busy") return sendRefusal(reply, "export_busy", { exportId: started.exportId })
        if (started.refused === "session_ended") return sendEndedOf(reply, store(), record.sessionId)
        if (started.refused === "session_not_found") return sendRefusal(reply, "session_not_found")
        return sendRefusal(reply, started.refused, { quoteId: body.quoteId })
      }
      // From here the run exists, maybe with its debit: nothing is read before the tab is told (the limit is the start's own).
      let outcome: RelayOutcome
      try {
        outcome = await relay().send(record, "run_start", runCommandArgs.start(runId, quote, started.state === "awaiting_person", started.limit), {
          budgetMs: COMMAND_BUDGET_MS.run_start,
        })
      } catch (err) {
        // Nothing was sent (the relay throws only before it publishes): the run did not start, nothing it debited
        // stays, and its quote may start again.
        const undone = await runs()
          .abort(record.sessionId, runId, "store_unavailable", quote)
          .then(
            () => true,
            () => false,
          )
        if (undone) throw err
        // The store did not undo it either: the run may still hold its debit and the tab, so the agent is told its id.
        return madeRunUnreachable(req, reply, err, runId)
      }
      const progress = { settled: false }
      try {
        return await startInTab(reply, agent, record, { runId, quote, plan, video, started }, outcome, progress)
      } catch (err) {
        // Only while the run may still hold its debit and the tab is the agent told it was made.
        if (err instanceof EditorAgentStoreError && !progress.settled) return madeRunUnreachable(req, reply, err, runId)
        throw err
      }
    }),
  )

  app.get<{ Params: { sid: string; rid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/runs/:rid",
    { preHandler: [onlyTheMcpHop], config: perUser("run-read", 600) },
    editorAgentHandler("Failed to read the Edit with AI run", async (req: RunRequest, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const query = readQuery.safeParse(req.query ?? {})
      if (!query.success) return sendRefusal(reply, "validation_error", { issue: "feedAfter: a whole number of 0 or more" })
      // An ended session's runs stay readable (only read) for the hour the ended session is kept.
      const record = await ownSession(req, reply, agent, { live: false })
      if (!record) return reply
      const ended = record.state === "ended"
      const rid = req.params.rid
      let run = RUN_ID_PATTERN.test(rid) ? await runs().runOf(record.sessionId, rid, { afterEnd: ended }) : null
      if (!run) return sendRefusal(reply, "run_not_found", { runId: rid })
      const live = record.state === "paired" ? await store().liveStream(record.sessionId) : null
      const tab = ended ? "ended" : record.state === "waiting" ? "waiting_for_tab" : live ? "connected" : "tab_away"
      // What the run really charged, read once: from the holds this server bound to it, never job ids the panel names.
      const read = run.settled ? null : await runCharge(record.userId, record.sessionId, rid).catch(() => null)
      // An ended run whose charge has all settled gives back what it did not use (once), before it is shown.
      if (!ended && read?.settled && isEndState(run.state)) {
        const settled = await settleEndedRun(runs(), runCharge, record.userId, record.sessionId, rid, { run, charge: read })
        if (settled && "state" in settled && (settled.state === "given_back" || settled.state === "kept")) run = (await runs().runOf(record.sessionId, rid)) ?? run
      }
      const charged: RunCharge | null = run.settled ? { credits: run.settled.charged, settled: true } : read ? { credits: read.credits, settled: read.settled } : null
      // What the panel reported of the run reaches the app only as the read allowlist passes it.
      return send(reply, tabFieldsForApp(runView(run, tab, charged, query.data.feedAfter ?? 0)))
    }),
  )

  app.post<{ Params: { sid: string; rid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/runs/:rid/answer",
    { preHandler: [onlyTheMcpHop], config: perUser("run-answer", 60) },
    editorAgentHandler("Failed to answer the Edit with AI run", async (req: RunRequest, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const body = bodyOf(answerBody, req, reply)
      if (!body) return reply
      const record = await ownSession(req, reply, agent, { live: true })
      if (!record) return reply
      if (!(await mayRun(reply, agent, record, "run_answer"))) return reply
      const rid = req.params.rid
      if (!RUN_ID_PATTERN.test(rid)) return sendRefusal(reply, "run_not_found", { runId: rid })
      const yes = body.answer === "yes"
      // First, or not at all: a yes that adds credits is debited against the person's limit in the same step.
      const answered = await runs().answer(record.sessionId, rid, yes)
      if ("refused" in answered) {
        if (answered.refused === "session_ended") return sendEndedOf(reply, store(), record.sessionId)
        if (answered.refused === "already_answered") return sendRefusal(reply, "already_answered", { runId: rid, by: answered.by })
        return sendRefusal(reply, answered.refused, { runId: rid })
      }
      let outcome: RelayOutcome
      try {
        outcome = await relay().send(record, "run_answer", runCommandArgs.answer(rid, answered.questionId, yes), { budgetMs: COMMAND_BUDGET_MS.run_answer })
      } catch (err) {
        // Nothing was sent (the relay throws only before it publishes): the answer did not count.
        await runs()
          .unanswer(record.sessionId, rid, answered.questionId, null)
          .catch(() => 0)
        throw err
      }
      if (outcome.status === "answered" && outcome.reply.ok) return send(reply, { runId: rid, questionId: answered.questionId, answer: body.answer })
      const refused = tabRefusalOf(outcome)
      // A question answered first is credited back only when the tab names the person (decided 2026-12-12): the
      // agent's own answer counted, and one the tab does not name may be the agent's, so either keeps its debit.
      const by = refused?.code === "already_answered" ? refused.details?.by : null
      if (neverReachedTab(outcome) || (refused && (refused.code !== "already_answered" || by === "person"))) {
        // The answer did not count: it never reached a tab, or the tab says the person answered first or the question is gone.
        await runs().unanswer(record.sessionId, rid, answered.questionId, by === "person" ? "person" : null)
        if (refused?.code === "run_not_found") await runs().interrupt(record.sessionId, rid)
      }
      // Any other outcome (no answer in time, an answer lost or too large to pass on) may hide an answer the tab took
      // (decided 2026-12-12): it stays the agent's, with what its yes debited, and is not sent again.
      return refuseOutcome(reply, outcome, { kind: "run_answer", runId: rid })
    }),
  )

  app.post<{ Params: { sid: string; rid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/runs/:rid/stop",
    { preHandler: [onlyTheMcpHop], config: perUser("run-stop", 60) },
    editorAgentHandler("Failed to stop the Edit with AI run", async (req: RunRequest, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      if (!bodyOf(stopBody, req, reply)) return reply
      const record = await ownSession(req, reply, agent, { live: true })
      if (!record) return reply
      if (!(await mayRun(reply, agent, record, "run_stop"))) return reply
      const rid = req.params.rid
      const run = RUN_ID_PATTERN.test(rid) ? await runs().runOf(record.sessionId, rid) : null
      if (!run) return sendRefusal(reply, "run_not_found", { runId: rid })
      // A run that ended is stopped already: stopping it again changes nothing.
      if (isEndState(run.state)) return send(reply, { runId: rid, state: run.state })
      if (run.state === "awaiting_person") {
        // The panel has not started it (it waits for the person's Allow): it ends on the server at once, so it no
        // longer holds the tab, credited back what the store recorded for it (nothing, for a run that waits).
        const stopped = await runs().stopWaiting(record.sessionId, rid)
        if (stopped === "session_ended") return sendEndedOf(reply, store(), record.sessionId)
        if (stopped === "session_not_found") return sendRefusal(reply, "session_not_found")
        if (stopped === "run_not_found") return sendRefusal(reply, "run_not_found", { runId: rid })
        if (stopped === "stopped") {
          // The tab is told too, to close the question it shows the person; whatever it answers, the run has ended.
          await relay()
            .send(record, "run_stop", runCommandArgs.stop(rid), { budgetMs: COMMAND_BUDGET_MS.run_stop })
            .catch(() => null)
          return send(reply, { runId: rid, state: "stopped" })
        }
        // It ended another way meanwhile (the person declined it, a reload interrupted it): that end is the answer.
        if (isEndState(stopped.kept)) return send(reply, { runId: rid, state: stopped.kept })
        // The person allowed it meanwhile: it is starting, and is stopped in the tab as any run that started.
      }
      const outcome = await relay().send(record, "run_stop", runCommandArgs.stop(rid), { budgetMs: COMMAND_BUDGET_MS.run_stop })
      if (outcome.status === "answered" && outcome.reply.ok) return send(reply, { runId: rid, state: "stopping" })
      if (outcome.status === "answered" && !outcome.reply.ok && "error" in outcome.reply && outcome.reply.error.code === "run_not_found") {
        // The tab no longer holds the run (its page was reloaded): it ended there, unless it had ended otherwise first.
        const done = await runs().interrupt(record.sessionId, rid)
        if (done === "session_ended") return sendEndedOf(reply, store(), record.sessionId)
        if (done === "session_not_found") return sendRefusal(reply, "session_not_found")
        if (done === "run_not_found") return sendRefusal(reply, "run_not_found", { runId: rid })
        return send(reply, { runId: rid, state: done === "interrupted" ? "interrupted" : done.kept })
      }
      return refuseOutcome(reply, outcome, { kind: "run_stop", runId: rid })
    }),
  )
}

/**
 * The tab's own refusal of a run command, in its words: it did not carry the
 * command out. Null for anything else — a result, a refusal the relay made, or
 * one this server put in place of the tab's answer (an answer too large to pass
 * on, which may have been a result).
 */
function tabRefusalOf(outcome: RelayOutcome): { code: string; details?: Record<string, unknown> } | null {
  if (outcome.status !== "answered" || outcome.reply.ok || !("error" in outcome.reply)) return null
  return outcome.reply.error
}

/** The session ended while the call was made: said with why, as every route of the agent's side says it. */
async function sendEndedOf(reply: FastifyReply, store: SessionStore, sessionId: string) {
  const ended = await store.load(sessionId)
  return sendRefusal(reply, "session_ended", { reason: ended?.endedReason ?? "ended", by: ended?.endedBy ?? "system" })
}
