/**
 * Every edit an agent makes, shown in the editor as it is made, whether or not
 * the agent asked for a show: its character walks to what the edit changes,
 * plays the editor's gesture for it (a blade on a cut, a drag from the media,
 * a title typed on the picture), the edit lands, and what it made is lit up
 * for the few seconds the character is done (`agent-crew.ts` then sends it
 * back to where it was).
 *
 * - Only where the server turned crews on (`CommandContext.showEdits`), and
 *   only in an editor that draws named places and gestures.
 * - The gestures are read from the batch's own operations, and from the
 *   timeline as it stands, asked for with a short wait; without it an
 *   operation is shown at its item, which the editor finds itself.
 * - It is a picture only: nothing here refuses, changes or fails an edit. It
 *   takes at most `SHOW_DRAW_MAX_MS`, one gesture when other commands wait in
 *   line, none in a hidden tab, and never the time the edit itself needs.
 */
import type { PresenceGesture, PresenceRect } from "../editor-link"
import { shownText } from "../crew/shown-text"
import type { CrewHighlight, CrewPlace } from "./agent-crew"
import { drawBudget, isRecord, num, pauseFor, SHOW_DRAW_MAX_MS, text, WALK_MS, type CommandContext, type Deadline } from "./command-kit"

const PRESENCE_TARGETS = "presence-targets"
/** The most gestures one batch plays. */
const BEATS_MAX = 3
const MARKS_MAX = 8
const TYPED_MAX = 120
const LABEL_MAX = 40
/** An edit's label as the log shows it. */
const LOGGED_MAX = 80
/** How long the timeline is waited for before the edit is shown without it. */
const TIMELINE_WAIT_MS = 1_000
const EDITOR_ID = /^[A-Za-z0-9_-]{1,128}$/

type Raw = Readonly<Record<string, unknown>>
type GestureBody = PresenceGesture extends infer G ? (G extends unknown ? Omit<G, "id"> : never) : never

/** One moment of an edit's show: where the character stands, and what it does there. */
export interface EditBeat {
  readonly at: CrewPlace
  readonly gesture: GestureBody
  readonly ms: number
}

interface TimelineItem {
  readonly id: string
  readonly trackId: string
  readonly from: number
  readonly length: number
  readonly raw: Raw
}

interface Timeline {
  readonly items: ReadonlyMap<string, TimelineItem>
  readonly fps: number
  readonly canvas: { readonly width: number; readonly height: number } | null
}

const records = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter(isRecord) : [])
const idOf = (value: unknown): string | undefined => (typeof value === "string" && EDITOR_ID.test(value) ? value : undefined)
const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((id) => idOf(id) ?? []) : [])
const frameOf = (value: unknown): number | undefined => {
  const n = num(value)
  return n === undefined ? undefined : Math.max(0, Math.round(n))
}

/** The editor's timeline report, as far as a show needs it. */
export function readShownTimeline(value: unknown): Timeline {
  const raw: Raw = isRecord(value) ? value : {}
  const items = new Map<string, TimelineItem>()
  for (const item of records(raw.items)) {
    const id = idOf(item.id)
    const trackId = idOf(item.trackId)
    const from = frameOf(item.from)
    const length = frameOf(item.durationInFrames)
    if (id && trackId && from !== undefined && length) items.set(id, { id, trackId, from, length, raw: item })
  }
  const open = records(raw.sequences).find((sequence) => sequence.active === true) ?? raw
  const width = num(open.width)
  const height = num(open.height)
  return { items, fps: num(raw.fps) || 30, canvas: width && height ? { width, height } : null }
}

const CLICK = { gesture: { kind: "click" }, ms: 380 } as const
const click = (at: CrewPlace): EditBeat => ({ at, ...CLICK })

function cut(trackId: string, from: number, to: number): EditBeat | null {
  return to > from ? { at: { frame: from, trackId }, gesture: { kind: "cut", trackId, from, to, durationMs: 700 }, ms: 780 } : null
}

