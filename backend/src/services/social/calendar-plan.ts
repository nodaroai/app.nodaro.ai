import type { SocialCalendarPostSettings, SocialCalendarShape, SocialCalendarWhen } from "@nodaro/render-rules"

/**
 * What the Calendar step decides for each account: which file it gets, what
 * the network calls the post, and when it goes out. Pure.
 */

/** What a network takes. The calendar page offers the same networks by the same rules. */
interface NetworkRules {
  readonly pictures: boolean
  readonly textAlone: boolean
  readonly maxText: number
  /** The way a video is usually watched here. */
  readonly shape: SocialCalendarShape
}

const INSTAGRAM: NetworkRules = { pictures: true, textAlone: false, maxText: 2200, shape: "tall" }

const RULES: Readonly<Record<string, NetworkRules>> = {
  instagram: INSTAGRAM,
  "instagram-standalone": INSTAGRAM,
  facebook: { pictures: true, textAlone: true, maxText: 63206, shape: "tall" },
  tiktok: { pictures: true, textAlone: false, maxText: 2200, shape: "tall" },
  youtube: { pictures: false, textAlone: false, maxText: 5000, shape: "wide" },
  x: { pictures: true, textAlone: true, maxText: 280, shape: "wide" },
  linkedin: { pictures: true, textAlone: true, maxText: 3000, shape: "wide" },
}

export const calendarNetwork = (platform: string): NetworkRules | undefined => RULES[platform]

export interface CalendarFile {
  readonly type: "video" | "photo"
  readonly url: string
  readonly shape?: SocialCalendarShape
}

/**
 * The file an account publishes: the shape it asked for, else the one its
 * network shows best, else any video, else the picture. Null = the text alone.
 */
export function calendarFile(rules: NetworkRules, files: readonly CalendarFile[], asked?: SocialCalendarShape): CalendarFile | null {
  const videos = files.filter((file) => file.type === "video")
  const video = videos.find((file) => file.shape === (asked ?? rules.shape)) ?? videos[0]
  return video ?? (rules.pictures ? files.find((file) => file.type === "photo") : undefined) ?? null
}

/** The platform's name for this post on this network. */
export function calendarAction(platform: string, file: CalendarFile | null): string {
  if (platform === "tiktok") return file?.type === "photo" ? "post-image" : "post-video"
  if (platform === "youtube") return file?.shape === "tall" ? "upload-short" : "upload-video"
  if (platform === "x") return "post-tweet"
  if (platform.startsWith("instagram")) return file?.type === "video" ? "post-reel" : "post-image"
  return file ? (file.type === "video" ? "post-video" : "post-image") : "post-text"
}

/** Why a run that schedules by itself leaves this post waiting for a person. */
export type DraftReason = "tiktok-choices" | "reconnect" | "text-too-long" | "no-title" | "step-name" | "no-clock"

/** "{Write caption}": the name of a step, left where its words should be. */
const STEP_NAME = /\{[^{}\n]+\}/

export function draftReason(platform: string, text: string, reconnectNeeded: boolean, settings: SocialCalendarPostSettings = {}): DraftReason | null {
  if (reconnectNeeded) return "reconnect"
  // Who sees a TikTok post is chosen by a person, for every post.
  if (platform === "tiktok") return "tiktok-choices"
  if (text.length > (RULES[platform]?.maxText ?? 0)) return "text-too-long"
  if (STEP_NAME.test([text, settings.title, settings.description, settings.firstComment].join("\n"))) return "step-name"
  return platform === "youtube" && !titleOf(text, settings) ? "no-title" : null
}

const MAX_TITLE = 100
const titleOf = (text: string, settings: SocialCalendarPostSettings): string =>
  (settings.title?.trim() || text.trim().split("\n")[0]!).slice(0, MAX_TITLE)

/** Networks that take the AI label, and little else: Instagram's invitations, X's paid-promotion disclosure and replies. */
const LABELED: ReadonlySet<string> = new Set(["x", "instagram", "instagram-standalone", "facebook"])

/** A post's first comment, on the networks that take one. */
function commentOf({ firstComment, firstCommentDelayMinutes }: SocialCalendarPostSettings): Record<string, unknown> {
  if (!firstComment?.trim()) return {}
  return { firstComment, ...(firstCommentDelayMinutes ? { firstCommentDelayMinutes } : {}) }
}

