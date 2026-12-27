import type { MessageKey } from "@/lib/i18n"
import type { SocialPostData } from "@/types/nodes"

/** What the connected TikTok account may post right now (GET …/creator-info). */
export interface TiktokCreatorInfo {
  readonly nickname: string
  readonly username: string
  readonly avatarUrl?: string
  readonly privacyOptions: readonly string[]
  readonly commentDisabled: boolean
  readonly duetDisabled: boolean
  readonly stitchDisabled: boolean
  readonly maxVideoDurationSec?: number
}

/** The choices TikTok asks a person to make for each post. The server's `tiktokSettingsSchema` is their contract. The AI label is on unless `aiGenerated` is `false`.
 * Who can see the post is here and not in the shared `privacy`, which may hold a choice made for another network. */
export type TiktokPostSettings = Readonly<NonNullable<SocialPostData["tiktok"]>>

/** Other nodes carry a `platform` too (Social Search reads TikTok), so the platform counts only on the shared post node. */
export const isTiktokPost = (nodeType: string | undefined, platform: string | undefined): boolean =>
  nodeType === "tiktok-post" || (nodeType === "publish-social" && platform === "tiktok")

/**
 * What still has to be chosen before this TikTok post can run, or null. The
 * server refuses the same cases; checking first costs no credits and no wait.
 */
export function tiktokPostProblem(data: Pick<SocialPostData, "tiktok">): MessageKey | null {
  const settings = data.tiktok ?? {}
  if (!settings.privacy) return "cfgext.ttNeedPrivacy"
  if (!settings.discloseContent) return null
  if (!settings.yourBrand && !settings.brandedContent) return "cfgext.ttNeedDisclosure"
  if (settings.brandedContent && settings.privacy === "private") return "cfgext.ttBrandedNotPrivate"
  return null
}
