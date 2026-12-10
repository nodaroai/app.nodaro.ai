/**
 * The one writer of the editor's presence (NODARO_PRESENCE) in the framed
 * Edit with AI panel. Each presence message replaces the editor's whole
 * picture, and two things in the frame draw there: the panel's own run (its
 * `Show`, and the crew resting between runs) and an agent session (its declared
 * crew and its shows). Each keeps a layer here, and every post is the two
 * merged, so neither wipes out the other.
 *
 * - With one layer, a post is exactly that layer's own picture (the same
 *   arrays), so the run draws as it did before agent sessions drew anything.
 * - Every run write is posted, as the run's own posts always were. An agent
 *   write is posted only when its picture changed, so an agent layer that
 *   stays empty never posts at all.
 * - While an agent session has a declared crew and the run's crew is only
 *   resting (a picture `restingCrew` made), the resting crew steps aside: the
 *   person sees who is at work. It comes back when the run starts or the crew
 *   goes.
 * - Whenever the agent session's layer is in a post, the post holds at most
 *   24 cursors and 64 highlights, the editor's own caps, so the editor keeps
 *   everything it is sent. Over them, a cursor waiting for the person is kept
 *   first, then those at work (the agent session's before the run's), then the
 *   agents resting, then the run's waiting or done, then the run's resting
 *   crew; each layer keeps its own order. Highlights keep the newest, at most
 *   24 of them the agent session's. The run's picture alone is posted as the
 *   run made it (the run keeps itself within the same caps).
 * - Notes an agent shows over its character never go into the editor's log.
 *   An editor that takes `notesUnlogged` (`presence-notes-unlogged`) is sent
 *   it on every post from the first one an agent session drew into, for the
 *   rest of the page (the editor keeps it once sent anyway), so a page that
 *   never had an agent session posts exactly what it always did. An older
 *   editor logs notes until its parent first writes a line there: until then
 *   an agent's notes are left out of its picture (`notesShown`).
 */
import type { ActivityLine, EditorLink, PresenceCursor, PresenceHighlight, PresencePoster } from "./editor-link"
import { isRestingCrew } from "./run/show"

const MAX_CURSORS = 24
const MAX_HIGHLIGHTS = 64
const AGENT_HIGHLIGHTS_MAX = 24

export interface PresenceBoard {
  /** The panel's own run: its whole picture. */
  setRun(cursors: readonly PresenceCursor[], highlights: readonly PresenceHighlight[]): void
  /** The agent session's whole picture, and whether it has a declared crew. */
  setAgent(cursors: readonly PresenceCursor[], highlights: readonly PresenceHighlight[], crew: boolean): void
  /** The agent session drew its last (Disconnect, the session's end): the run's picture alone, at once. */
  clearAgent(): void
  /** Lines went to the editor's log (NODARO_ACTIVITY), from the run or the agent session. */
  wroteLines(lines: readonly ActivityLine[]): void
  /** Whether an agent's note may be drawn now: the editor will never log it. */
  notesShown(): boolean
  /** Calls `listener` once the first line goes to the log (a held-back note may then be drawn); returns the stop. */
  watchNotes(listener: () => void): () => void
}

export interface PresenceBoardOptions {
  /** The editor takes `notesUnlogged` (capability `presence-notes-unlogged`); read at each post. */
  readonly notesUnlogged?: () => boolean
}

interface Picture {
  readonly cursors: readonly PresenceCursor[]
  readonly highlights: readonly PresenceHighlight[]
}

const EMPTY: Picture = { cursors: [], highlights: [] }
const isEmpty = (picture: Picture) => picture.cursors.length === 0 && picture.highlights.length === 0

/** How early a cursor is kept when there are too many: lower first. */
function rankOf(cursor: PresenceCursor, layer: "run" | "agent", resting: boolean): number {
  if (cursor.mood === "needs-you") return 0
  if (cursor.mood === undefined || cursor.mood === "working") return layer === "agent" ? 1 : 2
  if (layer === "agent") return 3
  return resting ? 5 : 4
}

