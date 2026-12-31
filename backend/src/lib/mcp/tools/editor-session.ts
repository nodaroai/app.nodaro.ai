/**
 * Editor sessions over MCP, the reading half: open a session with the person's
 * own video editor tab, follow it, end it, read its timeline and see its
 * frames. The editing half is `editor-edits.ts`.
 *
 * Cloud only (registered under hasCredits()), and only for an OAuth connection
 * the person granted `editor:read`: a personal API key is never given the scope
 * (`PERSONAL_KEY_MCP_WITHHELD`), and the routes refuse one besides. Every call
 * reaches `/v1/editor-agent/internal/*` through `mcpInject`, which carries the
 * connection's grant and its app; the server checks both again on each call.
 * These tools read no table themselves: the `project_id` they take is the
 * editor project the agent asks to open, forwarded to the server, which opens
 * only a project of the caller's. Where the deployment turns project reads on
 * (`EDITOR_AGENT_FEATURES` lists `projects`), the open also takes a `version`
 * of that project: nothing is restored on the agent's word, the link only asks
 * the person, and `get_editor_session` says what they chose (`version`).
 */
import { z } from "zod"
import { passesGate } from "../tool-schemas.js"
import { hasScope } from "../../scopes.js"
import { editorAgentFeatureOn } from "../../config.js"
import { EDITOR_WRITE_SCOPE, FRAME_BUDGET_PER_HOUR, FRAME_WIDTHS, FRAMES_COMMANDS_PER_MINUTE, MAX_FRAMES, PROJECT_REF_PATTERN, PROJECT_VERSION_MAX } from "../editor-session-limits.js"
import type { McpSession } from "../session.js"
import type { RegisterOpts } from "./verbs-image.js"
import { EDITOR_READ_GATE, EDITOR_SESSIONS_URL, agentShape, callEditor, commandResult, commandsUrl, jsonResult, refusalResult, toolRefusal, withheldBeside, type EditorToolResult } from "./editor-call.js"
import { editorAgentArgs, editorSessionArgs } from "./_editor-args.js"

/** When the tab is not there: what the person can do about it. */
const TAB_HINT =
  "If the tab is not connected (tab_not_connected), call again in a few seconds (a reloaded tab rejoins by itself); if it stays away, ask the person to bring the editor tab to the front, or open a new session and give them its link."

/** The name the person sees for the agent: what the client called itself, never an argument. */
function agentNameOf(session: McpSession): string | undefined {
  const agent = session.conversation?.agent
  const name = (agent?.title ?? agent?.name ?? "").trim()
  return name || undefined
}

const canEdit = (grant: unknown): boolean => grant === "edit"

/**
 * What each outcome of a session opened on a version means (the session view's `version`, only where the
 * deployment turns project reads on). The tab restores first and connects after, so `pending` covers a person
 * still choosing or restoring: it is read again. Only `restored` says the version was restored. `not_restored`
 * says only that the tab did not confirm a restore: one can have landed before the tab failed to open it, so the
 * agent reads the timeline rather than asking for the restore again. On `unknown` nothing was restored, as far as
 * the agent can know, so it never assumes a restore and reads the timeline.
 */
const VERSION_OUTCOMES =
  "pending: no tab has connected yet (the link not opened, or the person still choosing or restoring): read again before assuming anything; " +
  "restored: they restored it, and the tab holds that version; kept_latest: they kept the latest; " +
  "not_restored: the tab did not confirm the restore, which may still have landed (reason when known: storage_full, held_elsewhere or failed; none if the project lacks that version): do not just ask for it again; " +
  "unknown: the tab connected without saying, and it stays unknown. " +
  "Every outcome but pending is final. " +
  "Only restored says a restore happened: never assume one, and read the timeline (editor_get_timeline) to see what is open before you edit"

/** A version asked without the project it is a version of: refused before anything is sent. */
const VERSION_WITHOUT_PROJECT = toolRefusal(
  400,
  "validation_error",
  "The request is not valid: version: a version needs a project_id. Nothing was opened.",
  "Send version with the project_id it is a version of (get_editor_project lists its versions), or leave version out.",
  { issue: "version: a version needs a project_id" },
)

/**
 * The recipe that teaches an agent the whole path through these tools (`backend/skills/recipes/`). It
 * `needs` open_editor_session, and get_recipe is listed in every session, so wherever this tool is listed
 * the recipe is served: its description and its answer can name it with no condition
 * (`recipes-editor-agent.test.ts` holds both halves).
 */
export const EDITOR_AGENT_RECIPE = "video-editor-agent"

const RECIPE_POINTER = `First load the recipe ${EDITOR_AGENT_RECIPE} with get_recipe: the whole path, in order.`

const OPEN_NEXT = `Give the person the link to open in the browser where they use the editor (it works once, within 1 hour). Then call get_editor_session until state is "connected". The recipe ${EDITOR_AGENT_RECIPE} (get_recipe) teaches every step after that.`

