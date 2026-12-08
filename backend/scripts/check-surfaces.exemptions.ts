/**
 * Intended gaps for `npm run check:surfaces`: a surface that a feature (or one
 * of its atoms) deliberately does not offer, with why.
 *
 * This list only shrinks. An exemption that no longer matches a gap is STALE
 * and fails `--strict`, so remove it once the gap is closed. Leave out `atom`
 * to exempt the whole surface for the feature — a reason is required either
 * way. Reasons say why the gap is intended; they are public text (this repo
 * is mirrored), so no names, dates or business numbers.
 *
 * Not listed here because the checker decides them itself: routes in the
 * admin / in-app-only / webhook / self-host / infra / plugin buckets, MCP
 * tools that call no route, local-only CLI commands, and generated docs.
 */
import type { Surface } from "./lib/check-surfaces/types.js"

export interface SurfaceExemption {
  /** Feature id: an SDK property path, `node:<type>`, `route:<segment>` or `_internal`. */
  feature: string
  surface: Surface
  /** `METHOD /v1/path` (parameters as `:p`) or `node:<type>`; omitted = every atom of the feature. */
  atom?: string
  reason: string
}

/**
 * Billing routes that answer a signed-in session only (`rejectProgrammaticAuth`
 * refuses every API key and app token): buying, the plan, the payment settings,
 * the receipts and the invoices. A first-party web app calls them through the
 * SDK with the person's own session; the CLI and an MCP client never hold one.
 */
const BILLING_SESSION_ONLY = [
  "GET /v1/billing/transactions",
  "POST /v1/billing/create-checkout-session",
  "POST /v1/billing/create-load-session",
  "GET /v1/billing/checkout-session/:sessionId",
  "GET /v1/billing/auto-recharge",
  "PUT /v1/billing/auto-recharge",
  "POST /v1/billing/manage-subscription",
  "POST /v1/billing/change-plan",
  "GET /v1/billing/payment-method",
  "GET /v1/billing/invoices",
] as const
const BILLING_SESSION_ONLY_REASONS = {
  cli: "the route answers a signed-in session only (buying, the plan and the payment settings are the person's own); the CLI signs in with an API key or app token, which it refuses by design. A web app calls it through the SDK",
  mcp: "an MCP client signs in with an app token, which the route refuses by design: buying, the plan and the payment settings are the person's own, never an agent's",
} as const
/**
 * The welcome offer's two writes answer a signed-in browser session only
 * (`rejectProgrammaticAuth`): the email consent they record is a person's
 * choice in a browser, which no token can make for them.
 */
const WELCOME_OFFER_SESSION_ONLY = ["POST /v1/credits/welcome-offer/claim", "POST /v1/credits/welcome-offer/seen"] as const
const WELCOME_OFFER_REASONS = {
  cli: "the route answers a signed-in browser session only, because the email consent it records is a person's choice in a browser; the CLI signs in with an API key or app token, which it refuses by design. A web app calls it through the SDK",
  mcp: "an MCP client signs in with an app token, which the route refuses by design: the email consent it records is a person's choice in a browser, never an agent's",
} as const
/** Why the gallery's moderation routes have no SDK method, MCP tool or REST docs entry. */
const GALLERY_MODERATION_REASONS: Readonly<Record<string, string>> = {
  "DELETE /v1/gallery/:p":
    "an administrator's moderation action (taking an item out of the public gallery), done from the app's admin gallery page; like the /v1/admin routes it is not part of the public API",
  "POST /v1/gallery/remove":
    "an administrator's moderation action (taking items out of the public gallery in bulk), done from the app's admin gallery page; like the /v1/admin routes it is not part of the public API",
  "POST /v1/gallery/report":
    "the web gallery's report button: a person viewing the public gallery flags an item for the moderators without signing in; the moderation queue is fed from that page, not by API clients or agents",
}
/**
 * The Trend Radar's routes answer a signed-in ADMIN session only
 * (`rejectProgrammaticAuth` + `requireAdmin`): the candidate queue and its
 * settings are the operator's own tooling, called from the app's admin page
 * and a first-party app through the SDK.
 */
