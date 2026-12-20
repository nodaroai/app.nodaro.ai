/**
 * The tab's side of an agent session's liveness: the command stream, read
 * until the session ends, and the heartbeats that keep the tab named live.
 *
 * A browser slows a hidden tab's timers (Chrome was measured at once a minute
 * about a minute after the tab was hidden) but keeps reading a stream the tab
 * holds. So the server pings the
 * stream every 10 s (`editor_ping { streamId, seq }`) and the heartbeat is
 * sent from the stream's own read of that ping (and of each command): one in
 * flight at a time, at most one every 8 s, naming the stream. A 10 s timer is
 * only a backstop. A stream that goes 45 s without a ping is aborted and
 * opened again (in a hidden tab Chrome was measured delivering the stream's
 * reads up to 30 s late, so a shorter wait would reopen healthy streams); a
 * dropped one is opened again after 1, 2, 5, then every 10 s.
 * A final refusal of the stream (another tab holds the session, it ended or
 * is gone) stops it for good. The session's crew comes as `editor_crew`, first
 * when the stream opens and again whenever the agent declares one. Where the
 * server stopped agent-started runs as the stream attached (runs turned off),
 * it says so once (`editor_agent_runs_off { interrupted }`), and the same for
 * exports (`editor_agent_export_off { interrupted }`). Any event this
 * panel does not know is let pass.
 */
import { SseHttpError } from "@/lib/sse-client"
import { refusalOf, type Refusal } from "./agent-api"
import { readCrew, type CrewEntry } from "../crew/crew-looks"

export interface Clock {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export const browserClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** At most one heartbeat this often from the stream's pings and commands. */
export const HEARTBEAT_MIN_GAP_MS = 8_000
/** The timer's own heartbeat, a backstop for when no ping arrives. */
export const HEARTBEAT_BACKSTOP_MS = 10_000
/** A stream with no ping for this long is opened again. */
export const PING_GAP_MS = 45_000
const RECONNECT_MS = [1_000, 2_000, 5_000, 10_000] as const

export interface Heartbeat {
  /** A ping read from stream `streamId`. */
  ping(streamId: string): void
  /** A command read from the stream. */
  activity(): void
  /**
   * Something the heartbeat says changed: one beat at the earliest moment the
   * gap allows (after a beat still in flight), never more than one waiting.
   */
  soonest(): void
  stop(): void
}

/** How often a beat asked for soon looks again while another is still in flight. */
const IN_FLIGHT_RECHECK_MS = 1_000

/** `send` posts one heartbeat naming the stream (null before the first ping) and settles when it is answered. */
export function createHeartbeat({ send, clock, minGapMs = HEARTBEAT_MIN_GAP_MS, backstopMs = HEARTBEAT_BACKSTOP_MS }: {
  readonly send: (streamId: string | null) => Promise<void>
  readonly clock: Clock
  readonly minGapMs?: number
  readonly backstopMs?: number
}): Heartbeat {
  let streamId: string | null = null
  let inFlight = false
  let lastSentAt = Number.NEGATIVE_INFINITY
  let timer: unknown = null
  let pending: unknown = null
  let stopped = false

  const arm = () => {
    if (stopped) return
    if (timer !== null) clock.clearTimeout(timer)
    timer = clock.setTimeout(() => {
      timer = null
      if (clock.now() - lastSentAt >= backstopMs) beat()
      else arm()
    }, backstopMs)
  }
  const beat = () => {
    if (stopped || inFlight) return
    inFlight = true
    lastSentAt = clock.now()
    arm()
    void send(streamId)
      .catch(() => undefined)
      .finally(() => {
        inFlight = false
      })
  }
  const soon = () => {
    if (clock.now() - lastSentAt >= minGapMs) beat()
  }
  const soonest = () => {
    if (stopped || pending !== null) return
    const wait = Math.max(inFlight ? IN_FLIGHT_RECHECK_MS : 0, lastSentAt + minGapMs - clock.now())
    if (wait <= 0) {
      beat()
      return
    }
    pending = clock.setTimeout(() => {
      pending = null
      soonest()
    }, wait)
  }
  arm()
  return {
    ping: (id) => {
      streamId = id
      soon()
    },
    activity: soon,
    soonest,
    stop: () => {
      stopped = true
      if (timer !== null) clock.clearTimeout(timer)
      timer = null
      if (pending !== null) clock.clearTimeout(pending)
      pending = null
    },
  }
}

/** A command an agent sent, as the stream carries it; `receivedAt` is when this tab read it. */
export interface AgentCommand {
  readonly commandId: string
  readonly kind: string
  readonly args: Readonly<Record<string, unknown>>
  /** How long the agent's call still waits, from `receivedAt`. */
  readonly budgetMs: number
  readonly streamId: string
  readonly receivedAt: number
}

export interface StreamCallbacks {
  onPing(streamId: string, seq: number): void
  onCommand(command: AgentCommand): void
  /** The server says the session ended (`editor_session_ended`). */
  onEnded(reason: string, by: string): void
  /** The server refused the stream for good (403, 404, 410…). */
  onRefused(refusal: Refusal): void
  /** The session's crew, as declared now (`editor_crew`). */
  onCrew?(crew: readonly CrewEntry[]): void
  /** Agent-started runs are off on the server, which ended these runs of the session (`editor_agent_runs_off`). */
  onRunsOff?(interrupted: readonly string[]): void
  /** Agent-started exports are off on the server, which ended these exports of the session (`editor_agent_export_off`). */
  onExportOff?(interrupted: readonly string[]): void
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

function commandOf(data: Record<string, unknown>, receivedAt: number): AgentCommand | null {
  const { commandId, kind, args, budgetMs, streamId } = data
  if (typeof commandId !== "string" || typeof kind !== "string" || !isRecord(args) || typeof budgetMs !== "number" || typeof streamId !== "string") return null
  return { commandId, kind, args, budgetMs, streamId, receivedAt }
}

function refusalOfStream(error: SseHttpError): Refusal {
  let body: unknown = null
  try {
    body = JSON.parse(error.body)
  } catch {
    body = null
  }
  return refusalOf(error.status, body)
}

export function runAgentStream({ open, callbacks, clock, pingGapMs = PING_GAP_MS }: {
  readonly open: (signal: AbortSignal) => AsyncIterable<unknown>
  readonly callbacks: StreamCallbacks
  readonly clock: Clock
  readonly pingGapMs?: number
}): { stop(): void } {
  let stopped = false
  let current: AbortController | null = null
  let wake: (() => void) | null = null
  let sleeper: unknown = null

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      wake = resolve
      sleeper = clock.setTimeout(resolve, ms)
    })

