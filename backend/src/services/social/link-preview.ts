import { boundedPublicChunks } from "../../lib/safe-fetch-bytes.js"
import { safeFetch } from "../../lib/safe-fetch.js"
import { sniffInputType } from "../../lib/media-sniff.js"

/**
 * What a link's card shows: LinkedIn does not read the page itself for a post
 * made through its API, so its title, description and picture are read here.
 *
 * The page is any address a person typed. It is read only through the
 * SSRF-safe fetch, for a few seconds and up to a fixed size, and nothing in it
 * is run. A page that cannot be read still gives a card: its host as the title.
 */

const PAGE_TIMEOUT_MS = 8_000
/** The tags are in the page's head, so its beginning is enough. */
const PAGE_MAX_BYTES = 1_000_000
const PICTURE_TIMEOUT_MS = 10_000
const PICTURE_MAX_BYTES = 8_000_000
const TITLE_MAX = 200
const DESCRIPTION_MAX = 300
const PICTURE_TYPES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/gif"])

export interface LinkPreview {
  readonly title: string
  readonly description?: string
  readonly pictureUrl?: string
}

/** The address when it is one of a web page, else null. */
export function webAddress(raw: string | null | undefined): URL | null {
  try {
    const url = new URL((raw ?? "").trim())
    return url.protocol === "https:" || url.protocol === "http:" ? url : null
  } catch {
    return null
  }
}

const NAMED: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

function plain(value: string, max: number): string {
  const text = value
    .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (whole, hex?: string, dec?: string, name?: string) => {
      if (name) return NAMED[name.toLowerCase()] ?? whole
      const code = hex ? parseInt(hex, 16) : Number(dec)
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ""
    })
    .replace(/\s+/g, " ")
    .trim()
  return [...text].slice(0, max).join("")
}

/** More of one tag than any real one is long. */
const TAG_MAX = 6000

/** The page's `<meta>` values by name, the first of each. Reads each part of the page once, however it is written. */
function metaTags(html: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const part of html.split(/<meta\b/i).slice(1)) {
    // A ">" inside quotes does not end the tag.
    const tag = /^(?:[^>"']|"[^"]*"|'[^']*')*/.exec(part.slice(0, TAG_MAX))![0]
    const attrs = new Map(
      [...tag.matchAll(/([a-z:-]{1,40})\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => [m[1]!.toLowerCase(), m[2] ?? m[3] ?? ""]),
    )
    const name = (attrs.get("property") ?? attrs.get("name") ?? "").toLowerCase()
    const content = attrs.get("content")
    if (name && content && !found.has(name)) found.set(name, content)
  }
  return found
}

export function previewFrom(html: string, page: URL): LinkPreview {
  const meta = metaTags(html)
  const title = plain(meta.get("og:title") ?? meta.get("twitter:title") ?? /<title[^>]{0,500}>([^<]{1,2000})</i.exec(html)?.[1] ?? "", TITLE_MAX)
  const description = plain(meta.get("og:description") ?? meta.get("twitter:description") ?? meta.get("description") ?? "", DESCRIPTION_MAX)
  const picture = plain(meta.get("og:image") ?? meta.get("og:image:url") ?? meta.get("twitter:image") ?? "", 4000)
  const pictureUrl = picture && URL.canParse(picture, page) ? webAddress(new URL(picture, page).href)?.href : undefined
  return {
    title: title || page.host,
    ...(description ? { description } : {}),
    ...(pictureUrl ? { pictureUrl } : {}),
  }
}

/** The beginning of the page, or null when there is no page to read. */
async function readPage(url: string, timeoutMs: number): Promise<{ html: string; at: string } | null> {
  const res = await safeFetch(url, { timeoutMs, headers: { Accept: "text/html,application/xhtml+xml" } })
  const type = res.headers.get("content-type") ?? ""
  if (!res.ok || !/html/i.test(type)) {
    await res.body?.cancel().catch(() => {})
    return null
  }
  const chunks: Uint8Array[] = []
  let length = 0
  // Leaving the loop early cancels the download.
  for await (const chunk of (res.body ?? []) as AsyncIterable<Uint8Array>) {
    chunks.push(chunk)
    length += chunk.byteLength
    if (length >= PAGE_MAX_BYTES) break
  }
  const bytes = Buffer.concat(chunks)
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]+)/i.exec(bytes.subarray(0, 4096).toString("latin1"))?.[1]
  let html: string
  try {
    html = new TextDecoder(charset ?? "utf-8").decode(bytes)
  } catch {
    html = bytes.toString("utf8")
  }
  return { html, at: res.url || url }
}

/** The card of this page. Never throws: without a readable page it holds the host's name. */
export async function readLinkPreview(page: URL, maxMs = PAGE_TIMEOUT_MS): Promise<LinkPreview> {
  try {
    const read = await readPage(page.href, Math.min(PAGE_TIMEOUT_MS, maxMs))
    if (read) return previewFrom(read.html, webAddress(read.at) ?? page)
  } catch {
    // Unreachable, blocked or too slow: the host's name is the card.
  }
  return { title: page.host }
}

/** The card's picture, or null when it cannot be read or is not one LinkedIn takes. Never throws. */
export async function readPreviewPicture(url: string, maxMs = PICTURE_TIMEOUT_MS): Promise<{ bytes: Buffer; contentType: string } | null> {
  try {
    const chunks: Buffer[] = []
    for await (const chunk of boundedPublicChunks(url, { maxBytes: PICTURE_MAX_BYTES, timeoutMs: Math.min(PICTURE_TIMEOUT_MS, maxMs), label: "Image" })) {
      chunks.push(chunk)
    }
    const bytes = Buffer.concat(chunks)
    const contentType = sniffInputType(bytes, "image")?.contentType ?? ""
    return PICTURE_TYPES.has(contentType) ? { bytes, contentType } : null
  } catch {
    return null
  }
}
