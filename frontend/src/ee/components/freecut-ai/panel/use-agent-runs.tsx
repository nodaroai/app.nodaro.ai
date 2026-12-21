/**
 * The panel's side of the run port (`lib/freecut-ai/agent/run-port.ts`): the
 * controls an agent's run commands call, registered for as long as the panel
 * is mounted with a port (the framed panel; the workflow editor's has none, and
 * nothing here runs for it).
 *
 * - Quote: the plan the agent names, on the video it names (or the panel's),
 *   with what the panel knows of that video (heard, done, framed) and what the
 *   editor can do: the parts it would cost and what each needs.
 * - Start: the quote is worked out again; a changed one is refused with the
 *   new one. One run at a time: the person's own, or one waiting for them,
 *   makes it `run_busy`; an agent's export held in the tab makes it
 *   `export_busy`. A start the person's limit covers goes at once; one it
 *   does not waits for them: the limit dialog names the app, what the run will
 *   do and its price, and the run starts only once their Allow set a limit the
 *   server says covers it. "Not now" declines it.
 * - The run is the panel's own (`useEditSession.start(agent)`), labelled on
 *   every job request, holding agents' edits to its safe points, reported to
 *   the server as it goes (`run-reporter.ts`), and attributed on screen to the
 *   app that asked for it, with the panel's Stop.
 * - Its question is the person's to answer as always; the agent may answer it
 *   too, and the first answer decides.
 * - Runs turned off, or the session's end: every agent's run stops at once and
 *   its dialog closes, with nothing more posted; the person's own run goes on.
 *
 * While runs are known on, the server is told when the person's own run starts
 * and ends (an agent's start is then refused), and the videos agents added are
 * offered beside the host's. For as long as the session has a spending limit,
 * the panel shows it (`run-limit-line.tsx`): what the app may spend and what is
 * left, as the server last told it (the pairing or rejoin, every heartbeat, a
 * run's end, the Allow), with Lower and Clear; raising stays the dialog's.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react"
import type { AiPanelVideo } from "@nodaro/shared/media"
import { WAN_VIDEOEDIT_FLOOR_CREDIT_ID } from "@nodaro/shared/credits"
import { translate, type TFunction } from "@/lib/i18n"
import { fetchModelCredits } from "@/hooks/use-model-credit-cost"
import { editPlanPerMinuteReported } from "@/lib/edit-plan-modes"
import { RunStopped } from "@/ee/lib/freecut-ai/run/types"
import { readTimelineView, type EditStep } from "@/ee/lib/freecut-ai/edit-plan"
import type { EditorLink } from "@/ee/lib/freecut-ai/editor-link"
import { lockedSteps } from "@/ee/lib/freecut-ai/panel-model"
import { limitStateOf } from "@/ee/lib/freecut-ai/agent/agent-api"
import type { RunPort, RunControls, ServerQuote, LimitState, RunAnswer } from "@/ee/lib/freecut-ai/agent/run-port"
import { editPlanOf, planWords, type AgentRunPlan } from "@/ee/lib/freecut-ai/agent/run-plan"
import { pictureRateId, quoteOf, sameParts, type TabQuoteAnswer } from "@/ee/lib/freecut-ai/agent/run-quote"
import { createRunReporter, reasonOf, type RunReporter } from "@/ee/lib/freecut-ai/agent/run-reporter"
import { runVideoOf } from "@/ee/lib/freecut-ai/agent/run-video"
import { AgentRunAttribution } from "../agent/agent-run-attribution"
import { panelPresence } from "../agent/panel-presence"
import { RunLimitDialog, type WaitingRun } from "../agent/run-limit-dialog"
import { RunLimitLine, type LowerOutcome } from "../agent/run-limit-line"
import type { EditSession } from "./use-edit-session"

const refuse = <T,>(code: string, message: string, details?: Readonly<Record<string, unknown>>): RunAnswer<T> => ({ ok: false, code, message, ...(details ? { details } : {}) })
const english = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate("en", key, vars)

interface ActiveRun {
  readonly runId: string
  readonly clientName: string
  /** Runs off or the session ended: nothing more is posted, and its jobs are no longer named. */
  silenced: boolean
  question: { readonly id: string; by: "person" | "agent" | null } | null
}

