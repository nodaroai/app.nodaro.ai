import { getAuthHeaders } from "@/lib/api"
import type { AdminPanelEntry, PanelLang, PanelPostBody, PanelView } from "./admin-panels-types"

/**
 * Admin panels a plugin declares: the list (`GET /v1/admin/panels`,
 * backend/src/ee/routes/admin-panels.ts) and each panel's own admin route,
 * which answers a `PanelView` to a GET (`?lang=&view=`) and to a POST
 * (`{ lang, view, state, changed?, changedAll?, action? }`). The host only ever calls a
 * panel route that is a plain path under `/v1/admin/`.
 */

const LIST_PATH = "/v1/admin/panels"
const PANEL_ID = /^[a-z0-9-]{1,40}$/
const PANEL_ROUTE = /^\/v1\/admin\/[A-Za-z0-9._~\-/]+$/

/** A plain path under `/v1/admin/`: same origin, no query, fragment, ".." or "//". */
export function isPanelRoute(route: unknown): route is string {
  return typeof route === "string" && PANEL_ROUTE.test(route) && !route.includes("//") && !route.includes("..")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== ""

function entryOf(value: unknown): AdminPanelEntry | null {
  if (!isRecord(value) || !isRecord(value.title)) return null
  const { id, title, route } = value
  if (typeof id !== "string" || !PANEL_ID.test(id) || !isText(title.en) || !isPanelRoute(route)) return null
  if (title.he !== undefined && !isText(title.he)) return null
  return { id, title: { en: title.en, ...(title.he !== undefined ? { he: title.he as string } : {}) }, route, ...(value.isNew === true ? { isNew: true } : {}) }
}

/** The declared panels. None on a server without the route (404) or for a non-admin (403). */
export async function listAdminPanels(): Promise<AdminPanelEntry[]> {
  const res = await fetch(LIST_PATH, { headers: await getAuthHeaders() })
  if (res.status === 404 || res.status === 403) return []
  if (!res.ok) throw new Error(`Admin panels failed: HTTP ${res.status}`)
  const body = (await res.json().catch(() => null)) as { data?: unknown } | null
  const data = body?.data
  return Array.isArray(data) ? data.flatMap((value) => entryOf(value) ?? []) : []
}

/** The title of a panel in the chosen language (English when it has no Hebrew one). */
export function panelTitleOf(panel: AdminPanelEntry, lang: PanelLang): string {
  return lang === "he" && panel.title.he ? panel.title.he : panel.title.en
}

/** A panel request that failed: the panel route's own message where it gave one. */
export class PanelRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = "PanelRequestError"
  }
}

function isPanelView(value: unknown): value is PanelView {
  return isRecord(value) && typeof value.title === "string" && Array.isArray(value.blocks)
}

/** The view an answer carries: the answer itself, or its `data` envelope. */
function panelViewOf(body: unknown): PanelView | null {
  if (isRecord(body) && isPanelView(body.data)) return body.data
  return isPanelView(body) ? body : null
}

function messageOf(body: unknown): string | null {
  if (!isRecord(body)) return null
  if (isRecord(body.error) && isText(body.error.message)) return body.error.message
  return isText(body.message) ? body.message : null
}

/** How long the host waits for a panel's answer before it stops waiting (and the panel takes the next request). */
export const PANEL_REQUEST_TIMEOUT_MS = 30_000

/** A panel request not answered within {@link PANEL_REQUEST_TIMEOUT_MS}. */
export class PanelTimeoutError extends PanelRequestError {
  constructor() {
    super(`The panel did not answer within ${PANEL_REQUEST_TIMEOUT_MS / 1000} seconds.`, 0)
    this.name = "PanelTimeoutError"
  }
}

/** The auth headers the last panel request went out with: a change sent as the page is left has no time to ask for them. */
let lastAuthHeaders: Readonly<Record<string, string>> | null = null

async function send(route: string, url: string, init: RequestInit): Promise<PanelView> {
  if (!isPanelRoute(route)) throw new PanelRequestError("This panel's address is not an admin route.", 0)
  const auth = await getAuthHeaders()
  lastAuthHeaders = auth
  // The request itself is cancelled when the panel stops waiting for it.
  const signal = AbortSignal.timeout(PANEL_REQUEST_TIMEOUT_MS)
  try {
    const res = await fetch(url, { ...init, signal, headers: { ...auth, ...(init.body ? { "Content-Type": "application/json" } : {}) } })
    const body: unknown = await res.json().catch(() => null)
    if (signal.aborted) throw new PanelTimeoutError()
    if (!res.ok) throw new PanelRequestError(messageOf(body) ?? `The panel answered HTTP ${res.status}.`, res.status)
    const view = panelViewOf(body)
    if (!view) throw new PanelRequestError("The panel's answer is not a view.", res.status)
    return view
  } catch (err) {
    throw signal.aborted && !(err instanceof PanelTimeoutError) ? new PanelTimeoutError() : err
  }
}

/** Loads a view: the panel's default one when `view` is left out. */
export function getPanelView(route: string, args: { readonly lang: PanelLang; readonly view?: string }): Promise<PanelView> {
  const query = new URLSearchParams({ lang: args.lang, ...(args.view !== undefined ? { view: args.view } : {}) })
  return send(route, `${route}?${query.toString()}`, { method: "GET" })
}

/** Sends a field change, a button or a row's open; the answer replaces the view. */
export function postPanelView(route: string, body: PanelPostBody): Promise<PanelView> {
  return send(route, route, { method: "POST", body: JSON.stringify(body) })
}

/**
 * Sends a change as the page is left (the tab closed or reloaded), at once,
 * waiting for nothing: with the auth headers of the page's last panel request
 * (there is no time left to ask for fresh ones), as a request that outlives
 * the page. Best effort: its answer is never read and a failure is told to
 * nobody, as the page is gone. False when it was not sent: the page made no
 * panel request yet, the route is not an admin route, or the browser refused
 * the request.
 */
export function sendPanelChangeOnLeave(route: string, body: PanelPostBody): boolean {
  if (!isPanelRoute(route) || lastAuthHeaders === null) return false
  try {
    void fetch(route, {
      method: "POST",
      keepalive: true,
      headers: { ...lastAuthHeaders, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => undefined)
    return true
  } catch {
    return false
  }
}

/** Forgets the saved auth headers (tests). */
export function _resetPanelAuthForTests(): void {
  lastAuthHeaders = null
}
