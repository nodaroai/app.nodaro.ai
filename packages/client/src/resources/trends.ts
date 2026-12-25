import type { NodaroClientCore } from "../core.js"
import type { FirstRemakeOfferQuote, VideoRemakeChoiceId, VideoRemakeEngine } from "./cast-swap.js"

/**
 * Trends — ready-made Video Remake recipes. A trend is a short clip with slots
 * (the people, pets, products and place you can replace); fill its slots with
 * your own pictures and run it to get the clip back with them in it.
 *
 * Cloud edition only: `/v1/trends` 404s on self-hosted installs. Only
 * published trends exist here: a draft, unpublished or unknown slug is a 404
 * on every route. `"runs"` and `"tags"` are never slugs (`/v1/trends/runs` is
 * the run list, `/v1/trends/tags` the tag list): the slug methods throw a
 * `TypeError` for them before any request. `run()` answers 202 with a job id; follow it with
 * `client.jobs.get(jobId)` / `client.jobs.getStatus(jobId)` like any other
 * job, or read it back as a trend run with `getRun(jobId)` / `runs()`.
 *
 * Signed out: `list()`, `tags()` and `get()` work with no credential (a
 * client whose `Auth` returns no token sends no `Authorization` header), so
 * an app can show the catalog to a visitor and ask them to sign in only to
 * run a trend. A guest gets the same published trends with `isFavorite:
 * false`, text in `locale` else the browser's `Accept-Language` else English,
 * and no `favorites: true` (401). Every other method needs a signed-in caller.
 *
 * Repeats: `run()` is sent with an `Idempotency-Key`, a new one for each call
 * or the `{ idempotencyKey }` you pass. A repeat with the same key answers with
 * the first run's `jobId`; nothing new is started or charged.
 *
 * Refusals (thrown as a `NodaroError` subclass; body `{ error: { code, message } }`):
 * - 400 `validation_error` (the body, a query, or a bad `cursor`);
 *   `estimate()` / `run()` only, before anything is charged:
 *   `missing_slot` (a required slot without pictures), `unknown_slot`,
 *   `invalid_choice` (a chip the slot's kind does not take),
 *   `chip_not_offered` (a chip of the kind that the slot's
 *   {@link TrendDetailSlot.chips} does not list: the trend fixes it),
 *   `example_out_of_range` (`example` names no example of the trend, or is
 *   sent at all on a trend with none), `preview_unavailable` (the trend offers no
 *   preview), `invalid_slot_mention` (a `{slot:<key>}` in `details` naming no
 *   slot), `prompt_too_long` (shorten `details`), `draft_unsupported`
 *   (`draft: true` on a trend whose `engine` has no draft: Nodaro Pulse, Wave, Wave Prime or a
 *   Flash trend), `resolution_unsupported` (a `resolution` not in the trend's
 *   `resolutions`), `too_many_images` (a Nodaro Pulse trend's run would send more
 *   than 10 pictures: send fewer per slot). The slot errors carry the
 *   slot's key as `slot` (in `NodaroError.details`), and `chip_not_offered`
 *   the chip as `chip` too.
 * - 401 `unauthorized`: no signed-in caller, on every method but `list()`,
 *   `tags()` and `get()` (and on `list({ favorites: true })`).
 * - 404 `not_found`: the trend is not published (every method), or `run()`'s
 *   `sessionId` is not a session you may use.
 * - 409 `trend_unavailable` (`estimate()` / `run()`): the trend's setup is out
 *   of date — it cannot run until it is updated, so a retry gets the same answer.
 * - 409 `resolution_unavailable` (`estimate()` / `run()`, a trend whose
 *   {@link TrendDetail.deliveredResolution} is set): the size asked for is
 *   offered but cannot be made for this run right now; choose a smaller one, or
 *   try again later.
 * - 502 `engine_error` (`estimate()` / `run()`).
 * - 503 `engine_unsupported` (this platform version cannot run trends yet),
 *   `trend_unavailable` (`estimate()` / `run()`), `not_available` (this
 *   server has no trend catalog yet).
 * - `estimate()` / `run()` answer the video engine's refusals with the trend
 *   routes' OWN codes and fixed messages — never the engine's text or
 *   `issues`: 400 `trend_run_rejected` (the inputs could not run), or
 *   `clip_out_of_range` / `preview_out_of_range` / `video_unreadable` (this
 *   trend's clip), `unsafe_url` (a picture is not a public http(s) address),
 *   `raw_reference_token` (`details` holds `{image:` / `{video:` /
 *   `{audio:`); 402 `insufficient_credits` (or a workspace cap) as given;
 *   413 `storage_limit_exceeded`; 422 `job_blocked` (the job policy
 *   blocked it); 429 `rate_limited`; 503 `engine_unsupported`,
 *   `estimate_unavailable`; 502 `engine_error` for anything else. `run()`
 *   also answers 400 `validation_error` for an `idempotencyKey` outside
 *   8–200 characters.
 */

