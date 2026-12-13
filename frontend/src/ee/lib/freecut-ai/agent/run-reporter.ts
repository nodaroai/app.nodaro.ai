/**
 * What an agent's Edit with AI run reports to the server while it goes
 * (`POST /v1/editor-agent/sessions/:sid/runs/:rid`), so the agent can follow it
 * without asking the tab: the stage, each step's state and words, who is at
 * work, the newest log lines, what the run made, the undo entries it recorded,
 * every job it started (the panel's own record: what the run charged the
 * server reads from the holds bound to it), its question and who answered it,
 * and how it ended.
 *
 * Everything is in English for the agent (`english`), whatever language the
 * person reads; the person's own data (a clip's name, a step's words) goes as
 * it is. A report goes out at most about once a second, each with a newer
 * `seq`; the question and the end go out as soon as the one in flight is
 * answered. Nothing is posted while the server cannot take it yet (runs not
 * known on); a report that could not go out is tried again, waiting longer
 * each time (up to half a minute). Nothing more goes out once the server
 * refused the run (ended, not found) or the reporter is dropped (runs turned
 * off, the session ended). The end's answer, the person's limit after what the
 * run did not use was given back, is handed on (`onLimit`).
 */
import type { MessageKey } from "@/lib/i18n"
import type { ApiResult, LimitState } from "./agent-api"
import { ABILITY_NAME, ABILITY_OF, type AgentId } from "../abilities"
import type { EditStep } from "../edit-plan"
import type { RunEvent, RunSummary } from "../run/types"

export const REPORT_MIN_GAP_MS = 1_000
/** The longest wait before a report that could not go out is tried again. */
export const REPORT_RETRY_MAX_MS = 30_000
/** The newest log lines a report carries (`RUN_FEED_MAX`), and the most jobs and batches. */
const FEED_MAX = 50
const IDS_MAX = 200
const SAYS_MAX = 300
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BATCH = /^[bp]_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const EDITOR_ID = /^[A-Za-z0-9_-]{1,128}$/

export type ReportedState = "reading" | "listening" | "working" | "awaiting_answer" | "done" | "stopped" | "failed" | "declined"
type Stage = "reading" | "listening" | "working"

export interface RunQuestion {
  readonly id: string
  readonly kind: "cannot" | "extra"
  readonly text: string
  readonly extraCredits: number
  readonly cannot?: ReadonlyArray<{ readonly step: EditStep; readonly why: string }>
}

export interface RunReport {
  readonly seq: number
  readonly state: ReportedState
  readonly reason?: string
  readonly stage?: Stage
  readonly steps?: ReadonlyArray<{ readonly step: EditStep; readonly agent: AgentId; readonly state: string; readonly says?: string; readonly progress?: number }>
  readonly working?: readonly AgentId[]
  readonly feed?: ReadonlyArray<{ readonly seq: number; readonly atS: number; readonly agent: AgentId; readonly text: string }>
  readonly question?: RunQuestion
  readonly answered?: { readonly questionId: string; readonly by: "person" | "agent" }
  readonly made?: ReadonlyArray<{ readonly kind: "clip" | "trailer" | "chapters"; readonly name: string; readonly seconds?: number; readonly sequenceId?: string; readonly chapters?: number }>
  readonly batches?: readonly string[]
  readonly jobIds?: readonly string[]
  readonly summary?: RunSummary
  readonly latePictures?: number
}

export interface RunReporter {
  event(event: RunEvent): void
  job(jobId: string): void
  question(question: RunQuestion): void
  answered(questionId: string, by: "person" | "agent"): void
  end(state: "done" | "stopped" | "failed" | "declined", reason?: string): void
  /** Nothing more is posted for the run. */
  drop(): void
  /** Settles once nothing is waiting to go out (tests). */
  idle(): Promise<void>
}

export interface ReporterDeps {
  /** Posts one report; null while the server cannot take it yet. */
  readonly post: (body: RunReport) => Promise<ApiResult<{ readonly limit: LimitState } | null>> | null
  /** The person's limit, as the server answered the run's end. */
  readonly onLimit?: (limit: LimitState) => void
  readonly english: (key: MessageKey, vars?: Record<string, string | number>) => string
  readonly now: () => number
  readonly setTimeout: (fn: () => void, ms: number) => unknown
  readonly clearTimeout: (handle: unknown) => void
  readonly minGapMs?: number
}

/** A failure's key as a reason code the server takes: `freecutAi.listenFailed` → `listen_failed`. */
export const reasonOf = (key: string): string =>
  key
    .replace(/^freecutAi\./, "")
    .replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
    .replace(/[^a-z0-9_.-]/g, "_")
    .replace(/^[^a-z]+/, "")
    .slice(0, 80) || "failed"

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join("")

