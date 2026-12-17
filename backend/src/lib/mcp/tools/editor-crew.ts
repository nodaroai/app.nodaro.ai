/**
 * Editor sessions over MCP, the crew and its shows: declare the sub-agents an
 * agent works with in the person's editor tab, each drawn there as a character
 * of its own, and show what one of them is doing (move it, play a gesture, set
 * its mood, put a note over it, highlight, say a line in the editor's log),
 * with or without an edit.
 *
 * Both exist only where the deployment has turned crews on
 * (`EDITOR_AGENT_FEATURES` lists `crew`), and are listed for `editor:read`
 * there: neither changes the project unless a show
 * carries an edit. A show with an edit IS an edit, so it needs `editor:write`
 * as well. The tool registry gates a tool by its scopes alone, never by its
 * arguments, so that is checked here when the show is called, before anything
 * is sent (`editor_not_granted`), and again by the server; in a session opened
 * read-only the server and the tab refuse it (`read_only_session`). It names
 * the revision it was built on, as `editor_apply_edits` does, so a batch sent
 * twice cannot land twice.
 *
 * Neither takes an address: a place is a named place in the editor or an id
 * of its timeline, and every text is shown to the person as plain text. The
 * server checks every rule again (ids, names, colours, texts); a refusal comes
 * back as it wrote it, a validation issue naming the argument as the agent
 * wrote it (`inToolNames`).
 */
import { z } from "zod"
import { editorAgentFeatureOn } from "../../config.js"
import { passesGate } from "../tool-schemas.js"
import {
  AGENT_ID_PATTERN,
  CREW_COLOR_PATTERN,
  CREW_HOMES,
  CREW_MAX,
  CREW_NAME_MAX,
  CREW_ROLE_MAX,
  EDITOR_ID_PATTERN,
  EDITOR_WRITE_SCOPE,
  LABEL_MAX,
  MAX_OPS,
  SHOW_DRAW_MAX_MS,
  SHOW_GESTURE_LABEL_MAX,
  SHOW_HIGHLIGHTS_MAX,
  SHOW_LASSO_POINTS_MAX,
  SHOW_MOODS,
  SHOW_NOTE_MAX,
  SHOW_SAY_MAX,
  SHOW_TARGET_PATTERN,
  SHOW_TYPED_MAX,
} from "../editor-session-limits.js"
import type { RegisterOpts } from "./verbs-image.js"
import { EDITOR_EDIT_GATE, EDITOR_READ_GATE, agentShape, callEditor, commandsUrl, crewUrl, jsonResult, refusalResult, withheldBeside, type EditorRefusal, type EditorToolResult } from "./editor-call.js"
import { PRINTABLE_LABEL, editorSessionArgs } from "./_editor-args.js"

/**
 * A string held to `pattern` when the tool is called. Not listed as a schema
 * pattern: ids and places appear a dozen times in a show, and their listing
 * would take every client's tool list that many bytes; the descriptions say
 * what is taken.
 */
const matching = (pattern: RegExp, what: string) => z.string().refine((value) => pattern.test(value), what)
const editorId = matching(EDITOR_ID_PATTERN, "an item or track id, as editor_get_timeline gives it")
/** A named place in the editor: never an address. */
const target = matching(SHOW_TARGET_PATTERN, "a named place in the editor, such as lane.audio or timeline.item:<id>")
/** A timeline position, in the project's own frames. */
const frame = z.number().min(0).refine(Number.isInteger, "a whole frame")
/** A share of the picture's width or height, 0 to 1 (checked when called, as a pattern is: the descriptions say it). */
const fraction = z.number().refine((value) => value >= 0 && value <= 1, "a share from 0 to 1")
const point = z.object({ x: fraction, y: fraction })
const rect = z.object({ x: fraction, y: fraction, w: fraction, h: fraction })
const durationMs = z
  .number()
  .refine((value) => Number.isInteger(value) && value >= 0 && value <= SHOW_DRAW_MAX_MS, `whole milliseconds, at most ${SHOW_DRAW_MAX_MS}`)
  .optional()
/** A text the person is shown; the server holds it to its rule (printable, no web address). */
const shownText = (max: number) => z.string().min(1).max(max)

const PLACES = [z.object({ target }), z.object({ item_id: editorId }), z.object({ frame, track_id: editorId.optional() }), z.object({ preview: point })] as const
const DRAG_TO = [z.object({ target }), z.object({ frame, track_id: editorId.optional() })] as const

