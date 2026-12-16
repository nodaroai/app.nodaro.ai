import {
  APP_WORD_FIELDS,
  MAX_APP_WORD,
  MAX_TILE_CLIPS,
  MAX_TILE_CLIP_KEY,
  MAX_TILE_CLIP_URL,
  MAX_TOOL_APPS,
  isToolAppId,
  type AppWordField,
} from "@nodaro/shared/runtime-config"
import type { SurfaceAppWords } from "./surface-profile.js"
import { canonicalLocaleId } from "./surface-locale-id.js"
import { uiStringTextProblem } from "./surface-strings.js"

/**
 * A white-label deployment's own words for its mini apps (`toolApps.words`)
 * and its own clips for the apps-first menus' tiles (`toolApps.clips`): what
 * is well formed, and a sentence for every entry that is not.
 *
 *     "toolApps": {
 *       "words": { "he": { "video-social": { "name": "…", "tagline": "…" } } },
 *       "clips": { "tile:video:createVideo": "https://media.example.com/clips/create.mp4" }
 *     }
 *
 * Pure: no file is read here. Two readers share these rules:
 *  - the profile schema, in every process, keeps what is well formed and
 *    warns about the rest (surface-profile-client-keys.ts), so a mistake here
 *    never makes a worker fall back to the stock profile;
 *  - the boot of every process that builds the app (the API server among
 *    them) refuses to start on any problem at all, and also checks every
 *    app, tile and language against the build's own lists
 *    (surface-tool-app-settings.ts). Words and clips only reach the pages,
 *    through /config.js; nothing on the server reads them.
 */

export interface ToolAppWordsRead {
  /** The well-formed words, by canonical language id, then app id. Absent when none is. */
  readonly words?: Record<string, Record<string, SurfaceAppWords>>
  /** One sentence per entry left out. */
  readonly problems: readonly string[]
}

