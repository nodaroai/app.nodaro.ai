import { hidden, OTHER, withoutNames } from "./plain-words.js"

/**
 * Our own pages as they may be told of outside the admin's own screens: to an
 * assistant, to an admin's key, in the warehouse. A visit needs no account and
 * says itself which address it was at, so an address is whatever somebody typed:
 * a sentence to whoever reads it, a name, a number to call. Of a site only one of
 * ours is told, and of a path only its ids as ids and the words our addresses are
 * made of; any other part is a few letters that tell two pages apart and say
 * nothing else. Pure.
 */

const words = (text: string): readonly string[] => text.trim().split(/\s+/)

const SITES: ReadonlySet<string> = new Set(
  words("nodaro.ai www.nodaro.ai app.nodaro.ai studio.nodaro.ai voice.nodaro.ai person.nodaro.ai recast.nodaro.ai ext.nodaro.ai docs.nodaro.ai"),
)
const STAGING = /^next\./

/** The app's own (frontend/src/router.tsx): the test fails for one that is missing. */
const OF_THE_APP = `
  _gallery _pricing accessibility admin alerts analytics api app app-reports apps archived-runs audit auth authorize availability billing billing-admin blocks callback checkout-complete cli client-apps
  collections community-reports competitors complaints connected-apps content-restrictions copilot-gaps copyright-complaints credit-anomalies credit-audit deleted developer-apps editor embed executions
  explore free-grants gallery gallery-moderation header-versions hosted-deployments inspiration integrations job jobs join journey-funnel kie-credits library live-usage llm-models locations login mcp members
  minapps miniapps models motion-price-check my-files new nodaro-motion node-defaults numbers oauth org organizations people picker-gaps pipeline present pricing projects provider-safety remake-faults reports
  review runs scene3d settings setup shared signup site-analytics sso stuck-pipelines subscriptions templates topics trend-radar trends tutorial-categories tutorials usage users video-director video-remake
  video-route view w weekly workflows workspaces
`
/** The public site's and its docs'. */
const OF_THE_SITE = `
  about blog careers changelog compare contact cookies data-deletion developers dialogue docs features home image legal music node nodes open-source privacy refund research sdk security self-hosting speech
  status support terms use-cases video voice-studio editor podcast remake room translate split-into-layers
`
const LANGUAGES = "ar de en es fr he hi it ja ko nl pl pt pt-br ru tr uk zh"

const PARTS: ReadonlySet<string> = new Set(words(`${OF_THE_APP} ${OF_THE_SITE} ${LANGUAGES}`))

const ID = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}|…|:id)$/i
/** Enough that two pages of a day are never one. */
const LETTERS = 8
/** A longer address is told as far as that. */
const MAX_PARTS = 6

/** A site as it may be told: one of ours, and its staging. */
export const toldSite = (site: string): string => (SITES.has(site.replace(STAGING, "")) ? site : OTHER)

function toldPart(part: string): string {
  if (part === ":name") return part
  if (ID.test(part)) return ":id"
  const word = part.toLowerCase()
  return PARTS.has(word) ? word : hidden(word, LETTERS)
}

/** A path as it may be told. */
export function toldPath(path: string): string {
  const parts = withoutNames(path).split("/").filter((part) => part !== "")
  return `/${[...parts.slice(0, MAX_PARTS).map(toldPart), ...(parts.length > MAX_PARTS ? ["…"] : [])].join("/")}`
}

/** A page, as host and path, as it may be told. */
export function toldPage(page: string): string {
  const at = page.indexOf("/")
  return at < 0 ? OTHER : `${toldSite(page.slice(0, at))}${toldPath(page.slice(at))}`
}
