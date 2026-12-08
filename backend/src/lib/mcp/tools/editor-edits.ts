/**
 * Editor sessions over MCP, the editing half: apply a batch of the editor's
 * own operations, undo a batch by its id, and add the caller's own files. The
 * reading half, and what both halves share, is `editor-session.ts` /
 * `editor-call.ts`.
 *
 * Only for a connection granted `editor:write` AND `editor:read` (an edit
 * starts from a read of the timeline), and only in a session opened with edit
 * permission; the server checks both again on every call. An edit whose
 * outcome is unclear is never sent again by the tool: the agent looks first.
 */
import { z } from "zod"
import { passesGate } from "../tool-schemas.js"
import { BATCH_ID_PATTERN, LABEL_MAX, MAX_ADD_ITEMS, MAX_OPS } from "../editor-session-limits.js"
import { resolveEditorMedia, type EditorMediaRefusal } from "../editor-media.js"
import type { RegisterOpts } from "./verbs-image.js"
import { EDITOR_EDIT_GATE, agentShape, callEditor, commandsUrl, jsonResult, refusalResult, toolRefusal, type EditorRefusal, type EditorToolResult } from "./editor-call.js"
import { PRINTABLE_LABEL, editorAgentArgs, editorSessionArgs } from "./_editor-args.js"

/** The server's validation issue for one item's address: its place in the items sent is its place in the agent's. */
const ITEM_URL_ISSUE = /^args\.items\.(\d+)\.url:/

/**
 * The server refuses an address that is not this deployment's own storage.
 * The agent never sees the address, so the refusal also says which of ITS ids
 * that was.
 */
function withAssetNote(refusal: EditorRefusal, assetIds: readonly string[]): EditorRefusal {
  if (refusal.code !== "validation_error") return refusal
  const issue = (refusal.details as { issue?: unknown } | undefined)?.issue
  const at = typeof issue === "string" ? ITEM_URL_ISSUE.exec(issue) : null
  const assetId = at ? assetIds[Number(at[1])] : undefined
  if (!assetId) return refusal
  return {
    ...refusal,
    note: `Asset ${assetId} is not stored in this deployment's own storage, so the editor cannot fetch it. Nothing was added. Add the other files without it, or ask the person to add this one in the editor.`,
  }
}

const REASON_TEXT: Readonly<Record<EditorMediaRefusal["reason"], string>> = {
  not_found: "no file with this id in your account",
  no_media_yet: "this generation has no image, video or audio (yet)",
  not_media: "only images, videos and audio can go on the timeline",
}

