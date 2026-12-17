// @reads-none reads only the operator's profile and the build's own key lists (frontend/dist/, build output no commit holds)
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { APP_WORD_FIELDS } from "@nodaro/shared/runtime-config"
import { canonicalLocaleId } from "./surface-locale-id.js"
import { readRawSurfaceProfile } from "./surface-profile-raw.js"
import { surfaceGateOpen, type SurfaceProfile } from "./surface-profile.js"
import { RUNTIME_SURFACE_MAX_BYTES, renderRuntimeSurface, type RuntimeSurfaceRender } from "./surface-profile-runtime-config.js"
import { FRONTEND_BUILD_DIR, readUiStringManifest } from "./surface-strings.js"
import { readToolAppClips, readToolAppWords } from "./surface-tool-app-words.js"

/**
 * The boot check of a deployment's own words for its mini apps
 * (`toolApps.words`) and clips for its header's tiles (`toolApps.clips`).
 * Every process keeps what is well formed and warns about the rest
 * (surface-tool-app-words.ts). buildApp refuses to start on any problem at
 * all, so a deployment never runs with a word or a clip it did not mean: the
 * API server refuses, and so does every process that builds the app (on Cloud
 * the video worker that loads the private plugins, and the video director).
 * A problem is any of these:
 *  - an entry is not well formed (surface-tool-app-words.ts says how);
 *  - a word is in a language no page of this build is shown in (the
 *    languages its key manifests list);
 *  - a word names an app this build does not know: known apps are the ones
 *    the header's menus draw (`apps` in the header package's key list) and
 *    the ones the tools app serves (an id whose four words its key manifest
 *    names);
 *  - a clip names a tile the header's menus do not draw (`tiles`);
 *  - with them, /config.js would pass its limit, or would keep under it only
 *    by leaving out the deployment's `strings`.
 * With neither key set, nothing is read and nothing is refused, so every
 * other deployment boots exactly as before. Community ignores the profile,
 * and so does this check.
 */

/** Beside the build: the header package's apps and tiles, copied from its `app-keys.json` by the build (frontend/src/ee/shell/header-module-plugin.ts). */
export const SHELL_APP_KEYS_FILE = "shell-app-keys.json"

export interface ShellAppKeys {
  readonly apps: readonly string[]
  readonly tiles: readonly string[]
}

export type ShellAppKeysRead = { readonly keys: ShellAppKeys } | { readonly problem: string }
export type ToolsAppIdsRead = { readonly ids: readonly string[]; readonly locales: readonly string[] } | { readonly problem: string }
export type FlowLocalesRead = { readonly locales: readonly string[] } | { readonly problem: string }

