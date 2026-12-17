import { normalizeSpeakerViewNodes } from "../../normalize-speaker-view-nodes.js"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { hasCredits } from "../../config.js"
import { findCloudOnlyNodeTypes, cloudOnlyRejectionMessage } from "../../cloud-only-nodes.js"
import { deniedNodeRejectionMessage } from "../../surface-deny.js"
import { findDeniedNodeTypesForUser } from "../../availability-viewer.js"
import { z } from "zod"
import { clientRequestIdSchema, idempotencyHeaders } from "./_verb-helpers.js"
import { balanceRefusal } from "../amounts.js"
import { walletRefusalNoteOf } from "../wallet-refusal-note.js"
import type { FastifyInstance } from "fastify"
import { stripExportContent, stripUnownedRefs, stripTransientRuntimeData, type WorkflowExport } from "@nodaro/shared/workflow"
import { stripStudioDraftWorkflow } from "@nodaro/shared/pipeline"
import { normalizeNodeModelParams, describeNodeAdjustments } from "@nodaro/shared/nodes"
import { describeServerNodeModelMoves, storedWorkflowNodeIds, withOfferedServerNodeModels, type ServerNodeModelMove } from "../../new-node-models.js"
import { normalizeVideoOverlayNodes } from "@nodaro/shared/video"
import type { GenericNode } from "@nodaro/shared/types"
import type { McpSession } from "../session.js"
import { reconcileWorkflowTriggers, type GraphNode } from "../../workflow-trigger-sync.js"
import { workflowSavedNodesProviderWords } from "../../provider-words.js"

/**
 * Trigger nodes become real trigger rows on every save lane — this one wrote
 * the graph through PostgREST, so it projects afterwards like the REST lanes
 * do. Never vouches (`vouchNodeIds` absent): an MCP client runs AS the user,
 * and a plain stored credential must not travel on a schedule it minted.
 * Best-effort: the save has landed; a failure is a log line, not an error.
 */
async function projectTriggers(workflowId: string, ownerId: string, callerId: string, nodes: unknown): Promise<void> {
  if (!Array.isArray(nodes)) return
  // An MCP client acting AS the owner is not the owner at the keyboard: it can
  // switch an account trigger off, never arm, widen or re-point one (it names
  // no `accountNodes`). A workspace member writing someone else's workflow
  // leaves that lane as stored. Every other lane projects.
  const ownerIdentity = callerId === ownerId
  const result = await reconcileWorkflowTriggers({ workflowId, userId: ownerId, nodes: nodes as readonly GraphNode[], ownerActing: ownerIdentity })
  if (result.error) console.warn(`[mcp] workflow trigger sync failed for ${workflowId}: ${result.error}`)
}
import { mcpInject } from "../internal-request.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import { supabase } from "../../supabase.js"
import { config } from "../../config.js"
import { laneEditorUrl } from "../../mcp-lane-addresses.js"
import { registerTask } from "../tasks.js"
import { ensureMcpProject } from "./_mcp-project.js"
import { ownedSettingsRefusal } from "./_settings-guard.js"
import { loadMcpWorkflow } from "./_workflow-access.js"
import { previewPendingHint } from "./_resume-hint.js"
import type { HeldFinalRun } from "../../continuation-held-final.js"
import { canChangeWorkflowVisibility } from "../../workflow-access.js"
import { changesStudioPublishFlag } from "../../studio-audience.js"
import {
  asObjectArray,
  assetIdMapForReport,
  collectAssetIds,
  droppedAssetIdsFromReport,
  fetchExportAssets,
  reCreateAssets,
  remapNodeAssetIds,
  remapSettingsReferences,
  workflowExportSchema,
} from "../../workflow-assets.js"
import type { CreatedAssetMap } from "../../workflow-assets.js"
import { describeEdgeAdjustments, normalizeWorkflowEdges, type EdgeAdjustment } from "../../workflow-edge-normalization.js"
import { findUnroutableMedia, rehostForeignMedia } from "../../media-portability.js"
import { deleteWorkflowWithPrivateMedia } from "../../workflow-delete.js"

/**
 * A workflow's saved nodes as the read tools serve them, the REST reads' rule
 * (routes/workflows.ts, `workflowSavedNodesProviderWords`): the words a node
 * saved stay, except words kept for the deployment's admins (a private
 * plugin's); where the deployment hides its provider details, the failure
 * text a node saved loses the provider's names and the provider's own words
 * are left out. Otherwise the nodes exactly as stored, the same value.
 */
function savedNodesShown<T>(nodes: T): T {
  return workflowSavedNodesProviderWords(nodes)
}

/** Refuse Cloud-only node types on editions that can't run them, plus any node
 *  the deployment surface profile denies (B1, business+) — an agent-authored
 *  workflow never passes through the node pickers. The deny check runs on every
 *  edition the gate is open for, so it is not behind the hasCredits() early-out.
 *  Asked per USER (the session's resource owner): a node the admin switch hides
 *  from users is still authorable by an admin, whatever client they drive. */
async function cloudOnlyGuard(nodes: unknown, userId: string): Promise<string | null> {
  const denied = await findDeniedNodeTypesForUser(nodes as ReadonlyArray<{ type?: unknown }> | undefined, userId)
  if (denied.length > 0) return deniedNodeRejectionMessage(denied)
  if (hasCredits()) return null
  const found = findCloudOnlyNodeTypes(nodes as ReadonlyArray<{ type?: unknown }> | undefined)
  return found.length > 0 ? cloudOnlyRejectionMessage(found) : null
}

const readGate: ToolGate = { required: ["workflows:read"] }
const writeGate: ToolGate = { required: ["workflows:write"] }
const executeGate: ToolGate = { required: ["workflows:execute"] }

export interface RegisterWorkflowsOpts {
  server: McpServer
  session: McpSession
  fastify: FastifyInstance
}

/** Standard MCP error shape — keep callers terse. */
function err(text: string) {
  return { content: [{ type: "text" as const, text }], isError: true as const }
}

/**
 * A continue-from-failed refused for a later continuation of the run: the call
 * to make instead — only when that run failed (a run that did not fail cannot
 * be continued from a failure; read it instead). A later run that COMPLETED
 * ran all this one left: the work is done, and its results are there. One
 * that stopped at a Preview review (`continuation_preview_pending`): the run
 * that finishes it (`previewPendingHint` — its Render final, or the one run
 * the refusal names in `next`).
 */
