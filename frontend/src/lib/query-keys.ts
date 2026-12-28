import type { SeedanceDraftFinalizeSize } from "@nodaro/shared/model-catalog"

export const queryKeys = {
  // Workflow Copilot (Cloud only)
  copilot: {
    all: ["copilot"] as const,
    thread: (threadId: string) => ["copilot", "thread", threadId] as const,
    forWorkflow: (workflowId: string) => ["copilot", "for-workflow", workflowId] as const,
  },

  // Credits
  // What a connected TikTok account may post right now.
  social: {
    tiktokCreatorInfo: (connectionId: string) => ["social", "tiktok-creator-info", connectionId] as const,
  },

  // Telegram Channel Feed: the node's route-owned position (node_cursors).
  telegramFeed: {
    // The position is per node AND channel (changing the channel starts fresh).
    cursor: (workflowId: string, nodeId: string, channel = "") => ["telegram-feed", "cursor", workflowId, nodeId, channel] as const,
  },

  // The model makers' marks this instance publishes (GET /v1/model-makers).
  makerLogos: () => ["models", "maker-logos"] as const,

  credits: {
    all: ["credits"] as const,
    balance: (userId: string) => ["credits", "balance", userId] as const,
    modelCost: (model: string) => ["credits", "model-cost", model] as const,
    modelRanges: () => ["credits", "model-ranges"] as const,
    // Seedance 2.5 HD finalize: one estimate per draft (keyed by the task id
    // the run sends), and the lowest any draft costs. Two key shapes on
    // purpose — a disabled per-draft query must never read the minimum's data.
    // A 4K finish (decided 2026-12-19) adds its size, so 1080p and 4K never
    // share an entry; a 1080p key is what it was before 4K existed.
    seedanceHdDraft: (draftTaskId: string, size?: SeedanceDraftFinalizeSize) =>
      (size === "4k" ? ["credits", "seedance-hd", "draft", draftTaskId, "4k"] : ["credits", "seedance-hd", "draft", draftTaskId]) as readonly string[],
    seedanceHdMinimum: (size?: SeedanceDraftFinalizeSize) =>
      (size === "4k" ? ["credits", "seedance-hd", "minimum", "4k"] : ["credits", "seedance-hd", "minimum"]) as readonly string[],
    // …and the finalize of a draft not made yet, keyed by its quote key (the
    // draft's request, `lib/seedance-hd-quote.ts`) — a third shape of its own.
    seedanceHdPlan: (quoteKey: string) => ["credits", "seedance-hd", "plan", quoteKey] as const,
    // A Seedance 2 reference-video quote, keyed by its quote key (the request
    // it prices, `lib/seedance-ref-quote.ts`) — the server probes the clips.
    seedanceRef: (quoteKey: string) => ["credits", "seedance-ref", quoteKey] as const,
    // A Generate Video Pro run's price, keyed the same way (`lib/video-pro-quote.ts`).
    videoPro: (quoteKey: string) => ["credits", "video-pro", quoteKey] as const,
    // A component's price: which one and the picture inputs left empty, then the
    // node's own settings (together, the request itself). Without the settings,
    // the prefix every answer for that component shares.
    component: (component: object, settings?: object) =>
      settings ? (["credits", "component", component, settings] as const) : (["credits", "component", component] as const),
  },

  // What this deployment's uploads take (GET /v1/uploads/limits): the same
  // for every caller, so not scoped by user.
  uploads: {
    limits: () => ["uploads", "limits"] as const,
    // When the limits last could not be read (a time): uploads go unchecked for a while after.
    limitsFailedAt: () => ["uploads", "limits-failed-at"] as const,
  },

  // Billing
  billing: {
    all: ["billing"] as const,
    // Per-user account summary. Scoped by userId so a same-browser account
    // switch (no page reload) never serves user A's cached account to user B.
    account: (userId: string) => ["billing", "account", userId] as const,
    subscription: (userId: string) => ["billing", "subscription", userId] as const,
    firstMonth: (userId: string) => ["billing", "first-month", userId] as const,
    transactions: (userId: string) => ["billing", "transactions", userId] as const,
    storage: (userId: string) => ["billing", "storage", userId] as const,
    // What this deployment sells. Scoped by userId ("" signed out): the answer
    // can depend on who asks (a deployment's billing account), and a sign-out
    // clears nothing, so the next person on this browser never sees it.
    plans: (userId: string) => ["billing", "plans", userId] as const,
    // What the pricing page shows: asked by the same rule as the plans, so keyed the same way.
    pricingPage: (userId: string) => ["billing", "pricing-page", userId] as const,
  },

  // Stats
  stats: {
    all: ["stats"] as const,
    scoped: (scope: "user" | "platform", userId: string) =>
      ["stats", scope, userId] as const,
  },

  // User settings
  userSettings: {
    all: ["user-settings"] as const,
    detail: (userId: string) => ["user-settings", userId] as const,
  },

  // Saved posts (the inspiration wall; per-user)
  savedPosts: {
    all: ["savedPosts"] as const,
    list: (filters: { platform?: string; tag?: string; q?: string }) =>
      ["savedPosts", "list", filters.platform ?? "", filters.tag ?? "", filters.q ?? ""] as const,
    lookup: (postIds: readonly string[]) => ["savedPosts", "lookup", postIds.join("|")] as const,
  },

  // Collections (per-user): the records a workflow saves and reads back
  collections: {
    all: ["collections"] as const,
    list: () => ["collections", "list"] as const,
    detail: (id: string) => ["collections", "detail", id] as const,
    records: (id: string, filters: { q?: string; since?: string; until?: string; usage?: string; status?: string; order?: string; offset?: number; limit?: number }) =>
      [
        "collections",
        "records",
        id,
        filters.q ?? "",
        filters.since ?? "",
        filters.until ?? "",
        filters.usage ?? "all",
        filters.status ?? "active",
        filters.order ?? "newest",
        filters.offset ?? 0,
        filters.limit ?? 0,
      ] as const,
  },

  // Competitors (Cloud; per-user)
  competitors: {
    all: ["competitors"] as const,
    list: () => ["competitors", "list"] as const,
    detail: (id: string, scanId: string | null = null) => ["competitors", "detail", id, scanId] as const,
    cards: () => ["competitors", "cards"] as const,
    lessons: (id: string) => ["competitors", "lessons", id] as const,
    history: (id: string) => ["competitors", "history", id] as const,
    compare: (id: string, key: string) => ["competitors", "compare", id, key] as const,
    /** The list's whole answer: how long scans are kept, and the plan's caps. */
    meta: () => ["competitors", "meta"] as const,
    marks: () => ["competitors", "marks"] as const,
  },

  // Topics (Cloud; per-user)
  topics: {
    all: ["topics"] as const,
    list: () => ["topics", "list"] as const,
    detail: (id: string) => ["topics", "detail", id] as const,
    history: (id: string) => ["topics", "history", id] as const,
    cards: () => ["topics", "cards"] as const,
  },

  // Node presets
  nodePresets: {
    all: ["nodePresets"] as const,
    list: (nodeType?: string) => ["nodePresets", "list", nodeType ?? ""] as const,
  },

  // The deployment's factory preset catalog (the same for every caller), keyed
  // by node type. Its own root, so a change to the user's presets (which
  // invalidates `nodePresets.all`) does not refetch it.
  nodePresetFactory: {
    all: ["nodePresetFactory"] as const,
    list: (nodeType?: string) => ["nodePresetFactory", "list", nodeType ?? ""] as const,
  },

  // Node preset favorites (per-user starred presets, keyed by node type)
  nodePresetFavorites: {
    all: ["nodePresetFavorites"] as const,
    list: (nodeType?: string) => ["nodePresetFavorites", "list", nodeType ?? ""] as const,
  },

  // Node preset groups (folders / sections)
  nodePresetGroups: {
    all: ["nodePresetGroups"] as const,
    list: (nodeType?: string) => ["nodePresetGroups", "list", nodeType ?? ""] as const,
  },

  // Prompt snippets (one global per-user pool — scoping is by media/target, not node type)
  promptSnippets: {
    all: ["promptSnippets"] as const,
    list: () => ["promptSnippets", "list"] as const,
  },

  // App settings (admin)
  appSettings: {
    all: ["app-settings"] as const,
  },

  // App Marketplace
  appMarketplace: {
    all: ["app-marketplace"] as const,
    browse: (filter: string) => ["app-marketplace", "browse", filter] as const,
    favorites: (userId: string) => ["app-marketplace", "favorites", userId] as const,
  },

  // Template Marketplace
  templateMarketplace: {
    all: ["template-marketplace"] as const,
    browse: (filter: string) => ["template-marketplace", "browse", filter] as const,
    favorites: (userId: string) => ["template-marketplace", "favorites", userId] as const,
    detail: (slug: string) => ["template-marketplace", "detail", slug] as const,
  },

  // Gallery
  gallery: {
    all: ["gallery"] as const,
    list: (filter: string) => ["gallery", "list", filter] as const,
    favorites: (userId: string) => ["gallery", "favorites", userId] as const,
    reportCount: () => ["gallery", "report-count"] as const,
  },

  // Assets
  assets: {
    all: ["assets"] as const,
    characters: (projectId?: string, userId?: string) =>
      ["assets", "characters", projectId ?? "", userId ?? ""] as const,
    objects: (projectId?: string, userId?: string) =>
      ["assets", "objects", projectId ?? "", userId ?? ""] as const,
    creatures: (projectId?: string, userId?: string) =>
      ["assets", "creatures", projectId ?? "", userId ?? ""] as const,
    locations: (projectId?: string, userId?: string) =>
      ["assets", "locations", projectId ?? "", userId ?? ""] as const,
    faces: (projectId?: string, userId?: string) =>
      ["assets", "faces", projectId ?? "", userId ?? ""] as const,
  },

  // Library (media)
  library: {
    all: ["library"] as const,
    list: (params: { userId: string; type?: string; search?: string; owned?: boolean }) =>
      ["library", "list", params.userId, params.type ?? "", params.search ?? "", String(params.owned ?? false)] as const,
  },

  // Editor / workflow
  editor: {
    all: ["editor"] as const,
    costSummary: (jobIds: readonly string[]) =>
      ["editor", "cost-summary", [...jobIds].sort()] as const,
    importableWorkflows: (projectId: string, currentWorkflowId: string) =>
      ["editor", "importable-workflows", projectId, currentWorkflowId] as const,
    /** The project a workflow lives in — the short /editor/<id> link's lookup. */
    workflowProject: (workflowId: string) => ["editor", "workflow-project", workflowId] as const,
  },

  // UGC video nodes (Nodaro Cloud only): the product categories UGC Creator's panel offers.
  ugc: {
    categories: () => ["ugc", "categories"] as const,
    /** A UGC video's estimate, keyed by the very request it is asked: every field the estimate reads is in the key. */
    runEstimate: <Request extends object>(request: Request) => ["ugc", "run-estimate", request] as const,
    /** The quote of a run's saved clips (the ticket form), keyed by the very request it is asked. */
    ticketQuote: <Request extends object>(request: Request) => ["ugc", "ticket-quote", request] as const,
  },

  // Jobs
  jobs: {
    all: ["jobs"] as const,
    list: (userId: string, cursor?: string) =>
      ["jobs", "list", userId, cursor] as const,
    detail: (jobId: string) => ["jobs", "detail", jobId] as const,
    /** The caller's latest jobs made through MCP (the MCP Workflows tab). */
    mcpRecent: (userId: string) => ["jobs", "mcp-recent", userId] as const,
  },

  /** The MCP Conversations tab: one month of the caller's conversations, per source filter. */
  mcpConversations: {
    all: ["mcp-conversations"] as const,
    list: (userId: string, month: string, sources: string) =>
      ["mcp-conversations", userId, month, sources] as const,
  },

  // Projects
  // `workspaceId` is a REQUIRED first argument on every list below, and there
  // is deliberately no default.
  //
  // These are the only two tables whose rows differ by workspace, so they are
  // the only keys that carry one — assets, characters, locations and the rest
  // have no workspace column at all and never have, so keying them would
  // duplicate a cache that cannot differ.
  //
  // Required, because the value has to reach the FILTER as well, and both must
  // come from the same render. A default would let a call site take the key
  // without the filter and cache one workspace's rows under another's name;
  // making it mandatory turns that mistake into a compile error, and the
  // compiler then lists every site that has to be looked at.
  projects: {
    all: ["projects"] as const,
    list: (workspaceId: string | null) => ["projects", "list", workspaceId ?? "personal"] as const,
    detail: (projectId: string) => ["projects", "detail", projectId] as const,
  },

  // Workflows (flat, owner-scoped)
  workflows: {
    all: ["workflows"] as const,
    listMine: (workspaceId: string | null) =>
      ["workflows", "list", "mine", workspaceId ?? "personal"] as const,
    listStudioMine: (workspaceId: string | null) =>
      ["workflows", "list", "studio", "mine", workspaceId ?? "personal"] as const,
    // NOT keyed by workspace, deliberately: this is the admin cross-user
    // view, and the route answers it identically whatever the header says —
    // its branch returns before any scoping runs. Keying it would split a
    // cache that cannot differ and refetch on every switch for nothing.
    listStudioAll: () => ["workflows", "list", "studio", "all"] as const,
    /** A workflow's trigger rows (`GET /v1/workflows/:id/triggers`). */
    triggers: (workflowId: string) => ["workflows", "triggers", workflowId] as const,
  },

  // Client-app registry (which SDK apps exist, whose workflows are user-facing).
  // Tiny + near-immutable — cached hard; see use-client-apps-queries.ts.
  clientApps: {
    all: ["client-apps"] as const,
    list: () => ["client-apps", "list"] as const,
  },

  // Search
  // The workspace belongs here for the same reason it belongs on the lists:
  // this search FILTERS by it. Keyed by the text alone, searching the same
  // word in a second class served the first one0s results out of cache — the
  // exact "entry labelled one workspace, holding another0s rows" the scope
  // hook exists to prevent, created in the file that warns about it.
  search: {
    all: ["search"] as const,
    results: (query: string, workspaceId: string | null) =>
      ["search", query, workspaceId ?? "personal"] as const,
  },

  // Voices
  voices: {
    all: ["voices"] as const,
    list: () => ["voices", "list"] as const,
    library: (params: Record<string, string | undefined>) => ["voices", "library", params] as const,
    clones: () => ["voices", "clones"] as const,
    account: () => ["voices", "account"] as const,
  },

  // Executions (global)
  executions: {
    all: ["executions"] as const,
    list: (params: { status?: string; viewAll?: boolean; cursor?: string }) =>
      ["executions", "list", params.status ?? "", String(params.viewAll ?? false), params.cursor ?? ""] as const,
  },

  // Apps with OAuth access to the user's account
  connectedApps: {
    all: ["connected-apps"] as const,
    list: () => ["connected-apps", "list"] as const,
  },

  // Content of mine a complaint led to restricting, the counter-notification's declaration, and where my account stands
  myRestrictions: {
    all: ["my-restrictions"] as const,
    list: () => ["my-restrictions", "list"] as const,
    declaration: () => ["my-restrictions", "declaration"] as const,
    standing: () => ["my-restrictions", "standing"] as const,
  },

  // Content rights: the account's standing authorization for imports through its keys and agents
  contentRights: {
    all: ["content-rights"] as const,
    authorization: () => ["content-rights", "authorization"] as const,
  },

  // API Tokens
  apiTokens: {
    all: ["api-tokens"] as const,
    list: () => ["api-tokens", "list"] as const,
  },

  // Stored HTTP credentials (Webhook Output)
  httpCredentials: {
    all: ["http-credentials"] as const,
    list: () => ["http-credentials", "list"] as const,
  },

  // Connected Telegram accounts (Cloud, private plugin)
  telegramAccounts: {
    all: ["telegram-accounts"] as const,
    list: () => ["telegram-accounts", "list"] as const,
    consent: (locale: string) => ["telegram-accounts", "consent", locale] as const,
    chats: (accountId: string) => ["telegram-accounts", "chats", accountId] as const,
  },

  // Developer Apps (OAuth)
  developerApps: {
    all: ["developer-apps"] as const,
    list: () => ["developer-apps", "list"] as const,
    detail: (id: string) => ["developer-apps", "detail", id] as const,
  },

  // Tutorials (public, grouped video + flow)
  tutorials: {
    all: ["tutorials"] as const,
    grouped: () => ["tutorials", "grouped"] as const,
  },

  // Admin
  admin: {
    all: ["admin"] as const,
    stats: () => ["admin", "stats"] as const,
    users: (page: number, pageSize: number, sortBy?: string, sortDir?: string, search?: string) =>
      ["admin", "users", page, pageSize, sortBy ?? "created_at", sortDir ?? "desc", search ?? ""] as const,
    /** One account, for the users page's direct link — under "users", so what refreshes the list refreshes it. */
    user: (id: string) => ["admin", "users", "one", id] as const,
    // `filters` is the serialized filter set (the admin Jobs page's
    // `jobFiltersKey`); `excludeUserIds` the ids the request leaves out.
    jobs: (page: number, pageSize: number, filters: string, excludeUserIds?: ReadonlyArray<string>) =>
      ["admin", "jobs", page, pageSize, filters, [...(excludeUserIds ?? [])].sort().join(",")] as const,
    // Infinite (Gallery view) counterpart of `jobs` — page is managed inside
    // useInfiniteQuery, so it is not part of the key.
    jobsInfinite: (pageSize: number, filters: string, excludeUserIds?: ReadonlyArray<string>) =>
      ["admin", "jobs-infinite", pageSize, filters, [...(excludeUserIds ?? [])].sort().join(",")] as const,
    /** The platform filter's choices. */
    jobSources: () => ["admin", "job-sources"] as const,
    /**
     * One job, whole (its full input and output), for the Jobs page's detail
     * view — keyed by the state its list row shows, so a job that has moved on
     * since (finished, failed) is read again rather than shown from the cache.
     */
    job: (id: string, status: string, completedAt: string | null) => ["admin", "job", id, status, completedAt ?? ""] as const,
    /** One job for its own page (`/admin/job/:id`), opened from a link with no list row behind it. */
    jobPage: (id: string) => ["admin", "job-page", id] as const,
    /** Every job below one, in flow order, for the job page's child-jobs view. */
    jobChildren: (id: string) => ["admin", "job-page", id, "children"] as const,
    /** The admin pickers' accounts (`GET /v1/admin/user-lookup`): a search, an address, a set of ids, the admins. */
    userLookup: (kind: "search" | "email" | "ids" | "admins", value: string) => ["admin", "user-lookup", kind, value] as const,
    usageLogs: (
      page: number,
      pageSize: number,
      groupBy?: string,
      sortBy?: string,
      sortDir?: string,
    ) =>
      [
        "admin",
        "usage-logs",
        page,
        pageSize,
        groupBy ?? "none",
        sortBy ?? "created_at",
        sortDir ?? "desc",
      ] as const,
    models: () => ["admin", "models"] as const,
    reports: (page: number, status?: string) =>
      ["admin", "reports", page, status ?? ""] as const,
    alerts: () => ["admin", "alerts"] as const,
    settings: () => ["admin", "settings"] as const,
    /** Admin → Settings → Content rights: the import source policies (migration 578). */
    importSources: () => ["admin", "import-sources"] as const,
    /** Admin → Settings → Content rights: imports with and without a declaration over a window of days (migration 597). */
    importShare: (days: number) => ["admin", "import-share", days] as const,
    messageTemplates: () => ["admin", "message-templates"] as const,
    userMessages: (userId: string) =>
      ["admin", "user-messages", userId] as const,
    userTransactions: (userId: string) =>
      ["admin", "user-transactions", userId] as const,
    userSubscription: (userId: string) =>
      ["admin", "user-subscription", userId] as const,
    apps: (page: number, pageSize: number) =>
      ["admin", "apps", page, pageSize] as const,
    creditAnomalies: (offset: number, status: string, anomalyType: string, model: string) =>
      ["admin", "credit-anomalies", "list", offset, status, anomalyType, model] as const,
    creditAnomaliesSummary: () =>
      ["admin", "credit-anomalies", "summary"] as const,
    pickerGaps: (offset: number, picker: string, gapType: string, status: string) =>
      ["admin", "picker-gaps", "list", offset, picker, gapType, status] as const,
    appReports: (offset: number, kind: string, appSlug: string, status: string, userFilter: string) =>
      ["admin", "app-reports", "list", offset, kind, appSlug, status, userFilter] as const,
    // Content complaints (Admin → Complaints): the queue, one case, the open count — all under
    // ["admin", "complaints"], so a move on a case refreshes every one of them.
    complaints: (status: string, kind: string, q: string, page: number) =>
      ["admin", "complaints", "list", status, kind, q, page] as const,
    complaint: (id: string) => ["admin", "complaints", "one", id] as const,
    complaintsCount: () => ["admin", "complaints", "count"] as const,
    repeatInfringerPolicy: () => ["admin", "complaints", "repeat-infringer-policy"] as const,
    kieCredits: (days: number) =>
      ["admin", "kie-credits", days] as const,
    hostedDeployments: () => ["admin", "hosted-deployments"] as const,
    siteAnalytics: (days: number) =>
      ["admin", "site-analytics", days] as const,
    siteAnalyticsInspection: (url: string) =>
      ["admin", "site-analytics", "inspection", url] as const,
    siteAnalyticsRealtime: () =>
      ["admin", "site-analytics", "realtime"] as const,
    siteAnalyticsOnlineUsers: () =>
      ["admin", "site-analytics", "online-users"] as const,
    siteAnalyticsUserSurfaces: (source: string | null) =>
      ["admin", "site-analytics", "user-surfaces", source ?? "all"] as const,
    headerVersions: () => ["admin", "header-versions"] as const,
    lanesLive: () => ["admin", "lanes", "live"] as const,
    lanesUser: (userId: string) => ["admin", "lanes", "user", userId] as const,
    lanesHistory: (view: string, days: number) => ["admin", "lanes", "history", view, days] as const,
    lanesConfig: () => ["admin", "lanes", "config"] as const,
    agentSuggestions: () => ["admin", "agent-suggestions"] as const,
    copilotGapsOverview: (days: number) =>
      ["admin", "copilot-gaps", "overview", days] as const,
    copilotGapsDay: (day: string) =>
      ["admin", "copilot-gaps", "day", day] as const,
    llmModels: () => ["admin", "llm-models"] as const,
    tutorials: () => ["admin", "tutorials"] as const,
    tutorialCategories: () => ["admin", "tutorial-categories"] as const,
    workflowTemplatesAll: (params: { search?: string; listed?: string; cursor?: string }) =>
      [
        "admin",
        "workflow-templates",
        params.search ?? "",
        params.listed ?? "",
        params.cursor ?? "",
      ] as const,
    /** Admin → Templates (an infinite list). Under "workflow-templates" so every
     *  invalidation of the admin template lists refreshes it too; the object
     *  segment keeps it apart from workflowTemplatesAll's positional strings. */
    templatesPages: () => ["admin", "workflow-templates", { page: "templates" }] as const,
    templatesPage: (filters: { search: string; listed: string }) =>
      ["admin", "workflow-templates", { page: "templates", ...filters }] as const,
    nodeDefaults: () => ["admin", "node-defaults"] as const,
    clientApps: () => ["admin", "client-apps"] as const,
    /** Admin → Trends. Everything under ["admin", "trends"], so one invalidation refreshes the list and the open trend. */
    trends: () => ["admin", "trends"] as const,
    trendTags: () => ["admin", "trends", "tags"] as const,
    trend: (id: string) => ["admin", "trends", "one", id] as const,
    trendTestRuns: (id: string) => ["admin", "trends", "one", id, "test-runs"] as const,
    /** Every run's "Show prompt" (its parts read the trend as saved: a draft save refreshes them). */
    trendRunPrompts: () => ["admin", "trends", "run-prompt"] as const,
    trendRunPrompt: (jobId: string, mode: "full" | "preview" | "run") => ["admin", "trends", "run-prompt", jobId, mode] as const,
    trendFaceMaskJob: (jobId: string) => ["admin", "trends", "face-mask-job", jobId] as const,
    trendUpscaleJob: (jobId: string) => ["admin", "trends", "upscale-job", jobId] as const,
    trendEngineEnvironments: () => ["admin", "trends", "engine-environments"] as const,
    /** Admin → Trend Radar. Everything under ["admin", "trend-radar"], so one invalidation refreshes the queue, the open candidate, the tiles and the settings. */
    trendRadar: () => ["admin", "trend-radar"] as const,
    trendRadarSummary: () => ["admin", "trend-radar", "summary"] as const,
    trendRadarCandidates: (status: string, sort: string) => ["admin", "trend-radar", "candidates", status, sort] as const,
    trendRadarCandidate: (id: string) => ["admin", "trend-radar", "candidate", id] as const,
    trendRadarSettings: () => ["admin", "trend-radar", "settings"] as const,
    /** The content rights declaration an admin confirms before a candidate's top post is downloaded. */
    trendRadarDeclaration: () => ["admin", "trend-radar", "declaration"] as const,
    /** Admin → Video Remake: the face masking per engine. */
    nodaroMotionMasking: () => ["admin", "nodaro-motion", "masking"] as const,
    /** A trend's engine prompt, as the engine reads the saved draft at `revision` (each write moves it, so a draft save refreshes it). */
    trendPromptParts: (id: string, revision: string) => ["admin", "trends", "one", id, "prompt-parts", revision] as const,
    /** Admin → Video Remake: the direct runs' prompt part overrides, and one engine and style's preview of them. */
    nodaroMotionPromptParts: () => ["admin", "nodaro-motion", "prompt-parts"] as const,
    nodaroMotionMotion: () => ["admin", "nodaro-motion", "motion"] as const,
    nodaroMotionPulseAudio: () => ["admin", "nodaro-motion", "pulse-audio"] as const,
    nodaroMotionPrismReferenceAudio: () => ["admin", "nodaro-motion", "prism-reference-audio"] as const,
    nodaroMotionPulseReferenceAudio: () => ["admin", "nodaro-motion", "pulse-reference-audio"] as const,
    nodaroMotionStyle: () => ["admin", "nodaro-motion", "style"] as const,
    nodaroMotionPromptWording: () => ["admin", "nodaro-motion", "prompt-wording"] as const,
    nodaroMotionAdvanced: () => ["admin", "nodaro-motion", "advanced"] as const,
    /** Admin → Video Remake: the custom style setting, the engine's defaults for it, and one check of its steps (as a string). */
    nodaroMotionCustomStyle: () => ["admin", "nodaro-motion", "custom-style"] as const,
    nodaroMotionCustomStyleDefaults: () => ["admin", "nodaro-motion", "custom-style", "defaults"] as const,
    nodaroMotionCustomStyleCheck: (steps: string) => ["admin", "nodaro-motion", "custom-style", "check", steps] as const,
    /** Admin → Video Remake: the roles-from-the-prompt setting, the engine's defaults for it, and one check of its step (as a string). */
    nodaroMotionPlanRoles: () => ["admin", "nodaro-motion", "plan-roles"] as const,
    /** Admin → Video Remake: whether a 3D previz clip is accepted, and the shot lock per engine. */
    nodaroMotionPreviz: () => ["admin", "nodaro-motion", "previz"] as const,
    nodaroMotionShotLock: () => ["admin", "nodaro-motion", "shot-lock"] as const,
    /** Admin → Video Remake: how many frames a second the model that writes a shot list is shown. */
    nodaroMotionShotListFps: () => ["admin", "nodaro-motion", "shot-list-fps"] as const,
    /** Admin → Video Remake: Offer Flash per engine (whether every user may pick its Flash choice). */
    nodaroMotionFlashOffer: () => ["admin", "nodaro-motion", "flash-offer"] as const,
    nodaroMotionFaceGrow: () => ["admin", "nodaro-motion", "face-grow"] as const,
    nodaroMotionPlanRolesDefaults: () => ["admin", "nodaro-motion", "plan-roles", "defaults"] as const,
    nodaroMotionPlanRolesCheck: (steps: string) => ["admin", "nodaro-motion", "plan-roles", "check", steps] as const,
    nodaroMotionStyleOnly: () => ["admin", "nodaro-motion", "style-only"] as const,
    nodaroMotionPreciseArtStyle: () => ["admin", "nodaro-motion", "precise-art-style"] as const,
    nodaroMotionNoPerson: () => ["admin", "nodaro-motion", "no-person"] as const,
    nodaroMotionPreciseStyleRoute: () => ["admin", "nodaro-motion", "precise-style-route"] as const,
    nodaroMotionPreciseUpscale: () => ["admin", "nodaro-motion", "precise-upscale"] as const,
    nodaroMotionSettingsSets: () => ["admin", "nodaro-motion", "settings-sets"] as const,
    nodaroMotionPromptPreview: (engine: string, style: string, overrides: string) =>
      ["admin", "nodaro-motion", "prompt-parts", "preview", engine, style, overrides] as const,
    /**
     * Admin → Motion price check: a page of the range's runs, and one run.
     * `kieStamp` is the KIE fetch whose figures the request carries (its
     * `fetchedAt`, null for none): never the map itself (up to 10,000 tasks)
     * and never the token.
     */
    motionPriceRuns: (params: object | null, kieStamp: string | null) =>
      ["admin", "motion-price-check", "runs", params, kieStamp] as const,
    motionPriceRun: (jobId: string | null, kieStamp: string | null) =>
      ["admin", "motion-price-check", "run", jobId, kieStamp] as const,
    /** Admin → Remake faults: a page of the range's faulted Video Remake runs. */
    remakeFaults: (params: object | null) => ["admin", "remake-faults", params] as const,
    /** Admin → Content Check: everything under one prefix, so a save or a review can refresh the page's reports at once. */
    contentCheck: ["admin", "content-check"] as const,
    contentCheckSettings: ["admin", "content-check", "settings"] as const,
    contentCheckSummary: (range: object | null) => ["admin", "content-check", "summary", range] as const,
    contentCheckDaily: (params: object | null) => ["admin", "content-check", "daily", params] as const,
    contentChecks: (params: object | null) => ["admin", "content-check", "checks", params] as const,
    contentCheckModels: (range: object | null) => ["admin", "content-check", "models", range] as const,
    contentCheckAccounts: (range: object | null) => ["admin", "content-check", "accounts", range] as const,
    contentCheckJob: (jobId: string) => ["admin", "content-check", "job", jobId] as const,
    contentCheckStuckCharges: ["admin", "content-check", "stuck-charges"] as const,
    contentCheckHeldFiles: (checkId: string) => ["admin", "content-check", "held", checkId] as const,
  },

  nodeDefaults: {
    all: ["node-defaults"] as const,
  },

  archivedRuns: {
    all: ["archived-runs"] as const,
    list: (cursor?: string) => (cursor ? ["archived-runs", "list", cursor] as const : ["archived-runs", "list"] as const),
  },

  /**
   * Organizations. Everything hangs off `all` so one invalidation after a
   * membership change refreshes every view that could have been affected by
   * it — a role change alters what its subject may see in several places at
   * once, and reasoning about which is how a stale roster survives.
   */
  orgs: {
    all: ["orgs"] as const,
    list: () => ["orgs", "list"] as const,
    detail: (orgId: string) => ["orgs", "detail", orgId] as const,
    members: (orgId: string, cursor?: string) =>
      cursor ? (["orgs", "members", orgId, cursor] as const) : (["orgs", "members", orgId] as const),
    invitations: (orgId: string, status?: string, workspaceId?: string) =>
      ["orgs", "invitations", orgId, status ?? "", workspaceId ?? ""] as const,
    workspaces: (orgId: string, includeArchived?: boolean) =>
      ["orgs", "workspaces", orgId, includeArchived ? "with-archived" : "live"] as const,
    audit: (orgId: string, cursor?: string) =>
      cursor ? (["orgs", "audit", orgId, cursor] as const) : (["orgs", "audit", orgId] as const),
    // P15 usage reports. scope-key-ok: object-addressed report; the id in the
    // path is the scope, so these are not filtered by useWorkspaceScope().
    usage: (orgId: string, params: Record<string, string | number | undefined>) =>
      ["orgs", "usage", orgId, params] as const,
    usageRows: (orgId: string, params: Record<string, string | number | undefined>, cursor?: string) =>
      ["orgs", "usage-rows", orgId, params, cursor ?? ""] as const,
    workspaceUsage: (workspaceId: string, params: Record<string, string | number | undefined>) =>
      ["orgs", "workspace-usage", workspaceId, params] as const,
    workspaceUsageRows: (workspaceId: string, params: Record<string, string | number | undefined>, cursor?: string) =>
      ["orgs", "workspace-usage-rows", workspaceId, params, cursor ?? ""] as const,
    workspace: (workspaceId: string) => ["orgs", "workspace", workspaceId] as const,
    workspaceMembers: (workspaceId: string, cursor?: string) =>
      cursor
        ? (["orgs", "workspace-members", workspaceId, cursor] as const)
        : (["orgs", "workspace-members", workspaceId] as const),
    joinCode: (workspaceId: string) => ["orgs", "join-code", workspaceId] as const,
    invitationPreview: (token: string) => ["orgs", "invitation-preview", token] as const,
  },
} as const
