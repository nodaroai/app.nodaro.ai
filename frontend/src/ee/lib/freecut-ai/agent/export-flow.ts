/**
 * An agent's export of the open project, from the panel's side: the page that
 * frames the panel renders it, uploads it to the person's Media and adds an
 * "Exported" version to History; the panel asks the person first, tells the
 * page to start, and reports how it goes to the server. The framed page makes
 * one, beside its run port, and hands it to the agent session (`exports`),
 * which puts the session's server calls here while it holds the session.
 *
 * - One export at a time (`export_busy`), and none while an Edit with AI run is
 *   held in the panel, the person's own or an agent's (`run_busy`); an agent's
 *   run is refused while an export is held (the run port's `exportHeld`).
 * - A start the person has not allowed yet in this session waits for them: the
 *   Allow dialog (`ExportAllowDialog`) shows it, and the page is asked to show
 *   the panel. Nothing goes to the page before their Allow, which the server
 *   takes (`starting`); then the page is told to start. Not now declines it.
 * - A start already allowed is told to the page at once, and answered by the
 *   page's first state within the command's time: `rendering`, or the page's
 *   refusal. With none in time the page is told to cancel it, and the start is
 *   refused `export_not_started` (never left unknown).
 * - The page's states (NODARO_AGENT_EXPORT_STATE, from the page that frames the
 *   panel on its origin only, for the export held) are reported to the server
 *   (`export-reporter.ts`) until the export ends.
 * - The person has `waitMs` (the server's ten minutes) to answer: then the
 *   question closes, and the server has ended the export `expired`.
 * - If the person's own run took the panel when they press Allow, the export
 *   is declined (`person_busy`), as the run dialog declines a run then; it
 *   does not stop the session's later exports, as a Not now does.
 * - Exports turned off on the server (`switchedOff`), or the session's end: a
 *   started export is cancelled on the page, a waiting one is forgotten, and
 *   nothing more is reported.
 * - A panel that rejoined its session after a reload asks the page which agent
 *   export it still runs (`resume`), and takes it over: reports go on (the
 *   server answers its first ones as stale, and the reporter goes on above the
 *   seq it kept). An export the server ended meanwhile is cancelled on the page.
 */
import type { ApiResult } from "./agent-api"
import type { Clock } from "./agent-stream"
import { NODARO_AGENT_EXPORT, NODARO_AGENT_EXPORT_CANCEL, NODARO_AGENT_EXPORT_NONE, NODARO_AGENT_EXPORT_QUERY, NODARO_AGENT_EXPORT_STATE } from "./agent-protocol"
import type { RunPort } from "./run-port"
import { createExportReporter, isEnd, readPageState, reportOf, type ExportReport, type ExportReporter, type PageState } from "./export-reporter"

/** What the live session lets the export flow call on the server, for its own session. */
export interface ExportServer {
  /** The app the session's agent connected with, as it may be shown ("" when it cannot be). */
  readonly clientName: string
  report(exportId: string, body: ExportReport): Promise<ApiResult<null>>
  allow(exportId: string): Promise<ApiResult<{ readonly state: string }>>
}

export interface ExportStart {
  readonly exportId: string
  readonly expectRevision: number
  readonly size: "project" | "1080" | "720"
  readonly quality: "high" | "standard"
  readonly awaitingPerson: boolean
  /** How long the person has to answer one that waits for them (the server's own limit). */
  readonly waitMs?: number
}

export type ExportAnswer =
  | { readonly ok: true; readonly value: { readonly exportId: string; readonly state: string } }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly details?: Readonly<Record<string, unknown>> }

/** An export waiting for the person's Allow, as the dialog shows it. */
export interface ExportWaiting {
  readonly exportId: string
  readonly clientName: string
}

export interface ExportFlow {
  setServer(server: ExportServer | null): void
  /** An agent's start; `waitMs` is how long the page's first state is waited for. */
  start(input: ExportStart, waitMs: number): Promise<ExportAnswer>
  cancel(exportId: string): ExportAnswer
  /** The export held now (waiting for the person, or going), if any. */
  held(): string | null
  /** The export waiting for the person's Allow, if any. */
  waiting(): ExportWaiting | null
  /** The person's Allow: `taken` (started), `failed` (not taken: the question stays open), `gone` (nothing waits any more). */
  allow(exportId: string): Promise<"taken" | "failed" | "gone">
  /** The person's Not now (or Escape, or the browser closing the dialog). */
  decline(exportId: string): void
  subscribe(listener: () => void): () => void
  /** Starts listening to the page and tells the run port which export is held; answers the undo. */
  attach(): () => void
  /** The session ended here: a started export is cancelled on the page, and nothing more is reported. */
  stop(): void
  /** The server turned agent exports off: as `stop`, for this session's export. */
  switchedOff(): void
  /**
   * After a rejoin: the agent export the page still runs, taken over (its id), or null. Asks the page only where it
   * runs agent exports (`pageCanExport`); none answering within `EXPORT_RESUME_WAIT_MS` is none.
   */
  resume(pageCanExport: boolean): Promise<string | null>
}

