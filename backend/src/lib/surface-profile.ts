// @reads-none reads only the operator's @file from NODARO_SURFACE_PROFILE (no default, no tracked example)
import { z } from "zod"
import { isSsoOnly, type SurfaceCatalogImages, type SurfaceHeaderMode, type WorldId } from "@nodaro/shared/runtime-config"
import { isBusiness, isCloud } from "./config.js"
import { readRawSurfaceProfile } from "./surface-profile-raw.js"
import {
  brandFaviconSchema,
  brandContactEmailSchema,
  brandLegalLinksSchema,
  brandLogoSchema,
  catalogImagesSchema,
  coherentUnitLabels,
  localeOfferedSchema,
  noteLocaleCoherence,
  parseFlag,
  requireSignInSchema,
  surfaceHeaderSchema,
  surfaceImportsSchema,
  surfaceSamplesSchema,
  surfaceToolAppsSchema,
  surfaceWorldsSchema,
  type InputLinksMode,
} from "./surface-profile-client-keys.js"

export type { InputLinksMode } from "./surface-profile-client-keys.js"

/**
 * Deployment surface profile (B1). Rides the runtime-config channel: env
 * NODARO_SURFACE_PROFILE (inline JSON or "@/path/to/file.json") → Zod-validated
 * here → applied backend-side and mirrored to the browser via /config.js.
 *
 * CONTRACT: every array default is [] meaning "inherit the code default". Deny
 * / hide / whitelist are NARROWING operations layered over what the code
 * already renders, so the stock default is inert (mainline byte-identical when
 * the env is unset) and there is no "empty = everything hidden" footgun. A
 * non-empty array is an explicit narrowing. The one exception is
 * `worlds.allow`, where PRESENCE narrows (see SurfaceWorlds).
 *
 * The schema — the authority on what a deployment may set — stays in core and
 * is mirrored in frontend/src/lib/surface-profile.ts with a drift test (same
 * rationale as cloud-only-nodes.ts: packages/shared is an irrevocable Apache
 * grant). What a PAGE receives (the /config.js projection,
 * surface-profile-runtime-config.ts) is read by products outside this repo
 * too, so its key names, shapes and lenient reader are the published contract
 * in @nodaro/shared/runtime-config, with the world ids and the rules every
 * reader shares (SSO-only, logo references, the catalog-image modes).
 */

export type NavKey = "gallery" | "explore" | "pricing" | "templates" | "apps" | "community" | "integrations"

/**
 * Whole FEATURES a deployment can switch off, as opposed to a nav entry or a
 * dashboard tab. Same narrowing contract: `[]` inherits, a member removes.
 *   copilot      — the whole Workflow Copilot surface: the canvas rail and its
 *                  collapsed tab, the toolbar button and its ⌘J shortcut, the
 *                  dashboard composer dock, and the backend routes (which
 *                  answer the 503 the client already models).
 *   presentation — the canvas top bar's Present tab. NOT the /present/:token
 *                  share pages or the app runner, which serve links already
 *                  minted and stay reachable; this hides the tab only.
 */
export type FeatureKey = "copilot" | "presentation"
export const DASHBOARD_TAB_KEYS = [
  "workflows",
  "projects",
  "apps",
  "miniapps",
  "templates",
  "tutorials",
  "statistics",
  "gallery",
  "studio",
  "mcp",
] as const
export type DashboardTabKey = (typeof DASHBOARD_TAB_KEYS)[number]
export type AuthMethod = "email" | "google" | "sso"

export interface SurfaceSibling {
  label: string
  url: string
  /** Per-studio-host override of `url`, keyed by the bare lower-case hostname
   *  the browser is on — one deployment answering on several hostnames can
   *  point each at its own sibling site. A host it does not name uses `url`. */
  urlByHost?: Record<string, string>
}

/**
 * B2b — the billing display surface (Phase B). A dedicated hosted instance
 * meters in Nodaro credits but shows its customer's own unit; these keys are
 * what lib/billing-display-unit.ts reads. Every one narrows or relabels —
 * none can widen what the edition offers.
 */
export interface SurfaceBilling {
  /** "hidden" suppresses the canvas Cost tab (billingSurface().mountCostTab → false). */
  costTab: "inherit" | "hidden"
  /** "hidden" suppresses the sidebar credit card (a prepaid instance can point
   *  users at /usage instead of the always-on readout). */
  sidebarCard: "inherit" | "hidden"
  /** Display label for a credit figure. BOTH-OR-NEITHER with unitRate. */
  unitLabel?: string
  /**
   * The unit's word per interface language, locale id → word, beside `unitLabel`
   * (what a language it does not name falls back to). A member of the unit
   * family: it stands only beside a coherent trio. The browser and the server's
   * `display` objects get the map; the client picks the viewer's word.
   */
  unitLabels?: Record<string, string>
  /** Display units per 1 Nodaro credit. BOTH-OR-NEITHER with unitLabel. */
  unitRate?: number
  /** Decimal places for a converted figure. 0..4, default 0. */
  unitDecimals?: number
  /** false removes self-serve purchase (pricing page, buy-packs, billing routes). */
  selfServe: boolean
  /** The pricing page opens signed out, where everything else requires sign-in. Absent: it does not. */
  publicPricing?: boolean
  /**
   * Deployment payer (item 9): the ONE account that pays for every action
   * on this instance — a uuid or the account's email. When set, the billing
   * context resolves every request to `payer: "deployment"` and the debit
   * lands on this account instead of the requester (lib/deployment-payer.ts).
   * BACKEND-ONLY: surface-profile-runtime-config.ts strips it from /config.js
   * — the browser must never see the payer's identity, only the
   * `deploymentPayer` flag on GET /v1/billing/surface. Absent = every payer
   * rule unchanged (requester pays), byte-identical to pre-payer behavior.
   */
  payerAccount?: string
  /**
   * Track A (per-user allowances) — the SEED for a payer deployment's
   * `deployment_payer_settings.default_allowance_credits` row, in DISPLAY
   * UNITS. A member of the unit family: it means nothing without unitLabel +
   * unitRate, and it must divide by `unitRate` into a WHOLE NUMBER OF CREDITS
   * because the ledger is stored in Nodaro credits (R3 — no unit ever reaches
   * the ledger). Seed only: the LIVE default is the settings row, which only
   * the billing account may change (decision 3), so this value is written on
   * first insert and never again. BACKEND-ONLY (stripped from /config.js).
   */
  defaultAllowanceUnits?: number
  /**
   * Track A — the rollout gate that drives `p_enforce_allowance`. "enforce"
   * turns the allowance block inside reserve_credits on; anything else (absent
   * included) leaves it off, which is the fail-safe direction: nothing can be
   * refused. Also a member of the unit family — a deployment that cannot
   * display an allowance must not enforce one. BACKEND-ONLY (stripped from
   * /config.js): the browser learns enforcement from the `allowance` field on
   * its own balance, never from a flag.
   */
  allowances?: "off" | "enforce"
}

