/**
 * A `show`: an agent shows the person what one of its crew is doing, drawn in
 * the editor as that agent's character (`agent-crew.ts`): it walks to a place,
 * plays one of the editor's gestures, takes a mood, shows a note over itself,
 * highlights what it means, and says a line in the editor's log.
 *
 * A show with an edit is one command: the character is drawn first, the tab
 * waits while its gesture plays (at most 3 s, and never so long that the edit
 * could no longer be applied in time), then applies the batch exactly as an
 * apply does (`agent-apply.ts`): the same revision check, `commitBy` and batch
 * id. Its line is said only once the edit landed; a refused edit says nothing
 * and is answered as an apply would be. A batch that would never reach the
 * editor (no revision, sent already…) is refused before anything is drawn.
 *
 * A show that comes too late draws nothing and answers `too_late`. Pointing at
 * a named place, or playing a gesture, needs an editor that draws them
 * (`presence-targets`), else `editor_too_old` with nothing drawn. Everything
 * is read again here, whatever the server checked: a place is never an
 * address, and every text is drawn as text.
 */
import { batchOf, batchRefusal, postBatch, type AgentBatch } from "./agent-apply"
import type { CrewDrawing, CrewHighlight, CrewMood, CrewPlace } from "./agent-crew"
import type { PresenceGesture, PresenceRect } from "../editor-link"
import { shownText } from "../crew/shown-text"
import {
  agentOf,
  EDIT_MIN_LEFT_MS,
  fail,
  isRecord,
  keepsDeadline,
  mayPostEdit,
  ok,
  type CommandContext,
  type Deadline,
  type Outcome,
} from "./command-kit"

/** The editor's capability that draws named places and gestures. */
const PRESENCE_TARGETS = "presence-targets"
/** The longest a show's gesture plays before the edit it carries is applied. */
export const SHOW_DRAW_MAX_MS = 3_000
/** Less than this left when a show without an edit gets its turn: nothing is drawn (`too_late`). */
export const SHOW_MIN_START_MS = 2_000
/** How long a character takes to walk to a new place (the editor's glide). */
const WALK_MS = 420
/** What an editor that keeps the deadline is left to apply a show's edit in, at the least, after the gesture. */
const SHOW_APPLY_FLOOR_MS = 5_000

const TARGET = /^(lane|tool|rail|panel|prop|workspace|tabs|timeline|transport|preview|media)(\.[a-z0-9-]+)+(:[A-Za-z0-9_-]{1,128})?$/
const EDITOR_ID = /^[A-Za-z0-9_-]{1,128}$/
const MOODS: ReadonlySet<string> = new Set<CrewMood>(["working", "waiting", "done", "needs-you"])
const NOTE_MAX = 80
const SAY_MAX = 120
const TYPED_MAX = 120
const LABEL_MAX = 40
const HIGHLIGHTS_MAX = 8
const POINTS_MAX = 200
/** How long each gesture plays when the agent gives no time (the editor's own defaults). */
const GESTURE_MS: Readonly<Record<PresenceGesture["kind"], number>> = { click: 380, drag: 900, type: 1200, marquee: 300, lasso: 1200, slide: 900, cut: 700, frame: 900, progress: 0 }

class Unreadable extends Error {}

const target = (value: unknown): string => {
  if (typeof value !== "string" || value.length > 256 || !TARGET.test(value)) throw new Unreadable("a named place in the editor")
  return value
}
const editorId = (value: unknown): string => {
  if (typeof value !== "string" || !EDITOR_ID.test(value)) throw new Unreadable("an item or track id")
  return value
}
const frame = (value: unknown): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Unreadable("a frame")
  return value as number
}
const fraction = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) throw new Unreadable("a share from 0 to 1")
  return value
}
/** A text shown to the person, cleaned again and cut to `max` whole characters (`shown-text.ts`). */
const shown = (value: unknown, max: number): string => {
  const text = shownText(value, max)
  if (text === null) throw new Unreadable("a text")
  return text
}