/** The editor's gestures, in the tools' spelling (the server's own shapes, `ee/lib/editor-agent/show.ts`). */
const GESTURES = [
  z.object({ kind: z.literal("click") }),
  z.object({ kind: z.literal("drag"), to: z.union(DRAG_TO), label: shownText(SHOW_GESTURE_LABEL_MAX).optional(), duration_ms: durationMs }),
  z.object({ kind: z.literal("type"), text: shownText(SHOW_TYPED_MAX), duration_ms: durationMs }),
  z.object({ kind: z.literal("marquee"), track_id: editorId, from: frame, to: frame }),
  z.object({ kind: z.literal("lasso"), points: z.array(point).min(2).max(SHOW_LASSO_POINTS_MAX), duration_ms: durationMs }),
  z.object({ kind: z.literal("slide"), from: fraction, to: fraction, duration_ms: durationMs }),
  z.object({ kind: z.literal("cut"), track_id: editorId, from: frame, to: frame, duration_ms: durationMs }),
  z.object({ kind: z.literal("frame"), from: rect, to: rect, duration_ms: durationMs }),
  z.object({ kind: z.literal("progress"), value: fraction, label: shownText(SHOW_GESTURE_LABEL_MAX).optional() }),
] as const

const HIGHLIGHTS = [z.object({ item_id: editorId }), z.object({ track_id: editorId, from: frame, to: frame })] as const

const CREW_MEMBER = z.object({
  agent: z.string().regex(AGENT_ID_PATTERN).describe("Its id (lowercase letters, digits, dashes), as editor_show names it."),
  // The server cleans a name or a role and cuts it to its length; it takes up to four times as many characters as sent.
  name: z
    .string()
    .min(1)
    .max(CREW_NAME_MAX * 4)
    .describe(`Shown to the person: up to ${CREW_NAME_MAX} characters, in one alphabet.`),
  color: z.string().regex(CREW_COLOR_PATTERN).optional().describe("#rrggbb. Omit to be given one."),
  role: z
    .string()
    .min(1)
    .max(CREW_ROLE_MAX * 4)
    .optional()
    .describe(`One line on its card, up to ${CREW_ROLE_MAX} characters.`),
  home: z.enum(CREW_HOMES).optional().describe("The lane it rests at. Default: video, audio, subtitle, text in turn."),
})

const EDIT = z.object({
  label: z.string().trim().min(1).max(LABEL_MAX).regex(PRINTABLE_LABEL).describe("Shown in the editor's history."),
  ops: z
    .array(z.looseObject({ op: z.string().min(1).max(64) }))
    .min(1)
    .max(MAX_OPS),
  expect_revision: z.number().int().min(0).describe("The revision the batch is built on."),
})

type Gesture = z.infer<(typeof GESTURES)[number]>

/**
 * Every argument name the route spells otherwise: the tools' snake_case to the
 * route's camelCase. Read both ways: a show is sent in the route's names, and
 * a validation issue the route finds in it is said in the agent's
 * (`inToolNames`). Every other key is spelled alike.
 */
const ROUTE_NAMES: Readonly<Record<string, string>> = { item_id: "itemId", track_id: "trackId", duration_ms: "durationMs", expect_revision: "expectRevision" }
const TOOL_NAMES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(ROUTE_NAMES).map(([tool, route]) => [route, tool]))
/** A route name as a whole word: a path segment (`args.highlights.0.trackId`) or a key a message quotes. */
const ROUTE_NAME_WORD = new RegExp(`\\b(${Object.keys(TOOL_NAMES).join("|")})\\b`, "g")
/** Where a path into an edit's operations starts (`args.edit.ops.2`). */
const OPS_PATH = /\bops\.\d/

/** One level of the agent's arguments in the route's names, with only what the agent gave (a key it left out stays out). */
const inRouteNames = (value: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).flatMap(([key, v]) => (v === undefined ? [] : [[ROUTE_NAMES[key] ?? key, v]])))

/** A gesture in the route's names; a drag's place too. */
const gestureOf = (g: Gesture): Record<string, unknown> => inRouteNames(g.kind === "drag" ? { ...g, to: inRouteNames(g.to) } : g)

/**
 * A refusal as the agent reads it: the server's own words, except that a
 * validation issue names the argument it is about as the agent wrote it
 * (`args.highlights.0.track_id`, not the route's `trackId`), in its details and
 * in the message that repeats it. Any other refusal, and every other word, is
 * passed on as the server wrote it.
 */
function inToolNames(refusal: EditorRefusal): EditorRefusal {
  const issue = (refusal.details as { issue?: unknown } | undefined)?.issue
  if (refusal.code !== "validation_error" || typeof issue !== "string") return refusal
  const renamed = (text: string) => text.replace(ROUTE_NAME_WORD, (name) => TOOL_NAMES[name] ?? name)
  // An edit's operations are the editor's own, in its own spelling: a path into them (`ops.2.item.trackId`) is left as it is.
  const said = (text: string) => {
    const at = text.search(OPS_PATH)
    return at < 0 ? renamed(text) : renamed(text.slice(0, at)) + text.slice(at)
  }
  return { ...refusal, message: said(refusal.message), details: { ...(refusal.details as Record<string, unknown>), issue: said(issue) } }
}

/**
 * A show with an edit from a connection not granted editing: refused before it
 * is sent, in the server's own words for it (`ee/lib/editor-agent/errors.ts`
 * `editor_not_granted`, held equal by a test), with what still works.
 */
