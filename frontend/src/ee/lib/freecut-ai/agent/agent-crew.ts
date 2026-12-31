/**
 * The crew of one agent session, as the framed panel draws it: each agent the
 * session declared rests at its home lane in the editor, in its own colour,
 * like Edit with AI's own crew does, and moves, gestures, takes a mood and
 * says lines when the agent sends a show (`agent-show.ts`). An agent that
 * shows without being declared is drawn under the panel's neutral words and
 * colour (`crew-looks.ts`), and nothing is drawn for one that never shows or
 * edits. Where the server offers crews, an edit moves its agent by itself
 * (`agent-edit-show.ts`), drawn over the agent's own show while it lasts.
 *
 * - One character per agent, its cursor id `agent:<id>` (so the editor never
 *   merges it with one of its own agents), walking from its home to what it
 *   points at. Its highlights are `agent:<id>:h<n>`.
 * - Its mood: working while one of its commands runs or its gesture plays,
 *   done for a few seconds after an edit lands, else waiting. A mood the agent
 *   gives in a show holds until its next show, or until its next other
 *   command ends.
 * - A declaration that comes again unchanged (every stream attach sends one)
 *   changes nothing; a new one keeps what each agent still declared is doing,
 *   and drops every other agent's drawing.
 * - Its whole picture goes to the agent layer of the presence board, which
 *   posts it only when it changed: a session that declares no crew and sends
 *   no show posts nothing at all.
 * - Bounded whatever the agent sends: the 8 declared agents and the 4 agents
 *   it did not declare that showed something last (an older one goes when a
 *   fifth shows something), so at most 12 characters; at most 24 highlights,
 *   shared out so each agent keeps its newest ones. Nothing is kept for an
 *   undeclared agent that has not shown anything.
 * - Once cleared (the session ended here) or stopped (the panel goes away),
 *   it draws and says nothing more, whatever answer still comes in.
 */
import type { ActivityLine, PresenceCursor, PresenceGesture, PresenceHighlight } from "../editor-link"
import { outsideLook, type CrewEntry } from "../crew/crew-looks"
import type { AgentActivity } from "./command-kit"
import type { Clock } from "./agent-stream"

export type CrewMood = "working" | "waiting" | "done" | "needs-you"

/** Where an agent's character stands: a named place, an item, a moment on a track, or a point on the video. */
export type CrewPlace =
  | { readonly target: string }
  | { readonly item: string }
  | { readonly frame: number; readonly trackId?: string }
  | { readonly preview: { readonly x: number; readonly y: number } }

/** What an agent points at: an item, or a stretch of a track. */
export type CrewHighlight = { readonly item: string } | { readonly trackId: string; readonly from: number; readonly to: number }

/** What one show draws. Each show replaces the gesture, the note and the mood; the place and the highlights only when given. */
export interface CrewDrawing {
  readonly at?: CrewPlace
  readonly gesture?: PresenceGesture
  /** How long the gesture plays, in ms: the character works meanwhile. */
  readonly gestureMs?: number
  readonly mood?: CrewMood
  readonly note?: string
  readonly highlights?: readonly CrewHighlight[]
}

/** What an edit shows of itself (`agent-edit-show.ts`), over the agent's own drawing while it lasts; highlights left out are the agent's own. */
export interface CrewEditDrawing {
  readonly at?: CrewPlace
  readonly gesture?: PresenceGesture
  readonly highlights?: readonly CrewHighlight[]
}

/** A declared agent, as its live card shows it. */
export interface CrewCard extends CrewEntry {
  readonly mood: CrewMood
  /** What it last said in the editor's log. */
  readonly said: string | null
  readonly lastAction: AgentActivity | null
}

/** Where the crew is drawn: the presence board's agent layer, and the editor's log. */
export interface CrewStage {
  presence(cursors: readonly PresenceCursor[], highlights: readonly PresenceHighlight[], crew: boolean): void
  activity(lines: readonly ActivityLine[]): void
}

