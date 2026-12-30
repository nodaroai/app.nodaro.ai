/**
 * What one Calendar run is sent, read off the node's wired inputs and its data
 * — the rules both engines apply before a job is queued (the server's payload,
 * the editor's run). Pure. Which file an account gets and when its post goes
 * out are decided by the worker, which can measure the files and read the
 * accounts.
 */
import { instagramCollaborators } from "./instagram-collaborators"
import type { UnitInputValue } from "./unit-input-lanes"

/** When an account's post goes out: its next usual hour, the next one on a later day, or as soon as it is ready. */
export const SOCIAL_CALENDAR_WHEN = ["usual", "nextDay", "now"] as const
export type SocialCalendarWhen = (typeof SOCIAL_CALENDAR_WHEN)[number]

/** The shape of video an account asks for; left out, the shape its network shows best. */
export const SOCIAL_CALENDAR_SHAPES = ["tall", "wide"] as const
export type SocialCalendarShape = (typeof SOCIAL_CALENDAR_SHAPES)[number]

/** Drafts until approved, or scheduled by the run itself. */
export const SOCIAL_CALENDAR_MODES = ["wait", "auto"] as const
export type SocialCalendarMode = (typeof SOCIAL_CALENDAR_MODES)[number]

export const SOCIAL_CALENDAR_MAX_ACCOUNTS = 30
export const SOCIAL_CALENDAR_MAX_VIDEOS = 10
export const SOCIAL_CALENDAR_MAX_TEXT = 63_206

/** Who can reply to a post on X. */
export const X_REPLY_SETTINGS = ["everyone", "following", "mentionedUsers", "verified", "subscribers"] as const
export type XReplySettings = (typeof X_REPLY_SETTINGS)[number]

/** What a post says about itself (the AI label, a paid promotion, who an Instagram post invites, who can reply on X, a LinkedIn link card, a first comment, and YouTube's own choices), kept from a publishing step that was moved to the calendar. */
export interface SocialCalendarPostSettings {
  readonly title?: string
  readonly description?: string
  readonly tags?: readonly string[]
  readonly privacy?: "private" | "unlisted" | "public"
  readonly madeForKids?: boolean
  readonly aiGenerated?: boolean
  readonly paidPromotion?: boolean
  readonly categoryId?: string
  readonly thumbnailUrl?: string
  readonly collaborators?: readonly string[]
  readonly replySettings?: XReplySettings
  readonly linkUrl?: string
  readonly firstComment?: string
  readonly firstCommentDelayMinutes?: number
}

export interface SocialCalendarAccount {
  readonly id: string
  readonly when: SocialCalendarWhen
  readonly shape?: SocialCalendarShape
  readonly settings?: SocialCalendarPostSettings
}

export interface SocialCalendarRunBody {
  readonly mode: SocialCalendarMode
  readonly accounts: readonly SocialCalendarAccount[]
  readonly videos: readonly string[]
  readonly imageUrl?: string
  readonly text: string
  readonly timeZone?: string
}

export type SocialCalendarRunProblem = "no-account" | "too-many-accounts" | "no-media" | "too-many-videos" | "joined-videos" | "unfetchable-media" | "text-too-long"

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined => allowed.find((item) => item === value)

const PRIVACY = ["private", "unlisted", "public"] as const

/** The settings of `raw` that are what they should be, or undefined when none is. */
export function socialCalendarPostSettings(raw: unknown): SocialCalendarPostSettings | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const from = raw as Readonly<Record<string, unknown>>
  const text = (key: string) => (typeof from[key] === "string" && from[key] !== "" ? { [key]: from[key] } : {})
  const flag = (key: string) => (typeof from[key] === "boolean" ? { [key]: from[key] } : {})
  const tags = Array.isArray(from.tags) ? from.tags.filter((tag): tag is string => typeof tag === "string") : []
  const privacy = oneOf(PRIVACY, from.privacy)
  const collaborators = instagramCollaborators(from.collaborators)
  const replySettings = oneOf(X_REPLY_SETTINGS, from.replySettings)
  const delay = from.firstCommentDelayMinutes
  const settings: SocialCalendarPostSettings = {
    ...text("title"), ...text("description"), ...text("categoryId"), ...text("thumbnailUrl"), ...text("linkUrl"), ...text("firstComment"),
    ...flag("madeForKids"), ...flag("aiGenerated"), ...flag("paidPromotion"),
    ...(tags.length > 0 ? { tags } : {}),
    ...(privacy ? { privacy } : {}),
    ...(collaborators.length > 0 ? { collaborators } : {}),
    ...(replySettings ? { replySettings } : {}),
    ...(Number.isInteger(delay) && (delay as number) >= 0 ? { firstCommentDelayMinutes: delay as number } : {}),
  }
  return Object.keys(settings).length > 0 ? settings : undefined
}

