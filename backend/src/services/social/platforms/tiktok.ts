import { probeMediaDuration } from "../../../providers/video/ffmpeg-utils.js"
import { BadBodyError } from "../providers/types.js"
import { TIKTOK_PRIVACY_LEVELS, tiktokChoiceProblem } from "../tiktok-settings.js"
import type { PlatformPublisher, PublishRequest, PublishResult, SubmissionHooks } from "./index.js"
import {
  callTiktok,
  queryCreatorInfo,
  tiktokReason,
  tiktokRefusal,
  type TiktokCreatorInfo,
} from "./tiktok-api.js"

/**
 * TikTok direct posting. TikTok's rules shape the order: read what the account
 * allows right now, check the person's choices against it, and only then send
 * the video. TikTok downloads it from our storage and processes it, which can
 * take minutes.
 *
 * Once TikTok hands out a publish id the post is on its way, and nothing after
 * that may look like "not posted": a person or a retry would post it twice. So
 * the post is followed for a while, and one that is still processing then is
 * reported as sent (`processing: true`), not as failed.
 */

const CAPTION_MAX = 2200
const POLL_INTERVAL_MS = 5_000
/** Below the per-connection publish lock (10 minutes, connection-lock.ts). */
const POLL_BUDGET_MS = 8 * 60_000
/** With a request held open: below the ~100 s after which proxies drop it. */
const ATTENDED_BUDGET_MS = 75_000
const MAX_CONSECUTIVE_POLL_FAILURES = 3
const LENGTH_CHECK_TIMEOUT_MS = 20_000

/** The person's choices, checked against TikTok's rules and this account's limits. */
export function tiktokPostInfo(request: PublishRequest, creator: TiktokCreatorInfo): Record<string, unknown> {
  const { tiktok = {} } = request
  const problem = tiktokChoiceProblem(tiktok)
  if (problem) throw new BadBodyError(problem)
  const privacy = tiktok.privacy ?? ""
  const level = TIKTOK_PRIVACY_LEVELS[privacy]
  if (!level || !creator.privacyOptions.includes(privacy)) {
    throw new BadBodyError(tiktokReason("privacy_level_option_mismatch"))
  }

  const yourBrand = tiktok.discloseContent === true && tiktok.yourBrand === true
  const brandedContent = tiktok.discloseContent === true && tiktok.brandedContent === true

  const caption = request.caption?.trim()
  return {
    ...(caption ? { title: caption.slice(0, CAPTION_MAX) } : {}),
    privacy_level: level,
    disable_comment: creator.commentDisabled || tiktok.allowComment !== true,
    disable_duet: creator.duetDisabled || tiktok.allowDuet !== true,
    disable_stitch: creator.stitchDisabled || tiktok.allowStitch !== true,
    brand_organic_toggle: yourBrand,
    brand_content_toggle: brandedContent,
    is_aigc: tiktok.aiGenerated !== false,
  }
}

/**
 * The public post's id, read from the raw text: it is a 64-bit number, and
 * JSON.parse would round it to a different post. (The field name is TikTok's.)
 */
export function publicPostId(raw: string): string | undefined {
  return /"publicaly_available_post_id"\s*:\s*\[\s*"?(\d+)/.exec(raw)?.[1]
}

/** Refuse a video longer than this account may post. An unreadable length is left for TikTok to judge. */
async function assertLengthAllowed(videoUrl: string, maxSec: number | undefined): Promise<void> {
  if (!maxSec) return
  const seconds = await probeMediaDuration(videoUrl, { timeoutMs: LENGTH_CHECK_TIMEOUT_MS }).catch(() => Number.NaN)
  if (seconds > maxSec) {
    throw new BadBodyError(
      `This video is ${Math.ceil(seconds)} seconds long, and this TikTok account can post up to ${maxSec} seconds.`,
    )
  }
}

/** When to stop following. `publishDeadlineMs` is set by a caller that holds a request open. */
function followDeadline(metadata: Record<string, unknown>, startedAt: number): number {
  const callers = metadata.publishDeadlineMs
  return typeof callers === "number" && callers > 0
    ? Math.min(startedAt + ATTENDED_BUDGET_MS, callers)
    : startedAt + POLL_BUDGET_MS
}

type FollowResult = { processing: true } | { processing: false; postId?: string }

/** Follow the post until TikTok says how it ended, or the time is up. */
async function followPost(accessToken: string, publishId: string, deadline: number): Promise<FollowResult> {
  let failures = 0
  while (Date.now() + POLL_INTERVAL_MS < deadline && failures < MAX_CONSECUTIVE_POLL_FAILURES) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
    const reply = await callTiktok(accessToken, "/status/fetch/", { publish_id: publishId }).catch(() => null)
    if (!reply || reply.code !== "ok") {
      failures += 1
      continue
    }
    failures = 0
    if (reply.data.status === "PUBLISH_COMPLETE") return { processing: false, postId: publicPostId(reply.raw) }
    if (reply.data.status === "FAILED") {
      throw new BadBodyError(tiktokReason(String(reply.data.fail_reason ?? "unknown")))
    }
  }
  return { processing: true }
}

/** Check the post and hand it to TikTok. Returns the publish id. */
async function sendPost(accessToken: string, request: PublishRequest, creator: TiktokCreatorInfo): Promise<string> {
  if (!request.mediaUrl) throw new BadBodyError("A TikTok post needs a video.")
  const postInfo = tiktokPostInfo(request, creator)
  await assertLengthAllowed(request.mediaUrl, creator.maxVideoDurationSec)

  // A dropped or unreadable answer here is left untyped: TikTok may have taken the post.
  const init = await callTiktok(accessToken, "/video/init/", {
    post_info: postInfo,
    source_info: { source: "PULL_FROM_URL", video_url: request.mediaUrl },
  })
  if (init.status >= 500 || init.code === "unreadable") throw new Error("TikTok failed while accepting the post.")
  if (init.code !== "ok") throw tiktokRefusal(init)
  const publishId = init.data.publish_id
  if (typeof publishId !== "string" || !publishId) throw new Error("TikTok did not return a publish id.")
  return publishId
}

export const tiktokPublisher: PlatformPublisher = {
  async publish(accessToken, request, metadata): Promise<PublishResult> {
    const deadline = followDeadline(metadata, Date.now())
    const { submittedPostId, onSubmitted } = metadata as SubmissionHooks

    let publishId: string
    let username = ""
    if (submittedPostId) {
      // Sent by a run that was cut off: follow that post, never send it again.
      publishId = submittedPostId
      username = await queryCreatorInfo(accessToken).then((c) => c.username, () => "")
    } else {
      const creator = await queryCreatorInfo(accessToken)
      username = creator.username
      publishId = await sendPost(accessToken, request, creator)
      await onSubmitted?.(publishId).catch((err: unknown) => {
        console.error("[social] could not save the TikTok publish id:", err instanceof Error ? err.message : err)
      })
    }

    const outcome = await followPost(accessToken, publishId, deadline)
    if (outcome.processing) return { success: true, platformPostId: publishId, processing: true }
    const { postId } = outcome
    return {
      success: true,
      platformPostId: postId ?? publishId,
      ...(postId && username
        ? { platformPostUrl: `https://www.tiktok.com/@${encodeURIComponent(username)}/video/${postId}` }
        : {}),
    }
  },
}
