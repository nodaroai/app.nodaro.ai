import { isWorldId, type SurfaceWorlds, type WorldId } from "./worlds.js"
import { isToolAppId } from "./tool-app-id.js"
import { toolAppClipsOf, toolAppWordsOf, type SurfaceToolAppWords } from "./tool-app-words.js"

/**
 * The deployment runtime config — the object a Nodaro platform container
 * writes to `/config.js` at boot as `window.__NODARO_RUNTIME__`, and that every
 * product served from the same site reads before its app starts. One published
 * build then serves any deployment without a rebuild.
 *
 * This module is the contract between that writer and its readers: the key
 * names, their shapes, and a lenient parser. Structural vocabulary only: no
 * content, no prices, nothing about any one deployment. The platform's own
 * schema stays the authority on what a deployment may set. What reaches the
 * page has already been validated there and stripped of every server-only
 * value; this parser only refuses to hand a reader a value of the wrong type.
 */

// The products whose UI strings a deployment may override, and the key manifest each one's build emits.
export {
  UI_STRING_PRODUCTS,
  buildUiStringManifest,
  uiStringManifestFile,
  uiStringPlaceholders,
  type UiStringManifest,
  type UiStringProduct,
} from "./ui-strings.js"

/** The global `/config.js` assigns. */
export const RUNTIME_CONFIG_GLOBAL = "__NODARO_RUNTIME__"

/** Every top-level key `/config.js` can carry. */
export const RUNTIME_CONFIG_KEYS = Object.freeze([
  "apiUrl",
  "supabaseUrl",
  "supabaseAnonKey",
  "freecutUrl",
  "audiomassUrl",
  "defaultLocale",
  "surface",
  "moderation",
  "previewStopRule",
  "mediaOrigin",
  "storageOrigins",
  "flowUiOrigin",
  "legacyUiHosts",
  "linkOrigin",
  "providerDetailsHidden",
] as const)
export type RuntimeConfigKey = (typeof RUNTIME_CONFIG_KEYS)[number]

export const SURFACE_HEADER_MODES = Object.freeze(["default", "white-label"] as const)
/** `white-label`: the deployment's own header, with no platform links or art. */
export type SurfaceHeaderMode = (typeof SURFACE_HEADER_MODES)[number]

export const SURFACE_CATALOG_IMAGES = Object.freeze(["default", "none", "own"] as const)
/** Pictures on picker options: the platform's (`default`), none, or the deployment's own (`own`). */
export type SurfaceCatalogImages = (typeof SURFACE_CATALOG_IMAGES)[number]

export interface RuntimeSurfaceSibling {
  readonly label: string
  readonly url: string
  readonly urlByHost?: Readonly<Record<string, string>>
}

/** The deployment's own legal pages: a same-site path or an https URL each. */
export interface RuntimeSurfaceLegalLinks {
  readonly terms?: string
  readonly privacy?: string
  readonly refund?: string
}

export interface RuntimeSurfaceBrand {
  readonly productName: string
  readonly description?: string
  readonly wordmark?: string
  readonly platformLinks?: boolean
  /** Shown in place of the platform's own terms, privacy and refund pages; one left out is not linked at all. */
  readonly legalLinks?: RuntimeSurfaceLegalLinks
  /** The address people write to, shown on the pricing page. */
  readonly contactEmail?: string
  /** A same-site path (`/brand/logo.svg`) or an https URL. */
  readonly logo?: string
  /** The page's icons, each a path on this site (`/brand/favicon.svg`): see `isSameSitePath`. */
  readonly favicon?: readonly string[]
}

/**
 * Overrides of a product's UI strings, `product → locale id → message key →
 * text`. Each product reads only its own namespace (`UI_STRING_PRODUCTS`). The
 * platform checks every entry against that product's dictionary before it
 * reaches a page: the key exists, the locale is one the deployment offers, the
 * text is plain and keeps the base string's `{placeholders}`.
 */
export type RuntimeSurfaceStrings = Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, string>>>>>>

/** The display side of billing. The server-only billing keys never reach a page. */
export interface RuntimeSurfaceBilling {
  readonly costTab: "inherit" | "hidden"
  readonly sidebarCard: "inherit" | "hidden"
  readonly selfServe: boolean
  /** The pricing page opens for a visitor who is not signed in, on a deployment that requires sign-in everywhere else. */
  readonly publicPricing?: boolean
  readonly unitLabel?: string
  readonly unitRate?: number
  readonly unitDecimals?: number
  /**
   * The unit's word per interface language, beside the single `unitLabel`: a
   * language the deployment gives no word for uses `unitLabel`. Read with
   * `surfaceUnitLabel`.
   */
  readonly unitLabels?: Readonly<Record<string, string>>
}