/** `/v1/trends/runs` is the run list and `/v1/trends/tags` the tag list, so neither can be a trend's slug. */
const RESERVED_SLUGS: Readonly<Record<string, string>> = {
  runs: "the run list; use runs()",
  tags: "the tag list; use tags()",
}

function trendPath(slug: string, rest = ""): string {
  if (Object.hasOwn(RESERVED_SLUGS, slug)) {
    throw new TypeError(`"${slug}" is not a trend slug (it is reserved for ${RESERVED_SLUGS[slug]})`)
  }
  return `/v1/trends/${encodeURIComponent(slug)}${rest}`
}

/** What a slot holds. */
export type TrendSlotKind = "person" | "location" | "product" | "pet"

/** A chip: make this trait anew from your pictures (`"new"`), or keep the clip's (`"original"`). */
export type TrendChoice = "new" | "original"

/**
 * The chips a slot can take, by its kind: a person `body` / `outfit` / `hair`
 * / `face`, a pet `body` / `coat`, a product `shape` / `finish`, a location
 * none. A slot lists the ones a run may set; `face` (from the picture, the
 * default, or from the video: the person keeps their own face) only on a trend
 * that offers it, where the engine keeps faces.
 */
export interface TrendChips {
  body?: TrendChoice
  outfit?: TrendChoice
  hair?: TrendChoice
  face?: TrendChoice
  coat?: TrendChoice
  shape?: TrendChoice
  finish?: TrendChoice
}

/** A chip's name: `body`, `outfit`, `hair`, `face`, `coat`, `shape` or `finish`. */
export type TrendChipKey = keyof TrendChips

/**
 * A size a trend run may ask for. `"4k"` only on a trend whose
 * {@link TrendDetail.deliveredResolution} is set (its `resolutions` are then
 * the sizes a run is delivered at).
 */
export type TrendResolution = "480p" | "720p" | "1080p" | "4k"

/**
 * The engine a trend runs on, by its public id ({@link VideoRemakeEngine}):
 * Prism, Pulse, their Flash choices, Wave or Wave Prime.
 * The trend chooses it, never the person running it.
 */
export type TrendEngine = VideoRemakeEngine | VideoRemakeChoiceId

/**
 * One of a trend's videos as a list or page shows it: the card's
 * {@link TrendCard.cover}, {@link TrendCard.original} and
 * {@link TrendCard.examples}, and the fields {@link TrendExample} and
 * {@link TrendOriginal} share.
 */
export interface TrendVideo {
  videoUrl: string
  posterUrl?: string
  width: number
  height: number
  /**
   * A light copy made by the platform for playback: H.264 ~2.5 Mbit/s, AAC
   * 160 kbit/s; play it as it is (no CDN transform). Absent on an older
   * version (until it is made) and from an older server: play
   * {@link videoUrl} then.
   */
  webUrl?: string
  /** The size of {@link webUrl}'s file, in bytes; present exactly when {@link webUrl} is. */
  webSizeBytes?: number
}