/**
 * The worlds a deployment offers (the shared header's tabs). `allow`, when
 * PRESENT, is exactly the worlds offered — `[]` offers none — so an allowlist
 * whose ids are all unknown offers nothing instead of everything. Absent: every
 * world is offered, subject to the node types it runs (GET
 * /v1/surface/availability). `home` is always one `allow` lets through.
 */
export interface SurfaceWorlds {
  allow?: WorldId[]
  home?: WorldId
  order?: WorldId[]
  /** Worlds still to come: a white-label header marks each "Soon", and none is offered whatever `allow` says. */
  soon?: WorldId[]
}

/**
 * The tools app's mini apps on a white-label deployment: `pages` serves their
 * pages, `menus` opens the header's apps-first menus, `pictures` gives the
 * deployment's own picture for an app or a menu tile, by key, and `examples`
 * its own before-and-after examples for an app, by app id.
 */
export interface SurfaceToolApps {
  menus: boolean
  pages: boolean
  pictures?: Record<string, string>
  /** The mini apps the deployment offers, by id. Present: exactly those may be offered (`[]`: none). Absent: every app the viewer may run. */
  apps?: string[]
  /** The deployment's own before-and-after examples for a mini app, by app id; the app's page shows them. Absent = none. */
  examples?: Record<string, SurfaceAppExample[]>
  /**
   * The deployment's own words for a mini app (any of its name, tagline, use
   * and get), by interface-language id, then app id: each replaces the
   * platform's word wherever the app is named. Absent = none. Checked at boot
   * (lib/surface-tool-app-settings.ts).
   */
  words?: Record<string, Record<string, SurfaceAppWords>>
  /** A short clip for a tile of the apps-first menus, by the keys `pictures` uses; played over the tile's picture. Absent = none. Checked at boot. */
  clips?: Record<string, string>
}

/** A deployment's own words for one mini app in one language; a word left out keeps the platform's. */
export interface SurfaceAppWords {
  name?: string
  tagline?: string
  use?: string
  get?: string
}

/**
 * One example of a deployment's own for a mini app: a picture before the app
 * ran and the picture it made. A video app's example may give its two clips
 * too, each played over its picture, and `phone` for an upright result.
 */
export interface SurfaceAppExample {
  before: string
  after: string
  /** The words the person typed, shown between the two pictures. */
  ask?: string
  title?: string
  /** One line under the title. */
  text?: string
  /** The clip the run started from (an mp4), played over `before`. */
  beforeVideo?: string
  /** The clip it made, played over `after`. */
  afterVideo?: string
  /** The result clip is upright (9:16): drawn in a phone's shape. Read only with `afterVideo`. */
  phone?: true
}

/** One welcome sample of a deployment's own: the prompt it sets, the picture it made, and how it was made. */
export interface SurfaceSample {
  prompt: string
  picture: string
  model?: string
  aspectRatio?: string
  /** Drawn in the welcome's centre card; the first sample that says so takes it. */
  center?: true
}

/** One welcome sample of the Video world: a finished clip, and what "Use this video" puts back in the prompt bar. */
export interface SurfaceVideoSample {
  title: string
  prompt: string
  /** The clip the welcome plays, and its still. */
  video: string
  picture: string
  /** The clip as made, for full screen; absent = `video`. */
  original?: string
  model?: string
  /** Seconds. */
  duration?: number
  aspectRatio?: string
  resolution?: string
  /** The pictures it was made from, in its prompt's order. */
  references?: string[]
}

/** A deployment's own welcome samples, by world. */
export interface SurfaceSamples {
  image: SurfaceSample[]
  video?: SurfaceVideoSample[]
}

export interface SurfaceProfile {
  nav: { hide: NavKey[] }
  features: { hide: FeatureKey[] }
  dashboard: { tabs: DashboardTabKey[] }
  nodes: { deny: string[]; allow: string[] }
  models: { deny: string[]; allow: string[] }
  /** `requireSignIn` absent: readers derive it (true exactly when sign-in is SSO-only). */
  auth: { methods: AuthMethod[]; ssoLabel?: string; requireSignIn?: boolean }
  siblings: { apps: SurfaceSibling[] }
  /** `favicon`: the page's icons, paths on this site; boot writes them into index.html's head (tools/build-runtime-config.mjs). */
  brand: { productName: string; description?: string; wordmark?: string; platformLinks?: boolean; legalLinks?: { terms?: string; privacy?: string; refund?: string }; contactEmail?: string; logo?: string; favicon?: string[] }
  locale: { default?: string; picker: boolean; offered?: string[] }
  outputs: { allowPublic: boolean }
  voice: { allowedGenders: string[] } // B4c — [] = all genders allowed (narrowing only)
  billing: SurfaceBilling
  catalogs?: { required: boolean; factoryPresets: boolean; images?: SurfaceCatalogImages }
  catalogPolicy?: unknown // B4 (Phase 4) — carried opaque; validated loosely, never read here
  // Read by the client apps through /config.js; absent = their default.
  worlds?: SurfaceWorlds
  /**
   * `inputLinks`: what a media input given as a link to another site does while
   * `links` is false (`surfaceInputLinksMode`). BACKEND-ONLY:
   * surface-profile-runtime-config.ts strips it from /config.js — no page reads it.
   */
  imports?: { links: boolean; inputLinks?: InputLinksMode }
  header?: SurfaceHeaderMode
  /** The tools app's mini apps on a white-label deployment. Absent = nothing of it is offered. */
  toolApps?: SurfaceToolApps
  /** The deployment's own welcome samples, by world. Absent = none. */
  samples?: SurfaceSamples
  /**
   * UI-string overrides, `product → locale → key → text`. Carried RAW and never
   * read by the server. The /config.js projection is what validates them,
   * against the key manifest each product's build emits (surface-strings.ts).
   */
  strings?: unknown
  /**
   * Who reads a failed job's provider words (`jobs.error_detail`, a run's
   * node-state `errorDetail`): see SurfaceJobs. Absent unless configured.
   * BACKEND-ONLY: surface-profile-runtime-config.ts strips it from /config.js,
   * since no page reads it (the server decides what each response carries).
   */
  jobs?: SurfaceJobs
  /**
   * MCP by path: see SurfaceMcp. Absent unless configured. BACKEND-ONLY:
   * surface-profile-runtime-config.ts strips it from /config.js — no page reads
   * it, the server states every MCP address itself.
   */
  mcp?: SurfaceMcp
  /**
   * Who may create, change, rotate the secret of and delete a developer app:
   * see SurfaceDeveloperApps. Absent unless configured. Reaches /config.js:
   * the editor hides the developer-app pages from everyone else.
   */
  developerApps?: SurfaceDeveloperApps
}

