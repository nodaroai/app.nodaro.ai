import { isToolAppId } from "./tool-app-id.js"

/**
 * A white-label deployment's own words for its mini apps (`toolApps.words`)
 * and its own clips for the apps-first menus' tiles (`toolApps.clips`), as a
 * page receives them in `/config.js`. Structural vocabulary only: the field
 * names, their limits and the shape of an address. The platform's schema
 * checks every entry against the apps and tiles the deployment's build knows
 * and refuses to boot on one it does not (backend
 * lib/surface-tool-app-settings.ts); this module only hands a reader what is
 * well formed.
 */

/** An app's four words a deployment may replace, each on its own. */
export const APP_WORD_FIELDS = ["name", "tagline", "use", "get"] as const
export type AppWordField = (typeof APP_WORD_FIELDS)[number]

/** The longest any one of an app's words may be, in characters. */
export const MAX_APP_WORD = 400

/**
 * A deployment's own words for one mini app in one language: its name, its
 * one line (`tagline`), when to use it (`use`) and what you get (`get`). Each
 * one given replaces the platform's word wherever the app is named; a word
 * left out keeps the platform's own.
 */
export interface SurfaceAppWords {
  readonly name?: string
  readonly tagline?: string
  readonly use?: string
  readonly get?: string
}

/** `toolApps.words`: by interface-language id ("en", "he", "pt-BR"…), then app id. */
export type SurfaceToolAppWords = Readonly<Record<string, Readonly<Record<string, SurfaceAppWords>>>>

/** The most clips `toolApps.clips` may name, the longest a key and an address may be. */
export const MAX_TILE_CLIPS = 200
export const MAX_TILE_CLIP_KEY = 80
export const MAX_TILE_CLIP_URL = 2048

/** The files a tile's clip may be. */
const TILE_CLIP_FILE = /\.(mp4|webm|mov|m4v)$/i

/**
 * Whether `value` may be a tile's clip: an https address (no user name or
 * password in it) of at most `MAX_TILE_CLIP_URL` characters whose path names
 * a `.mp4`, `.webm`, `.mov` or `.m4v` file, any case.
 */
export function isTileClipAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_TILE_CLIP_URL) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return url.protocol === "https:" && url.username === "" && url.password === "" && TILE_CLIP_FILE.test(url.pathname)
}

/** One of an app's words as a page may show it: text that is not blank, trimmed, at most `MAX_APP_WORD` characters. */
export function appWordOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const word = value.trim()
  return word.length > 0 && Array.from(word).length <= MAX_APP_WORD ? word : undefined
}

type Rec = Readonly<Record<string, unknown>>
const isRecord = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value)
const entriesOf = (value: unknown): [string, unknown][] => (isRecord(value) ? Object.entries(value) : [])

/** One app's words: each of the four kept when it is such a word (`appWordOf`), any other key not read. */
function oneAppWordsOf(value: unknown): SurfaceAppWords {
  if (!isRecord(value)) return {}
  const kept = APP_WORD_FIELDS.flatMap((field): [AppWordField, string][] => {
    const word = Object.hasOwn(value, field) ? appWordOf(value[field]) : undefined
    return word === undefined ? [] : [[field, word]]
  })
  return Object.fromEntries(kept)
}

/**
 * `toolApps.words`, as a page reads it: by language (a key that is not empty
 * text), then app id (`isToolAppId`). An app keeps the words it gives that
 * are such words; an app with none kept goes, and so does a language with no
 * app kept. Anything else, none. Built from entries, so a `"__proto__"` key is
 * an ordinary key.
 */
export function toolAppWordsOf(value: unknown): SurfaceToolAppWords {
  const languages = entriesOf(value).flatMap(([locale, apps]): [string, Readonly<Record<string, SurfaceAppWords>>][] => {
    if (locale.length === 0) return []
    const kept = entriesOf(apps).flatMap(([id, words]): [string, SurfaceAppWords][] => {
      if (!isToolAppId(id)) return []
      const own = oneAppWordsOf(words)
      return Object.keys(own).length > 0 ? [[id, own]] : []
    })
    return kept.length > 0 ? [[locale, Object.fromEntries(kept)]] : []
  })
  return Object.fromEntries(languages)
}

/**
 * `toolApps.clips`, as a page reads it: by tile key (1 to `MAX_TILE_CLIP_KEY`
 * characters), each an address `isTileClipAddress` accepts. The first
 * `MAX_TILE_CLIPS` kept; one left out takes no place among them.
 */
export function toolAppClipsOf(value: unknown): Readonly<Record<string, string>> {
  const kept = entriesOf(value)
    .filter((entry): entry is [string, string] => entry[0].length >= 1 && entry[0].length <= MAX_TILE_CLIP_KEY && isTileClipAddress(entry[1]))
    .slice(0, MAX_TILE_CLIPS)
  return Object.fromEntries(kept)
}