/** A trend in the catalog (`list()`). Text is in the resolved locale. */
export interface TrendCard {
  id: string
  slug: string
  name: string
  description?: string
  tags: string[]
  /** e.g. `"trending"`, `"new"`. */
  badges: string[]
  /**
   * The trend's first example, else (a trend with no example) its original's
   * display copy, as {@link TrendDetail.original}.
   */
  cover: TrendVideo
  /**
   * The original's display copy, the same address as {@link TrendDetail.original}
   * (without its length and preview start). Absent on a version without a
   * display copy (and from an older server). On some trends, the trend's
   * first example instead (then the same as {@link cover}).
   */
  original?: TrendVideo
  /**
   * Every example's video, in the page's order, so a list can show each clip
   * without reading the trend's page. Empty on a trend with only its original;
   * absent from an older server. The pictures each slot used are on the page
   * ({@link TrendDetail.examples}). On a trend whose {@link original} is its
   * first example, from its second example.
   */
  examples?: TrendVideo[]
  /** How many slots of each kind the trend has. */
  needs: Record<TrendSlotKind, number>
  /** The length of a full run, in seconds. */
  durationSec: number
  /** Whether it is in your favorites; always `false` signed out. */
  isFavorite: boolean
}

/** One slot of a trend: what it asks you for. */
export interface TrendDetailSlot {
  /** The key to fill in {@link TrendRunRequest.slots}, and to mention in `details` as `{slot:<key>}`. */
  key: string
  label: string
  kind: TrendSlotKind
  /**
   * A required slot needs pictures. What an optional one left empty takes is
   * stated per slot as {@link TrendDetailSlot.emptyFill}. In short, it takes its
   * original look ({@link TrendDetailSlot.defaultImages}) when it has one,
   * whatever its kind; without one, a person takes the chosen example's (none
   * on a trend with no example, or when that example has none for it), and a
   * place, product or pet none: a slot with no pictures stays as in the
   * original. Some trends never use an example; on a trend whose {@link TrendDetail.original} is its first example,
   * the original look is that example's (see
   * {@link TrendDetailSlot.defaultImages}) and no example is used.
   */
  required: boolean
  hint?: string
  /**
   * A picture showing who or what this slot is in the original (e.g. a frame
   * of that actor), when the trend has one. Show it on an empty slot; a run
   * never sends it.
   */
  hintImageUrl?: string
  /**
   * An optional slot's original look: 1–3 pictures (https) of this role as it
   * is in the original, exactly the ones a run sends for it when you leave it
   * empty (`emptyFill` `"default"`); you may show them on the empty slot. On
   * a trend whose {@link TrendDetail.original} is its first example, they are that example's
   * pictures for this slot. Absent on a required slot, and when there are none.
   */
  defaultImages?: string[]
  /**
   * An optional slot's: what a run takes for it when you leave it empty, as
   * the trend's own rule decides (absent on a required slot):
   * - `"default"`: its original look ({@link TrendDetailSlot.defaultImages}; on
   *   a trend whose {@link TrendDetail.original} is its first example, that example's pictures);
   * - `"example"`: the chosen example's pictures for this slot
   *   (`examples[n].slots[key]`); when that example has none for it, the run
   *   sends none and the role stays as in the original;
   * - `"original"`: no pictures; the role stays as in the original.
   */
  emptyFill?: "default" | "example" | "original"
  /**
   * The chips you may set on this slot, in its kind's order; `[]` = none (show
   * no chips row). A chip of the kind that is not listed is fixed by the
   * trend: sending it is refused with `400 chip_not_offered`.
   */
  chips: TrendChipKey[]
  /** The starting value of the chips in {@link chips} (only those). */
  defaults?: TrendChips
}

/** A finished run shown on a trend's page, with the pictures it used per slot. */
export interface TrendExample extends TrendVideo {
  /**
   * Slot key → the pictures this example used for it. An optional slot the
   * example kept as in the original has no key; a run that leaves that slot
   * empty with this example keeps it as in the original too.
   */
  slots: Record<string, string[]>
}

/**
 * The clip a trend recasts, as you may show it: a browser-safe copy (H.264
 * MP4) of the clip every run starts from. On some trends, the trend's first
 * example instead (the original clip is then never sent). Its fields
 * parallel {@link TrendExample}'s.
 */
export interface TrendOriginal extends TrendVideo {
  /** The copy's length (when it is the trend's first example, that example's), in seconds. */
  durationSec: number
  /**
   * Where the 4-second preview starts in the clip, in seconds (`0` included),
   * when the trend offers one ({@link TrendDetail.previewSec} is `4`); absent
   * otherwise.
   */
  previewStartSec?: number
}

