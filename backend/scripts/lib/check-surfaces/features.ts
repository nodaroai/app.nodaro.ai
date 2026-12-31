/**
 * The feature map: the one hand-kept list the surface checker needs, because
 * the same feature is named differently on each surface (the SDK's
 * `organizations` is the CLI's `org` and the routes' `/v1/orgs`).
 *
 * A feature is an SDK resource property path (`characters`,
 * `workflows.collaborators`), a node type (`node:<type>`), or — for routes no
 * SDK resource claims — a route-only family (`route:<first segment>`). Routes
 * kept off the public surfaces on purpose (admin, webhooks, self-host setup …)
 * that nothing claims land in `_internal`.
 *
 * check-surfaces.test.ts fails when an SDK property, a CLI group or a route's
 * first segment is not accounted for here, so a new one is a decision about
 * where it belongs, made on purpose.
 */

export interface FeatureAlias {
  /** The SDK resource property path. */
  id: string
  /** Top-level CLI command groups for this feature. */
  cli: string[]
  /** Route prefixes this feature owns even where no SDK method calls them (`:p` matches one segment). */
  routePrefixes: string[]
  /** MCP tool files that mostly serve this feature (a label). */
  mcpFiles: string[]
}

export const FEATURE_ALIASES: readonly FeatureAlias[] = [
  { id: "client", cli: [], routePrefixes: ["/v1/me"], mcpFiles: [] },
  { id: "workflows", cli: ["workflows"], routePrefixes: ["/v1/workflows", "/v1/projects/:p/workflows", "/v1/public"], mcpFiles: ["workflows.ts", "render-final.ts", "diagnose.ts"] },
  { id: "workflows.collaborators", cli: [], routePrefixes: ["/v1/workflows/:p/collaborators"], mcpFiles: [] },
  // A workflow's read-only view link and its embed (routes/workflow-view-links.ts, routes/workflow-views.ts). No MCP tool: turning a public link on is the owner's decision in the app.
  { id: "workflows.viewLink", cli: [], routePrefixes: ["/v1/workflows/:p/view-link", "/v1/workflow-views"], mcpFiles: [] },
  { id: "projects", cli: ["projects"], routePrefixes: ["/v1/projects"], mcpFiles: ["projects.ts"] },
  // Generation sessions (migration 518). MCP has no delete on purpose.
  { id: "sessions", cli: ["sessions"], routePrefixes: ["/v1/sessions"], mcpFiles: ["sessions.ts"] },
  // The Trash (migration 561): removed session items and deleted jobs. MCP lists and restores; emptying it is the person's.
  { id: "trash", cli: ["trash"], routePrefixes: ["/v1/trash"], mcpFiles: ["trash.ts"] },
  { id: "jobs", cli: ["jobs"], routePrefixes: ["/v1/jobs"], mcpFiles: ["jobs.ts"] },
  { id: "videoPro", cli: ["video-pro"], routePrefixes: ["/v1/generate-video-pro"], mcpFiles: [] },
  { id: "executions", cli: ["executions"], routePrefixes: ["/v1/workflow-executions", "/v1/executions", "/v1/execution-stats"], mcpFiles: [] },
  { id: "nodes", cli: ["nodes"], routePrefixes: ["/v1/nodes", "/v1/node-defaults"], mcpFiles: [] },
  { id: "scene3d", cli: [], routePrefixes: ["/v1/3d-scene", "/v1/generate-3d-scene", "/v1/edit-3d-scene", "/v1/render-video", "/v1/pro-3d-render"], mcpFiles: ["verbs-scene3d.ts"] },
  { id: "developerApps", cli: [], routePrefixes: ["/v1/developer-apps"], mcpFiles: [] },
  { id: "oauth", cli: [], routePrefixes: ["/v1/oauth"], mcpFiles: [] },
  { id: "webhooks", cli: ["webhooks"], routePrefixes: ["/v1/webhook-endpoints"], mcpFiles: [] },
  { id: "apps", cli: ["apps"], routePrefixes: ["/v1/apps", "/v1/app"], mcpFiles: ["apps.ts", "components.ts"] },
  { id: "characters", cli: ["characters"], routePrefixes: ["/v1/characters"], mcpFiles: ["characters.ts"] },
  { id: "locations", cli: ["locations"], routePrefixes: ["/v1/locations"], mcpFiles: ["locations.ts"] },
  { id: "objects", cli: ["objects"], routePrefixes: ["/v1/objects"], mcpFiles: ["objects.ts"] },
  { id: "creatures", cli: [], routePrefixes: ["/v1/creatures"], mcpFiles: ["creatures.ts"] },
  { id: "pipelines", cli: [], routePrefixes: ["/v1/pipelines"], mcpFiles: ["pipelines.ts"] },
  { id: "reduce", cli: [], routePrefixes: ["/v1/reduce"], mcpFiles: ["reduce.ts"] },
  { id: "promptHelper", cli: ["prompt"], routePrefixes: ["/v1/prompt-helper"], mcpFiles: ["prompt-helper.ts"] },
  { id: "voices", cli: ["voice"], routePrefixes: ["/v1/voices", "/v1/voice-clones", "/v1/voice-clone", "/v1/voice-changer-pro"], mcpFiles: ["voice-changer-pro-engines.ts", "voice-favorites.ts", "saved-voices.ts"] },
  // Dubbing: a dub after it is made (its structure, its captions, a language added to it). Making one is also `voices.dub` and the CLI's `voice dub`.
  { id: "dubbing", cli: [], routePrefixes: ["/v1/dubbing"], mcpFiles: ["dubbing.ts"] },
  { id: "llm", cli: ["video-analysis"], routePrefixes: ["/v1/llm", "/v1/video-analysis"], mcpFiles: [] },
  { id: "media", cli: ["media"], routePrefixes: ["/v1/media"], mcpFiles: [] },
  // Content rights: the declaration a person confirms before a link is imported, and the confirmation a download carries.
  { id: "contentRights", cli: [], routePrefixes: ["/v1/content-rights"], mcpFiles: [] },
  { id: "audio", cli: ["audio"], routePrefixes: [], mcpFiles: ["verbs-audio.ts"] },
  { id: "credits", cli: [], routePrefixes: ["/v1/user/credits", "/v1/credits"], mcpFiles: [] },
  // Plans and prices, the subscription, the billing surface; the browser-session
  // verbs (checkout, plan change, auto-recharge, portal) are exempt by name.
  { id: "billing", cli: ["billing"], routePrefixes: ["/v1/billing"], mcpFiles: [] },
  // The person's own settings; a first-party app reads and changes them through the SDK.
  { id: "userSettings", cli: [], routePrefixes: ["/v1/user/settings"], mcpFiles: [] },
  // Connected accounts and the posts that wait for them. Connecting an account is a browser sign-in, so it stays in the app.
  { id: "social", cli: ["social"], routePrefixes: ["/v1/social"], mcpFiles: ["social-posts.ts"] },
  { id: "instagramAutoreply", cli: [], routePrefixes: ["/v1/instagram/autoreply"], mcpFiles: ["instagram-autoreply.ts"] },
  // What this deployment offers the caller (node types, models, worlds); the pickers and the shared header read it.
  { id: "surface", cli: [], routePrefixes: ["/v1/surface"], mcpFiles: [] },
  { id: "uploads", cli: [], routePrefixes: ["/v1/upload", "/v1/upload-json", "/v1/upload-page", "/v1/upload-proxy", "/v1/uploads"], mcpFiles: ["upload.ts"] },
  { id: "library", cli: [], routePrefixes: ["/v1/library"], mcpFiles: ["gallery.ts"] },
  { id: "gallery", cli: ["gallery"], routePrefixes: ["/v1/gallery"], mcpFiles: ["gallery.ts"] },
  // Every favorite in one list, and favorite picker options (migration 688). No CLI command yet.
  { id: "favorites", cli: [], routePrefixes: ["/v1/favorites"], mcpFiles: ["favorites.ts", "gallery.ts"] },
  { id: "presets", cli: ["presets"], routePrefixes: ["/v1/node-presets", "/v1/node-preset-groups"], mcpFiles: ["node-presets.ts"] },
  { id: "savedPosts", cli: ["saved-posts"], routePrefixes: ["/v1/saved-posts"], mcpFiles: ["saved-posts.ts"] },
  { id: "collections", cli: ["collections"], routePrefixes: ["/v1/collections"], mcpFiles: ["collections.ts"] },
  // Colour palettes and moodboards (migration 522). MCP has no delete on purpose.
  { id: "palettes", cli: ["palettes"], routePrefixes: ["/v1/palettes"], mcpFiles: ["palettes-moodboards.ts"] },
  { id: "moodboards", cli: ["moodboards"], routePrefixes: ["/v1/moodboards"], mcpFiles: ["palettes-moodboards.ts"] },
  { id: "competitors", cli: ["competitors"], routePrefixes: ["/v1/competitors", "/v1/competitor-scan", "/v1/competitor-discover"], mcpFiles: ["competitors.ts"] },  { id: "pickerCatalogs", cli: ["pickers"], routePrefixes: ["/v1/picker-catalogs"], mcpFiles: ["picker-catalogs.ts"] },
  { id: "catalogs", cli: ["catalog"], routePrefixes: ["/v1/catalogs"], mcpFiles: [] },
  { id: "models", cli: ["models"], routePrefixes: ["/v1/models", "/v1/model-makers"], mcpFiles: ["models.ts"] },
  { id: "shots", cli: ["shots"], routePrefixes: ["/v1/shots"], mcpFiles: ["shot-shapes.ts"] },
  // Share links (migration 680): the owner's link to a result, a session or a project, and the public
  // read of a link (the longest prefix wins over workflows' `/v1/public`). No CLI or MCP surface yet.
  { id: "shares", cli: [], routePrefixes: ["/v1/shares", "/v1/public/shares"], mcpFiles: [] },
  { id: "recast", cli: ["recast"], routePrefixes: ["/v1/recast"], mcpFiles: ["recast.ts"] },
  // Video Remake: the routes are the Cloud plugin's (the host's own Style choice and Advanced switch beside them),
  // under /v1/video-remake and its /v1/cast-swap alias; the CLI group has Full Quality only (`cast-swap` its hidden alias).
  { id: "videoRemake", cli: ["video-remake", "cast-swap"], routePrefixes: ["/v1/video-remake", "/v1/cast-swap"], mcpFiles: ["cast-swap.ts", "cast-swap-full-quality.ts"] },
  // Trends: the catalog, trend runs and favorites (Cloud, ee/routes/trends.ts).
  { id: "trends", cli: ["trends"], routePrefixes: ["/v1/trends"], mcpFiles: ["trends.ts"] },
  // Trend Radar: the admin-session-only candidate finder (Cloud, ee/routes/trend-radar.ts); no CLI or MCP by design.
  { id: "trendRadar", cli: [], routePrefixes: ["/v1/trend-radar"], mcpFiles: [] },
  { id: "studio", cli: [], routePrefixes: ["/v1/studio"], mcpFiles: ["studio-production.ts", "studio-production-run.ts"] },
  { id: "studio.productions", cli: [], routePrefixes: ["/v1/studio/productions"], mcpFiles: ["studio-production.ts", "studio-production-run.ts"] },
  { id: "copilot", cli: [], routePrefixes: ["/v1/copilot"], mcpFiles: [] },
  { id: "community", cli: ["community"], routePrefixes: ["/v1/community"], mcpFiles: [] },
  { id: "keepers", cli: [], routePrefixes: ["/v1/keepers"], mcpFiles: [] },
  { id: "templates", cli: [], routePrefixes: ["/v1/templates"], mcpFiles: [] },
  { id: "tutorials", cli: [], routePrefixes: ["/v1/tutorials"], mcpFiles: [] },
  { id: "organizations", cli: ["org"], routePrefixes: ["/v1/organizations", "/v1/orgs", "/v1/invitations"], mcpFiles: [] },
  { id: "workspaces", cli: ["workspace"], routePrefixes: ["/v1/workspaces"], mcpFiles: ["workspaces.ts"] },
  { id: "edit", cli: ["edit"], routePrefixes: ["/v1/edit-plan", "/v1/tighten-episode", "/v1/episode-chapters", "/v1/episode-trailer", "/v1/clip-pack", "/v1/speaker-map", "/v1/speaker-layout", "/v1/podcast-pack"], mcpFiles: ["verbs-use-case.ts", "verbs-use-case-pack.ts", "verbs-use-case-recordings.ts", "verbs-use-case-speaker-layout.ts", "verbs-use-case-estimate.ts", "verbs-use-case-input.ts", "verbs-speaker-map.ts"] },
]