/** Who may manage developer apps (OAuth clients). */
export const DEVELOPER_APP_MANAGERS = ["owner", "admin"] as const
export type DeveloperAppManagers = (typeof DEVELOPER_APP_MANAGERS)[number]

/**
 * `developerApps.manage` (decided 2026-11-11): `"owner"` — every signed-in
 * person manages their own developer apps, today's behaviour and what an
 * absent key means; `"admin"` — only an admin of the deployment may create,
 * change, rotate the secret of or delete one, so the clients that can sign
 * people in are the ones the deployment set up. Reading one's own apps, and
 * every existing app and its tokens, keep working. The one reader is
 * `surfaceDeveloperAppManagers`, and `routes/developer-apps.ts` is where it is
 * applied.
 */
export interface SurfaceDeveloperApps {
  manage: DeveloperAppManagers
}

/**
 * `mcp` (decided 2026-11-11): serve the MCP endpoint under a path on the
 * deployment's own hosts instead of on a dedicated MCP host. `byPath: true`
 * turns it on — absent, false or unparseable is off, exactly today's
 * behaviour. `path` is where the endpoint answers (default
 * MCP_PATH_DEFAULT); it must be `/v1/mcp` or a path under it. The one reader
 * is `surfaceMcpPath`.
 */
export interface SurfaceMcp {
  byPath: boolean
  path: string
}

/** Where the MCP endpoint answers in path mode when the profile names no `mcp.path`. */
export const MCP_PATH_DEFAULT = "/v1/mcp"

/**
 * A path the MCP endpoint may take: `/v1/mcp`, or lower-case segments under
 * it — no trailing slash, no query, no dot segments — matched exactly, never
 * as a prefix. `/v1/` keeps it on the lane every edge already forwards to the
 * API (the bundled proxy answers `/mcp` itself on the app's hosts), and
 * `/v1/mcp` is a namespace no other route uses: anywhere else under `/v1/` the
 * endpoint could sit beneath a prefix the auth hook treats specially (the
 * billing-key routes, a public prefix) or shadow a route's parameter.
 */
const MCP_PATH_SHAPE = /^\/v1\/mcp(?:\/[a-z0-9][a-z0-9-]*)*$/
const MCP_PATH_MAX = 64

/** Who may read a failed job's provider words. */
export const JOB_ERROR_DETAIL_READERS = ["owner", "admin"] as const
export type JobErrorDetailReaders = (typeof JOB_ERROR_DETAIL_READERS)[number]

/**
 * `jobs.errorDetail`: who reads what the provider itself said about a failed
 * job (`error_detail` on the job reads, `errorDetail` on a run's node states and
 * the MCP job envelope, `providerReason` on diagnose_run). `"owner"` — the
 * job's owner and admins, today's behaviour and what an absent key means;
 * `"admin"` — admins only: every other reader sees the job as one the provider
 * said nothing about. The one reader is `surfaceJobErrorDetailReaders`, and
 * `lib/provider-words.ts` is the one place that applies it.
 */
export interface SurfaceJobs {
  errorDetail: JobErrorDetailReaders
}

export const SURFACE_PROFILE_DEFAULT: SurfaceProfile = {
  nav: { hide: [] },
  features: { hide: [] },
  dashboard: { tabs: [] },
  nodes: { deny: [], allow: [] },
  models: { deny: [], allow: [] },
  auth: { methods: [] },
  siblings: { apps: [] },
  brand: { productName: "Nodaro" },
  catalogs: { required: false, factoryPresets: true },
  locale: { picker: true },
  outputs: { allowPublic: true },
  voice: { allowedGenders: [] },
  billing: { costTab: "inherit", sidebarCard: "inherit", selfServe: true },
}

const NAV_KEYS = z.enum(["gallery", "explore", "pricing", "templates", "apps", "community", "integrations"])
const FEATURE_KEYS = z.enum(["copilot", "presentation"])
const TAB_KEYS = z.enum([...DASHBOARD_TAB_KEYS])
const AUTH_METHODS = z.enum(["email", "google", "sso"])

/**
 * Coerce to an array and keep ONLY known enum members — one bad entry is
 * dropped element-wise (not the whole field), so `["gallery","bogus"]` →
 * `["gallery"]`. A partial config is a first-class state (A3's degrade
 * philosophy). Non-array input degrades to []. Takes the enum's `.options`
 * value tuple directly, so the helper is decoupled from Zod's ZodEnum generic
 * (Zod 4 changed it from a value tuple to an enum-like record).
 */
const knownEnumArray = <T extends string>(values: readonly T[]) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((a) => a.filter((x): x is T => (values as readonly string[]).includes(x as string)))

/**
 * Coerce to an array of strings element-wise: keep every string, drop any
 * non-string member — one bad entry does NOT reject the whole array. Mirrors
 * knownEnumArray's degrade philosophy for the free-form deny lists (nodes /
 * models), where the members aren't a closed enum. `z.array(z.string())` failed
 * the WHOLE field on one non-string, and `.catch([])` then dropped EVERY deny
 * entry — silently un-denying everything (a privacy/gating fail-open).
 */
/**
 * `siblings.apps[].urlByHost`, leniently: only entries whose key is a bare
 * lower-case hostname (the shape `location.hostname` yields) and whose value is
 * an absolute http(s) URL survive. A bad entry drops alone; nothing usable
 * leaves the key absent, so the sibling falls back to its `url`.
 */