/** A trend's page (`get()`). */
export interface TrendDetail extends TrendCard {
  /** The published version this page shows. */
  version: number
  /** `4` when the trend offers a 4-second preview run, else `null`. */
  previewSec: 4 | null
  /**
   * The original clip every run starts from, to show beside the examples.
   * Absent only on a version without a display copy (and from an older server).
   * On some trends, its first example (see {@link TrendOriginal}).
   */
  original?: TrendOriginal
  /** The engine every run of this trend uses. Absent (an older server) = `"nodaro-prism"`. */
  engine?: TrendEngine
  /** The display name of the selected engine or choice. Absent from an older server. */
  engineName?: string
  /**
   * The resolutions a run may ask for, the default first. Offer exactly these.
   * With {@link deliveredResolution}: the sizes a run is delivered at for the
   * trend's engine choice on this deployment, e.g. `["720p", "1080p", "4k"]`
   * (the same sizes `client.videoRemake.styleChoice()` lists as its
   * `resolutions` for that engine choice). Without it: Nodaro Prism
   * `["480p", "720p", "1080p"]`, where 480p is plain unless the run asks for a
   * draft ({@link TrendRunRequest.draft}); Nodaro Pulse `["720p", "1080p"]`,
   * no draft. Wave and Wave Prime make 480p, 720p or 1080p without drafts.
   */
  resolutions: TrendResolution[]
  /**
   * `true` when {@link resolutions} are the sizes a run is DELIVERED at: a
   * run's `resolution` names the size the video comes back at, `"4k"` among
   * them. Absent (and from an older server): the sizes as listed, read as
   * before.
   */
  deliveredResolution?: true
  slots: TrendDetailSlot[]
  /**
   * Finished runs to show beside the original; may be empty (a trend with only
   * its original). On a trend whose {@link original} is its first example,
   * from its second example.
   */
  examples: TrendExample[]
}

/** What you put in one slot of a run: 1–3 pictures, and the chips the slot offers ({@link TrendDetailSlot.chips}). */
export interface TrendRunSlot extends TrendChips {
  images?: string[]
}

/** The body of `estimate()` and `run()`. */
export interface TrendRunRequest {
  /**
   * Slot key → what you put in it. Every required slot needs pictures; what an
   * optional slot left out takes is said on {@link TrendDetailSlot.required}.
   * 1–3 pictures per slot.
   */
  slots: Record<string, TrendRunSlot>
  /**
   * 1-based example whose pictures fill the optional slots you leave empty
   * that {@link TrendDetailSlot.required} says it fills (on some trends never,
   * and the run then records `example: 0`), numbering the
   * examples as {@link TrendDetail.examples} lists them. Default 1. Leave it out on a trend with no examples: sending one there
   * answers 400 `example_out_of_range` (and `0` is a `validation_error`). On
   * a trend whose {@link TrendDetail.original} is its first example, `1` is still the first entry of `examples`, and leaving it out
   * fills the slots from the example shown as the original.
   */
  example?: number
  /** Your own words, at most 1,000 characters. Mention a slot as `{slot:<key>}`. */
  details?: string
  /** `true` runs a 4-second preview (only when the trend's `previewSec` is `4`). */
  preview?: boolean
  /**
   * One of the trend's {@link TrendDetail.resolutions}; default its first.
   * Another answers 400 `resolution_unsupported` (`"4k"` on a trend without
   * {@link TrendDetail.deliveredResolution}: 400 `validation_error`). On a trend
   * with `deliveredResolution`, the size the video is delivered at.
   */
  resolution?: TrendResolution
  /**
   * `true` makes a draft: a 480p run whose same take Full Quality can finish at
   * 1080p (Nodaro Prism trends only, whatever {@link TrendDetail.resolutions}
   * lists; leave `resolution` out or send `"480p"`, else 400
   * `validation_error`). Default `false`: a plain run. `true` on a Nodaro Pulse, Wave, Wave Prime
   * or Flash trend answers 400 `draft_unsupported`.
   */
  draft?: boolean
  /**
   * A generation session of yours. Accepted (and checked: one you may not use
   * is a 404), but not yet applied: trend runs are not filed into sessions yet.
   */
  sessionId?: string
  /** Accepted, but not used by the run today. */
  projectId?: string
  /**
   * A full run's own preview: the `jobId` of a completed preview run of this
   * trend that you started. The full run is then quoted and made with the
   * settings that preview ended up with. Any other job is ignored, without an error. Must be a uuid
   * (else 400 `validation_error`).
   */
  previewJobId?: string
  /**
   * `run()`: your client app's slug (e.g. `"tools"`: lowercase letters,
   * digits and `-`, 1–40 characters, starting with a letter or digit), as on
   * any job: the run's job carries it as `input_data.origin`, so
   * `client.jobs.list({ origin })` finds it. Not a slug is a 400
   * `validation_error`; without it the run has no origin. `estimate()`
   * ignores it.
   */
  origin?: string
}

