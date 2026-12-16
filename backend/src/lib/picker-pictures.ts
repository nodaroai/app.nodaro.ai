import { config } from "./config.js"
import { isOurCdnUrl } from "./cdn-host.js"
import { isSitePath, siteBaseProblem, sitePicturePathProblem } from "./site-picture-path.js"

/**
 * A deployment's own pictures for picker options, shown when its surface
 * profile says `catalogs.images: "own"` (decided 2026-11-11/12).
 *
 * A content-free registry: a deployment registers into it at its composition
 * root (a deployment overlay's `register()`, lib/overlay/load.ts), the same
 * way it registers preset packs and catalog packs. The platform registers
 * nothing, so with no overlay every catalog reply is exactly what it was
 * before this seam existed. Only lib/picker-images.ts — the one place that
 * decides which pictures a catalog reply carries — reads it for serving, and
 * lib/picker-pictures-check.ts checks it at boot (picker-images-totality.test.ts).
 *
 * Which value of `catalogs.images` shows what: `"own"` shows these and nothing
 * else (an option without one shows no picture); `"none"` shows none of them;
 * `"default"` shows the platform's pictures and ignores these.
 */
export interface PickerPictureEntry {
  /** The picker catalog's id, e.g. "style" or "person" (a catalog of `GET /v1/picker-catalogs`). */
  readonly catalogId: string
  /** The option's id in that catalog, e.g. "film-noir". */
  readonly optionId: string
  /**
   * The option's picture: a path on this site, for a file the deployment ships
   * in its own build (`/brand/style/film-noir.webp`, lib/site-picture-path.ts),
   * or an absolute https address on this install's media host.
   */
  readonly pictureUrl: string
  /**
   * Its enlarged version, shown where a picker shows a larger picture of the
   * option; either form, like the picture. Optional: without one, the picture
   * serves there too.
   */
  readonly enlargedPictureUrl?: string
  /**
   * A short clip of the option, played over its picture wherever the picker
   * shows it (the tile and the enlarged view): looping, muted, only while it
   * is on screen, the picture staying until the clip plays and whenever it
   * cannot. An absolute https address of a clip (`.mp4`, `.webm`, `.mov` or
   * `.m4v`) on this install's media host. Optional: without one, the option
   * shows its picture alone, exactly as before clips existed.
   */
  readonly clipUrl?: string
}

/**
 * The keys an entry carries. A key outside it is refused, so a misspelt one
 * cannot pass silently; a later member is added here, which leaves every entry
 * registered today valid.
 */
const ENTRY_KEYS: ReadonlySet<string> = new Set(["catalogId", "optionId", "pictureUrl", "enlargedPictureUrl", "clipUrl"])
const ADDRESS_KEYS = ["pictureUrl", "enlargedPictureUrl"] as const

/** A path that names a clip: what `clipUrl` must name, and what a picture address may not. */
const CLIP_PATH = /\.(mp4|webm|mov|m4v)$/i

let entries: readonly PickerPictureEntry[] = []
let byOption: ReadonlyMap<string, PickerPictureEntry> = new Map()

const keyOf = (catalogId: string, optionId: string): string => `${catalogId}/${optionId}`

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

function isName(v: unknown): v is string {
  return typeof v === "string" && v !== "" && v === v.trim()
}

/** The media host an address must be on, for the messages: R2_PUBLIC_URL's origin (and the fallback domain). */
function mediaHostLabel(): string {
  const hosts: string[] = []
  try {
    if (config.R2_PUBLIC_URL) hosts.push(new URL(config.R2_PUBLIC_URL).origin)
  } catch {
    /* an unparseable R2_PUBLIC_URL names no host */
  }
  if (config.R2_PUBLIC_FALLBACK_DOMAIN) hosts.push(`https://${config.R2_PUBLIC_FALLBACK_DOMAIN}`)
  return hosts.join(" or ")
}

