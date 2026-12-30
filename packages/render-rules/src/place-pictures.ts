/**
 * The pictures of a Location wired into an image node: its main one, a variant
 * of it (the same place in the rain, at dusk, …) and its reference photos. The
 * run reads which of them go here, and so does the price that counts them.
 */
import { characterMentionSlug, findLocationMentionTokens, LOCATION_REFERENCE_PHOTO_KINDS, type LocationReferencePhotoKind } from "@nodaro/shared/entities"
import { hasText } from "./video-start-rows"

/** Location variant buckets — kept in sync with frontend LocationNodeData. */
export const LOCATION_VARIANT_BUCKETS = [
  "timeOfDay",
  "weather",
  "seasons",
  "angles",
  "lighting",
  "atmosphereMotions",
] as const

export interface PlaceVariant {
  readonly bucket: string
  readonly name: string
  readonly url: string
}

type PlaceData = Readonly<Record<string, unknown>>

/**
 * Common environmental terms → publisher-named variant slug. The
 * variant's own name is the primary match; synonyms catch common
 * alternatives (e.g. `"Light Rain"` matches via `rain`, `"Golden Hour"`
 * via `dusk`'s synonyms). Longest match wins so `twilight` beats `night`.
 */
const VARIANT_SYNONYMS: Record<string, ReadonlyArray<string>> = {
  night: ["night", "nighttime", "midnight"],
  dusk: ["dusk", "sunset", "twilight", "golden hour"],
  dawn: ["dawn", "sunrise", "daybreak"],
  morning: ["morning"],
  noon: ["noon", "midday"],
  afternoon: ["afternoon"],
  rain: ["rain", "rainy", "raining", "rainfall", "downpour"],
  snow: ["snow", "snowy", "snowing", "snowfall", "blizzard"],
  fog: ["fog", "foggy", "misty", "mist", "haze"],
  clear: ["clear sky", "sunny", "cloudless"],
  storm: ["storm", "stormy", "thunderstorm", "thunder", "lightning"],
  cloudy: ["cloudy", "overcast"],
  spring: ["spring"],
  summer: ["summer"],
  autumn: ["autumn", "fall foliage"],
  winter: ["winter"],
  neon: ["neon", "neon-lit", "neon lights"],
  candlelit: ["candlelit", "candle", "candlelight"],
  moonlit: ["moonlit", "moonlight"],
  cinematic: ["cinematic"],
}

// Bucket priority: timeOfDay tends to be the most semantically load-bearing
// modifier; atmosphereMotions are last because their names are usually
// action phrases that don't appear in static prompts.
const SMART_VARIANT_BUCKETS_BY_PRIORITY: ReadonlyArray<string> = [
  "timeOfDay", "weather", "seasons", "lighting", "angles", "atmosphereMotions",
]

// Precompile term → regex at module load. Word-boundary `\b` is fine for
// single-word terms; multi-word terms ("golden hour") use a relaxed
// non-word boundary because `\b` doesn't sit between letter+space.
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
const SYNONYM_REGEXES: ReadonlyMap<string, RegExp> = (() => {
  const m = new Map<string, RegExp>()
  for (const terms of Object.values(VARIANT_SYNONYMS)) {
    for (const term of terms) {
      if (m.has(term)) continue
      m.set(term, term.includes(" ")
        ? new RegExp(`(^|\\W)${escapeRegex(term)}(\\W|$)`, "i")
        : new RegExp(`\\b${escapeRegex(term)}\\b`, "i"))
    }
  }
  return m
})()
function regexFor(term: string): RegExp {
  const cached = SYNONYM_REGEXES.get(term)
  if (cached) return cached
  return term.includes(" ")
    ? new RegExp(`(^|\\W)${escapeRegex(term)}(\\W|$)`, "i")
    : new RegExp(`\\b${escapeRegex(term)}\\b`, "i")
}

