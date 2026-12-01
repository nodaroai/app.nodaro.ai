import { deviceCategoryOf } from "../billing/analytics/visit-ids.js"

/**
 * A crawler's name: a word ending in "bot" (Googlebot, bingbot, AhrefsBot, a
 * bare "bot", ".../bot.html") — but not the phone maker Cubot, whose models
 * name themselves CUBOT in the User-Agent.
 */
const BOT_NAME = /(?<!cu)bot\b/i

/** Other words a crawler, a script or an automated browser puts in its User-Agent. */
const BOT_WORDS =
  /crawl|spider|slurp|headless|lighthouse|preview|python|curl|wget|httpclient|phantom|puppeteer|playwright|selenium|monitor|ChatGPT-User|Perplexity-User|meta-externalagent|Google-InspectionTool|facebookexternalhit/i

/**
 * Whether a request is more likely a program than a person, so its step is not
 * counted. Anything that is not a browser (no `Mozilla/` opening) is one, and so
 * is a browser that names itself a crawler, an AI agent's fetcher or an
 * automated browser.
 */
export function isLikelyBot(userAgent: string | undefined): boolean {
  if (deviceCategoryOf(userAgent) === null) return true
  const ua = userAgent ?? ""
  return BOT_NAME.test(ua) || BOT_WORDS.test(ua)
}
