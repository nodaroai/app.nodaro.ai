/**
 * The run port: how an agent session hands an Edit with AI run to the panel
 * beside it, and how the panel reports it back. The framed page
 * (`/embed/edit-with-ai`) makes one, as it makes the presence board, and hands
 * it to both: the panel registers its run controls on it (`register`), and the
 * agent session's run commands call them (`agent-runs.ts`). A panel with no
 * port (the workflow editor's own) takes no agent runs, and a session whose
 * panel registered nothing answers every run command `run_unavailable_here`.
 *
 * The live session puts its server calls here (`setServer`) for as long as it
 * holds the session: the panel posts a run's state, the person's limit and its
 * own run through them, and names an agent run's job requests with their
 * headers. The panel secret stays in the session's closures; it is never a
 * value here.
 *
 * Whether the server offers agent runs is learned from the session's
 * heartbeats (`agentRuns`): unknown until one answers, then on or off. Nothing
 * is posted to a run route unless it is known on (where it is off, none is
 * registered), and when it turns off the panel stops every run an agent
 * started, never the person's own.
 *
 * The session's spending limit for agent runs is kept here as the server last
 * told it (the pairing or rejoin, a heartbeat, a run's end, the person's Allow,
 * or their lowering or clearing it): one figure the panel's limit line shows.
 * It is never what a start may spend (the server decides that). A new session
 * (or none) knows none until the server says.
 *
 * The port also keeps the videos an agent added to the editor (their media id,
 * address and name, from the session's own `add_media`), so a run can be asked
 * on one: an agent never gives an address. And it holds the gate that keeps an
 * agent's edits to a run's safe points (`run/gate.ts`).
 *
 * The page's agent exports (`export-flow.ts`) say here which export they hold,
 * so an agent's run does not start while one waits or goes; they read here
 * whether a run is held (`controls().held()`, `personBusy()`).
 */
import type { AiPanelVideo } from "@nodaro/shared/media"
import type { ApiResult, LimitState } from "./agent-api"
import { createEditGate, type EditGate, type GateClock } from "../run/gate"
import type { AgentRunPlan } from "./run-plan"
import type { RunReport } from "./run-reporter"
import type { TabQuoteAnswer } from "./run-quote"

export type { LimitState }

/** The quote a start names, as the server priced it. */
export interface ServerQuote {
  readonly quoteId: string
  readonly plan: AgentRunPlan
  readonly asked: string | null
  readonly video: { readonly mediaId: string; readonly name: string; readonly seconds: number } | null
  readonly parts: ReadonlyArray<{ readonly part: string; readonly credits: number; readonly estimate: boolean; readonly price: unknown }>
  readonly willDo: ReadonlyArray<{ readonly step: string }>
  readonly cannot: ReadonlyArray<{ readonly step: string; readonly why: string }>
  readonly alreadyDone: readonly string[]
  readonly total: number
  readonly estimate: boolean
}

/** What the live session lets the panel call on the server, for its own session. */
export interface RunServer {
  /** The app the session's agent connected with, as it may be shown ("" when it cannot be). */
  readonly clientName: string
  /** A run's report; its end is answered the person's limit after what the run did not use was given back. */
  report(runId: string, body: RunReport): Promise<ApiResult<{ readonly limit: LimitState } | null>>
  limit(credits: number, runId: string): Promise<ApiResult<{ readonly limit: LimitState; readonly starting: boolean }>>
  /** The person's limit line: the limit lowered to `credits`, or cleared (`null`). Never raises it. */
  lowerLimit(credits: number | null): Promise<ApiResult<{ readonly limit: LimitState }>>
  heldRun(runId: string | null): Promise<ApiResult<unknown>>
  personRun(on: boolean): Promise<ApiResult<null>>
  /** The headers each job request of an agent's run carries: the panel and the run. */
  jobHeaders(runId: string): Readonly<Record<string, string>>
}

/** A refusal the panel answers a run command with (the codes the server takes from a tab). */
export interface RunRefusal {
  readonly code: string
  readonly message: string
  readonly details?: Readonly<Record<string, unknown>>
}

export type RunAnswer<T> = { readonly ok: true; readonly value: T } | ({ readonly ok: false } & RunRefusal)

/** What the panel registers: everything an agent's run commands ask of it. */
export interface RunControls {
  quote(plan: AgentRunPlan, video: string | null): Promise<RunAnswer<TabQuoteAnswer>>
  start(input: { readonly runId: string; readonly quote: ServerQuote; readonly awaitingPerson: boolean; readonly limit: LimitState }): Promise<RunAnswer<{ readonly state: string }>>
  answer(runId: string, questionId: string, yes: boolean): RunAnswer<null>
  stop(runId: string): RunAnswer<null>
  /** The agent run the panel holds now (waiting for the person, or going), if any. */
  held(): string | null
  /** Runs are off, or the session ended: every run an agent started stops now, and nothing more is posted for it. */
  stopAgentRuns(): void
  /** The person's own run is going, or the panel is busy with their edit (none: unknown, taken as not). */
  personBusy?(): boolean
}

