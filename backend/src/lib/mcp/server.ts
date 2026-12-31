import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { FastifyInstance } from "fastify"
import { newSession, type McpSession } from "./session.js"
import type { McpConversationIdentity } from "./flows/conversation-key.js"
import { attachUserRequest } from "./flows/user-request.js"
import { passesGate, type ToolGate } from "./tool-schemas.js"
import { registerVerbs } from "./tools/verbs.js"
import { registerJobs } from "./tools/jobs.js"
import { registerDiagnose } from "./tools/diagnose.js"
import { registerWorkflows } from "./tools/workflows.js"
import { registerRenderFinal } from "./tools/render-final.js"
import { registerProjectTools } from "./tools/projects.js"
import { registerComponents } from "./tools/components.js"
import { registerApps } from "./tools/apps.js"
import { registerWorkspaces } from "./tools/workspaces.js"
import { registerModels } from "./tools/models.js"
import { registerGallery } from "./tools/gallery.js"
import { registerCharacterTools } from "./tools/characters.js"
import { registerLocationTools } from "./tools/locations.js"
import { registerObjectTools } from "./tools/objects.js"
import { registerCreatureTools } from "./tools/creatures.js"
import { registerUploadTools } from "./tools/upload.js"
import { registerFilmDirectorTool } from "./tools/film-director.js"
import { registerRecastTools } from "./tools/recast.js"
import { registerCastSwapTools } from "./tools/cast-swap.js"
import { registerTrendTools } from "./tools/trends.js"
import { registerCastSwapFullQualityTools } from "./tools/cast-swap-full-quality.js"
import { registerStudioProductionTools } from "./tools/studio-production.js"
import { registerUgcTools } from "./tools/ugc.js"
import { registerResearchTools } from "./tools/research.js"
import { registerSavedPostTools } from "./tools/saved-posts.js"
import { registerCompetitorTools } from "./tools/competitors.js"
import { registerReplaceAudioTools } from "./tools/verbs-replace-audio.js"
import { registerEditorSessionTools } from "./tools/editor-session.js"
import { registerEditorEditTools } from "./tools/editor-edits.js"
import { registerEditorCrewTools } from "./tools/editor-crew.js"
import { registerEditorRunTools } from "./tools/editor-runs.js"
import { registerEditorProjectTools } from "./tools/editor-projects.js"
import { registerEditorExportTools } from "./tools/editor-export.js"
import { registerSkillLoaders } from "./tools/skill-loaders.js"
import { registerPipelineTools } from "./tools/pipelines.js"
import { registerReduce } from "./tools/reduce.js"
import { registerPromptHelper } from "./tools/prompt-helper.js"
import { registerPickerCatalogs } from "./tools/picker-catalogs.js"
import { registerPresets } from "./tools/node-presets.js"
import { registerVoiceFavorites } from "./tools/voice-favorites.js"
import { registerSavedVoices } from "./tools/saved-voices.js"
import { registerFavoriteTools } from "./tools/favorites.js"
import { registerDubbingTools } from "./tools/dubbing.js"
import { registerCollectionTools } from "./tools/collections.js"
import { registerSocialPostTools } from "./tools/social-posts.js"
import { registerInstagramAutoreplyTools } from "./tools/instagram-autoreply.js"
import { registerSuggestionTools } from "./tools/suggestions.js"
import { registerSessionTools } from "./tools/sessions.js"
import { registerTrashTools } from "./tools/trash.js"
import { registerPaletteMoodboardTools } from "./tools/palettes-moodboards.js"
// v3.0: dynamic per-user app_<slug> / component_<slug> tools dropped in
// favor of the pure-discovery model (list_* / get_*_inputs / run_*).
// They didn't scale past ~15 saved apps and the prefer-verbs nudge in
// their descriptions admitted they didn't belong as first-class tools.
import { registerTaskHandlers } from "./tasks.js"
// Progress emitter intentionally not invoked — see comment in buildMcpServer.
// Import kept so the future re-enable is one line, not a re-import.
import { startProgressEmitter as _startProgressEmitter } from "./progress-emitter.js"
void _startProgressEmitter
import { registerWidgetResources } from "./widgets/registrar.js"
import { hasCredits } from "../config.js"
import type { Scope } from "../scopes.js"
import type { McpCallerAuthKind } from "../mcp-caller-auth.js"
import { supabase } from "../supabase.js"
import { resolveSessionWorkspace } from "./workspace-session.js"
import { recordListedTools } from "./listed-tools.js"
import { installToolOffer, resolveToolOffer, type ToolOffer } from "./tool-offer.js"
import type { McpLaneAddresses } from "../mcp-lane-addresses.js"
import { installDeploymentName, mcpServerInfo } from "./deployment-name.js"
import { resolveVideoRemakeSizes, type VideoRemakeSizesHere } from "./video-remake-sizes.js"