/** What is published with the file. Choices kept from a publishing step win over the calendar's own. */
export function calendarPayload(platform: string, text: string, settings: SocialCalendarPostSettings = {}): Record<string, unknown> {
  const { collaborators, ...own } = settings
  if (LABELED.has(platform)) {
    return {
      caption: text,
      aiGenerated: own.aiGenerated ?? true,
      ...(platform === "instagram" && collaborators?.length ? { collaborators } : {}),
      ...(platform === "x" && own.paidPromotion ? { paidPromotion: true } : {}),
      ...(platform === "x" && own.replySettings ? { replySettings: own.replySettings } : {}),
      ...(platform === "x" ? commentOf(own) : {}),
    }
  }
  if (platform === "linkedin") return { caption: text, ...(own.linkUrl ? { linkUrl: own.linkUrl } : {}), ...commentOf(own) }
  if (platform !== "youtube") return { caption: text }
  const { replySettings: _replies, linkUrl: _link, firstComment: _comment, firstCommentDelayMinutes: _delay, ...video } = own
  return { caption: text, privacy: "public", madeForKids: false, aiGenerated: true, ...video, title: titleOf(text, settings) }
}

export interface UsualHour {
  readonly days: readonly number[]
  readonly time: string
}

const DEFAULT_TIME = "18:00"
const DAY_MS = 86_400_000
/** A post is never dated closer than this: it still has to be saved, and read. */
const MARGIN_MS = 5 * 60_000
const HORIZON_DAYS = 400

export function validTimeZone(zone: string | undefined): string {
  try {
    if (zone) return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone
  } catch {
    // An unknown zone reads as none.
  }
  return "UTC"
}

/** The wall clock of `at` in `zone`, as if it were UTC. */
function wallClock(at: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at)
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value)
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"))
}

/** The moment a wall clock (given as if it were UTC) shows in `zone`. An hour the clocks skip lands just after it. */
function momentOfWall(wall: number, zone: string): number {
  const first = wall - (wallClock(wall, zone) - wall)
  const second = first - (wallClock(first, zone) - wall)
  if (wallClock(second, zone) === wall) return second
  return wallClock(first, zone) === wall ? first : Math.max(first, second)
}

/** How many moments a post may be offered: past a year of a daily hour. */
const MAX_SLOTS = 400

export interface SlotClock {
  readonly zone: string
  readonly now: number
}

/**
 * An account's usual hours that are ahead, soonest first (18:00 every day when
 * none were chosen). `nextDay` leaves out the day of the first one.
 */
export function slotsAhead(hours: readonly UsualHour[] | null | undefined, { zone, now }: SlotClock, nextDay = false): string[] {
  const chosen = (hours ?? []).filter((hour) => hour.days.length > 0)
  const today = Math.floor(wallClock(now, zone) / DAY_MS) * DAY_MS
  const byDay = Array.from({ length: HORIZON_DAYS }, (_, offset) => {
    const day = today + offset * DAY_MS
    const weekday = new Date(day).getUTCDay()
    const times = chosen.length > 0 ? chosen.filter((hour) => hour.days.includes(weekday)).map((hour) => hour.time) : [DEFAULT_TIME]
    return [...new Set(times)].sort().flatMap((time) => {
      const [hour, minute] = time.split(":").map(Number)
      const moment = momentOfWall(day + (hour! * 60 + minute!) * 60_000, zone)
      return moment > now + MARGIN_MS ? [new Date(moment).toISOString()] : []
    })
  }).filter((slots) => slots.length > 0)
  return byDay.slice(nextDay ? 1 : 0).flat().slice(0, MAX_SLOTS)
}

/** The moments a post may go out at, soonest first, or null for "as soon as it is approved". */
export function calendarMoments(when: SocialCalendarWhen, queued: boolean, hours: readonly UsualHour[] | null | undefined, clock: SlotClock): string[] | null {
  if (when !== "now") return slotsAhead(hours, clock, when === "nextDay")
  // Several videos of one run, all "as soon as ready": a few minutes apart.
  return queued ? Array.from({ length: 60 }, (_, i) => new Date(clock.now + 60_000 + i * MARGIN_MS).toISOString()) : null
}