/** The variants of a place that have a name and a picture, in the order of these buckets. */
const variantsOf = (place: PlaceData, buckets: readonly string[]): PlaceVariant[] =>
  buckets.flatMap((bucket) => {
    const items = place[bucket]
    return (Array.isArray(items) ? items : []).flatMap((item) => {
      const { name, url } = (item ?? {}) as { readonly name?: unknown; readonly url?: unknown }
      return typeof name === "string" && typeof url === "string" && url ? [{ bucket, name, url }] : []
    })
  })

/** The variant a prompt describes ("in the rain"), whose picture then stands for the place; null for none. */
export function pickSmartVariant(prompt: string | undefined, place: PlaceData): PlaceVariant | null {
  if (!prompt) return null
  let best: PlaceVariant | null = null
  let bestLength = 0
  for (const variant of variantsOf(place, SMART_VARIANT_BUCKETS_BY_PRIORITY)) {
    const slug = variant.name.toLowerCase().trim()
    for (const term of [slug, ...(VARIANT_SYNONYMS[slug] ?? [])]) {
      if ((!best || term.length > bestLength) && regexFor(term).test(prompt)) {
        best = variant
        bestLength = term.length
      }
    }
  }
  return best
}

export interface PlacePhoto {
  readonly kind: LocationReferencePhotoKind
  readonly url: string
  /** Its place in the Location's own list. */
  readonly index: number
}

/** The reference photos of a place that a run sends: those with a picture and a kind it knows. */
export function placePhotos(place: PlaceData): PlacePhoto[] {
  const saved = Array.isArray(place.referencePhotos) ? place.referencePhotos : []
  return saved.flatMap((photo, index) => {
    const { kind, url } = (photo ?? {}) as { readonly kind?: unknown; readonly url?: unknown }
    const sent = typeof url === "string" ? url.trim() : ""
    const known = LOCATION_REFERENCE_PHOTO_KINDS.find((k) => k === kind)
    return sent && known ? [{ kind: known, url: sent, index }] : []
  })
}

export interface WiredPlace {
  readonly data: PlaceData
  /** What a prompt mentions it by (`@old-library:1`). */
  readonly slug: string
  /** The text typed on the node itself: what picks the variant that stands for the place. */
  readonly typed: string | undefined
  /** The picture its wire brings beside these; undefined where that one is the run's source. */
  readonly handedOn: string | undefined
}

/**
 * The pictures a run sends of a place it takes apart: those its prompt mentions
 * (`@old-library:1:weather/rain`), else the picture that stands for the place and
 * each of its reference photos. A mention of the variant that stands for it
 * already finds nothing, and one that only gives a role (`@old-library:1:background`)
 * is a mention where the run reads roles. The picture its wire brings goes too,
 * when it is another.
 */
export function placePicturesSent({ data, slug, typed, handedOn }: WiredPlace, prompt: string, readsRoles: boolean): string[] {
  if (!hasText(data.sourceImageUrl)) return handedOn ? [handedOn] : []
  const standsForIt = (data.selectedVariant ? null : pickSmartVariant(typed, data))?.url ?? data.sourceImageUrl
  const variants = variantsOf(data, LOCATION_VARIANT_BUCKETS)
  const mentioned = findLocationMentionTokens(prompt, [slug]).flatMap(({ bucket, variant, role }) => {
    if (role && !readsRoles) return []
    if (!bucket || !variant) return [standsForIt]
    const named = variants.filter((v) => v.bucket === bucket && characterMentionSlug(v.name) === variant && v.url !== standsForIt).at(-1)
    return named ? [named.url] : []
  })
  const sent = mentioned.length > 0 ? mentioned : [standsForIt, ...placePhotos(data).map(({ url }) => url)]
  return handedOn && handedOn !== standsForIt ? [...sent, handedOn] : sent
}

/** The pictures a run may send of a place, whatever its prompt mentions. */
export function mostPlacePictures(place: WiredPlace): string[] {
  const variants = variantsOf(place.data, LOCATION_VARIANT_BUCKETS).map(({ url }) => url)
  return [...placePicturesSent(place, "", false), ...(hasText(place.data.sourceImageUrl) ? variants : [])]
}