export interface McpBuildOpts {
  userId: string
  scopes: Scope[]
  clientName: string
  /**
   * Fastify instance for `app.inject()`-based dispatch from verb tools to the
   * underlying `/v1/...` routes. Routed-through requests carry the
   * internal-orchestrator-secret header, so the auth middleware accepts
   * `userId` from the request body.
   */
  fastify: FastifyInstance
  /**
   * The chat this request belongs to (`flows/conversation-key.ts`). Set only
   * by the public `/mcp` route: its calls then become nodes of that
   * conversation's flow, and the mapped verbs take `user_request`.
   */
  conversation?: McpConversationIdentity
  /**
   * Pin the session to one project (in-app Workflow Copilot sessions): the
   * workflow tools then read and write inside `projectId` instead of the
   * auto-managed "mcp" project. Must come from an ownership-checked workflow
   * row — see `McpSession.scopedProjectId`.
   */
  projectScope?: { projectId: string }
  /**
   * Mark this session as built for a browser (JWT) user in-process — the
   * in-app Workflow Copilot. Server-set only, and only by a caller that has
   * already established the credential is a browser JWT: see
   * `McpSession.firstParty` for what must never be used to derive it.
   * Omitted ⇒ false ⇒ treated as programmatic.
   */
  firstParty?: boolean
  /**
   * The credential the session was opened with (`McpSession.callerAuthKind`):
   * the `/mcp` route's `req.authKind`, or `jwt` for an in-process build for a
   * browser user. Omitted ⇒ a route that asks for it refuses.
   */
  callerAuthKind?: McpCallerAuthKind
  /**
   * The OAuth app whose token opened the session (`McpSession.callerAppId`):
   * the `/mcp` route's `req.appAuthorization.appId`. Omitted ⇒ a route that
   * binds to it refuses.
   */
  callerAppId?: string
  /**
   * The addresses this session's tools hand out (lib/mcp-lane-addresses.ts),
   * from the request the client sent. Omitted (an in-process session) ⇒ the
   * install's primary addresses.
   */
  addresses?: McpLaneAddresses
}

/**
 * A project pin is only ever safe when the project belongs to the session's
 * user. Checked HERE, at the single choke point, so no caller can pin a
 * session to someone else's project by mistake — `scopedProjectId` is a
 * narrowing filter downstream, but the pin itself must be authorized.
 */
async function assertProjectOwnership(userId: string, projectId: string): Promise<void> {
  const { data, error } = await supabase
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .eq("user_id", userId)
    .maybeSingle()
  if (error) throw new Error(`projectScope lookup failed: ${error.message}`)
  if (!data) throw new Error("projectScope: project not found for this user")
}

