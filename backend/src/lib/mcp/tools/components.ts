import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { selectWithPerMinute } from "../../listing-per-minute-columns.js"
import { selectWithMax } from "../../listing-max-columns.js"
import { withListedRangeSnake } from "../../app-listing-price.js"
import { LISTING_ESTIMATE_FLAG_COLUMN, listingEstimateFlag, selectWithEstimateFlag } from "../../listing-estimate-flag-column.js"
import { z } from "zod"
import type { FastifyInstance } from "fastify"
import type { McpSession } from "../session.js"
import { mcpInject } from "../internal-request.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import { supabase } from "../../supabase.js"
import { surfaceAllowsPublicOutputs } from "../../surface-profile.js"
import { publishedAppWithheld } from "../../published-app-access.js"
import type { ComponentMetadata } from "@nodaro/shared/apps"
import {
  extractComponentInputSchema,
  flatInputsToOverrides,
} from "../extract-app-inputs.js"
import { cardResultText, uiMeta, clientRequestIdSchema, idempotencyHeaders, GET_JOB_POLL_HINT } from "./_verb-helpers.js"
import { WIDGET_URI } from "../widgets/registrar.js"
import { amountsNote, balanceRefusal, statedAmountFields, unitFields } from "../amounts.js"
import { walletRefusalNoteOf } from "../wallet-refusal-note.js"
import { LISTED_APP_AMOUNT_KEYS } from "./apps.js"

const readGate: ToolGate = { required: ["workflows:read"] }
const executeGate: ToolGate = { required: ["workflows:execute"] }

export interface RegisterComponentsOpts {
  server: McpServer
  session: McpSession
  fastify: FastifyInstance
}

/**
 * Components — published workflow snippets that other workflows can call.
 *
 * Same pure-discovery pattern as apps:
 *   1. `list_components({ scope })` — find by intent (public marketplace
 *      or "mine").
 *   2. `get_component_inputs({ slug })` — typed input schema (uses the
 *      already-typed `component_metadata.inputs` directly, no
 *      presentation-layer parsing needed).
 *   3. `run_component({ component_id, inputs })` — flat keyed inputs.
 */
