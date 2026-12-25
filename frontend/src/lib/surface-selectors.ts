import {
  SURFACE_CATALOG_IMAGES,
  surfaceRequiresSignIn,
  worldAllowed,
  type SurfaceCatalogImages,
  type SurfaceHeaderMode,
  type WorldId,
} from "@nodaro/shared/runtime-config"
import {
  runtimeSurfaceProfile,
  runtimeConfiguredBrandName,
  type NavKey,
  type FeatureKey,
  type DashboardTabKey,
  type AuthMethod,
  type SurfaceSibling,
} from "./surface-profile"

/**
 * Pure narrowing selectors — the funnel every UI surface reads a deployment
 * override through. Narrowing by construction: an empty profile array means
 * "inherit the code default"; a non-empty one narrows to exactly that set. A
 * selector can only hide/deny/whitelist relative to what the code renders.
 */

/**
 * True when the deployment switched this whole feature off. Narrowing only:
 * an empty `features.hide` inherits whatever the code renders.
 */
export function surfaceFeatureHidden(key: FeatureKey): boolean {
  return runtimeSurfaceProfile().features.hide.includes(key)
}

export function surfaceNavHidden(key: NavKey): boolean {
  return runtimeSurfaceProfile().nav.hide.includes(key)
}

/**
 * True when only an admin of this deployment manages developer apps
 * (`developerApps.manage: "admin"`, decided 2026-11-11): the developer-app
 * pages are then offered to admins only. The server refuses everyone else's
 * create / change / rotate / delete either way; this only keeps the pages from
 * offering what would be refused.
 */
export function surfaceDeveloperAppsAdminOnly(): boolean {
  return runtimeSurfaceProfile().developerApps?.manage === "admin"
}

export function surfaceTabs<T extends DashboardTabKey>(codeDefault: readonly T[]): readonly T[] {
  const tabs = runtimeSurfaceProfile().dashboard.tabs
  if (!tabs.length) return codeDefault
  // Whitelist ∩ code default, kept in the profile's order.
  return tabs.filter((k): k is T => (codeDefault as readonly DashboardTabKey[]).includes(k))
}

export function surfaceSiblings(codeDefault: readonly SurfaceSibling[]): readonly SurfaceSibling[] {
  const s = runtimeSurfaceProfile().siblings.apps
  return s.length ? s : codeDefault
}

/** Platform-owned marketing, legal, docs and release links; deployments may hide them. */
export function surfacePlatformLinks(): boolean {
  return runtimeSurfaceProfile().brand.platformLinks !== false
}

export interface SurfaceLegalLink {
  readonly page: "terms" | "privacy" | "refund"
  readonly href: string
}

const LEGAL_PAGES = ["terms", "privacy", "refund"] as const

/**
 * The legal pages this deployment links: its own where `brand.legalLinks` names
 * any (one it leaves out is not linked, never the platform's in its place), else
 * the platform's.
 */
export function surfaceLegalLinks(): readonly SurfaceLegalLink[] {
  const own = runtimeSurfaceProfile().brand.legalLinks
  if (!own) return LEGAL_PAGES.map((page) => ({ page, href: `https://nodaro.ai/${page}` }))
  return LEGAL_PAGES.flatMap((page) => (own[page] ? [{ page, href: own[page] }] : []))
}

/** The address the pricing page tells people to write to, where the deployment names one. */
export function surfaceContactEmail(): string | undefined {
  return runtimeSurfaceProfile().brand.contactEmail
}

/** Whether a visitor who is not signed in may open the pricing page (`billing.publicPricing`), where the deployment sells at all. */
export function surfacePublicPricing(): boolean {
  const { selfServe, publicPricing } = runtimeSurfaceProfile().billing
  return selfServe && publicPricing === true && !surfaceNavHidden("pricing")
}

/** Whether the deployment names legal pages of its own. */
export function surfaceOwnLegalLinks(): boolean {
  return runtimeSurfaceProfile().brand.legalLinks !== undefined
}