/**
 * The deployment's surface profile as a page receives it, with every default
 * applied. Lists that are empty keep the product's own default, except
 * `worlds.allow` (see `SurfaceWorlds`).
 */
/** How many pictures `toolApps.pictures` may name, and how many samples a world may give. */
export const MAX_TOOL_APP_PICTURES = 200
/** How many mini apps `toolApps.apps` may name, and how many `toolApps.examples` may give examples for. */
export const MAX_TOOL_APPS = 200

export { isToolAppId }

/** How many examples `toolApps.examples` may give one mini app, and the longest an example's ask, title and text may be. */
export const MAX_APP_EXAMPLES = 6
export const MAX_APP_EXAMPLE_ASK = 200
export const MAX_APP_EXAMPLE_TITLE = 80
export const MAX_APP_EXAMPLE_TEXT = 240

/**
 * One example of a deployment's own for a mini app, shown on the app's page:
 * a picture before the app ran and the picture it made. Each address is a path
 * on the deployment's own site or an https address. A video app's example may
 * give its two clips too (`beforeVideo`, `afterVideo`, the same kind of
 * address), each played over its picture, and `phone` for an upright result.
 */
export interface SurfaceAppExample {
  /** The picture the run started from. */
  readonly before: string
  /** The picture it made. */
  readonly after: string
  /** The words the person typed, shown between the two pictures. */
  readonly ask?: string
  /** The example's title. */
  readonly title?: string
  /** One line under the title. */
  readonly text?: string
  /** The clip the run started from (an mp4), played over `before`, its poster and what shows if the clip does not load. */
  readonly beforeVideo?: string
  /** The clip it made, played over `after` the same way. */
  readonly afterVideo?: string
  /** The result clip is upright (9:16): drawn in a phone's shape. Read only with `afterVideo`. */
  readonly phone?: true
}
export const MAX_SURFACE_SAMPLES = 12

/** One welcome sample of a deployment's own: the prompt it sets, the picture it made, and how it was made. */
export interface SurfaceSample {
  readonly prompt: string
  /** A path on the deployment's own site, or an https address. */
  readonly picture: string
  readonly model?: string
  readonly aspectRatio?: string
  /** Drawn in the welcome's centre card, the wide one in front (a before and after reads whole there). The first sample that says so takes it. */
  readonly center?: true
}

/** The longest prompt a video sample may carry (a clip's tells its story shot by shot), and the most pictures it may name. */
export const MAX_VIDEO_SAMPLE_PROMPT = 12000
export const MAX_SAMPLE_REFERENCES = 12

/**
 * One welcome sample of the Video world: a finished clip, and what "Use this
 * video" puts back in the prompt bar. Every address is a path on the
 * deployment's own site or an https address.
 */
export interface SurfaceVideoSample {
  /** Its name, shown under the clip. */
  readonly title: string
  readonly prompt: string
  /** The clip the welcome plays: small enough to start at once. */
  readonly video: string
  /** Its still, shown before the clip plays. */
  readonly picture: string
  /** The clip as made, for full screen; absent = `video`. */
  readonly original?: string
  readonly model?: string
  /** Seconds. */
  readonly duration?: number
  readonly aspectRatio?: string
  readonly resolution?: string
  /** The pictures it was made from, in its prompt's order. */
  readonly references?: readonly string[]
}

