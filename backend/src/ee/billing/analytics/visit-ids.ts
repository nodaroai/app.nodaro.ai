import { z } from "zod"

/**
 * The visitor's Google Analytics ids, carried from a checkout request into the
 * payment's Stripe metadata, so the payment can later be reported against the
 * visit that started it (report-purchase.ts). The browser reads them from the
 * GA cookies (frontend/src/lib/analytics/ga-cookies.ts). The country and the
 * device the checkout was opened from travel with them, so GA4 files the
 * purchase where the visit was, not where our server is.
 *
 * Never required, and never trusted for anything else: a malformed value is
 * dropped, not refused — a purchase never fails over analytics, and nothing in
 * billing reads these keys.
 */

export const GA_CLIENT_ID_KEY = "ga_client_id"
export const GA_SESSION_ID_KEY = "ga_session_id"
export const GA_COUNTRY_KEY = "ga_country"
export const GA_DEVICE_KEY = "ga_device"

const CLIENT_ID = /^\d{1,20}\.\d{1,20}$/
const SESSION_ID = /^\d{1,20}$/
const COUNTRY = /^[A-Z]{2}$/
/** Cloudflare's own codes for "no country" (unknown, Tor). */
const NOT_A_COUNTRY: ReadonlySet<string> = new Set(["XX", "T1"])

export type DeviceCategory = "desktop" | "mobile" | "tablet"
const DEVICES: ReadonlySet<string> = new Set<DeviceCategory>(["desktop", "mobile", "tablet"])

/** Request-body fields: a malformed value parses as absent. */
export const gaClientIdField = z.string().regex(CLIENT_ID).optional().catch(undefined)
export const gaSessionIdField = z.string().regex(SESSION_ID).optional().catch(undefined)

export interface GaVisitIds {
  readonly gaClientId?: string
  readonly gaSessionId?: string
  /** ISO 3166-1 alpha-2, as the edge states it. */
  readonly country?: string | null
  readonly device?: DeviceCategory | null
}

/** The Stripe metadata entries for a checkout's visit (none when absent). */
export function gaVisitMetadata(ids: GaVisitIds): Record<string, string> {
  const country = countryOf(ids.country)
  const device = deviceOf(ids.device)
  return {
    ...(ids.gaClientId && CLIENT_ID.test(ids.gaClientId) ? { [GA_CLIENT_ID_KEY]: ids.gaClientId } : {}),
    ...(ids.gaSessionId && SESSION_ID.test(ids.gaSessionId) ? { [GA_SESSION_ID_KEY]: ids.gaSessionId } : {}),
    ...(country ? { [GA_COUNTRY_KEY]: country } : {}),
    ...(device ? { [GA_DEVICE_KEY]: device } : {}),
  }
}

/**
 * The device category of a browser's User-Agent, in GA4's own words. Coarse on
 * purpose: it only has to agree with how GA files the same visit.
 */
export function deviceCategoryOf(userAgent: string | null | undefined): DeviceCategory | null {
  const ua = (userAgent ?? "").slice(0, 512)
  // Every browser opens with "Mozilla/"; a script or a server is no device.
  if (!ua.startsWith("Mozilla/")) return null
  if (/iPad|Tablet|PlayBook|Silk|Kindle|Android(?!.*Mobile)/i.test(ua)) return "tablet"
  if (/Mobi|iPhone|iPod|Android|Windows Phone|BlackBerry|Opera Mini/i.test(ua)) return "mobile"
  return "desktop"
}

function countryOf(value: string | null | undefined): string | null {
  const v = (value ?? "").trim().toUpperCase()
  return COUNTRY.test(v) && !NOT_A_COUNTRY.has(v) ? v : null
}

function deviceOf(value: string | null | undefined): DeviceCategory | null {
  return typeof value === "string" && DEVICES.has(value) ? (value as DeviceCategory) : null
}

/** The visit a payment's metadata carries, checked again (metadata is only strings). */
export function gaVisitIdsOf(metadata: Readonly<Record<string, string>> | null | undefined): {
  readonly clientId: string | null
  readonly sessionId: string | null
  readonly country: string | null
  readonly device: DeviceCategory | null
} {
  const clientId = metadata?.[GA_CLIENT_ID_KEY]
  const sessionId = metadata?.[GA_SESSION_ID_KEY]
  return {
    clientId: typeof clientId === "string" && CLIENT_ID.test(clientId) ? clientId : null,
    sessionId: typeof sessionId === "string" && SESSION_ID.test(sessionId) ? sessionId : null,
    country: countryOf(metadata?.[GA_COUNTRY_KEY]),
    device: deviceOf(metadata?.[GA_DEVICE_KEY]),
  }
}