/** All entry points to the workflow template gallery share this gate. */
export function surfaceTemplatesVisible(): boolean {
  return !surfaceNavHidden("templates") && surfaceTabs(["templates"]).length > 0
}

export function surfaceBrandName(): string {
  return runtimeSurfaceProfile().brand.productName
}

/**
 * The brand product name ONLY when a deployment actually configured one (raw
 * presence), else undefined — unlike surfaceBrandName(), which defaults to
 * "Nodaro". Mirrors the pre-paint guard in index.html so chrome that overrides
 * the document title/meta leaves the static values untouched on a default
 * deployment (byte-identical when the surface env is unset).
 */
export function surfaceConfiguredBrandName(): string | undefined {
  return runtimeConfiguredBrandName()
}

export function surfaceBrandDescription(): string | undefined {
  return runtimeSurfaceProfile().brand.description
}

/**
 * Short lockup text rendered BESIDE the deployment's own logo mark (the
 * swapped /logo-*.svg files) in the full brand lockup — e.g. productName
 * "Acme Studio" with wordmark "Studio". Only meaningful when the deployment
 * ships its own logo files; without it a custom brand stays a text-only
 * lockup (mainline behavior). undefined = not configured.
 */
export function surfaceBrandWordmark(): string | undefined {
  const w = runtimeSurfaceProfile().brand.wordmark?.trim()
  return w || undefined
}

export function surfaceAuthMethods(codeDefault: readonly AuthMethod[]): readonly AuthMethod[] {
  const m = runtimeSurfaceProfile().auth.methods
  if (!m.length) return codeDefault
  // Narrow to methods the code actually offers (N3: no "sso" widen exception —
  // a method the code doesn't render can never be surfaced; when SSO ships, the
  // login page adds it to its own code default). S4: an EMPTY intersection would
  // strand the login page with zero auth methods, so fall back to the code
  // default (mirrors effectiveWorkspaceTab's tabs fallback in projects/page.tsx).
  const narrowed = m.filter((x) => codeDefault.includes(x))
  return narrowed.length ? narrowed : codeDefault
}

export function surfaceAuthSsoLabel(): string | undefined {
  return runtimeSurfaceProfile().auth.ssoLabel
}

export function surfaceOutputsAllowPublic(): boolean {
  return runtimeSurfaceProfile().outputs.allowPublic
}

export function surfaceLocaleDefault(): string | undefined {
  return runtimeSurfaceProfile().locale.default
}

export function surfaceLocalePicker(): boolean {
  return runtimeSurfaceProfile().locale.picker
}

// ── B2b — billing display surface (Phase B) ──────────────────────────────────
//
// The browser reads the profile the BACKEND resolved (/config.js is written from
// print-surface-profile — one parser), so a unit that reaches these selectors
// has already passed coherentBilling: both-or-neither, finite > 0, decimals in
// [0, 4], no-zero-lie, lossless. Defaults are the mainline literals ("CR", 1, 0)
// so an unconfigured deployment renders byte-identically.

/** The label a CLIENT-computed credit figure is rendered with. "CR" when no
 *  unit is configured. Figures that arrive from the billing seam carry their
 *  own unit (cost-summary `unit`, account `unit`) — render those with THAT.
 *  This is the deployment's single label; a screen reads the viewer's word
 *  through `creditUnitLabel` (lib/credit-units.ts). */
export function surfaceCreditUnitLabel(): string {
  return runtimeSurfaceProfile().billing.unitLabel ?? "CR"
}

/**
 * The unit's word per interface language (`billing.unitLabels`), or undefined.
 * The viewer's word is picked in `lib/credit-units.ts`: this module must not
 * read the locale store, which imports it and reads a default from it at load.
 */
export function surfaceCreditUnitLabels(): Readonly<Record<string, string>> | undefined {
  return runtimeSurfaceProfile().billing.unitLabels
}

/** Display units per 1 Nodaro credit; 1 when no unit is configured. */
export function surfaceCreditUnitRate(): number {
  return runtimeSurfaceProfile().billing.unitRate ?? 1
}