/**
 * Build a fresh MCP server bound to a single authenticated request.
 *
 * The returned `McpServer` is **per-request**, not cached. Each OAuth token
 * carries a different (userId, scopes, clientName) tuple, so caching would
 * leak identity and scopes across users. The Fastify adapter
 * (`./fastify-adapter.ts`) calls this once per request, connects the SDK's
 * StreamableHTTP transport, and discards the server when the request ends.
 *
 * Scope-gated tool registration: each tool declares a {@link ToolGate}; tools
 * whose gate isn't satisfied by `opts.scopes` are silently omitted, so they
 * don't appear in `tools/list`. The placeholder `ping` tool has an empty gate
 * (always visible) and exists primarily as a connectivity check — clients can
 * call it to verify the OAuth token resolved to the expected Nodaro user.
 *
 * Tool families wired in (v1.1):
 *  - `ping` — diagnostic, always visible
 *  - generation verbs (image/video/audio/character/location/object) gated by
 *    `workflows:execute`
 *  - jobs / workflows / components / apps / models / gallery — gated per
 *    family by `jobs:read`, `workflows:read`, `assets:read`, `apps:read`,
 *    `credits:read` (cloud-only) as appropriate. See each `tools/*.ts` file
 *    for the exact gate.
 *
 * Note: `swap_face` is intentionally NOT registered — the underlying
 * `/v1/swap-face` route does not exist in the codebase. v1.2+ may revisit.
 */
export async function buildMcpServer(opts: McpBuildOpts): Promise<McpServer> {
  const { session, offer, videoRemakeSizes } = await resolveMcpSession(opts)
  const server = createMcpServer()
  registerMcpTools(server, session, { fastify: opts.fastify, conversation: Boolean(opts.conversation), offer, videoRemakeSizes })
  return server
}

/**
 * The session one MCP request is served for, and what this deployment offers
 * it: everything about the caller, resolved before any tool registers. Both
 * ways of serving a request start here (`buildMcpServer`, and the shared build
 * of tools-built-once.ts), so they cannot resolve a caller differently.
 */
export async function resolveMcpSession(
  opts: McpBuildOpts,
): Promise<{ session: McpSession; offer: ToolOffer | undefined; videoRemakeSizes: VideoRemakeSizesHere | undefined }> {
  // Resolved once, at session creation, and re-validated there rather than
  // trusted from the stored preference — see workspace-session.ts. Returns
  // undefined on any build without organizations.
  const workspaceId = await resolveSessionWorkspace(opts.userId)
  const { projectScope, ...sessionOpts } = opts
  if (projectScope) await assertProjectOwnership(opts.userId, projectScope.projectId)
  // What this deployment offers the session (tool-offer.ts): undefined where
  // it restricts nothing, and then no tool is judged.
  // The sizes video_remake names (video-remake-sizes.ts): the deployment's, never the caller's.
  const [offer, videoRemakeSizes] = await Promise.all([resolveToolOffer(opts.userId), resolveVideoRemakeSizes()])
  // `firstParty` is named here rather than left to the spread: it is a
  // security flag, and a reader grepping for it must find it at every hop.
  const session = newSession({
    ...sessionOpts,
    workspaceId,
    scopedProjectId: projectScope?.projectId,
    firstParty: opts.firstParty,
    callerAuthKind: opts.callerAuthKind,
    callerAppId: opts.callerAppId,
    offer,
  })
  return { session, offer, videoRemakeSizes }
}

export const MCP_INSTRUCTIONS =
  "For video questions, style inspiration or recreation, load the video-understanding recipe with get_recipe when listed. Reuse existing analysis. Answer questions and write original work yourself. For faithful video-to-prompt requests use the dedicated writer when available. Ask only missing relevant choices together and confirm costs before paid calls. If something here is missing, broken or unclear, tell the team with send_suggestion when listed."