/** CLI groups that never call the API (credentials on this machine). */
export const LOCAL_CLI_GROUPS: ReadonlySet<string> = new Set(["auth"])

/**
 * Routes served by the Cloud plugin, registered at run time and deliberately
 * absent from this repo: a static scan reports them as `plugin`, not missing.
 * `--runtime` with the plugin installed sees them for real.
 */
export const PLUGIN_ROUTE_PREFIXES: readonly string[] = [
  "/v1/studio/productions",
  "/v1/ugc",
  "/v1/recast",
  "/v1/cast-swap",
  "/v1/video-remake",
  "/v1/video-analysis/import",
  "/v1/video-analysis/authoring-skill",
  "/v1/competitors",
  "/v1/competitor-scan",
  "/v1/competitor-discover",
  "/v1/topics",
  "/v1/topic-scan",
  "/v1/social-search",
  "/v1/replace-audio",
  "/v1/voice-changer-pro",
  "/v1/moderate-image",
  "/v1/workflows/:p/collaborators",
  "/v1/telegram-accounts",
  "/v1/content-recipe",
  "/v1/content-ideas",
  "/v1/orgs",
  "/v1/invitations",
  "/v1/workspaces",
]

/**
 * Route first segments that no SDK resource claims, each its own
 * `route:<segment>` feature. Listing one here says "this family is reachable
 * over REST on purpose, without an SDK resource (yet)".
 */