export interface ToolAppClipsRead {
  /** The well-formed clips, by tile key. Absent when none is. */
  readonly clips?: Record<string, string>
  readonly problems: readonly string[]
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const quoted = (key: string): string => JSON.stringify(key)
const FIELDS: readonly string[] = APP_WORD_FIELDS
const FIELD_LIST = APP_WORD_FIELDS.join(", ")
const CLIP_FILE = /\.(mp4|webm|mov|m4v)$/i

/** Why `value` cannot be one of an app's words, or undefined when it can (trimmed, it is what the pages show). */
function wordProblem(value: unknown): string | undefined {
  if (typeof value !== "string") return "is not text"
  const word = value.trim()
  if (word === "") return "is empty"
  const length = Array.from(word).length
  if (length > MAX_APP_WORD) return `is ${length} characters long; the limit is ${MAX_APP_WORD}`
  // The pages draw a word as plain text: no markup, no control character, no {placeholder}.
  return uiStringTextProblem(word, [])
}

/** One app's words in one language: the four it may give, each checked alone. */
function appWords(where: string, raw: unknown, problems: string[]): SurfaceAppWords | undefined {
  if (!isPlainObject(raw)) {
    problems.push(`${where} must be an object { ${FIELD_LIST} } (any of the four)`)
    return undefined
  }
  const given = Object.keys(raw)
  if (given.length === 0) {
    problems.push(`${where} gives no word: give any of ${FIELD_LIST}, or leave the app out`)
    return undefined
  }
  const kept: [AppWordField, string][] = []
  for (const key of given) {
    if (!FIELDS.includes(key)) {
      problems.push(`${where}.${key} is not one of an app's words (${FIELD_LIST})`)
      continue
    }
    const problem = wordProblem(raw[key])
    if (problem) problems.push(`${where}.${key} ${problem}`)
    else kept.push([key as AppWordField, (raw[key] as string).trim()])
  }
  return kept.length > 0 ? Object.fromEntries(kept) : undefined
}

/**
 * `toolApps.words`: by language (an id the platform ships, any case: "pt-br"
 * is "pt-BR"), then app id. Every word given must be text, not empty, at most
 * `MAX_APP_WORD` characters and plain (no markup, no control character, no
 * `{placeholder}`). A language given twice (two spellings of one id) keeps
 * neither. Absent: nothing, no problem.
 */
export function readToolAppWords(raw: unknown): ToolAppWordsRead {
  if (raw === undefined) return { problems: [] }
  if (!isPlainObject(raw)) {
    return { problems: [`toolApps.words must be an object { <language>: { <app id>: { ${FIELD_LIST} } } }`] }
  }
  const problems: string[] = []
  const byLanguage = new Map<string, string[]>()
  for (const given of Object.keys(raw)) {
    const id = canonicalLocaleId(given)
    if (id === undefined) problems.push(`toolApps.words[${quoted(given)}]: ${quoted(given)} is not a language id (such as "en", "he" or "pt-BR")`)
    else byLanguage.set(id, [...(byLanguage.get(id) ?? []), given])
  }
  const words: Record<string, Record<string, SurfaceAppWords>> = {}
  for (const [locale, spellings] of byLanguage) {
    if (spellings.length > 1) {
      problems.push(`toolApps.words names ${locale} more than once (${spellings.map(quoted).join(", ")}): give each language once`)
      continue
    }
    const where = `toolApps.words[${quoted(spellings[0])}]`
    const apps = raw[spellings[0]]
    if (!isPlainObject(apps)) {
      problems.push(`${where} must be an object { <app id>: { ${FIELD_LIST} } }`)
      continue
    }
    const ids = Object.keys(apps)
    if (ids.length === 0) problems.push(`${where} names no app: name one, or leave the language out`)
    if (ids.length > MAX_TOOL_APPS) problems.push(`${where} names ${ids.length} apps; the limit is ${MAX_TOOL_APPS}`)
    const kept: Record<string, SurfaceAppWords> = {}
    for (const id of ids.slice(0, MAX_TOOL_APPS)) {
      if (!isToolAppId(id)) {
        problems.push(`${where}[${quoted(id)}]: ${quoted(id)} is not an app id (lowercase letters, digits and dashes, such as "video-social")`)
        continue
      }
      const own = appWords(`${where}[${quoted(id)}]`, apps[id], problems)
      if (own) kept[id] = own
    }
    if (Object.keys(kept).length > 0) words[locale] = kept
  }
  return Object.keys(words).length > 0 ? { words, problems } : { problems }
}

/** Why `value` cannot be a tile's clip, or undefined when it can. */
function clipProblem(value: unknown): string | undefined {
  if (typeof value !== "string") return "is not an address"
  if (value.length > MAX_TILE_CLIP_URL) return `is ${value.length} characters long; the limit is ${MAX_TILE_CLIP_URL}`
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return `${quoted(value)} is not an absolute address (an https address of a .mp4, .webm, .mov or .m4v file)`
  }
  if (url.protocol !== "https:") return `${quoted(value)} is not an https address`
  if (url.username !== "" || url.password !== "") return `${quoted(value)} carries a user name or a password`
  if (!CLIP_FILE.test(url.pathname)) return `${quoted(value)} is not a clip (a .mp4, .webm, .mov or .m4v file)`
  return undefined
}

/**
 * `toolApps.clips`: by tile key (1 to `MAX_TILE_CLIP_KEY` characters), each an
 * https address (no user name or password) of at most `MAX_TILE_CLIP_URL`
 * characters whose path names a .mp4, .webm, .mov or .m4v file. At most
 * `MAX_TILE_CLIPS`. Absent: nothing, no problem.
 */
export function readToolAppClips(raw: unknown): ToolAppClipsRead {
  if (raw === undefined) return { problems: [] }
  if (!isPlainObject(raw)) return { problems: ['toolApps.clips must be an object { <tile key>: "https://…/clip.mp4" }'] }
  const problems: string[] = []
  const entries = Object.entries(raw)
  if (entries.length > MAX_TILE_CLIPS) problems.push(`toolApps.clips names ${entries.length} clips; the limit is ${MAX_TILE_CLIPS}`)
  const kept: [string, string][] = []
  for (const [key, value] of entries.slice(0, MAX_TILE_CLIPS)) {
    const where = `toolApps.clips[${quoted(key)}]`
    if (key.length === 0 || key.length > MAX_TILE_CLIP_KEY) {
      problems.push(`${where}: a tile key is 1 to ${MAX_TILE_CLIP_KEY} characters (an app id, or tile:<world>:<tile>)`)
      continue
    }
    const problem = clipProblem(value)
    if (problem) problems.push(`${where} ${problem}`)
    else kept.push([key, value as string])
  }
  // Built from entries, so a key such as "__proto__" stays a key of its own, and the boot refuses it as a tile it does not know.
  return kept.length > 0 ? { clips: Object.fromEntries(kept), problems } : { problems }
}
