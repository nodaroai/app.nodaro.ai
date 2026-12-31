/**
 * The framed panel's side of one agent session, without React: pairing from
 * INIT's `agentLink`, rejoining from its `agentRejoin`, and while connected
 * the command stream, the heartbeats and the commands.
 *
 * - Nothing starts without a link or a rejoin in INIT, a signed-in person,
 *   and an editor that takes agent commands (`agent-session`). An editor
 *   without it is refused (`editor_too_old`); one that has not said yet is
 *   waited for.
 * - One attempt per link or rejoin and person: a repeated INIT carrying the
 *   same one is the same attempt. A link while another session is held is
 *   refused (`tab_busy`). Attempts the network or the store did not answer
 *   are tried again, waiting longer each time; only a final refusal is posted.
 *   An expired sign-in is tried a few times only, then refused (`signed_out`).
 * - After every pairing and rejoin, the page is handed the new rejoin
 *   credential (`NODARO_AGENT_REJOIN`) before it hears `connected`.
 * - The project: a session holds the one its pairing or rejoin named; none
 *   held adopts the first one the page names; the tab showing no project (a
 *   saved version) keeps the session but refuses commands, and heartbeats keep
 *   naming the held project; another project ends the session
 *   (`project_changed`), at once when the page moved while pairing.
 * - Disconnect ends the session, and so does every end this tab starts: the
 *   link, the credentials and the session it ended are never tried again
 *   here, whoever is signed in. Unmounting never does: a reload rejoins.
 * - Another person signing in to the tab ends the session started for the
 *   first, live or still connecting, as their Disconnect would
 *   (`disconnected_in_tab`); the server takes that end on the session's panel
 *   secret, whoever is signed in by then. Being signed out for a while ends
 *   nothing.
 *
 * - Pairing, rejoining and every heartbeat say the command kinds this panel
 *   runs and whether its view draws the crew now (`drawsCrew`).
 * - The session's crew (from pairing or rejoin, then the stream's
 *   `editor_crew`) is drawn in the editor through `stage` (`agent-crew.ts`),
 *   and goes from it the moment the session ends here.
 * - With the page's run port (`run-port.ts`) and the panel's run controls
 *   registered on it, the run kinds are listed too, and the port is handed the
 *   session's server calls. A heartbeat that lists them learns whether the
 *   server offers agent runs (`agentRuns: "off"` says not; so does the stream's
 *   `editor_agent_runs_off`): where it is off, every run an agent started stops
 *   at once, never the person's own. After a rejoin, once runs are known on,
 *   the server is told which run this page still holds (none after a reload),
 *   and ends the one it lost. The session's end stops the agent's runs too.
 *   Where they are on, the pairing, the rejoin and every such heartbeat say
 *   the session's spending limit (`runLimit`): handed to the port, for the
 *   panel's limit line.
 * - With the page's export flow (`export-flow.ts`), the export kinds are
 *   listed too, and the flow is handed the session's server calls while it is
 *   held. After a rejoin the server is told which export this page still holds
 *   (none after a reload), once. The session's end cancels a started export.
 *
 * The panel secret and the rejoin credential live in this object only.
 */
import { EDITOR_PANEL_HEADER, EDITOR_RUN_HEADER, type AgentApi, type ApiResult, type PanelGrant, type TabSays, type VersionSaid } from "./agent-api"
import { RUN_COMMAND_KINDS } from "./agent-runs"
import { EXPORT_COMMAND_KINDS } from "./agent-exports"
import type { ExportFlow, ExportServer } from "./export-flow"
import type { RunPort, RunServer } from "./run-port"
import { COMMAND_KINDS_RUN, createCommandRunner, type AgentActivity, type CommandRunner } from "./agent-commands"
import { createSessionCrew, type CrewCard, type CrewStage, type SessionCrew } from "./agent-crew"
import { AGENT_EXPORT_CAPABILITY, AGENT_SESSION_CAPABILITY, NODARO_AGENT_REJOIN, NODARO_AGENT_STATE, type AgentStateWord, type FramedInit } from "./agent-protocol"
import { createHeartbeat, runAgentStream, type Clock, type Heartbeat } from "./agent-stream"
import { createBatchStacks, type BatchStacks } from "./batch-stacks"
import type { AgentEditorLink } from "./command-kit"
import { composeSheet } from "./contact-sheet"
import { fetchMedia } from "./media-fetch"