export interface RuntimeSurface {
  readonly nav: { readonly hide: readonly string[] }
  readonly features: { readonly hide: readonly string[] }
  readonly dashboard: { readonly tabs: readonly string[] }
  readonly nodes: { readonly deny: readonly string[]; readonly allow: readonly string[] }
  readonly models: { readonly deny: readonly string[]; readonly allow: readonly string[] }
  /** `requireSignIn`: no guest visits. When the deployment does not say, true exactly when sign-in is SSO-only. */
  readonly auth: { readonly methods: readonly string[]; readonly ssoLabel?: string; readonly requireSignIn: boolean }
  readonly siblings: { readonly apps: readonly RuntimeSurfaceSibling[] }
  readonly brand: RuntimeSurfaceBrand
  /** `offered`: the languages a visitor may pick from; absent = every language the product ships. */
  readonly locale: { readonly default?: string; readonly picker: boolean; readonly offered?: readonly string[] }
  readonly outputs: { readonly allowPublic: boolean }
  readonly voice: { readonly allowedGenders: readonly string[] }
  readonly billing: RuntimeSurfaceBilling
  readonly catalogs: { readonly required: boolean; readonly factoryPresets: boolean; readonly images: SurfaceCatalogImages }
  /** `links`: whether media may be imported from a link to another site. */
  readonly imports: { readonly links: boolean }
  readonly header: SurfaceHeaderMode
  readonly worlds: SurfaceWorlds
  /**
   * The tools app's mini apps on a white-label deployment, where neither is
   * offered unless the deployment asks: `pages` serves the apps' own pages
   * (`/apps`, `/apps/<id>`), `menus` opens the header's apps-first menus in
   * place of its classic ones. `pictures` gives the deployment's own picture
   * for an app or a menu tile, by key (an app's id, or `tile:<world>:<tile>`);
   * `{}` = none. `apps` names the mini apps the deployment offers, by id:
   * when present, exactly those may be offered (each still only while the
   * viewer may run it), and `[]` offers none; absent, every app the viewer
   * may run. The editor's own header lists apps only from this list.
   * `examples` gives the deployment's own before-and-after examples for an
   * app, by app id, which the app's page shows; `{}` = none. `words` gives
   * the deployment's own words for an app (`SurfaceAppWords`: any of its
   * name, tagline, use and get), by interface-language id, then app id,
   * which replace the platform's wherever the app is named; `{}` = none.
   * `clips` gives a short clip for a tile of the apps-first menus, by the
   * keys `pictures` uses, played over the tile's picture; `{}` = none. No
   * effect where the header is not white-label.
   */
  readonly toolApps: {
    readonly menus: boolean
    readonly pages: boolean
    readonly pictures: Readonly<Record<string, string>>
    readonly apps?: readonly string[]
    readonly examples: Readonly<Record<string, readonly SurfaceAppExample[]>>
    readonly words: SurfaceToolAppWords
    readonly clips: Readonly<Record<string, string>>
  }
  /**
   * The deployment's own welcome samples, by world: what a white-label
   * deployment shows where the platform's sites show the platform's samples
   * (which it never draws). `[]` = none.
   */
  readonly samples: { readonly image: readonly SurfaceSample[]; readonly video: readonly SurfaceVideoSample[] }
  /** The deployment's own wording for UI strings; `{}` = none. Read with `surfaceStringOverride`. */
  readonly strings: RuntimeSurfaceStrings
  /** Carried as given; no reader acts on it. */
  readonly catalogPolicy?: unknown
}

export interface NodaroRuntimeConfig {
  /** The API base. `"/"` means this page's own origin: see `resolveRuntimeApiBase`. */
  readonly apiUrl?: string
  /** The Supabase URL. `"/supabase"` means this page's own origin: see `resolveRuntimeSupabaseUrl`. */
  readonly supabaseUrl?: string
  readonly supabaseAnonKey?: string
  /** The platform editor's embedded video editor. */
  readonly freecutUrl?: string
  /** The platform editor's embedded audio editor. */
  readonly audiomassUrl?: string
  /** The language a first-time visitor starts in. */
  readonly defaultLocale?: string
  /** Present only when the deployment configured a surface profile. */
  readonly surface?: RuntimeSurface
  /** The platform editor's upload-moderation capability. */
  readonly moderation?: { readonly uploadImage?: boolean }
  /** A platform editor rollout flag. */
  readonly previewStopRule?: boolean
  /**
   * The https origin this deployment serves user media from
   * (`https://media.example.com`). Present only on a white-label deployment
   * whose public media URL is https; absent, a reader trusts no media host
   * beyond its own site.
   */
  readonly mediaOrigin?: string
  /**
   * The https origins of the deployment's own storage it publishes, each one
   * its download routes accept (`https://cdn.example.com`). A video Download
   * asks the server only about an address on one of them; absent, every
   * Download keeps the link it always had.
   */
  readonly storageOrigins?: readonly string[]
  /**
   * The https origin of the app's pages' own host, when this deployment gives
   * them one. Alone (with `linkOrigin`), every host keeps serving the pages
   * and only a browser's saved settings carry over to it. With
   * `legacyUiHosts` too, the pages have moved there, and a page on it calls
   * the API same-origin. Absent: the deployment has one host.
   */
  readonly flowUiOrigin?: string
  /** The hosts the app's pages moved away from (with `flowUiOrigin`): a navigation on one goes to the page's home. Absent: nothing moved. */
  readonly legacyUiHosts?: readonly string[]
  /**
   * The https origin the API keeps, with `flowUiOrigin`: where a browser's
   * saved settings are carried over from and, once the pages have moved
   * (`legacyUiHosts`), the origin developer-facing links name (published
   * apps, embeds, API examples). Absent: the page's own origin, as ever.
   */
  readonly linkOrigin?: string
  /** The deployment hides its provider details from its admins and users. */
  readonly providerDetailsHidden?: boolean
}

