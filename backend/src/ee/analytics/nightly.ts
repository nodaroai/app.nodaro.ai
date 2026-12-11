/**
 * The nightly run: its steps one after another, each on its own. A step that
 * fails is written down and the ones that do not need it go on; one that needs
 * it is skipped. What happened is kept in `analytics_runs` after every step,
 * so a run that died shows how far it got. Pure: the steps and the log come in.
 */

export type StepStatus = "ok" | "failed" | "skipped"

/** What a step has to say: a few numbers or words, never a person. */
export type StepDetail = Readonly<Record<string, string | number | boolean | null>>

export interface StepOutcome {
  /** The step did its work but something in it did not go well. */
  readonly problem?: string
  readonly detail?: StepDetail
}

export interface NightlyStep {
  readonly name: string
  /** Steps that must have gone well before this one. */
  readonly needs?: readonly string[]
  /** Why there is nothing to do here (a warehouse that is not set up); null = there is. */
  readonly off?: () => string | null
  readonly run: () => Promise<StepOutcome | void>
}

export interface StepReport {
  readonly step: string
  readonly status: StepStatus
  readonly ms: number
  readonly problem?: string
  readonly detail?: StepDetail
}

export type RunStatus = "ok" | "partial" | "failed"

export interface RunReport {
  readonly id: string
  readonly status: RunStatus
  readonly steps: readonly StepReport[]
}

export interface RunLog {
  readonly start: (startedBy: "schedule" | "admin") => Promise<string>
  readonly note: (id: string, steps: readonly StepReport[]) => Promise<void>
  readonly finish: (id: string, status: RunStatus, steps: readonly StepReport[]) => Promise<void>
}

const MAX_PROBLEM = 500

const wordsOf = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, MAX_PROBLEM)

async function runStep(step: NightlyStep, done: ReadonlyMap<string, StepStatus>, now: () => number): Promise<StepReport> {
  const startedAt = now()
  const off = step.off?.() ?? null
  if (off !== null) return { step: step.name, status: "skipped", ms: 0, problem: off }
  const missing = (step.needs ?? []).filter((name) => done.get(name) !== "ok")
  if (missing.length > 0) return { step: step.name, status: "skipped", ms: 0, problem: `waits for ${missing.join(", ")}` }
  try {
    const outcome = (await step.run()) ?? {}
    return {
      step: step.name,
      status: outcome.problem ? "failed" : "ok",
      ms: now() - startedAt,
      ...(outcome.problem ? { problem: outcome.problem.slice(0, MAX_PROBLEM) } : {}),
      ...(outcome.detail ? { detail: outcome.detail } : {}),
    }
  } catch (err) {
    return { step: step.name, status: "failed", ms: now() - startedAt, problem: wordsOf(err) }
  }
}

/** `ok` when nothing failed, `failed` when nothing worked, else `partial`. A step that is off is neither. */
export function statusOf(reports: readonly { readonly status?: string }[]): RunStatus {
  const failed = reports.filter((r) => r.status === "failed").length
  if (failed === 0) return "ok"
  return reports.some((r) => r.status === "ok") ? "partial" : "failed"
}

export async function runNightly(steps: readonly NightlyStep[], log: RunLog, startedBy: "schedule" | "admin", now: () => number = Date.now): Promise<RunReport> {
  const id = await log.start(startedBy)
  let reports: readonly StepReport[] = []
  let done: ReadonlyMap<string, StepStatus> = new Map()
  for (const step of steps) {
    const report = await runStep(step, done, now)
    reports = [...reports, report]
    done = new Map([...done, [step.name, report.status]])
    try {
      await log.note(id, reports)
    } catch (err) {
      // The note is for people; the work goes on.
      console.warn(`[analytics] the run's log could not be written: ${wordsOf(err)}`)
    }
  }
  const status = statusOf(reports)
  await log.finish(id, status, reports)
  return { id, status, steps: reports }
}