/** What a run would cost, in credits (`estimate()`). */
export interface TrendEstimate {
  /** The charge the run is expected to come to. */
  expectedCredits: number
  /** What is reserved when the run starts; the run is charged what it actually costs. */
  holdCredits: number
  /** The engine the run was priced on: the trend's own. Absent from an older server. */
  engine?: TrendEngine
  /** The display name of the selected engine or choice. Absent from an older server. */
  engineName?: string
  /**
   * The parts of the quote, by name, for display only: some are alternatives
   * or sit outside the totals (`privacy`, beside `privacyCredits`), so read `expectedCredits` and `holdCredits`, never
   * their sum.
   */
  breakdown: Record<string, number>
  /**
   * On some trends: credits charged only if the run needs a second attempt.
   * In neither `expectedCredits` nor `holdCredits`. 0 (or absent) when none
   * can apply.
   */
  privacyCredits?: number
  /** @deprecated read {@link privacyCredits} (an older server answered this name). */
  maskingCredits?: number
  /** Present only while the account may still take its first Remake on us; see `VideoRemakeEstimate.firstRemakeOffer`. */
  firstRemakeOffer?: FirstRemakeOfferQuote
}

/** Per-call options for {@link TrendsResource.run}. */
export interface TrendRunOptions {
  /**
   * Sent as the `Idempotency-Key` header, unchanged. The server takes 8–200
   * characters and answers 400 for any other length. Reuse it when retrying
   * the same run. Omitted, or an empty string → a new one with each call.
   */
  idempotencyKey?: string
}

/** One slot of a past run, as it was run. Labels are English. */
export interface TrendRunDisplaySlot extends TrendChips {
  key: string
  label: string
  kind: TrendSlotKind
  images: string[]
  /**
   * `true` when the slot was left empty and the example's pictures filled it.
   * `false` with no `images`: left empty and nothing filled it, so it stayed
   * as in the original.
   */
  fromExample: boolean
  /**
   * `true` when the slot was left empty and its original look
   * ({@link TrendDetailSlot.defaultImages}) filled it (`fromExample` is then
   * `false`); on a trend whose {@link TrendDetail.original} is its first example, that example's
   * pictures. Absent otherwise.
   */
  fromDefault?: true
}

/**
 * One of your trend runs (`runs()`, `getRun()`). Stays readable after the
 * trend moves on or is unpublished.
 *
 * A Full Quality version of a draft is a run of its own, with its own status,
 * result and charge: `fullQualityOf` names the draft it was made from, and it
 * stays listed after that draft is deleted.
 */
