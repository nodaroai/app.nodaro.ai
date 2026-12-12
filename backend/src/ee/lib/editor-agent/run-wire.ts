/**
 * What agent-started Edit with AI runs carry between the server and the
 * editor tab: the quote the tab answers `run_quote` with, the report the panel
 * posts of a run, the args of each run command, and the views of a quote and
 * of a run the agent is answered.
 *
 * Everything the tab sends is checked here to the shape the panel writes:
 * steps and agents from the editor's own lists, ids by pattern, credits as
 * whole numbers, every list and text bounded. The tab's texts (a step's
 * words, the run's log lines in English, the question) reach the agent only,
 * never the person, and are passed on as data.
 */
import { z } from "zod"
import { BUILTIN_AGENT_IDS } from "./builtin-agent-names.js"
import { RUN_FEED_MAX, RUN_JOB_IDS_MAX, RUN_LIMIT_MAX } from "./keys.js"
import { EDIT_STEPS, LOOKS, type RunPlan } from "./run-plan.js"
import { priceQuoteParts, tabQuotePart, type RunPricing } from "./run-pricing.js"
import { REPORTED_STATES, type LimitState, type RunQuote, type RunRecord, type TabQuote } from "./run-store.js"
import { EDITOR_ID_PATTERN } from "./show.js"

const step = z.enum(EDIT_STEPS)
const agent = z.enum(BUILTIN_AGENT_IDS)
const credits = z.number().int().min(0).max(RUN_LIMIT_MAX)
/** A reason the panel gives in a word: why a step cannot run (`editor_update`, `no_second_camera`), why a run failed. */
const code = z.string().regex(/^[a-z][a-z0-9_.-]{0,79}$/)
/** A line the panel wrote for the agent (in English), shown to nobody. */
const line = (max: number) => z.string().max(max)
const QUESTION_ID = /^[A-Za-z0-9_-]{1,64}$/
/** A batch the run made: the panel's own (`p_`) or an agent's (`b_`). */
const BATCH = /^[bp]_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * What the tab answers a `run_quote` with (its `result`): the video it priced
 * on, what the run will do (each step and the agent that does it), what it
 * cannot do and why, what was done already and is not done again, and each
 * paid part with what that part needs (`run-pricing.ts` `tabQuotePart`): a
 * part's code, and its credit ids and counts, or the model of its call. The
 * tab states no figure: this server prices every part (`priceTabQuote`), and
 * the total of those prices is what the person's limit is debited when the
 * run starts. A part code this server does not price is refused here.
 */
export const tabQuoteBody = z
  .object({
    video: z.object({ mediaId: z.string().regex(EDITOR_ID_PATTERN), name: line(255), seconds: z.number().min(0).max(86_400) }).strict().nullable(),
    willDo: z.array(z.object({ step, agent }).strict()).max(EDIT_STEPS.length),
    cannot: z.array(z.object({ step, why: code }).strict()).max(EDIT_STEPS.length),
    alreadyDone: z.array(step).max(EDIT_STEPS.length),
    parts: z.array(tabQuotePart).max(40),
  })
  .strict()
export type TabQuoteAnswer = z.infer<typeof tabQuoteBody>

/** A tab's quote, priced by this server: its parts at the server's prices, its total their sum. */
export async function priceTabQuote(answer: TabQuoteAnswer, pricing?: RunPricing): Promise<TabQuote> {
  const { parts, unpriced } = await priceQuoteParts(answer.parts, answer.video?.seconds ?? null, pricing)
  return {
    video: answer.video,
    willDo: answer.willDo,
    cannot: answer.cannot,
    alreadyDone: answer.alreadyDone,
    parts,
    unpriced,
    total: parts.reduce((sum, part) => sum + part.credits, 0),
    estimate: parts.some((part) => part.estimate),
  }
}