// ── Rules shared by the platform and its readers ─────────────────────────────

/** Sign-in is SSO-only when SSO is the one method offered. */
export function isSsoOnly(methods: readonly unknown[]): boolean {
  return methods.length > 0 && methods.every((m) => m === "sso")
}

/** An explicit `requireSignIn` wins; otherwise a deployment requires sign-in exactly when it is SSO-only. */
export function surfaceRequiresSignIn(auth: { readonly methods?: unknown; readonly requireSignIn?: unknown } | undefined): boolean {
  if (typeof auth?.requireSignIn === "boolean") return auth.requireSignIn
  return isSsoOnly(strings(auth?.methods))
}

// Whitespace, control characters and backslashes never belong in a logo
// reference, and a browser reads `/\host` as `//host`: another site.
const UNSAFE_REF_CHARS = /[\s\u0000-\u001f\u007f\\]/
const PROBE_ORIGIN = "https://origin.invalid"

/**
 * A brand logo reference a page may load: a path on the page's own site
 * (`/brand/logo.svg`), or an https URL without credentials. A protocol-relative
 * `//host/…`, any other scheme (`http:`, `data:`, `javascript:`) and anything
 * with whitespace or a backslash is not one.
 */
export function isBrandLogoRef(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || UNSAFE_REF_CHARS.test(value)) return false
  try {
    if (value.startsWith("/")) return !value.startsWith("//") && new URL(value, PROBE_ORIGIN).origin === PROBE_ORIGIN
    const url = new URL(value)
    return url.protocol === "https:" && url.hostname.length > 0 && !url.username && !url.password
  } catch {
    return false
  }
}

// Quotes, angle brackets and backticks would end an HTML attribute that holds
// the path, and none belongs in a path anyway.
const HTML_SPECIAL_CHARS = /["'<>`]/

/**
 * A path on the page's own site (`/brand/favicon.svg`, `/icon.png?v=2`): what
 * `brand.favicon` holds, written into the page's `<head>` as a link. Stricter
 * than `isBrandLogoRef`: no URL to another site at all, and no character that
 * could end an HTML attribute.
 */
export function isSameSitePath(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/") && !HTML_SPECIAL_CHARS.test(value) && isBrandLogoRef(value)
}

/** The deployment's text for `key` in `locale` of `product`, or undefined. */
export function surfaceStringOverride(strings: RuntimeSurfaceStrings | undefined, product: string, locale: string, key: string): string | undefined {
  const byLocale = strings && Object.hasOwn(strings, product) ? strings[product] : undefined
  const texts = byLocale && Object.hasOwn(byLocale, locale) ? byLocale[locale] : undefined
  const text = texts && Object.hasOwn(texts, key) ? texts[key] : undefined
  return typeof text === "string" ? text : undefined
}

/**
 * The deployment's word for its unit in `locale`: the `billing.unitLabels`
 * entry for that language, else its single `unitLabel` (`single`). `labels` is
 * the map as it arrives, on the surface or on a `display` object beside its
 * `unit`.
 */
export function surfaceUnitLabel(labels: Readonly<Record<string, string>> | undefined, locale: string | undefined, single: string): string {
  const word = labels && locale !== undefined && Object.hasOwn(labels, locale) ? labels[locale] : undefined
  return typeof word === "string" && word.length > 0 ? word : single
}

/**
 * A host the app's pages move away from, on a deployment that moved them to a
 * host of their own (`LEGACY_UI_HOSTS`, `legacyUiHosts`): a bare host name in
 * lower case, with no scheme, port, path or space. The one rule for it: the
 * server refuses to start on an entry that is not one, and a reader of
 * /config.js drops it.
 */
export function isLegacyUiHost(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9.-]+$/.test(value)
}

/**
 * An https origin, spelled exactly as a browser spells one
 * (`https://media.example.com`, a port only when it is not 443): what
 * `new URL(src).origin` is compared with, so a path, a trailing slash,
 * credentials, another letter case or any other scheme could never match, and
 * is not one.
 */
export function isHttpsOrigin(value: unknown): value is string {
  if (typeof value !== "string") return false
  try {
    const url = new URL(value)
    return url.protocol === "https:" && url.origin === value
  } catch {
    return false
  }
}