export interface TrendRun {
  jobId: string
  status: string
  progress: number | null
  /**
   * Why a failed or cancelled run did not finish; `null` otherwise. `code` is
   * `safety-block` or `policy-block` when the job was blocked, `credits` when
   * it ran out of credits partway (it was refunded: ask the person to top up,
   * then run it again), `input-refused` when the trend's own clip could not
   * be run, `request-refused` when the run was refused as it was sent
   * (the same run is refused again: change the images or the settings), else
   * `cancelled` or `failed`. `message` is the same
   * fixed sentence for every code — branch on `code`, not on the text.
   * `refused: true` on a Full Quality try another try can't get past (see
   * `fullQuality`): deleting it offers Full Quality again.
   */
  error: { code?: string; message: string; refused?: true } | null
  createdAt: string
  completedAt: string | null
  /** The trend and version it ran (name in English). */
  trend: { id: string; slug: string; version: number; name: string }
  /**
   * The 1-based example used for empty optional slots, numbered as the trend's
   * page listed its examples for the version the run ran on ({@link trend}'s
   * `version`); `0` = none was used (the trend had no example, or is one that
   * never uses one): never show it as "Example 0". Absent when the run used
   * the example shown as the trend's original ({@link TrendDetail.original}).
   */
  example?: number
  slots: TrendRunDisplaySlot[]
  details?: string
  preview: boolean
  /**
   * The size it asked for ({@link TrendRunRequest.resolution}, or the
   * trend's default); once completed, the size its video was delivered at
   * (on a trend with {@link TrendDetail.deliveredResolution}, a smaller one
   * when the size asked for could not be finished).
   */
  resolution: string
  draft: boolean
  /** The engine the run was made on. Absent (an older server) = `"nodaro-prism"`. */
  engine?: TrendEngine
  /** The display name of the selected engine or choice. Absent from an older server. */
  engineName?: string
  /** The result, once completed. */
  videoUrl: string | null
  /**
   * The file kept untouched beside `videoUrl` (an HDR, 10-bit or HEVC result as the
   * model made it), as a job's own output names it: download this one, play
   * `videoUrl`. Present only for the owner of the job that made the video, when that
   * job keeps an original (never for a restricted file); absent from an older
   * server.
   */
  originalVideoUrl?: string
  posterUrl: string | null
  /**
   * What the run was charged once settled, every step it ran included; `null`
   * until the run's own hold settles. A step adds its charge once it settles.
   */
  creditsCharged: number | null
  /** The run's hold: its own plus its steps'. Absent from an older server. */
  creditsHeld?: number | null
  /** What went back from `creditsHeld` once every hold in the run settled; `null` until then. Absent from an older server. */
  creditsReleased?: number | null
  /**
   * A Full Quality version: the job id of the run it was made from (a draft,
   * or a Nodaro Pulse 720p run from when Pulse had Full Quality). `null`
   * for any other run.
   */
  fullQualityOf: string | null
  /**
   * A draft's newest Full Quality try (or a Nodaro Pulse 720p run's, made
   * when Pulse had Full Quality), if one was started: a pointer only,
   * to know an upgrade exists and how it is going. Its video and charge are on
   * that run, listed on its own (its `fullQualityOf` is this run's `jobId`) —
   * read it there (`getRun(fullQuality.jobId)`). Older tries of the draft (a
   * failed or cancelled one tried again) are not listed by `runs()`;
   * `getRun()` still reads one by its id. `refused`: that try was refused as
   * it was sent, or its clip was, or it was blocked for a copyright or a
   * likeness, so another try fails the same way.
   */
  fullQuality: { jobId: string; status: string; refused?: true } | null
  /**
   * Until when a completed run can be finished in Full Quality — a Nodaro
   * Prism draft only (the same take at 1080p); `null` otherwise, a plain
   * run, every Nodaro Pulse run and an {@link unchanged} draft included.
   */
  fullQualityUntil: string | null
  /**
   * Present on a completed run whose video came back unchanged: the person
   * could not be put in the video, and the run is given back whole, its fee
   * and every step it ran included ({@link creditsCharged} reads 0 once every
   * charge is back, normally moments after the run completes; a server from
   * before this gave back only the video). Show `message` with the result. Such a draft has no Full Quality
   * (`fullQualityUntil: null`; asking for it anyway is refused
   * `409 unchanged_no_full_quality`). Absent on every other run, and from an
   * older server.
   */
  unchanged?: TrendRunUnchanged
}

/** {@link TrendRun.unchanged}: a completed run whose video came back unchanged. */
export interface TrendRunUnchanged {
  /** One English sentence to show the person, for example "We couldn't put you in this video. You weren't charged; try another photo." */
  message: string
}

export interface ListTrendsParams {
  /** Search text. */
  q?: string
  tag?: string
  /** `true` lists only your favorites (signed in only: a guest gets a 401). */
  favorites?: boolean
  /**
   * A platform language for names and descriptions; default your profile's
   * (signed out: the request's `Accept-Language`), then English.
   */
  locale?: string
  /** The previous page's `next`. */
  cursor?: string
  /** Page size, 1–60 (server default 30). */
  limit?: number
}

export interface ListTrendRunsParams {
  /** Only runs of this trend (its slug). */
  trend?: string
  /** The previous page's `next`. */
  cursor?: string
  /** Page size, 1–60 (server default 30). */
  limit?: number
}