export type AgentSessionView =
  | { readonly phase: "idle" }
  | { readonly phase: "connecting" }
  | {
      readonly phase: "connected"
      readonly clientName: string
      readonly agentName: string | null
      readonly grant: "read" | "edit"
      /** The agents with a batch this tab can still undo. */
      readonly agents: readonly string[]
      readonly lastAction: AgentActivity | null
      /** Another agent's link was refused while this one is connected. */
      readonly notice: "tab_busy" | null
      /** The agents the session declared, as their cards show them. */
      readonly crew: readonly CrewCard[]
    }
  | { readonly phase: "refused"; readonly code: string }
  | { readonly phase: "ended"; readonly reason: string }

export interface AgentSessionDeps {
  readonly api: AgentApi
  /** A message to the page that frames the panel. */
  readonly post: (type: string, payload: Record<string, unknown>) => void
  readonly link: AgentEditorLink
  readonly clock: Clock
  readonly onChange: (view: AgentSessionView) => void
  readonly fetchMedia?: typeof fetchMedia
  readonly composeSheet?: typeof composeSheet
  readonly newId?: () => string
  /** Where the crew is drawn: the presence board's agent layer and the editor's log (none: nothing is drawn). */
  readonly stage?: CrewStage
  /** Whether the person sees the crew now, in the panel or in the editor, from the page's latest INIT (`crew-drawn.ts`). */
  readonly drawsCrew?: (init: FramedInit | null) => boolean
  /** Calls its listener once notes may be drawn (the first line went to the editor's log); returns the stop. */
  readonly watchNotes?: (listener: () => void) => () => void
  /** The panel's words for an agent the session did not declare, in the person's language. */
  readonly outsideName?: () => string
  /** Whether an agent's note may be drawn now, the editor never logging it (none: always). */
  readonly notesShown?: () => boolean
  /** The page's run port: agent-started Edit with AI runs in the panel beside it (none: no runs here). */
  readonly runs?: RunPort
  /** The page's agent exports (none: no exports here). */
  readonly exports?: ExportFlow
}

export interface AgentSession {
  /** Every INIT, with who is signed in (null: nobody yet). */
  update(init: FramedInit, userId: string | null): void
  disconnect(): void
  /** The panel is going away: stops everything, ends nothing. */
  dispose(): void
  /** What is on screen may have changed (the frame shown or hidden): a changed `drawsCrew` goes out at once. */
  recheck(): void
  view(): AgentSessionView
}

const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 20_000, 30_000] as const
/** A rejoin waiting for the page to name its project tries again this often too. */
const PROJECT_WAIT_MS = 15_000
const END_TRIES = 5
/** An expired sign-in is tried this many times (it may be refreshed meanwhile), then refused. */
const SIGN_IN_TRIES = 3
const REASON_MAX = 64
const NO_STAGE: CrewStage = { presence: () => undefined, activity: () => undefined }
const WITH_RUN_KINDS: readonly string[] = [...COMMAND_KINDS_RUN, ...RUN_COMMAND_KINDS]
const WITH_EXPORT_KINDS: readonly string[] = [...COMMAND_KINDS_RUN, ...EXPORT_COMMAND_KINDS]
const WITH_BOTH_KINDS: readonly string[] = [...WITH_RUN_KINDS, ...EXPORT_COMMAND_KINDS]
/** The waits before the run this page holds is told again after a rejoin (the last one repeats). */
const HELD_RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const

interface Attempt {
  readonly key: string
  readonly kind: "link" | "rejoin"
  readonly secret: string
  readonly sessionId?: string
  started: boolean
  cancelled: boolean
  wake: (() => void) | null
  /** Who was signed in when it started. */
  user: string | null
}