const HOSTNAME_KEY = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/
const siblingUrlByHost = z
  .unknown()
  .optional()
  .transform((raw): Record<string, string> | undefined => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
    const out: Record<string, string> = {}
    for (const [host, url] of Object.entries(raw)) {
      if (!HOSTNAME_KEY.test(host) || typeof url !== "string") continue
      try {
        const u = new URL(url)
        if (u.protocol === "https:" || u.protocol === "http:") out[host] = url
      } catch {
        // drop this entry only
      }
    }
    return Object.keys(out).length ? out : undefined
  })

const stringArray = () =>
  z
    .array(z.unknown())
    .catch([])
    .transform((a) => a.filter((x): x is string => typeof x === "string"))

/**
 * Lenient boolean for a PRIVACY control (outputs.allowPublic). Accept a real
 * boolean, or the strings "true"/"false"/"1"/"0" (a profile can reach us
 * stringified through the JSON/env channel). Default to `true` — and warn —
 * ONLY when the value is genuinely absent or unparseable. A present `false`
 * (boolean or string) is NEVER silently flipped to `true`: a fail-OPEN privacy
 * control is worse than a loud misconfig warning. The old `z.boolean().catch(true)`
 * had exactly that bug — a stringified `"false"` failed z.boolean(), so the whole
 * `outputs` object caught to `{ allowPublic: true }` and privacy flipped open.
 */
// `.optional()` BEFORE `.transform()` is load-bearing (Zod 4): a bare
// `z.unknown().transform(…)` makes the key REQUIRED ("expected nonoptional"),
// so an object that omits it fails as a whole and the enclosing `.catch` swaps
// in the default — silently, and taking every sibling key down with it.
const lenientFlag = (name: string, fallback: boolean, fallbackWord: string, opts: { warnOnAbsent: boolean }) =>
  z
    .unknown()
    .optional()
    .transform((v) => {
      const parsed = parseFlag(v)
      if (parsed !== undefined) return parsed
      if (v !== undefined || opts.warnOnAbsent) {
        console.warn(`[surface-profile] ${name} ${v === undefined ? "absent" : "unparseable"} — defaulting to ${fallbackWord} (${fallback})`)
      }
      return fallback
    })
const lenientPublicFlag = lenientFlag("outputs.allowPublic", true, "public", { warnOnAbsent: true })
/** Same posture for the purchase surface: a present `false` (a prepaid
 *  deployment: its users must not buy Nodaro credits with a card) is never
 *  flipped open. Absent is the mainline default and stays quiet. */
const lenientSelfServeFlag = lenientFlag("billing.selfServe", true, "self-serve on", { warnOnAbsent: false })

const BILLING_DEFAULT: SurfaceBilling = { costTab: "inherit", sidebarCard: "inherit", selfServe: true }

/**
 * `jobs`, leniently, and a SAFETY control: absent (or an object that leaves
 * `errorDetail` out) is no key, today's behaviour. Any value that is not one of
 * JOB_ERROR_DETAIL_READERS — and a `jobs` that is not an object — falls to the
 * restrictive side, `"admin"`, loudly: a typo must never hand the provider's
 * words to more readers than the deployment asked for. Degrades alone; never
 * fails the profile.
 */
const surfaceJobsSchema = z
  .unknown()
  .optional()
  .transform((raw): SurfaceJobs | undefined => {
    if (raw === undefined) return undefined
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      console.warn('[surface-profile] jobs must be an object { errorDetail } — the provider\'s words are kept for admins ("admin")')
      return { errorDetail: "admin" }
    }
    const value = (raw as Record<string, unknown>).errorDetail
    if (value === undefined) return undefined
    if ((JOB_ERROR_DETAIL_READERS as readonly unknown[]).includes(value)) return { errorDetail: value as JobErrorDetailReaders }
    console.warn(`[surface-profile] jobs.errorDetail ${JSON.stringify(value)} is not one of ${JOB_ERROR_DETAIL_READERS.join(" | ")} — using the restrictive "admin"`)
    return { errorDetail: "admin" }
  })

/**
 * `mcp`, leniently. Absent stays absent (path mode off, today's behaviour). A
 * `byPath` that is not a flag is off, warned: the endpoint then keeps the one
 * address it has always had rather than appearing somewhere unannounced. A
 * `path` that is not one MCP_PATH_SHAPE allows falls back to MCP_PATH_DEFAULT,
 * warned, so a typo leaves the endpoint at its documented address. Degrades
 * alone; never fails the profile.
 */
const surfaceMcpSchema = z
  .unknown()
  .optional()
  .transform((raw): SurfaceMcp | undefined => {
    if (raw === undefined) return undefined
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      console.warn("[surface-profile] mcp must be an object { byPath, path } — MCP stays off the path")
      return undefined
    }
    const obj = raw as Record<string, unknown>
    const flag = parseFlag(obj.byPath)
    if (flag === undefined && obj.byPath !== undefined) {
      console.warn(`[surface-profile] mcp.byPath unparseable (${JSON.stringify(obj.byPath)}) — MCP stays off the path`)
    }
    let path = MCP_PATH_DEFAULT
    if (obj.path !== undefined) {
      if (typeof obj.path === "string" && obj.path.length <= MCP_PATH_MAX && MCP_PATH_SHAPE.test(obj.path)) {
        path = obj.path
      } else {
        console.warn(
          `[surface-profile] mcp.path ${JSON.stringify(obj.path)} is not /v1/mcp or a lower-case path under it (no trailing slash, at most ${MCP_PATH_MAX} characters) — using ${MCP_PATH_DEFAULT}`,
        )
      }
    }
    return { byPath: flag === true, path }
  })

/**
 * `developerApps`, leniently, and a SAFETY control like `jobs`: absent (or an
 * object that leaves `manage` out) is no key, today's behaviour. Any value
 * that is not one of DEVELOPER_APP_MANAGERS — and a `developerApps` that is
 * not an object — falls to the restrictive side, `"admin"`, loudly: a typo
 * must never let more people mint sign-in clients than the deployment asked
 * for. Degrades alone; never fails the profile.
 */