const noop = () => () => undefined

/** The port's state, read as it changes ("" without a port). */
function usePortVersion(port: RunPort | undefined): string {
  return useSyncExternalStore(port?.subscribe ?? noop, () => (port ? `${port.offered()}|${port.agentVideos().length}|${port.server() ? 1 : 0}` : ""))
}

const NO_VIDEOS: readonly AiPanelVideo[] = []

/** The panel's videos: the host's, and, while agent runs are known on, the ones agents added (each once). */
export function useAgentVideos(port: RunPort | undefined, hostVideos: readonly AiPanelVideo[]): readonly AiPanelVideo[] {
  const agentVideos = useSyncExternalStore(port?.subscribe ?? noop, () => port?.agentVideos() ?? NO_VIDEOS)
  return useMemo(() => (agentVideos.length === 0 ? hostVideos : [...hostVideos, ...agentVideos.filter((v) => !hostVideos.some((h) => h.url === v.url))]), [hostVideos, agentVideos])
}

export function useAgentRuns({ port, session, link, videos, capabilities, matchByName, say }: {
  readonly port: RunPort | undefined
  readonly session: EditSession
  readonly link: () => EditorLink | null
  /** The panel's videos (`useAgentVideos`). */
  readonly videos: readonly AiPanelVideo[]
  readonly capabilities: readonly string[]
  readonly matchByName: boolean
  readonly say: TFunction
}): { readonly dialog: ReactNode; readonly attribution: ReactNode; readonly limitLine: ReactNode } {
  const version = usePortVersion(port)
  const [waiting, setWaiting] = useState<WaitingRun | null>(null)
  const [active, setActive] = useState<{ readonly runId: string; readonly clientName: string } | null>(null)
  /** The session's limit as the server last told it (the port keeps it); never kept as what a start may spend. */
  const limit = useSyncExternalStore(port?.subscribe ?? noop, () => port?.limit() ?? null)
  const activeRef = useRef<ActiveRun | null>(null)
  const waitingRef = useRef<WaitingRun | null>(null)
  /** Every reporter still posting (an ended run's last report may still be going out): dropped when runs turn off or the session ends. */
  const reporters = useRef(new Set<RunReporter>())
  const latest = useRef({ session, link, videos, capabilities, matchByName, say })
  useEffect(() => {
    latest.current = { session, link, videos, capabilities, matchByName, say }
  })
  const showWaiting = (next: WaitingRun | null) => {
    waitingRef.current = next
    setWaiting(next)
  }
  // Whether the person is at work in the panel is read from its start, before any app asks: a dialog that opens while
  // they work in it knows they are here, and one the page around the panel merely gave the focus to does not.
  useEffect(() => {
    if (port) panelPresence()
  }, [port])

  /** A run's reporter, posting while the session's runs are known on; the end's answer updates the limit shown (for its own session). */
  const reporterOf = useCallback(
    (runId: string, silenced: () => boolean = () => false): RunReporter => {
      const owner = port?.server() ?? null
      const reporter = createRunReporter({
        post: (body) => (silenced() || !port ? null : port.liveServer()?.report(runId, body) ?? null),
        onLimit: (next) => {
          if (port && owner && port.server() === owner) port.setLimit(next)
        },
        english,
        now: () => Date.now(),
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      })
      reporters.current.add(reporter)
      return reporter
    },
    [port],
  )
  /** A run of an agent's that never started: reported declined (retried like every report), so the server gives back what it held. */
  const declineRun = useCallback((runId: string) => reporterOf(runId).end("declined"), [reporterOf])
  /** The person's own run, or the panel busy with their edit. */
  const personBusy = () => latest.current.session.running || latest.current.session.busy

  /** The quote of `plan` on its video as the panel sees it now, with the video it is on. */
  const quoteNow = useCallback(async (plan: AgentRunPlan, named: string | null) => {
    const now = latest.current
    const view = readTimelineView(await now.link()?.getTimeline())
    if (!view) return { refused: refuse<never>("quote_unavailable", "The editor has not reported its timeline yet.") }
    const video = runVideoOf(view, named, { videos: now.videos, agentVideos: port?.agentVideos() ?? [], chosen: now.session.video, matchByName: now.matchByName })
    if (!video) return { refused: refuse<never>("video_not_listed", "The panel has no file it can run on for that video.", named ? { video: named } : {}) }
    const memory = now.session.memoryOf(video.url)
    // The two prices a changed shot can be held under, read only for a plan that changes one.
    const rateId = pictureRateId()
    const [floor, rate] = plan.steps.includes("picture") && rateId ? await Promise.all([fetchModelCredits(WAN_VIDEOEDIT_FLOOR_CREDIT_ID), fetchModelCredits(rateId)]) : [undefined, undefined]
    const quote = quoteOf(plan, {
      video: { mediaId: video.mediaId, name: video.name, seconds: video.seconds },
      capabilities: now.capabilities,
      otherCameras: video.otherCameras,
      heard: !!memory.heard,
      locked: lockedSteps(memory.outcomes),
      framed: !!memory.framing,
      perMinute: editPlanPerMinuteReported(),
      pictureRows: { floor, rate },
    })
    if (quote === "quote_unavailable") return { refused: refuse<never>("quote_unavailable", "A price the quote needs is not loaded in the tab yet.") }
    return { quote, video }
  }, [port])

  /** The run the person's own Stop, the agent's stop, or runs turning off end. */
  const begin = useCallback((runId: string, quote: ServerQuote, mine: TabQuoteAnswer, video: { url: string; name: string; mediaId: string }, clientName: string) => {
    if (!port) return
    const runPort = port
    const now = latest.current
    const run: ActiveRun = { runId, clientName, silenced: false, question: null }
    const reporter = reporterOf(runId, () => run.silenced)
    activeRef.current = run
    setActive({ runId, clientName })
    const quoted = mine.willDo.map((w) => w.step)
    let questions = 0
    let over = false
    /** The run's end, once, however it comes (its own end, or a start that could not be made). */
    const end = (state: "done" | "stopped" | "declined" | "failed", key?: string) => {
      if (over) return
      over = true
      runPort.gate.end()
      if (activeRef.current === run) {
        activeRef.current = null
        setActive(null)
      }
      if (run.silenced) return reporter.drop()
      reporter.end(state, state === "failed" ? reasonOf(key ?? "freecutAi.unexpected") : undefined)
    }
    runPort.gate.begin()
    try {
      startRun()
    } catch {
      end("failed")
    }
    function startRun() {
      void now.session.start({
        video,
        plan: editPlanOf(quote.plan, quoted),
        request: planWords(quote.plan, quoted, now.say),
        quoted,
        settings: { pictureShots: quote.plan.pictureShots, brollCount: quote.plan.brollCount, titleCount: quote.plan.titleCount, titleLook: quote.plan.titleLook },
        jobs: {
          // Never a job of the run without its label: with no session to name it, the run stops instead.
          headers: () => {
            const server = runPort.server()
            if (!server || run.silenced) throw new RunStopped()
            return server.jobHeaders(runId)
          },
          onJob: (jobId) => reporter.job(jobId),
        },
        gate: runPort.gate,
        onEvent: (event) => reporter.event(event),
        confirm: async (pending, _extra, ask) => {
          // Only a step the quote said it would do and the run cannot do now is asked about: the rest was in the quote.
          const lost = quoted.filter((step) => !pending.steps.includes(step))
          if (lost.length === 0) return true
          questions += 1
          const id = `q${questions}`
          run.question = { id, by: null }
          reporter.question({ id, kind: "cannot", text: `The run cannot do ${lost.join(", ")} here now. Run the rest?`, extraCredits: 0, cannot: lost.map((step: EditStep) => ({ step, why: "unavailable" })) })
          runPort.needsYou(`question:${runId}:${id}`)
          const answer = await ask()
          run.question = { id, by: answer.by }
          reporter.answered(id, answer.by)
          return answer.yes
        },
        onEnd: (ended) => end(ended.state, ended.state === "failed" ? ended.key : undefined),
      }).catch(() => end("failed"))
    }
  }, [port, reporterOf])

  const controls = useMemo<RunControls | null>(() => {
    if (!port) return null
    const busy = (): RunAnswer<never> | null => {
      const held = activeRef.current?.runId ?? waitingRef.current?.runId
      if (held) return refuse("run_busy", "An agent's Edit with AI run is already going in the editor tab.", { runId: held })
      const now = latest.current.session
      if (now.running || now.busy) return refuse("run_busy", "The person's own Edit with AI run is going in the editor tab.", { by: "person" })
      const exporting = port.exportHeld()
      if (exporting) return refuse("export_busy", "An agent's export is waiting or going in the editor tab.", { exportId: exporting })
      return null
    }
    return {
      quote: async (plan, video) => {
        const found = await quoteNow(plan, video)
        return "refused" in found ? found.refused! : { ok: true, value: found.quote }
      },
      start: async ({ runId, quote, awaitingPerson, limit }) => {
        const taken = busy()
        if (taken) return taken
        // The session that sent the start: the run is its own, so nothing starts once the tab has left it.
        const owner = port.server()
        const found = await quoteNow(quote.plan, quote.asked)
        if (port.server() !== owner) {
          return refuse("tab_left_session", "The editor tab left the session that sent this start while it checked the start. Nothing was started.", { runId })
        }
        if ("refused" in found) return found.refused!
        // Worked out again: a part added, gone or needing another price, another video, or other steps done, left out
        // or done already, is a changed quote. What the person and the agent approved is what runs.
        if (!sameParts(found.quote.parts, quote.parts) || (quote.video && quote.video.mediaId !== found.video.mediaId) || !sameSteps(found.quote, quote)) {
          return refuse("quote_changed", "The run's quote changed since it was made.", { quote: found.quote })
        }
        const again = busy()
        if (again) return again
        const clientName = owner?.clientName ?? ""
        const video = { url: found.video.url, name: found.video.name, mediaId: found.video.mediaId }
        // The limit as the start left it (its total debited, or nothing while it waits for the person): what the line shows.
        port.setLimit(limit)
        if (awaitingPerson) {
          showWaiting({ runId, quote, limit, clientName, start: () => begin(runId, quote, found.quote, video, clientName) })
          port.needsYou(`allow:${runId}`)
          return { ok: true, value: { state: "awaiting_person" } }
        }
        begin(runId, quote, found.quote, video, clientName)
        return { ok: true, value: { state: "starting" } }
      },
      answer: (runId, questionId, yes) => {
        const run = activeRef.current
        if (!run || run.runId !== runId) return refuse("run_not_found", "The editor tab does not hold that run.", { runId })
        if (!run.question || run.question.id !== questionId) return refuse("no_question", "The run is not asking that question.", { runId })
        if (run.question.by) return refuse("already_answered", "The run's question was already answered.", { runId, by: run.question.by })
        // The first answer decides: the person's in the panel, if it came first.
        if (!latest.current.session.answer(yes, "agent")) return refuse("already_answered", "The run's question was already answered.", { runId, by: "person" })
        run.question = { id: questionId, by: "agent" }
        return { ok: true, value: null }
      },
      stop: (runId) => {
        if (waitingRef.current?.runId === runId) {
          // Ended on the server already: the dialog closes, and no limit is posted for it.
          showWaiting(null)
          return { ok: true, value: null }
        }
        if (activeRef.current?.runId === runId) {
          latest.current.session.stop()
          return { ok: true, value: null }
        }
        return refuse("run_not_found", "The editor tab does not hold that run.", { runId })
      },
      held: () => activeRef.current?.runId ?? waitingRef.current?.runId ?? null,
      personBusy: () => latest.current.session.running || latest.current.session.busy,
      stopAgentRuns: () => {
        showWaiting(null)
        // Nothing more goes out for any run of the session's, an ended one's last report included.
        for (const reporter of reporters.current) reporter.drop()
        reporters.current.clear()
        const run = activeRef.current
        if (!run) return
        run.silenced = true
        latest.current.session.stop()
      },
    }
  }, [port, quoteNow, begin])

  useEffect(() => (port && controls ? port.register(controls) : undefined), [port, controls])

  // While runs are known on, the server hears when the person's own run starts and ends (a new session knows of none).
  const personRunning = session.running && !active
  const told = useRef<{ readonly server: unknown; readonly on: boolean } | null>(null)
  useEffect(() => {
    const server = port?.liveServer() ?? null
    if (!server) return
    const said = told.current?.server === server ? told.current.on : false
    told.current = { server, on: personRunning }
    if (said !== personRunning) void server.personRun(personRunning)
  }, [port, personRunning, version])

  const decline = (run: WaitingRun) => {
    showWaiting(null)
    declineRun(run.runId)
  }
  const allow = async (run: WaitingRun, credits: number): Promise<{ readonly required?: number; readonly failed?: boolean } | null> => {
    const server = port?.liveServer()
    if (waitingRef.current?.runId !== run.runId) return null
    // No session to set it in: not set, and the question stays open (Not now still answers it).
    if (!server) return { failed: true }
    // The person's own run started meanwhile: this one cannot, and is declined before anything is set.
    if (personBusy()) {
      decline(run)
      return null
    }
    const answer = await server.limit(credits, run.runId)
    // The limit the server now holds is the one shown, whatever became of the run meanwhile (declined, stopped by the app,
    // runs turned off): the panel never shows another figure than the session's own.
    if (answer.ok && port?.server() === server) port.setLimit(answer.value.limit)
    // Stopped, or runs turned off, while the limit was set: nothing starts.
    if (waitingRef.current?.runId !== run.runId) return null
    if (answer.ok && answer.value.starting) {
      showWaiting(null)
      // Allowed, but the person's own run took the panel first: it never starts, and is declined (given back).
      if (personBusy()) declineRun(run.runId)
      else run.start()
      return null
    }
    if (!answer.ok && answer.code === "limit_below_run" && typeof answer.details?.required === "number") return { required: answer.details.required }
    // The limit is set, but the run no longer waits (it ended, or started otherwise): nothing to start here.
    if (answer.ok || !answer.transient) {
      showWaiting(null)
      return null
    }
    return { failed: true }
  }

  /** The person's limit line: the limit lowered, or cleared (`null`), in the live session; never raised here. */
  const lowerLimit = async (credits: number | null): Promise<LowerOutcome> => {
    const server = port?.liveServer()
    if (!port || !server) return "failed"
    const answer = await server.lowerLimit(credits)
    // Another session (or none) since: nothing of this one is shown any more.
    if (port.server() !== server) return "ok"
    if (answer.ok) {
      port.setLimit(answer.value.limit)
      return "ok"
    }
    if (answer.code === "limit_not_lower") {
      // Lowered meanwhile (another tab, or the server's own figure): show it as it stands.
      const now = limitStateOf(answer.details?.limit)
      if (now) port.setLimit(now)
      return "above"
    }
    return "failed"
  }

  // The limit shown is the live session's, while runs are known on: a session that ended, or runs turned off, shows none.
  const server = port?.liveServer() ?? null
  return {
    dialog: waiting ? waitingDialogOf(waiting, port!, (credits) => allow(waiting, credits), () => decline(waiting)) : null,
    attribution: active && session.running ? <AgentRunAttribution clientName={active.clientName} /> : null,
    limitLine: limit?.set && server ? <RunLimitLine limit={limit} onLower={lowerLimit} /> : null,
  }
}

/** The dialog asking the person about a waiting run, keyed by the run: another run's is a new one, with its own wait and nothing armed. */
export function waitingDialogOf(waiting: WaitingRun, port: RunPort, onAllow: (credits: number) => ReturnType<ComponentProps<typeof RunLimitDialog>["onAllow"]>, onDecline: () => void) {
  return <RunLimitDialog key={waiting.runId} run={waiting} port={port} onAllow={onAllow} onDecline={onDecline} />
}

/** Whether the run would do, leave out and find done the same steps as the quote said. */
function sameSteps(mine: TabQuoteAnswer, quoted: ServerQuote): boolean {
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((step, i) => step === b[i])
  return (
    same(mine.willDo.map((w) => w.step), quoted.willDo.map((w) => w.step)) &&
    same(mine.cannot.map((c) => c.step), quoted.cannot.map((c) => c.step)) &&
    same(mine.alreadyDone, quoted.alreadyDone)
  )
}

export type { LimitState }
