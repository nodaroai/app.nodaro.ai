import { channelOf, isOwnHost, referrerHostOf, type Channel, type ClickIdKind } from "./channel.js"
import { isOwnSite } from "./own-sites.js"

/**
 * What a visit's first page says about how it arrived, read from its URL and
 * referrer. Pure: no I/O.
 *
 * Only what attribution needs is kept: the site, the path (no query string:
 * a query can hold an email or a token), the UTM tags and the first ad click
 * id. Every value is cut to a bounded length.
 */

export interface Arrival {
  readonly site: string
  readonly landingPath: string
  readonly referrerHost: string | null
  readonly utmSource: string | null
  readonly utmMedium: string | null
  readonly utmCampaign: string | null
  readonly utmTerm: string | null
  readonly utmContent: string | null
  readonly gclid: string | null
  readonly clickIdKind: ClickIdKind | null
  readonly channel: Channel
  readonly source: string | null
}

const CLICK_ID_KINDS: readonly ClickIdKind[] = ["gclid", "gbraid", "wbraid", "msclkid", "ttclid", "li_fat_id", "fbclid"]
const PATH_MAX = 300
const TAG_MAX = 120
const CLICK_ID_MAX = 200

function bounded(value: string | null, max: number): string | null {
  const v = (value ?? "").trim()
  return v ? v.slice(0, max) : null
}

/**
 * The app's addresses whose next segment is a secret (an invitation, a share
 * link, a sign-in step): kept as `/join/…`, never with the token itself.
 * Mirrors the token routes of frontend/src/router.tsx.
 */
const SECRET_SEGMENT_ROUTES: ReadonlySet<string> = new Set([
  "join", "invite", "view", "embed", "static-share", "share", "present", "reset-password", "verify", "auth", "sso", "upload-page", "checkout-complete",
])

/** A path with every segment after a token route replaced, and long opaque segments too. */
export function redactPath(path: string): string {
  const parts = path.split("/")
  const out: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? ""
    const previous = (parts[i - 1] ?? "").toLowerCase()
    // A segment after a token route, or one that looks like a key (24+ characters of letters, digits, - and _).
    if (SECRET_SEGMENT_ROUTES.has(previous) || /^[A-Za-z0-9_-]{24,}$/.test(part)) out.push(part === "" ? "" : "…")
    else out.push(part)
  }
  return out.join("/")
}

/** A page URL of a Nodaro site, as host and path; null for any other site. */
export function ownPageOf(url: string | null | undefined): { readonly site: string; readonly path: string; readonly query: URLSearchParams } | null {
  if (!url) return null
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null
  const host = parsed.hostname.toLowerCase()
  if (!isOwnHost(host)) return null
  return { site: host.slice(0, 100), path: redactPath(parsed.pathname || "/").slice(0, PATH_MAX), query: parsed.searchParams }
}

export function arrivalOf(landingUrl: string, referrer: string | null | undefined): Arrival | null {
  const page = ownPageOf(landingUrl)
  if (!page) return null
  const q = page.query
  const clickIdKind = CLICK_ID_KINDS.find((k) => (q.get(k) ?? "").trim() !== "") ?? null
  const referrerHost = bounded(referrerHostOf(referrer), 100)
  const utm = {
    utmSource: bounded(q.get("utm_source"), TAG_MAX),
    utmMedium: bounded(q.get("utm_medium"), TAG_MAX),
    utmCampaign: bounded(q.get("utm_campaign"), TAG_MAX),
    utmTerm: bounded(q.get("utm_term"), TAG_MAX),
    utmContent: bounded(q.get("utm_content"), TAG_MAX),
  }
  const { channel, source } = channelOf({ ...utm, clickIdKind, referrerHost })
  return {
    site: page.site,
    landingPath: page.path,
    // One of our sites linking to another is no referrer of the visit (own-sites.ts).
    referrerHost: isOwnSite(referrerHost) ? null : referrerHost,
    ...utm,
    // Only Google's click id is kept: it is what joins the visit to the ad's keyword.
    gclid: clickIdKind === "gclid" ? bounded(q.get("gclid"), CLICK_ID_MAX) : null,
    clickIdKind,
    channel,
    source: bounded(source, TAG_MAX),
  }
}
