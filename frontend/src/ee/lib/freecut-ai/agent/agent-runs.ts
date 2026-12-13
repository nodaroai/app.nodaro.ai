/**
 * An agent's Edit with AI runs, as the four run commands the tab carries out
 * (where the server offers them; the panel lists them only once its run
 * controls are registered on the page's run port, `run-port.ts`):
 *
 * - `run_quote { plan, video }`: the quote of that run, priced by the server
 *   from what each part needs (`run-quote.ts`). Free: nothing starts.
 * - `run_start { runId, quote, awaitingPerson, limit }`: the panel works the
 *   quote out again and refuses a changed one (`quote_changed`, with the new
 *   quote); then either starts at once (already debited), or asks the person
 *   to allow a spending limit that covers it first (`awaitingPerson`). It
 *   answers at once in both cases: the run goes on outside the command.
 * - `run_answer { runId, questionId, answer }`: answers the run's question,
 *   unless someone answered first.
 * - `run_stop { runId }`: stops it at its next safe point, or closes what
 *   the panel shows the person for a run still waiting for them.
 *
 * Each command is checked again here (ids by pattern, the plan by the panel's
 * own rules) before the panel is asked. The panel answers with the codes the
 * server takes from a tab; with no controls registered, or where the server
 * said agent runs are off, every one is `run_unavailable_here`.
 */
import { EDIT_STEPS } from "../edit-plan"
import { fail, isRecord, ok, text, type CommandContext, type Deadline, type Outcome } from "./command-kit"
import type { RunAnswer, RunControls, ServerQuote } from "./run-port"
import { readRunPlan } from "./run-plan"

/** The run commands, as the panel lists them once it can carry them out. */
export const RUN_COMMAND_KINDS: readonly string[] = ["run_quote", "run_start", "run_answer", "run_stop"]
/** The run commands that change something: an edit grant is needed. */
export const RUN_EDIT_KINDS: ReadonlySet<string> = new Set(["run_start", "run_answer", "run_stop"])

const RUN_ID = /^run_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const QUOTE_ID = /^q_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const QUESTION_ID = /^[A-Za-z0-9_-]{1,64}$/
const EDITOR_ID = /^[A-Za-z0-9_-]{1,128}$/
const STEPS: ReadonlySet<string> = new Set(EDIT_STEPS)

const invalid = (what: string) => fail("invalid_command", `The run command came without ${what}. Nothing was done.`)
const count = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0

/** The panel's controls, unless there are none or the server said agent runs are off. */
function controlsOf(ctx: CommandContext): RunControls | null {
  const port = ctx.runs
  if (!port || port.offered() === "off") return null
  // A run command comes only from a server that offers runs.
  if (port.offered() === "unknown") port.setOffered("on")
  return port.controls()
}

const unavailable = () => fail("run_unavailable_here", "The Edit with AI panel in the editor tab takes no agent runs now. Nothing was done.")

function outcomeOf<T>(answer: RunAnswer<T>, result: Readonly<Record<string, unknown>>): Outcome {
  return answer.ok ? ok(result) : fail(answer.code, answer.message, answer.details)
}

/** `work`, or `editor_not_answering` once the command's time runs out. */
async function within<T>(work: Promise<T>, deadline: Deadline, ctx: CommandContext): Promise<T | "late"> {
  let timer: unknown = null
  const late = new Promise<"late">((resolve) => (timer = ctx.clock.setTimeout(() => resolve("late"), deadline.editorTimeout())))
  try {
    return await Promise.race([work, late])
  } finally {
    ctx.clock.clearTimeout(timer)
  }
}

async function runQuote(args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const controls = controlsOf(ctx)
  if (!controls) return unavailable()
  const plan = readRunPlan(args.plan)
  if (!plan) return invalid("a plan the panel can run")
  const video = args.video === null || args.video === undefined ? null : typeof args.video === "string" && EDITOR_ID.test(args.video) ? args.video : undefined
  if (video === undefined) return invalid("a video named by its media id")
  const answer = await within(controls.quote(plan, video), deadline, ctx)
  if (answer === "late") return fail("editor_not_answering", "The editor did not answer in time.")
  return answer.ok ? ok(answer.value as unknown as Record<string, unknown>) : fail(answer.code, answer.message, answer.details)
}

