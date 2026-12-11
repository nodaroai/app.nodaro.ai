import type { PluginAdminPanel } from "./types.js"

/**
 * LEAF module (imports only a type): the admin panels the loaded plugins
 * declare (`adminPanels()`, plugin → host), in plugin order. The API server's
 * `GET /v1/admin/panels` reads it at request time, and the admin site shows one
 * nav entry and one page per panel. Set by every `loadPrivatePlugins()`
 * outcome — cleared on community/business, a failed load, or an
 * optional-mode skip.
 */
let panels: readonly PluginAdminPanel[] = []

/** A panel id: lowercase letters, digits and dashes, 1 to 40 of them. */
const PANEL_ID = /^[a-z0-9-]{1,40}$/
const ROUTE_PREFIX = "/v1/admin/"
/** A plain path: the host appends its own query (`?lang=&view=`), so neither a query nor a fragment may be part of it. */
const PLAIN_PATH = /^[A-Za-z0-9._~\-/]+$/
const MAX_ROUTE_LENGTH = 200
const MAX_TITLE_LENGTH = 120

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isTitleText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= MAX_TITLE_LENGTH
}

/**
 * A path a plugin names that stays where it was put: plain characters only (no
 * space, control character, backslash, query or fragment), and no "//" or "..".
 * The one rule for a plugin's panel route and for an admin page a plugin's
 * words link to (ee/billing/price-sheet-beside.ts).
 */
export function isPlainPath(path: string): boolean {
  return PLAIN_PATH.test(path) && !path.includes("//") && !path.includes("..")
}

function routeProblem(route: unknown): string | null {
  if (typeof route !== "string" || !route.startsWith(ROUTE_PREFIX) || route.length === ROUTE_PREFIX.length) {
    return `route must start with "${ROUTE_PREFIX}"`
  }
  if (route.length > MAX_ROUTE_LENGTH || !isPlainPath(route)) {
    return "route must be a plain path (no query, fragment, \"..\" or \"//\")"
  }
  return null
}

/**
 * Why a declared entry is refused, or null when the host accepts it. `takenIds`
 * holds the ids already accepted (from earlier plugins and earlier entries):
 * the first declaration of an id wins.
 */
export function adminPanelProblem(entry: unknown, takenIds: ReadonlySet<string>): string | null {
  if (!isRecord(entry)) return "entry is not an object"
  const { id, title, route } = entry
  if (typeof id !== "string" || !PANEL_ID.test(id)) return `id ${JSON.stringify(id)} must match ${PANEL_ID}`
  if (takenIds.has(id)) return `id "${id}" is already declared`
  if (!isRecord(title) || !isTitleText(title.en)) return `panel "${id}": title.en must be a non-empty text`
  if (title.he !== undefined && !isTitleText(title.he)) return `panel "${id}": title.he must be a non-empty text when given`
  const problem = routeProblem(route)
  return problem ? `panel "${id}": ${problem}` : null
}

/**
 * An accepted entry as the host keeps it: its declared members only, the titles
 * trimmed. `isNew` and `providerDetails` are kept only when `true`: anything
 * else is no mark, never a reason to refuse the panel. Call only when
 * `adminPanelProblem` found none.
 */
export function adminPanelOf(entry: unknown): PluginAdminPanel {
  const { id, title, route, isNew, providerDetails } = entry as {
    id: string
    title: { en: string; he?: string }
    route: string
    isNew?: unknown
    providerDetails?: unknown
  }
  return {
    id,
    title: { en: title.en.trim(), ...(title.he !== undefined ? { he: title.he.trim() } : {}) },
    route,
    ...(isNew === true ? { isNew: true } : {}),
    ...(providerDetails === true ? { providerDetails: true } : {}),
  }
}

export function setPluginAdminPanels(next: readonly PluginAdminPanel[]): void {
  panels = next
}

/** The declared panels, in plugin order; empty where no plugin declares one. */
export function getPluginAdminPanels(): readonly PluginAdminPanel[] {
  return panels
}

/** Whether `path` is `route` or a path below it (a route's trailing slash aside). */
function isAtOrBelow(path: string, route: string): boolean {
  const base = route.replace(/\/+$/, "")
  return path === base || path.startsWith(`${base}/`)
}

/**
 * Whether `path` is the route of a panel its plugin marks `providerDetails`,
 * or a path below it. Read at request time: the loader fills the registry
 * after the host's refusal of those routes is in place (ee/routes/
 * admin-panels.ts), and clears it on every failed or empty load.
 */
export function isProviderDetailsPanelPath(path: string): boolean {
  return panels.some((panel) => panel.providerDetails === true && isAtOrBelow(path, panel.route))
}

/** Test seam: forget the panels. */
export function _resetPluginAdminPanelsForTests(): void {
  panels = []
}
