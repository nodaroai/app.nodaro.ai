/**
 * Editor sessions over MCP, Edit with AI runs: an agent asks the editor's own
 * Edit with AI for a run on a video in the person's open project, by a plan of
 * the panel's abilities (never free words), follows it, answers its question
 * and stops it. The run is the panel's, in the person's browser: each paid part
 * is one of the person's own jobs, charged by its own route, and the person
 * sees it play out, can stop it and can undo it.
 *
 * Only where the deployment turns runs on (`EDITOR_AGENT_FEATURES` lists
 * `runs`): elsewhere none of the four exists, and every other tool reads as it
 * did before. Reading a run needs `editor:read`; quoting, starting, answering
 * and stopping need `editor:write` as well (`EDITOR_EDIT_GATE`). The server
 * checks the grant, the session and the tab again on every call.
 *
 * A start names the quote it accepts and sends the plan and video that quote
 * was made for: the server binds a quote to them and uses it once, so an agent
 * never starts a run at a price it was not quoted. Credits are spent only
 * within the spending limit the person allows for the session in the editor's
 * panel; a start above what is left waits for the person (`awaiting_person`).
 *
 * No argument is an address: the video is the editor's media id, and the
 * plan's texts are held by the server to the rule of every text an agent sends
 * to be shown. Every credit figure an answer states goes through the amounts
 * funnel (`lib/mcp/amounts.ts`); the person's balance only as the server gives
 * it: to a grant holding `credits:read`, never to any other (its quote carries
 * no `balance`, and nothing here promises one: a run the balance cannot cover
 * is refused as its jobs start, with their usual answer).
 */
import { z } from "zod"
import { editorAgentFeatureOn } from "../../config.js"
import { amountsNote, statedAmountFields, unitFields } from "../amounts.js"
import { passesGate } from "../tool-schemas.js"
import {
  EDITOR_ID_PATTERN,
  QUOTE_ID_PATTERN,
  QUOTE_TTL_S,
  RUN_COUNTS,
  RUN_ID_PATTERN,
  RUN_LAYOUTS,
  RUN_LOOKS,
  RUN_MUSIC_STYLE_MAX,
  RUN_PICTURE_INSTRUCTION_MAX,
  RUN_PICTURE_WHAT_MAX,
  RUN_STEPS,
  RUN_TITLE_LOOKS,
  RUNS_PER_MINUTE,
} from "../editor-session-limits.js"
import type { RegisterOpts } from "./verbs-image.js"
import { EDITOR_EDIT_GATE, EDITOR_READ_GATE, agentShape, callEditor, jsonResult, refusalResult, runsUrl, toolRefusal, type EditorRefusal, type EditorToolResult } from "./editor-call.js"
import { editorSessionArgs } from "./_editor-args.js"

/** A string held to `pattern` when the tool is called (not listed as a schema pattern: the description says what is taken). */
const matching = (pattern: RegExp, what: string) => z.string().refine((value) => pattern.test(value), what)
const runIdArg = matching(RUN_ID_PATTERN, "a run_id as editor_run_ai_edit answered it").describe("The run_id the start answered.")
const count = ([min, max]: readonly [number, number]) => z.number().int().min(min).max(max)
/** A text of the plan; the server holds it to the rule of every text an agent sends to be shown (printable, no web address). */
const planText = (max: number) => z.string().min(1).max(max)

/** The plan: the panel's abilities by id, and the few settings each takes, in the tools' spelling. */
const PLAN = z
  .object({
    steps: z.array(z.enum(RUN_STEPS)).min(1).max(RUN_STEPS.length),
    music_style: planText(RUN_MUSIC_STYLE_MAX).optional(),
    look: z.enum(RUN_LOOKS).optional(),
    picture: z.object({ instruction: planText(RUN_PICTURE_INSTRUCTION_MAX), what: planText(RUN_PICTURE_WHAT_MAX).optional() }).strict().optional(),
    picture_shots: count(RUN_COUNTS.pictureShots).optional(),
    clips: count(RUN_COUNTS.clips).optional(),
    layout: z.enum(RUN_LAYOUTS).optional(),
    broll_count: count(RUN_COUNTS.brollCount).optional(),
    title_count: count(RUN_COUNTS.titleCount).optional(),
    title_look: z.enum(RUN_TITLE_LOOKS).optional(),
  })
  .strict()
