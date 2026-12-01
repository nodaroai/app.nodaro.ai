import { isOwnSite } from "../journey/own-sites.js"

const STAGING = /^next\./

/** The site a step is filed under, and whether its page was a staging copy (`next.`). */
export interface SiteOrigin {
  readonly site: string
  readonly staging: boolean
}

/**
 * The site a visitor step is filed under, from the request's `Origin`: its
 * host with the staging `next.` dropped and `www.nodaro.ai` folded into
 * `nodaro.ai`, and whether that `next.` was there. Null for a page that is not
 * one of ours (nothing is counted then). Read by the step route and by the
 * join at sign-up.
 */
export function siteOriginOf(originHeader: string | undefined): SiteOrigin | null {
  if (!originHeader) return null
  let host: string
  try {
    host = new URL(originHeader).hostname.toLowerCase()
  } catch {
    return null
  }
  if (!isOwnSite(host)) return null
  const staging = STAGING.test(host)
  const site = host.replace(STAGING, "")
  return { site: site === "www.nodaro.ai" ? "nodaro.ai" : site, staging }
}

/** The site alone (see siteOriginOf). */
export function siteOf(originHeader: string | undefined): string | null {
  return siteOriginOf(originHeader)?.site ?? null
}

/**
 * True when a step must not be counted on this backend: a staging page
 * (`next.`) reaching production. Staging shares production's database, so its
 * traffic would otherwise be counted as real. A staging backend counts its own
 * pages as staging, as before.
 */
export function isStagingPageOnProduction(env: string, origin: SiteOrigin | null): boolean {
  return env === "production" && origin?.staging === true
}