export function createRunReporter(deps: ReporterDeps): RunReporter {
  const gap = deps.minGapMs ?? REPORT_MIN_GAP_MS
  const startedAt = deps.now()
  let seq = 0
  let stage: Stage = "reading"
  let state: ReportedState = "reading"
  let reason: string | undefined
  let steps = new Map<EditStep, { readonly step: EditStep; readonly agent: AgentId; readonly state: string; readonly says?: string; readonly progress?: number }>()
  let working: readonly AgentId[] = []
  let feed: Array<NonNullable<RunReport["feed"]>[number]> = []
  let feedSeq = 0
  let question: RunQuestion | undefined
  let answered: RunReport["answered"]
  let made: NonNullable<RunReport["made"]> = []
  let batches: string[] = []
  let jobIds: string[] = []
  let summary: RunSummary | undefined
  let late = 0
  let dirty = false
  let inFlight: Promise<void> | null = null
  let timer: unknown = null
  let lastSentAt = Number.NEGATIVE_INFINITY
  let ended = false
  let done = false
  /** Reports in a row that could not go out: each waits longer. */
  let failures = 0
  const retryWait = () => Math.min(REPORT_RETRY_MAX_MS, gap * 2 ** Math.min(failures, 10))

  const say = (key: MessageKey, vars?: Record<string, string | number>) => cut(deps.english(key, vars), SAYS_MAX)
  const line = (agent: AgentId, text: string) => {
    feedSeq += 1
    feed = [...feed, { seq: feedSeq, atS: Math.min(86_400, Math.max(0, (deps.now() - startedAt) / 1000)), agent, text: cut(text, SAYS_MAX) }].slice(-FEED_MAX)
  }

  const body = (): RunReport => ({
    seq: ++seq,
    state,
    ...(reason ? { reason } : {}),
    stage,
    steps: [...steps.values()],
    working,
    feed,
    ...(state === "awaiting_answer" && question ? { question } : {}),
    ...(answered ? { answered } : {}),
    made,
    batches,
    jobIds,
    ...(summary ? { summary } : {}),
    latePictures: late,
  })

  const send = () => {
    timer = null
    if (done || inFlight || !dirty) return
    const report = body()
    const posted = deps.post(report)
    if (!posted) {
      // The server cannot take it yet: tried again, waiting longer each time.
      seq -= 1
      failures += 1
      arm(retryWait())
      return
    }
    dirty = false
    lastSentAt = deps.now()
    inFlight = posted.then(
      (result) => {
        inFlight = null
        if (result.ok) {
          failures = 0
          if (result.value?.limit) deps.onLimit?.(result.value.limit)
          if (ended && !dirty) done = true
        } else if (!result.transient) done = true
        else {
          dirty = true
          failures += 1
        }
        if (dirty) arm(failures > 0 ? retryWait() : gap)
      },
      () => {
        inFlight = null
        dirty = true
        failures += 1
        arm(retryWait())
      },
    )
  }
  const arm = (wait: number) => {
    if (done || timer !== null) return
    timer = deps.setTimeout(send, Math.max(0, wait))
  }
  /** Something changed: posted within the gap, or as soon as possible for the question and the end. */
  const changed = (urgent = false) => {
    if (done) return
    dirty = true
    if (inFlight) return
    if (urgent && timer !== null) {
      deps.clearTimeout(timer)
      timer = null
    }
    arm(urgent ? 0 : lastSentAt + gap - deps.now())
  }

  return {
    event(event) {
      if (ended) return
      switch (event.type) {
        case "phase":
          stage = event.phase
          if (state !== "awaiting_answer") state = event.phase
          break
        case "step": {
          const says = event.detail ? `${say(event.key, event.vars)} (${event.detail})` : say(event.key, event.vars)
          steps = new Map(steps).set(event.step, {
            step: event.step,
            agent: ABILITY_OF[event.step].agent,
            state: event.state,
            says: cut(says, SAYS_MAX),
            ...(event.progress !== undefined ? { progress: Math.min(1, Math.max(0, event.progress)) } : {}),
          })
          if (event.state === "failed") line(ABILITY_OF[event.step].agent, `${say(ABILITY_NAME[event.step])}: ${says}`)
          break
        }
        case "agents":
          working = event.working
          break
        case "feed":
          line(event.agent, say(event.key, event.vars))
          break
        case "made":
          made = [
            ...made,
            {
              kind: event.result.kind,
              name: cut(say(event.result.key, event.result.vars), 120),
              ...(event.result.seconds !== undefined ? { seconds: Math.min(86_400, Math.max(0, event.result.seconds)) } : {}),
              ...(event.result.sequenceId && EDITOR_ID.test(event.result.sequenceId) ? { sequenceId: event.result.sequenceId } : {}),
              ...(event.result.chapters ? { chapters: Math.min(500, event.result.chapters.length) } : {}),
            },
          ].slice(0, 30)
          break
        case "recorded":
          if (event.batchId && BATCH.test(event.batchId) && batches.length < IDS_MAX) batches = [...batches, event.batchId]
          break
        case "late":
          late += 1
          break
        case "done":
          summary = event.summary
          break
        default:
          return
      }
      changed()
    },
    job(jobId) {
      if (!UUID.test(jobId) || jobIds.includes(jobId) || jobIds.length >= IDS_MAX) return
      jobIds = [...jobIds, jobId]
      changed()
    },
    question(asked) {
      if (ended) return
      question = asked
      state = "awaiting_answer"
      changed(true)
    },
    answered(questionId, by) {
      if (ended) return
      answered = { questionId, by }
      state = stage
      changed(true)
    },
    end(endState, why) {
      if (ended) return
      ended = true
      state = endState
      reason = why
      changed(true)
    },
    drop() {
      done = true
      if (timer !== null) deps.clearTimeout(timer)
      timer = null
    },
    idle: async () => {
      while (inFlight) await inFlight
    },
  }
}