export interface SessionCrewDeps {
  readonly stage: CrewStage
  readonly clock: Clock
  /** What the editor can do now: a named place and a gesture need `presence-targets`. */
  readonly capabilities: () => readonly string[]
  /** The panel's own words for an agent the session did not declare, in the person's language. */
  readonly outsideName: () => string
  /** What the cards show changed. */
  readonly onChange: () => void
  /**
   * Whether a note may be drawn now, the editor never logging it (`presence-board.ts`); without it, always. A note held
   * back is drawn once it may be.
   */
  readonly notesShown?: () => boolean
  /** Calls its listener when notes may be drawn from now on (the first line went to the editor's log); returns the stop. */
  readonly watchNotes?: (listener: () => void) => () => void
}

export interface SessionCrew {
  /** A declaration: from pairing, a rejoin or the stream. */
  declare(entries: readonly CrewEntry[]): void
  /** One of the agent's commands starts. */
  started(agent: string): void
  /** It ended; `edited`: an edit landed. */
  finished(agent: string, outcome: { readonly kind: string; readonly edited: boolean }): void
  /** A show's drawing; `moved`: the character walks somewhere else. */
  draw(agent: string, drawing: CrewDrawing): { readonly moved: boolean }
  /**
   * An edit being made or just landed, drawn over what the agent last showed: gone when the edit is refused, when the
   * agent has been done for its few seconds, or at its next show.
   */
  edit(agent: string, drawing: CrewEditDrawing): void
  /** One line in the editor's log, in the agent's name and colour. */
  say(agent: string, text: string): void
  /** The same for what it did, not what it said: its card names its last action already. */
  log(agent: string, text: string): void
  /** One of its commands was carried out. */
  acted(agent: string, activity: AgentActivity): void
  /** The agent has a note it is not drawn with, the editor being one that would log it. */
  holdsNote(agent: string): boolean
  cards(): readonly CrewCard[]
  /** Everything drawn goes, at once (Disconnect, the session's end). */
  clear(): void
  /** The panel is going away: timers stop, nothing is posted. */
  stop(): void
}

/** How long an agent shows it is done after an edit lands. */
export const DONE_MS = 4_000
/**
 * The agents not declared that are drawn at once: the newest four to show
 * something. With the 8 declared, 12 characters at most, which leaves the
 * editor's 24 room for Edit with AI's own crew at work beside them.
 */
export const UNDECLARED_MAX = 4
/** The most characters an agent session draws. */
const CURSORS_MAX = 12
/**
 * The most highlights an agent session draws: three agents' worth of a full
 * show (8 each), shared out so every agent drawing some keeps its newest
 * ones; the rest of the editor's 64 is Edit with AI's own run's.
 */
export const CREW_HIGHLIGHTS_MAX = 24
const SAY_MAX = 120
const PRESENCE_TARGETS = "presence-targets"
/** Where an undeclared agent stands until it points somewhere. */
const UNDECLARED_HOME: CrewPlace = { target: "lane.video" }

interface AgentState {
  place: CrewPlace | null
  gesture: PresenceGesture | null
  note: string | null
  highlights: readonly CrewHighlight[]
  edit: CrewEditDrawing | null
  explicit: CrewMood | null
  busy: number
  workingUntil: number
  doneUntil: number
  timer: unknown
  said: string | null
  lastAction: AgentActivity | null
  /** An undeclared agent is drawn once it has shown something. */
  drawn: boolean
}

export const crewCursorId = (agent: string) => `agent:${agent}`

/**
 * At most `budget` of the lists' items, shared out one at a time from each
 * list's newest, so every list keeps its newest items; each list's kept items
 * in their own order.
 */
export function fairShare<T>(lists: ReadonlyArray<readonly T[]>, budget: number): T[][] {
  const counts = lists.map(() => 0)
  let left = budget
  for (let more = true; left > 0 && more; ) {
    more = false
    lists.forEach((list, i) => {
      if (left > 0 && counts[i]! < list.length) {
        counts[i] = (counts[i] ?? 0) + 1
        left -= 1
        more = true
      }
    })
  }
  return lists.map((list, i) => list.slice(list.length - counts[i]!))
}