const surfaceDeveloperAppsSchema = z
  .unknown()
  .optional()
  .transform((raw): SurfaceDeveloperApps | undefined => {
    if (raw === undefined) return undefined
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      console.warn('[surface-profile] developerApps must be an object { manage } — only admins manage developer apps ("admin")')
      return { manage: "admin" }
    }
    const value = (raw as Record<string, unknown>).manage
    if (value === undefined) return undefined
    if ((DEVELOPER_APP_MANAGERS as readonly unknown[]).includes(value)) return { manage: value as DeveloperAppManagers }
    console.warn(`[surface-profile] developerApps.manage ${JSON.stringify(value)} is not one of ${DEVELOPER_APP_MANAGERS.join(" | ")} — using the restrictive "admin"`)
    return { manage: "admin" }
  })

/**
 * The unit trio is validated HERE, as a unit, and dropped as a unit (§3.5):
 *
 *  1. Both-or-neither. A label without a rate, or a rate without a label, is
 *     the WORST state — converted numbers under "CR", or Nodaro credits under
 *     the customer's label — and neither is detectable by eye.
 *  2. `unitRate` must be a finite number > 0.
 *  3. `unitDecimals` must be an integer in [0, 4] (default 0).
 *  4. No-zero-lie: 1 credit must not round to 0 in the display unit — a rate of
 *     0.01 at 0 decimals would render a 1-credit charge as free.
 *  5. Lossless per-charge conversion (H12): `unitRate × 10^decimals` must be an
 *     integer, so converting each charge and summing equals converting the
 *     sum — routes total converted figures.
 *
 * Any violation drops the whole trio with a warning and the instance runs as
 * if no unit were configured: fail-safe for correctness (never wrong numbers),
 * fail-open for branding. The fail-LOUD half belongs to a deployment that
 * requires the unit (the hosted overlay's register() asserts it and the loader
 * turns that into exit(1)); parseSurfaceProfile never throws, by contract.
 */
function coherentBilling(raw: { costTab: "inherit" | "hidden"; sidebarCard: "inherit" | "hidden"; selfServe: boolean; publicPricing?: boolean; unitLabel?: unknown; unitLabels?: unknown; unitRate?: unknown; unitDecimals?: unknown; payerAccount?: unknown; defaultAllowanceUnits?: unknown; allowances?: unknown }): SurfaceBilling {
  const out: SurfaceBilling = { costTab: raw.costTab, sidebarCard: raw.sidebarCard, selfServe: raw.selfServe, ...(raw.publicPricing === true ? { publicPricing: true } : {}) }
  // Independent of the unit trio: a malformed payerAccount drops ALONE (the
  // unit keeps working), and vice versa. The fail-LOUD half — "configured but
  // the account doesn't resolve" — belongs to configureDeploymentPayer at
  // boot; here a non-string only degrades to "no payer", warned.
  if (raw.payerAccount !== undefined) {
    if (typeof raw.payerAccount === "string" && raw.payerAccount.trim().length > 0) {
      out.payerAccount = raw.payerAccount.trim()
    } else {
      console.warn("[surface-profile] billing.payerAccount dropped — must be a non-empty string (uuid or email)")
    }
  }
  // The allowance pair rides WITH the trio (§11): they are members of the unit
  // family, so a deployment whose unit did not survive validation cannot
  // display an allowance and must not enforce one either. Dropping them is the
  // fail-safe direction — enforcement off refuses nobody.
  const dropAllowanceFamily = (): void => {
    if (raw.defaultAllowanceUnits === undefined && raw.allowances === undefined) return
    console.warn(
      "[surface-profile] billing.defaultAllowanceUnits/allowances dropped — they are members of the unit family and need a coherent unitLabel + unitRate",
    )
  }
  // Same for the per-language words: they name the unit, so no coherent unit, no words.
  const dropUnitLabels = (): void => {
    if (raw.unitLabels === undefined) return
    console.warn("[surface-profile] billing.unitLabels dropped — it needs a coherent unitLabel + unitRate to stand beside")
  }
  const hasLabel = raw.unitLabel !== undefined
  const hasRate = raw.unitRate !== undefined
  if (!hasLabel && !hasRate && raw.unitDecimals === undefined) {
    dropAllowanceFamily()
    dropUnitLabels()
    return out
  }

  const drop = (why: string): SurfaceBilling => {
    console.warn(`[surface-profile] billing.unitLabel/unitRate/unitDecimals dropped — ${why}`)
    dropAllowanceFamily()
    dropUnitLabels()
    return out
  }
  if (hasLabel !== hasRate) return drop("unitLabel and unitRate must be set together (both or neither)")
  if (!hasLabel) return drop("unitDecimals without unitLabel + unitRate")
  if (typeof raw.unitLabel !== "string" || raw.unitLabel.trim().length === 0) return drop("unitLabel must be a non-empty string")
  const rate = raw.unitRate
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return drop("unitRate must be a finite number > 0")
  let decimals = 0
  if (raw.unitDecimals !== undefined) {
    if (typeof raw.unitDecimals !== "number" || !Number.isInteger(raw.unitDecimals) || raw.unitDecimals < 0 || raw.unitDecimals > 4) {
      return drop("unitDecimals must be an integer in [0, 4]")
    }
    decimals = raw.unitDecimals
  }
  const scale = 10 ** decimals
  if (Math.round(1 * rate * scale) / scale <= 0) return drop("1 credit would display as 0 at this rate/decimals (no-zero-lie)")
  const product = rate * scale
  if (Math.abs(product - Math.round(product)) > 1e-9) return drop("unitRate × 10^unitDecimals must be an integer (lossless per-charge conversion)")
  out.unitLabel = raw.unitLabel.trim()
  out.unitRate = rate
  if (raw.unitDecimals !== undefined) out.unitDecimals = decimals
  // Absent unless the deployment set one, so a single-label profile parses as it always has.
  const unitLabels = coherentUnitLabels(raw.unitLabels)
  if (unitLabels) out.unitLabels = unitLabels

  // The allowance pair — validated only now (the trio is coherent), and each
  // key drops ALONE: a bogus rollout gate must not take the seed down with it,
  // and vice versa. Both are absent on mainline, which is what keeps a
  // deployment with no payer byte-identical.
  if (raw.allowances !== undefined) {
    if (raw.allowances === "off" || raw.allowances === "enforce") {
      out.allowances = raw.allowances
    } else {
      console.warn('[surface-profile] billing.allowances dropped — must be "off" or "enforce" (dropped ⇒ off)')
    }
  }
  if (raw.defaultAllowanceUnits !== undefined) {
    const units = raw.defaultAllowanceUnits
    if (typeof units !== "number" || !Number.isFinite(units) || units <= 0) {
      console.warn("[surface-profile] billing.defaultAllowanceUnits dropped — must be a finite number > 0")
    } else {
      // WHOLE CREDITS (R3): the ledger is in Nodaro credits, so a seed that
      // does not divide by unitRate would be stored rounded and every figure
      // the payer sees afterwards would disagree with the profile.
      const credits = units / rate
      if (Math.abs(credits - Math.round(credits)) > 1e-9) {
        console.warn(
          `[surface-profile] billing.defaultAllowanceUnits dropped — ${units} at unitRate ${rate} is not a whole number of credits`,
        )
      } else {
        out.defaultAllowanceUnits = units
      }
    }
  }
  return out
}