/**
 * The problem with one address, or undefined when it is a path on this site
 * (lib/site-picture-path.ts, the one rule) or an https address on this
 * install's media host.
 */
function addressProblem(key: (typeof ADDRESS_KEYS)[number], value: unknown): string | undefined {
  if (isSitePath(value)) {
    const problem = sitePicturePathProblem(value) ?? siteBaseProblem()
    return problem === undefined ? undefined : `${key} ${JSON.stringify(value)} ${problem}`
  }
  const host = mediaHostLabel()
  if (host === "") return `${key}: this install has no media host (R2_PUBLIC_URL), so only a path on this site (/<folder>/<name>) can be registered`
  if (typeof value !== "string") return `${key} must be a path on this site (/<folder>/<name>) or an https address on this install's media host (${host})`
  if (!isOurCdnUrl(value, config.R2_PUBLIC_URL ?? "", config.R2_PUBLIC_FALLBACK_DOMAIN ?? "")) {
    return `${key} ${JSON.stringify(value)} is not an https address on this install's media host (${host})`
  }
  if (carriesCredentials(value)) return `${key} ${JSON.stringify(value)} carries a user name or a password`
  if (CLIP_PATH.test(new URL(value).pathname)) return `${key} ${JSON.stringify(value)} is a clip, not a picture`
  return undefined
}

/**
 * Whether an address on the media host names a user or a password: the host
 * check compares origins, which leave them out, and a browser refuses to load
 * such an address, while the catalog replies would publish it as written.
 */
function carriesCredentials(address: string): boolean {
  const url = new URL(address)
  return url.username !== "" || url.password !== ""
}

/**
 * The problem with a clip address, or undefined when it is an https address
 * of a clip on this install's media host — the media-host half of the
 * picture rule (lib/cdn-host.ts), naming a clip instead of a picture. A path
 * on the site is refused: the site rule (lib/site-picture-path.ts) and the
 * boot's file check (lib/site-picture-files.ts) know pictures only.
 */
function clipProblem(value: unknown): string | undefined {
  const host = mediaHostLabel()
  if (host === "") return "clipUrl: this install has no media host (R2_PUBLIC_URL), and a clip must be an https address on it"
  if (typeof value !== "string") return `clipUrl must be an https address of a clip on this install's media host (${host})`
  if (isSitePath(value)) {
    return `clipUrl ${JSON.stringify(value)} is a path on this site: a clip must be an https address on this install's media host (${host})`
  }
  if (!isOurCdnUrl(value, config.R2_PUBLIC_URL ?? "", config.R2_PUBLIC_FALLBACK_DOMAIN ?? "")) {
    return `clipUrl ${JSON.stringify(value)} is not an https address on this install's media host (${host})`
  }
  if (carriesCredentials(value)) return `clipUrl ${JSON.stringify(value)} carries a user name or a password`
  if (!CLIP_PATH.test(new URL(value).pathname)) return `clipUrl ${JSON.stringify(value)} is not a clip (a .mp4, .webm, .mov or .m4v file)`
  return undefined
}

function entryProblems(raw: unknown, index: number): string[] {
  const where = `entry ${index + 1}`
  if (!isPlainObject(raw)) return [`${where} is not an object`]
  const named = isName(raw.catalogId) && isName(raw.optionId) ? `${where} ("${raw.catalogId}/${raw.optionId}")` : where
  const problems: string[] = []
  for (const key of Object.keys(raw)) {
    if (!ENTRY_KEYS.has(key)) problems.push(`unknown key "${key}" (an entry carries ${[...ENTRY_KEYS].join(", ")})`)
  }
  if (!isName(raw.catalogId)) problems.push("catalogId must be a non-empty string without surrounding spaces")
  if (!isName(raw.optionId)) problems.push("optionId must be a non-empty string without surrounding spaces")
  const picture = addressProblem("pictureUrl", raw.pictureUrl)
  if (picture) problems.push(picture)
  if (raw.enlargedPictureUrl !== undefined) {
    const enlarged = addressProblem("enlargedPictureUrl", raw.enlargedPictureUrl)
    if (enlarged) problems.push(enlarged)
  }
  if (raw.clipUrl !== undefined) {
    const clip = clipProblem(raw.clipUrl)
    if (clip) problems.push(clip)
  }
  return problems.map((p) => `${named}: ${p}`)
}

