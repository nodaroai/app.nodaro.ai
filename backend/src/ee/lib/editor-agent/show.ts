/**
 * A `show`: what an agent working in the person's editor tab shows it is
 * doing, drawn over the editor as one of its declared agents (its character
 * moves to a place, plays a gesture, takes a mood, shows a note, highlights
 * what it means, and says a line in the editor's log), optionally with an
 * edit, which the tab applies after the gesture, under the same revision
 * check as an apply.
 *
 * Every field is checked here as the editor draws it (its presence overlay's
 * own shapes): places are named targets or the timeline's own frames and
 * track ids, never an address; texts are printable characters only and shown
 * to the person as plain text. Nothing in a show is fetched.
 *
 * A show without an edit changes nothing and runs on a read session; with
 * one, it is an edit (`isEditCommand`) and waits as an apply does, plus its
 * gesture (`showBudgetMs`).
 */
import { z } from "zod"
import { agentArg, editBatchShape, shownText } from "./command-args.js"
import { COMMAND_BUDGET_MS, SHOW_DRAW_MAX_MS, SHOW_EDIT_BUDGET_MS } from "./keys.js"

/**
 * A named place in the editor (`tool.razor`, `lane.audio`,
 * `timeline.item:<id>`): a known area, dotted words, and an optional id. No
 * `/`, so never an address.
 */
export const SHOW_TARGET_PATTERN = /^(lane|tool|rail|panel|prop|workspace|tabs|timeline|transport|preview|media)(\.[a-z0-9-]+)+(:[A-Za-z0-9_-]{1,128})?$/
/** An item or track id, as the editor's timeline gives them. */
export const EDITOR_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
export const SHOW_NOTE_MAX = 80
export const SHOW_SAY_MAX = 120
export const SHOW_HIGHLIGHTS_MAX = 8
export const SHOW_TYPED_MAX = 120
export const SHOW_GESTURE_LABEL_MAX = 40
export const SHOW_LASSO_POINTS_MAX = 200
export const SHOW_MOODS = ["working", "waiting", "done", "needs-you"] as const

const target = z.string().max(256).regex(SHOW_TARGET_PATTERN, "a named place in the editor, such as lane.audio or timeline.item:<id>")
const editorId = z.string().regex(EDITOR_ID_PATTERN)
/** A timeline position in the project's own frames. */
const frame = z.number().int().min(0)
/** A share of the preview's width or height, 0 to 1. */
const fraction = z.number().min(0).max(1)
const point = z.object({ x: fraction, y: fraction }).strict()
const rect = z
  .object({ x: fraction, y: fraction, w: fraction, h: fraction })
  .strict()
  .refine((r) => r.w > 0 && r.h > 0, "a rectangle with a width and a height")
/** How long a gesture plays: never longer than the time a show with an edit leaves for it. */
const durationMs = z.number().int().min(0).max(SHOW_DRAW_MAX_MS).optional()
const span = <T extends { from: number; to: number }>(value: T) => value.to > value.from

/** Where the agent's character stands. */
const at = z.union([
  z.object({ target }).strict(),
  z.object({ itemId: editorId }).strict(),
  z.object({ frame, trackId: editorId.optional() }).strict(),
  z.object({ preview: point }).strict(),
])

/** Where a drag ends: a named place, or a frame (on a track). */
const dragTo = z.union([z.object({ target }).strict(), z.object({ frame, trackId: editorId.optional() }).strict()])

/** The gestures the editor draws (its presence overlay's nine). */
const gesture = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("click") }).strict(),
  z.object({ kind: z.literal("drag"), to: dragTo, label: shownText(SHOW_GESTURE_LABEL_MAX).optional(), durationMs }).strict(),
  z.object({ kind: z.literal("type"), text: shownText(SHOW_TYPED_MAX), durationMs }).strict(),
  z.object({ kind: z.literal("marquee"), trackId: editorId, from: frame, to: frame }).strict().refine(span, "to after from"),
  z.object({ kind: z.literal("lasso"), points: z.array(point).min(2).max(SHOW_LASSO_POINTS_MAX), durationMs }).strict(),
  z.object({ kind: z.literal("slide"), from: fraction, to: fraction, durationMs }).strict(),
  z.object({ kind: z.literal("cut"), trackId: editorId, from: frame, to: frame, durationMs }).strict().refine(span, "to after from"),
  z.object({ kind: z.literal("frame"), from: rect, to: rect, durationMs }).strict(),
  z.object({ kind: z.literal("progress"), value: fraction, label: shownText(SHOW_GESTURE_LABEL_MAX).optional() }).strict(),
])

/** What the agent points at: an item, or a stretch of a track. */
const highlight = z.union([
  z.object({ itemId: editorId }).strict(),
  z.object({ trackId: editorId, from: frame, to: frame }).strict().refine(span, "to after from"),
])

const SHOWN_FIELDS = ["at", "gesture", "mood", "note", "say", "highlights", "edit"] as const

export const showArgs = z
  .object({
    agent: agentArg,
    at: at.optional(),
    gesture: gesture.optional(),
    mood: z.enum(SHOW_MOODS).optional(),
    // A bubble over the character: drawn, never logged.
    note: shownText(SHOW_NOTE_MAX).optional(),
    // One line in the editor's log, in the agent's name and colour.
    say: shownText(SHOW_SAY_MAX).optional(),
    // Replaces this agent's highlights; [] clears them.
    highlights: z.array(highlight).max(SHOW_HIGHLIGHTS_MAX).optional(),
    // Applied after the gesture, as an apply is (the same revision check).
    edit: z.object(editBatchShape).strict().optional(),
  })
  .strict()
  .refine((args) => SHOWN_FIELDS.some((field) => args[field] !== undefined), {
    message: `something to show: at least one of ${SHOWN_FIELDS.join(", ")}`,
  })

export type ShowArgs = z.infer<typeof showArgs>

/** How long a show waits for the tab: as an apply does plus its gesture when it carries an edit. */
export function showBudgetMs(args: Pick<ShowArgs, "edit">): number {
  return args.edit ? SHOW_EDIT_BUDGET_MS : COMMAND_BUDGET_MS.show
}
