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
 * only a project of the caller's.
 */
import { z } from "zod"
import { passesGate } from "../tool-schemas.js"
import { hasScope } from "../../scopes.js"
import { editorAgentFeatureOn } from "../../config.js"
import { EDITOR_WRITE_SCOPE, FRAME_BUDGET_PER_HOUR, FRAME_WIDTHS, FRAMES_COMMANDS_PER_MINUTE, MAX_FRAMES, PROJECT_REF_PATTERN } from "../editor-session-limits.js"
import type { McpSession } from "../session.js"
import type { RegisterOpts } from "./verbs-image.js"
import { EDITOR_READ_GATE, EDITOR_SESSIONS_URL, agentShape, callEditor, commandsUrl, jsonResult, refusalResult, type EditorToolResult } from "./editor-call.js"
import { editorSessionArgs } from "./_editor-args.js"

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

export function registerEditorSessionTools({ server, session, fastify }: RegisterOpts): void {
  if (!passesGate(session, EDITOR_READ_GATE)) return

  server.registerTool(
    "open_editor_session",
    {
      title: "Open Editor Session",
      description:
        "Open a session with the person's own Nodaro video editor, to read its timeline and, when this connection may edit (can_edit), change it. " +
        "Returns a link: give it to the person to open in the browser where they use the editor. The link works once, within 1 hour; " +
        'then call get_editor_session until state is "connected". A session lasts at most 24 hours, and a reloaded editor tab rejoins it by itself. ' +
        "project_id (the cut value in the editor's address) opens that project; without it the session works in the project the tab has open. " +
        `Read before you edit, and keep answers small: ask for operations and frames only when needed. ${TAB_HINT} Free: no credits.`,
      inputSchema: {
        project_id: z.string().regex(PROJECT_REF_PATTERN).optional().describe("The editor project to open (the cut value in the editor's address)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const agentName = agentNameOf(session)
      const out = await callEditor(fastify, session, {
        kind: "read",
        method: "POST",
        url: EDITOR_SESSIONS_URL,
        payload: {
          ...(args.project_id !== undefined ? { projectId: args.project_id } : {}),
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
        next: 'Give the person the link to open in the browser where they use the editor (it works once, within 1 hour). Then call get_editor_session until state is "connected".',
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
      return jsonResult(agentShape(out.body.result ?? null))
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
      return framesResult(out.body.result)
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
