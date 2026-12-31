import type { NavKey } from "./surface-profile"

/**
 * Which routes a nav entry gates — the orphan guard checks these stay reachable
 * under the stock profile. Every NavKey is present (empty array = the nav entry
 * gates no route in this build). This is the tutorials-incident guard: hiding a
 * nav entry must never silently strand a whole subsystem, so every route that
 * belongs to a hideable surface is enumerated here rather than discovered when a
 * deployment hides its entry.
 */
export const NAV_ENTRY_ROUTES: Record<NavKey, string[]> = {
  gallery: ["/gallery", "/_gallery"],
  explore: ["/explore"],
  pricing: ["/pricing", "/_pricing"],
  templates: ["/templates"],
  apps: ["/apps", "/apps/deleted", "/apps/:appId/analytics"],
  community: [],
  integrations: ["/integrations", "/integrations/instagram-auto-replies"],
}

/**
 * Routes reachable only by a direct link (never from a hideable nav entry) —
 * exempt from the orphan guard. Every `path:` literal in router.tsx must be here
 * or in NAV_ENTRY_ROUTES; `surface-orphan-guard.test.ts` fails the build
 * otherwise. Kept explicit so a new route is a conscious classification.
 */
export const ENTRY_BY_LINK: readonly string[] = [
  // Framework / entry / auth — no surface nav entry leads here.
  "/",
  "*",
  "/login",
  "/signup",
  "/auth/callback",
  "/sso",
  "/auth/cli",
  "/setup",
  "/checkout-complete",
  "/oauth/authorize",
  "/mcp",
  // The accessibility statement (Cloud): linked from sign-in, the sidebar and the account menu.
  "/accessibility",
  // The public complaints form (every edition): reached by its own address and,
  // where Nodaro runs the service, from sign-in, the sidebar and the account menu.
  "/copyright-complaints",

  // Public share/embed surfaces — reached by a link someone was handed.
  "/present/:shareToken",
  // A workflow's read-only canvas (its view link) and that canvas's embed.
  "/view/:token",
  "/embed/view/:token",
  "/app/:slug",
  "/embed/:slug",
  // Stateless Scene3D preview frame. Reached only by a host application that
  // builds the URL itself (parentOrigin + channel); no nav entry can lead here
  // and none should — it renders nothing until its parent pushes a scene.
  "/embed/scene3d",
  "/tutorials/:slug",

  // Core app (dashboard) — the default landing, not gated by a surface nav entry.
  "/projects",
  "/projects/:id",
  "/projects/:id/workflows/:workflowId",
  // The short link to a workflow — what assistants share and the Shared page
  // links to; it finds the project and opens the editor at its full address.
  "/editor/:workflowId",
  "/Pipeline",
  "/Pipeline/:pipelineId",
  "/video-director",
  "/executions",
  "/archived-runs",
  // Work somebody else shared with you. Link-only for now: the sharing
  // feature is dark behind ORGS_ENABLED, so a permanent nav entry would
  // advertise a page that is empty for everyone until the switch is thrown.
  // It gets one when sharing goes live.
  "/shared",
  "/my-files",
  // A client app's link to one file of My Files (`?job=` / `?asset=`); it
  // redirects to /my-files with the query kept.
  "/library",
  // The inspiration wall (saved posts). Its sidebar entry is admin-only while
  // Social Search is in preview; no surface NavKey hides it.
  "/inspiration",
  // Collections (where a workflow's records live). Admin-only sidebar entry
  // until the two collection nodes have been checked; no surface NavKey hides it.
  "/collections",
  "/collections/:id",
  // Competitor tracking (Cloud). Admin-only sidebar entry while Social Search
  // is in preview; no surface NavKey hides it.
  "/competitors",
  // Topic tracking (Cloud): a hashtag or phrase followed with no brand. Admin-only
  // sidebar entry, like Competitors; no surface NavKey hides it.
  "/topics",
  "/library/locations",
  "/billing",
  // Track A — the deployment BILLING ACCOUNT's own page (spec §9.3).
  // Deliberately not under /admin, whose layout gates on `profiles.role`: on a
  // deployment-payer instance the CUSTOMER mints the roles, so a role check
  // could never guard the account that holds Nodaro's money. Its sidebar entry
  // is rendered for the payer alone and there is no surface NavKey for it (the
  // nav.hide vocabulary is the END-USER nav), so it is classified link-only
  // here, like every other identity-gated destination.
  "/billing-admin",
  "/usage",
  "/settings",
  "/settings/api",
  "/settings/developer-apps",
  "/settings/developer-apps/:id",
  // Reached from the Settings page's "Connected apps" card (every edition).
  "/settings/connected-apps",
  // Reached from the Settings page's "Content restrictions" card (shown when a
  // complaint led to restricting the person's content) and from the notice
  // the person is sent about a restriction.
  "/settings/content-restrictions",

  // Organizations axis — gated by org membership / hasOrganizations(), not a nav entry.
  "/join",
  "/join/:token",
  "/org/new",
  "/w/:id",
  "/org/:slug",
  "/org/:slug/members",
  "/org/:slug/workspaces",
  "/org/:slug/settings",
  "/org/:slug/audit",
  "/w/:id/people",
  "/w/:id/settings",

  // Admin — the parent plus its relative child paths (no leading slash), gated by
  // hasAdmin(), never by a surface nav entry.
  "/admin",
  "users",
  // One user's dashboard, opened from the Users table (admin-only).
  "users/:id",
  "blocks",
  // Payment checks — admin-only, Cloud: each purchase's path through the purchase-lock rules.
  "payment-checks",
  "jobs",
  // One job on a page of its own, opened from the Jobs page (admin-only).
  "job/:id",
  "usage",
  "live-usage",
  "alerts",
  "models",
  "reports",
  "community-reports",
  "pricing",
  // The pricing block's content — admin-only, where credits exist.
  "pricing-page",
  "settings",
  "miniapps",
  "minapps",
  "apps",
  "availability",
  "credit-audit",
  "credit-anomalies",
  "free-grants",
  "picker-gaps",
  "agent-suggestions",
  "copilot-gaps",
  "kie-credits",
  "hosted-deployments",
  "site-analytics",
  // The acquisition funnel (admin-only).
  "journey-funnel",
  // The customer numbers and the weekly summary — admin-only, where credits exist.
  "numbers",
  "weekly",
  "weekly/:week",
  "weekly/:week/people",
  "weekly/:week/runs",
  "subscriptions",
  "llm-models",
  "node-defaults",
  "templates",
  "tutorial-categories",
  "tutorials",
  "stuck-pipelines",
  "organizations",
  // One organization as a customer (admin-only, Cloud).
  "organizations/:id",
  "client-apps",
  "app-reports",
  // Complaints — admin-only: the queue the public complaints form fills, and one case.
  "complaints",
  "complaints/:id",
  // Content Review. Its nav entry is unconditional and admin-only — there is no
  // surface NavKey for it (nav.hide's vocabulary is the END-USER nav), so it is
  // classified here like every other /admin child.
  "review",
  // Gallery Moderation — admin-only, like Content Review.
  "gallery-moderation",
  // Provider safety — admin-only: what can be changed about each provider's content filter.
  "provider-safety",
  // Content Check — admin-only: the content check's settings for this environment, and its reports.
  "content-check",
  // Video route — admin-only, Cloud (per-model routing of the Seedance family).
  "video-route",
  // Trends — admin-only (and only where credits exist), its editor a child path.
  "trends",
  "trends/:id",
  // Video Remake — admin-only (and only where credits exist): its face masking per engine.
  "video-remake",
  // Its former address, a redirect to it.
  "nodaro-motion",
  // Motion price check — admin-only, where credits exist.
  "motion-price-check",
  // Video Remake faults — admin-only, where credits exist: the runs that recorded a fault.
  "remake-faults",
  // Trend Radar — admin-only (and only where credits exist): the queue, its settings and one candidate.
  "trend-radar",
  "trend-radar/settings",
  "trend-radar/:id",
  // Header versions — admin-only, Cloud only: the shared header's version on every product's sites.
  "header-versions",
  // A panel a server plugin declares — admin-only: its nav entry exists only while the server lists it.
  "panels/:id",
]