const maybe = <T>(value: unknown, read: (value: unknown) => T): T | undefined => (value === undefined ? undefined : read(value))
const duration = (value: unknown) => maybe(value, (ms) => Math.min(SHOW_DRAW_MAX_MS, frame(ms)))
const point = (value: unknown) => {
  const { x, y } = isRecord(value) ? value : {}
  return { x: fraction(x), y: fraction(y) }
}
const rect = (value: unknown): PresenceRect => {
  const { x, y, w, h } = isRecord(value) ? value : {}
  const box = { x: fraction(x), y: fraction(y), w: fraction(w), h: fraction(h) }
  if (box.w === 0 || box.h === 0) throw new Unreadable("a rectangle")
  return box
}
const span = (from: unknown, to: unknown) => {
  const range = { from: frame(from), to: frame(to) }
  if (range.to <= range.from) throw new Unreadable("a stretch that ends after it starts")
  return range
}
/** A frame on a track, the track left out when none is given. */
const moment = (raw: Record<string, unknown>) => ({ frame: frame(raw.frame), ...(raw.trackId === undefined ? {} : { trackId: editorId(raw.trackId) }) })

function place(value: unknown): CrewPlace {
  if (!isRecord(value)) throw new Unreadable("a place")
  if ("target" in value) return { target: target(value.target) }
  if ("itemId" in value) return { item: editorId(value.itemId) }
  if ("preview" in value) return { preview: point(value.preview) }
  return moment(value)
}

function gesture(value: unknown, id: string): PresenceGesture {
  if (!isRecord(value)) throw new Unreadable("a gesture")
  const timed = (body: Record<string, unknown>) => {
    const ms = duration(value.durationMs)
    return ms === undefined ? body : { ...body, durationMs: ms }
  }
  const label = (max: number) => maybe(value.label, (v) => shown(v, max))
  switch (value.kind) {
    case "click":
      return { kind: "click", id }
    case "drag": {
      const to = isRecord(value.to) && "target" in value.to ? target(value.to.target) : isRecord(value.to) ? moment(value.to) : null
      if (to === null) throw new Unreadable("where a drag ends")
      const dragLabel = label(LABEL_MAX)
      return timed({ kind: "drag", id, to, ...(dragLabel ? { label: dragLabel } : {}) }) as PresenceGesture
    }
    case "type":
      return timed({ kind: "type", id, text: shown(value.text, TYPED_MAX) }) as PresenceGesture
    case "marquee":
      return { kind: "marquee", id, trackId: editorId(value.trackId), ...span(value.from, value.to) }
    case "lasso": {
      if (!Array.isArray(value.points) || value.points.length < 2 || value.points.length > POINTS_MAX) throw new Unreadable("2 to 200 points")
      return timed({ kind: "lasso", id, points: value.points.map(point) }) as PresenceGesture
    }
    case "slide":
      return timed({ kind: "slide", id, from: fraction(value.from), to: fraction(value.to) }) as PresenceGesture
    case "cut":
      return timed({ kind: "cut", id, trackId: editorId(value.trackId), ...span(value.from, value.to) }) as PresenceGesture
    case "frame":
      return timed({ kind: "frame", id, from: rect(value.from), to: rect(value.to) }) as PresenceGesture
    case "progress": {
      const progressLabel = label(LABEL_MAX)
      return { kind: "progress", id, value: fraction(value.value), ...(progressLabel ? { label: progressLabel } : {}) }
    }
    default:
      throw new Unreadable("one of the editor's gestures")
  }
}

function highlights(value: unknown): CrewHighlight[] {
  if (!Array.isArray(value) || value.length > HIGHLIGHTS_MAX) throw new Unreadable("at most 8 highlights")
  return value.map((mark): CrewHighlight => {
    if (!isRecord(mark)) throw new Unreadable("a highlight")
    if ("itemId" in mark) return { item: editorId(mark.itemId) }
    return { trackId: editorId(mark.trackId), ...span(mark.from, mark.to) }
  })
}

interface ShowRequest {
  readonly agent: string
  readonly drawing: CrewDrawing | null
  readonly say: string | null
  readonly edit: AgentBatch | null
  /** It points at a named place or plays a gesture. */
  readonly needsTargets: boolean
}

