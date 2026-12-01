/**
 * Nodaro's own sites, in one list. Pure.
 *
 * Two readers ask it:
 * - Where a visit came from (`channelOf`, `arrivalOf`): a link from one of
 *   these sites to another (the site to the app) is no arrival. Any other
 *   address under nodaro.ai is not taken as ours there: a subdomain can serve
 *   pages that are not one of our sites, and a visitor who comes from it is a
 *   referral, not someone already here.
 * - Which sites the pages told outside the admin's own screens may name
 *   (ee/analytics/own-pages.ts): any other is "other".
 *
 * Each site's staging copy (`next.` in front of it) is one of ours too.
 *
 * The pages a visit saw are recorded for any address under nodaro.ai
 * (`isOwnHost`), so a new site's visits are kept from its first day. Until it
 * joins this list, a visitor who comes from it shows on the channel numbers as
 * a referral from its address, which names it.
 */
export const OWN_SITES: ReadonlySet<string> = new Set([
  "nodaro.ai",
  "www.nodaro.ai",
  "app.nodaro.ai",
  "flow.nodaro.ai",
  "tools.nodaro.ai",
  "studio.nodaro.ai",
  "voice.nodaro.ai",
  "person.nodaro.ai",
  "recast.nodaro.ai",
  "ext.nodaro.ai",
  "docs.nodaro.ai",
])

const STAGING = /^next\./

/** One of our sites or its staging copy, given its host in lower case. */
export function isOwnSite(host: string | null | undefined): boolean {
  return typeof host === "string" && OWN_SITES.has(host.replace(STAGING, ""))
}