export function registerComponents({
  server,
  session,
  fastify,
}: RegisterComponentsOpts): void {
  if (passesGate(session, readGate)) {
    server.registerTool(
      "list_components",
      {
        title: "List Components",
        description:
          'Browse Nodaro components — reusable workflow snippets users have ' +
          'published as building blocks (vs `list_apps` which is end-user ' +
          'workflows). Components compose with other workflows; apps are ' +
          'standalone runs.\n\n' +
          '**When to call this tool:** if the user references a specific ' +
          'component by name, or asks for a multi-step pipeline that maps to a ' +
          'known component (face-prep, prompt-rewriter, etc.). For one-off ' +
          'requests prefer `list_apps` first — apps are the user-facing surface.\n\n' +
          'Set `scope: "public"` (default) for the marketplace, or `scope: "mine"` ' +
          'for the caller\'s own components.' +
          amountsNote(),
        inputSchema: {
          scope: z
            .enum(["public", "mine"])
            .optional()
            .describe('"public" = marketplace (default); "mine" = caller\'s own components'),
          limit: z.number().int().min(1).max(50).optional(),
          cursor: z.string().optional().describe("Cursor from a prior call"),
          search: z.string().max(100).optional(),
        },
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const limit = args.limit ?? 20
        const scope = args.scope ?? "public"
        if (scope === "mine" && !session.userId) {
          return {
            content: [{ type: "text", text: 'scope="mine" requires authentication.' }],
            isError: true,
          }
        }
        // The marketplace is other people's published work: a deployment that
        // does not allow public work (`surfaceAllowsPublicOutputs`) has none, so
        // the public scope lists nothing, and reads no component to find that
        // out (as `list_apps`, `browse_gallery` and `list_jobs` do). The
        // caller's own components stay listed under scope "mine".
        if (scope !== "mine" && !surfaceAllowsPublicOutputs()) {
          return {
            content: [{ type: "text", text: JSON.stringify({ data: [], scope, next_cursor: null }, null, 2) }],
          }
        }
        // With the listed per-minute price (decided 2026-10-07), unless its
        // column has not reached this database yet.
        const buildQuery = (columns: string) => {
          let query = supabase
            .from("published_apps")
            .select(columns)
            .eq("is_active", true)
            .eq("publish_type", "component")
            .is("deleted_at", null)
            .order("created_at", { ascending: false })
            .limit(limit)
          if (scope === "mine") {
            query = query.eq("creator_id", session.userId!)
          } else {
            query = query.eq("is_listed", true)
          }
          if (args.cursor) query = query.lt("created_at", args.cursor)
          if (args.search) {
            const tsQuery = args.search.trim().split(/\s+/).join(" & ")
            query = query.textSearch("search_vector", tsQuery)
          }
          return query
        }
        // With the listed "up to" (decided 2026-10-14), unless migration 517 has not reached this database.
        // And the estimate flag (migration 553), unless it has not reached this database yet.
        const { data, error } = await selectWithEstimateFlag<Record<string, unknown>[]>("published_apps", "id, slug, name, description, icon_url, estimated_credits, category, tags, total_run_count, created_at", (flagCols) =>
          selectWithMax<Record<string, unknown>[]>("published_apps", flagCols, (columns) =>
            selectWithPerMinute<Record<string, unknown>[]>("published_apps", columns, buildQuery, "listed"), "listed"))
        if (error) {
          return {
            content: [{ type: "text", text: `Error: ${error.message}` }],
            isError: true,
          }
        }
        // `estimated_credits_is_estimate: true` when the listed price holds a metered LLM estimate
        // (shown `≈N`) — only while metered pricing is on; absent otherwise (as `list_apps`).
        const rows = (data ?? []).map((row) => {
          const { [LISTING_ESTIMATE_FLAG_COLUMN]: _stored, ...listed } = withListedRangeSnake(row)
          // Its listed prices in the deployment's unit when it has one (lib/mcp/amounts.ts).
          const rest = statedAmountFields(listed, LISTED_APP_AMOUNT_KEYS)
          return listingEstimateFlag(row).estimatedCreditsIsEstimate ? { ...rest, [LISTING_ESTIMATE_FLAG_COLUMN]: true } : rest
        })
        const last = rows[rows.length - 1]
        const nextCursor =
          rows.length === limit && last?.created_at ? (last.created_at as string) : null
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { data: rows, scope, next_cursor: nextCursor, ...unitFields() },
                null,
                2,
              ),
            },
          ],
        }
      },
    )

    server.registerTool(
      "get_component_inputs",
      {
        title: "Get Component Inputs",
        description:
          "Return the typed input schema for a component. Each entry has `key`, `label`, `type`, `required`. Pass these `key`s to `run_component({ component_id, inputs })`.",
        inputSchema: {
          component_id: z
            .string()
            .min(1)
            .describe("Component slug (matches the published_apps.slug)"),
        },
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        const { data, error } = await supabase
          .from("published_apps")
          .select(
            "id, slug, name, description, component_metadata, is_listed, creator_id, is_active, publish_type",
          )
          .eq("slug", args.component_id)
          .eq("publish_type", "component")
          .eq("is_active", true)
          .is("deleted_at", null)
          .limit(1)
          .single()
        if (error || !data) {
          return {
            content: [
              { type: "text", text: `Component "${args.component_id}" not found.` },
            ],
            isError: true,
          }
        }
        // Where public work is not allowed, every component is its creator's
        // alone (lib/published-app-access.ts); run_component meets the same
        // rule in /v1/component/execute.
        if (
          (!data.is_listed && (!session.userId || data.creator_id !== session.userId)) ||
          publishedAppWithheld(session.userId, data.creator_id)
        ) {
          return {
            content: [
              { type: "text", text: `Component "${args.component_id}" not found.` },
            ],
            isError: true,
          }
        }
        const schema = extractComponentInputSchema(
          data.component_metadata as ComponentMetadata | null,
        )
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  slug: data.slug,
                  name: data.name,
                  description: data.description,
                  inputs: schema.fields,
                },
                null,
                2,
              ),
            },
          ],
        }
      },
    )
  }

  if (passesGate(session, executeGate)) {
    server.registerTool(
      "run_component",
      {
        title: "Run Component",
        description:
          "Execute a published component by slug. `inputs` is a FLAT object keyed by the schema's input keys (call `get_component_inputs` first). Returns a job_id; the wrapper job's output_data carries the component's outputs once complete.",
        inputSchema: {
          component_id: z
            .string()
            .min(1)
            .describe("Component slug (matches the published_apps.slug)"),
          client_request_id: clientRequestIdSchema.optional(),
          inputs: z
            .record(z.string(), z.unknown())
            .optional()
            .describe(
              "Flat input map keyed by schema key (from get_component_inputs). Omit to use defaults.",
            ),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: true,
        },
        _meta: uiMeta(WIDGET_URI.jobAuto),
      },
      async (args) => {
        let inputOverrides:
          | Record<string, Record<string, unknown>>
          | undefined
        if (args.inputs && Object.keys(args.inputs).length) {
          const { data: row } = await supabase
            .from("published_apps")
            .select("component_metadata")
            .eq("slug", args.component_id)
            .eq("publish_type", "component")
            .eq("is_active", true)
            .is("deleted_at", null)
            .limit(1)
            .single()
          if (row) {
            const schema = extractComponentInputSchema(
              row.component_metadata as ComponentMetadata | null,
            )
            inputOverrides = flatInputsToOverrides(args.inputs, schema.keyMap)
          }
        }
        const payload = {
          appSlug: args.component_id,
          inputOverrides,
          mcp_client: session.clientName,
          userId: session.userId,
        }
        const res = await mcpInject(fastify, session, {
          method: "POST",
          url: "/v1/component/execute",
          payload,
          headers: idempotencyHeaders(args.client_request_id),
        })
        if (res.statusCode >= 400) {
          // The route's 402 states its figures in raw credits: a deployment in its
          // own terms is told the refusal without them (lib/mcp/amounts.ts).
          const refusedFor = res.statusCode === 402 ? balanceRefusal("this component run") : null
          // …with a deployment wallet's reason and offer, when it gave them.
          const balance = refusedFor === null ? null : refusedFor + walletRefusalNoteOf(res.body)
          return {
            content: [
              { type: "text", text: balance ?? `Error from Nodaro: ${res.statusCode} ${res.body}` },
            ],
            isError: true,
          }
        }
        let jobId: string | undefined
        try {
          const body = JSON.parse(res.body) as {
            jobId?: string
            job_id?: string
            id?: string
          }
          jobId = body.jobId ?? body.job_id ?? body.id
        } catch {
          /* fall through */
        }
        if (!jobId) {
          return {
            content: [
              {
                type: "text",
                text: `Submitted but couldn't parse job_id: ${res.body}`,
              },
            ],
            isError: true,
          }
        }
        return {
          content: [
            {
              type: "text" as const,
              text: cardResultText({
                started: `Started component '${args.component_id}' (job ${jobId}).`,
                noun: "outputs",
                pollHint: GET_JOB_POLL_HINT,
              }),
            },
          ],
          structuredContent: { jobId, componentId: args.component_id },
        }
      },
    )
  }
}