/**
 * Structural schema. Each top-level field `.catch`es to its default, so an
 * absent OR malformed field degrades to the default rather than failing the
 * whole profile. The edition refinement is layered on in Task 2
 * (parseSurfaceProfile stays the single funnel).
 */
export const SurfaceProfileSchema: z.ZodType<SurfaceProfile> = z.object({
  nav: z.object({ hide: knownEnumArray(NAV_KEYS.options) }).catch({ hide: [] }),
  features: z.object({ hide: knownEnumArray(FEATURE_KEYS.options) }).catch({ hide: [] }),
  dashboard: z.object({ tabs: knownEnumArray(TAB_KEYS.options) }).catch({ tabs: [] }),
  nodes: z.object({ deny: stringArray(), allow: stringArray() }).catch({ deny: [], allow: [] }),
  models: z.object({ deny: stringArray(), allow: stringArray() }).catch({ deny: [], allow: [] }),
  auth: z
    .object({ methods: knownEnumArray(AUTH_METHODS.options), ssoLabel: z.string().optional(), requireSignIn: requireSignInSchema.optional() })
    .catch({ methods: [] }),
  siblings: z
    .object({
      apps: z
        .array(
          z
            .object({ label: z.string(), url: z.string(), urlByHost: siblingUrlByHost })
            .transform(({ urlByHost, ...s }) => (urlByHost ? { ...s, urlByHost } : s)),
        )
        .catch([]),
    })
    .catch({ apps: [] }),
  brand: z
    .object({
      productName: z.string().min(1),
      description: z.string().optional(),
      wordmark: z.string().optional(),
      platformLinks: z.boolean().optional().catch(false),
      legalLinks: brandLegalLinksSchema.optional(),
      contactEmail: brandContactEmailSchema.optional(),
      logo: brandLogoSchema.optional(),
      favicon: brandFaviconSchema.optional(),
    })
    .catch({ productName: "Nodaro" }),
  catalogs: z
    .object({ required: z.boolean().catch(true), factoryPresets: z.boolean().catch(false), images: catalogImagesSchema.optional() })
    .catch({ required: true, factoryPresets: false, images: "none" })
    .optional(),
  // `picker` may be left out beside the other locale keys (it defaults to
  // shown), so a profile that sets only `offered` or `default` keeps them.
  locale: z
    .object({ default: z.string().optional(), picker: z.boolean().catch(true), offered: localeOfferedSchema.optional() })
    .transform(noteLocaleCoherence)
    .catch({ picker: true }),
  outputs: z.object({ allowPublic: lenientPublicFlag }).catch({ allowPublic: true }),
  voice: z.object({ allowedGenders: stringArray() }).catch({ allowedGenders: [] }),
  billing: z
    .object({
      costTab: z.enum(["inherit", "hidden"]).catch("inherit"),
      sidebarCard: z.enum(["inherit", "hidden"]).catch("inherit"),
      selfServe: lenientSelfServeFlag,
      publicPricing: z.boolean().optional().catch(false),
      unitLabel: z.unknown().optional(),
      unitLabels: z.unknown().optional(),
      unitRate: z.unknown().optional(),
      unitDecimals: z.unknown().optional(),
      payerAccount: z.unknown().optional(),
      defaultAllowanceUnits: z.unknown().optional(),
      allowances: z.unknown().optional(),
    })
    .transform(coherentBilling)
    .catch(BILLING_DEFAULT),
  catalogPolicy: z.unknown().optional(),
  worlds: surfaceWorldsSchema.optional(),
  imports: surfaceImportsSchema.optional(),
  header: surfaceHeaderSchema.optional(),
  toolApps: surfaceToolAppsSchema.optional(),
  samples: surfaceSamplesSchema.optional(),
  strings: z.unknown().optional(),
  jobs: surfaceJobsSchema.optional(),
  mcp: surfaceMcpSchema.optional(),
  developerApps: surfaceDeveloperAppsSchema.optional(),
}) as z.ZodType<SurfaceProfile>

/** One-level-deep merge: each override sub-object replaces the default's, keys
 *  absent from the override keep the default. Arrays replace wholesale. */
function mergeOverDefault(override: Partial<SurfaceProfile>): SurfaceProfile {
  const d = SURFACE_PROFILE_DEFAULT
  return {
    nav: { ...d.nav, ...override.nav },
    features: { ...d.features, ...override.features },
    dashboard: { ...d.dashboard, ...override.dashboard },
    nodes: { ...d.nodes, ...override.nodes },
    models: { ...d.models, ...override.models },
    auth: { ...d.auth, ...override.auth },
    siblings: { ...d.siblings, ...override.siblings },
    brand: { ...d.brand, ...override.brand },
    locale: { ...d.locale, ...override.locale },
    outputs: { ...d.outputs, ...override.outputs },
    voice: { ...d.voice, ...override.voice },
    billing: { ...d.billing, ...override.billing },
    catalogs: { required: false, factoryPresets: true, ...d.catalogs, ...override.catalogs },
    catalogPolicy: override.catalogPolicy ?? d.catalogPolicy,
    // Absent from the default: present only when the profile set them.
    ...(override.worlds ? { worlds: override.worlds } : {}),
    ...(override.imports ? { imports: override.imports } : {}),
    ...(override.header ? { header: override.header } : {}),
    ...(override.toolApps ? { toolApps: override.toolApps } : {}),
    ...(override.samples ? { samples: override.samples } : {}),
    ...(override.strings !== undefined ? { strings: override.strings } : {}),
    ...(override.jobs ? { jobs: override.jobs } : {}),
    ...(override.mcp ? { mcp: override.mcp } : {}),
    ...(override.developerApps ? { developerApps: override.developerApps } : {}),
  }
}