function drag(at: CrewPlace, frame: number, trackId: string | undefined, label: unknown): EditBeat {
  const shown = shownText(label, LABEL_MAX)
  return { at, gesture: { kind: "drag", to: { frame, ...(trackId ? { trackId } : {}) }, ...(shown ? { label: shown } : {}), durationMs: 900 }, ms: 900 }
}

function typed(value: unknown, y = 0.5): EditBeat {
  const at = { preview: { x: 0.5, y } }
  const words = shownText(value, TYPED_MAX)
  if (!words) return click(at)
  const ms = Math.min(1_200, Math.max(500, words.length * 38))
  return { at, gesture: { kind: "type", text: words, durationMs: ms }, ms: ms + 150 }
}

/** A clip's end moved from one frame to another: cut back, or pulled out. */
function edge(item: TimelineItem, was: number, now: number, shorter: boolean): EditBeat | null {
  if (was === now) return null
  return shorter ? cut(item.trackId, Math.min(was, now), Math.max(was, now)) : drag({ frame: was, trackId: item.trackId }, Math.max(0, now), item.trackId, undefined)
}

/** An item's place on the picture, in shares of it, kept inside; null when none of it shows. */
function boxOn(canvas: NonNullable<Timeline["canvas"]>, transform: Raw): PresenceRect | null {
  const width = num(transform.width)
  const height = num(transform.height)
  if (!width || !height) return null
  const left = (canvas.width / 2 + (num(transform.x) ?? 0) - width / 2) / canvas.width
  const top = (canvas.height / 2 + (num(transform.y) ?? 0) - height / 2) / canvas.height
  const inside = (value: number) => Math.min(1, Math.max(0, value))
  const x = inside(left)
  const y = inside(top)
  const w = inside(left + width / canvas.width) - x
  const h = inside(top + height / canvas.height) - y
  return w > 0 && h > 0 ? { x, y, w, h } : null
}

function reframed(item: TimelineItem | undefined, change: unknown, { canvas }: Timeline): EditBeat | null {
  if (!item || !canvas || !isRecord(change)) return null
  const was: Raw = isRecord(item.raw.transform) ? item.raw.transform : {}
  const from = boxOn(canvas, was)
  const to = boxOn(canvas, { ...was, ...change })
  if (!from || !to || JSON.stringify(from) === JSON.stringify(to)) return null
  return { at: { preview: { x: to.x + to.w, y: to.y + to.h } }, gesture: { kind: "frame", from, to, durationMs: 900 }, ms: 1_020 }
}

/** Seconds cut out of a file, as the stretch of the first clip they fall in. */
function sourceCut(op: Raw, clips: readonly TimelineItem[], fps: number): EditBeat | null {
  for (const range of records(op.ranges)) {
    const start = num(range.start)
    const end = num(range.end)
    if (start === undefined || end === undefined) continue
    for (const clip of clips) {
      const speed = num(clip.raw.speed) || 1
      const first = (num(clip.raw.sourceStart) ?? 0) / (num(clip.raw.sourceFps) || fps)
      const at = (seconds: number) => Math.min(clip.from + clip.length, Math.max(clip.from, Math.round(clip.from + ((seconds - first) / speed) * fps)))
      const beat = cut(clip.trackId, at(start), at(end))
      if (beat) return beat
    }
  }
  return null
}