function supersededHint(body: string, workflowId: string): string {
  try {
    const parsed = JSON.parse(body) as {
      error?: { code?: unknown }
      supersededBy?: { executionId?: unknown; status?: unknown }
      executionId?: unknown
      renderNodeIds?: unknown
      reviewNodeIds?: unknown
      next?: HeldFinalRun
    }
    // The newest later continuation stopped at a Preview review: the run that finishes it comes next.
    if (parsed.error?.code === "continuation_preview_pending" && typeof parsed.executionId === "string") {
      const ids = (v: unknown) => (Array.isArray(v) ? v.filter((id): id is string => typeof id === "string") : [])
      const hint = previewPendingHint(workflowId, parsed.executionId, ids(parsed.renderNodeIds), ids(parsed.reviewNodeIds), parsed.next ?? null)
      return ` ${hint} Do not continue this run again before that.`
    }
    const later = parsed.supersededBy
    if (parsed.error?.code !== "continuation_superseded" || typeof later?.executionId !== "string") return ""
    return later.status === "failed"
      ? ` Continue that run instead: run_workflow({ workflow_id: "${workflowId}", continue_from_execution_id: "${later.executionId}", from_failed: true }).`
      : later.status === "completed"
        ? ` That run completed what this one left: the work is done, and its results are on it — read them with get_app_run({ execution_id: "${later.executionId}" }). Do not continue this run again.`
        : ` That run is ${String(later.status)}: read it with get_app_run({ execution_id: "${later.executionId}" }).`
  } catch {
    return ""
  }
}

function ok(text: string, structuredContent?: Record<string, unknown>) {
  return structuredContent
    ? { content: [{ type: "text" as const, text }], structuredContent }
    : { content: [{ type: "text" as const, text }] }
}

/** The reply lines for edge corrections and warnings — the edge twin of the node `healNote`. */
function edgeNote(adjustments: ReadonlyArray<EdgeAdjustment>, warnings: ReadonlyArray<string>): string {
  const parts: string[] = []
  if (adjustments.length > 0) {
    parts.push(
      `\n\nAdjusted ${adjustments.length} edge field(s) so the canvas draws every edge:\n` +
        describeEdgeAdjustments(adjustments).map((l) => `  - ${l}`).join("\n"),
    )
  }
  if (warnings.length > 0) {
    parts.push(
      `\n\nEdge warnings:\n` +
        warnings.map((l) => `  - ${l}`).join("\n") +
        `\n\nHandle ids per node: get_node_skill(<type>).`,
    )
  }
  return parts.join("")
}

function edgeStructured(adjustments: ReadonlyArray<EdgeAdjustment>, warnings: ReadonlyArray<string>): Record<string, unknown> {
  return {
    ...(adjustments.length > 0 ? { edgeAdjustments: adjustments } : {}),
    ...(warnings.length > 0 ? { edgeWarnings: warnings } : {}),
  }
}

/** A duplicate edge id refuses the whole write — nothing is stored. */
function edgeProblems(errors: ReadonlyArray<string>): string {
  return (
    `Edge problems — nothing was written:\n${errors.map((l) => `  - ${l}`).join("\n")}` +
    `\n\nTwo edges cannot share an id; give each its own, or leave the id out and the server assigns one.`
  )
}

/**
 * Turn a route's error response (relayed through `mcpInject`) into readable MCP
 * text. When the body is our standard `{ error: { message } }` envelope — a
 * 403 "only the owner or a workspace admin", a 503 "could not be recorded" —
 * that friendly message IS the answer and the model should see it verbatim.
 * Anything else falls back to the status + raw body.
 */
function mcpRouteError(statusCode: number, body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } }
    if (typeof parsed.error?.message === "string" && parsed.error.message.length > 0) {
      return parsed.error.message
    }
  } catch {
    /* not JSON — fall through */
  }
  return `Error from Nodaro: ${statusCode} ${body}`
}

/**
 * Workflow tools.
 *
 * Every workflow tool except `export_workflow` is scoped to the session's
 * auto-created "mcp" project (`ensureMcpProject()`): list/get/create/run plus
 * delete/get_workflow_json/update_workflow_json/import only ever see workflows
 * that live in that project. `export_workflow` is the one exception — it can
 * read any of the caller's workflows so a user can pull an existing project's
 * workflow into the MCP project via export → import.
 *
 * `run_workflow` calls the existing `/v1/workflows/:id/run` route via
 * `mcpInject()` (the route supports the internal-orchestrator path with
 * `userId` in the body); the rest query Supabase directly, scoped by
 * `user_id` (the service-role client bypasses RLS).
 */
