import { config } from "../../lib/config.js"
import { googleJson, type FetchLike } from "../lib/site-analytics/google-api.js"
import { createTokenSource } from "../lib/site-analytics/google-token.js"
import { siteUrlOf } from "../lib/site-analytics/search-console.js"
import { resolveSetup, type SiteAnalyticsEnv } from "../lib/site-analytics/setup.js"
import { createTtlCache } from "../lib/site-analytics/ttl-cache.js"

/**
 * What people searched on Google before landing on a page, for a visit that
 * came from an organic Google result. Google does not pass the visitor's own
 * query, so this is Search Console's top queries for that landing page in the
 * week up to the visit: an ESTIMATE, and the panel says so.
 *
 * Read with the site-analytics service account (SITE_ANALYTICS_*). Null when
 * Search Console is not set up, the page is not in its site, or Google fails:
 * the panel then leaves the box out.
 */

export const ESTIMATE_DAYS = 7
export const ESTIMATE_QUERIES = 5
const CACHE_MS = 6 * 60 * 60_000

export type EstimatedQueries = (input: { readonly site: string; readonly landingPath: string; readonly at: string }) => Promise<string[] | null>

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

export function createEstimatedQueries(env: SiteAnalyticsEnv, deps: { fetch?: FetchLike; now?: () => number } = {}): EstimatedQueries {
  const fetch: FetchLike = deps.fetch ?? ((url, init) => globalThis.fetch(url, init))
  const setup = resolveSetup(env)
  const site = setup.searchConsoleSite
  const token = setup.account ? createTokenSource(setup.account, { fetch, now: deps.now }) : null
  const cache = createTtlCache<string[]>({ ttlMs: CACHE_MS, maxEntries: 500, now: deps.now })

  return async ({ site: host, landingPath, at }) => {
    if (!site || !token) return null
    const page = siteUrlOf(`https://${host}${landingPath}`, site)
    const visitMs = Date.parse(at)
    if (!page || !Number.isFinite(visitMs)) return null
    const endDate = isoDay(visitMs)
    const startDate = isoDay(visitMs - (ESTIMATE_DAYS - 1) * 86_400_000)
    try {
      const cached = await cache.get(`${page}|${endDate}`, async () => {
        const answer = await googleJson<{ rows?: Array<{ keys?: string[] }> }>(
          fetch,
          `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`,
          await token(),
          {
            startDate,
            endDate,
            dimensions: ["query"],
            dimensionFilterGroups: [{ filters: [{ dimension: "page", operator: "equals", expression: page }] }],
            dataState: "all",
            rowLimit: ESTIMATE_QUERIES,
          },
        )
        return (answer.rows ?? []).map((r) => r.keys?.[0] ?? "").filter((q) => q.length > 0)
      })
      return cached.value
    } catch {
      // An estimate is optional: Google's refusal leaves the box out.
      return null
    }
  }
}

let shared: EstimatedQueries | null = null

/** The deployment's, built on first use — never at import. */
export function estimatedQueries(): EstimatedQueries {
  shared ??= createEstimatedQueries({
    serviceAccountJson: config.SITE_ANALYTICS_SERVICE_ACCOUNT_JSON,
    ga4PropertyId: config.SITE_ANALYTICS_GA4_PROPERTY_ID,
    searchConsoleSite: config.SITE_ANALYTICS_SEARCH_CONSOLE_SITE,
  })
  return shared
}