export function createSessionCrew(deps: SessionCrewDeps): SessionCrew {
  const { clock } = deps
  let entries: readonly CrewEntry[] = []
  let entriesKey = "[]"
  const states = new Map<string, AgentState>()

  /** The session ended here, or the panel is going away: nothing is drawn or said any more. */
  let closed = false
  // A note held back until the first line of the editor's log is drawn as soon as that line is written, by anyone.
  const unwatchNotes = deps.watchNotes?.(() => {
    if (!closed) changed()
  })

  const entryOf = (agent: string) => entries.find((entry) => entry.agent === agent)
  const stateOf = (agent: string): AgentState => {
    let state = states.get(agent)
    if (!state) {
      state = { place: null, gesture: null, note: null, highlights: [], edit: null, explicit: null, busy: 0, workingUntil: 0, doneUntil: 0, timer: null, said: null, lastAction: null, drawn: false }
      states.set(agent, state)
    }
    return state
  }
  const moodOf = (state: AgentState | undefined): CrewMood => {
    if (!state) return "waiting"
    if (state.explicit) return state.explicit
    const now = clock.now()
    if (state.busy > 0 || now < state.workingUntil) return "working"
    return now < state.doneUntil ? "done" : "waiting"
  }
  const placeOf = (agent: string, state: AgentState | undefined): CrewPlace => state?.edit?.at ?? state?.place ?? (entryOf(agent) ? { target: entryOf(agent)!.home } : UNDECLARED_HOME)

  const marksOf = (state: AgentState | undefined) => state?.edit?.highlights ?? state?.highlights ?? []
  const gestureOf = (state: AgentState | undefined) => (state?.edit ? state.edit.gesture : state?.gesture)

  function render() {
    const targets = deps.capabilities().includes(PRESENCE_TARGETS)
    const neutral = deps.outsideName()
    const notes = deps.notesShown?.() ?? true
    const cursors: PresenceCursor[] = []
    const undeclared = [...states.entries()].filter(([agent, state]) => state.drawn && !entryOf(agent)).map(([agent]) => agent)
    const drawn = [...entries.map((entry) => entry.agent), ...undeclared]
    const marks = fairShare(drawn.map((agent) => marksOf(states.get(agent))), CREW_HIGHLIGHTS_MAX)
    const highlights: PresenceHighlight[] = []
    drawn.forEach((agent, n) => {
      const state = states.get(agent)
      const look = outsideLook(agent, entries, neutral)
      const place = placeOf(agent, state)
      const gesture = gestureOf(state)
      // A named place (a home lane among them) is drawn only by an editor that knows them.
      if ((targets || !("target" in place)) && cursors.length < CURSORS_MAX) {
        cursors.push({
          id: crewCursorId(agent),
          name: look.name,
          color: look.color,
          ...place,
          ...(gesture && targets ? { gesture } : {}),
          ...(state?.note && notes ? { note: state.note } : {}),
          mood: moodOf(state),
        })
      }
      const kept = marks[n]!
      const first = marksOf(state).length - kept.length
      kept.forEach((mark, index) => highlights.push({ id: `${crewCursorId(agent)}:h${first + index}`, color: look.color, ...mark }))
    })
    deps.stage.presence(cursors, highlights, entries.length > 0)
  }

  /** An undeclared agent drew: it is the newest to have, and the oldest beyond `UNDECLARED_MAX` goes. */
  function keepNewest(agent: string, state: AgentState) {
    if (entryOf(agent)) return
    states.delete(agent)
    states.set(agent, state)
    const undeclared = [...states.entries()].filter(([id, kept]) => kept.drawn && !entryOf(id)).map(([id]) => id)
    for (const old of undeclared.slice(0, Math.max(0, undeclared.length - UNDECLARED_MAX))) forget(old)
  }

  /** Draws the crew again once an agent's mood is due to change by itself (its gesture ends, its done passes). */
  function settle(state: AgentState) {
    if (state.timer !== null) clock.clearTimeout(state.timer)
    state.timer = null
    const now = clock.now()
    const next = [state.workingUntil, state.doneUntil].filter((at) => at > now)
    if (next.length === 0) return
    state.timer = clock.setTimeout(() => {
      state.timer = null
      if (state.busy === 0 && clock.now() >= state.doneUntil) state.edit = null
      changed()
      settle(state)
    }, Math.min(...next) - now)
  }

  function changed() {
    render()
    deps.onChange()
  }

  /** Writes one line in the editor's log, in the agent's name and colour; the line, or null when nothing is written. */
  function write(agent: string, text: string): string | null {
    const line = Array.from(text.trim()).slice(0, SAY_MAX).join("")
    if (closed || !line) return null
    const look = outsideLook(agent, entries, deps.outsideName())
    try {
      deps.stage.activity([{ agent: look.name, color: look.color, text: line }])
    } catch {
      // The editor has closed: its log is only shown there.
    }
    return line
  }

  function forget(agent: string) {
    const state = states.get(agent)
    if (state?.timer != null) clock.clearTimeout(state.timer)
    states.delete(agent)
  }

  return {
    declare(next) {
      if (closed) return
      const key = JSON.stringify(next)
      if (key === entriesKey) return
      entriesKey = key
      entries = next
      for (const agent of [...states.keys()]) if (!entryOf(agent)) forget(agent)
      changed()
    },
    started(agent) {
      if (closed) return
      stateOf(agent).busy += 1
      changed()
    },
    finished(agent, { kind, edited }) {
      const state = states.get(agent)
      if (closed || !state) return
      state.busy = Math.max(0, state.busy - 1)
      if (kind !== "show") state.explicit = null
      if (!edited) state.edit = null
      if (edited) state.doneUntil = clock.now() + DONE_MS
      // An agent nobody declared and that never showed anything keeps nothing here.
      if (!entryOf(agent) && !state.drawn && state.busy === 0) forget(agent)
      else settle(state)
      changed()
    },
    draw(agent, drawing) {
      if (closed) return { moved: false }
      const state = stateOf(agent)
      const before = JSON.stringify(placeOf(agent, state))
      state.edit = null
      if (drawing.at) state.place = drawing.at
      state.drawn = true
      state.gesture = drawing.gesture ?? null
      state.note = drawing.note ?? null
      state.explicit = drawing.mood ?? null
      if (drawing.highlights) state.highlights = drawing.highlights
      state.workingUntil = drawing.gesture ? clock.now() + (drawing.gestureMs ?? 0) : 0
      keepNewest(agent, state)
      settle(state)
      changed()
      return { moved: JSON.stringify(placeOf(agent, state)) !== before }
    },
    edit(agent, drawing) {
      if (closed) return
      const state = stateOf(agent)
      state.edit = { ...drawing, at: drawing.at ?? state.edit?.at }
      state.drawn = true
      keepNewest(agent, state)
      changed()
    },
    say(agent, text) {
      const line = write(agent, text)
      if (line === null) return
      // Only a declared agent's card shows its line.
      if (entryOf(agent)) stateOf(agent).said = line
      // A note held back until a line was written is drawn now.
      render()
      deps.onChange()
    },
    log(agent, text) {
      if (write(agent, text) !== null) render()
    },
    holdsNote: (agent) => !!states.get(agent)?.note && !(deps.notesShown?.() ?? true),
    acted(agent, activity) {
      if (closed || !entryOf(agent)) return
      stateOf(agent).lastAction = activity
      deps.onChange()
    },
    cards: () =>
      entries.map((entry) => {
        const state = states.get(entry.agent)
        return { ...entry, mood: moodOf(state), said: state?.said ?? null, lastAction: state?.lastAction ?? null }
      }),
    clear() {
      if (closed) return
      for (const agent of [...states.keys()]) forget(agent)
      entries = []
      entriesKey = "[]"
      render()
      closed = true
      unwatchNotes?.()
    },
    stop() {
      closed = true
      unwatchNotes?.()
      for (const state of states.values()) {
        if (state.timer !== null) clock.clearTimeout(state.timer)
        state.timer = null
      }
    },
  }
}
