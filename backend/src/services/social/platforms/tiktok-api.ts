import { BadBodyError, NotPublishedError, RefreshTokenError } from "../providers/types.js"
import { privacyOptionsFrom } from "../tiktok-settings.js"

/** The wire layer of TikTok's Content Posting API: calls, typed refusals, creator info. */

const API = "https://open.tiktokapis.com/v2/post/publish"
const CALL_TIMEOUT_MS = 20_000

interface TiktokEnvelope {
  data?: Record<string, unknown>
  error?: { code?: string; message?: string }
}

export interface TiktokReply {
  /** HTTP status. */
  status: number
  /** TikTok's own code: "ok", or the refusal (it can refuse with HTTP 200), or "unreadable". */
  code: string
  message: string
  data: Record<string, unknown>
  /** The body as sent, for ids too large for a JavaScript number. */
  raw: string
}

/** POST to the API. Throws only when no readable answer came back. */
export async function callTiktok(accessToken: string, path: string, body?: unknown): Promise<TiktokReply> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  })
  const raw = await res.text()
  let parsed: TiktokEnvelope | null = null
  try {
    parsed = JSON.parse(raw) as TiktokEnvelope | null
  } catch {
    // An HTML error page: never an "ok", whatever its status.
  }
  return {
    status: res.status,
    code: parsed?.error?.code || (!res.ok ? `http_${res.status}` : parsed?.data ? "ok" : "unreadable"),
    message: parsed?.error?.message ?? "",
    data: parsed?.data ?? {},
    raw,
  }
}

/** Refusals and failures a person can act on, in plain words. */
const REASONS: Readonly<Record<string, string>> = {
  access_token_invalid: "TikTok no longer accepts this connection. Reconnect the account in Integrations.",
  auth_removed: "TikTok access was removed during the post. Reconnect the account in Integrations.",
  scope_not_authorized: "This TikTok account did not allow posting. Reconnect it in Integrations and allow posting.",
  unaudited_client_can_only_post_to_private_accounts:
    "Until TikTok finishes reviewing this app, it can only post to a private TikTok account, visible only to you. Set the TikTok account to private and choose \"Only me\".",
  privacy_level_option_mismatch: "This TikTok account does not offer the chosen visibility. Choose another one.",
  reached_active_user_cap: "Too many accounts posted to TikTok through this app today. Try again tomorrow.",
  spam_risk_too_many_posts: "This TikTok account reached its daily limit of posts from apps. Try again tomorrow.",
  spam_risk_user_banned_from_posting: "TikTok has blocked this account from posting.",
  spam_risk: "TikTok refused the post as a spam risk.",
  spam_risk_text: "TikTok refused the caption as a spam risk. Change the caption and try again.",
  url_ownership_unverified:
    "TikTok can only post files stored on this app. Save the file to storage first, then post it.",
  duration_check_failed: "The video's length is not allowed for this TikTok account.",
  file_format_check_failed: "TikTok does not support this video format. Use MP4, MOV or WebM.",
  frame_rate_check_failed: "TikTok needs a video between 23 and 60 frames per second.",
  picture_size_check_failed: "TikTok needs a video between 360 and 4096 pixels on each side.",
  video_pull_failed: "TikTok could not download the video.",
  photo_pull_failed: "TikTok could not download the pictures.",
  publish_cancelled: "The TikTok post was cancelled.",
}

/** The same codes, where a picture post means something else by them. */
const PHOTO_REASONS: Readonly<Record<string, string>> = {
  file_format_check_failed: "TikTok did not accept one of the pictures.",
  picture_size_check_failed: "TikTok did not accept the size of one of the pictures.",
}

/** Refusals only a new sign-in fixes. */
const RECONNECT_CODES: ReadonlySet<string> = new Set(["access_token_invalid", "scope_not_authorized"])

export function tiktokReason(code: string, message = "", photos = false): string {
  return (photos ? PHOTO_REASONS[code] : undefined) ?? REASONS[code] ?? `TikTok refused the post: ${message || code}`
}

/**
 * A refusal BEFORE anything was posted, typed for the retry rules: busy or
 * broken servers are worth another try, a dead sign-in needs a reconnect, and
 * everything else is final.
 */
export function tiktokRefusal(reply: TiktokReply): Error {
  if (reply.code === "rate_limit_exceeded" || reply.status === 429 || reply.status >= 500 || reply.code === "unreadable") {
    return new NotPublishedError("TikTok is busy right now. Try again in a minute.")
  }
  if (RECONNECT_CODES.has(reply.code)) {
    return Object.assign(new RefreshTokenError(tiktokReason(reply.code)), { code: "reconnect_needed" })
  }
  return new BadBodyError(tiktokReason(reply.code, reply.message))
}

/** What the connected account may do right now. TikTok wants it read before every post. */
export interface TiktokCreatorInfo {
  nickname: string
  username: string
  avatarUrl?: string
  /** Our privacy values, in TikTok's order. */
  privacyOptions: string[]
  commentDisabled: boolean
  duetDisabled: boolean
  stitchDisabled: boolean
  maxVideoDurationSec?: number
}

export async function queryCreatorInfo(accessToken: string): Promise<TiktokCreatorInfo> {
  let reply: TiktokReply
  try {
    reply = await callTiktok(accessToken, "/creator_info/query/")
  } catch {
    throw new NotPublishedError("Could not reach TikTok. Try again in a minute.")
  }
  if (reply.code !== "ok") throw tiktokRefusal(reply)

  const { data } = reply
  const levels = Array.isArray(data.privacy_level_options) ? data.privacy_level_options : []
  const maxSec = data.max_video_post_duration_sec
  return {
    nickname: String(data.creator_nickname ?? ""),
    username: String(data.creator_username ?? ""),
    ...(typeof data.creator_avatar_url === "string" ? { avatarUrl: data.creator_avatar_url } : {}),
    privacyOptions: privacyOptionsFrom(levels.filter((l): l is string => typeof l === "string")),
    commentDisabled: data.comment_disabled === true,
    duetDisabled: data.duet_disabled === true,
    stitchDisabled: data.stitch_disabled === true,
    ...(typeof maxSec === "number" && maxSec > 0 ? { maxVideoDurationSec: maxSec } : {}),
  }
}