interface Live {
  readonly sessionId: string
  readonly secret: string
  readonly grant: PanelGrant
  /** The link or credential the session was paired or rejoined with. */
  readonly origin: string
  /** Who was signed in when it was paired or rejoined. */
  readonly user: string | null
  held: string | null
  readonly stacks: BatchStacks
  readonly runner: CommandRunner
  readonly heartbeat: Heartbeat
  readonly stream: { stop(): void }
  readonly crew: SessionCrew
  lastAction: AgentActivity | null
  notice: "tab_busy" | null
  /** Rejoined: the run this page holds is told once runs are known on (`heldRun`), until the server took it. */
  tellHeld: "no" | "due" | "telling"
}

export function createAgentSession(deps: AgentSessionDeps): AgentSession {
  const { api, clock } = deps
  let init: FramedInit | null = null
  let userId: string | null = null
  let project: string | null = null
  let attempt: Attempt | null = null
  let live: Live | null = null
  let view: AgentSessionView = { phase: "idle" }
  let disposed = false
  const tried = new Set<string>()
  /** Links, credentials and session ids of the sessions this tab ended: never tried again, whoever is signed in. */
  const declined = new Set<string>()
  const decline = (...values: ReadonlyArray<string | undefined>) => {
    for (const value of values) if (value) declined.add(value)
  }

  const show = (next: AgentSessionView) => {
    view = next
    if (!disposed) deps.onChange(next)
  }
  const tell = (state: AgentStateWord, extra: { clientName?: string; reason?: string } = {}) => {
    if (disposed) return
    deps.post(NODARO_AGENT_STATE, { state, ...(extra.clientName ? { clientName: extra.clientName } : {}), ...(extra.reason ? { reason: extra.reason.slice(0, REASON_MAX) } : {}) })
  }
  const showLive = () => {
    if (!live) return
    show({ phase: "connected", clientName: live.grant.clientName, agentName: live.grant.agentName, grant: live.grant.grant, agents: live.stacks.agents(), lastAction: live.lastAction, notice: live.notice, crew: live.crew.cards() })
  }
  const capabilities = () => init?.capabilities ?? []
  const drawsCrewNow = () => deps.drawsCrew?.(init) ?? false
  /** What the last pairing, rejoin or heartbeat said of `drawsCrew`. */
  let saidDraws: boolean | null = null
  /** The panel can carry out agent runs: the port has its run controls. */
  const runsServed = () => !!deps.runs?.controls()
  let saidRuns: boolean | null = null
  const tabSays = (): TabSays => {
    saidDraws = drawsCrewNow()
    saidRuns = runsServed()
    const kinds = deps.exports ? (saidRuns ? WITH_BOTH_KINDS : WITH_EXPORT_KINDS) : saidRuns ? WITH_RUN_KINDS : COMMAND_KINDS_RUN
    return { commandKinds: kinds, drawsCrew: saidDraws }
  }
  /**
   * What the person chose for the version the agent's link named, said with the pairing only (the server keeps it
   * from then on), when the page said it: nothing at all otherwise, so the body is as before.
   */
  const versionSaid = (): VersionSaid =>
    init?.agentVersionOutcome
      ? {
          versionOutcome: init.agentVersionOutcome,
          ...(init.agentVersionOutcome === "not_restored" && init.agentVersionReason ? { versionReason: init.agentVersionReason } : {}),
          ...(init.agentVersion !== undefined ? { version: init.agentVersion } : {}),
        }
      : {}
  /** A `drawsCrew`, or run kinds, other than the ones last said go out with a heartbeat as soon as one may. */
  const recheck = () => {
    if (live && saidDraws !== null && (drawsCrewNow() !== saidDraws || runsServed() !== saidRuns)) live.heartbeat.soonest()
  }
  const unwatchRuns = deps.runs?.subscribe(() => {
    if (!disposed) recheck()
  })
  /** Agent runs are off on the server: every run an agent started stops now, never the person's own; no limit is shown. */
  const runsOff = () => {
    deps.runs?.setOffered("off")
    deps.runs?.setLimit(null)
    deps.runs?.controls()?.stopAgentRuns()
  }

  const wait = (ms: number, owner: Attempt) =>
    new Promise<void>((resolve) => {
      const timer = clock.setTimeout(() => {
        owner.wake = null
        resolve()
      }, ms)
      owner.wake = () => {
        clock.clearTimeout(timer)
        owner.wake = null
        resolve()
      }
    })

  async function endOnServer(sessionId: string, secret: string, reason: "disconnect" | "project_changed") {
    for (let tries = 0; tries < END_TRIES; tries += 1) {
      const result = await api.end(sessionId, secret, reason)
      if (result.ok || !result.transient) return
      await new Promise<void>((resolve) => clock.setTimeout(resolve, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]!))
    }
  }

  function stopLive() {
    if (!live) return
    // The session's agent runs stop with it, and nothing more is posted for them; so does its export.
    deps.runs?.controls()?.stopAgentRuns()
    deps.runs?.setServer(null)
    deps.exports?.stop()
    deps.exports?.setServer(null)
    live.crew.stop()
    live.stream.stop()
    live.heartbeat.stop()
    live.runner.stop()
    live = null
  }

  /** The session is over for this tab (the server, the agent or the person ended it). */
  function ended(reason: string) {
    live?.crew.clear()
    stopLive()
    tell("ended", { reason })
    show({ phase: "ended", reason })
  }

  /** A refusal while connected that says the session is over, else null. */
  function endReasonOf(result: ApiResult<unknown>): string | null {
    if (result.ok) return null
    if (result.status === 410) return result.reason ?? "ended"
    if (result.status === 403 && result.code === "not_this_panel") return "not_this_panel"
    if (result.status === 404) return "session_not_found"
    return null
  }

  /** The live session's own end, started here: it is ended on the server and never rejoined from this tab. */
  function endLive(reason: "disconnected_in_tab" | "project_changed") {
    if (!live) return
    const { sessionId, secret, origin, grant } = live
    decline(sessionId, origin, grant.rejoinToken)
    ended(reason)
    void endOnServer(sessionId, secret, reason === "project_changed" ? "project_changed" : "disconnect")
  }

  /**
   * A pairing or rejoin answered: `origin` is the link or credential it was made with, `requested` the project it
   * named. When the page has moved to another project meanwhile, the session is ended at once rather than held for
   * the wrong one.
   */
  function connect(grant: PanelGrant, origin: string, requested: string | null, user: string | null, rejoined = false) {
    attempt = null
    if (requested && project && project !== requested) {
      decline(grant.sessionId, origin, grant.rejoinToken)
      tell("ended", { reason: "project_changed" })
      show({ phase: "ended", reason: "project_changed" })
      void endOnServer(grant.sessionId, grant.panelSecret, "project_changed")
      return
    }
    const stacks = createBatchStacks()
    const sessionId = grant.sessionId
    const secret = grant.panelSecret
    const reported = () => {
      if (live && !live.held && project) live.held = project
      return live?.held ?? project
    }
    const crew = createSessionCrew({
      stage: deps.stage ?? NO_STAGE,
      clock,
      capabilities,
      outsideName: () => deps.outsideName?.() ?? "",
      ...(deps.notesShown ? { notesShown: deps.notesShown } : {}),
      ...(deps.watchNotes ? { watchNotes: deps.watchNotes } : {}),
      onChange: () => {
        if (live?.sessionId === sessionId) showLive()
      },
    })
    const runner = createCommandRunner({
      link: deps.link,
      crew,
      showEdits: grant.crewOn === true,
      grant: grant.grant,
      capabilities,
      projectOpen: () => !live?.held || project === live.held,
      reply: (body, options) => api.reply(sessionId, secret, body, options),
      media: (body) => api.media(sessionId, secret, body),
      stacks,
      importing: new Set<string>(),
      clock,
      fetchMedia: deps.fetchMedia ?? fetchMedia,
      composeSheet: deps.composeSheet ?? composeSheet,
      newId: deps.newId ?? (() => crypto.randomUUID()),
      ...(deps.runs ? { runs: deps.runs } : {}),
      ...(deps.exports ? { exports: deps.exports } : {}),
      pageAbilities: () => init?.pageAbilities ?? [],
      onActivity: (activity) => {
        if (!live || live.sessionId !== sessionId) return
        live.lastAction = activity
        live.notice = null
        showLive()
      },
    })
    const heartbeat = createHeartbeat({
      clock,
      send: async (streamId) => {
        const says = tabSays()
        const listedRuns = saidRuns === true
        const result = await api.heartbeat(sessionId, secret, { projectId: reported(), streamId, ...says })
        const over = endReasonOf(result)
        if (over && live?.sessionId === sessionId) ended(over)
        // Exports turned off on the server: every export an agent started is cancelled here.
        if (!over && result.ok && result.value.agentExport === "off" && live?.sessionId === sessionId) deps.exports?.switchedOff()
        if (over || !result.ok || live?.sessionId !== sessionId) return
        if (listedRuns) {
          heardRuns(result.value.agentRuns === "off")
          // The limit as it stands (an answer without one, as from an older server, leaves the last one said).
          if (result.value.agentRuns !== "off" && result.value.runLimit) deps.runs?.setLimit(result.value.runLimit)
        }
      },
    })
    /**
     * After a rejoin, the run this page still holds (none after a reload): told until the server takes it, so a run
     * the page lost never stays going there. Tried again while the session lasts, waiting longer each time.
     */
    const tellHeld = async () => {
      for (let tries = 0; live?.sessionId === sessionId && live.tellHeld === "telling" && !disposed; tries += 1) {
        const told = await api.heldRun(sessionId, secret, deps.runs?.controls()?.held() ?? null)
        if (live?.sessionId !== sessionId) return
        if (told.ok || !told.transient) {
          live.tellHeld = "no"
          return
        }
        await new Promise<void>((resolve) => clock.setTimeout(resolve, HELD_RETRY_MS[Math.min(tries, HELD_RETRY_MS.length - 1)]!))
      }
    }
    /** A heartbeat that listed the run kinds was answered: runs are on, or off. */
    const heardRuns = (off: boolean) => {
      if (off) return runsOff()
      deps.runs?.setOffered("on")
      if (live?.tellHeld === "due") {
        live.tellHeld = "telling"
        void tellHeld()
      }
    }
    const stream = runAgentStream({
      clock,
      open: (signal) => api.openStream(sessionId, secret, signal),
      callbacks: {
        onPing: (streamId) => heartbeat.ping(streamId),
        onCommand: (command) => {
          heartbeat.activity()
          runner.run(command)
        },
        onEnded: (reason) => {
          if (live?.sessionId === sessionId) ended(reason)
        },
        onRefused: (refusal) => {
          if (live?.sessionId === sessionId) ended(endReasonOf({ ok: false, ...refusal }) ?? refusal.code)
        },
        onCrew: (entries) => {
          if (live?.sessionId === sessionId) crew.declare(entries)
        },
        onRunsOff: () => {
          if (live?.sessionId === sessionId) runsOff()
        },
        onExportOff: () => {
          if (live?.sessionId === sessionId) deps.exports?.switchedOff()
        },
      },
    })
    live = { sessionId, secret, grant, origin, user, held: requested ?? project, stacks, runner, heartbeat, stream, crew, lastAction: null, notice: null, tellHeld: rejoined ? "due" : "no" }
    deps.runs?.setServer(runServerOf(api, sessionId, secret, grant.clientName))
    deps.exports?.setServer(exportServerOf(api, sessionId, secret, grant.clientName))
    // The session's limit, as the pairing or rejoin said it (the panel shows it once runs are known on).
    if (grant.runLimit) deps.runs?.setLimit(grant.runLimit)
    // The credential first: a reload a moment later rejoins with it.
    if (!disposed) deps.post(NODARO_AGENT_REJOIN, { sessionId, credential: grant.rejoinToken })
    tell("connected", { clientName: grant.clientName })
    showLive()
    // The crew the session already has rests at its homes; no move or gesture of before is played again.
    crew.declare(grant.crew)
    if (rejoined && deps.exports) void tellHeldExport(sessionId, secret, deps.exports)
  }

  /**
   * After a rejoin, the export this page still holds, told once (tried again only while the server did not answer).
   * A reloaded panel holds none itself: it asks the page first, and takes over an export the page still runs
   * (`ExportFlow.resume`), so the page's upload is never left without a panel and the server's slot never stuck.
   */
  async function tellHeldExport(sessionId: string, secret: string, exports: ExportFlow) {
    const held = await exports.resume((init?.pageAbilities ?? []).includes(AGENT_EXPORT_CAPABILITY))
    for (let tries = 0; live?.sessionId === sessionId && !disposed && api.heldExport; tries += 1) {
      const told = await api.heldExport(sessionId, secret, held)
      if (told.ok || !told.transient) return
      await new Promise<void>((resolve) => clock.setTimeout(resolve, HELD_RETRY_MS[Math.min(tries, HELD_RETRY_MS.length - 1)]!))
    }
  }

  async function run(current: Attempt) {
    for (let failures = 0, signIns = 0; !current.cancelled && !disposed; ) {
      const requested = project
      const result =
        current.kind === "link"
          ? await api.pair({ token: current.secret, projectId: requested, editorReady: true, ...tabSays(), ...versionSaid() })
          : await api.rejoin(current.sessionId!, { rejoinToken: current.secret, projectId: requested, editorReady: true, ...tabSays() })
      if (disposed) {
        // The panel went away meanwhile: the page still learns the newest credential, so a reload rejoins.
        if (result.ok) deps.post(NODARO_AGENT_REJOIN, { sessionId: result.value.sessionId, credential: result.value.rejoinToken })
        return
      }
      if (current.cancelled) {
        // Disconnected while connecting: a session that paired anyway is ended at once.
        if (result.ok) {
          decline(result.value.sessionId, result.value.rejoinToken)
          void endOnServer(result.value.sessionId, result.value.panelSecret, "disconnect")
        }
        return
      }
      if (result.ok) return connect(result.value, current.secret, requested, current.user, current.kind === "rejoin")
      signIns = result.status === 401 ? signIns + 1 : 0
      if (signIns >= SIGN_IN_TRIES) {
        attempt = null
        tell("refused", { reason: "signed_out" })
        show({ phase: "refused", code: "signed_out" })
        return
      }
      if (current.kind === "rejoin" && result.code === "project_mismatch" && project === null) {
        // The session holds a project the page has not named yet: wait for it.
        await wait(PROJECT_WAIT_MS, current)
        continue
      }
      if (result.transient) {
        const base = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]!
        failures += 1
        await wait(Math.max(base, result.retryAfterMs ?? 0), current)
        continue
      }
      attempt = null
      if (result.code === "session_ended") {
        tell("ended", { reason: result.reason ?? "ended" })
        show({ phase: "ended", reason: result.reason ?? "ended" })
      } else {
        tell("refused", { reason: result.code })
        show({ phase: "refused", code: result.code })
      }
      return
    }
  }

  function maybeStart() {
    const current = attempt
    if (!current || current.started || disposed) return
    const caps = capabilities()
    if (!userId || caps.length === 0) {
      if (view.phase !== "connecting") show({ phase: "connecting" })
      return
    }
    tried.add(current.key)
    if (!caps.includes(AGENT_SESSION_CAPABILITY)) {
      attempt = null
      tell("refused", { reason: "editor_too_old" })
      show({ phase: "refused", code: "editor_too_old" })
      return
    }
    current.started = true
    current.user = userId
    tell("connecting")
    show({ phase: "connecting" })
    void run(current)
  }

  function consider(next: FramedInit) {
    const who = userId ?? "-"
    const candidate: Attempt | null = next.agentLink
      ? { key: `${who}:link:${next.agentLink}`, kind: "link", secret: next.agentLink, started: false, cancelled: false, wake: null, user: null }
      : next.agentRejoin
        ? {
            key: `${who}:rejoin:${next.agentRejoin.sessionId}:${next.agentRejoin.credential}`,
            kind: "rejoin",
            secret: next.agentRejoin.credential,
            sessionId: next.agentRejoin.sessionId,
            started: false,
            cancelled: false,
            wake: null,
            user: null,
          }
        : null
    if (!candidate || tried.has(candidate.key) || attempt?.key === candidate.key) return
    // A link, credential or session this tab ended: the person's Disconnect holds.
    if (declined.has(candidate.secret) || (candidate.sessionId !== undefined && declined.has(candidate.sessionId))) return
    // The session this panel already holds or is rejoining, or the link it was paired with (seen again once the person changed).
    if (candidate.kind === "rejoin" && (live?.sessionId === candidate.sessionId || attempt?.sessionId === candidate.sessionId)) return
    if (live?.origin === candidate.secret) return
    const busy = live !== null || attempt?.started === true
    if (busy) {
      tried.add(candidate.key)
      // Another agent's link while one is connected; a rejoin of another session is not this tab's to answer.
      if (candidate.kind === "link") {
        tell("refused", { reason: "tab_busy" })
        if (live) {
          live.notice = "tab_busy"
          showLive()
        }
      }
      return
    }
    attempt = candidate
  }

  /** The connecting attempt is given up as the person's Disconnect: a pairing that lands anyway is ended (`run`). */
  function cancelAttempt() {
    if (!attempt) return
    decline(attempt.secret, attempt.sessionId)
    attempt.cancelled = true
    attempt.wake?.()
    attempt = null
    tell("ended", { reason: "disconnected_in_tab" })
    show({ phase: "ended", reason: "disconnected_in_tab" })
  }

  /** Someone other than the person it started for signed in to this tab: the session ends as that person's Disconnect would. */
  function onPerson(who: string) {
    if (live) {
      if (live.user !== who) endLive("disconnected_in_tab")
      return
    }
    if (attempt?.started && attempt.user !== who) cancelAttempt()
  }

  function onProject() {
    if (live) {
      if (live.held && project && project !== live.held) {
        endLive("project_changed")
        return
      }
      if (!live.held && project) live.held = project
    }
    if (project && attempt?.started) attempt.wake?.()
  }

  return {
    update(next, who) {
      if (disposed) return
      init = next
      if (who !== null) onPerson(who)
      userId = who
      if ("cloudProjectId" in next) {
        project = next.cloudProjectId ?? null
        onProject()
      }
      consider(next)
      maybeStart()
      recheck()
    },
    disconnect() {
      if (live) {
        endLive("disconnected_in_tab")
        return
      }
      cancelAttempt()
    },
    dispose() {
      disposed = true
      unwatchRuns?.()
      stopLive()
      attempt?.wake?.()
    },
    view: () => view,
    recheck: () => {
      if (!disposed) recheck()
    },
  }
}