  /** One stream, read until it ends: true when the session is over for this panel. */
  async function readOnce(): Promise<{ over: boolean; pinged: boolean }> {
    const controller = new AbortController()
    current = controller
    let lastPingAt = clock.now()
    let pinged = false
    let watchdog: unknown = null
    const watch = () => {
      watchdog = clock.setTimeout(() => {
        if (clock.now() - lastPingAt >= pingGapMs) controller.abort()
        else watch()
      }, Math.max(1_000, pingGapMs - (clock.now() - lastPingAt)))
    }
    watch()
    try {
      for await (const raw of open(controller.signal)) {
        if (stopped) return { over: true, pinged }
        if (!isRecord(raw) || typeof raw.type !== "string") continue
        const data = isRecord(raw.data) ? raw.data : {}
        if (raw.type === "editor_ping" && typeof data.streamId === "string") {
          lastPingAt = clock.now()
          pinged = true
          callbacks.onPing(data.streamId, typeof data.seq === "number" ? data.seq : 0)
        } else if (raw.type === "editor_crew") {
          callbacks.onCrew?.(readCrew(data.crew))
        } else if (raw.type === "editor_agent_runs_off") {
          callbacks.onRunsOff?.(Array.isArray(data.interrupted) ? data.interrupted.filter((id): id is string => typeof id === "string") : [])
        } else if (raw.type === "editor_agent_export_off") {
          callbacks.onExportOff?.(Array.isArray(data.interrupted) ? data.interrupted.filter((id): id is string => typeof id === "string") : [])
        } else if (raw.type === "editor_command") {
          const command = commandOf(data, clock.now())
          if (command) callbacks.onCommand(command)
        } else if (raw.type === "editor_session_ended") {
          callbacks.onEnded(typeof data.reason === "string" ? data.reason : "ended", typeof data.by === "string" ? data.by : "system")
          return { over: true, pinged }
        } else if (raw.type === "error") {
          // The server could not attach the stream (its store did not answer): open it again.
          break
        }
      }
      return { over: false, pinged }
    } catch (error) {
      if (!stopped && error instanceof SseHttpError) {
        const refusal = refusalOfStream(error)
        if (!refusal.transient) {
          callbacks.onRefused(refusal)
          return { over: true, pinged }
        }
      }
      return { over: stopped, pinged }
    } finally {
      clock.clearTimeout(watchdog)
      if (current === controller) current = null
    }
  }

  void (async () => {
    let attempt = 0
    while (!stopped) {
      const { over, pinged } = await readOnce()
      if (over || stopped) return
      // A stream that worked starts the waits over.
      if (pinged) attempt = 0
      await sleep(RECONNECT_MS[Math.min(attempt, RECONNECT_MS.length - 1)]!)
      attempt += 1
    }
  })()

  return {
    stop: () => {
      stopped = true
      current?.abort()
      if (sleeper !== null) clock.clearTimeout(sleeper)
      wake?.()
    },
  }
}