/** A server with no tool registered yet, as every MCP server starts. */
export function createMcpServer(): McpServer {
  // What the server calls itself: the deployment's own name on a deployment
  // with one (deployment-name.ts), `nodaro-mcp` otherwise.
  return new McpServer(
    mcpServerInfo(),
    {
      instructions: MCP_INSTRUCTIONS,
      // v1.2: declare `tasks` capability so the SDK accepts our `tasks/*`
      // request handlers. Without this, `Server.assertRequestHandlerCapability`
      // throws "Server does not support tasks capability" the moment a
      // client invokes one of the four task methods.
      //
      // CRITICAL: do NOT advertise `requests: { tools: { call: {} } }` here.
      // That opt-in tells the client every `tools/call` MAY be task-augmented,
      // and Claude.ai web then runs the job tools (generate_image,
      // suno_generate, …) AS TASKS — it awaits completion via `tasks/result`
      // and never delivers `ui/notifications/tool-result` to the iframe, so the
      // single-job widget sits on "Initializing…" forever. The gallery widget
      // (read-only, not augmented) is unaffected — exactly the observed
      // symptom (gallery works, jobs don't). Our widgets do NOT use `tasks/*`
      // at all; they poll `get_asset` / `get_app_run` via tools/call. So
      // withholding the augmentation opt-in costs nothing and restores normal
      // tool-result delivery to the widgets. Regression introduced in d3fbc97c2.
      capabilities: {
        tools: { listChanged: false },
        tasks: {
          list: {},
          cancel: {},
        },
        // Explicitly declare resources support without `subscribe`. We
        // register MCP App widget resources for Claude.ai's iframe
        // rendering, but we don't push `notifications/resources/updated`,
        // so subscriptions would dangle forever. Cursor specifically gets
        // stuck in a resources/subscribe retry loop when this isn't
        // explicit — declaring `subscribe: false` tells clients not to try.
        resources: { subscribe: false, listChanged: false },
        experimental: {},
      },
    },
  )
}

/** What a registration is built with besides the session: never a field of the caller. */
export interface McpRegistration {
  fastify: FastifyInstance
  /** Whether the request carries a conversation (the `/mcp` route's do): the mapped verbs then take `user_request`. */
  conversation: boolean
  /** What the deployment offers the session (`resolveMcpSession`), which decides the list. */
  offer: ToolOffer | undefined
  /** The sizes `video_remake` names in its description (`resolveMcpSession`); absent: none is named. */
  videoRemakeSizes?: VideoRemakeSizesHere
}

/**
 * Every tool, resource and request handler, registered on `server` for
 * `session`: the one registration body. Synchronous, and it reads the session
 * only as `registration-reads-census.test.ts` allows; every other read of the
 * caller happens inside a handler, when a tool runs.
 */