/** The lists a deployment's words and clips are checked against. */
export interface ToolAppKeyLists {
  readonly shell: ShellAppKeysRead
  readonly tools: ToolsAppIdsRead
  /** This app's languages (its key manifest's `locales`, the platform's languages). */
  readonly flow: FlowLocalesRead
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string")
const quoted = (key: string): string => JSON.stringify(key)

/** The header's apps and tiles as this build carries them, or why there are none. Never throws. */
export function readShellAppKeys(dir: string = FRONTEND_BUILD_DIR): ShellAppKeysRead {
  let text: string
  try {
    text = readFileSync(join(dir, SHELL_APP_KEYS_FILE), "utf8")
  } catch {
    return { problem: `the build carries no ${SHELL_APP_KEYS_FILE} (the header's apps and tiles)` }
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { problem: `${SHELL_APP_KEYS_FILE} is not valid JSON` }
  }
  if (!isPlainObject(value) || !isStringList(value.apps) || !isStringList(value.tiles)) {
    return { problem: `${SHELL_APP_KEYS_FILE} is not { "apps": [...], "tiles": [...] }` }
  }
  return { keys: { apps: value.apps, tiles: value.tiles } }
}

/**
 * The tools app's mini apps as this build carries them: each id whose four
 * words (`apps.<id>.name`, `.tagline`, `.use` and `.get`) the tools key
 * manifest names. Or why there are none: a deployment that composes no tools
 * app carries no manifest. Never throws.
 */
export function readToolsAppIds(dir: string = FRONTEND_BUILD_DIR): ToolsAppIdsRead {
  const read = readUiStringManifest("tools", dir)
  if (!("manifest" in read)) return { problem: read.problem }
  const keys = read.manifest.keys
  const ids = Object.keys(keys).flatMap((key) => {
    const id = /^apps\.([a-z0-9][a-z0-9-]*)\.name$/.exec(key)?.[1]
    return id !== undefined && APP_WORD_FIELDS.every((field) => Object.hasOwn(keys, `apps.${id}.${field}`)) ? [id] : []
  })
  return { ids, locales: read.manifest.locales }
}

/** The languages this app's pages are shown in: its key manifest's `locales` (the build writes its platform languages there). Never throws. */
export function readFlowLocales(dir: string = FRONTEND_BUILD_DIR): FlowLocalesRead {
  const read = readUiStringManifest("flow", dir)
  return "manifest" in read ? { locales: read.manifest.locales } : { problem: read.problem }
}

/**
 * Each language the well-formed words name that no page of this build is
 * shown in: the languages are the ones the key manifests list (this app's and
 * the tools app's), so a word is never kept in a language nothing shows.
 */
function unknownLanguages(words: Record<string, unknown>, lists: ToolAppKeyLists): string[] {
  const read = [lists.flow, lists.tools].flatMap((list) => ("locales" in list ? [list.locales] : []))
  if (read.length === 0) return ["toolApps.words cannot be checked: the build carries no key manifest to read its languages from"]
  const known = [...new Set(read.flat().flatMap((locale) => canonicalLocaleId(locale) ?? []))]
  return Object.keys(words)
    .filter((locale) => !known.includes(locale))
    .map((locale) => `toolApps.words[${quoted(locale)}]: no page of this build is shown in ${locale}; its languages are ${known.join(", ")}`)
}

/**
 * Each app the well-formed words name that this build does not know. An app
 * is known when either list names it, so a list that could not be read can
 * only refuse an app, never let one through: with neither, nothing can be
 * checked and the words are refused whole.
 */
function unknownApps(words: Record<string, Record<string, unknown>>, lists: ToolAppKeyLists): string[] {
  const { shell, tools } = lists
  if ("problem" in shell && "problem" in tools) return [`toolApps.words cannot be checked: ${shell.problem}, and the tools app's list could not be read (${tools.problem})`]
  const known = new Set([...("keys" in shell ? shell.keys.apps : []), ...("ids" in tools ? tools.ids : [])])
  const unread = [
    ...("problem" in shell ? [`the header's list could not be read: ${shell.problem}`] : []),
    ...("problem" in tools ? [`the tools app's list could not be read: ${tools.problem}`] : []),
  ]
  const note = unread.length > 0 ? ` (${unread.join("; ")})` : ""
  return Object.entries(words).flatMap(([locale, apps]) =>
    Object.keys(apps)
      .filter((id) => !known.has(id))
      .map((id) => `toolApps.words[${quoted(locale)}][${quoted(id)}]: no app ${quoted(id)} in this build${note}; its apps are ${[...known].join(", ")}`),
  )
}

/** Each tile the well-formed clips name that the header's menus do not draw. */
function unknownTiles(clips: Record<string, string>, shell: ShellAppKeysRead): string[] {
  if ("problem" in shell) return [`toolApps.clips cannot be checked: ${shell.problem}`]
  const known = new Set(shell.keys.tiles)
  return Object.keys(clips)
    .filter((key) => !known.has(key))
    .map((key) => `toolApps.clips[${quoted(key)}]: no tile ${quoted(key)} in this build's header; its tiles are ${shell.keys.tiles.join(", ")}`)
}

/**
 * Every problem with `toolApps.words` and `toolApps.clips` as the profile
 * gives them (`toolApps` raw, before the schema read it), against `lists`.
 * Empty when neither is given. Pure.
 */
export function toolAppSettingsProblems(toolApps: unknown, lists: ToolAppKeyLists): string[] {
  if (!isPlainObject(toolApps)) return []
  const problems: string[] = []
  if (toolApps.words !== undefined) {
    const { words, problems: own } = readToolAppWords(toolApps.words)
    problems.push(...own, ...(words ? [...unknownLanguages(words, lists), ...unknownApps(words, lists)] : []))
  }
  if (toolApps.clips !== undefined) {
    const { clips, problems: own } = readToolAppClips(toolApps.clips)
    problems.push(...own, ...(clips ? unknownTiles(clips, lists.shell) : []))
  }
  return problems
}

/** Why the printed surface cannot carry the words and clips, or undefined when it can. */
export function surfaceSizeProblem(printed: string): string | undefined {
  const bytes = Buffer.byteLength(printed, "utf8")
  if (bytes <= RUNTIME_SURFACE_MAX_BYTES) return undefined
  return `with toolApps.words and toolApps.clips the surface /config.js carries is ${bytes} bytes, over its ${RUNTIME_SURFACE_MAX_BYTES}-byte limit: shorten the words or name fewer clips`
}

/** Why the words and clips cannot be carried: with them, /config.js has room for the deployment's `strings` no longer. */
export function stringsCrowdedOutProblem(bytesWithStrings: number): string {
  return (
    `with toolApps.words and toolApps.clips the surface /config.js carries would be ${bytesWithStrings} bytes with the deployment's strings, ` +
    `over its ${RUNTIME_SURFACE_MAX_BYTES}-byte limit, so every strings override would be left out (without them, they fit): ` +
    "shorten the words, name fewer clips or shorten the strings"
  )
}

/** The configured profile without `toolApps.words` and `toolApps.clips`: what /config.js would carry if neither were set. */
function withoutToolAppSettings(profile: SurfaceProfile): SurfaceProfile {
  if (!profile.toolApps) return profile
  const { words: _words, clips: _clips, ...toolApps } = profile.toolApps
  return { ...profile, toolApps }
}

/** The surface /config.js is written with, the configured profile reshaped by `shape` (surface-profile-runtime-config.ts). */
export type RenderRuntimeSurface = (shape?: (profile: SurfaceProfile) => SurfaceProfile) => RuntimeSurfaceRender

/**
 * Why /config.js cannot carry the words and clips: past its limit with them,
 * or under it only because the deployment's `strings` were left out. The
 * strings are the words' and clips' doing only when they fit without them;
 * strings too large on their own are left out with a warning, as before.
 */
function sizeProblems(render: RenderRuntimeSurface): string[] {
  const surface = render()
  const tooBig = surfaceSizeProblem(surface.text)
  if (tooBig !== undefined) return [tooBig]
  if (surface.bytesWithStrings === undefined) return []
  return render(withoutToolAppSettings).bytesWithStrings === undefined ? [stringsCrowdedOutProblem(surface.bytesWithStrings)] : []
}

export interface ToolAppSettingsBootSources {
  /** `NODARO_SURFACE_PROFILE` as set. */
  readonly profile?: string
  /** The build the lists and the key manifests are read from. */
  readonly dir?: string
  /** The render of /config.js's surface; by default the one /config.js is written with, over the build's key manifests. */
  readonly render?: RenderRuntimeSurface
}

/**
 * Every reason the app must not boot over `toolApps.words` and
 * `toolApps.clips`. Empty when the profile gives neither, when it did not
 * load (H8 refuses that boot on its own), and in community. The build's lists
 * are read, and the surface rendered, only when one of them is given.
 */
export function toolAppSettingsBootProblems(sources: ToolAppSettingsBootSources = {}): string[] {
  if (!surfaceGateOpen()) return []
  const raw = readRawSurfaceProfile(sources.profile ?? process.env.NODARO_SURFACE_PROFILE)
  if (raw === undefined || !raw.ok || !isPlainObject(raw.value)) return []
  const toolApps = raw.value.toolApps
  if (!isPlainObject(toolApps) || (toolApps.words === undefined && toolApps.clips === undefined)) return []
  const dir = sources.dir ?? FRONTEND_BUILD_DIR
  const problems = toolAppSettingsProblems(toolApps, { shell: readShellAppKeys(dir), tools: readToolsAppIds(dir), flow: readFlowLocales(dir) })
  const render: RenderRuntimeSurface = sources.render ?? ((shape) => renderRuntimeSurface((product) => readUiStringManifest(product, dir), shape))
  return [...problems, ...sizeProblems(render)]
}

/**
 * buildApp's refusal: exit 1, printing every problem `toolAppSettingsBootProblems`
 * finds, or nothing at all when there is none.
 */
export function exitOnToolAppSettingsProblems(sources: ToolAppSettingsBootSources = {}): void {
  const problems = toolAppSettingsBootProblems(sources)
  if (problems.length === 0) return
  console.error(
    `[surface-profile] FATAL: toolApps.words / toolApps.clips cannot be used as set (${problems.length}). ` +
      `Refusing to boot. Fix the profile and redeploy:\n  - ${problems.join("\n  - ")}`,
  )
  process.exit(1)
}