/**
 * The base a client builds API URLs on. `"/"` is the same-origin sentinel (a
 * site answering on more than one hostname cannot name one) and resolves to
 * `""`: build every URL relative to the page. `undefined` when the config names
 * none, so the app keeps its own build-time value. It never makes up a URL.
 */
export function resolveRuntimeApiBase(cfg: Pick<NodaroRuntimeConfig, "apiUrl"> | undefined): string | undefined {
  const value = typeof cfg?.apiUrl === "string" ? cfg.apiUrl.trim() : ""
  if (!value) return undefined
  return value === "/" ? "" : value
}

/**
 * The Supabase URL a browser client uses. supabase-js needs an absolute URL, so
 * the same-origin sentinel `"/supabase"` resolves against `origin`, the page's
 * own (`location.origin`). `undefined` when the config names none.
 */
export function resolveRuntimeSupabaseUrl(cfg: Pick<NodaroRuntimeConfig, "supabaseUrl"> | undefined, origin: string): string | undefined {
  const value = typeof cfg?.supabaseUrl === "string" ? cfg.supabaseUrl.trim() : ""
  if (!value) return undefined
  return value === "/supabase" ? `${origin.replace(/\/+$/, "")}/supabase` : value
}

// ── The parser ───────────────────────────────────────────────────────────────

type Rec = Readonly<Record<string, unknown>>

function isRecord(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
const record = (value: unknown): Rec => (isRecord(value) ? value : {})
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : []
}
const optional = <K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: V }
const asString = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined)
const asBoolean = (value: unknown): boolean | undefined => (typeof value === "boolean" ? value : undefined)

function siblingApps(value: unknown): RuntimeSurfaceSibling[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw) => {
    if (!isRecord(raw) || typeof raw.label !== "string" || typeof raw.url !== "string") return []
    const byHost = isRecord(raw.urlByHost)
      ? Object.fromEntries(Object.entries(raw.urlByHost).filter((e): e is [string, string] => typeof e[1] === "string"))
      : {}
    return [{ label: raw.label, url: raw.url, ...optional("urlByHost", Object.keys(byHost).length ? byHost : undefined) }]
  })
}

function faviconsOf(value: unknown): string[] | undefined {
  const paths = (Array.isArray(value) ? value : [value]).filter(isSameSitePath)
  return paths.length ? [...new Set(paths)] : undefined
}

/** An email address a page may show and link: one `@`, no spaces, nothing a mailto link would read as more than an address. */
export function isContactEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value)
}

/** Undefined only where none was given; given but none usable is `{}`: no page is linked. */
function legalLinksOf(value: unknown): RuntimeSurfaceLegalLinks | undefined {
  if (value === undefined) return undefined
  const v = record(value)
  return {
    ...optional("terms", isBrandLogoRef(v.terms) ? v.terms : undefined),
    ...optional("privacy", isBrandLogoRef(v.privacy) ? v.privacy : undefined),
    ...optional("refund", isBrandLogoRef(v.refund) ? v.refund : undefined),
  }
}

function brandOf(value: unknown): RuntimeSurfaceBrand {
  const b = record(value)
  return {
    productName: typeof b.productName === "string" && b.productName ? b.productName : "Nodaro",
    ...optional("description", asString(b.description)),
    ...optional("wordmark", asString(b.wordmark)),
    ...optional("platformLinks", asBoolean(b.platformLinks)),
    ...optional("legalLinks", legalLinksOf(b.legalLinks)),
    ...optional("contactEmail", isContactEmail(b.contactEmail) ? b.contactEmail : undefined),
    ...optional("logo", isBrandLogoRef(b.logo) ? b.logo : undefined),
    ...optional("favicon", faviconsOf(b.favicon)),
  }
}

/**
 * `surface.strings`, keeping only text: a product, locale or key whose value
 * has the wrong type is left out, and an emptied level with it. Built from
 * entries, so a `"__proto__"` key stays an ordinary key. Never throws.
 */
export function parseRuntimeStrings(raw: unknown): RuntimeSurfaceStrings {
  const products: [string, Record<string, Record<string, string>>][] = []
  for (const [product, byLocale] of Object.entries(record(raw))) {
    const locales: [string, Record<string, string>][] = []
    for (const [locale, texts] of Object.entries(record(byLocale))) {
      const kept = Object.entries(record(texts)).filter((e): e is [string, string] => typeof e[1] === "string")
      if (kept.length) locales.push([locale, Object.fromEntries(kept)])
    }
    if (locales.length) products.push([product, Object.fromEntries(locales)])
  }
  return Object.fromEntries(products)
}

