/**
 * Where "What do you make?" starts: the median of what customers on an active
 * plan made over the last 30 days, while there are enough of them to say
 * (`STARTING_VALUES_MIN_CUSTOMERS`); otherwise the fixed values an admin set
 * (default: videos, 5 a month). The answer says which.
 *
 * The median is one aggregate over the jobs (`pricing_page_usage_medians`,
 * migration 909), so it is read at most once an hour per process, behind the
 * request: a page never waits on it longer than `USAGE_WAIT_MS`, and a read
 * that fails or is late answers the admin's values until the next one lands.
 */
import type { PricingPageMakes, PricingPageStartingValues } from "@nodaro/shared/pricing-page"
import { supabase } from "../../../lib/supabase.js"
import { PRICE_TO_PLAN } from "../stripe-config.js"
import type { PricingPageContent } from "./content.js"

/** Fewer customers on an active plan than this, and the admin's values are used. */
export const STARTING_VALUES_MIN_CUSTOMERS = 30
/** The window the usage is counted over: the figures are per month. */
export const STARTING_VALUES_WINDOW_DAYS = 30
/** How long one read of the usage stands. */
export const USAGE_CACHE_MS = 60 * 60_000
/** A failed read is tried again after this long. */
export const USAGE_RETRY_MS = 5 * 60_000
/** The longest a page waits for a read in flight. */
export const USAGE_WAIT_MS = 1_500
/**
 * Who counts and what counts (decided on 6 December 2026, in code, in this
 * file):
 *  - a customer whose subscription is active (a trial is not), on one of this
 *    environment's own payment prices (`PRICE_TO_PLAN`): the database is
 *    shared, and this leaves out the other environment's test-mode
 *    subscriptions (a subscription row records no payment mode of its own;
 *    its price is what tells them apart: a payment price id belongs to one
 *    mode). What this cannot tell apart: a test subscription made on this
 *    environment's own prices, which no column records;
 *  - only finished top-level jobs (a job with a parent is a step of another);
 *  - only making an image or a video: never an upscale, a depth map or any
 *    other processing.
 * The answer states only where the start comes from (`source`), never how
 * many customers were counted.
 */
export const ACTIVE_PLAN_STATUSES: readonly string[] = ["active"]
/** The jobs that make an image (`reference-board` is the image generation under another name). */
export const IMAGE_GENERATION_JOB_TYPES: readonly string[] = ["generate-image", "image-to-image", "reference-board"]
/** The jobs that make a video. */
export const VIDEO_GENERATION_JOB_TYPES: readonly string[] = ["image-to-video", "text-to-video"]

/** What the usage read answered. */
export interface UsageMedians {
  readonly customers: number
  readonly images: number | null
  readonly videos: number | null
}

/** The starting values: the usage when it can say, else the admin's. Pure. */
export function startingValuesFrom(usage: UsageMedians | null, start: PricingPageContent["start"]): PricingPageStartingValues {
  const admin: PricingPageStartingValues = { makes: start.makes, imagesPerMonth: start.images, videosPerMonth: start.videos, source: "admin" }
  if (!usage || usage.customers < STARTING_VALUES_MIN_CUSTOMERS) return admin
  const images = Math.max(0, Math.round(usage.images ?? 0))
  const videos = Math.max(0, Math.round(usage.videos ?? 0))
  if (images === 0 && videos === 0) return admin
  const makes: PricingPageMakes = images > 0 && videos > 0 ? "both" : images > 0 ? "image" : "video"
  return { makes, imagesPerMonth: images, videosPerMonth: videos, source: "usage" }
}

let last: { readonly at: number; readonly usage: UsageMedians | null; readonly failed: boolean } | null = null
let inflight: Promise<UsageMedians | null> | null = null

export function __resetUsageMediansForTests(): void {
  last = null
  inflight = null
}

/** The longest one read may run: past it the read is aborted, so a hung one never pins the next. */
export const USAGE_READ_TIMEOUT_MS = 20_000

type Abortable<T> = PromiseLike<T> & { abortSignal?: (signal: AbortSignal) => PromiseLike<T> }

/** `request` given up past `ms` (and aborted, where the query can be), as a failed read. */
async function withTimeout<T>(request: Abortable<T>, ms: number): Promise<T> {
  const controller = new AbortController()
  const pending = typeof request.abortSignal === "function" ? request.abortSignal(controller.signal) : request
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error(`the usage read took longer than ${ms} ms`))
    }, ms)
  })
  try {
    return await Promise.race([Promise.resolve(pending), late])
  } finally {
    clearTimeout(timer)
  }
}

/** One read of the usage; null when it cannot be read (a database without migration 909, a timeout). */
async function readUsage(now: number): Promise<UsageMedians | null> {
  const since = new Date(now - STARTING_VALUES_WINDOW_DAYS * 24 * 60 * 60_000).toISOString()
  const request = supabase.rpc("pricing_page_usage_medians", {
    p_since: since,
    p_statuses: [...ACTIVE_PLAN_STATUSES],
    p_price_ids: Object.keys(PRICE_TO_PLAN),
    p_image_types: [...IMAGE_GENERATION_JOB_TYPES],
    p_video_types: [...VIDEO_GENERATION_JOB_TYPES],
  })
  const { data, error } = await withTimeout(request, USAGE_READ_TIMEOUT_MS)
  if (error) throw new Error(error.message)
  const row = (Array.isArray(data) ? data[0] : data) as { customers?: unknown; median_images?: unknown; median_videos?: unknown } | null | undefined
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null)
  return { customers: num(row?.customers) ?? 0, images: num(row?.median_images), videos: num(row?.median_videos) }
}

function refresh(now: number): Promise<UsageMedians | null> {
  inflight ??= readUsage(now)
    .then((usage) => {
      last = { at: now, usage, failed: false }
      return usage
    })
    .catch((err: unknown) => {
      console.warn("[pricing-page] the usage for the starting values could not be read; the admin's values are served:", err instanceof Error ? err.message : err)
      last = { at: now, usage: last?.usage ?? null, failed: true }
      return last.usage
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** The usage as last read, reading again when it is older than an hour; waits at most `waitMs` for a read. Never throws. */
export async function usageMedians(now: number = Date.now(), waitMs: number = USAGE_WAIT_MS): Promise<UsageMedians | null> {
  const fresh = last && now - last.at < (last.failed ? USAGE_RETRY_MS : USAGE_CACHE_MS)
  if (fresh) return last!.usage
  const read = refresh(now)
  if (last) return last.usage
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs)
  })
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}