export function registerWorkflows({
  server,
  session,
  fastify,
}: RegisterWorkflowsOpts): void {
  // An in-app session is pinned to the open workflow's project, where "the
  // mcp project" would be a misleading place to tell the model to look. Read
  // when a tool runs, from the session that runs it.
  const projectNoun = (): string => (session.scopedProjectId ? "in this project" : "in mcp project")

  if (passesGate(session, readGate)) {
    server.registerTool(
      "list_workflows",
      {
        title: "List Workflows",
        description:
          "List the workflows in the mcp project (the project MCP tools manage). Workflows in your other projects are not visible here — use export_workflow + import_workflow to bring one in. By default returns only top-level workflows; pass `include_sub_workflows: true` to also surface child sub-workflows.",
        inputSchema: {
          limit: z.number().int().min(1).max(100).optional(),
          cursor: z.string().optional().describe("ISO `created_at` from a prior result"),
          include_sub_workflows: z
            .boolean()
            .optional()
            .default(false)
            .describe(
              "Include child sub-workflows (workflows with parent_workflow_id) in the result. Defaults to false — only top-level workflows are returned.",
            ),
        },
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const mcpProjectId = await ensureMcpProject(session)
        const limit = args.limit ?? 20
        let query = supabase
          .from("workflows")
          .select(
            "id, project_id, name, description, version, thumbnail_url, created_at, updated_at",
          )
          .eq("user_id", session.userId)
          .eq("project_id", mcpProjectId)
          // A month's conversation hub (flows/conversation-store.ts) is a container, not a flow.
          .is("settings->mcpHub", null)
          .order("created_at", { ascending: false })
          .limit(limit)
        if (!args.include_sub_workflows) {
          query = query.is("parent_workflow_id", null)
        }
        if (args.cursor) query = query.lt("created_at", args.cursor)
        const { data, error } = await query
        if (error) return err(`Error: ${error.message}`)
        const rows = data ?? []
        const last = rows[rows.length - 1]
        const nextCursor =
          rows.length === limit && last?.created_at ? (last.created_at as string) : null
        // Every row carries its editor link, so an assistant can offer the
        // user the flow in the app without building an address itself.
        const withLinks = rows.map((row) => ({ ...row, editorUrl: laneEditorUrl(session.addresses, row.id as string) }))
        return ok(JSON.stringify({ data: withLinks, next_cursor: nextCursor }, null, 2))
      },
    )

    server.registerTool(
      "get_workflow",
      {
        title: "Get Workflow",
        description:
          "Get a workflow's metadata (name, description, version, timestamps) from the mcp project.",
        inputSchema: { workflow_id: z.string().uuid() },
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const loaded = await loadMcpWorkflow(
          session,
          args.workflow_id,
          "view",
          "id, project_id, name, description, version, thumbnail_url, created_at, updated_at",
        )
        if (!loaded.ok) return err(loaded.message)
        return ok(JSON.stringify({ data: { ...loaded.row, editorUrl: laneEditorUrl(session.addresses, args.workflow_id) } }, null, 2))
      },
    )

    server.registerTool(
      "get_workflow_json",
      {
        title: "Get Workflow JSON",
        description:
          "Get the full React Flow JSON for a workflow in the mcp project. Returns nodes, edges, settings, name, updated_at and version (pass it back as expected_version to update_workflow_json).",
        inputSchema: { workflow_id: z.string().uuid() },
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const loaded = await loadMcpWorkflow(
          session,
          args.workflow_id,
          "view",
          "id, project_id, name, nodes, edges, settings, updated_at, version",
        )
        if (!loaded.ok) return err(loaded.message)
        // Same rule as the REST `GET /v1/workflows/:id`: a `view` reader never
        // receives the owner's studio drafts, runs in flight or voice plans
        // (empty media slots, per-scene run markers, a take's voice record —
        // and the same things in the bin). `edit` / `own` read them raw — an
        // editor writes the graph back whole.
        const row = loaded.access === "view" ? stripStudioDraftWorkflow(loaded.row) : loaded.row
        return ok(
          JSON.stringify(
            {
              name: row.name,
              nodes: savedNodesShown(row.nodes ?? []),
              edges: row.edges ?? [],
              settings: row.settings ?? {},
              updated_at: row.updated_at,
              // The CAS token `update_workflow_json` asks for as `expected_version`
              // — the doc promised it here long before the read side supplied it.
              version: row.version,
              editorUrl: laneEditorUrl(session.addresses, args.workflow_id),
            },
            null,
            2,
          ),
        )
      },
    )

    server.registerTool(
      "export_workflow",
      {
        title: "Export Workflow",
        description:
          "Export a workflow as a portable JSON bundle. Works on any of your workflows (not just the mcp project). Use with_assets=true to include character, object, and location data.",
        inputSchema: {
          workflow_id: z.string().uuid(),
          with_assets: z
            .boolean()
            .optional()
            .describe(
              "When true, includes character/object/location entity data in the export. Default false (template mode).",
            ),
        },
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const includeAssets = args.with_assets === true
        // `export_workflow` reaches any of the caller's workflows, so no "mcp"
        // project floor — but in a workspace it is still an access-gated `view`.
        const loaded = await loadMcpWorkflow(
          session,
          args.workflow_id,
          "view",
          "id, name, nodes, edges, settings",
          { personalProjectFloor: false },
        )
        if (!loaded.ok) return err(loaded.message)
        // Same rule as the REST export: a `view` reader exports no studio
        // drafts, runs in flight or voice plans, and no asset only those
        // drafts reference.
        const row = loaded.access === "view" ? stripStudioDraftWorkflow(loaded.row) : loaded.row
        const settings = row.settings
        const rawNodes = asObjectArray(row.nodes)
        const result: WorkflowExport = {
          version: 1,
          exportedAt: new Date().toISOString(),
          name: row.name as string,
          nodes: savedNodesShown(includeAssets
            ? stripUnownedRefs(rawNodes as unknown as GenericNode[])
            : stripExportContent(rawNodes as unknown as GenericNode[])) as unknown as GenericNode[],
          edges: (row.edges ?? []) as WorkflowExport["edges"],
          settings: (settings ?? {}) as Record<string, unknown>,
        }

        if (includeAssets) {
          // Graph AND settings, exactly as the REST export collects them.
          const ids = collectAssetIds(rawNodes, settings)
          const assetsResult = await fetchExportAssets(ids, session.userId)
          if ("error" in assetsResult) return err(`Error: ${assetsResult.error}`)
          result.assets = assetsResult
        }

        // Same portability note the REST export carries (#866), over the graph
        // and the bundled entities' images alike (#1088).
        const unreachableMedia = findUnroutableMedia(result.nodes, result.assets)
        if (unreachableMedia.length > 0) result.portability = { unreachableMedia }

        return ok(JSON.stringify(result, null, 2))
      },
    )
  }

  if (passesGate(session, writeGate)) {
    server.registerTool(
      "create_workflow",
      {
        title: "Create Workflow",
        description:
          "Create a new (empty or seeded) workflow in the mcp project. Returns the new workflow id." +
          " Any AI prompt node's `data` may carry `promptPrefix` / `promptSuffix` — pre/post text wrapped around its prompt at run time (settings-only; see get_node_skill for the node's fields).",
        inputSchema: {
          name: z.string().min(1).max(200),
          description: z.string().max(2000).optional(),
          nodes: z.array(z.record(z.string(), z.unknown())).optional(),
          edges: z.array(z.record(z.string(), z.unknown())).optional(),
          settings: z.record(z.string(), z.unknown()).optional(),
        },
        annotations: { readOnlyHint: false, destructiveHint: false },
      },
      async (args) => {
        const mcpProjectId = await ensureMcpProject(session)
        const cloudOnlyErr = await cloudOnlyGuard(args.nodes, session.userId)
        if (cloudOnlyErr) return err(cloudOnlyErr)

        // Edges first: legacy handle names rewired (the editor's own load-time
        // rules), missing ids given, a broken edge dropped with a warning, a
        // handle the node does not declare kept and warned about, a duplicate
        // id refused before anything is written.
        const edgeResult = normalizeWorkflowEdges(
          (args.nodes ?? []) as Array<{ id?: unknown; type?: unknown }>,
          args.edges ?? [],
        )
        if (edgeResult.errors.length > 0) return err(edgeProblems(edgeResult.errors))
        const createEdgeWarnings = [...edgeResult.warnings, ...edgeResult.dropped]
        // A node that names no model starts on one the deployment offers, as in the editor (new-node-models.ts).
        const offered = await withOfferedServerNodeModels((args.nodes ?? []) as Array<{ id?: unknown; type?: unknown; data?: unknown }>, {
          userId: session.userId,
        })
        // Heal impossible provider/parameter pairs at the write boundary —
        // same reason as update_workflow_json: an agent-authored node never
        // renders the config panel, so nothing else ever snaps its values.
        // Then the Video Overlay pass: presets expanded, and a layer whose
        // `overlay<i>` handle these edges wire keeps no stored `imageUrl`.
        // A run's state is never saved (`TRANSIENT_RUNTIME_KEYS`), on a create as on every save.
        const storedNodes = stripTransientRuntimeData(
          normalizeSpeakerViewNodes(
            normalizeVideoOverlayNodes(
              normalizeNodeModelParams(offered.nodes).nodes,
              edgeResult.edges,
            ),
          ) as Array<{ data?: Record<string, unknown> }>,
        )
        const { data, error } = await supabase
          .from("workflows")
          .insert({
            project_id: mcpProjectId,
            user_id: session.userId,
            name: args.name,
            description: args.description ?? null,
            nodes: storedNodes,
            edges: edgeResult.edges,
            settings: args.settings ?? {},
          })
          .select("id, name, created_at, updated_at")
          .single()
        if (error || !data) return err(`Error: ${error?.message ?? "Failed to create workflow"}`)
        const row = data as Record<string, unknown>
        await projectTriggers(row.id as string, session.userId, session.userId, storedNodes)
        const editorUrl = laneEditorUrl(session.addresses, row.id as string)
        const createMoves = describeServerNodeModelMoves(offered.moved)
        return ok(
          `Created workflow "${row.name as string}" (id ${row.id as string}) in the mcp project. Open it in the editor: ${editorUrl}${createMoves ? `\n\n${createMoves}` : ""}${edgeNote(edgeResult.adjustments, createEdgeWarnings)}`,
          {
            id: row.id,
            name: row.name,
            editorUrl,
            ...(offered.moved.length > 0 ? { modelMoves: offered.moved } : {}),
            ...edgeStructured(edgeResult.adjustments, createEdgeWarnings),
          },
        )
      },
    )

    server.registerTool(
      "delete_workflow",
      {
        title: "Delete Workflow",
        description:
          "Delete a workflow from the mcp project. Workflows in other projects are not visible via MCP.",
        inputSchema: { workflow_id: z.string().uuid() },
        annotations: { readOnlyHint: false, destructiveHint: true },
      },
      async (args) => {
        // Workspace context: the delete goes through the REST route, which
        // carries the whole P10 delete invariant that must not be reimplemented
        // here — `canDeleteWorkflow` (an editor grant may change work, never
        // end it), the refusal to delete a personal workflow on someone else's
        // behalf, the write-ahead audit entry (or a 503 when it cannot be
        // recorded), and the cascade RPC keyed by the CREATOR's id. Routing
        // through `mcpInject` reuses all of it; the workspace header travels
        // automatically, and a DELETE carries no body, so the caller's identity
        // rides the `x-internal-user-id` header the auth hook reads for
        // bodyless internal injects.
        if (session.workspaceId) {
          const res = await mcpInject(fastify, session, {
            method: "DELETE",
            url: `/v1/workflows/${encodeURIComponent(args.workflow_id)}`,
            headers: { "x-internal-user-id": session.userId },
          })
          if (res.statusCode >= 400) return err(mcpRouteError(res.statusCode, res.body))
          return ok(`Deleted workflow ${args.workflow_id}.`, {
            id: args.workflow_id,
            deleted: true,
          })
        }

        // No workspace (every caller today, and every caller while
        // ORGS_ENABLED is off): unchanged — creator plus the isolated "mcp"
        // project, a raw delete with no audit. Byte-identical to before P11.
        const mcpProjectId = await ensureMcpProject(session)
        const { data: existing, error: lookupError } = await supabase
          .from("workflows")
          .select("id, project_id, hub:settings->mcpHub")
          .eq("id", args.workflow_id)
          .eq("user_id", session.userId)
          .maybeSingle()
        if (lookupError) return err(`Error: ${lookupError.message}`)
        if (!existing || (existing as Record<string, unknown>).project_id !== mcpProjectId) {
          return err(`Workflow not found ${projectNoun()}`)
        }
        // A month's hub holds every conversation of that month: deleting it would
        // delete them all. Delete a conversation itself instead.
        if ((existing as Record<string, unknown>).hub) {
          return err("That is the month's container of MCP conversations; delete a single conversation instead.")
        }
        // Through the one delete funnel (lib/workflow-delete.ts, decided
        // 2026-11-25): its private media, covers and held steps go with it, and
        // what its jobs recorded as stored is given back to each owner.
        try {
          const deleted = await deleteWorkflowWithPrivateMedia({ workflowId: args.workflow_id, userId: session.userId })
          if (!deleted) return err(`Workflow not found ${projectNoun()}`)
        } catch (e) {
          return err(`Error: ${e instanceof Error ? e.message : String(e)}`)
        }
        return ok(`Deleted workflow ${args.workflow_id} from the mcp project.`, {
          id: args.workflow_id,
          deleted: true,
        })
      },
    )

    server.registerTool(
      "update_workflow_json",
      {
        title: "Update Workflow JSON",
        description:
          "Update a workflow in the mcp project: replace its node graph (nodes + edges together), and/or its settings, and/or its thumbnail_url. All content fields are optional — e.g. pass only thumbnail_url to set the preview image without re-sending the graph. Supply expected_updated_at or expected_version (from get_workflow_json) to enable optimistic concurrency control." +
          " Any AI prompt node's `data` may carry `promptPrefix` / `promptSuffix` — pre/post text wrapped around its prompt at run time (settings-only; see get_node_skill for the node's fields).",
        inputSchema: {
          workflow_id: z.string().uuid(),
          nodes: z.array(z.record(z.string(), z.unknown())).optional(),
          edges: z.array(z.record(z.string(), z.unknown())).optional(),
          settings: z
            .record(z.string(), z.unknown())
            .optional()
            .describe(
              "Replaces settings wholesale. A stored key another writer owns (`studio`, `mcpConversation`, `mcpHub`) must come back unchanged, copied from get_workflow_json, or the write is refused.",
            ),
          thumbnail_url: z
            .string()
            .url()
            .nullable()
            .optional()
            .describe(
              "Public URL of the workflow's thumbnail/preview image, or null to clear it. Must be an already-hosted image URL.",
            ),
          expected_updated_at: z
            .string()
            .optional()
            .describe(
              "Optimistic concurrency — the updated_at from get_workflow_json. If provided and the DB updated_at doesn't match, returns a conflict error.",
            ),
          expected_version: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe(
              "Integer CAS — the version from get_workflow_json. Preferred over expected_updated_at (monotonic counter bumped by the DB on every content change).",
            ),
          delta: z
            .object({
              base_version: z.number().int().min(1).describe("The version from get_workflow_json this delta was computed against; the write is refused (conflict) if the workflow moved on."),
              upsert_nodes: z.array(z.record(z.string(), z.unknown())).optional().describe("Whole nodes to add or replace, matched by id."),
              delete_node_ids: z.array(z.string()).optional().describe("Node ids to remove (their edges are removed by the server)."),
              upsert_edges: z.array(z.record(z.string(), z.unknown())).optional().describe("Whole edges to add or replace, matched by id."),
              delete_edge_ids: z.array(z.string()).optional().describe("Edge ids to remove."),
              set: z
                .object({
                  name: z.string().min(1).max(200).optional(),
                  settings: z.record(z.string(), z.unknown()).optional().describe("Merged key by key: a key you send replaces the stored one, a key you leave out stays. An owned key (`studio`, `mcpConversation`, `mcpHub`) may only be sent unchanged."),
                })
                .optional(),
            })
            .optional()
            .describe(
              "Id-keyed partial update applied atomically against base_version (from get_workflow_json): upsert or delete whole nodes and edges by id, optionally set name/settings. " +
                "Mutually exclusive with nodes/edges/settings/thumbnail_url/expected_*. Prefer this over re-sending the whole graph — a stale full-body write clobbers concurrent edits.",
            ),
        },
        annotations: { readOnlyHint: false, destructiveHint: false },
      },
      async (args) => {
        // DELTA (audit 2026-09-06 fix #6): the REST route has carried the
        // id-keyed delta protocol since P3 (migration 219, `apply_workflow_delta`
        // — access at `edit`, the audience gate on `set.settings`, the atomic
        // version CAS). Forward it there rather than re-implement the RPC; the
        // mcp-project floor stays this tool's (the route accepts any workflow
        // the caller may edit).
        if (args.delta !== undefined) {
          const mixed =
            args.nodes !== undefined || args.edges !== undefined || args.settings !== undefined ||
            args.thumbnail_url !== undefined || args.expected_updated_at !== undefined || args.expected_version !== undefined
          if (mixed) {
            return err("`delta` is mutually exclusive with nodes/edges/settings/thumbnail_url/expected_updated_at/expected_version — send one representation.")
          }
          const loaded = await loadMcpWorkflow(session, args.workflow_id, "edit", "id, settings")
          if (!loaded.ok) return err(loaded.message)
          // The owned-settings guard (_settings-guard.ts). The RPC merges
          // `set.settings` key by key, so a key left out is kept: only an
          // owned key SENT changed (or as null) is refused.
          if (args.delta.set?.settings !== undefined) {
            const refusal = ownedSettingsRefusal(args.delta.set.settings, loaded.row.settings, "merge")
            if (refusal) return err(refusal)
          }
          const d = args.delta
          const res = await mcpInject(fastify, session, {
            method: "PATCH",
            url: `/v1/workflows/${encodeURIComponent(args.workflow_id)}`,
            headers: { "x-internal-user-id": session.userId },
            payload: {
              userId: session.userId,
              mcp_client: session.clientName,
              delta: {
                baseVersion: d.base_version,
                ...(d.upsert_nodes !== undefined ? { upsertNodes: d.upsert_nodes } : {}),
                ...(d.delete_node_ids !== undefined ? { deleteNodeIds: d.delete_node_ids } : {}),
                ...(d.upsert_edges !== undefined ? { upsertEdges: d.upsert_edges } : {}),
                ...(d.delete_edge_ids !== undefined ? { deleteEdgeIds: d.delete_edge_ids } : {}),
                ...(d.set !== undefined ? { set: d.set } : {}),
              },
            },
          })
          if (res.statusCode === 409) {
            let current: { currentVersion?: number; currentUpdatedAt?: string } = {}
            try { current = (JSON.parse(res.body) as { error?: typeof current }).error ?? {} } catch { /* opaque */ }
            return err(
              `Workflow was modified since you last read it${current.currentVersion !== undefined ? ` (current version ${current.currentVersion})` : ""}. ` +
                "Fetch the latest with get_workflow_json and retry the delta with its version as base_version.",
            )
          }
          if (res.statusCode >= 400) return err(mcpRouteError(res.statusCode, res.body))
          let out: { id?: string; version?: number; updatedAt?: string; edgeAdjustments?: EdgeAdjustment[]; edgeWarnings?: string[] } = {}
          try { out = (JSON.parse(res.body) as { data?: typeof out }).data ?? {} } catch { /* opaque */ }
          // The route normalised the delta's edges exactly as the full-body
          // form does here; what it changed or doubted is relayed the same way.
          const deltaAdjustments = out.edgeAdjustments ?? []
          const deltaWarnings = out.edgeWarnings ?? []
          const deltaEditorUrl = laneEditorUrl(session.addresses, args.workflow_id)
          return ok(`Applied delta to workflow ${args.workflow_id} (version ${out.version ?? "?"}). Open it in the editor: ${deltaEditorUrl}${edgeNote(deltaAdjustments, deltaWarnings)}`, {
            id: args.workflow_id,
            editorUrl: deltaEditorUrl,
            ...(out.version !== undefined ? { version: out.version } : {}),
            ...(out.updatedAt !== undefined ? { updated_at: out.updatedAt } : {}),
            ...edgeStructured(deltaAdjustments, deltaWarnings),
          })
        }

        // Fork on workspace, exactly as the by-id reads do. In a workspace the
        // P10 seam decides who may write (`edit` access) and the write is scoped
        // to the id alone; with no workspace the long-standing creator + "mcp"
        // -project scoping is kept, byte-identical to before P11. `edit` here
        // means a view-only member gets "not found", the same answer these
        // tools have always given for a workflow the caller may not reach.
        const isWorkspace = session.workspaceId !== undefined
        let mcpProjectId: string | null = null
        let storedSettings: unknown
        // The version the stored settings were read at: a settings replace is
        // pinned to it below, so the guard never judges a column that moved.
        let storedVersion: number | undefined
        if (isWorkspace) {
          const loaded = await loadMcpWorkflow(session, args.workflow_id, "edit", "id, settings, version")
          if (!loaded.ok) return err(loaded.message)
          storedSettings = loaded.row.settings
          const v = (loaded.row as { version?: unknown }).version
          storedVersion = typeof v === "number" ? v : undefined
        } else {
          mcpProjectId = await ensureMcpProject(session)
        }

        // nodes + edges are a unit (the handle migration needs both). Allow
        // neither (metadata-only update) or both — never just one.
        const hasNodes = args.nodes !== undefined
        const hasEdges = args.edges !== undefined
        if (hasNodes !== hasEdges) {
          return err("Provide both `nodes` and `edges` together, or neither.")
        }
        const cloudOnlyUpdateErr = await cloudOnlyGuard(args.nodes, session.userId)
        if (cloudOnlyUpdateErr) return err(cloudOnlyUpdateErr)
        if (!hasNodes && args.settings === undefined && args.thumbnail_url === undefined) {
          return err(
            "Nothing to update — provide nodes+edges, settings, and/or thumbnail_url.",
          )
        }

        // The owned-settings guard (_settings-guard.ts): a full-body replace
        // that changes or drops a stored key another writer owns — Studio's
        // document, an assistant conversation's record, a hub's month marker
        // — is refused. The workspace fork loaded `settings` above; the
        // no-workspace fork reads it here, only when a settings replace is on
        // the table, under the same floor the UPDATE below uses.
        if (args.settings !== undefined) {
          if (!isWorkspace) {
            const { data: current, error: readError } = await supabase
              .from("workflows")
              .select("settings, version")
              .eq("id", args.workflow_id)
              .eq("user_id", session.userId)
              .eq("project_id", mcpProjectId!)
              .maybeSingle()
            if (readError) return err(`Error: ${readError.message}`)
            const row = current as { settings?: unknown; version?: unknown } | null
            storedSettings = row?.settings
            storedVersion = typeof row?.version === "number" ? row.version : undefined
          }
          const refusal = ownedSettingsRefusal(args.settings, storedSettings, "replace")
          if (refusal) return err(refusal)
        }

        // Audience gate — workspace only. A settings write that would change WHO
        // can reach the workflow (`studio.shared` opens the no-auth public read;
        // `presentationSettings.shareReadOnly` widens who may spend the owner's
        // credits through a share link) is asked of `canChangeWorkflowVisibility`
        // — the same authority the two REST PATCH paths ask. MCP update is a
        // third settings door and has no RLS underneath it, so without this an
        // edit-level member could publish the creator's work to the whole class,
        // or the open internet, in one write. With no workspace the caller is the
        // creator, who passes that check by definition, so the gate is skipped.
        if (
          isWorkspace &&
          args.settings !== undefined &&
          changesStudioPublishFlag(args.settings, storedSettings)
        ) {
          if (!(await canChangeWorkflowVisibility(session.userId, args.workflow_id))) {
            return err(
              "Only the owner or a workspace admin can change who this workflow is shared with.",
            )
          }
        }

        const updates: Record<string, unknown> = {
          updated_at: new Date().toISOString(),
        }
        let nodeAdjustments: ReturnType<typeof normalizeNodeModelParams>["adjustments"] = []
        let modelMoves: readonly ServerNodeModelMove[] = []
        let edgeAdjustments: EdgeAdjustment[] = []
        let edgeWarnings: string[] = []
        if (hasNodes) {
          // Edges first: legacy handle names rewired, missing ids given, a
          // broken edge dropped with a warning, a duplicate id refused before
          // anything is written.
          const edgeResult = normalizeWorkflowEdges(
            args.nodes as Array<{ id?: unknown; type?: unknown }>,
            args.edges ?? [],
          )
          if (edgeResult.errors.length > 0) return err(edgeProblems(edgeResult.errors))
          const migratedEdges = edgeResult.edges
          edgeAdjustments = edgeResult.adjustments
          edgeWarnings = [...edgeResult.warnings, ...edgeResult.dropped]
          // A NEW node that names no model starts on one the deployment offers, as in the editor
          // (new-node-models.ts); a node already in the stored graph keeps what it holds.
          const offered = await withOfferedServerNodeModels(args.nodes as Array<{ id?: unknown; type?: unknown; data?: unknown }>, {
            userId: session.userId,
            storedIds: storedWorkflowNodeIds(() => {
              let read = supabase.from("workflows").select("nodes").eq("id", args.workflow_id)
              if (!isWorkspace) read = read.eq("user_id", session.userId).eq("project_id", mcpProjectId!)
              return read.maybeSingle()
            }),
          })
          modelMoves = offered.moved
          // Server-side strip of transient run-state (status/jobId/progress) —
          // agent-authored graphs must never seed phantom "running" state.
          const stripped = stripTransientRuntimeData(offered.nodes as Array<{ data?: Record<string, unknown> }>)
          // …and heal impossible provider/parameter pairs. An agent writing JSON
          // never renders the config panel, so the panel's provider-aware
          // dropdown and its stale-value snap never run for these nodes. Left
          // alone, a pair like gpt-image + 16:9 survives to the provider call
          // and aborts the whole run at generate-time (incident 2026-08-09).
          const healed = normalizeNodeModelParams(stripped as Array<{ id?: unknown; type?: unknown; data?: unknown }>)
          nodeAdjustments = healed.adjustments
          // Video Overlay: presets expanded; a wired layer keeps no `imageUrl`.
          // Speaker View: an unknown id falls back and a layout the aspect rules out snaps.
          updates.nodes = normalizeSpeakerViewNodes(normalizeVideoOverlayNodes(healed.nodes, migratedEdges))
          updates.edges = migratedEdges
        }
        if (args.settings !== undefined) updates.settings = args.settings
        if (args.thumbnail_url !== undefined) updates.thumbnail_url = args.thumbnail_url
        // Atomic optimistic concurrency: fold the version check INTO the UPDATE
        // (no read-then-write race). When expected_updated_at is provided it is
        // part of the match, so a concurrent writer that bumped updated_at between
        // the caller's read and this write makes the UPDATE match 0 rows instead
        // of silently clobbering their edit. Mirrors update_character / update_location
        // and the REST PATCH /v1/workflows/:id.
        let query = supabase
          .from("workflows")
          .update(updates)
          .eq("id", args.workflow_id)
        // The no-workspace floor: creator + "mcp" project. In a workspace the
        // row was already access-judged by `loadMcpWorkflow` above, so the write
        // is scoped to the id alone (the row may belong to another member).
        if (!isWorkspace) {
          query = query.eq("user_id", session.userId).eq("project_id", mcpProjectId!)
        }
        if (args.expected_updated_at !== undefined) {
          query = query.eq("updated_at", args.expected_updated_at)
        }
        if (args.expected_version !== undefined) {
          query = query.eq("version", args.expected_version)
        }
        // A settings replace is pinned to the version its guard read the
        // column at, whatever the caller pinned: a step the server wrote in
        // between (an assistant conversation's record moves on every step)
        // would otherwise be replaced by what the agent echoed, past a guard
        // that judged a column that no longer exists. A caller's own pin only
        // narrows the match further; a miss reads as "modified since".
        const pinnedToRead = args.settings !== undefined && storedVersion !== undefined
        if (pinnedToRead) query = query.eq("version", storedVersion)
        const { data, error } = await query.select("id, name, updated_at, version, user_id").maybeSingle()
        if (error) return err(`Error: ${error.message}`)
        if (data && updates.nodes !== undefined) {
          // Rows belong to the workflow's OWNER (the cron re-checks the owner's
          // access on every fire), which in a workspace may not be the caller.
          const ownerId = typeof (data as { user_id?: unknown }).user_id === "string" ? (data as { user_id: string }).user_id : session.userId
          await projectTriggers(args.workflow_id, ownerId, session.userId, updates.nodes)
        }
        if (!data) {
          // 0 rows matched. Distinguish a stale-version conflict from a genuine
          // not-found (only does the extra read on this rare path).
          if (args.expected_updated_at !== undefined || args.expected_version !== undefined || pinnedToRead) {
            let existsQuery = supabase
              .from("workflows")
              .select("id")
              .eq("id", args.workflow_id)
            if (!isWorkspace) {
              existsQuery = existsQuery.eq("user_id", session.userId).eq("project_id", mcpProjectId!)
            }
            const { data: stillExists } = await existsQuery.maybeSingle()
            if (stillExists) {
              return err(
                "Workflow was modified since you last read it. Fetch the latest JSON with get_workflow_json and retry.",
              )
            }
          }
          return err(`Workflow not found ${projectNoun()}`)
        }
        const updated = data as Record<string, unknown>
        const changed: string[] = []
        if (hasNodes) changed.push(`${args.nodes!.length} nodes`)
        if (args.settings !== undefined) changed.push("settings")
        if (args.thumbnail_url !== undefined) changed.push("thumbnail")
        // Tell the agent what we corrected. Silently healing would leave it
        // believing it wrote 16:9 and re-sending the same pair next turn.
        const healNote =
          nodeAdjustments.length > 0
            ? `\n\nAdjusted ${nodeAdjustments.length} parameter(s) the selected model does not accept:\n` +
              describeNodeAdjustments(nodeAdjustments).map((l) => `  - ${l}`).join("\n")
            : ""
        const updatedEditorUrl = laneEditorUrl(session.addresses, args.workflow_id)
        const moveNote = describeServerNodeModelMoves(modelMoves)
        return ok(
          `Updated workflow ${args.workflow_id} (${changed.join(", ")}). Open it in the editor: ${updatedEditorUrl}${moveNote ? `\n\n${moveNote}` : ""}${healNote}${edgeNote(edgeAdjustments, edgeWarnings)}`,
          {
            id: updated.id,
            name: updated.name,
            editorUrl: updatedEditorUrl,
            updated_at: updated.updated_at,
            version: updated.version,
            ...(nodeAdjustments.length > 0 ? { adjustments: nodeAdjustments } : {}),
            ...(modelMoves.length > 0 ? { modelMoves } : {}),
            ...edgeStructured(edgeAdjustments, edgeWarnings),
          },
        )
      },
    )

    server.registerTool(
      "import_workflow",
      {
        title: "Import Workflow",
        description:
          "Import a workflow from a JSON bundle (from export_workflow) into the mcp project. Re-creates any bundled character/object/location assets under your account.",
        inputSchema: {
          workflow_json: z.string().describe("The JSON string from export_workflow"),
        },
        annotations: { readOnlyHint: false, destructiveHint: false },
      },
      async (args) => {
        let parsedJson: unknown
        try {
          parsedJson = JSON.parse(args.workflow_json)
        } catch {
          return err("workflow_json is not valid JSON.")
        }
        const parsed = workflowExportSchema.safeParse(parsedJson)
        if (!parsed.success) {
          return err(
            `Not a valid workflow bundle: ${parsed.error.issues[0]?.message ?? "unknown error"}`,
          )
        }
        const wf = parsed.data
        const mcpProjectId = await ensureMcpProject(session)

        // Same as the REST import: the bundle's media — the graph's (#866) and
        // the bundled entities' (#1088) — is copied into the importer's own
        // storage BEFORE anything is created from it, because the rows
        // `reCreateAssets` inserts must already point at the copies. One pass,
        // one decision per URL. Never throws.
        const {
          nodes: portableNodes,
          assets: portableAssets,
          settings: portableSettings,
          report: importReport,
        } = await rehostForeignMedia(wf.nodes, session.userId, {
          ...(wf.assets ? { assets: wf.assets } : {}),
          // Rewrite-only, exactly as the REST import passes it.
          ...(wf.settings ? { settings: wf.settings } : {}),
        })

        // Re-create bundled assets, mapping old DB id → the new row (node_id preserved).
        let assetIdMap: CreatedAssetMap = new Map()
        if (portableAssets) {
          const result = await reCreateAssets(portableAssets, session.userId, mcpProjectId)
          if (result instanceof Map) {
            assetIdMap = result
          } else {
            return err(`Error creating ${result.error.kind}: ${result.error.message}`)
          }
        }

        // Heal impossible provider/parameter pairs on the way in — an imported
        // bundle can carry values authored against a different model (or a
        // hand-edited JSON), and nothing downstream re-checks them. The remap
        // re-points node entity fields AND the `@`-chips in node data (#1088).
        // Every imported node is new here: one that names no model starts on one this deployment offers.
        const importOffered = await withOfferedServerNodeModels(
          remapNodeAssetIds(
            portableNodes,
            assetIdMap,
            droppedAssetIdsFromReport(importReport.assetsSkipped),
          ) as Array<{ id?: unknown; type?: unknown; data?: unknown }>,
          { userId: session.userId },
        )
        const remappedNodes = normalizeNodeModelParams(importOffered.nodes).nodes
        // The settings blob's chips follow the same rows as the graph's.
        const remappedSettings = remapSettingsReferences(portableSettings, assetIdMap) ?? {}
        if (portableAssets) {
          importReport.assetIdMap = assetIdMapForReport(assetIdMap)
        }

        const importEdgeResult = normalizeWorkflowEdges(
          remappedNodes as Array<{ id?: unknown; type?: unknown }>,
          (wf.edges ?? []) as Array<{ id?: string; source?: string; target?: string; sourceHandle?: string | null; targetHandle?: string | null }>,
        )
        if (importEdgeResult.errors.length > 0) return err(edgeProblems(importEdgeResult.errors))
        const migratedEdges = importEdgeResult.edges
        const importEdgeWarnings = [...importEdgeResult.warnings, ...importEdgeResult.dropped]
        // Video Overlay: presets expanded; a wired layer keeps no `imageUrl`.
        // …and a run's state is never saved (`TRANSIENT_RUNTIME_KEYS`), on an import as on every save.
        const importedNodes = stripTransientRuntimeData(
          normalizeSpeakerViewNodes(normalizeVideoOverlayNodes(remappedNodes, migratedEdges)) as Array<{ data?: Record<string, unknown> }>,
        )

        const { data: newWorkflow, error: wfError } = await supabase
          .from("workflows")
          .insert({
            project_id: mcpProjectId,
            user_id: session.userId,
            name: wf.name,
            nodes: importedNodes,
            edges: migratedEdges,
            settings: remappedSettings,
          })
          .select("id, name, created_at, updated_at")
          .single()
        if (wfError || !newWorkflow) {
          return err(`Error: ${wfError?.message ?? "Failed to create workflow"}`)
        }
        const row = newWorkflow as Record<string, unknown>
        await projectTriggers(row.id as string, session.userId, session.userId, importedNodes)

        const mediaNotes = [
          importReport.rehosted > 0 ? `${importReport.rehosted} media file(s) copied onto this instance.` : "",
          importReport.unreachable.length > 0
            ? `${importReport.unreachable.length} media URL(s) point at a private host this instance cannot reach — those nodes need their media re-uploaded here: ${importReport.unreachable.map((m) => `${m.nodeLabel ?? m.nodeId} (${m.field})`).join(", ")}.`
            : "",
          importReport.skipped.length > 0
            ? `${importReport.skipped.length} media URL(s) skipped: ${importReport.skipped.map((m) => `${m.nodeLabel ?? m.nodeId} (${m.field}): ${m.reason}`).join("; ")}.`
            : "",
          importReport.assetsSkipped?.length
            ? `${importReport.assetsSkipped.length} bundled entit(y/ies) were not created: ${importReport.assetsSkipped.map((a) => `${a.name || a.id} (${a.kind}): ${a.reason}`).join("; ")}.`
            : "",
          ...(importReport.notes ?? []),
        ].filter(Boolean)
        const editorUrl = laneEditorUrl(session.addresses, row.id as string)
        const importMoves = describeServerNodeModelMoves(importOffered.moved)
        return ok(
          [
            `Imported workflow "${row.name as string}" (id ${row.id as string}) into the mcp project. Open it in the editor: ${editorUrl}`,
            ...mediaNotes,
          ].join(" ") + (importMoves ? `\n\n${importMoves}` : "") + edgeNote(importEdgeResult.adjustments, importEdgeWarnings),
          {
            id: row.id,
            name: row.name,
            editorUrl,
            importReport,
            ...(importOffered.moved.length > 0 ? { modelMoves: importOffered.moved } : {}),
            ...edgeStructured(importEdgeResult.adjustments, importEdgeWarnings),
          },
        )
      },
    )
  }

  if (passesGate(session, executeGate)) {
    server.registerTool(
      "run_workflow",
      {
        title: "Run Workflow",
        description:
          "Run a saved workflow from the mcp project. Returns an execution_id. Retrying after a timeout? Reuse the same client_request_id so the run is not started or charged twice. " +
          "A run that FAILED can be continued from where it stopped: pass continue_from_execution_id with from_failed: true — only the nodes it did not complete run (a failed node in full); what it completed is handed on, never re-run or re-charged. " +
          "With node_ids instead of from_failed, it continues a completed run: only node_ids run, the rest hand on that run's outputs (the call a continuation_preview_pending names).",
        inputSchema: {
          workflow_id: z.string().uuid(),
          client_request_id: clientRequestIdSchema.optional(),
          inputs: z
            .record(z.string(), z.unknown())
            .optional()
            .describe(
              "Optional per-node input overrides, keyed by node id. The value may be a bare scalar/array (e.g. \"blue car\" or [\"a\",\"b\"]) — it's written to that node's main input field — OR an object mapping specific fields to values (e.g. { \"prompt\": \"...\" }).",
            ),
          continue_from_execution_id: z
            .string()
            .uuid()
            .optional()
            .describe("Your own run of this workflow to continue (its execution id): a FAILED one with from_failed: true, or a completed one with node_ids."),
          from_failed: z
            .boolean()
            .optional()
            .describe("With continue_from_execution_id: run only the nodes that run did not complete, plus any node_ids no run of its chain ever ran."),
          node_ids: z
            .array(z.string())
            .optional()
            .describe(
              "Run only these nodes. With from_failed, the nodes to consider; a named node of work that no run of its chain ever ran then runs too, and is charged (never a source, trigger or skipped node). With continue_from_execution_id alone, the nodes the continuation runs (required then).",
            ),
        },
        outputSchema: {
          executionId: z.string(),
          name: z.string().optional(),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: true,
        },
        _meta: {
          "ui/resourceUri": "ui://nodaro/widget/v6/workflow",
          ui: {
            resourceUri: "ui://nodaro/widget/v6/workflow",
            visibility: ["model", "app"],
          },
        },
      },
      async (args) => {
        // Access + existence via the P10 seam (workspace-aware); the ROUTE's
        // `canRunWorkflow` is the authority on whether a paid run may start —
        // running spends money and is stricter than viewing — so `view` is
        // enough here to confirm the caller can see it and to fetch the name.
        // A view-only workspace member therefore passes this gate and is
        // refused by the route with a reason, not a generic "not found". In
        // the no-workspace case `loadMcpWorkflow` keeps the mcp-project floor,
        // byte-identical to the pre-check this replaces.
        // A continuation of a failed run names both. A plain continuation of a
        // completed run names the nodes it runs (node_ids): the run a
        // continuation_preview_pending names in `next`, sent as is.
        // An empty list never stands for "every node": a list that names
        // nothing is a mistake, refused in every mode (decided 2026-10-18).
        if (args.node_ids && args.node_ids.length === 0) {
          return err("node_ids names no node: list the nodes to run, or leave node_ids out to run the whole workflow (with from_failed, what it did not complete of the nodes its chain was first started on, plus what was left failed).")
        }
        if (args.from_failed === true && !args.continue_from_execution_id) {
          return err("from_failed needs continue_from_execution_id: the execution id of the run that failed.")
        }
        if (args.continue_from_execution_id && args.from_failed !== true && !(args.node_ids && args.node_ids.length > 0)) {
          return err(
            "continue_from_execution_id needs from_failed: true (continue a run that failed) or node_ids (the nodes to run, continuing a completed run). " +
              "To render a preview at Final, use render_final.",
          )
        }
        const loaded = await loadMcpWorkflow(session, args.workflow_id, "view", "name")
        if (!loaded.ok) return err(loaded.message)
        const wfRow = loaded.row

        const payload = {
          mcp_client: session.clientName,
          userId: session.userId,
          ...(args.inputs ? { inputOverrides: args.inputs } : {}),
          ...(args.node_ids && args.node_ids.length > 0 ? { nodeIds: args.node_ids } : {}),
          ...(args.continue_from_execution_id ? { continueFromExecutionId: args.continue_from_execution_id } : {}),
          ...(args.continue_from_execution_id && args.from_failed === true ? { continueMode: "from-failed" as const } : {}),
        }
        const res = await mcpInject(fastify, session, {
          method: "POST",
          url: `/v1/workflows/${encodeURIComponent(args.workflow_id)}/run`,
          payload,
          headers: idempotencyHeaders(args.client_request_id),
        })
        if (res.statusCode >= 400) {
          // The route's 402 states its figures in raw credits: a deployment in its
          // own terms is told the refusal without them (lib/mcp/amounts.ts).
          const refusedFor = res.statusCode === 402 ? balanceRefusal("this run") : null
          // …with a deployment wallet's reason and offer, when it gave them.
          const balance = refusedFor === null ? null : refusedFor + walletRefusalNoteOf(res.body)
          return err(balance ?? `Error from Nodaro: ${res.statusCode} ${res.body}${supersededHint(res.body, args.workflow_id)}`)
        }
        let executionId: string | undefined
        let continuedFrom: string | undefined
        try {
          const body = JSON.parse(res.body) as { executionId?: string; continuedFrom?: string }
          executionId = body.executionId
          continuedFrom = typeof body.continuedFrom === "string" ? body.continuedFrom : undefined
        } catch {
          /* fall through */
        }
        if (!executionId) {
          return err(`Submitted but couldn't parse execution_id: ${res.body}`)
        }

        const workflowName =
          ((wfRow as Record<string, unknown>).name as string | undefined) ?? "Workflow"

        registerTask({ taskId: executionId, userId: session.userId, kind: "workflow" })

        // Iframe template lives at ui://nodaro/widget/v6/workflow (declared on
        // tool _meta.ui.resourceUri). Per-call data flows through
        // ui/notifications/tool-result via this structuredContent.
        return {
          content: [
            {
              type: "text" as const,
              text:
                `Started workflow execution ${executionId}. ` +
                // Built on a later continuation of the run asked for (it completed part of what was left).
                (continuedFrom && continuedFrom !== args.continue_from_execution_id
                  ? `It continues from ${continuedFrom}, a later continuation of that run which holds its progress: only what is still left runs. `
                  : "") +
                `Read it with get_app_run(execution_id) — this is an EXECUTION id, not a job id (get_job will not find it): ` +
                `it lists every node's status, text and media, and the run's outcome once it completes ` +
                `("nothing_new" when the nodes had nothing to work on — a feed with no new posts — and nothing failed). ` +
                `While the flow is open in the editor the run shows on the canvas live; otherwise its results land on the next open. ` +
                `Watch it in the editor: ${laneEditorUrl(session.addresses, args.workflow_id)}`,
            },
          ],
          structuredContent: { executionId, name: workflowName, editorUrl: laneEditorUrl(session.addresses, args.workflow_id) },
        }
      },
    )
  }
}