/**
 * Resolve the raw env value (inline JSON, or "@path" to a JSON file) into a
 * validated profile. Never throws: any parse/validation failure logs and
 * returns the stock default.
 */
export function parseSurfaceProfile(raw: string | undefined): SurfaceProfile {
  const read = readRawSurfaceProfile(raw)
  if (read === undefined) return SURFACE_PROFILE_DEFAULT
  if (!read.ok) {
    if (read.unreadableFile !== undefined) console.warn(`[surface-profile] could not read ${read.unreadableFile} — using stock default:`, read.detail)
    else console.warn("[surface-profile] NODARO_SURFACE_PROFILE is not valid JSON — using stock default:", read.detail)
    return SURFACE_PROFILE_DEFAULT
  }
  const parsed = SurfaceProfileSchema.safeParse(read.value)
  if (!parsed.success) {
    console.warn("[surface-profile] NODARO_SURFACE_PROFILE failed validation — using stock default:", parsed.error.message)
    return SURFACE_PROFILE_DEFAULT
  }
  return mergeOverDefault(parsed.data as Partial<SurfaceProfile>)
}

/**
 * d2 gate (RESOLVED — spec §9 d2, Branch B): the deployment surface profile is a
 * business-tier / white-label capability. Community ignores NODARO_SURFACE_PROFILE
 * entirely and always serves the stock default. Uses the edition helpers, never a
 * raw config.EDITION check.
 */
export function surfaceGateOpen(): boolean {
  return isBusiness() || isCloud()
}

/**
 * True when the deployment restricts sign-in to SSO ONLY — auth.methods is
 * non-empty and every entry is "sso". Drives the server-authoritative SSO gate
 * (middleware/auth.ts, SAI-5 / H6): on such a deployment, every JWT-authenticated
 * account must have been provisioned through the SSO path. Inert by default
 * (auth.methods defaults [] → false → gate off, mainline unaffected); also false
 * when a deployment allows mixed auth (e.g. ["email","sso"]), since a
 * password/OAuth account is legitimate there.
 */
export function surfaceSsoOnly(): boolean {
  return isSsoOnly(runtimeSurfaceProfile().auth.methods)
}

/**
 * Whether this deployment lets work be public at all (`outputs.allowPublic`).
 * The one reader of the switch, on both of its sides:
 *  - WRITE: the media workers make every output private while it is off
 *    (workers/output-visibility.ts);
 *  - READ: every listing of other people's public work answers as if there
 *    were none — the public view of GET /v1/gallery, the community listings,
 *    and the MCP public scopes of `browse_gallery` and `list_jobs`. A row
 *    marked public before the switch was set, or carried over in a copied
 *    database, is out of the write rule's reach; the read rule keeps it from
 *    being listed.
 * Inert by default: the switch defaults on, and a person's own work is never
 * "public" to themselves, so their own views are untouched.
 *
 * The READ side covers every read that hands one person's work to someone
 * else: the listings above, the shared-by-link reads (a workflow shared with
 * `settings.studio.shared`, its editable copy, a public Cine shot), the
 * marketplace browses of apps, components and templates (and a template's
 * page and clone), and the reads of another person's job by its id
 * (`lib/public-job-read.ts`). `lib/__tests__/public-outputs-reads-totality.test.ts`
 * classifies every public route and every cross-user read, so a new one
 * cannot be added without saying what it does here.
 *
 * The unset case returns before the profile is read, as `surfaceAllowsLinkImports`
 * does: every install without a profile answers here, on hot public reads, and a
 * route suite that mocks the config module partially cannot break on this gate.
 */
export function surfaceAllowsPublicOutputs(): boolean {
  if (!process.env.NODARO_SURFACE_PROFILE?.trim()) return true
  return runtimeSurfaceProfile().outputs.allowPublic
}

/**
 * Whether this deployment lets media be imported from a link to another site
 * (`imports.links`). The one reader of the key on the server; the client apps
 * read it through /config.js (their `surfaceLinkImportsAllowed()`). Absent, or
 * no profile at all, means allowed: exactly today's behaviour. `false` means
 * refused, and `lib/link-imports.ts` decides what that refuses.
 *
 * The unset case returns before the profile is read: it is what every install
 * without a profile answers, and an env read has no mock surface, so a route
 * suite that mocks the config module partially cannot break on this gate.
 */
export function surfaceAllowsLinkImports(): boolean {
  if (!process.env.NODARO_SURFACE_PROFILE?.trim()) return true
  return runtimeSurfaceProfile().imports?.links !== false
}

/**
 * What this deployment does with a media INPUT given as a link to another site
 * (`imports.inputLinks`, decided 2026-11-16): `"allow"` (absent, no profile, or
 * link imports on — exactly today's behaviour), `"report"` or `"refuse"`. Only
 * a deployment that turned link imports off (`imports.links: false`) can
 * answer anything but `"allow"`. The one reader of the key; `lib/input-links.ts`
 * decides what each answer does.
 *
 * The unset case returns before the profile is read, as `surfaceAllowsLinkImports`
 * does: every request on every install asks it, and a route suite that mocks the
 * config module partially cannot break on it.
 */
export function surfaceInputLinksMode(): InputLinksMode {
  if (!process.env.NODARO_SURFACE_PROFILE?.trim()) return "allow"
  const imports = runtimeSurfaceProfile().imports
  if (imports?.links !== false) return "allow"
  return imports.inputLinks ?? "allow"
}

/**
 * Which pictures this deployment shows on picker options (`catalogs.images`):
 * `"default"` (the platform's — absent, or no profile at all, which is exactly
 * today's behaviour), `"none"`, or `"own"` (the deployment's own, which has no
 * registry yet and so shows none). The one reader of the key on the server;
 * `lib/picker-images.ts` is its one caller (picker-images-totality.test.ts).
 * The client apps read it through /config.js (`surfaceCatalogImages()`).
 *
 * The unset case returns before the profile is read, as `surfaceAllowsLinkImports`
 * does: every install without a profile answers here, on every catalog read,
 * and a route suite that mocks the config module partially cannot break on it.
 */