/** A tag in use on the published catalog (`tags()`). */
export interface TrendTag {
  /** The tag itself: pass it as `list({ tag })`. */
  tag: string
  /** The tag's label in the resolved locale; the tag itself when it has none. */
  label: string
  /** How many published trends carry it. */
  count: number
}

export interface TrendPage<T> {
  data: T[]
  /** Pass back as `cursor` for the next page; `null` on the last one. */
  next: string | null
}

export class TrendsResource {
  constructor(private client: NodaroClientCore) {}

  /** The published catalog in its curated order (`GET /v1/trends`), a page at a time. Works signed out. */
  list(params: ListTrendsParams = {}): Promise<TrendPage<TrendCard>> {
    const query: Record<string, string> = {}
    if (params.q) query.q = params.q
    if (params.tag) query.tag = params.tag
    if (params.favorites) query.favorites = "1"
    if (params.locale) query.locale = params.locale
    if (params.cursor) query.cursor = params.cursor
    if (params.limit !== undefined) query.limit = String(params.limit)
    return this.client.request("GET", "/v1/trends", { query })
  }

  /** A published trend's page (`GET /v1/trends/:slug`). Works signed out. */
  async get(slug: string, params: { locale?: string } = {}): Promise<TrendDetail> {
    const query: Record<string, string> = {}
    if (params.locale) query.locale = params.locale
    const res = await this.client.request<{ data: TrendDetail }>("GET", trendPath(slug), { query })
    return res.data
  }

  /** Quote a run before starting it (`POST /v1/trends/:slug/estimate`); spends nothing. */
  async estimate(slug: string, request: TrendRunRequest): Promise<TrendEstimate> {
    const res = await this.client.request<{ data: TrendEstimate }>(
      "POST",
      trendPath(slug, "/estimate"),
      { body: request },
    )
    return res.data
  }

  /**
   * Start a run (`POST /v1/trends/:slug/runs`, 202). Returns the job to follow.
   * With `options.idempotencyKey` (sent as the `Idempotency-Key` header) a
   * repeat with the same key answers with the first run's `jobId`.
   */
  async run(slug: string, request: TrendRunRequest, options?: TrendRunOptions): Promise<{ jobId: string }> {
    const res = await this.client.request<{ data: { jobId: string } }>(
      "POST",
      trendPath(slug, "/runs"),
      {
        body: request,
        ...(options?.idempotencyKey ? { headers: { "Idempotency-Key": options.idempotencyKey } } : {}),
      },
    )
    return res.data
  }

  /**
   * Your trend runs, newest first (`GET /v1/trends/runs`). A Full Quality
   * version of a draft is listed as its own run (`fullQualityOf`).
   */
  runs(params: ListTrendRunsParams = {}): Promise<TrendPage<TrendRun>> {
    const query: Record<string, string> = {}
    if (params.trend) query.trend = params.trend
    if (params.cursor) query.cursor = params.cursor
    if (params.limit !== undefined) query.limit = String(params.limit)
    return this.client.request("GET", "/v1/trends/runs", { query })
  }

  /**
   * One of your trend runs by its job id (`GET /v1/trends/runs/:jobId`), in
   * the same shape as `runs()`. A job that is not your own trend run is a
   * `NotFoundError`.
   */
  async getRun(jobId: string): Promise<TrendRun> {
    const res = await this.client.request<{ data: TrendRun }>("GET", `/v1/trends/runs/${encodeURIComponent(jobId)}`)
    return res.data
  }

  /**
   * The tags in use on the published catalog, each with its label in the
   * resolved locale (`GET /v1/trends/tags`), most used first. Works signed out.
   */
  async tags(params: { locale?: string } = {}): Promise<TrendTag[]> {
    const query: Record<string, string> = {}
    if (params.locale) query.locale = params.locale
    const res = await this.client.request<{ data: TrendTag[] }>("GET", "/v1/trends/tags", { query })
    return res.data
  }

  /** Add a trend to your favorites (`PUT /v1/trends/:slug/favorite`). */
  async favorite(slug: string): Promise<void> {
    await this.client.request<void>("PUT", trendPath(slug, "/favorite"))
  }

  /** Remove a trend from your favorites (`DELETE /v1/trends/:slug/favorite`). */
  async unfavorite(slug: string): Promise<void> {
    await this.client.request<void>("DELETE", trendPath(slug, "/favorite"))
  }
}