function localeOf(value: unknown): RuntimeSurface["locale"] {
  const l = record(value)
  return {
    ...optional("default", asString(l.default)),
    picker: l.picker !== false,
    ...optional("offered", Array.isArray(l.offered) ? strings(l.offered) : undefined),
  }
}

/** Text words only, built from entries so a `"__proto__"` key stays an ordinary key; nothing usable leaves the key out. */
function unitLabelsOf(value: unknown): Readonly<Record<string, string>> | undefined {
  const words = Object.entries(record(value)).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].length > 0)
  return words.length ? Object.fromEntries(words) : undefined
}

function billingOf(value: unknown): RuntimeSurfaceBilling {
  const b = record(value)
  // Both or neither: a label without a rate (or the reverse) would put one
  // unit's name on another unit's numbers. The per-language words stand beside
  // the label, so they live and fall with it.
  const coherent = typeof b.unitLabel === "string" && b.unitLabel.length > 0 && typeof b.unitRate === "number" && Number.isFinite(b.unitRate) && b.unitRate > 0
  const decimals = typeof b.unitDecimals === "number" && Number.isInteger(b.unitDecimals) && b.unitDecimals >= 0 && b.unitDecimals <= 4 ? b.unitDecimals : undefined
  return {
    costTab: b.costTab === "hidden" ? "hidden" : "inherit",
    sidebarCard: b.sidebarCard === "hidden" ? "hidden" : "inherit",
    selfServe: b.selfServe !== false,
    ...(b.publicPricing === true ? { publicPricing: true } : {}),
    ...(coherent
      ? { unitLabel: b.unitLabel as string, unitRate: b.unitRate as number, ...optional("unitDecimals", decimals), ...optional("unitLabels", unitLabelsOf(b.unitLabels)) }
      : {}),
  }
}

/** A value outside the known set reads as the restrictive one: a reader older than its platform must not show more. */
function catalogImagesOf(value: unknown): SurfaceCatalogImages {
  if (value === undefined) return "default"
  return (SURFACE_CATALOG_IMAGES as readonly unknown[]).includes(value) ? (value as SurfaceCatalogImages) : "none"
}

function linksAllowed(value: unknown): boolean {
  if (value === undefined) return true
  if (!isRecord(value)) return false
  return value.links === undefined ? true : value.links === true
}

function headerModeOf(value: unknown): SurfaceHeaderMode {
  return value === undefined || value === "default" ? "default" : "white-label"
}

function worldsOf(value: unknown): SurfaceWorlds {
  if (value === undefined) return {}
  // Present but not an object: offer none rather than everything.
  if (!isRecord(value)) return { allow: [] }
  const allow = value.allow === undefined ? undefined : strings(value.allow)
  const order = Array.isArray(value.order) ? [...new Set(value.order.filter(isWorldId))] : []
  const home: WorldId | undefined = isWorldId(value.home) && (allow === undefined || allow.includes(value.home)) ? value.home : undefined
  const soon = Array.isArray(value.soon) ? [...new Set(value.soon.filter(isWorldId))] : []
  return {
    ...optional("allow", allow),
    ...optional("home", home),
    ...optional("order", order.length ? order : undefined),
    ...optional("soon", soon.length ? soon : undefined),
  }
}

/**
 * An address a deployment may name for a picture of its own: a path on its own
 * site (one leading `/`) or an https address. Whether a page may draw it is the
 * page's rule (its own site and its media origin); this only refuses what is
 * neither.
 */
export function ownPictureAddress(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const address = value.trim()
  if (address.startsWith("/")) return address.startsWith("//") ? undefined : address
  return /^https:\/\/[^\s/]+\S*$/.test(address) ? address : undefined
}

/** `toolApps.pictures`: each key's own picture; an entry that is not an address a deployment may name is left out. */
function toolAppPicturesOf(value: unknown): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const [key, given] of Object.entries(record(value)).slice(0, MAX_TOOL_APP_PICTURES)) {
    const address = ownPictureAddress(given)
    if (address !== undefined && key.length > 0 && key.length <= 80) out[key] = address
  }
  return out
}

/** Only the literal `true` asks for the menus or the pages: a reader older than its platform, or a malformed value, shows no more than before. */
/** `toolApps.apps`: absent stays absent (no list); a list keeps its app ids, each once; anything else names none, the restrictive side. */
function toolAppIdsOf(value: unknown): readonly string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter(isToolAppId))].slice(0, MAX_TOOL_APPS)
}