type Plan = z.infer<typeof PLAN>

/**
 * Every argument name the route spells otherwise: the tools' snake_case to the
 * route's camelCase. Read both ways: a plan is sent in the route's names, and a
 * validation issue the route finds in it is said in the agent's.
 */
const ROUTE_NAMES: Readonly<Record<string, string>> = {
  music_style: "musicStyle",
  picture_shots: "pictureShots",
  broll_count: "brollCount",
  title_count: "titleCount",
  title_look: "titleLook",
  quote_id: "quoteId",
  feed_after: "feedAfter",
}
const TOOL_NAMES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(ROUTE_NAMES).map(([tool, route]) => [route, tool]))
const ROUTE_NAME_WORD = new RegExp(`\\b(${Object.keys(TOOL_NAMES).join("|")})\\b`, "g")

/** The plan in the route's names, with only what the agent gave: the quote and its start must send the same plan. */
const routePlan = (plan: Plan): Record<string, unknown> =>
  Object.fromEntries(Object.entries(plan).flatMap(([key, value]) => (value === undefined ? [] : [[ROUTE_NAMES[key] ?? key, value]])))

type Body = Record<string, unknown>
const objectOf = (value: unknown): Body | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Body) : null)

/** Each part's figure through the funnel. */
const statedParts = (parts: unknown): unknown => (Array.isArray(parts) ? parts.map((part) => (objectOf(part) ? statedAmountFields(part as Body, ["credits"]) : part)) : parts)

/**
 * A quote's figures through the funnel: its parts, its total, what is left of
 * the person's limit, and the person's balance only where the server gave it
 * (a grant holding `credits:read`).
 */
function statedQuote(quote: Body): Body {
  const limit = objectOf(quote.limit)
  const balance = objectOf(quote.balance)
  return {
    ...statedAmountFields(quote, ["total"]),
    ...("parts" in quote ? { parts: statedParts(quote.parts) } : {}),
    ...(limit ? { limit: statedAmountFields(limit, ["left"]) } : {}),
    ...(balance ? { balance: statedAmountFields(balance, ["available"]) } : {}),
  }
}

/** A run's figures through the funnel: its parts, what it was quoted, what a yes to its question adds, what it charged. */
function statedRun(run: Body): Body {
  const question = objectOf(run.question)
  const charged = objectOf(run.charged)
  return {
    ...statedAmountFields(run, ["quoted"]),
    ...("parts" in run ? { parts: statedParts(run.parts) } : {}),
    ...(question ? { question: statedAmountFields(question, ["extraCredits"]) } : {}),
    ...(charged ? { charged: statedAmountFields(charged, ["credits"]) } : {}),
  }
}

/**
 * A refusal as the agent reads it: the server's own words, except that a
 * validation issue names the argument it is about as the agent wrote it
 * (`plan.music_style`, not the route's `musicStyle`), and that the new quote a
 * `quote_changed` carries reads as a quote this tool answers (its `quote_id`,
 * its figures through the funnel, its times as dates).
 */
function shownRefusal(refusal: EditorRefusal): EditorRefusal {
  const details = objectOf(refusal.details)
  const issue = details?.issue
  if (refusal.code === "validation_error" && typeof issue === "string") {
    const said = (words: string) => words.replace(ROUTE_NAME_WORD, (name) => TOOL_NAMES[name] ?? name)
    return { ...refusal, message: said(refusal.message), details: { ...details, issue: said(issue) } }
  }
  const quote = objectOf(details?.quote)
  if (refusal.code === "quote_changed" && details && quote) return { ...refusal, details: { ...details, quote: { ...(agentShape(statedQuote(quote)) as Body), ...unitFields() } } }
  return refusal
}

const QUOTE_MINUTES = Math.round(QUOTE_TTL_S / 60)
/** What the person must do, where only they can. */
const ASK_THE_PERSON = "only the person can allow it, in the editor's Edit with AI panel: tell them"