/** A show's arguments, read again; `gestureId` makes its gesture play even when the same one was played before. */
export function readShow(args: Readonly<Record<string, unknown>>, gestureId: string): ShowRequest | { readonly problem: string } {
  try {
    const agent = agentOf(args)
    if (agent === null) throw new Unreadable("an agent id (lowercase letters, digits and dashes)")
    const at = maybe(args.at, place)
    const move = maybe(args.gesture, (value) => gesture(value, gestureId))
    const mood = maybe(args.mood, (value) => {
      if (typeof value !== "string" || !MOODS.has(value)) throw new Unreadable("a mood")
      return value as CrewMood
    })
    const note = maybe(args.note, (value) => shown(value, NOTE_MAX))
    const say = maybe(args.say, (value) => shown(value, SAY_MAX)) ?? null
    const marks = maybe(args.highlights, highlights)
    const edit = maybe(args.edit, (value) => {
      if (!isRecord(value)) throw new Unreadable("an edit")
      return batchOf(value, agent, args.batchId)
    })
    const draws = at !== undefined || move !== undefined || mood !== undefined || note !== undefined || marks !== undefined
    if (!draws && !say && !edit) throw new Unreadable("something to show")
    const gestureMs = move ? ("durationMs" in move && typeof move.durationMs === "number" ? move.durationMs : GESTURE_MS[move.kind]) : undefined
    return {
      agent,
      drawing: draws
        ? { ...(at ? { at } : {}), ...(move ? { gesture: move, gestureMs } : {}), ...(mood ? { mood } : {}), ...(note ? { note } : {}), ...(marks ? { highlights: marks } : {}) }
        : null,
      say,
      edit: edit ?? null,
      needsTargets: (at !== undefined && "target" in at) || move !== undefined,
    }
  } catch (error) {
    if (error instanceof Unreadable) return { problem: `The show could not be read: it needs ${error.message}.` }
    throw error
  }
}

/** Waits `ms`, or until the session stops here: true once waited. */
const pauseFor = (ms: number, ctx: CommandContext) =>
  new Promise<boolean>((resolve) => {
    if (ctx.signal.aborted) return resolve(false)
    const onAbort = () => {
      ctx.clock.clearTimeout(timer)
      resolve(false)
    }
    const timer = ctx.clock.setTimeout(() => {
      ctx.signal.removeEventListener("abort", onAbort)
      resolve(true)
    }, ms)
    ctx.signal.addEventListener("abort", onAbort, { once: true })
  })

export async function show(args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const crew = ctx.crew
  if (!crew) return fail("editor_too_old", "This tab cannot draw an agent's crew.")
  const read = readShow(args, ctx.newId())
  if ("problem" in read) return fail("invalid_command", read.problem)
  const { agent, drawing, say, edit } = read
  if (read.needsTargets && !ctx.capabilities().includes(PRESENCE_TARGETS)) {
    return fail("editor_too_old", "The editor in the tab cannot point at its own tools, panels and lanes, or draw gestures. Nothing was shown.")
  }
  if (edit) {
    const refused = batchRefusal(edit, ctx)
    if (refused) return refused
    if (!mayPostEdit(ctx, deadline)) {
      return fail("too_late", "Too little of the call's time was left to show the edit and apply it, so nothing was shown or sent to the editor. Send it again.")
    }
  } else if (deadline.left() < SHOW_MIN_START_MS) {
    return fail("too_late", "The call's time ran out before the tab could show it, so nothing was shown. Send it again.")
  }
  // Without an edit the line goes first: an editor that keeps a log is then fed by its parent before it sees a note.
  if (!edit && say) crew.say(agent, say)
  const { moved } = drawing ? crew.draw(agent, drawing) : { moved: false }
  // A note an editor would log is held back until a line has been written there: the agent is told it was not seen.
  const shownResult = () => (drawing?.note && crew.holdsNote(agent) ? { shown: true, noteHeld: true } : { shown: true })
  if (!edit) return ok(shownResult())
  // The gesture plays before the edit lands, never past the time the edit itself needs.
  const floor = keepsDeadline(ctx) ? SHOW_APPLY_FLOOR_MS : EDIT_MIN_LEFT_MS
  const wait = Math.min(SHOW_DRAW_MAX_MS, (moved ? WALK_MS : 0) + (drawing?.gestureMs ?? 0), Math.max(0, deadline.left() - floor))
  if (wait > 0 && !(await pauseFor(wait, ctx))) return fail("editor_unreachable", "The session stopped before the edit was applied. Nothing was applied.")
  const outcome = await postBatch(edit, ctx, deadline)
  // The session ended here while the editor applied it: nothing more is said, in this session or the next.
  if (outcome.kind !== "ok" || ctx.signal.aborted) return outcome
  if (say) crew.say(agent, say)
  return ok({ ...shownResult(), ...outcome.result })
}