export interface ExportFlowDeps {
  readonly clock: Clock
  /** A message to the page that frames the panel. */
  readonly post: (type: string, payload: Record<string, unknown>) => void
  /** Where the page's messages arrive (the panel's window). */
  readonly window: Pick<Window, "addEventListener" | "removeEventListener">
  /** The page that frames the panel (`window.parent`), compared by identity. */
  readonly parent: () => unknown
  readonly origin: string
  readonly runs?: RunPort
  /** How long the page has to answer an export the person just allowed. */
  readonly startWaitMs?: number
  /** How long the page has to end an export it was told to cancel, before the panel lets it go. */
  readonly cancelGraceMs?: number
}

export const EXPORT_START_WAIT_MS = 10_000
export const EXPORT_CANCEL_GRACE_MS = 30_000
export const EXPORT_RESUME_WAIT_MS = 3_000

/** The page's refusal of a start, as the server takes it from the tab. */
const REFUSED_AS: Readonly<Record<string, string>> = {
  revision_changed: "revision_changed",
  nothing_to_export: "nothing_to_export",
  media_missing: "media_missing",
  busy: "export_busy_editor",
}

interface Held {
  readonly exportId: string
  readonly start: ExportStart
  readonly server: ExportServer
  readonly reporter: ExportReporter
  phase: "awaiting_person" | "allowing" | "starting" | "going"
  /** Waiting for the page's first state. */
  first: ((state: PageState | null) => void) | null
  graceTimer: unknown
  /** Closes the person's question when its time is up. */
  waitTimer: unknown
}

const refuse = (code: string, message: string, details?: Readonly<Record<string, unknown>>): ExportAnswer => ({ ok: false, code, message, ...(details ? { details } : {}) })

/** A start the page refused (its first state `failed`), as the tab answers it. */
export function pageRefusal(state: PageState): ExportAnswer {
  const code = state.reason ? REFUSED_AS[state.reason] : undefined
  if (code) return refuse(code, `The editor page refused the export (${state.reason}). Nothing was exported.`)
  const reason = reportOf(state).reason ?? "render_failed"
  return refuse("export_failed", "The editor page could not start the export.", { reason })
}