/** What to do with a quote: show it, and start it only once the person accepted it. */
function quoteNext(quote: Body): string {
  const balance = objectOf(quote.balance)
  return (
    "Show the person what the run will do and cannot do, its parts and its total. Only once they accept it, start it: " +
    `editor_run_ai_edit with the same plan and video, confirm: true and this quote_id, within ${QUOTE_MINUTES} minutes.` +
    (quote.estimate === true ? " A part marked estimate is priced by use: it may settle above or below its figure." : "") +
    (quote.withinLimit === false ? ` It is above what is left of the person's spending limit for this session, so it will wait for them (awaiting_person): ${ASK_THE_PERSON}.` : "") +
    (balance?.sufficient === false ? " The person's balance does not cover it: tell them before starting it." : "")
  )
}

const FOLLOW = "Follow it with editor_get_run every few seconds until it reads an end (done, stopped, failed, declined or interrupted); ask the person to keep the editor tab in front."

/** A confirm without the quote it accepts, or a quote id without a confirm: refused before anything is sent. */
const notBound = (issue: string, message: string) =>
  toolRefusal(
    400,
    "validation_error",
    `The request is not valid: ${issue}. ${message} Nothing was quoted or started.`,
    "Ask for a quote without confirm and quote_id, show the person its parts and total, then start it with the same plan and video, confirm: true and its quote_id.",
    { issue },
  )