/** The quote a start names, as the server priced it; null when it is not one. */
function readQuote(value: unknown): ServerQuote | null {
  if (!isRecord(value)) return null
  const plan = readRunPlan(value.plan)
  const quoteId = text(value.quoteId)
  if (!plan || !quoteId || !QUOTE_ID.test(quoteId) || !count(value.total) || typeof value.estimate !== "boolean") return null
  if (!Array.isArray(value.parts) || !Array.isArray(value.willDo)) return null
  const parts = value.parts.filter(isRecord)
  if (parts.length !== value.parts.length || !parts.every((p) => typeof p.part === "string" && count(p.credits) && typeof p.estimate === "boolean")) return null
  const willDo = value.willDo.filter(isRecord)
  if (willDo.length !== value.willDo.length || !willDo.every((w) => typeof w.step === "string" && STEPS.has(w.step))) return null
  const cannotList = Array.isArray(value.cannot) ? value.cannot : []
  const cannot = cannotList.filter(isRecord)
  if (cannot.length !== cannotList.length || !cannot.every((c) => typeof c.step === "string" && STEPS.has(c.step) && typeof c.why === "string")) return null
  const alreadyDone = Array.isArray(value.alreadyDone) ? value.alreadyDone : []
  if (!alreadyDone.every((step) => typeof step === "string" && STEPS.has(step))) return null
  const video = isRecord(value.video) && typeof value.video.mediaId === "string" && typeof value.video.name === "string" && count(value.video.seconds)
    ? { mediaId: value.video.mediaId, name: value.video.name, seconds: value.video.seconds }
    : null
  return {
    quoteId,
    plan,
    asked: typeof value.asked === "string" ? value.asked : null,
    video,
    parts: parts.map((p) => ({ part: p.part as string, credits: p.credits as number, estimate: p.estimate as boolean, price: p.price })),
    willDo: willDo.map((w) => ({ step: w.step as string })),
    cannot: cannot.map((c) => ({ step: c.step as string, why: c.why as string })),
    alreadyDone: alreadyDone as string[],
    total: value.total,
    estimate: value.estimate,
  }
}

async function runStart(args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const controls = controlsOf(ctx)
  if (!controls) return unavailable()
  const runId = text(args.runId)
  if (!runId || !RUN_ID.test(runId)) return invalid("its run id")
  const quote = readQuote(args.quote)
  if (!quote) return invalid("a quote the panel can read")
  const limit = isRecord(args.limit) ? args.limit : null
  if (typeof args.awaitingPerson !== "boolean" || !limit || typeof limit.set !== "boolean" || !count(limit.credits) || !count(limit.spent) || !count(limit.left)) {
    return invalid("the person's limit")
  }
  const answer = await within(
    controls.start({ runId, quote, awaitingPerson: args.awaitingPerson, limit: { set: limit.set, credits: limit.credits, spent: limit.spent, left: limit.left } }),
    deadline,
    ctx,
  )
  if (answer === "late") return fail("editor_not_answering", "The editor did not answer in time.")
  return outcomeOf(answer, { runId, state: answer.ok ? answer.value.state : "" })
}

async function runAnswer(args: Readonly<Record<string, unknown>>, ctx: CommandContext): Promise<Outcome> {
  const controls = controlsOf(ctx)
  if (!controls) return unavailable()
  const runId = text(args.runId)
  const questionId = text(args.questionId)
  if (!runId || !RUN_ID.test(runId) || !questionId || !QUESTION_ID.test(questionId) || (args.answer !== "yes" && args.answer !== "no")) return invalid("its run, question and answer")
  return outcomeOf(controls.answer(runId, questionId, args.answer === "yes"), { runId, questionId, answer: args.answer })
}

async function runStop(args: Readonly<Record<string, unknown>>, ctx: CommandContext): Promise<Outcome> {
  const controls = controlsOf(ctx)
  if (!controls) return unavailable()
  const runId = text(args.runId)
  if (!runId || !RUN_ID.test(runId)) return invalid("its run id")
  return outcomeOf(controls.stop(runId), { runId })
}

export const RUN_HANDLERS: Readonly<Record<string, (args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline) => Promise<Outcome>>> = {
  run_quote: runQuote,
  run_start: runStart,
  run_answer: runAnswer,
  run_stop: runStop,
}