const TREND_RADAR_SESSION_ONLY = [
  "GET /v1/trend-radar/summary",
  "GET /v1/trend-radar/candidates",
  "GET /v1/trend-radar/candidates/:p",
  "POST /v1/trend-radar/candidates/:p/approve",
  "POST /v1/trend-radar/candidates/:p/watch",
  "POST /v1/trend-radar/candidates/:p/reject",
  "GET /v1/trend-radar/settings",
  "PUT /v1/trend-radar/settings",
  "POST /v1/trend-radar/run",
] as const
const TREND_RADAR_SESSION_ONLY_REASONS = {
  cli: "the route answers a signed-in admin session only (an operator's review queue, not a user's resource); the CLI signs in with an API key or app token, which it refuses by design. A first-party web app calls it through the SDK",
  mcp: "an MCP client signs in with an app token, which the route refuses by design: approving a trend candidate is an operator's decision, never an agent's",
} as const

const PRESET_ORGANISATION =
  "preset folders, their order and bulk file import organise the editor's preset lists, which an agent has no use for; they are on the REST API, the SDK and the CLI"

/**
 * The public complaints form (routes/content-complaints.ts) is a page a
 * complainant fills without an account: the statements it shows, the
 * submission, and the one-time link in the email that proves their address.
 * It is documented on the REST API page as the form's contract, and has no
 * SDK method or MCP tool: a complaint is a person's legal act, made on the
 * page, never a client's or an agent's call.
 */
const CONTENT_COMPLAINTS_REASONS = {
  sdk: "the public complaints form's own contract: a complainant fills the page without an account, and a complaint is a person's legal act, never an SDK client's call",
  mcp: "an agent never files a legal complaint in a person's name; the public page does, without an account",
} as const