/** Where one operation is shown, and how; an operation this does not know is shown at the item it names, if any. */
function beatOf(op: Raw, timeline: Timeline): EditBeat | null {
  const id = idOf(op.id) ?? idOf(op.itemId) ?? idsOf(op.ids)[0] ?? idOf(op.leftClipId)
  const item = id ? timeline.items.get(id) : undefined
  const atItem = id ? click({ item: id }) : null
  const mediaId = idOf(op.mediaId) ?? idOf(op.fromMediaId)
  const clips = mediaId ? [...timeline.items.values()].filter((clip) => clip.raw.mediaId === mediaId) : []
  const atClip = clips[0] ? click({ item: clips[0].id }) : null
  const end = item ? item.from + item.length : 0

  switch (op.op) {
    case "removeItems":
      return (item && cut(item.trackId, item.from, end)) ?? atItem
    case "split":
    case "splitItems": {
      const frame = frameOf(op.frame) ?? (Array.isArray(op.frames) ? frameOf(op.frames[0]) : undefined)
      return item && frame !== undefined ? click({ frame, trackId: item.trackId }) : atItem
    }
    case "trimStart": {
      const amount = num(op.amount) ?? 0
      return (item && edge(item, item.from, Math.round(item.from + amount), amount > 0)) ?? atItem
    }
    case "trimEnd": {
      const amount = num(op.amount) ?? 0
      return (item && edge(item, end, Math.round(end + amount), amount < 0)) ?? atItem
    }
    case "fitItem": {
      const length = frameOf(op.durationInFrames)
      return (item && length !== undefined && edge(item, end, item.from + length, length < item.length)) || atItem
    }
    case "moveItem": {
      const to = frameOf(op.from)
      return id && to !== undefined ? drag({ item: id }, to, idOf(op.trackId) ?? item?.trackId, item?.raw.label) : atItem
    }
    case "addClip":
    case "placeMedia":
    case "placeAudio":
      return drag({ target: "rail.media" }, frameOf(op.from) ?? 0, idOf(op.trackId), op.label)
    case "addText":
      return typed(op.text)
    case "addItem": {
      const added: Raw = isRecord(op.item) ? op.item : {}
      return added.type === "text" ? typed(added.text) : drag({ target: "rail.media" }, frameOf(added.from) ?? 0, idOf(added.trackId), added.label)
    }
    case "addTranscriptCaptions":
      return typed(records(op.cues)[0]?.text, 0.85)
    case "setTransform":
      return reframed(item, op.transform, timeline) ?? atItem
    case "updateItem": {
      const updates: Raw = isRecord(op.updates) ? op.updates : {}
      const to = frameOf(updates.from)
      if (text(updates.text)) return typed(updates.text)
      if (id && to !== undefined && to !== item?.from) return drag({ item: id }, to, idOf(updates.trackId) ?? item?.trackId, item?.raw.label)
      return reframed(item, updates.transform, timeline) ?? atItem
    }
    case "removeSourceRanges":
      return sourceCut(op, clips, timeline.fps) ?? atClip
    case "removeEffects":
    case "addMarkers": {
      const first = records(op.effects ?? op.markers)[0]
      const effectItem = idOf(first?.itemId)
      const frame = frameOf(first?.frame)
      return effectItem ? click({ item: effectItem }) : frame !== undefined ? click({ frame }) : null
    }
    case "setCanvas":
      return click({ preview: { x: 0.5, y: 0.5 } })
    case "createSequence":
      return click({ target: "tabs.new" })
    default:
      return atItem ?? atClip
  }
}

/** The gestures a batch plays: its first few operations that are shown somewhere of their own. */
export function beatsOf(ops: readonly Raw[], timeline: Timeline): EditBeat[] {
  const beats: EditBeat[] = []
  const seen = new Set<string>()
  for (const op of ops) {
    if (beats.length >= BEATS_MAX) break
    const beat = beatOf(op, timeline)
    const key = JSON.stringify(beat?.at)
    if (!beat || seen.has(key)) continue
    seen.add(key)
    beats.push(beat)
  }
  return beats
}

