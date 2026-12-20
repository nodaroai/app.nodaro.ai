/**
 * Editor sessions over MCP, export: an agent asks the person's open editor tab
 * to export the timeline it checked, follows the export, and gets back the
 * finished video as a Media file id (never an address), which works with
 * `editor_add_media`, `browse_uploads` and every `*_asset_id` argument.
 *
 * Only where the deployment turns exports on (`EDITOR_AGENT_FEATURES` lists
 * `export`): elsewhere none of the three exists, and every other tool reads as
 * it did before. Reading an export needs `editor:read`; starting and
 * cancelling one need `editor:write` as well (`EDITOR_EDIT_GATE`). The server
 * checks the grant, the session and the tab again on every call.
 *
 * The export is the tab's, in the person's browser: the editor renders, the
 * page saves the video to the person's Media and adds a version labelled
 * "Exported" to the project's history. The person allows exports once per
 * session in the editor's panel; until they did, an export waits for them.
 * Exports cost no credits; the video counts toward the person's storage.
 */
import { z } from "zod"
import { editorAgentFeatureOn } from "../../config.js"
import { EXPORT_ID_PATTERN, EXPORT_QUALITIES, EXPORT_SIZES, EXPORTS_PER_HOUR } from "../editor-session-limits.js"
import { passesGate } from "../tool-schemas.js"
import type { RegisterOpts } from "./verbs-image.js"
import { EDITOR_EDIT_GATE, EDITOR_READ_GATE, agentShape, callEditor, exportsUrl, jsonResult, refusalResult, type EditorToolResult } from "./editor-call.js"
import { editorSessionArgs } from "./_editor-args.js"

/** A string held to `pattern` when the tool is called (not listed as a schema pattern: the description says what is taken). */
const matching = (pattern: RegExp, what: string) => z.string().refine((value) => pattern.test(value), what)
const exportIdArg = matching(EXPORT_ID_PATTERN, "an export_id as editor_export answered it").describe("The export_id editor_export answered.")

/** What only the person can do, and where. */
const ASK_THE_PERSON = "only the person can allow it, once for this session, in the editor's Edit with AI panel: tell them"
const ENDS = "done, failed, cancelled, declined, expired or interrupted"
const FOLLOW = `Follow it with editor_get_export every few seconds until it reads an end (${ENDS}); ask the person to keep the editor tab in front, and do not edit until it ends.`

type Body = Record<string, unknown>
const objectOf = (value: unknown): Body | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Body) : null)

/** What to do next with an export, by its state. */
function exportNext(view: Body): string {
  const state = view.state
  if (state === "awaiting_person") return `It waits for the person: ${ASK_THE_PERSON}. ${FOLLOW}`
  if (state === "done") {
    const asset = objectOf(view.asset)
    return asset
      ? "The video is in the person's Media: use its asset_id with editor_add_media, browse_uploads or any asset_id argument. It has no address here; the person can share it from Media."
      : "It ended without a file."
  }
  if (state === "failed" || state === "interrupted") return "Tell the person why (reason); start again only once they want it, with a fresh expect_revision from editor_get_timeline."
  if (state === "declined") {
    return view.reason === "person_busy"
      ? "The person started their own Edit with AI run instead: start again once it ends, if they still want the export."
      : "The person said Not now: no more exports can be asked for in this session. They can export it themselves in the editor."
  }
  if (state === "expired") return "The person did not answer within ten minutes: ask them whether they want it before starting again (two unanswered asks end asking in this session)."
  if (state === "cancelled") return "The person or you stopped it: do not start it again unless they ask."
  return FOLLOW
}

