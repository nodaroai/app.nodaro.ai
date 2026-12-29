import { X_REPLY_SETTINGS, type XReplySettings } from "@nodaro/render-rules"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useT, type MessageKey } from "@/lib/i18n"
import type { SocialPostData } from "@/types/nodes"

const HEADING = "text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]"

/** What each network takes in one comment, and the longest wait the server takes: 30 days. */
const MAX_COMMENT = { x: 280, linkedin: 1250 } as const
const MAX_HOURS = 720
const MAX_DELAY_MINUTES = MAX_HOURS * 60

const WHO: Readonly<Record<XReplySettings, MessageKey>> = {
  everyone: "cfgext.replyEveryone",
  following: "cfgext.replyFollowing",
  mentionedUsers: "cfgext.replyMentioned",
  verified: "cfgext.replyVerified",
  subscribers: "cfgext.replySubscribers",
}

interface Props {
  readonly platform: "x" | "linkedin"
  readonly data: SocialPostData
  readonly onUpdate: (patch: Partial<SocialPostData>) => void
}

const wholeUpTo = (typed: string, max: number): number => Math.min(max, Math.max(0, Math.floor(Number(typed) || 0)))

/** Who can reply on X, the link card of a LinkedIn text post, and the first comment of either. */
export function PostReplySettings({ platform, data, onUpdate }: Props) {
  const t = useT()
  const delay = data.firstCommentDelayMinutes ?? 0
  const setDelay = (hours: number, minutes: number) =>
    onUpdate({ firstCommentDelayMinutes: Math.min(MAX_DELAY_MINUTES, hours * 60 + minutes) || undefined })

  return (
    <div className="space-y-3">
      {platform === "x" && (
        <div>
          <Label htmlFor="x-replies" className={HEADING}>{t("cfgext.replyWho")}</Label>
          <Select value={data.replySettings ?? "everyone"} onValueChange={(who) => onUpdate({ replySettings: who === "everyone" ? undefined : (who as XReplySettings) })}>
            <SelectTrigger id="x-replies" className="mt-1.5">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {X_REPLY_SETTINGS.map((who) => (
                <SelectItem key={who} value={who}>{t(WHO[who])}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {platform === "linkedin" && data.action === "post-text" && (
        <div>
          <Label htmlFor="linkedin-link" className={HEADING}>{t("cfgext.linkCard")}</Label>
          <Input
            id="linkedin-link"
            type="url"
            dir="ltr"
            className="mt-1.5"
            placeholder="https://"
            value={data.linkUrl ?? ""}
            onChange={(e) => onUpdate({ linkUrl: e.target.value.trim() || undefined })}
          />
          <p className="mt-1 text-[11px] text-muted-foreground">{t("cfgext.linkCardHint")}</p>
        </div>
      )}
      <div>
        <Label htmlFor={`${platform}-first-comment`} className={HEADING}>{t("cfgext.firstComment")}</Label>
        <Textarea
          id={`${platform}-first-comment`}
          className="mt-1.5"
          rows={2}
          maxLength={MAX_COMMENT[platform]}
          value={data.firstComment ?? ""}
          onChange={(e) => onUpdate({ firstComment: e.target.value || undefined })}
        />
        <p className="mt-1 text-[11px] text-muted-foreground">
          {t(platform === "x" ? "cfgext.firstCommentHintX" : "cfgext.firstCommentHintLinkedin")}
        </p>
      </div>
      {data.firstComment && (
        <fieldset>
          <legend className="text-xs">{t("cfgext.firstCommentAfter")}</legend>
          <div className="mt-1.5 flex gap-2">
            <label className="flex-1 text-[11px] text-muted-foreground">
              {t("cfgext.delayHours")}
              <Input type="number" min={0} max={MAX_HOURS} value={Math.floor(delay / 60)} onChange={(e) => setDelay(wholeUpTo(e.target.value, MAX_HOURS), delay % 60)} />
            </label>
            <label className="flex-1 text-[11px] text-muted-foreground">
              {t("cfgext.delayMinutes")}
              <Input type="number" min={0} max={59} value={delay % 60} onChange={(e) => setDelay(Math.floor(delay / 60), wholeUpTo(e.target.value, 59))} />
            </label>
          </div>
        </fieldset>
      )}
    </div>
  )
}