const summary = z
  .object({
    fromSeconds: z.number().min(0),
    toSeconds: z.number().min(0),
    pausesCut: z.number().int().min(0),
    fillersCut: z.number().int().min(0),
    mistakesCut: z.number().int().min(0),
    captions: z.number().int().min(0),
    music: z.boolean(),
    bpm: z.number().min(0).nullable(),
    broll: z.number().int().min(0),
    titles: z.number().int().min(0),
    picture: z.boolean(),
    look: z.enum(LOOKS).nullable(),
    zooms: z.number().int().min(0),
    phone: z.boolean(),
    switches: z.number().int().min(0),
    clips: z.number().int().min(0),
    trailer: z.boolean(),
    chapters: z.number().int().min(0),
  })
  .partial()
  .strict()

/**
 * What the panel posts of a run, each time it changes (at most about once a
 * second): kept only when its `seq` is newer. `jobIds` names every job the
 * run started, the run's LLM calls included: what the run charged is summed
 * from them. A run waiting for its answer (`awaiting_answer`) says its
 * question; `answered` says who answered it, when the person did in the panel.
 */
export const runReportBody = z
  .object({
    seq: z.number().int().min(1).max(1_000_000_000),
    state: z.enum(REPORTED_STATES),
    reason: code.optional(),
    stage: z.enum(["reading", "listening", "working"]).optional(),
    steps: z
      .array(
        z
          .object({
            step,
            agent,
            state: z.enum(["waiting", "working", "done", "skipped", "failed"]),
            says: line(300).optional(),
            progress: z.number().min(0).max(1).optional(),
          })
          .strict(),
      )
      .max(EDIT_STEPS.length)
      .optional(),
    working: z.array(agent).max(BUILTIN_AGENT_IDS.length).optional(),
    feed: z
      .array(z.object({ seq: z.number().int().min(1), atS: z.number().min(0).max(86_400), agent, text: line(300) }).strict())
      .max(RUN_FEED_MAX)
      .optional(),
    question: z
      .object({
        id: z.string().regex(QUESTION_ID),
        kind: z.enum(["cannot", "extra"]),
        text: line(500),
        // What a yes adds to the run's charge (0 when it adds nothing).
        extraCredits: credits,
        cannot: z.array(z.object({ step, why: code }).strict()).max(EDIT_STEPS.length).optional(),
      })
      .strict()
      .optional(),
    answered: z.object({ questionId: z.string().regex(QUESTION_ID), by: z.enum(["person", "agent"]) }).strict().optional(),
    made: z
      .array(
        z
          .object({
            kind: z.enum(["clip", "trailer", "chapters"]),
            name: line(120),
            seconds: z.number().min(0).max(86_400).optional(),
            sequenceId: z.string().regex(EDITOR_ID_PATTERN).optional(),
            chapters: z.number().int().min(0).max(500).optional(),
          })
          .strict(),
      )
      .max(30)
      .optional(),
    batches: z.array(z.string().regex(BATCH)).max(RUN_JOB_IDS_MAX).optional(),
    jobIds: z.array(z.string().regex(UUID)).max(RUN_JOB_IDS_MAX).optional(),
    summary: summary.optional(),
    latePictures: z.number().int().min(0).max(100).optional(),
  })
  .strict()
  .refine((report) => report.state !== "awaiting_answer" || report.question !== undefined, { message: "a run waiting for an answer says its question", path: ["question"] })
export type RunReportBody = z.infer<typeof runReportBody>

/** The quote as the run_start command hands it to the tab: everything the tab priced, bound to its id. */
export function quoteForTab(quote: RunQuote) {
  const { quoteId, plan, asked, video, willDo, cannot, alreadyDone, parts, unpriced, total, estimate } = quote
  return { quoteId, plan, asked, video, willDo, cannot, alreadyDone, parts, unpriced: unpriced ?? [], total, estimate }
}