export function createExportFlow(deps: ExportFlowDeps): ExportFlow {
  const { clock } = deps
  let server: ExportServer | null = null
  let held: Held | null = null
  let waiting: ExportWaiting | null = null
  const reporters = new Set<ExportReporter>()
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of [...listeners]) listener()
  }
  const setWaiting = (next: ExportWaiting | null) => {
    if (waiting === next) return
    waiting = next
    changed()
  }

  const reporterOf = (exportId: string, owner: ExportServer): ExportReporter => {
    const reporter = createExportReporter({
      // Only to the session that started it: none once that session is over here.
      post: (body) => (server === owner ? owner.report(exportId, body) : null),
      // The server ended it (or does not know it): a page still running it is told to stop, and it is let go here.
      onOver: () => {
        const h = held
        if (!h || h.exportId !== exportId) return
        if (h.phase === "starting" || h.phase === "going") cancelOnPage(exportId)
        release(h)
      },
      now: () => clock.now(),
      setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
      clearTimeout: (handle) => clock.clearTimeout(handle),
    })
    reporters.add(reporter)
    return reporter
  }

  /** The export is no longer held here (its report may still be going out). */
  const release = (h: Held) => {
    if (held !== h) return
    held = null
    clock.clearTimeout(h.graceTimer)
    clock.clearTimeout(h.waitTimer)
    h.first?.(null)
    h.first = null
    if (waiting?.exportId === h.exportId) waiting = null
    changed()
  }

  const tellPage = (h: Held) =>
    deps.post(NODARO_AGENT_EXPORT, { exportId: h.exportId, expectRevision: h.start.expectRevision, size: h.start.size, quality: h.start.quality, clientName: h.server.clientName })
  const cancelOnPage = (exportId: string) => deps.post(NODARO_AGENT_EXPORT_CANCEL, { exportId })

  /** The page's first state for `h`, or null when none came within `ms`. */
  const firstState = (h: Held, ms: number) =>
    new Promise<PageState | null>((resolve) => {
      const timer = clock.setTimeout(() => {
        if (h.first !== settle) return
        h.first = null
        resolve(null)
      }, Math.max(0, ms))
      const settle = (state: PageState | null) => {
        clock.clearTimeout(timer)
        resolve(state)
      }
      h.first = settle
    })

  /** A state the page sent for the export going: reported, and the export let go at its end. */
  const take = (h: Held, state: PageState) => {
    h.reporter.update(reportOf(state))
    if (isEnd(state.state)) release(h)
  }

  const runBusy = (): boolean => {
    const controls = deps.runs?.controls()
    return !!controls && (controls.held() !== null || controls.personBusy?.() === true)
  }

  /** A rejoined panel's question to the page: settled by its answer (a state, or none). */
  let asking: ((state: PageState | null) => void) | null = null

  const onMessage = (event: MessageEvent) => {
    if (event.source !== deps.parent() || event.origin !== deps.origin) return
    const data = event.data as { type?: unknown; payload?: unknown } | null
    if (!data || typeof data !== "object") return
    if (data.type === NODARO_AGENT_EXPORT_NONE && asking) return void asking(null)
    if (data.type !== NODARO_AGENT_EXPORT_STATE) return
    const state = readPageState(data.payload)
    if (state && asking && !held) return void asking(state)
    const h = held
    if (!state || !h || state.exportId !== h.exportId) return
    // Nothing went to the page yet: nothing it says of this export counts.
    if (h.phase === "awaiting_person" || h.phase === "allowing") return
    if (h.first) {
      const first = h.first
      h.first = null
      first(state)
      return
    }
    take(h, state)
  }

  /** The page's answer to an export the person allowed: reported as it goes, or as not started. */
  async function startAllowed(h: Held) {
    tellPage(h)
    const first = await firstState(h, deps.startWaitMs ?? EXPORT_START_WAIT_MS)
    if (held !== h) return
    if (!first) {
      cancelOnPage(h.exportId)
      h.reporter.update({ state: "failed", reason: "export_not_started" })
      release(h)
      return
    }
    h.phase = "going"
    take(h, first)
  }

  const stopAll = () => {
    const h = held
    if (h && (h.phase === "starting" || h.phase === "going")) cancelOnPage(h.exportId)
    for (const reporter of reporters) reporter.drop()
    reporters.clear()
    if (h) release(h)
  }

  return {
    setServer: (next) => {
      server = next
    },
    async start(input, waitMs) {
      const owner = server
      if (!owner) return refuse("tab_left_session", "The editor tab holds no session for this export. Nothing was exported.")
      if (held) return refuse("export_busy", "The editor tab is already exporting for this session.", { exportId: held.exportId })
      if (runBusy()) return refuse("run_busy", "An Edit with AI run is going in the editor tab. Nothing was exported.")
      const h: Held = { exportId: input.exportId, start: input, server: owner, reporter: reporterOf(input.exportId, owner), phase: "starting", first: null, graceTimer: null, waitTimer: null }
      held = h
      if (input.awaitingPerson) {
        h.phase = "awaiting_person"
        // The person's time to answer: then the question closes (the server has ended it `expired`; nothing is reported).
        if (input.waitMs !== undefined) {
          h.waitTimer = clock.setTimeout(() => {
            if (held === h && h.phase === "awaiting_person") release(h)
          }, input.waitMs)
        }
        setWaiting({ exportId: h.exportId, clientName: owner.clientName })
        deps.runs?.needsYou(`export:${h.exportId}`)
        return { ok: true, value: { exportId: h.exportId, state: "awaiting_person" } }
      }
      changed()
      tellPage(h)
      const first = await firstState(h, waitMs)
      if (held !== h) return refuse("export_not_started", "The export was let go before the editor page started it.")
      if (!first) {
        // Never left unknown: the page is told to drop it, and it is not this tab's any more.
        cancelOnPage(h.exportId)
        release(h)
        return refuse("export_not_started", "The editor page did not start the export in time. It was cancelled.")
      }
      if (first.state === "failed") {
        release(h)
        return pageRefusal(first)
      }
      if (first.state === "cancelled") {
        release(h)
        return refuse("export_failed", "The editor page cancelled the export as it started.", { reason: "page_refused" })
      }
      h.phase = "going"
      take(h, first)
      return { ok: true, value: { exportId: h.exportId, state: "rendering" } }
    },
    cancel(exportId) {
      const h = held
      if (!h || h.exportId !== exportId) return refuse("export_not_found", "The editor tab does not hold that export.", { exportId })
      if (h.phase === "awaiting_person" || h.phase === "allowing") {
        // Never told to the page: the question closes, and the export ends here.
        h.reporter.update({ state: "cancelled", by: "agent" })
        release(h)
        return { ok: true, value: { exportId, state: "cancelling" } }
      }
      cancelOnPage(exportId)
      // A page that never ends it does not hold the tab forever.
      if (h.graceTimer === null) {
        h.graceTimer = clock.setTimeout(() => {
          if (held !== h) return
          h.reporter.update({ state: "cancelled", by: "agent" })
          release(h)
        }, deps.cancelGraceMs ?? EXPORT_CANCEL_GRACE_MS)
      }
      return { ok: true, value: { exportId, state: "cancelling" } }
    },
    held: () => held?.exportId ?? null,
    waiting: () => waiting,
    async allow(exportId) {
      const h = held
      if (!h || h.exportId !== exportId || h.phase !== "awaiting_person") return "gone"
      // The person's own run took the panel meanwhile: declined, as the run dialog declines a run then (not a Not now).
      if (runBusy()) {
        h.reporter.update({ state: "declined", by: "person", reason: "person_busy" })
        release(h)
        return "gone"
      }
      h.phase = "allowing"
      let answer: ApiResult<{ readonly state: string }>
      try {
        answer = await h.server.allow(exportId)
      } catch {
        answer = { ok: false, status: 0, code: "network", transient: true }
      }
      if (held !== h) return "gone"
      if (answer.ok && answer.value.state === "starting") {
        h.phase = "starting"
        setWaiting(null)
        // Allowed, but the person's own run took the panel first: it never starts, and is declined.
        if (runBusy()) {
          h.reporter.update({ state: "declined", by: "person", reason: "person_busy" })
          release(h)
          return "gone"
        }
        void startAllowed(h)
        return "taken"
      }
      if (!answer.ok && answer.transient) {
        h.phase = "awaiting_person"
        return "failed"
      }
      // The server no longer has it waiting (ended, not found, or the session over): nothing to start here.
      release(h)
      return "gone"
    },
    decline(exportId) {
      const h = held
      if (!h || h.exportId !== exportId || h.phase !== "awaiting_person") return
      h.reporter.update({ state: "declined", by: "person" })
      release(h)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    attach() {
      deps.window.addEventListener("message", onMessage as EventListener)
      const read = () => held?.exportId ?? null
      deps.runs?.setExportHeld(read)
      return () => {
        deps.window.removeEventListener("message", onMessage as EventListener)
        deps.runs?.setExportHeld(null)
      }
    },
    stop() {
      stopAll()
    },
    switchedOff() {
      stopAll()
    },
    async resume(pageCanExport) {
      const owner = server
      if (!owner || held || !pageCanExport) return held?.exportId ?? null
      const state = await new Promise<PageState | null>((resolve) => {
        const timer = clock.setTimeout(() => settle(null), EXPORT_RESUME_WAIT_MS)
        const settle = (value: PageState | null) => {
          clock.clearTimeout(timer)
          asking = null
          resolve(value)
        }
        asking = settle
        deps.post(NODARO_AGENT_EXPORT_QUERY, {})
      })
      // Taken meanwhile (an agent's start), or the session changed: what is held now is what the server is told.
      const now = held as Held | null
      if (!state || now || server !== owner) return now?.exportId ?? null
      // The page still runs it, or ended it while the panel reloaded: taken over, and its reports go on. An end is
      // reported, then let go; its id is still told the server, so the export is not ended interrupted before the
      // end lands (one the server already ended stays ended: the report is refused).
      const start: ExportStart = { exportId: state.exportId, expectRevision: 0, size: "project", quality: "high", awaitingPerson: false }
      const h: Held = { exportId: state.exportId, start, server: owner, reporter: reporterOf(state.exportId, owner), phase: "going", first: null, graceTimer: null, waitTimer: null }
      held = h
      changed()
      take(h, state)
      return state.exportId
    },
  }
}