export const SURFACE_EXEMPTIONS: readonly SurfaceExemption[] = [
  { feature: "route:content-complaints", surface: "sdk", reason: CONTENT_COMPLAINTS_REASONS.sdk },
  { feature: "route:content-complaints", surface: "mcp", reason: CONTENT_COMPLAINTS_REASONS.mcp },
  // Connected apps answer a signed-in browser session only: an app must not
  // list or revoke the grants it lives under.
  {
    feature: "client",
    surface: "cli",
    atom: "GET /v1/me/connected-apps",
    reason:
      "the route answers a signed-in browser session only, and the CLI signs in with an API key or app token, which it refuses by design; the account's Connected apps settings (or the SDK in a browser app) list them",
  },
  {
    feature: "client",
    surface: "cli",
    atom: "POST /v1/me/connected-apps/:p/revoke",
    reason:
      "the route answers a signed-in browser session only, and the CLI signs in with an API key or app token, which it refuses by design; revoke from the account's Connected apps settings (or the SDK in a browser app)",
  },
  {
    feature: "client",
    surface: "mcp",
    atom: "GET /v1/me/connected-apps",
    reason:
      "an MCP client is itself a connected app, and the route answers a signed-in browser session only: an app must not list the grants it lives under",
  },
  {
    feature: "client",
    surface: "mcp",
    atom: "POST /v1/me/connected-apps/:p/revoke",
    reason:
      "an MCP client is itself a connected app, and the route answers a signed-in browser session only: an app must not revoke grants, its own or another's",
  },
  // Content rights: a PERSON confirms the declaration with a checkbox in the
  // client that imports the link; a command line and an agent have no checkbox.
  // Their imports stand on the standing authorization the person gives ONCE,
  // in their own session (Settings; `POST /v1/content-rights/authorization`
  // refuses a key, an app and an agent), so none of these routes is theirs.
  ...(["GET /v1/content-rights/declaration", "POST /v1/content-rights/confirm"] as const).flatMap((atom) => [
    { feature: "contentRights", surface: "cli" as const, atom, reason: "the confirmation is a person's checkbox in the client that imports the link; a key's import stands on the standing authorization the person gives in Settings" },
    { feature: "contentRights", surface: "mcp" as const, atom, reason: "the confirmation is a person's checkbox in the client that imports the link; an agent's import stands on the standing authorization the person gives in Settings" },
  ]),
  ...(["GET /v1/content-rights/authorization", "POST /v1/content-rights/authorization", "DELETE /v1/content-rights/authorization"] as const).flatMap((atom) => [
    { feature: "contentRights", surface: "cli" as const, atom, reason: "the standing authorization is given and revoked by the person in their own session (the server refuses a key), and a key reading it learns nothing a refused import does not say" },
    { feature: "contentRights", surface: "mcp" as const, atom, reason: "the standing authorization is given and revoked by the person in their own session (the server refuses an agent): an agent must not authorize its own imports" },
  ]),
  // Dubbing: reading a dub back (its structure, its captions) and adding a
  // language to it serve an app that shows a dub, and an agent. The CLI makes
  // a dub with `voice dub` and follows its job; it has no command that reads
  // one back or adds a language to one.
  ...(["GET /v1/dubbing/:p", "GET /v1/dubbing/:p/captions"] as const).map((atom) => ({
    feature: "dubbing",
    surface: "cli" as const,
    atom,
    reason:
      "reading a dub back serves an app that shows its lines and exports its captions (REST, the SDK) and an agent (MCP); the CLI makes a dub with `voice dub` and follows its job, and has no command that reads one back",
  })),
  {
    feature: "dubbing",
    surface: "cli",
    atom: "POST /v1/dubbing/:p/languages",
    reason:
      "adding a language to a dub already made serves an app that shows the dub (REST, the SDK) and an agent (MCP); the CLI dubs a source into any language with `voice dub`",
  },
  {
    feature: "characters",
    surface: "mcp",
    atom: "DELETE /v1/characters/:p/lora",
    reason:
      "removing a trained model destroys a paid training and cannot be undone, and the MCP tools create and modify, they never delete; over REST, the SDK or the CLI it takes assets:write for an app token, like deleting the character",
  },
  { feature: "presets", surface: "mcp", atom: "GET /v1/node-preset-groups", reason: PRESET_ORGANISATION },
  { feature: "presets", surface: "mcp", atom: "POST /v1/node-preset-groups", reason: PRESET_ORGANISATION },
  { feature: "presets", surface: "mcp", atom: "PATCH /v1/node-preset-groups/:p", reason: PRESET_ORGANISATION },
  { feature: "presets", surface: "mcp", atom: "DELETE /v1/node-preset-groups/:p", reason: PRESET_ORGANISATION },
  { feature: "presets", surface: "mcp", atom: "POST /v1/node-presets/reorder", reason: PRESET_ORGANISATION },
  { feature: "presets", surface: "mcp", atom: "POST /v1/node-presets/import", reason: PRESET_ORGANISATION },
  {
    feature: "presets",
    surface: "cli",
    atom: "POST /v1/node-presets/reorder",
    reason: "positions come from dragging presets in a list; a script that reorders uses the SDK's presets.reorder",
  },
  {
    feature: "webhooks",
    surface: "mcp",
    reason:
      "registering a webhook endpoint returns its signing secret once and sets up account-wide delivery of job events to a server: an app or CLI action, not an AI-agent one",
  },
  {
    feature: "palettes",
    surface: "mcp",
    atom: "DELETE /v1/palettes/:p",
    reason: "deleting a palette is destructive and makes every run that names it fail: a person does it in the app, the CLI or the API, never an agent",
  },
  {
    feature: "palettes",
    surface: "mcp",
    atom: "GET /v1/palettes/:p",
    reason: "list_palettes already answers every field of every palette (its name, colours and note), so reading one by id would add nothing for an agent",
  },
  {
    feature: "moodboards",
    surface: "mcp",
    atom: "DELETE /v1/moodboards/:p",
    reason: "deleting a moodboard is destructive and makes every run that names it fail: a person does it in the app, the CLI or the API, never an agent",
  },
  // Edit Plan's mode list: what the editor greys out before a run. An agent asks plan_edit for the
  // mode it wants, and plan_edit refuses a mode this deployment cannot run before anything is charged.
  {
    feature: "edit",
    surface: "mcp",
    atom: "GET /v1/edit-plan/capabilities",
    reason:
      "it only tells the editor which Edit Plan modes to grey out; an agent asks plan_edit for a mode, and plan_edit refuses one this deployment cannot run before anything is charged",
  },
  // Speaker Frames' face tracks feed only Speaker View, and the speaker_view tool takes no face tracks
  // (an agent renders an edit or a video framed by its settings and drawn crops), so a Speaker Frames
  // tool would make tracks an agent has nowhere to send. Revisit if speaker_view takes `tracks`.
  {
    feature: "node:speaker-frames",
    surface: "mcp",
    atom: "node:speaker-frames",
    reason:
      "its face tracks feed only Speaker View, and the speaker_view tool takes no face tracks, so an agent would have nowhere to send them; face tracking is set up in the editor",
  },
  // Not an entry (the checker scores routes, not their fields, so one would be stale at once):
  // Apply EDL's `planBasis` field is on the REST route and the SDK only, not on the CLI
  // (`edit apply-edl`) or MCP (`apply_edl`), on purpose. It is a fingerprint the caller computes
  // from the plan value it renders (`renderReadBasis` in @nodaro/shared), which no result returns;
  // leaving it out only means the take is not matched to a plan value.
  ...(["cli", "mcp"] as const).flatMap((surface) =>
    WELCOME_OFFER_SESSION_ONLY.map((atom) => ({ feature: "credits", surface, atom, reason: WELCOME_OFFER_REASONS[surface] })),
  ),
  // The person's own settings: a screen in the app and in first-party apps (the SDK); the CLI has no settings screen.
  ...(["GET /v1/user/settings", "PATCH /v1/user/settings"] as const).map((atom) => ({
    feature: "userSettings",
    surface: "cli" as const,
    atom,
    reason: "a person's own preferences, set on a settings screen in the app or a first-party app through the SDK; the CLI has no settings screen",
  })),
  {
    feature: "userSettings",
    surface: "mcp",
    atom: "GET /v1/user/settings",
    reason: "a person's own preferences on a settings screen; an agent's own defaults are written through save_image_defaults and read back by the tools that use them",
  },
  // What this deployment offers the person on screen: read by the editor's pickers and the shared header.
  {
    feature: "surface",
    surface: "cli",
    atom: "GET /v1/surface/availability",
    reason: "an app's view of what to show the person on screen (its pickers, the shared header's worlds); the CLI reads what a deployment offers through `nodes list` and `models list`, which already leave out what it does not offer",
  },
  {
    feature: "surface",
    surface: "mcp",
    atom: "GET /v1/surface/availability",
    reason: "an app's view of what to show the person on screen (its pickers, the shared header's worlds); an agent learns what a deployment offers from list_models and the MCP tool list, which already leave out what it does not offer",
  },
  {
    feature: "credits",
    surface: "mcp",
    atom: "GET /v1/credits/history",
    reason: "a person's billing screen (every movement of the balance with the balance after each, filters, a CSV); an agent reads the same runs and purchases through credit_transactions",
  },
  {
    feature: "credits",
    surface: "mcp",
    atom: "GET /v1/credits/usage-summary",
    reason: "a person's analytics view (spend by model, over time, by session); an agent reads the runs through credit_transactions and sums what it needs",
  },
  ...TREND_RADAR_SESSION_ONLY.map((atom) => ({ feature: "trendRadar", surface: "cli" as const, atom, reason: TREND_RADAR_SESSION_ONLY_REASONS.cli })),
  ...TREND_RADAR_SESSION_ONLY.map((atom) => ({ feature: "trendRadar", surface: "mcp" as const, atom, reason: TREND_RADAR_SESSION_ONLY_REASONS.mcp })),
  ...(["sdk", "mcp", "api-doc"] as const).map((surface) => ({
    feature: "trendRadar",
    surface,
    atom: "POST /v1/trend-radar/internal/tick",
    reason: "the cron's own door (lib/trend-radar-cron.ts): the internal orchestrator secret only, never a user, a key or an app; not part of the public API",
  })),
  ...BILLING_SESSION_ONLY.map((atom) => ({ feature: "billing", surface: "cli" as const, atom, reason: BILLING_SESSION_ONLY_REASONS.cli })),
  // The purchase history reaches agents through credit_transactions, which reads the same rows.
  ...BILLING_SESSION_ONLY.filter((atom) => atom !== "GET /v1/billing/transactions").map((atom) => ({
    feature: "billing",
    surface: "mcp" as const,
    atom,
    reason: BILLING_SESSION_ONLY_REASONS.mcp,
  })),
  {
    feature: "billing",
    surface: "mcp",
    atom: "GET /v1/billing/plans",
    reason: "public pricing-page data for people choosing a plan, served by REST and the SDK; no agent task needs it",
  },
  // The pricing block's own data: what a pricing page draws, for people choosing a plan.
  ...(["mcp", "cli"] as const).map((surface) => ({
    feature: "billing",
    surface,
    atom: "GET /v1/billing/pricing-page",
    reason: "the pricing block's own data (what each plan and pack makes of the models it lists), drawn by a pricing page through REST and the SDK; no agent or script task needs the block's shape, and plans and model prices have their own commands and tools",
  })),
  {
    feature: "billing",
    surface: "mcp",
    atom: "GET /v1/billing/subscription",
    reason: "an agent reads the account's plan through check_balance (tier, effectiveTier)",
  },
  {
    feature: "billing",
    surface: "mcp",
    atom: "GET /v1/billing/account",
    reason: "an agent reads the balance and plan through check_balance",
  },
  {
    feature: "billing",
    surface: "mcp",
    atom: "GET /v1/billing/surface",
    reason: "how an app's own cost views display on this deployment; nothing an agent acts on",
  },
  ...(["sdk", "mcp", "api-doc"] as const).flatMap((surface) =>
    Object.entries(GALLERY_MODERATION_REASONS).map(([atom, reason]) => ({ feature: "gallery", surface, atom, reason })),
  ),
]