function toolAppsOf(value: unknown): RuntimeSurface["toolApps"] {
  const given = record(value)
  return {
    menus: given.menus === true,
    pages: given.pages === true,
    pictures: toolAppPicturesOf(given.pictures),
    ...optional("apps", toolAppIdsOf(given.apps)),
    examples: toolAppExamplesOf(given.examples),
    words: toolAppWordsOf(given.words),
    clips: toolAppClipsOf(given.clips),
  }
}

const nonEmpty = (value: unknown, max: number): string | undefined => {
  if (typeof value !== "string") return undefined
  const text = value.trim()
  return text.length > 0 && text.length <= max ? text : undefined
}

/**
 * One mini app's own examples: an entry without a before and an after a
 * deployment may name is left out, and so is an ask, a title or a text that is
 * empty or over its limit. Its clips (`beforeVideo`, `afterVideo`) are kept by
 * the pictures' rule, each left out alone when it is no such address, and
 * `phone` only when it is `true`.
 */
function appExamplesOf(value: unknown): readonly SurfaceAppExample[] {
  if (!Array.isArray(value)) return []
  const out: SurfaceAppExample[] = []
  for (const entry of value) {
    if (out.length === MAX_APP_EXAMPLES) break
    const given = record(entry)
    const before = ownPictureAddress(given.before)
    const after = ownPictureAddress(given.after)
    if (before === undefined || after === undefined) continue
    out.push({
      before,
      after,
      ...optional("ask", nonEmpty(given.ask, MAX_APP_EXAMPLE_ASK)),
      ...optional("title", nonEmpty(given.title, MAX_APP_EXAMPLE_TITLE)),
      ...optional("text", nonEmpty(given.text, MAX_APP_EXAMPLE_TEXT)),
      ...optional("beforeVideo", ownPictureAddress(given.beforeVideo)),
      ...optional("afterVideo", ownPictureAddress(given.afterVideo)),
      ...(given.phone === true ? { phone: true as const } : {}),
    })
  }
  return out
}

/** `toolApps.examples`: each mini app's own examples, by app id. A key that is no app id, a value that is no list and an app left with no example are left out. */
function toolAppExamplesOf(value: unknown): Readonly<Record<string, readonly SurfaceAppExample[]>> {
  const kept: [string, readonly SurfaceAppExample[]][] = []
  for (const [id, given] of Object.entries(record(value))) {
    if (kept.length === MAX_TOOL_APPS) break
    if (!isToolAppId(id)) continue
    const examples = appExamplesOf(given)
    if (examples.length > 0) kept.push([id, examples])
  }
  return Object.fromEntries(kept)
}

/** One world's own welcome samples: an entry without a prompt or a picture a deployment may name is left out. */
function samplesOf(value: unknown): readonly SurfaceSample[] {
  if (!Array.isArray(value)) return []
  const out: SurfaceSample[] = []
  for (const entry of value) {
    if (out.length === MAX_SURFACE_SAMPLES) break
    const given = record(entry)
    const prompt = nonEmpty(given.prompt, 4000)
    const picture = ownPictureAddress(given.picture)
    if (prompt === undefined || picture === undefined) continue
    out.push({
      prompt,
      picture,
      ...optional("model", nonEmpty(given.model, 80)),
      ...optional("aspectRatio", nonEmpty(given.aspectRatio, 20)),
      ...(given.center === true ? { center: true as const } : {}),
    })
  }
  return out
}

/** A clip's length in whole or part seconds, when it is a sensible one. */
const secondsOf = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 3600 ? value : undefined)

/** The pictures a video sample names: the addresses a deployment may name, in order, the rest left out. */
function referencesOf(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => ownPictureAddress(entry) ?? []).slice(0, MAX_SAMPLE_REFERENCES)
}

/** The Video world's own welcome samples: an entry without a title, a prompt, a clip or a still a deployment may name is left out. */
function videoSamplesOf(value: unknown): readonly SurfaceVideoSample[] {
  if (!Array.isArray(value)) return []
  const out: SurfaceVideoSample[] = []
  for (const entry of value) {
    if (out.length === MAX_SURFACE_SAMPLES) break
    const given = record(entry)
    const title = nonEmpty(given.title, 120)
    const prompt = nonEmpty(given.prompt, MAX_VIDEO_SAMPLE_PROMPT)
    const video = ownPictureAddress(given.video)
    const picture = ownPictureAddress(given.picture)
    if (title === undefined || prompt === undefined || video === undefined || picture === undefined) continue
    const references = referencesOf(given.references)
    out.push({
      title,
      prompt,
      video,
      picture,
      ...optional("original", ownPictureAddress(given.original)),
      ...optional("model", nonEmpty(given.model, 80)),
      ...optional("duration", secondsOf(given.duration)),
      ...optional("aspectRatio", nonEmpty(given.aspectRatio, 20)),
      ...optional("resolution", nonEmpty(given.resolution, 20)),
      ...(references.length ? { references } : {}),
    })
  }
  return out
}