/**
 * Register a deployment's own pictures, one entry per picker option. Several
 * calls add up.
 *
 * THROWS (the overlay loader turns that into a refused boot), registering none
 * of the call's entries and naming every problem in one message, on:
 *   - a list that is not an array, or an entry that is not an object;
 *   - a catalogId or optionId that is not a plain non-empty string;
 *   - a key an entry does not carry;
 *   - a picture or enlarged-picture address that is neither of the two forms:
 *     a path on this site (`/…`), judged by the one site-path rule
 *     (lib/site-picture-path.ts), on an install whose `PUBLIC_URL` is its
 *     http(s) address; or an https address on this install's media host — the
 *     origin of `R2_PUBLIC_URL`, or the `R2_PUBLIC_FALLBACK_DOMAIN` host
 *     (lib/cdn-host.ts, the same rule as every other "our own media" check) —
 *     that names no clip;
 *   - a clip address (`clipUrl`) that is not an https address on this
 *     install's media host naming a clip (`.mp4`, `.webm`, `.mov`, `.m4v`),
 *     a path on this site included;
 *   - an option registered twice, in this call or an earlier one.
 *
 * Whether each catalog and option exists is checked once `register()` has
 * returned, against the catalogs as the deployment's own catalog packs left
 * them (lib/picker-pictures-check.ts), and so is, where the backend can see
 * the built site, whether each path on the site names a file there
 * (lib/site-picture-files.ts).
 *
 * Each entry is stored as a COPY of its known keys, so what was checked is
 * what is served, whatever the caller does with its own objects afterwards.
 */
export function registerPickerPictures(list: readonly PickerPictureEntry[]): void {
  if (!Array.isArray(list)) throw new Error("picker pictures: the entries must be an array")
  const problems: string[] = []
  const copies: PickerPictureEntry[] = []
  const inCall = new Set<string>()
  list.forEach((raw: unknown, index) => {
    const found = entryProblems(raw, index)
    if (found.length > 0) {
      problems.push(...found)
      return
    }
    const e = raw as PickerPictureEntry
    const key = keyOf(e.catalogId, e.optionId)
    if (inCall.has(key)) problems.push(`"${key}" is registered twice`)
    else if (byOption.has(key)) problems.push(`"${key}" is already registered`)
    inCall.add(key)
    copies.push({
      catalogId: e.catalogId,
      optionId: e.optionId,
      pictureUrl: e.pictureUrl,
      ...(e.enlargedPictureUrl !== undefined ? { enlargedPictureUrl: e.enlargedPictureUrl } : {}),
      ...(e.clipUrl !== undefined ? { clipUrl: e.clipUrl } : {}),
    })
  })
  if (problems.length > 0) throw new Error(`picker pictures: ${problems.join("; ")}`)
  entries = [...entries, ...copies]
  byOption = new Map(entries.map((e) => [keyOf(e.catalogId, e.optionId), e]))
}

/** Every registered entry, in registration order (the boot check). */
export function getRegisteredPickerPictures(): readonly PickerPictureEntry[] {
  return entries
}

/** Whether any picture is registered. */
export function hasRegisteredPickerPictures(): boolean {
  return entries.length > 0
}

/** The entry registered for one option, or undefined. */
export function registeredPickerPicture(catalogId: string, optionId: string): PickerPictureEntry | undefined {
  return byOption.get(keyOf(catalogId, optionId))
}

/** Drop every registered entry (tests). */
export function resetPickerPicturesForTests(): void {
  entries = []
  byOption = new Map()
}