export function registerEditorRunTools({ server, session, fastify }: RegisterOpts): void {
  // Only where the deployment turned runs on (EDITOR_AGENT_FEATURES): elsewhere none of the four exists.
  if (!editorAgentFeatureOn("runs") || !passesGate(session, EDITOR_READ_GATE)) return

  server.registerTool(
    "editor_get_run",
    {
      title: "Editor: Get Run",
      description:
        "Follow an Edit with AI run of this session. Free; it answers while the tab is busy or away, and for an hour after the session ended. " +
        `state: awaiting_person (${ASK_THE_PERSON}), starting, reading, listening, working, awaiting_answer (answer its question with editor_answer_run), ` +
        "then its end: done, stopped, failed, declined or interrupted (reason says why). " +
        "Also each step's state and words, feed (the run's log; pass the last seq as feed_after for newer lines only), made, batches (its undo steps), " +
        `and charged: what its jobs charged so far (settled: false while one is open).${amountsNote()}`,
      inputSchema: {
        ...editorSessionArgs,
        run_id: runIdArg,
        feed_after: z.number().int().min(0).optional().describe("Only log lines after this seq."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const query = args.feed_after !== undefined ? `?feedAfter=${args.feed_after}` : ""
      const out = await callEditor(fastify, session, { kind: "read", method: "GET", url: `${runsUrl(args.session_id)}/${args.run_id}${query}` })
      if (!out.ok) return refusalResult(shownRefusal(out.refusal))
      return jsonResult({ ...(agentShape(statedRun(out.body)) as Body), ...unitFields() })
    },
  )

  if (!passesGate(session, EDITOR_EDIT_GATE)) return

  server.registerTool(
    "editor_run_ai_edit",
    {
      title: "Editor: Run Edit with AI",
      description:
        "Run the editor's own Edit with AI on a video of the session's project, by plan, at the prices the person's panel shows. Two calls. " +
        "1) Without confirm: the quote, free: what the run will do (will_do), what it cannot do and why, each paid part and the total; " +
        "what a run costs is in its quote (estimate: true marks a part priced by use, which may settle above or below). Show it to the person. " +
        `2) Only once they accept it: the same plan and video with confirm: true and its quote_id (used once, within ${QUOTE_MINUTES} minutes). ` +
        "quote_changed: the price went up; show them the new quote in details.quote. " +
        "Credits are spent only within the spending limit the person allows for this session in the editor: a start above what is left reads " +
        `awaiting_person, and ${ASK_THE_PERSON}. Then follow it with editor_get_run. ` +
        "outcome_unknown or tab_not_responding on a start: read the run first (editor_get_run; get_editor_session's run names it) and never start again until it reads an end. " +
        `At most ${RUNS_PER_MINUTE} quotes and starts a minute.${amountsNote()}`,
      inputSchema: {
        ...editorSessionArgs,
        video: matching(EDITOR_ID_PATTERN, "a media id in the editor").optional().describe("The video's media_id from editor_get_timeline. Default: the video chosen in the panel."),
        plan: PLAN.describe(
          "steps run in this order. Each setting only with its step: music_style (music: how it sounds), look (color), " +
            "picture (picture, required: instruction, what to change; what, the thing it touches), picture_shots (picture: shots in a row), " +
            "clips, layout (side keeps the wide frame), broll_count (broll), title_count and title_look (titles).",
        ),
        confirm: z.boolean().optional().describe("true with quote_id: start that quote's run, only once the person accepted it."),
        quote_id: matching(QUOTE_ID_PATTERN, "a quote_id as the quote answered it").optional().describe("The quote the person accepted."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const start = args.confirm === true
      if (start && args.quote_id === undefined) return notBound("quote_id: required with confirm: true", "A run starts only from the quote the person accepted.")
      if (!start && args.quote_id !== undefined) return notBound("confirm: true is required with quote_id", "A quote_id is sent only to start its run.")
      const body = {
        ...(start ? { action: "start", quoteId: args.quote_id } : { action: "quote" }),
        plan: routePlan(args.plan),
        ...(args.video !== undefined ? { video: args.video } : {}),
      }
      // A quote is free and is simply asked again; a start that may have happened is read first.
      const out = await callEditor(fastify, session, { kind: start ? "run" : "read", method: "POST", url: runsUrl(args.session_id), payload: body })
      if (!out.ok) return refusalResult(shownRefusal(out.refusal))
      if (!start) return jsonResult({ ...(agentShape(statedQuote(out.body)) as Body), ...unitFields(), next: quoteNext(out.body) })
      const limit = objectOf(out.body.limit)
      const waiting = out.body.state === "awaiting_person"
      return jsonResult({
        ...(agentShape({ ...out.body, ...(limit ? { limit: statedAmountFields(limit, ["left"]) } : {}) }) as Body),
        ...unitFields(),
        next: waiting ? `The run waits for the person to allow a spending limit that covers it: ${ASK_THE_PERSON}. ${FOLLOW}` : FOLLOW,
      })
    },
  )

  server.registerTool(
    "editor_answer_run",
    {
      title: "Editor: Answer Run",
      description:
        "Answer an Edit with AI run's question (editor_get_run's question, while state is awaiting_answer): yes or no. " +
        "The first answer counts, the person's in the editor or yours (already_answered). " +
        "A yes that adds credits must fit the spending limit the person allowed: needs_person means only the person can answer it, in the editor's Edit with AI panel: tell them. " +
        "outcome_unknown or tab_not_responding: read the run first, and never send the answer again.",
      inputSchema: {
        ...editorSessionArgs,
        run_id: runIdArg,
        answer: z.enum(["yes", "no"]),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, { kind: "run", method: "POST", url: `${runsUrl(args.session_id)}/${args.run_id}/answer`, payload: { answer: args.answer } })
      if (!out.ok) return refusalResult(shownRefusal(out.refusal))
      return jsonResult(agentShape(out.body))
    },
  )

  server.registerTool(
    "editor_stop_run",
    {
      title: "Editor: Stop Run",
      description:
        "Stop an Edit with AI run of this session, as the panel's Stop does: state stopping, then editor_get_run reads stopped with what it charged; " +
        "a run waiting for the person ends stopped at once. What it already changed stays (the person can undo it in the panel). " +
        "outcome_unknown or tab_not_responding: read the run first.",
      inputSchema: {
        ...editorSessionArgs,
        run_id: runIdArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, { kind: "run", method: "POST", url: `${runsUrl(args.session_id)}/${args.run_id}/stop`, payload: {} })
      if (!out.ok) return refusalResult(shownRefusal(out.refusal))
      return jsonResult(agentShape(out.body))
    },
  )
}