export function surfaceCreditUnitDecimals(): number {
  return runtimeSurfaceProfile().billing.unitDecimals ?? 0
}

/**
 * Convert a CLIENT-computed Nodaro-credit figure (NODE_CREDIT_COSTS, the run
 * estimate, a balance from /v1/user/credits) to the display unit, rounding
 * ONCE, here — never before summing (H12). Identity when no unit is
 * configured. `null`/`undefined` stay `null`: an authority's "could not say"
 * must never become a number (§5.2 rule 1); a site whose `undefined` means
 * "no estimate yet" decides that BEFORE calling this.
 */
export function surfaceCreditsToUnits(credits: number | null | undefined): number | null {
  if (credits == null || !Number.isFinite(credits)) return null
  const b = runtimeSurfaceProfile().billing
  if (b.unitRate === undefined) return credits
  const out = credits * b.unitRate
  if (!Number.isFinite(out)) return null
  const f = 10 ** (b.unitDecimals ?? 0)
  return Math.round(out * f) / f
}

/** false ⇒ no self-serve purchase: /pricing, /billing, buy-packs and every
 *  "buy credits" CTA are withheld (a prepaid instance's users must not be able
 *  to buy the platform's credits with a card). */
export function surfaceBillingSelfServe(): boolean {
  return runtimeSurfaceProfile().billing.selfServe
}

/** true ⇒ the canvas Cost tab is not mounted, whatever the billing surface says. */
export function surfaceCostTabHidden(): boolean {
  return runtimeSurfaceProfile().billing.costTab === "hidden"
}

/** true ⇒ the sidebar credit card is not rendered (a prepaid instance that
 *  points users at /usage instead of the always-on readout). */
export function surfaceSidebarCreditCardHidden(): boolean {
  return runtimeSurfaceProfile().billing.sidebarCard === "hidden"
}

// ── Track A — the deployment's BILLING ACCOUNT (spec §9.3) ───────────────────

/**
 * How far the "is this viewer the billing account?" question has got.
 *
 * `"pending"` while the billing surface (or the probe request) is in flight;
 * `"payer"` only when the server answered 200 to a route that exists solely
 * behind `requireDeploymentPayer`; `"not-payer"` for every settled negative —
 * 401, 403, 404, or a network failure alike.
 */
export type DeploymentPayerProbe = "pending" | "payer" | "not-payer"

/**
 * Is the CURRENT VIEWER the account that pays for this whole deployment?
 *
 * Two independent facts, and both are load-bearing:
 *
 *  - `deploymentPayer` — does this deployment HAVE a payer at all. Deployment
 *    grain, cacheable, and false on mainline, where the `/v1/deployment-billing`
 *    routes are not even registered.
 *  - `probe` — did the SERVER let this viewer through one of those routes. The
 *    payer's uuid is redacted from `/config.js` on purpose (it is
 *    operator-owned config the customer must not read or write), so there is no
 *    client-side identity to compare against: the only honest source is the
 *    guard's own answer.
 *
 * Fail-closed by construction — the flag is true for exactly one combination,
 * so a pending probe, a refused one, or a deployment with no payer all render
 * the nav entry and the page's contents absent. It gates VISIBILITY only; the
 * authority is `requireDeploymentPayer` on every one of those routes, and a
 * viewer who forced this true client-side would still be refused by the server.
 */
export function isDeploymentPayer(
  deploymentPayer: boolean | undefined,
  probe: DeploymentPayerProbe,
): boolean {
  return deploymentPayer === true && probe === "payer"
}

