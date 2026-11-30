import { channelOf } from "../journey/channel.js"
import { isChannelSlug, UNKNOWN_TOUCH_KEY } from "../journey/touch-source.js"
import { hidden, isHiddenTag, isPlainWord, OTHER } from "./plain-words.js"

/**
 * Where somebody came from, as it may be told outside the admin's own screens. A
 * campaign's tag and the site a visit came from are whatever somebody put in a
 * link or called a site: an address, a number to call, a sentence, an instruction
 * to whoever reads it. One that is made of the words below says nothing but where
 * a visit came from, and so does one that many accounts came by; any other is a
 * few letters that tell two of them apart. Pure.
 */

const words = (text: string): readonly string[] => text.trim().split(/\s+/)

const PLACES = `
  google bing yahoo yandex baidu duckduckgo ecosia brave naver chatgpt openai perplexity gemini bard claude anthropic copilot microsoft deepseek grok meta you phind mistral
  facebook fb instagram ig x twitter t linkedin lnkd reddit tiktok pinterest threads discord telegram tg whatsapp wa youtube yt youtu vimeo twitch producthunt hackernews ycombinator news github gitlab medium
  substack quora slack snapchat snap gmail outlook mail stackoverflow devto hashnode appsumo capterra g2 alternativeto futurepedia theresanaiforthat futuretools toolify betalist indiehackers
  nodaro studio com ai io org net co app dev www m l lm be tv gg
`
const MEDIUMS = `
  cpc cpm cpa cpv cpl cps ppc paid social email e newsletter organic referral affiliate affiliates display banner video retargeting remarketing push sms qr link links web search shopping direct none other unknown unassigned
  post posts story stories reel reels short shorts ad ads bio profile comment dm group community forum blog article docs podcast webinar event meetup conference partner partners influencer creator creators ugc pr press
  seo sem smm pc desktop mobile tablet phone ios android windows mac linux chrome safari firefox edge extension ext
`
const CAMPAIGNS = `
  brand branded generic nonbrand competitor competitors launch release update announcement promo promotion sale sales offer offers discount coupon code free trial beta waitlist welcome onboarding winback reactivation upsell
  renewal survey feedback holiday holidays black friday cyber monday christmas xmas new year valentine valentines easter mothers fathers day summer spring autumn fall winter school test tests control variant version
  a b c d v lookalike lal broad interest keyword keywords exact phrase match performance max pmax prospecting awareness traffic conversion conversions lead leads signup signups purchase install installs demo tutorial guide
  ai image images photo photos picture music audio voice speech film films movie trailer clip clips avatar character characters workflow workflows editor generator maker tool tools api sdk mcp cli agent agents template templates
  us usa uk gb eu il israel de germany fr france es spain italy br brazil jp japan kr korea india ca canada au australia nl mx latam emea apac mena ww global intl en english he hebrew pt ja ko german french spanish
  jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december q q1 q2 q3 q4 h1 h2 w d week month daily weekly monthly
  top bottom middle funnel tof mof bof hero header footer sidebar feed home page pages landing lp cta button main
`
const WORDS: ReadonlySet<string> = new Set(words(`${PLACES} ${MEDIUMS} ${CAMPAIGNS}`))

const MAX_LETTERS = 60
const MAX_PARTS = 5
const YEAR = /^20\d\d$/
const NUMBER = /^\d+$/

/** A year, a year and a month, or one short number: more digits are somebody's number, however they are parted. */
function areOfACampaign(numbers: readonly string[]): boolean {
  if (numbers.length === 0) return true
  if (numbers.length === 1) return (numbers[0] ?? "").length <= 3 || YEAR.test(numbers[0] ?? "")
  return numbers.length === 2 && numbers.some((n) => YEAR.test(n)) && numbers.some((n) => n.length <= 2)
}

/** Whether a tag is made of known words alone. */
export function isOfKnownWords(value: string): boolean {
  const parts = value.toLowerCase().split(/[\s._+-]+/)
  if (value.length > MAX_LETTERS || parts.length > MAX_PARTS || parts.some((p) => p === "")) return false
  const numbers = parts.filter((p) => NUMBER.test(p))
  return areOfACampaign(numbers) && parts.every((p) => NUMBER.test(p) || WORDS.has(p) || /^[vqwd]\d{1,2}$/.test(p))
}

/** A tag as it may be told. */
export const toldTag = (value: string): string => (isOfKnownWords(value) || isHiddenTag(value) ? value : hidden(value))

/** Words of another tool's own, as they may be told. */
export const toldWords = (value: string): string => (isOfKnownWords(value) ? value : OTHER)

/** The site a visit came from, as it may be told: by the name it is listed by, or when it is made of known words. */
export function toldHost(host: string): string {
  if (isOfKnownWords(host) || isHiddenTag(host)) return host
  const { channel, source } = channelOf({ referrerHost: host })
  return channel !== "referral" && source !== null && isOfKnownWords(source) ? source : hidden(host)
}

// ── A source's key ───────────────────────────────────────────────────────────
/** So many accounts, each older than that, came by it: it is nobody's message. */
const MANY = 10
const OLD_DAYS = 30
const DAY_MS = 86_400_000

function toldKey(key: string, many: ReadonlySet<string>): string {
  const at = key.indexOf(":")
  const channel = at < 0 ? key : key.slice(0, at)
  if (key === UNKNOWN_TOUCH_KEY) return key
  if (!isChannelSlug(channel)) return OTHER
  if (at < 0) return channel
  const tag = key.slice(at + 1)
  return `${channel}:${many.has(key) && isPlainWord(tag) ? tag : toldHost(tag)}`
}

/** The sources many accounts came by that were not made for it. */
function manyCameBy(keys: ReadonlyMap<string, string>, signedUp: ReadonlyMap<string, string>, now: number): ReadonlySet<string> {
  const counts = new Map<string, number>()
  for (const [id, key] of keys) {
    const at = Date.parse(signedUp.get(id) ?? "")
    if (at <= now - OLD_DAYS * DAY_MS) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return new Set([...counts].filter(([, n]) => n >= MANY).map(([key]) => key))
}

/** The source of each account as it may be told: two that may not stay two. `signedUp`: when each account was made. */
export function toldSources(keys: ReadonlyMap<string, string>, signedUp: ReadonlyMap<string, string>, now: number): ReadonlyMap<string, string> {
  const many = manyCameBy(keys, signedUp, now)
  return new Map([...keys].map(([id, key]) => [id, toldKey(key, many)]))
}