const EDIT_NOT_GRANTED = {
  status: 403,
  code: "editor_not_granted",
  message: "This connection was not granted editing in the editor.",
  recovery: "Reconnect your client and allow it to edit in the editor, then call open_editor_session; reading the editor still works.",
  details: { scope: EDITOR_WRITE_SCOPE },
  note: "A show without edit needs only reading: send it again without edit to show what you mean.",
}

export function registerEditorCrewTools({ server, session, fastify }: RegisterOpts): void {
  // Only where the deployment turned crews on (EDITOR_AGENT_FEATURES): elsewhere neither tool exists.
  if (!editorAgentFeatureOn("crew") || !passesGate(session, EDITOR_READ_GATE)) return

  server.registerTool(
    "editor_set_crew",
    {
      title: "Editor: Set Crew",
      description:
        "Declare the crew you work with in this session: once, after get_editor_session says connected and before your first editor_show. " +
        "Each agent is drawn in the person's editor as a character in its color, resting at its home lane, with a card naming your app. " +
        `0–${CREW_MAX} agents; the list replaces the crew and [] clears it. ` +
        "An id or name may not be, or imitate, one of the editor's own agents' (in any of its languages, even beside a number or a word such as AI), nor hold the platform's name (reserved_agent). " +
        "Names and roles hold no web address. A color must read on the dark editor and stand apart from the others' (color_unreadable, color_taken: pick one of details.freeColors), or leave it out. " +
        "Returns the crew as stored; shown: false means the tab does not draw it yet, and note says when it will. Free.",
      inputSchema: {
        ...editorSessionArgs,
        agents: z.array(CREW_MEMBER).max(CREW_MAX).describe(`0–${CREW_MAX} agents; [] clears the crew.`),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, {
        kind: "read",
        method: "PUT",
        url: crewUrl(args.session_id),
        payload: { agents: args.agents.map(inRouteNames) },
      })
      if (!out.ok) return refusalResult(inToolNames(out.refusal))
      return jsonResult(agentShape(out.body))
    },
  )

  server.registerTool(
    "editor_show",
    {
      title: "Editor: Show",
      description:
        "Show the person what one of your crew does, as its character in their editor: at moves it, gesture, mood, note (a bubble: drawn, never logged), " +
        "highlights (replace its own; [] clears), say (a line in the editor's log and on its card). Put several in one show. " +
        "Look first: frames and ids are editor_get_timeline's. Texts hold no web address (a media file name such as intro.mov is fine). " +
        "Without edit it changes nothing. With edit (as editor_apply_edits; needs editor:write) the gesture plays, then the batch lands as one undo step and say is logged; " +
        "returns batch_id, revision, results. Unclear outcome: look for batch_id in recent_batches before sending again. " +
        "note_held: true: this editor would log the note, so it shows once a line is in the log (send say). tab_outdated: send again in 15 s, then ask the person to reload the tab. Free.",
      inputSchema: {
        ...editorSessionArgs,
        agent: z
          .string()
          .regex(AGENT_ID_PATTERN)
          .optional()
          .describe('Which crew member (its id from editor_set_crew; one not declared is drawn under a neutral name). Its edit is kept under it. Default "agent".'),
        at: z
          .union(PLACES)
          .optional()
          .describe("Where it stands: target (a named place: lane.audio, tool.razor, timeline.item:<id>), item_id, frame with track_id, or preview {x, y} from 0 to 1."),
        gesture: z
          .discriminatedUnion("kind", GESTURES)
          .optional()
          .describe(`One motion; frames are the timeline's, x, y, w, h and slide from 0 to 1, duration_ms at most ${SHOW_DRAW_MAX_MS}.`),
        mood: z.enum(SHOW_MOODS).optional(),
        note: shownText(SHOW_NOTE_MAX).optional(),
        say: shownText(SHOW_SAY_MAX).optional(),
        highlights: z.array(z.union(HIGHLIGHTS)).max(SHOW_HIGHLIGHTS_MAX).optional(),
        edit: EDIT.optional().describe("A batch as editor_apply_edits takes it."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      // Read when it is called: a show that carries an edit is an edit.
      if (args.edit !== undefined && !passesGate(session, EDITOR_EDIT_GATE)) return refusalResult(EDIT_NOT_GRANTED)
      const out = await callEditor(fastify, session, {
        kind: args.edit !== undefined ? "edit" : "read",
        method: "POST",
        url: commandsUrl(args.session_id),
        payload: {
          kind: "show",
          args: inRouteNames({
            agent: args.agent,
            at: args.at && inRouteNames(args.at),
            gesture: args.gesture && gestureOf(args.gesture),
            mood: args.mood,
            note: args.note,
            say: args.say,
            highlights: args.highlights?.map(inRouteNames),
            edit: args.edit && inRouteNames(args.edit),
          }),
        },
      })
      if (!out.ok) return refusalResult(inToolNames(out.refusal))
      const result = (out.body.result && typeof out.body.result === "object" ? out.body.result : {}) as Record<string, unknown>
      return jsonResult(agentShape({ ...result, ...withheldBeside(out.body), ...(out.body.batchId !== undefined ? { batchId: out.body.batchId } : {}) }))
    },
  )
}