export function surfaceCatalogImages(): SurfaceCatalogImages {
  if (!process.env.NODARO_SURFACE_PROFILE?.trim()) return "default"
  return runtimeSurfaceProfile().catalogs?.images ?? "default"
}

/**
 * Who reads a failed job's provider words on this deployment (`jobs.errorDetail`):
 * `"owner"` (the job's owner and admins — absent, or no profile at all, which is
 * exactly today's behaviour) or `"admin"` (admins only). The one reader of the
 * key; `lib/provider-words.ts` is its one caller (provider-words-totality.test.ts).
 *
 * The unset case returns before the profile is read, as `surfaceAllowsLinkImports`
 * does: every install without a profile answers here, on every job read, and a
 * route suite that mocks the config module partially cannot break on it.
 */
export function surfaceJobErrorDetailReaders(): JobErrorDetailReaders {
  if (!process.env.NODARO_SURFACE_PROFILE?.trim()) return "owner"
  return runtimeSurfaceProfile().jobs?.errorDetail ?? "owner"
}

/**
 * Where this deployment asks to serve its MCP endpoint by path (`mcp.byPath`),
 * or null when it does not — absent, `byPath` not true, or no profile at all,
 * which is exactly today's behaviour: one dedicated MCP address
 * (`MCP_PUBLIC_URL`). The one reader of the key. Whether the endpoint is
 * actually served there is `mcpServedPath` (lib/mcp-lane-addresses.ts), which
 * every route and address reads.
 *
 * The unset case returns before the profile is read, as `surfaceAllowsLinkImports`
 * does: the auth hook asks on every request, and a route suite that mocks the
 * config module partially cannot break on it.
 */
export function surfaceMcpPath(): string | null {
  if (!process.env.NODARO_SURFACE_PROFILE?.trim()) return null
  const mcp = runtimeSurfaceProfile().mcp
  return mcp?.byPath === true ? mcp.path : null
}

/**
 * Who may manage developer apps on this deployment (`developerApps.manage`):
 * `"owner"` (each person their own — absent, or no profile at all, which is
 * exactly today's behaviour) or `"admin"` (admins only). The one reader of the
 * key; `routes/developer-apps.ts` is its one caller.
 *
 * The unset case returns before the profile is read, as `surfaceAllowsLinkImports`
 * does, so a route suite that mocks the config module partially cannot break on it.
 */
export function surfaceDeveloperAppManagers(): DeveloperAppManagers {
  if (!process.env.NODARO_SURFACE_PROFILE?.trim()) return "owner"
  return runtimeSurfaceProfile().developerApps?.manage ?? "owner"
}

/**
 * Whether this deployment lists published apps to people who are not their
 * owner (decided 2026-11-11): false where the profile hides the `apps`
 * navigation entry (`nav.hide` names "apps"). The marketplace browse
 * (`GET /v1/apps/browse`, except a components-only browse) and MCP
 * `list_apps` in its public scope then list nothing — the listing follows the
 * hidden page. A person's own apps (`/v1/apps/mine`, `list_apps` scope
 * "mine"), components, and every read of one app by its link stay as they are.
 *
 * The unset case returns before the profile is read, as `surfaceAllowsLinkImports`
 * does: the browse is a hot public read, and a route suite that mocks the
 * config module partially cannot break on it.
 */
export function surfaceListsPublishedApps(): boolean {
  if (!process.env.NODARO_SURFACE_PROFILE?.trim()) return true
  return !runtimeSurfaceProfile().nav.hide.includes("apps")
}

/**
 * Fail-closed guard (SAI-4 / H8). True when a deployment CONFIGURED a surface
 * profile (NODARO_SURFACE_PROFILE set) on an edition that honors it
 * (surfaceGateOpen) but the profile did NOT load — detected because
 * parseSurfaceProfile returns the SURFACE_PROFILE_DEFAULT object BY IDENTITY on
 * every failure path (unreadable @file, invalid JSON, failed validation), while
 * a successful parse always returns a fresh object (mergeOverDefault), even when
 * its values happen to match the defaults. So `runtimeSurfaceProfile() ===
 * SURFACE_PROFILE_DEFAULT` with the env set and the gate open is an un-fakeable
 * "the profile I asked for did not load" signal.
 *
 * app.ts turns a true here into exit(1): booting a NARROWING deployment
 * mainline-open (email login, Nodaro brand, un-denied nodes/models, unrestricted
 * voice genders, the public gallery) is a security failure — a partial config
 * must fail closed, not serve everything with a lone console.warn.
 */
export function surfaceProfileFailedToLoad(): boolean {
  return (
    Boolean(process.env.NODARO_SURFACE_PROFILE?.trim()) &&
    surfaceGateOpen() &&
    runtimeSurfaceProfile() === SURFACE_PROFILE_DEFAULT
  )
}

/**
 * Narrows-never-widens refinement: strip anything the profile tries to turn ON
 * that the edition (or the profile itself) does not actually support. Only
 * additive vectors need checking — subtractive fields (nav.hide, *.deny,
 * dashboard.tabs whitelist) can only remove and are left as-is. Today the one
 * widen vector is auth: "sso" without a configured ssoLabel is not serveable.
 */
export function refineSurfaceEdition(p: SurfaceProfile): SurfaceProfile {
  const methods = p.auth.methods.filter((m) => (m === "sso" ? Boolean(p.auth.ssoLabel) : true))
  return methods.length === p.auth.methods.length ? p : { ...p, auth: { ...p.auth, methods } }
}

let cached: SurfaceProfile | undefined

/** Test hook: clear the memoized profile between cases (used by Tasks 8–10). */
export function __resetSurfaceProfileCacheForTests(): void {
  cached = undefined
}

/**
 * The single backend read of the resolved, refined profile (memoized).
 *
 * Reads NODARO_SURFACE_PROFILE fresh from process.env rather than from the
 * `config` snapshot: `config` parses process.env once at import, so a memoized
 * getter that read `config.NODARO_SURFACE_PROFILE` could never be re-driven by a
 * test that sets the env then resets the cache. Production behaviour is identical
 * (env is fixed at boot); tests gain a real seam.
 */
export function runtimeSurfaceProfile(): SurfaceProfile {
  if (cached) return cached
  cached = surfaceGateOpen()
    ? refineSurfaceEdition(parseSurfaceProfile(process.env.NODARO_SURFACE_PROFILE))
    : SURFACE_PROFILE_DEFAULT
  return cached
}