export function registerEditorEditTools({ server, session, fastify }: RegisterOpts): void {
  if (!passesGate(session, EDITOR_EDIT_GATE)) return

  server.registerTool(
    "editor_apply_edits",
    {
      title: "Editor: Apply Edits",
      description:
        `Change the timeline with one batch of the editor's operations (1–${MAX_OPS}). A batch is applied whole or not at all, and is one step in the person's undo history, shown as label. ` +
        "Build the batch from editor_get_timeline and pass expect_revision (required): the revision it returned, or the one your last successful editor_apply_edits or editor_undo returned (if that was null, read again). If the timeline changed since, nothing is applied (revision_changed) and you read it again. " +
        "editor_get_timeline with with_operations: true lists the operations and their fields; files come in only through editor_add_media. " +
        "Returns the batch_id (keep it: undo names it) and the new revision. " +
        "If the outcome is unclear (outcome_unknown, tab_not_responding), never send the batch again blindly: call editor_get_timeline and look for its batch_id in recent_batches first. " +
        "too_late means nothing was applied: send it again, with expect_revision from a fresh read. " +
        "Costs no credits; anything in the editor that spends credits waits for the person to confirm it there.",
      inputSchema: {
        ...editorSessionArgs,
        label: z
          .string()
          .trim()
          .min(1)
          .max(LABEL_MAX)
          .regex(PRINTABLE_LABEL, "printable characters only")
          .describe("A short name for the batch, shown in the editor's history."),
        ops: z
          .array(z.looseObject({ op: z.string().min(1).max(64) }))
          .min(1)
          .max(MAX_OPS)
          .describe("The editor's operations, each { op, ...its fields }, as editor_get_timeline's operations list them."),
        expect_revision: z
          .number()
          .int()
          .min(0)
          .describe("The revision the batch is built on: from editor_get_timeline, or your last successful edit or undo."),
        ...editorAgentArgs,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, {
        kind: "edit",
        method: "POST",
        url: commandsUrl(args.session_id),
        payload: {
          kind: "apply",
          args: {
            label: args.label,
            ops: args.ops,
            expectRevision: args.expect_revision,
            ...(args.agent !== undefined ? { agent: args.agent } : {}),
          },
        },
      })
      if (!out.ok) return refusalResult(out.refusal)
      const result = (out.body.result && typeof out.body.result === "object" ? out.body.result : {}) as Record<string, unknown>
      return jsonResult(agentShape({ ...result, ...(out.body.batchId !== undefined ? { batchId: out.body.batchId } : {}) }))
    },
  )

  server.registerTool(
    "editor_undo",
    {
      title: "Editor: Undo",
      description:
        "Undo one batch you made, named by its batch_id (from editor_apply_edits, or recent_batches). " +
        "The editor undoes it only while it is the newest change; otherwise nothing is undone (not_newest) and you reverse it with editor_apply_edits instead. " +
        "Returns the new revision. If the outcome is unclear, call editor_get_timeline first: if the batch is gone from recent_batches, the undo went through. too_late means nothing was undone: send it again. Free.",
      inputSchema: {
        ...editorSessionArgs,
        batch_id: z.string().regex(BATCH_ID_PATTERN).describe("The batch to undo, as editor_apply_edits returned it."),
        ...editorAgentArgs,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const out = await callEditor(fastify, session, {
        kind: "edit",
        method: "POST",
        url: commandsUrl(args.session_id),
        payload: { kind: "undo", args: { batchId: args.batch_id, ...(args.agent !== undefined ? { agent: args.agent } : {}) } },
      })
      if (!out.ok) return refusalResult(out.refusal)
      return jsonResult(agentShape(out.body.result ?? null))
    },
  )

  server.registerTool(
    "editor_add_media",
    {
      title: "Editor: Add Media",
      description:
        `Add files from the person's Nodaro media to the editor: 1–${MAX_ADD_ITEMS} asset ids (uploads from browse_uploads, or finished generations by their job id). ` +
        "Only your own account's files, named by id; never an address. place puts them on the timeline at place.at_seconds (on place.track_id, or a new track above or below); without it they only join the project's media. " +
        "The tab adds them in the background: the answer has a request_id; call get_editor_session and read media_adds for it until each item is added or placed (with its media_id) or failed. " +
        "If the outcome is unclear, read media_adds before sending the files again. Free.",
      inputSchema: {
        ...editorSessionArgs,
        items: z
          .array(z.object({ asset_id: z.string().min(1).max(64).describe("A Media asset id or a generation's job id.") }))
          .min(1)
          .max(MAX_ADD_ITEMS),
        place: z
          .object({
            at_seconds: z.number().finite().min(0).describe("Where on the timeline, in seconds."),
            track_id: z.string().min(1).max(64).optional().describe("The track to put them on, as editor_get_timeline names it."),
            new_track: z.enum(["above", "below"]).optional().describe("Put them on a new track above or below that track."),
          })
          .optional(),
        label: z
          .string()
          .trim()
          .min(1)
          .max(LABEL_MAX)
          .regex(PRINTABLE_LABEL, "printable characters only")
          .optional()
          .describe('The name of the step in the editor\'s history. Default "Add media".'),
        ...editorAgentArgs,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args): Promise<EditorToolResult> => {
      const assetIds = args.items.map((item) => item.asset_id)
      let resolved: Awaited<ReturnType<typeof resolveEditorMedia>>
      try {
        resolved = await resolveEditorMedia(session.userId, assetIds)
      } catch {
        return toolRefusal(503, "store_unavailable", "Your files could not be read right now. Nothing was added.", "Try again in a minute.")
      }
      if (resolved.refused.length > 0) {
        const onlyNotMedia = resolved.refused.every((r) => r.reason === "not_media")
        return toolRefusal(
          onlyNotMedia ? 422 : 404,
          onlyNotMedia ? "unsupported_media" : "asset_not_found",
          `Nothing was added: ${resolved.refused.map((r) => `${r.assetId} (${REASON_TEXT[r.reason]})`).join("; ")}.`,
          onlyNotMedia ? "Choose image, video or audio files, then send them again." : "Check the ids with browse_uploads or get_asset, then send the files again.",
          { refused: resolved.refused },
        )
      }
      const out = await callEditor(fastify, session, {
        kind: "add_media",
        method: "POST",
        url: commandsUrl(args.session_id),
        payload: {
          kind: "add_media",
          args: {
            items: resolved.items.map(({ assetId, url, name, mime }) => ({ assetId, url, name, mime })),
            ...(args.place
              ? {
                  place: {
                    atSeconds: args.place.at_seconds,
                    ...(args.place.track_id !== undefined ? { trackId: args.place.track_id } : {}),
                    ...(args.place.new_track !== undefined ? { newTrack: args.place.new_track } : {}),
                  },
                }
              : {}),
            ...(args.label !== undefined ? { label: args.label } : {}),
            ...(args.agent !== undefined ? { agent: args.agent } : {}),
          },
        },
      })
      if (!out.ok) return refusalResult(withAssetNote(out.refusal, assetIds))
      const result = (out.body.result && typeof out.body.result === "object" ? out.body.result : {}) as Record<string, unknown>
      return jsonResult(agentShape({ ...result, ...(out.body.requestId !== undefined ? { requestId: out.body.requestId } : {}) }))
    },
  )
}