/** The args of each run command, as the tab reads them. */
export const runCommandArgs = {
  quote: (plan: RunPlan, video: string | null) => ({ plan, video }),
  /**
   * `awaitingPerson`: the start is not allowed yet; the panel asks the person to
   * allow a limit that covers it (at least `limit.spent + quote.total`), and
   * starts it only once the limit route answers it is starting. Otherwise it
   * starts the run at once: its total is debited already.
   */
  start: (runId: string, quote: RunQuote, awaitingPerson: boolean, limit: LimitState) => ({ runId, quote: quoteForTab(quote), awaitingPerson, limit }),
  answer: (runId: string, questionId: string, yes: boolean) => ({ runId, questionId, answer: yes ? "yes" : "no" }),
  stop: (runId: string) => ({ runId }),
}

/**
 * A quote as the agent is answered it. `balance.available` (the person's
 * credit balance itself) only when `showAvailable`: the agent's grant holds
 * `credits:read`, as reading the balance does. Otherwise only whether it
 * covers the quote.
 */
export function quoteView(quote: RunQuote, limit: LimitState, balance: { available: number | null; sufficient: boolean | null }, showAvailable: boolean) {
  return {
    quoteId: quote.quoteId,
    expiresAt: quote.expiresAt,
    video: quote.video,
    willDo: quote.willDo,
    cannot: quote.cannot,
    alreadyDone: quote.alreadyDone,
    parts: quote.parts,
    unpriced: quote.unpriced ?? [],
    total: quote.total,
    estimate: quote.estimate,
    // Whether the person's limit covers it: a run it does not cover waits for the person when it is started.
    limit: { set: limit.set, left: limit.left },
    withinLimit: quote.total === 0 || quote.total <= limit.left,
    balance: showAvailable ? { available: balance.available, sufficient: balance.sufficient } : { sufficient: balance.sufficient },
  }
}

/** A tab's quote, checked; null when it is not one (the agent is told the editor's answer could not be read). */
export function tabQuoteOf(result: unknown): TabQuoteAnswer | null {
  const parsed = tabQuoteBody.safeParse(result)
  return parsed.success ? parsed.data : null
}

/** Whether a kept quote was priced by this server, part by part (a quote kept by an older process was not). */
export function serverPriced(quote: RunQuote): boolean {
  return Array.isArray(quote.unpriced) && quote.parts.every((part) => typeof part.price === "object" && part.price !== null)
}

/** The jobs a run's report names (at most `RUN_JOB_IDS_MAX`, each once). */
export function jobIdsOf(record: RunRecord): string[] {
  const ids = record.report?.jobIds
  return Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => typeof id === "string" && UUID.test(id)))].slice(0, RUN_JOB_IDS_MAX) : []
}

/** What a run charged: the sum of its own jobs' charges, and whether every one has settled. */
export interface RunCharge {
  credits: number
  settled: boolean
}

/** How the tab stands, as a run's reader is told: `ended` once the session ended (its records are kept, read-only, for an hour). */
export type RunTab = "connected" | "tab_away" | "waiting_for_tab" | "ended"

/** A run as the agent reads it: what the server fixed, what the panel last reported, what it charged, and how the tab stands. */
export function runView(record: RunRecord, tab: RunTab, charged: RunCharge | null, feedAfter: number) {
  const report = (record.report ?? {}) as Partial<RunReportBody>
  const quote = record.meta.quote
  return {
    runId: record.runId,
    state: record.state,
    ...(record.reason || report.reason ? { reason: record.reason ?? report.reason } : {}),
    tab,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    video: quote.video,
    plan: quote.plan,
    willDo: quote.willDo,
    cannot: quote.cannot,
    alreadyDone: quote.alreadyDone,
    parts: quote.parts,
    quoted: quote.total,
    estimate: quote.estimate,
    ...(report.stage ? { stage: report.stage } : {}),
    steps: report.steps ?? [],
    working: report.working ?? [],
    feed: (report.feed ?? []).filter((entry) => entry.seq > feedAfter),
    ...(record.state === "awaiting_answer" && report.question ? { question: report.question } : {}),
    ...(record.answered ? { answered: record.answered } : {}),
    made: report.made ?? [],
    batches: report.batches ?? [],
    ...(report.summary ? { summary: report.summary } : {}),
    latePictures: report.latePictures ?? 0,
    charged,
  }
}
