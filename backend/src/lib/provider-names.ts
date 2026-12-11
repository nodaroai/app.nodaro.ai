/**
 * The NAMES a deployment that hides its provider details (`HIDE_PROVIDER_DETAILS`,
 * lib/provider-details.ts) keeps out of the text it serves: a failure
 * sentence, a node's error, a run's error, a description written by the
 * platform. Off, every function here returns what it was given (the same
 * string, the same object), so nothing changes, byte for byte.
 *
 * Which names. Every provider the platform holds a key for is classified once
 * (`PROVIDER_NAMING`, typed over `PROVIDER_KEY_IDS`, so a new provider does
 * not compile until it is):
 *  - `hidden`: a provider that serves other makers' models (or a service the
 *    product never names): its name, the bare word before its domain, its
 *    domain and its other hosts are replaced. These are the names that say
 *    WHERE a generation ran.
 *  - `maker`: a provider whose name is the maker's name the product already
 *    shows beside its models and voices (the picker names them). Kept.
 *  - `platform`: the connection to the platform itself; its name is the
 *    deployment's branding, which the surface profile owns. Kept here.
 * A private plugin adds the names of the suppliers it talks to
 * (`PluginServices.providerNames`, adopted by the loader): this repository
 * names none of them.
 *
 * Replaced with {@link PROVIDER_NAME_STAND_IN} ("the provider"; "The provider"
 * where a sentence starts), a whole link or host included. A name inside an
 * identifier (`runway-kie`, `kie_task`) is left as it is: an id is not a
 * sentence, and rewriting it would break what reads it.
 *
 * The NAME OF A KEY's environment variable says which provider a deployment
 * holds a key for (`KIE_API_KEY`, `REPLICATE_API_TOKEN`, `FAL_KEY`), and the
 * word rule above never reaches inside it. So any name of that shape (upper
 * case, ending in _API_KEY, _API_TOKEN, _KEY, _TOKEN or _SECRET) reads
 * {@link PROVIDER_KEY_STAND_IN} ("Add the provider key in Install health"),
 * a list of them once; one inside a link is left as it is.
 *
 * For text the PLATFORM wrote. Never run it over a user's own content (a
 * prompt, a model's answer): the words are ordinary words too.
 */
import { ROUTE_SENTENCES_SHOWN } from "./alternate-route-request.js"
import { providerDetailsHidden } from "./provider-details.js"
import { PROVIDER_KEY_META, type ProviderKeyId } from "./provider-keys-runtime.js"

/** What a provider's name reads as where the details are hidden. */
export const PROVIDER_NAME_STAND_IN = "the provider"

/** What the name of a key's environment variable reads as where the details are hidden. */
export const PROVIDER_KEY_STAND_IN = `${PROVIDER_NAME_STAND_IN} key`

/**
 * The name of an environment variable that holds a key, by its shape (see the
 * module note). Case-sensitive: a lower-case word or a model id never
 * matches. Backquotes around it stay, so a served document keeps its markdown.
 */
const ENV_KEY_NAME = /(?<![\w-])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:API_KEY|API_TOKEN|KEY|TOKEN|SECRET)(?![\w-])/g

/** "the provider key, the provider key or the provider key" (a list of names that each read so): once. */
const KEY_STAND_IN_LIST = /\b(the provider key)(?:(?:\s*,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+)the provider key\b)+/gi

export type ProviderNaming = "hidden" | "maker" | "platform"

/** Every provider key, classified (see the module note). */
export const PROVIDER_NAMING: Readonly<Record<ProviderKeyId, ProviderNaming>> = {
  nodaro: "platform",
  kie: "hidden",
  replicate: "hidden",
  anthropic: "maker",
  gemini: "maker",
  elevenlabs: "maker",
  fal: "hidden",
  heygen: "maker",
  beeble: "maker",
  apify: "hidden",
}

/** The hosts a hidden provider serves from beyond its own domain (`whereToGet`): API and media hosts. */
const EXTRA_HOSTS: Readonly<Partial<Record<ProviderKeyId, readonly string[]>>> = {
  kie: ["aiquickdraw.com"],
  replicate: ["replicate.delivery"],
  fal: ["fal.run", "fal.media"],
}

