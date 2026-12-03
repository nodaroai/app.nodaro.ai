import { getAuthHeaders } from "@/lib/api"
import type { AdminPanelEntry, PanelLang, PanelPostBody, PanelView } from "./admin-panels-types"

/**
 * Admin panels a plugin declares: the list (`GET /v1/admin/panels`,
 * backend/src/ee/routes/admin-panels.ts) and each panel's own admin route,
 * which answers a `PanelView` to a GET (`?lang=&view=`) and to a POST
 * (`{ lang, view, state, changed?, action? }`). The host only ever calls a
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
  return { id, title: { en: title.en, ...(title.he !== undefined ? { he: title.he as string } : {}) }, route }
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

async function send(route: string, url: string, init: RequestInit): Promise<PanelView> {
  if (!isPanelRoute(route)) throw new PanelRequestError("This panel's address is not an admin route.", 0)
  const res = await fetch(url, {
    ...init,
    headers: { ...(await getAuthHeaders()), ...(init.body ? { "Content-Type": "application/json" } : {}) },
  })
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) throw new PanelRequestError(messageOf(body) ?? `The panel answered HTTP ${res.status}.`, res.status)
  const view = panelViewOf(body)
  if (!view) throw new PanelRequestError("The panel's answer is not a view.", res.status)
  return view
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