/** The items a batch made or changed, from the editor's results and then from its operations. */
export function landedItems(ops: readonly Raw[], results: unknown): string[] {
  const ids = new Set<string>()
  const removed = new Set(ops.filter((op) => op.op === "removeItems").flatMap((op) => idsOf(op.ids)))
  const add = (...found: Array<string | undefined>) => found.forEach((id) => id && !removed.has(id) && ids.add(id))
  // A transition's id, a sequence's or a marker's is no item's.
  const makesItems = (op: Raw | undefined) => !/Transition|Sequence|Marker|Canvas|Track$/.test(String(op?.op ?? ""))
  const list = Array.isArray(results) ? results : []
  list.forEach((result: unknown, index) => {
    if (!isRecord(result) || !makesItems(ops[index])) return
    add(idOf(result.id), idOf(result.leftId), idOf(result.rightId), ...idsOf(result.ids))
    for (const made of [...records(result.created), ...records(result.copies)]) add(idOf(made.id))
  })
  for (const op of ops) if (makesItems(op)) add(idOf(op.id), idOf(op.itemId), ...idsOf(op.ids))
  return [...ids].slice(0, MARKS_MAX)
}

const shows = (ctx: CommandContext) => ctx.showEdits === true && ctx.crew !== undefined && ctx.capabilities().includes(PRESENCE_TARGETS)
const hidden = () => typeof document !== "undefined" && document.hidden

/** Plays a batch before it is applied. False only when the session stopped here meanwhile: then nothing may be applied. */
export async function playEdit(
  agent: string,
  ops: readonly Raw[],
  ctx: CommandContext,
  deadline: Deadline,
  known?: unknown,
): Promise<boolean> {
  if (!shows(ctx) || hidden() || drawBudget(ctx, deadline) <= 0) return true
  let report = known
  if (report === undefined) {
    try {
      report = (await ctx.link.readTimeline({ withOperations: false, timeoutMs: Math.min(TIMELINE_WAIT_MS, drawBudget(ctx, deadline)) })).timeline
    } catch {
      // Shown without it.
    }
  }
  if (ctx.signal.aborted) return false
  const beats = beatsOf(ops, readShownTimeline(report))
  let left = SHOW_DRAW_MAX_MS
  for (const [index, beat] of beats.entries()) {
    const wait = beat.ms + WALK_MS
    const room = Math.min(left, drawBudget(ctx, deadline))
    if (room <= 0 || (index > 0 && (room < wait || ctx.othersWait?.()))) break
    // It walks there first, then does it.
    ctx.crew!.edit(agent, { at: beat.at })
    if (!(await pauseFor(Math.min(WALK_MS, room), ctx))) return false
    ctx.crew!.edit(agent, { at: beat.at, gesture: { ...beat.gesture, id: ctx.newId() } as PresenceGesture })
    if (!(await pauseFor(Math.max(0, Math.min(beat.ms, room - WALK_MS)), ctx))) return false
    left -= wait
  }
  return true
}

/** A batch landed: its character stands at what it made or changed, which is lit up. */
export function landEdit(agent: string, ops: readonly Raw[], results: unknown, ctx: CommandContext): void {
  if (!shows(ctx) || ctx.signal.aborted) return
  const items = landedItems(ops, results)
  const highlights: CrewHighlight[] = items.map((item) => ({ item }))
  ctx.crew!.edit(agent, { ...(items[0] ? { at: { item: items[0] } } : {}), highlights })
}

/** The line an edit leaves in the editor's activity log: its label, under its agent's name. */
export function logEdit(agent: string, label: unknown, ctx: CommandContext, mark = ""): void {
  if (!shows(ctx) || ctx.signal.aborted) return
  const line = shownText(label, LOGGED_MAX)
  if (line) ctx.crew!.log(agent, `${mark}${line}`)
}

/** An agent presses one of the editor's named buttons: it walks there and clicks, briefly, when there is time for it. */
export async function pointEditAt(agent: string, target: string, ctx: CommandContext, deadline: Deadline): Promise<void> {
  if (!shows(ctx) || hidden() || ctx.othersWait?.() || drawBudget(ctx, deadline) <= 0) return
  ctx.crew!.edit(agent, { at: { target } })
  if (!(await pauseFor(WALK_MS, ctx))) return
  ctx.crew!.edit(agent, { at: { target }, gesture: { kind: "click", id: ctx.newId() } })
  await pauseFor(CLICK.ms, ctx)
}