export type RunsOffered = "unknown" | "on" | "off"

export interface RunPort {
  /** The panel's controls (one panel at a time); answers the unregister. */
  register(controls: RunControls): () => void
  controls(): RunControls | null
  /** The live session's server calls, or none. */
  setServer(server: RunServer | null): void
  server(): RunServer | null
  /** What the latest heartbeat said of agent runs. */
  setOffered(offered: RunsOffered): void
  offered(): RunsOffered
  /** The server calls, only while agent runs are known on. */
  liveServer(): RunServer | null
  /** The session's spending limit as the server last told it (null: not told, or another session). */
  setLimit(limit: LimitState | null): void
  limit(): LimitState | null
  /** A video an agent added to the editor (from the session's own add). */
  addVideo(video: { readonly mediaId: string; readonly url: string; readonly name: string }): void
  /** The videos agents added, while agent runs are known on (none otherwise). */
  agentVideos(): readonly AgentVideo[]
  /** The page is asked to show the panel, once per `key` (a run waiting for the person, a run's question). */
  needsYou(key: string): void
  /** Whether the page shows the panel now (its latest word; true when it has not said). */
  panelShown(): boolean
  /** The page said again what is on screen: listeners hear of it (a dialog's wait for Allow starts over). */
  layoutChanged(): void
  /** Whatever changed (controls, server, offered, videos, layout): the listener is called. */
  subscribe(listener: () => void): () => void
  /** Only the page saying again what is on screen (`layoutChanged`): the listener is called. */
  onLayout(listener: () => void): () => void
  readonly gate: EditGate
  /** Where the page's agent exports say which export they hold (`export-flow.ts`); null: none can be held here. */
  setExportHeld(held: (() => string | null) | null): void
  /** The agent export held now (waiting for the person, or going): an agent's run cannot start meanwhile. */
  exportHeld(): string | null
}

export interface AgentVideo extends AiPanelVideo {
  readonly mediaId: string
}

const NO_VIDEOS: readonly AgentVideo[] = []

export function createRunPort({ clock, needsYou, panelShown }: { readonly clock: GateClock; readonly needsYou?: () => void; readonly panelShown?: () => boolean }): RunPort {
  let controls: RunControls | null = null
  let server: RunServer | null = null
  let offered: RunsOffered = "unknown"
  let limit: LimitState | null = null
  let videos: readonly AgentVideo[] = []
  let shownVideos: readonly AgentVideo[] = NO_VIDEOS
  let exportHeld: (() => string | null) | null = null
  const asked = new Set<string>()
  const listeners = new Set<() => void>()
  const layoutListeners = new Set<() => void>()
  const changed = () => {
    shownVideos = offered === "on" && videos.length > 0 ? videos : NO_VIDEOS
    for (const listener of [...listeners]) listener()
  }
  return {
    register: (next) => {
      controls = next
      changed()
      return () => {
        if (controls !== next) return
        controls = null
        changed()
      }
    },
    controls: () => controls,
    setServer: (next) => {
      if (server === next) return
      server = next
      // A new session (or none) has said nothing of runs yet, nor of its limit.
      offered = "unknown"
      limit = null
      changed()
    },
    server: () => server,
    setOffered: (next) => {
      if (offered === next) return
      offered = next
      changed()
    },
    offered: () => offered,
    liveServer: () => (offered === "on" ? server : null),
    setLimit: (next) => {
      if (sameLimit(limit, next)) return
      limit = next
      changed()
    },
    limit: () => limit,
    addVideo: (video) => {
      videos = [...videos.filter((v) => v.mediaId !== video.mediaId), { mediaId: video.mediaId, url: video.url, name: video.name }]
      changed()
    },
    agentVideos: () => shownVideos,
    needsYou: (key) => {
      if (asked.has(key)) return
      asked.add(key)
      needsYou?.()
    },
    panelShown: () => panelShown?.() ?? true,
    layoutChanged: () => {
      for (const listener of [...layoutListeners]) listener()
      changed()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    onLayout: (listener) => {
      layoutListeners.add(listener)
      return () => {
        layoutListeners.delete(listener)
      }
    },
    gate: createEditGate(clock),
    setExportHeld: (next) => {
      exportHeld = next
    },
    exportHeld: () => exportHeld?.() ?? null,
  }
}

/** Whether two limits say the same: a heartbeat that repeats the figure changes nothing on screen. */
function sameLimit(a: LimitState | null, b: LimitState | null): boolean {
  if (a === null || b === null) return a === b
  return a.set === b.set && a.credits === b.credits && a.spent === b.spent && a.left === b.left
}
