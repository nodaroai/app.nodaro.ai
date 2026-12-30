import { movedToCalendar, socialCalendarPostSettings, type SocialCalendarPostSettings } from "@nodaro/render-rules"
import type { SocialPostData, WorkflowNode } from "@/types/nodes"
import type { CalendarPosts } from "@/nodes/social-calendar/types"

/**
 * What a publishing step had chosen for its post, so moving it here changes
 * nothing about it: a private YouTube upload stays private. YouTube has more
 * than the AI label, Instagram has its invitations, X its paid promotion and
 * replies, LinkedIn its link card, and the last two a first comment.
 */
export function keptSettings(platform: string, data: SocialPostData): SocialCalendarPostSettings | undefined {
  if (platform === "youtube") {
    return socialCalendarPostSettings({
      ...data,
      privacy: data.privacy || "private",
      thumbnailUrl: data.action === "upload-short" ? undefined : data.youtubeThumbnailUrl,
    })
  }
  if (platform === "instagram") {
    return socialCalendarPostSettings({ aiGenerated: data.aiGenerated, collaborators: data.action === "post-story" ? undefined : data.collaborators })
  }
  const comment = data.firstComment ? { firstComment: data.firstComment, firstCommentDelayMinutes: data.firstCommentDelayMinutes } : {}
  if (platform === "x") {
    return socialCalendarPostSettings({ aiGenerated: data.aiGenerated, paidPromotion: data.paidPromotion, replySettings: data.replySettings, ...comment })
  }
  if (platform === "linkedin") return socialCalendarPostSettings({ linkUrl: data.action === "post-text" ? data.linkUrl : undefined, ...comment })
  return ["instagram-standalone", "facebook"].includes(platform) ? socialCalendarPostSettings({ aiGenerated: data.aiGenerated }) : undefined
}

/** The step whose post for this account was moved here, if one was. */
export function movedStepData(nodes: readonly WorkflowNode[], accountId: string): SocialPostData | undefined {
  return nodes.filter((node) => movedToCalendar(node)).map((node) => node.data as unknown as SocialPostData).find((data) => data.movedAccountId === accountId)
}

/** Whether the last run put a post for this account on the calendar. Taking the account off the step leaves it there. */
export const hasPostOnCalendar = (result: CalendarPosts | undefined, accountId: string): boolean =>
  result?.posts?.some((post) => post.accountId === accountId) ?? false
