import type { RuntimeSurfaceStrings, SurfaceAppExample, SurfaceCatalogImages, SurfaceHeaderMode, SurfaceToolAppWords, WorldId } from "@nodaro/shared/runtime-config"

/**
 * Frontend mirror of backend/src/lib/surface-profile.ts. Two copies + a drift
 * test (surface-profile-drift.test.ts), same rationale as cloud-only-nodes.ts.
 * The browser reads the already-validated profile from /config.js — no Zod
 * here; the backend is the authority. Products outside this repo read the same
 * projection through @nodaro/shared/runtime-config, which also owns the world
 * ids and the rules every reader shares.
 */
export type NavKey = "gallery" | "explore" | "pricing" | "templates" | "apps" | "community" | "integrations"
/** Mirror of the backend's FeatureKey — whole features a deployment switches
 *  off. `presentation` hides the canvas Present TAB only; already-minted
 *  /present links and the app runner keep working. */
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
  /** Per-studio-host override of `url`, keyed by bare lower-case hostname
   *  (backend twin validates it). Resolved by lib/sibling-origin.ts. */
  urlByHost?: Record<string, string>
}

/** B2b — the billing display surface (Phase B); see the backend twin. */
export interface SurfaceBilling {
  costTab: "inherit" | "hidden"
  sidebarCard: "inherit" | "hidden"
  unitLabel?: string
  /** The unit's word per interface language, beside `unitLabel` (`lib/credit-units.ts` picks the viewer's). */
  unitLabels?: Record<string, string>
  unitRate?: number
  unitDecimals?: number
  selfServe: boolean
  /** The pricing page opens signed out, where everything else requires sign-in. */
  publicPricing?: boolean
}

/** See the backend twin: `allow`, when PRESENT, is exactly the worlds offered (`[]` offers none). */
export interface SurfaceWorlds {
  allow?: WorldId[]
  home?: WorldId
  order?: WorldId[]
  /** Worlds still to come: marked "Soon" in a white-label header, never offered. */
  soon?: WorldId[]
}

export interface SurfaceProfile {
  nav: { hide: NavKey[] }
  features: { hide: FeatureKey[] }
  dashboard: { tabs: DashboardTabKey[] }
  nodes: { deny: string[]; allow: string[] }
  models: { deny: string[]; allow: string[] }
  /** `requireSignIn` absent: derived (true exactly when sign-in is SSO-only). */
  auth: { methods: AuthMethod[]; ssoLabel?: string; requireSignIn?: boolean }
  siblings: { apps: SurfaceSibling[] }
  /** `favicon`: the page's icons; the container writes them into index.html at boot, nothing here reads them. */
  brand: { productName: string; description?: string; wordmark?: string; platformLinks?: boolean; legalLinks?: { terms?: string; privacy?: string; refund?: string }; contactEmail?: string; logo?: string; favicon?: string[] }
  locale: { default?: string; picker: boolean; offered?: string[] }
  outputs: { allowPublic: boolean }
  voice: { allowedGenders: string[] } // B4c — [] = all genders allowed (narrowing only)
  billing: SurfaceBilling
  catalogs?: { required: boolean; factoryPresets: boolean; images?: SurfaceCatalogImages }
  catalogPolicy?: unknown
  // Absent unless the deployment set them; the selectors apply the defaults.
  worlds?: SurfaceWorlds
  imports?: { links: boolean }
  header?: SurfaceHeaderMode
  /** The tools app's mini apps on a white-label deployment; see the backend twin. Absent = nothing of it is offered. */
  toolApps?: {
    menus: boolean
    pages: boolean
    pictures?: Record<string, string>
    apps?: string[]
    /** The deployment's own before-and-after examples for a mini app, by app id (clips included); the contract's own type. The tools app's pages show them; nothing here reads them. */
    examples?: Record<string, SurfaceAppExample[]>
    /** The deployment's own words for a mini app, by language, then app id; the header's apps-first menus say them (`white-label.ts`). */
    words?: SurfaceToolAppWords
    /** A short clip for a tile of the header's apps-first menus, by the keys `pictures` uses; the header plays it over the tile's picture. */
    clips?: Record<string, string>
  }
  /** The deployment's own welcome samples, by world; see the backend twin. Absent = none. */
  samples?: {
    image: { prompt: string; picture: string; model?: string; aspectRatio?: string; center?: true }[]
    video?: { title: string; prompt: string; video: string; picture: string; original?: string; model?: string; duration?: number; aspectRatio?: string; resolution?: string; references?: string[] }[]
  }
  /** UI-string overrides, validated by the backend; `lib/i18n` lays them over the dictionaries (see `localeText`). */
  strings?: RuntimeSurfaceStrings
  /** Who manages developer apps; see the backend twin. `"admin"`: the developer-app pages are offered to admins only. */
  developerApps?: SurfaceDeveloperApps
}

/** Mirror of the backend's SurfaceDeveloperApps (decided 2026-11-11). */
export interface SurfaceDeveloperApps {
  manage: "owner" | "admin"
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

function runtimeSurface(): Partial<SurfaceProfile> {
  return (typeof window !== "undefined" && window.__NODARO_RUNTIME__?.surface) || {}
}

/** The resolved profile the browser renders: window surface merged over the default. */
export function runtimeSurfaceProfile(): SurfaceProfile {
  const o = runtimeSurface()
  const d = SURFACE_PROFILE_DEFAULT
  return {
    nav: { ...d.nav, ...o.nav },
    features: { ...d.features, ...o.features },
    dashboard: { ...d.dashboard, ...o.dashboard },
    nodes: { ...d.nodes, ...o.nodes },
    models: { ...d.models, ...o.models },
    auth: { ...d.auth, ...o.auth },
    siblings: { ...d.siblings, ...o.siblings },
    brand: { ...d.brand, ...o.brand },
    locale: { ...d.locale, ...o.locale },
    outputs: { ...d.outputs, ...o.outputs },
    voice: { ...d.voice, ...o.voice },
    billing: { ...d.billing, ...o.billing },
    catalogs: { required: false, factoryPresets: true, ...d.catalogs, ...o.catalogs },
    catalogPolicy: o.catalogPolicy ?? d.catalogPolicy,
    ...(o.worlds ? { worlds: o.worlds } : {}),
    ...(o.imports ? { imports: o.imports } : {}),
    ...(o.header ? { header: o.header } : {}),
    ...(o.toolApps ? { toolApps: o.toolApps } : {}),
    ...(o.samples ? { samples: o.samples } : {}),
    ...(o.strings ? { strings: o.strings } : {}),
    ...(o.developerApps ? { developerApps: o.developerApps } : {}),
  }
}

/**
 * The raw brand product name a deployment ACTUALLY configured, or undefined
 * when none is set — the exact presence check the pre-paint script in
 * index.html uses (`s.brand && s.brand.productName`). Distinct from the merged
 * profile's `brand.productName`, which defaults to "Nodaro": a guard that must
 * leave the static <title>/<meta> byte-identical on a default (non-surface)
 * deployment reads this, never the defaulting surfaceBrandName(). Keep this
 * guard in lockstep with index.html's inline script.
 */
export function runtimeConfiguredBrandName(): string | undefined {
  return runtimeSurface().brand?.productName || undefined
}
