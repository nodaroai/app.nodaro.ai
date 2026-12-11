/**
 * Which links this install owns, and what is left of any other link in what a
 * job's owner reads (decided 2026-12-10).
 *
 * A link to this install's own storage is ours to show. Any other link a run
 * handled (a provider's or a route's own download address, often signed) is
 * not: routed runs keep it out of their output (lib/routed-output-links.ts,
 * lib/private-plugins/routed-plugin-output.ts), and a failure's text keeps it
 * out of the words the owner reads (lib/job-failure.ts).
 *
 * No I/O and no heavy imports: the failure funnel loads this, and its static
 * graph is kept small on purpose (lib/job-failure.ts).
 */
import { isOurCdnUrl } from "./cdn-host.js"
import { isConfiguredStorageUrl } from "./own-storage-url.js"

/**
 * True when `url` is served by THIS install: the configured CDN origin or
 * fallback host (cloud), or the configured public-storage subtree (self-host
 * MinIO behind the app origin, which `isOurCdnUrl` cannot match because it is
 * http and path-scoped).
 *
 * Reads `process.env` rather than `../lib/config.js` for exactly the reason
 * `own-storage-url.ts` documents: neither variable carries a Zod transform, so
 * the env string IS the config value, and this module is imported by provider
 * code whose test suites partially `doMock` the config module (vitest throws
 * on an export a mock factory did not define). An env read has no mock
 * surface, so a retry gate can never be the thing that breaks an unrelated
 * suite.
 */
export function isOwnMediaUrl(url: string): boolean {
  return (
    isOurCdnUrl(url, process.env.R2_PUBLIC_URL ?? "", process.env.R2_PUBLIC_FALLBACK_DOMAIN ?? "") ||
    isConfiguredStorageUrl(url)
  )
}

/**
 * Whether `value` is one http(s) link and nothing else: the whole string, its
 * ends trimmed, with no whitespace inside and a URL that parses. A sentence
 * that starts like a link (`https://host/path more words`) is words, not a
 * link.
 */
export function isWebLink(value: string): boolean {
  const s = value.trim()
  if (!/^https?:\/\/\S+$/i.test(s)) return false
  try {
    new URL(s)
    return true
  } catch {
    return false
  }
}

/**
 * How an error names a link it could not read (decided 2026-12-10): one of
 * this install's own files as it is; any other without its query and
 * fragment, where a signed link keeps its signature and expiry. A link with
 * neither, or one that does not parse, is named as given. The failure funnel
 * then leaves a foreign link out of the text the owner reads altogether
 * (`withoutForeignLinksInText`); this keeps the secret part out of every
 * other place an error's text goes (logs, a worker's retries).
 */
export function linkForErrorText(url: string): string {
  if (isOwnMediaUrl(url)) return url
  try {
    const parsed = new URL(url)
    if (parsed.search === "" && parsed.hash === "") return url
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return url
  }
}

/**
 * True when `url` is on one of this install's own web origins (`PUBLIC_URL`,
 * `FLOW_PUBLIC_URL`): a page of ours a message may point to (a top-up, a
 * docs page). Read from `process.env` for the reason {@link isOwnMediaUrl}
 * gives.
 */
function isOwnSiteUrl(url: string): boolean {
  let origin: string
  try {
    origin = new URL(url).origin
  } catch {
    return false
  }
  return [process.env.PUBLIC_URL, process.env.FLOW_PUBLIC_URL].some((base) => {
    if (!base) return false
    try {
      return new URL(base).origin === origin
    } catch {
      return false
    }
  })
}

/**
 * Every string anywhere in the request `value`, but under a `__` key: those
 * are the platform's own notes on the job (the route's records,
 * `__alternateRoute` / `__videoRoute` / `__imageRouteRun`, among them), which
 * the run writes while it is in flight. They are not what the person sent, so
 * a link held there is not theirs to keep.
 */
export function requestStringsOf(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (typeof value === "string") into.add(value)
  else if (Array.isArray(value)) for (const v of value) requestStringsOf(v, into)
  else if (value !== null && typeof value === "object") {
    for (const [key, v] of Object.entries(value)) if (!key.startsWith("__")) requestStringsOf(v, into)
  }
  return into
}

/** A link by its host and path, without its query and fragment: the form two spellings of one link share. */
function linkHostAndPath(url: string): string | undefined {
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return undefined
  }
}

/**
 * The links a job's own request carried (decided 2026-12-11), each by its
 * host and path: every whole-string link anywhere in `request` but under a
 * `__` key ({@link requestStringsOf}), the same links a routed run's output
 * may keep (lib/routed-output-links.ts). A failure's text names such a link
 * without its query ({@link withoutForeignLinksInText}), so the owner can
 * tell which of their inputs failed.
 */
export function requestLinksOf(request: unknown): ReadonlySet<string> {
  const links = new Set<string>()
  for (const s of requestStringsOf(request)) {
    if (!isWebLink(s)) continue
    const key = linkHostAndPath(s.trim())
    if (key !== undefined) links.add(key)
  }
  return links
}

const NO_REQUEST_LINKS: ReadonlySet<string> = new Set()

/** What stands in a text for a link the owner may not read. */
export const WITHHELD_LINK = "[link]"

/** An http(s) link inside a text, up to the first space or quote. */
const LINK_IN_TEXT = /https?:\/\/[^\s"'<>`]+/gi

/** Punctuation that ends the sentence around a link rather than the link itself. */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}]+$/

/**
 * `text` with every http(s) link that is not this install's own (a file of
 * its storage, or a page on its own web origins) replaced by
 * {@link WITHHELD_LINK}, the words around it kept (`Failed to download:
 * [link] (403)`). A link the job's own request carried (`requestLinks`, from
 * {@link requestLinksOf}) stays readable without its query and fragment
 * (decided 2026-12-11: the owner can tell which of their inputs failed, and a
 * signed link's signature still stays out). The same string when it names no
 * such link.
 */
export function withoutForeignLinksInText(text: string, requestLinks: ReadonlySet<string> = NO_REQUEST_LINKS): string {
  return text.replace(LINK_IN_TEXT, (match) => {
    const trail = TRAILING_PUNCTUATION.exec(match)?.[0] ?? ""
    const link = trail ? match.slice(0, match.length - trail.length) : match
    if (isOwnMediaUrl(link) || isOwnSiteUrl(link)) return match
    const key = requestLinks.size > 0 ? linkHostAndPath(link) : undefined
    if (key !== undefined && requestLinks.has(key)) return `${linkForErrorText(link)}${trail}`
    return `${WITHHELD_LINK}${trail}`
  })
}

/** Whether `text` names a link {@link withoutForeignLinksInText} would not leave exactly as it is. */
export function namesForeignLinkInText(text: string): boolean {
  return withoutForeignLinksInText(text) !== text
}