const NAME_MAX = 60
const HOST_LIKE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i

/** Code points no shown name may hold: control, line-separator, bidirectional embedding, override and isolate characters. */
const NOT_IN_A_NAME: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x200e, 0x200f],
  [0x2028, 0x2029],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
]

/** Plain text a plugin may give as a name: 2 to 60 characters, none of {@link NOT_IN_A_NAME}. */
function isPlainName(value: unknown): value is string {
  if (typeof value !== "string") return false
  const trimmed = value.trim()
  if (trimmed.length < 2 || trimmed.length > NAME_MAX) return false
  return [...trimmed].every((char) => {
    const code = char.codePointAt(0) ?? 0
    return !NOT_IN_A_NAME.some(([from, to]) => code >= from && code <= to)
  })
}

let pluginNames: readonly string[] = []

/**
 * The loader's entry: the names a plugin's `services().providerNames` gives
 * (or none). Each must be plain text of 2 to 60 characters; anything else is
 * dropped (never a load failure). Replaces what an earlier load adopted.
 */
export function adoptPluginProviderNames(candidate: unknown): void {
  pluginNames = Array.isArray(candidate) ? [...new Set(candidate.filter(isPlainName).map((name) => name.trim()))] : []
}

/** The names a plugin gave, a copy. */
export function pluginProviderNames(): readonly string[] {
  return [...pluginNames]
}

interface NameSet {
  readonly words: readonly string[]
  readonly hosts: readonly string[]
}