export function registerEditorSessionTools({ server, session, fastify }: RegisterOpts): void {
  if (!passesGate(session, EDITOR_READ_GATE)) return
  // A session on a version of a project only where the deployment turns project reads on (EDITOR_AGENT_FEATURES).
  const projectsOn = editorAgentFeatureOn("projects")

  server.registerTool(
    "open_editor_session",
    {
      title: "Open Editor Session",
      description:
        "Open a session with the person's own Nodaro video editor, to read its timeline and, when this connection may edit (can_edit), change it. " +
        "Returns a link: give it to the person to open in the browser where they use the editor. The link works once, within 1 hour; " +
        'then call get_editor_session until state is "connected". A session lasts at most 24 hours, and a reloaded editor tab rejoins it by itself. ' +
        "project_id (the cut value in the editor's address) opens that project; without it the session works in the project the tab has open. " +
        (projectsOn
          ? "version (with project_id; a number from get_editor_project's versions) only asks: opening the link, the person chooses to restore that version or keep the latest. " +
            "Read version.outcome in get_editor_session: only restored means the tab holds that version (pending: read again). " +
            "Never assume a restore: read the timeline. "
          : "") +
        `Read before you edit, and keep answers small: ask for operations and frames only when needed. ${TAB_HINT} Free: no credits. ${RECIPE_POINTER}`,
      // `version` exists only where project reads are on: elsewhere the schema is exactly what it always was.
      inputSchema: projectsOn
        ? {
            project_id: z.string().regex(PROJECT_REF_PATTERN).optional().describe("The editor project to open (the cut value in the editor's address)."),
            version: z.number().int().min(1).max(PROJECT_VERSION_MAX).optional().describe("A version of project_id to continue from: the link asks the person to restore it."),
          }
        : {
            project_id: z.string().regex(PROJECT_REF_PATTERN).optional().describe("The editor project to open (the cut value in the editor's address)."),
          },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    // Typed by hand: the schema is one of two shapes, and `version` is absent from the one used where project reads are off.
    async (args: { project_id?: string; version?: number }): Promise<EditorToolResult> => {
      const version = args.version
      if (version !== undefined && args.project_id === undefined) return VERSION_WITHOUT_PROJECT
      const agentName = agentNameOf(session)
      const out = await callEditor(fastify, session, {
        kind: "read",
        method: "POST",
        url: EDITOR_SESSIONS_URL,
        payload: {
          ...(args.project_id !== undefined ? { projectId: args.project_id } : {}),
          ...(version !== undefined ? { version } : {}),
          clientName: session.clientName,
          ...(agentName ? { agentName } : {}),
          // The same test as the edit tools' gate, so a session the edit tools are listed for always opens with edit permission.
          grant: hasScope(session.scopes, EDITOR_WRITE_SCOPE) ? "edit" : "read",
        },
      })
      if (!out.ok) return refusalResult(out.refusal)
      const { grant, ...rest } = out.body
      return jsonResult({
        ...(agentShape(rest) as Record<string, unknown>),
        can_edit: canEdit(grant),
        next:
          version === undefined
            ? OPEN_NEXT
            : `${OPEN_NEXT} The link only asks: opening it, the person chooses to restore version ${version} or keep the latest. Read version.outcome there (get_editor_session says what each outcome means) before assuming either.`,
      })
    },
  )

  server.registerTool(
    "get_editor_session",
    {
      title: "Get Editor Session",
      description:
        "Read an editor session: state (waiting_for_tab, connected, tab_away, ended, with ended_reason), whether the editor in the tab is ready, " +
        // The crew only where the deployment offers it (editor_set_crew exists only there).
        `when it ends, can_edit, ${editorAgentFeatureOn("crew") ? "crew (as editor_set_crew declared it), " : ""}` +
        // The runs only where the deployment offers them (editor_run_ai_edit exists only there).
        `${editorAgentFeatureOn("runs") ? "run (the session's newest Edit with AI run: run_id and state, or null), person_run (true while the person's own run goes: none of yours can start), " : ""}` +
        // The version only where the deployment offers sessions on a version (project reads).
        `${projectsOn ? `version (a session opened on a version: asked, outcome and, when not_restored, reason; ${VERSION_OUTCOMES}), ` : ""}` +
        // The exports only where the deployment offers them (editor_export exists only there).
        `${editorAgentFeatureOn("export") ? "export (the session's newest export: export_id and state, or null), " : ""}` +
        `and media_adds: the state of each file editor_add_media asked the tab to add (requested, fetching, importing, then added or placed with its media_id, or failed with a reason). ` +
        "Call it after opening a session until state is connected, and after editor_add_media until each item is added, placed or failed. Free.",
      inputSchema: { ...editorSessionArgs },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, { kind: "read", method: "GET", url: `${EDITOR_SESSIONS_URL}/${args.session_id}` })
      if (!out.ok) return refusalResult(out.refusal)
      const { grant, ...rest } = out.body
      return jsonResult({ ...(agentShape(rest) as Record<string, unknown>), can_edit: canEdit(grant) })
    },
  )

  server.registerTool(
    "close_editor_session",
    {
      title: "Close Editor Session",
      description: "End an editor session. The editor tab disconnects; the person's project stays as it is. Free.",
      inputSchema: { ...editorSessionArgs },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, {
        kind: "read",
        method: "POST",
        url: `${EDITOR_SESSIONS_URL}/${args.session_id}/close`,
        payload: {},
      })
      if (!out.ok) return refusalResult(out.refusal)
      return jsonResult(agentShape(out.body))
    },
  )

  server.registerTool(
    "editor_get_timeline",
    {
      title: "Editor: Get Timeline",
      description:
        "Read the timeline open in the session's editor tab: its revision, the tracks and clips (in the editor's own format), and recent_batches, the latest edits with their batch_id. " +
        "Read it before every edit and pass its revision to editor_apply_edits as expect_revision. " +
        "with_operations: true also lists the operations editor_apply_edits takes and their fields (once per session is enough; it makes the answer larger). " +
        "Text holding an address reads null (counted in removed_addresses); ids and numbers are always kept. " +
        `${TAB_HINT} Free.`,
      inputSchema: {
        ...editorSessionArgs,
        with_operations: z.boolean().optional().describe("Also list the operations editor_apply_edits takes. Default false."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, {
        kind: "read",
        method: "POST",
        url: commandsUrl(args.session_id),
        payload: { kind: "timeline", args: { withOperations: args.with_operations ?? false } },
      })
      if (!out.ok) return refusalResult(out.refusal)
      return jsonResult(commandResult(out.body))
    },
  )

  server.registerTool(
    "editor_playback",
    {
      title: "Editor: Play, Pause, Seek",
      description:
        "Control the player in the person's editor tab: play, pause (stop), or seek to at_seconds. play and pause take at_seconds too: move there first. " +
        "Returns where the playhead is and the timeline's length. The person sees and hears it; a browser may hold playback until they have clicked in the tab. Changes nothing in the project. Free.",
      inputSchema: {
        ...editorSessionArgs,
        action: z.enum(["play", "pause", "seek"]),
        at_seconds: z.number().finite().min(0).optional().describe("Time on the timeline, in seconds; required for seek."),
        ...editorAgentArgs,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      if (args.action === "seek" && args.at_seconds === undefined) {
        return toolRefusal(400, "validation_error", "The request is not valid: at_seconds: a seek needs a time. Nothing was done.", "Send it again with at_seconds.")
      }
      const out = await callEditor(fastify, session, {
        kind: "read",
        method: "POST",
        url: commandsUrl(args.session_id),
        payload: {
          kind: "playback",
          args: { action: args.action, ...(args.at_seconds !== undefined ? { atSeconds: args.at_seconds } : {}), ...(args.agent !== undefined ? { agent: args.agent } : {}) },
        },
      })
      if (!out.ok) return refusalResult(out.refusal)
      return jsonResult(commandResult(out.body))
    },
  )

  server.registerTool(
    "editor_get_frames",
    {
      title: "Editor: Get Frames",
      description:
        `See the timeline as rendered: frames at 1–${MAX_FRAMES} times (seconds on the timeline). Several times come back as one contact sheet image ` +
        "(sheet: false returns only the frames' addresses, no image); one time comes back as that frame. Each address stays readable for a day. " +
        `Free, but limited per account: ${FRAME_BUDGET_PER_HOUR} images an hour (a sheet counts as one more) and ${FRAMES_COMMANDS_PER_MINUTE} calls a minute. ` +
        "Ask only for the frames a question needs, at the smallest width that answers it.",
      inputSchema: {
        ...editorSessionArgs,
        at_seconds: z.array(z.number().finite().min(0)).min(1).max(MAX_FRAMES).describe("Times on the timeline, in seconds."),
        width: z
          .union([z.literal(FRAME_WIDTHS[0]), z.literal(FRAME_WIDTHS[1]), z.literal(FRAME_WIDTHS[2])])
          .optional()
          .describe("Frame width in pixels. Default 640."),
        sheet: z.boolean().optional().describe("Join several frames into one contact sheet image. Default: true for several times."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, {
        kind: "read",
        method: "POST",
        url: commandsUrl(args.session_id),
        payload: {
          kind: "frames",
          args: { seconds: args.at_seconds, ...(args.width !== undefined ? { width: args.width } : {}), ...(args.sheet !== undefined ? { sheet: args.sheet } : {}) },
        },
      })
      if (!out.ok) return refusalResult(out.refusal)
      const result = out.body.result && typeof out.body.result === "object" ? (out.body.result as Record<string, unknown>) : {}
      return framesResult({ ...result, ...withheldBeside(out.body) })
    },
  )
}

/** The frames' addresses as text, and the one image the server made for the agent as an image (never its bytes in the text). */
export function framesResult(result: unknown): EditorToolResult {
  const { image, ...rest } = (result && typeof result === "object" ? result : {}) as Record<string, unknown>
  const shown = jsonResult(agentShape(rest))
  const picture = image as { mimeType?: unknown; data?: unknown } | undefined
  if (picture && typeof picture.data === "string" && typeof picture.mimeType === "string") {
    shown.content.push({ type: "image", data: picture.data, mimeType: picture.mimeType })
  }
  return shown
}