/** The session's server calls a run needs, held in closures: the panel secret is never handed out as a value. */
function runServerOf(api: AgentApi, sessionId: string, secret: string, clientName: string): RunServer {
  return {
    clientName,
    report: (runId, body) => api.runReport(sessionId, secret, runId, body),
    limit: (credits, runId) => api.runLimit(sessionId, secret, { credits, runId }),
    lowerLimit: (credits) => api.runLimitLower(sessionId, secret, credits),
    heldRun: (runId) => api.heldRun(sessionId, secret, runId),
    personRun: (on) => api.personRun(sessionId, secret, on),
    jobHeaders: (runId) => ({ [EDITOR_PANEL_HEADER]: secret, [EDITOR_RUN_HEADER]: `${sessionId}/${runId}` }),
  }
}

/** The session's server calls an export needs, held in closures like a run's. */
function exportServerOf(api: AgentApi, sessionId: string, secret: string, clientName: string): ExportServer {
  const notHere = { ok: false, status: 404, code: "export_not_found", transient: false } as const
  return {
    clientName,
    report: (exportId, body) => api.exportReport?.(sessionId, secret, exportId, body) ?? Promise.resolve(notHere),
    allow: (exportId) => api.exportAllow?.(sessionId, secret, exportId) ?? Promise.resolve(notHere),
  }
}