/** The words and hosts replaced: every hidden provider's, then every plugin name. */
export function hiddenProviderNames(): NameSet {
  const words = new Set<string>()
  const hosts = new Set<string>()
  for (const [id, naming] of Object.entries(PROVIDER_NAMING) as Array<[ProviderKeyId, ProviderNaming]>) {
    if (naming !== "hidden") continue
    const meta = PROVIDER_KEY_META[id]
    words.add(meta.name)
    words.add(meta.name.split(".")[0]!)
    const domain = meta.whereToGet.trim().toLowerCase()
    if (HOST_LIKE.test(domain)) hosts.add(domain)
    for (const host of EXTRA_HOSTS[id] ?? []) hosts.add(host)
  }
  for (const name of pluginNames) {
    if (HOST_LIKE.test(name)) hosts.add(name.toLowerCase())
    else words.add(name)
  }
  return { words: [...words].filter((word) => word.length >= 2), hosts: [...hosts] }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

interface Matchers {
  readonly viaAside: RegExp
  readonly links: RegExp
  readonly hostNames: RegExp
  readonly words: RegExp
}

let cached: { key: string; matchers: Matchers } | null = null

function matchersFor(names: NameSet): Matchers {
  const key = JSON.stringify(names)
  if (cached?.key === key) return cached.matchers
  const hostAlternation = names.hosts.map(escapeRegExp).join("|") || "(?!)"
  // Longest first, so "KIE.ai" is taken whole before "KIE".
  const wordAlternation = [...names.words].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|") || "(?!)"
  const nameAlternation = [...names.words, ...names.hosts].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|") || "(?!)"
  const matchers: Matchers = {
    // The whitespace after it is captured, so an aside that opens the text leaves no space behind.
    viaAside: new RegExp(`\\s*\\(\\s*via\\s+(?:${nameAlternation})\\s*\\)(\\s*)`, "gi"),
    links: new RegExp(`\\b(?:https?|wss?)://(?:[a-z0-9-]+\\.)*(?:${hostAlternation})(?::\\d+)?(?:[/?#][^\\s"'<>)\\]]*)?`, "gi"),
    hostNames: new RegExp(`(?<![\\w.-])(?:[a-z0-9-]+\\.)*(?:${hostAlternation})(?![\\w-]|\\.[a-z0-9])`, "gi"),
    // A word followed by a dot and a LOWER-case letter or digit is a host or a dotted id, which
    // `replaceProviderNames` leaves; the case is checked there, since this pattern ignores it.
    words: new RegExp(`(?<![\\w-])(?:${wordAlternation})(?![\\w-])`, "gi"),
  }
  cached = { key, matchers }
  return matchers
}

/** "The provider" where a sentence starts, else "the provider". */
function standInAt(text: string, offset: number): string {
  const before = text.slice(0, offset)
  return before.trim() === "" || /[.!?:]\s+$/.test(before) ? "The provider" : PROVIDER_NAME_STAND_IN
}

/** Whether `offset` falls inside a link: the text since the last space holds a scheme. */
function inLink(text: string, offset: number): boolean {
  const token = text.slice(0, offset).split(/\s/).pop() ?? ""
  return token.includes("://")
}

/** `text` with every name replaced, whatever the setting (the rule itself, for the funnels and their tests). */
export function replaceProviderNames(text: string): string {
  const matchers = matchersFor(hiddenProviderNames())
  const swap = (pattern: RegExp) => (source: string) =>
    source.replace(pattern, (_match: string, offset: number, whole: string) => standInAt(whole, offset))
  // A sentence that only tells that a run was routed reads without the route.
  const withoutRoutes = ROUTE_SENTENCES_SHOWN.reduce((current, [said, shown]) => current.split(said).join(shown), text)
  // "Runway (via KIE)" → "Runway", "(via KIE) Runway" → "Runway": an aside that only names the provider goes whole.
  const withoutAside = withoutRoutes.replace(matchers.viaAside, (_match: string, after: string, offset: number, whole: string) =>
    whole.slice(0, offset).trim() === "" ? "" : after,
  )
  // "Add KIE_API_KEY in Install health" → "Add the provider key in Install health".
  const withoutKeys = withoutAside.replace(ENV_KEY_NAME, (match: string, offset: number, whole: string) =>
    inLink(whole, offset) ? match : `${standInAt(whole, offset)} key`,
  )
  const withoutHosts = [matchers.links, matchers.hostNames].reduce((current, pattern) => swap(pattern)(current), withoutKeys)
  // "KIE.Retry later" is a name; "kie.ai" or "kie.task_id" is a host or an id, left as it is.
  const replaced = withoutHosts.replace(matchers.words, (match: string, offset: number, whole: string) =>
    /^\.[a-z0-9]/.test(whole.slice(offset + match.length)) ? match : standInAt(whole, offset),
  )
  if (replaced === text) return text
  // "the KIE task" → "the the provider task": one article. Then a list of keys, once.
  const oneArticle = replaced.replace(/\b(the|a|an)\s+(the provider)\b/gi, (_m, article: string, standIn: string) =>
    /^[A-Z]/.test(article) ? `T${standIn.slice(1)}` : standIn,
  )
  return oneArticle.replace(KEY_STAND_IN_LIST, "$1")
}

/**
 * A sentence the platform wrote, as this deployment shows it: unchanged (the
 * same string) unless the deployment hides its provider details. Null and
 * undefined pass through.
 */
export function withoutProviderNames<T extends string | null | undefined>(text: T): T {
  if (typeof text !== "string" || text === "" || !providerDetailsHidden()) return text
  return replaceProviderNames(text) as T
}

/**
 * Every string inside a JSON value the PLATFORM wrote (a diagnostic payload, a
 * report), as this deployment shows it: the value as it came (the same
 * object) unless the deployment hides its provider details and a string
 * changes. Keys are kept; never mutates.
 */
export function withoutProviderNamesDeep<T>(value: T): T {
  if (!providerDetailsHidden()) return value
  return scrubDeep(value) as T
}

function scrubDeep(value: unknown): unknown {
  if (typeof value === "string") return value === "" ? value : replaceProviderNames(value)
  if (Array.isArray(value)) {
    const next = value.map(scrubDeep)
    return next.some((item, index) => item !== value[index]) ? next : value
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
    const next = entries.map(([key, item]) => [key, scrubDeep(item)] as const)
    return next.some(([, item], index) => item !== entries[index]![1]) ? Object.fromEntries(next) : value
  }
  return value
}