export const ROUTE_ONLY_FAMILIES: Readonly<Record<string, string>> = {
  accessibility: "the accessibility statement's report form (Cloud, public)",
  "ai-writer": "the AI Writer node's routes",
  api: "the original run-a-workflow API (`/v1/api/run`, schema, status, result)",
  "api-tokens": "personal API tokens",
  "use-case-fee": "a use-case node's per-run fee charged on its own, by Edit with AI in the video editor once it has built the result itself",
  component: "running a saved component",
  "video-route": "the orchestrator's internal admission of a routed video job (internal secret only)",
  "image-route": "the orchestrator's internal admission of an image job to a route (internal secret only)",
  consent: "consent prompts and their answers",
  "provider-safety": "which models an administrator forced the content filter on for (the node checkbox reads it)",
  "content-complaints": "the public complaints form (a complainant has no account; no SDK or MCP surface on purpose)",
  journey: "the acquisition journey's intake from the Nodaro sites' shared header (first-party browsers only; no SDK or MCP surface on purpose)",
  "deployment-billing": "a deployment's own billing for its users",
  download: "downloading a finished asset",
  "edit-image": "the Edit Image route",
  "editor-projects": "video-editor projects saved to the account, read and written by the video editor page (Cloud)",
  "editor-agent": "an agent working in the video-editor tab a person has open: the tab's pairing, command stream and answers, and the MCP server's own internal hop (Cloud; reached through the MCP editor tools, no SDK resource on purpose)",
  embed: "embedded apps",
  "extract-youtube-audio": "audio from a YouTube link",
  faces: "saved faces",
  fonts: "the font list",
  "freecut-export": "exporting a cut to an external editor",
  "generate-face": "the Generate Face route",
  heygen: "HeyGen avatars and voices",
  "house-models": "which house models the deployment serves (internal only: the standalone orchestrator asks its API)",
  "image-collage": "the Image Collage route",
  "image-proxy": "proxying a remote image",
  "image-to-image": "the Image to Image route",
  "llm-chat": "the LLM Chat node's routes",
  "llm-suggest-description": "suggesting a description with an LLM",
  "mask-erase": "an internal step of a trend face mask (refuses every caller but the platform's own jobs)",
  "mask-outline": "an internal step of a trend face mask's role outlines (refuses every caller but the platform's own jobs)",
  "meta-ads-scrape": "the Meta Ads scrape node's routes",
  onboarding: "the onboarding state",
  present: "presentation mode",
  profile: "the user's public profile",
  "prompt-snippets": "saved prompt snippets",
  "shot-sequence": "the Shot Sequence route",
  site: "the visitor-step counter of the Nodaro sites, counted without cookies (first-party pages only; no SDK or MCP surface on purpose)",
  "site-assets": "assets of captured sites",
  "site-capture": "capturing a website",
  "social-search": "the Social Search node (Cloud plugin)",
  "speaker-frames": "the speaker-frame picker",
  "split-image": "the Split Image route",
  sso: "single sign-on",
  stats: "usage statistics",
  storage: "storage usage",
  suno: "Suno music generation and editing",
  telegram: "Telegram triggers",
  "telegram-channel": "the Telegram Channel Feed node's routes",
  ugc: "UGC video building (Cloud plugin)",
  user: "per-user settings and earnings",
  "video-audit": "the Video Audit route",
  "video-director": "the Video Director",
  "video-face-mesh": "an internal step of Video Remake's face masking (refuses every caller but the platform's own jobs)",
  "video-scene-cuts": "an internal step of Video Remake's shot list (refuses every caller but the platform's own jobs)",
  "webhook-output": "the Webhook Output node's route",
  "workflow-triggers": "workflow triggers",
  "youtube-audio": "YouTube audio downloads",
}