/** The node's accounts as a run reads them: each once, unknown choices back to their defaults. */
export function socialCalendarAccounts(raw: unknown): SocialCalendarAccount[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  return (raw as unknown[]).flatMap((entry) => {
    const row = (entry ?? {}) as Readonly<Record<string, unknown>>
    if (typeof row.id !== "string" || row.id === "" || seen.has(row.id)) return []
    seen.add(row.id)
    const shape = oneOf(SOCIAL_CALENDAR_SHAPES, row.shape)
    const settings = socialCalendarPostSettings(row.settings)
    return [{ id: row.id, when: oneOf(SOCIAL_CALENDAR_WHEN, row.when) ?? "usual", ...(shape ? { shape } : {}), ...(settings ? { settings } : {}) }]
  })
}

/** Anything but an outright "auto" waits for the person. */
export const socialCalendarMode = (raw: unknown): SocialCalendarMode => (raw === "auto" ? "auto" : "wait")

/**
 * The run of a node holding `data` with `unitInputs` wired, or the first
 * problem. Wired text wins over the node's own.
 */
export function socialCalendarRunInputs(
  unitInputs: Readonly<Record<string, UnitInputValue>> | undefined,
  data: Readonly<Record<string, unknown>>,
  opts: { readonly wiredText?: unknown; readonly fetchable?: (url: string) => boolean } = {},
): { readonly body: SocialCalendarRunBody } | { readonly problem: SocialCalendarRunProblem } {
  const accounts = socialCalendarAccounts(data.accounts)
  if (accounts.length === 0) return { problem: "no-account" }
  if (accounts.length > SOCIAL_CALENDAR_MAX_ACCOUNTS) return { problem: "too-many-accounts" }

  const rows = unitInputs?.videos
  const videos = Array.isArray(rows) ? (rows as ReadonlyArray<{ readonly url: string }>).map((row) => row.url.trim()) : []
  // A list wired as a whole lands its items joined into one value; a media URL holds no whitespace.
  if (videos.some((url) => /\s/.test(url))) return { problem: "joined-videos" }
  if (videos.length > SOCIAL_CALENDAR_MAX_VIDEOS) return { problem: "too-many-videos" }
  const image = unitInputs?.image
  const imageUrl = typeof image === "string" && image.trim() !== "" ? image.trim() : undefined

  const wired = typeof opts.wiredText === "string" && opts.wiredText.trim() !== "" ? opts.wiredText : undefined
  const text = wired ?? (typeof data.prompt === "string" ? data.prompt : "")
  if (text.length > SOCIAL_CALENDAR_MAX_TEXT) return { problem: "text-too-long" }
  // An input that is wired but came up empty is refused, never published as text alone.
  const cameUpEmpty = (rows !== undefined && videos.length === 0) || (image !== undefined && !imageUrl)
  if (videos.length === 0 && !imageUrl && (cameUpEmpty || text.trim() === "")) return { problem: "no-media" }
  const { fetchable } = opts
  if (fetchable && [...videos, ...(imageUrl ? [imageUrl] : [])].some((url) => !fetchable(url))) return { problem: "unfetchable-media" }

  return {
    body: {
      mode: socialCalendarMode(data.mode),
      accounts,
      videos,
      text,
      ...(imageUrl ? { imageUrl } : {}),
      ...(typeof data.timeZone === "string" && data.timeZone !== "" ? { timeZone: data.timeZone } : {}),
    },
  }
}

/** The server's refusal text (the editor words its own, in the interface language). */
export const SOCIAL_CALENDAR_PROBLEM_TEXT: Readonly<Record<SocialCalendarRunProblem, string>> = {
  "no-account": "Choose at least one account to publish to.",
  "too-many-accounts": `Choose up to ${SOCIAL_CALENDAR_MAX_ACCOUNTS} accounts.`,
  "no-media": "Connect a video or a picture that has a result, or write a text.",
  "too-many-videos": `Connect up to ${SOCIAL_CALENDAR_MAX_VIDEOS} videos.`,
  "joined-videos": "A whole list is connected as one video. Connect it so the step runs once per video.",
  "unfetchable-media": "A connected file has no usable address.",
  "text-too-long": "The text is too long to publish.",
}

const PUBLISH_NOW_TYPES: ReadonlySet<string> = new Set([
  "instagram-post", "tiktok-post", "youtube-upload", "linkedin-post", "x-post", "facebook-post", "publish-social",
])

/** Networks the Calendar step takes. Telegram and the rest are published right away only. */
const CALENDAR_PLATFORMS: ReadonlySet<string> = new Set(["instagram", "instagram-standalone", "facebook", "tiktok", "youtube", "x", "linkedin"])
export const calendarTakes = (platform: string): boolean => CALENDAR_PLATFORMS.has(platform)

/** A step that publishes at once, whose post was handed to the flow's Calendar step: it runs and posts nothing. */
export const movedToCalendar = (node: { readonly type?: string; readonly data: unknown }): boolean =>
  PUBLISH_NOW_TYPES.has(node.type ?? "") && (node.data as { readonly movedToCalendar?: unknown } | null)?.movedToCalendar === true