/**
 * May this deployment promise a person free credits of their own?
 *
 * Not where it sells nothing (`billing.selfServe: false`), and not where one
 * account pays for everything (a deployment payer): such a deployment has no
 * free credits to give (decided 2026-11-08), and the server refuses signup
 * grants under a payer (`signupGrantsApply`). Every surface that makes the
 * promise goes through here or through `PersonalFreeCreditsOnly`; the guard
 * (`__tests__/personal-free-credits-guard.test.ts`) fails one that does not.
 *
 * The two facts arrive separately. `selfServe` is in /config.js, so it is known
 * on the first paint. `deploymentPayer` is learned from `GET /v1/billing/surface`
 * (the payer's identity never reaches /config.js) and reads undefined until that
 * answers: this fails open, like `InsufficientCreditsModal`, so Nodaro's first
 * paint is unchanged. The cost: a payer deployment that leaves self-serve on
 * shows the promise for the length of that one request.
 */
export function personalFreeCreditsShown(deploymentPayer: boolean | undefined): boolean {
  return surfaceBillingSelfServe() && deploymentPayer !== true
}


/** Curated installs never expose bundled catalogs while fetching their reviewed set. */
export function surfaceCatalogsRequired(): boolean {
  return runtimeSurfaceProfile().catalogs?.required === true
}

export function surfaceFactoryPresets(): boolean {
  return runtimeSurfaceProfile().catalogs?.factoryPresets !== false
}


export function surfaceVoiceGenderAllowed(gender: string | undefined): boolean {
  const allowed = runtimeSurfaceProfile().voice.allowedGenders
  return allowed.length === 0 || allowed.some((g) => g.toLowerCase() === gender?.toLowerCase())
}

// ── The keys the client apps read through /config.js ─────────────────────────
//
// Absent unless the deployment set them, and each default below is what the
// platform does today, so an unconfigured deployment reads its current
// behaviour. The rules every reader shares (sign-in, worlds) come from
// @nodaro/shared/runtime-config, the contract those apps read too.

/** No guest visits: an explicit `auth.requireSignIn`, else true exactly when sign-in is SSO-only. */
export function surfaceRequireSignIn(): boolean {
  return surfaceRequiresSignIn(runtimeSurfaceProfile().auth)
}

/** Whether media may be imported from a link to another site. */
export function surfaceLinkImportsAllowed(): boolean {
  return runtimeSurfaceProfile().imports?.links !== false
}

/**
 * Pictures on picker options: the platform's, none, or the deployment's own.
 * A value this build does not know reads as "none": a reader older than its
 * platform must not show more. Read once, by look-previews-bootstrap.ts.
 */
export function surfaceCatalogImages(): SurfaceCatalogImages {
  const images: unknown = runtimeSurfaceProfile().catalogs?.images
  if (images === undefined) return "default"
  return (SURFACE_CATALOG_IMAGES as readonly unknown[]).includes(images) ? (images as SurfaceCatalogImages) : "none"
}

/** The languages a visitor may pick from; undefined = every language the product ships. */
export function surfaceLocaleOffered(): readonly string[] | undefined {
  return runtimeSurfaceProfile().locale.offered
}

export function surfaceHeaderMode(): SurfaceHeaderMode {
  return runtimeSurfaceProfile().header ?? "default"
}

/** The worlds the deployment will open later (`worlds.soon`): drawn as "Soon", never offered. */
export function surfaceSoonWorlds(): readonly WorldId[] {
  return runtimeSurfaceProfile().worlds?.soon ?? []
}

/** The tools app's mini apps on a white-label deployment (`toolApps`); undefined where the deployment set none. */
export function surfaceToolApps():
  | {
      readonly menus: boolean
      readonly pages: boolean
      readonly pictures?: Readonly<Record<string, string>>
      readonly apps?: readonly string[]
      readonly words?: unknown
      readonly clips?: unknown
    }
  | undefined {
  return runtimeSurfaceProfile().toolApps
}

/** The deployment's own logo (a same-site path or an https URL), or undefined for the product's. */
export function surfaceBrandLogo(): string | undefined {
  return runtimeSurfaceProfile().brand.logo
}

/** Whether the profile lets this world through. Its node types are the server's call (GET /v1/surface/availability). */
export function surfaceWorldAllowed(id: WorldId): boolean {
  return worldAllowed(runtimeSurfaceProfile().worlds, id)
}