/**
 * MCP tools that read or write the database themselves instead of calling a
 * REST route, each with the routes whose operation it performs (the same rows,
 * the same read or write). The checker credits the tool on those routes' MCP
 * cell, as if it called them. Map a tool only to what it actually does, not to
 * every route of its feature. A guard test pins every tool to a registered tool
 * and every route to a registered route, spelled as the checker normalizes it.
 * Tools that call a route are read from their source and need no row here.
 */
export const MCP_DIRECT_TOOL_ROUTES: Readonly<Record<string, readonly string[]>> = {
  // Saved entities: list / get read the rows; create / update are the upsert.
  // get_character also reports the training the training route reads (same row).
  list_characters: ["GET /v1/characters"],
  get_character: ["GET /v1/characters/:p", "GET /v1/characters/:p/training"],
  create_character: ["POST /v1/characters"],
  update_character: ["POST /v1/characters"],
  list_locations: ["GET /v1/locations"],
  get_location: ["GET /v1/locations/:p"],
  create_location: ["POST /v1/locations"],
  update_location: ["POST /v1/locations"],
  // Objects and creatures: the shared read pair (tools/_entity-reads.ts).
  list_objects: ["GET /v1/objects"],
  get_object: ["GET /v1/objects/:p"],
  list_creatures: ["GET /v1/creatures"],
  get_creature: ["GET /v1/creatures/:p"],
  // Jobs: wait_for_job polls the job's status; rate_job is the rating write (lib/job-ratings.ts).
  list_jobs: ["GET /v1/jobs"],
  get_job: ["GET /v1/jobs/:p"],
  wait_for_job: ["GET /v1/jobs/:p/status"],
  rate_job: ["PUT /v1/jobs/:p/rating"],
  // Workflows.
  list_workflows: ["GET /v1/workflows"],
  get_workflow: ["GET /v1/workflows/:p"],
  get_workflow_json: ["GET /v1/workflows/:p"],
  create_workflow: ["POST /v1/workflows"],
  export_workflow: ["GET /v1/workflows/:p/export"],
  import_workflow: ["POST /v1/workflows/import"],
  // A workflow or app run, by its execution id.
  get_app_run: ["GET /v1/workflow-executions/:p"],
  list_projects: ["GET /v1/projects"],
  get_project: ["GET /v1/projects/:p"],
  // Models and credits.
  list_models: ["GET /v1/models"],
  check_balance: ["GET /v1/credits/balance"],
  // Its `data` is the purchase history GET /v1/billing/transactions lists (the
  // same rows and columns); `usage` is GET /v1/credits/transactions.
  credit_transactions: ["GET /v1/credits/transactions", "GET /v1/billing/transactions"],
  // Presets: one discovery read over the user's presets, the factory catalog and the favorites.
  list_node_presets: ["GET /v1/node-presets", "GET /v1/node-presets/factory", "GET /v1/node-presets/favorites"],
  // Voices: the user's starred voices, read and written.
  list_voice_favorites: ["GET /v1/voices/favorites"],
  favorite_voice: ["PUT /v1/voices/favorites/:p", "DELETE /v1/voices/favorites/:p"],
  // Marketplace: apps and components are both published apps, browsed by kind.
  list_apps: ["GET /v1/apps/browse"],
  list_components: ["GET /v1/apps/browse"],
  get_app_inputs: ["GET /v1/app/:p"],
  // The library's `owned=true` view: the caller's files, kind filter and filename search.
  browse_uploads: ["GET /v1/library"],
  // The gallery and its favorites.
  browse_gallery: ["GET /v1/gallery"],
  list_favorites: ["GET /v1/gallery/favorites", "GET /v1/favorites"],
  favorite_asset: ["POST /v1/gallery/favorite", "POST /v1/library/:p/favorite"],
  // Picker options: star / unstar one.
  favorite_catalog_option: ["PUT /v1/favorites/catalog/:p/:p", "DELETE /v1/favorites/catalog/:p/:p"],
  // Story-to-video pipelines.
  start_pipeline: ["POST /v1/pipelines"],
  branch_pipeline: ["POST /v1/pipelines/:p/branch"],
  get_pipeline_status: ["GET /v1/pipelines/:p"],
  pipeline_pending_approvals: ["GET /v1/pipelines/:p/pending-approvals"],
  get_pipeline_stage_chat: ["GET /v1/pipelines/:p/stages/:p/chat"],
  chat_pipeline_stage: ["POST /v1/pipelines/:p/stages/:p/chat"],
  apply_chat_proposal: ["POST /v1/pipelines/:p/stages/:p/chat/turns/:p/apply"],
}

/** Whether `path` is `prefix` or under it; a `:p` segment of the prefix matches any one segment. */
export function underPrefix(path: string, prefix: string): boolean {
  const a = path.split("/")
  const b = prefix.split("/")
  if (b.length > a.length) return false
  return b.every((seg, i) => seg === a[i] || seg === ":p")
}

/** Whether two normalized paths can name the same route (`:p` matches any one segment). */
export function samePath(a: string, b: string): boolean {
  const x = a.split("/")
  const y = b.split("/")
  return x.length === y.length && x.every((seg, i) => seg === y[i] || seg === ":p" || y[i] === ":p")
}

export function isPluginPath(path: string): boolean {
  return PLUGIN_ROUTE_PREFIXES.some((p) => underPrefix(path, p))
}

/** The alias row owning `path` by the longest matching prefix. */
export function ownerByPrefix(path: string): FeatureAlias | undefined {
  let best: { alias: FeatureAlias; len: number } | undefined
  for (const alias of FEATURE_ALIASES) {
    for (const p of alias.routePrefixes) {
      if (underPrefix(path, p) && (!best || p.length > best.len)) best = { alias, len: p.length }
    }
  }
  return best?.alias
}