/** The surface block of `/config.js`, every default applied. Never throws. */
export function parseRuntimeSurface(raw: unknown): RuntimeSurface {
  const s = record(raw)
  const auth = record(s.auth)
  const methods = strings(auth.methods)
  const allowDeny = (v: unknown) => ({ deny: strings(record(v).deny), allow: strings(record(v).allow) })
  const catalogs = record(s.catalogs)
  return {
    nav: { hide: strings(record(s.nav).hide) },
    features: { hide: strings(record(s.features).hide) },
    dashboard: { tabs: strings(record(s.dashboard).tabs) },
    nodes: allowDeny(s.nodes),
    models: allowDeny(s.models),
    auth: { methods, ...optional("ssoLabel", asString(auth.ssoLabel)), requireSignIn: surfaceRequiresSignIn({ methods, requireSignIn: auth.requireSignIn }) },
    siblings: { apps: siblingApps(record(s.siblings).apps) },
    brand: brandOf(s.brand),
    locale: localeOf(s.locale),
    outputs: { allowPublic: record(s.outputs).allowPublic !== false },
    voice: { allowedGenders: strings(record(s.voice).allowedGenders) },
    billing: billingOf(s.billing),
    catalogs: { required: catalogs.required === true, factoryPresets: catalogs.factoryPresets !== false, images: catalogImagesOf(catalogs.images) },
    imports: { links: linksAllowed(s.imports) },
    header: headerModeOf(s.header),
    worlds: worldsOf(s.worlds),
    toolApps: toolAppsOf(s.toolApps),
    samples: { image: samplesOf(record(s.samples).image), video: videoSamplesOf(record(s.samples).video) },
    strings: parseRuntimeStrings(s.strings),
    ...optional("catalogPolicy", s.catalogPolicy),
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

/** The surface a deployment that configured none renders. */
export const RUNTIME_SURFACE_DEFAULT: RuntimeSurface = deepFreeze(parseRuntimeSurface(undefined))

const STRING_KEYS = ["apiUrl", "supabaseUrl", "supabaseAnonKey", "freecutUrl", "audiomassUrl", "defaultLocale"] as const

/**
 * `/config.js`'s object, typed. Keeps each key only when it has the expected
 * type; a blank string is no value. Never throws.
 */
export function parseRuntimeConfig(raw: unknown): NodaroRuntimeConfig {
  if (!isRecord(raw)) return {}
  const out: { -readonly [K in keyof NodaroRuntimeConfig]: NodaroRuntimeConfig[K] } = {}
  for (const key of STRING_KEYS) {
    const value = raw[key]
    if (typeof value === "string" && value.trim()) out[key] = value.trim()
  }
  if (isRecord(raw.surface)) out.surface = parseRuntimeSurface(raw.surface)
  if (isRecord(raw.moderation) && raw.moderation.uploadImage === true) out.moderation = { uploadImage: true }
  if (raw.previewStopRule === true) out.previewStopRule = true
  if (isHttpsOrigin(raw.mediaOrigin)) out.mediaOrigin = raw.mediaOrigin
  if (Array.isArray(raw.storageOrigins)) {
    const origins = raw.storageOrigins.filter(isHttpsOrigin)
    if (origins.length > 0) out.storageOrigins = origins
  }
  if (isHttpsOrigin(raw.flowUiOrigin)) out.flowUiOrigin = raw.flowUiOrigin
  if (Array.isArray(raw.legacyUiHosts)) {
    const hosts = raw.legacyUiHosts.filter(isLegacyUiHost)
    if (hosts.length > 0) out.legacyUiHosts = hosts
  }
  if (isHttpsOrigin(raw.linkOrigin)) out.linkOrigin = raw.linkOrigin
  if (raw.providerDetailsHidden === true) out.providerDetailsHidden = true
  return out
}

/** Read and parse the runtime config `/config.js` set on `scope` (default: the global object). */
export function readRuntimeConfig(scope: unknown = globalThis): NodaroRuntimeConfig {
  try {
    return parseRuntimeConfig(isRecord(scope) || typeof scope === "function" ? (scope as Rec)[RUNTIME_CONFIG_GLOBAL] : undefined)
  } catch {
    return {}
  }
}