export function registerEditorExportTools({ server, session, fastify }: RegisterOpts): void {
  // Only where the deployment turned exports on (EDITOR_AGENT_FEATURES): elsewhere none of the three exists.
  if (!editorAgentFeatureOn("export") || !passesGate(session, EDITOR_READ_GATE)) return

  server.registerTool(
    "editor_get_export",
    {
      title: "Editor: Get Export",
      description:
        "Follow an export of this session. Free; it answers while the tab is busy, hidden or away, and for an hour after the session ended (tab: ended). " +
        `state: awaiting_person (${ASK_THE_PERSON}; it ends expired after ten minutes), starting, rendering, uploading, saving_version, then its end: ${ENDS} (reason says why; by says who cancelled). ` +
        "progress is of the current step, 0 to 1. Once done: asset (asset_id of the video in the person's Media, its name, bytes, seconds, width and height; never an address) " +
        "and version (the project's history version labelled Exported, or null with version_note).",
      inputSchema: {
        ...editorSessionArgs,
        export_id: exportIdArg,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, { kind: "read", method: "GET", url: `${exportsUrl(args.session_id)}/${args.export_id}` })
      if (!out.ok) return refusalResult(out.refusal)
      return jsonResult({ ...(agentShape(out.body) as Body), next: exportNext(out.body) })
    },
  )

  if (!passesGate(session, EDITOR_EDIT_GATE)) return

  server.registerTool(
    "editor_export",
    {
      title: "Editor: Export Video",
      description:
        "Export the timeline open in the person's editor tab to an MP4 video in their Media, with a version labelled Exported in the project's history. " +
        "expect_revision is required: the revision editor_get_timeline answered for the timeline you checked; a timeline that moved since is refused (export_revision_changed) and nothing is exported. " +
        "size: project (the project's own frame size, default), or a short side of 1080 or 720 (never upscaled); quality: high (default) or standard. " +
        `The person allows exports once per session: the first one reads awaiting_person until they do (ten minutes at most, then expired), and ${ASK_THE_PERSON}. ` +
        "If they say Not now, the session's later exports are refused (exports_declined): do not ask again in it. " +
        "Two asks left unanswered (you cancelled one still waiting, or it expired) also end asking in the session (exports_unanswered). " +
        `${FOLLOW} ` +
        "One export at a time per session, none while an Edit with AI run you started is going, " +
        `at most ${EXPORTS_PER_HOUR} starts an hour per account. outcome_unknown or tab_not_responding: read the export first (get_editor_session names it) and never start again until it reads an end. ` +
        "No credits; the video counts toward the person's storage.",
      inputSchema: {
        ...editorSessionArgs,
        expect_revision: z.number().int().min(0).describe("The timeline revision editor_get_timeline answered: exactly that timeline is exported."),
        size: z.enum(EXPORT_SIZES).optional().describe("project (default), 1080 or 720: the short side, never upscaled."),
        quality: z.enum(EXPORT_QUALITIES).optional().describe("high (default) or standard."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const body = {
        expectRevision: args.expect_revision,
        ...(args.size !== undefined ? { size: args.size } : {}),
        ...(args.quality !== undefined ? { quality: args.quality } : {}),
      }
      const out = await callEditor(fastify, session, { kind: "export", method: "POST", url: exportsUrl(args.session_id), payload: body })
      if (!out.ok) return refusalResult(out.refusal)
      return jsonResult({ ...(agentShape(out.body) as Body), next: exportNext(out.body) })
    },
  )

  server.registerTool(
    "editor_cancel_export",
    {
      title: "Editor: Cancel Export",
      description:
        "Cancel an export of this session: state cancelling, then editor_get_export reads cancelled; an export that ended keeps its end. " +
        "An export the tab no longer holds (a start whose outcome was not known, or a reloaded tab) ends interrupted at once, and the session can export again. " +
        "Cancelling one that still waits for the person counts as an ask they left unanswered: two end asking in the session. " +
        "outcome_unknown or tab_not_responding: read the export first.",
      inputSchema: {
        ...editorSessionArgs,
        export_id: exportIdArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, { kind: "export", method: "POST", url: `${exportsUrl(args.session_id)}/${args.export_id}/cancel`, payload: {} })
      if (!out.ok) return refusalResult(out.refusal)
      return jsonResult(agentShape(out.body))
    },
  )
}
