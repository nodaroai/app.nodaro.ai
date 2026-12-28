import { probeMediaDuration } from "../../providers/video/ffmpeg-utils.js"
import type { ChargedPriceTable, EstimateNode } from "./credits.js"

/**
 * The probed lengths of the uploaded clips a server workflow estimate prices
 * by length (the run estimate, the published-app listing). An upload is the one
 * clip whose file the estimate knows before the run — the run sends it as it
 * is — so its length is read from the file, once per URL per
 * {@link CLIP_LENGTH_TTL_MS} (a listing re-prices without re-probing), as the
 * run's own reservation measures it. Each node that prices by such a clip
 * names the uploads it reads (Seedance reference clips, the Video Depth
 * source); a clip not probed here is priced at the node's worst case.
 */

/** How long a probed length is reused. A URL names its file; the TTL bounds memory, not staleness. */
const CLIP_LENGTH_TTL_MS = 30 * 60_000
/** How long a file that could not be read is left alone before it is asked again. */
const UNREAD_TTL_MS = 60_000
const CLIP_LENGTH_CACHE_MAX = 2_000
/** How many files one estimate reads at the same time ({@link readWithin}). */
const READS_AT_ONCE = 8
const caches: Array<Map<string, unknown>> = []

/** Tests only: forget every probed length. */
export function __forgetUploadClipLengths(): void {
  for (const cache of caches) cache.clear()
}

/**
 * `read`, asked once per URL per {@link CLIP_LENGTH_TTL_MS}: an estimate
 * re-prices without reading a file again, and one that asks while the file is
 * being read waits for that read. An answer `unread` names (the file could not
 * be read) is asked again after {@link UNREAD_TTL_MS}.
 */
export function cachedByUrl<T>(read: (url: string) => Promise<T>, unread: (value: T) => boolean = () => false): (url: string) => Promise<T> {
  const cache = new Map<string, { readonly value: Promise<T>; until: number }>()
  caches.push(cache)
  return (url) => {
    const hit = cache.get(url)
    if (hit && Date.now() < hit.until) return hit.value
    if (cache.size >= CLIP_LENGTH_CACHE_MAX) cache.delete(cache.keys().next().value as string)
    const asked = { value: read(url), until: Number.POSITIVE_INFINITY }
    cache.set(url, asked)
    asked.value.then(
      (value) => { asked.until = Date.now() + (unread(value) ? UNREAD_TTL_MS : CLIP_LENGTH_TTL_MS) },
      () => { if (cache.get(url) === asked) cache.delete(url) },
    )
    return asked.value
  }
}

/**
 * What `read` answers for each of `urls`, {@link READS_AT_ONCE} at a time and
 * without waiting past `withinMs`: a URL left out was not read in time, and its
 * caller prices it as a file it knows nothing about.
 */
export async function readWithin<T>(urls: Iterable<string>, read: (url: string) => Promise<T>, withinMs: number): Promise<ReadonlyMap<string, T>> {
  const answers = new Map<string, T>()
  const left = [...new Set(urls)]
  let over = false
  const reader = async (): Promise<void> => {
    for (let url = left.shift(); url !== undefined && !over; url = left.shift()) {
      const answer = await read(url)
      if (!over) answers.set(url, answer)
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((done) => { timer = setTimeout(done, withinMs) })
  try {
    await Promise.race([Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, left.length) }, reader)), late])
  } finally {
    over = true
    clearTimeout(timer)
  }
  return answers
}

/**
 * The clip a source hands the run unchanged — an upload's file — else
 * undefined. An uploaded AUDIO counts too: a Kling 4.0 soundtrack is priced by
 * its audio's length (`seedance-ref-video-estimate-input.ts`).
 */
export function knownClipUrl(source: EstimateNode | undefined): string | undefined {
  if (source?.type !== "upload-video" && source?.type !== "upload-audio") return undefined
  const url = (source.data as { url?: unknown } | undefined)?.url
  return typeof url === "string" && url.trim() !== "" ? url.trim() : undefined
}

/**
 * A probed upload's length in seconds from `prices`, or undefined when the
 * source is no upload, was not probed, or could not be read (NaN) — the node's
 * worst case then stands.
 */
export function uploadClipSec(prices: ChargedPriceTable, source: EstimateNode | undefined): number | undefined {
  const url = knownClipUrl(source)
  const sec = url === undefined ? undefined : prices.uploadClipSec?.get(url)
  return sec !== undefined && Number.isFinite(sec) && sec > 0 ? sec : undefined
}

/** One URL's probed length (NaN = unreadable, which every quote counts as the worst case), cached. */
const clipLengthSec = cachedByUrl((url) => probeMediaDuration(url).catch(() => Number.NaN))

/**
 * `prices` with the lengths of `sources` (the upload nodes the estimate's
 * length-priced nodes read), except those in `replaceable` (an app's or
 * component's media inputs — the app user's file replaces them, so they stay
 * the worst case). Probes run in parallel and are cached per URL.
 */
export async function withUploadClipLengths(
  prices: ChargedPriceTable,
  sources: Iterable<EstimateNode | undefined>,
  replaceable?: ReadonlySet<string>,
): Promise<ChargedPriceTable> {
  const urls = new Set<string>()
  for (const source of sources) {
    const url = source?.id && replaceable?.has(source.id) ? undefined : knownClipUrl(source)
    if (url) urls.add(url)
  }
  if (urls.size === 0) return prices
  const lengths = await Promise.all([...urls].map(async (url) => [url, await clipLengthSec(url)] as const))
  // Everything else the table carries is kept — a routed model's price (`routedNode`, `routes`,
  // `refuses`) included: an upload wired into a routed run must not price it as the default. The
  // default table a node kept on the default route is priced from (`unrouted`) gets the same lengths.
  const uploadClipSec = new Map(lengths)
  return { ...prices, uploadClipSec, ...(prices.unrouted ? { unrouted: { ...prices.unrouted, uploadClipSec } } : {}) }
}