export function registerMcpTools(server: McpServer, session: McpSession, opts: McpRegistration): void {
  // The names this server lists, recorded beneath every wrapper below so a
  // withheld tool is never among them: get_recipe serves a recipe, and a
  // recipe's sections, only where the tools they teach are listed.
  recordListedTools(server)
  // Register UI resource templates BEFORE tools, so tool _meta.ui.resourceUri
  // references resolve cleanly when the host calls resources/read.
  if (opts.conversation) attachUserRequest(server, session)
  // On a deployment with its own name, every list, resource and refusal leaves
  // in that name (deployment-name.ts). Installed before the offer, so the
  // offer's refusals leave through it too; inert with the platform's name.
  installDeploymentName(server)
  // The list follows the offer: a tool the deployment withholds from this
  // viewer is never registered, and a call naming it gets the run's coded
  // refusal. Installed before the first tool registers.
  installToolOffer(server, { session, offer: opts.offer })

  registerWidgetResources(server, session.addresses)

  registerPing(server, session)
  registerVerbs({ server, session, fastify: opts.fastify, videoRemakeSizes: opts.videoRemakeSizes })
  registerJobs({ server, session, fastify: opts.fastify })
  registerDiagnose({ server, session, fastify: opts.fastify })
  registerWorkflows({ server, session, fastify: opts.fastify })
  registerRenderFinal({ server, session, fastify: opts.fastify })
  registerProjectTools(server, session)
  registerComponents({ server, session, fastify: opts.fastify })
  registerApps({ server, session, fastify: opts.fastify })
  registerWorkspaces({ server, session })
  registerModels({ server, session, fastify: opts.fastify })
  registerGallery({ server, session, fastify: opts.fastify })
  registerCharacterTools({ server, session, fastify: opts.fastify })
  registerLocationTools({ server, session, fastify: opts.fastify })
  registerObjectTools({ server, session, fastify: opts.fastify })
  registerCreatureTools({ server, session, fastify: opts.fastify })
  registerUploadTools({ server, session })
  registerSkillLoaders(server, session)
  registerPickerCatalogs(server, session)
  // Film Director + Pipelines are a Cloud-only (EE) feature: the pipeline
  // worker / reconcile-cron / event-bridge only start when hasCredits()
  // (see server.ts startup). The MCP tools dispatch to the ee/pipelines
  // services directly (bypassing the HTTP route's gateEdition() 403), so on
  // community/business they would enqueue work no worker consumes and hang at
  // `pending`. Gate registration on the edition so they don't appear in
  // tools/list off-cloud — mirrors models.ts gating check_balance.
  if (hasCredits()) {
    registerFilmDirectorTool(server, session)
    registerPipelineTools({ server, session })
    // Recast authored-script lane (spec 2026-08-06 §5): Cloud-only — the
    // routes these verbs call live in the cloud plugin and 404 off-cloud.
    registerRecastTools({ server, session, fastify: opts.fastify })
    // Cast Swap (quote, then confirm): Cloud-only for the same reason — the
    // `/v1/cast-swap` routes are the cloud plugin's.
    registerCastSwapTools({ server, session, fastify: opts.fastify, videoRemakeSizes: opts.videoRemakeSizes })
    // Trends (list, read, quote, then run): Cloud-only — `/v1/trends` is
    // registered under hasCredits() (ee/routes/trends.ts).
    registerTrendTools({ server, session, fastify: opts.fastify })
    // Full Quality of a Cast Swap / trend draft (quote, then run): Cloud-only —
    // `/v1/cast-swap/:jobId/full-quality` is the cloud plugin's.
    registerCastSwapFullQualityTools({ server, session, fastify: opts.fastify })
    // Studio productions: Cloud-only for the same reason — the
    // `/v1/studio/productions/*` routes these tools dispatch to are served by
    // the cloud plugin, so off-cloud the whole family answers `not_available`.
    // The installed plugin is the feature detect; there is no separate flag.
    registerStudioProductionTools({ server, session, fastify: opts.fastify })
    // UGC video builders: Cloud-only for the same reason — the `/v1/ugc/*`
    // routes are the cloud plugin's. Ungated by scope (free, they generate
    // nothing); using a saved Character checks `assets:read` inside the tool.
    registerUgcTools({ server, session, fastify: opts.fastify })
    // Research (social_search): Cloud-only for the same reason — the
    // `/v1/social-search` route is the cloud plugin's.
    registerResearchTools({ server, session, fastify: opts.fastify })
    // The inspiration wall (save_post / list_saved_posts): beside the search
    // that finds the posts it saves; gated by assets:write / assets:read.
    registerSavedPostTools({ server, session, fastify: opts.fastify })
    // Competitor tracking (list / cards / add / scan): the `/v1/competitors*`
    // routes are the cloud plugin's.
    registerCompetitorTools({ server, session, fastify: opts.fastify })
    // Replace Audio (replace_audio): the `/v1/replace-audio` route is the cloud plugin's.
    registerReplaceAudioTools({ server, session, fastify: opts.fastify })
    // Editor sessions (the person's own video editor tab): the
    // `/v1/editor-agent/internal/*` routes are registered under hasCredits().
    // Reading needs editor:read; editing needs editor:write as well. The crew
    // and its shows need editor:read, and a show that carries an edit
    // editor:write as well (checked when it is called). Edit with AI runs:
    // reading one needs editor:read; quoting, starting, answering and stopping
    // editor:write as well. The person's projects (list, read) need
    // editor:read. An export: following it needs editor:read; starting and
    // cancelling editor:write as well. Crews, runs, project reads and exports
    // exist only where the deployment turns them on (EDITOR_AGENT_FEATURES).
    registerEditorSessionTools({ server, session, fastify: opts.fastify })
    registerEditorEditTools({ server, session, fastify: opts.fastify })
    registerEditorCrewTools({ server, session, fastify: opts.fastify })
    registerEditorRunTools({ server, session, fastify: opts.fastify })
    registerEditorProjectTools({ server, session, fastify: opts.fastify })
    registerEditorExportTools({ server, session, fastify: opts.fastify })
    // What an agent lacked, for the team (send_suggestion): Cloud-only, where a
    // team reads them. No scope, so an agent already connected has it.
    registerSuggestionTools({ server, session, fastify: opts.fastify })
  }
  registerReduce({ server, session, fastify: opts.fastify })
  registerPromptHelper({ server, session, fastify: opts.fastify })
  registerPresets({ server, session, fastify: opts.fastify })
  // The user's favorite voices (list / star / unstar): every edition — the
  // `/v1/voices/favorites` routes are core; gated by assets:read / assets:write
  // like the gallery's favorites.
  registerVoiceFavorites({ server, session, fastify: opts.fastify })
  // The user's own voices (list / save a designed voice): every edition — the
  // `/v1/voice-clones` routes are core; gated by assets:read / assets:write
  // like the favorite voices. The save answers the route's own refusal where
  // the deployment has not switched saved voices on.
  registerSavedVoices({ server, session, fastify: opts.fastify })
  // Favorite picker options (favorite_catalog_option): every edition — the
  // `/v1/favorites/catalog*` routes are core; gated by assets:write like the
  // other favorites. list_favorites (gallery tools) reads them with `kinds`.
  registerFavoriteTools({ server, session, fastify: opts.fastify })
  // A dub after it is made (its structure, its captions): every edition, since
  // the `/v1/dubbing/:jobId` reads are core; gated by assets:read.
  registerDubbingTools({ server, session, fastify: opts.fastify })
  // Collections (list / read / add a record): every edition — the
  // `/v1/collections*` routes are core and the caps come from the plan on
  // Nodaro Cloud; gated by assets:read / assets:write like the saved posts.
  registerCollectionTools({ server, session, fastify: opts.fastify })
  // Social accounts and the calendar (list / save / change / cancel): every
  // edition.
  registerSocialPostTools({ server, session, fastify: opts.fastify })
  // Instagram auto-replies (rules, dry run, activity): every edition; the
  // routes refuse while INSTAGRAM_AUTOREPLY is off for the caller.
  registerInstagramAutoreplyTools({ server, session, fastify: opts.fastify })
  // Generation sessions (list / read / create / update): every edition — the
  // `/v1/sessions*` routes are core; jobs:read / assets:write like REST.
  registerSessionTools({ server, session, fastify: opts.fastify })
  // The Trash (list / restore a job): every edition, jobs:read / assets:write.
  registerTrashTools({ server, session, fastify: opts.fastify })
  // Colour palettes and moodboards (list / save): every edition — the
  // `/v1/palettes*` and `/v1/moodboards*` routes are core; assets:read /
  // assets:write like REST. generate_image takes them as palette_id / moodboard_id.
  registerPaletteMoodboardTools({ server, session, fastify: opts.fastify })

  // v3.0: dynamic per-user tools dropped — see import comment above.

  // v1.2: tasks/* request handlers stay wired (they're spec-mandated and
  // respond to client-initiated polls). The proactive progress-emitter
  // however is intentionally NOT started — it sends `notifications/progress`
  // with the job id as the progressToken, but per MCP spec those tokens
  // must match a `_meta.progressToken` the client sent in the originating
  // tool call. Cursor (and other strict clients) log "Received a progress
  // notification for an unknown token" when we emit unsolicited ones.
  // Both widgets (single-job and workflow) now poll get_asset / get_app_run
  // explicitly via tools/call so they don't depend on push notifications;
  // re-enable the emitter once the client→server progressToken negotiation
  // is wired correctly.
  registerTaskHandlers(server, () => session.userId)
}

const pingGate: ToolGate = { required: [] }

function registerPing(server: McpServer, session: McpSession): void {
  if (!passesGate(session, pingGate)) return
  server.registerTool(
    "ping",
    {
      title: "Ping",
      description:
        "Returns 'pong' plus the authenticated Nodaro user id and the calling MCP client. Useful for verifying that the connector is wired up correctly.",
      // Empty raw shape = no input arguments. The SDK's registerTool API takes
      // a `ZodRawShapeCompat` (Record<string, ZodTypeAny>), NOT a wrapped
      // ZodObject — passing `z.object({})` here would type-error.
      inputSchema: {},
    },
    async () => ({
      content: [
        {
          type: "text",
          text: `pong (userId: ${session.userId}, client: ${session.clientName})`,
        },
      ],
    }),
  )
}