function capCursors(run: readonly PresenceCursor[], agent: readonly PresenceCursor[], resting: boolean): PresenceCursor[] {
  const all = [...run.map((cursor) => ({ cursor, layer: "run" as const })), ...agent.map((cursor) => ({ cursor, layer: "agent" as const }))]
  if (all.length <= MAX_CURSORS) return all.map(({ cursor }) => cursor)
  const kept = new Set(
    all
      .map((entry, index) => ({ ...entry, index, rank: rankOf(entry.cursor, entry.layer, resting) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .slice(0, MAX_CURSORS)
      .map((entry) => entry.cursor),
  )
  return all.filter(({ cursor }) => kept.has(cursor)).map(({ cursor }) => cursor)
}

function merged(run: Picture, runResting: boolean, agent: Picture, crew: boolean): Picture {
  const runShown: Picture = crew && runResting ? { cursors: [], highlights: run.highlights } : run
  if (isEmpty(agent)) return runShown
  const agentHighlights = agent.highlights.slice(-AGENT_HIGHLIGHTS_MAX)
  const room = MAX_HIGHLIGHTS - agentHighlights.length
  return {
    cursors: capCursors(runShown.cursors, agent.cursors, runResting),
    highlights: [...(room > 0 ? runShown.highlights.slice(-room) : []), ...agentHighlights],
  }
}

/** `post` sends one whole picture to the editor (`presencePoster`); an editor that has closed gets the next one. */
export function createPresenceBoard(post: PresencePoster, options: PresenceBoardOptions = {}): PresenceBoard {
  const unlogs = () => options.notesUnlogged?.() === true
  /** An agent session has drawn into this page's picture. */
  let agentDrew = false
  /** A line has gone to the editor's log in this page. */
  let wroteLine = false
  const noteWatchers = new Set<() => void>()
  let run: Picture = EMPTY
  let runResting = false
  let agent: Picture = EMPTY
  let crew = false
  let agentKey = JSON.stringify([EMPTY, false])

  const send = () => {
    const picture = merged(run, runResting, agent, crew)
    try {
      if (agentDrew && unlogs()) post(picture.cursors, picture.highlights, { notesUnlogged: true })
      else post(picture.cursors, picture.highlights)
    } catch {
      // The editor has closed: the next write sends the picture again.
    }
  }

  const putAgent = (next: Picture, declared: boolean) => {
    const key = JSON.stringify([next, declared])
    if (key === agentKey) return
    agentKey = key
    agent = next
    crew = declared
    if (!isEmpty(next) || declared) agentDrew = true
    send()
  }

  return {
    setRun: (cursors, highlights) => {
      run = { cursors, highlights }
      runResting = isRestingCrew(cursors)
      send()
    },
    // Never more than a post may hold, whatever the writer sends.
    setAgent: (cursors, highlights, declared) => putAgent({ cursors: cursors.slice(0, MAX_CURSORS), highlights: highlights.slice(-AGENT_HIGHLIGHTS_MAX) }, declared),
    clearAgent: () => putAgent(EMPTY, false),
    wroteLines: (lines) => {
      if (wroteLine || !lines.some((line) => line.text.trim() && line.agent.trim())) return
      wroteLine = true
      for (const listener of [...noteWatchers]) listener()
    },
    notesShown: () => wroteLine || unlogs(),
    watchNotes: (listener) => {
      noteWatchers.add(listener)
      return () => {
        noteWatchers.delete(listener)
      }
    },
  }
}

/**
 * The panel's own line to the editor, its presence written to the board's run
 * layer and its log lines noted there; everything else is the link's.
 */
export function withPresenceLayer<L extends EditorLink>(link: L, board: PresenceBoard): L {
  const activity = link.activity
  return {
    ...link,
    presence: (cursors: readonly PresenceCursor[], highlights: readonly PresenceHighlight[] = []) => board.setRun(cursors, highlights),
    ...(activity
      ? {
          activity: (lines: readonly ActivityLine[]) => {
            activity(lines)
            board.wroteLines(lines)
          },
        }
      : {}),
  }
}
