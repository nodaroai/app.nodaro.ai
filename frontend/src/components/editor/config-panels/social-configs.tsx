import { useLocalizeOptionLabel } from "@/lib/i18n/labels"
import { useCallback, useEffect, useState } from "react"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AlertCircle, ExternalLink } from "lucide-react"
import { TagTextarea } from "./tag-textarea"
import { MappableField } from "./mappable-field"
import { MoveToCalendar } from "./move-to-calendar"
import { PostDisclosureSettings } from "./post-disclosure-settings"
import { PostReplySettings } from "./post-reply-settings"
import { TiktokPostSettingsFields } from "./tiktok-post-settings"
import { YoutubeThumbnailField } from "./youtube-thumbnail-field"
import { useT, tx } from "@/lib/i18n"
import type { SocialPostData, SocialPlatformType, SocialConnection } from "@/types/nodes"
import type { ConfigProps } from "./types"
import { getSocialConnections } from "@/lib/api"
import { PLATFORM_LABELS } from "@/lib/social-media-specs"

// A function, not a module const: a table built at import time would freeze
// its labels to whatever locale happened to boot first.
function PLATFORM_ACTIONS(): Record<SocialPlatformType, Array<{ value: string; label: string }>> {
  return {
    instagram: [
      { value: "post-image", label: tx("cfgext.socialPostImage") },
      { value: "post-reel", label: tx("cfgext.socialPostReel") },
      { value: "post-story", label: tx("cfgext.socialPostStory") },
      { value: "post-carousel", label: tx("cfgext.socialPostCarousel") },
    ],
    tiktok: [
      { value: "post-video", label: tx("cfgext.socialPostVideo") },
    ],
    youtube: [
      { value: "upload-video", label: tx("cfgext.socialUploadVideo") },
      { value: "upload-short", label: tx("cfgext.socialUploadShort") },
    ],
    linkedin: [
      { value: "post-text", label: tx("cfgext.socialPostText") },
      { value: "post-image", label: tx("cfgext.socialPostImage") },
      { value: "post-video", label: tx("cfgext.socialPostVideo") },
    ],
    x: [
      { value: "post-tweet", label: tx("cfgext.socialPostTweet") },
    ],
    facebook: [
      { value: "post-text", label: tx("cfgext.socialPostText") },
      { value: "post-image", label: tx("cfgext.socialPostImage") },
      { value: "post-video", label: tx("cfgext.socialPostVideo") },
      { value: "post-story", label: tx("cfgext.socialPostStory") },
    ],
    telegram: [
      { value: "send-message", label: tx("cfgext.socialSendMessage") },
      { value: "send-photo", label: tx("cfgext.socialSendPhoto") },
      { value: "send-video", label: tx("cfgext.socialSendVideo") },
      { value: "send-audio", label: tx("cfgext.socialSendAudio") },
    ],
  }
}

const CAPTION_LIMITS: Record<SocialPlatformType, number> = {
  instagram: 2200,
  tiktok: 2200,
  youtube: 5000,
  linkedin: 3000,
  x: 280,
  facebook: 63206,
  telegram: 4096,
}

/** Pass a platform to filter; pass undefined ("all") to list every account —
 *  the unified Publish-to-Social node uses the all-accounts form. */
export function useSocialConnections(platform?: SocialPlatformType) {
  const [connections, setConnections] = useState<SocialConnection[]>([])
  const [loading, setLoading] = useState(true)
  // Bumped by `reload` — a connection made from inside a panel shows at once.
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    getSocialConnections()
      .then((data) => {
        if (cancelled) return
        setConnections(
          platform ? data.connections.filter((c) => c.platform === platform) : data.connections
        )
      })
      .catch(() => { /* ignore */ })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [platform, version])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  return { connections, loading, reload }
}

/** First action for a platform. Networks without a defined action list (the
 *  Phase-2 additions: bluesky, reddit, devto, …) publish text+media via
 *  "post-text". */
function defaultActionFor(platform: string): string {
  return PLATFORM_ACTIONS()[platform as SocialPlatformType]?.[0]?.value ?? "post-text"
}

/** Human label for any of the 19 networks (falls back to a capitalized id). */
function platformLabel(platform: string): string {
  return (PLATFORM_LABELS as Record<string, string>)[platform] ?? platform.charAt(0).toUpperCase() + platform.slice(1)
}

function SocialConfigBase({ data, onUpdate, platform, allAccounts, sources, fieldMappings, onMapField, nodeRefs, refMap, variableDisplayMode, nodeId }: ConfigProps<SocialPostData> & { platform?: SocialPlatformType; allAccounts?: boolean; nodeId?: string }) {
  const localizeOption = useLocalizeOptionLabel()
  const t = useT()
  const [chatIdHelpOpen, setChatIdHelpOpen] = useState(false)
  const d = data as SocialPostData
  // Unified node: list ALL accounts and derive the platform from the chosen
  // connection (data.platform). Legacy per-platform nodes: fixed prop platform.
  const { connections, loading } = useSocialConnections(allAccounts ? undefined : platform)
  // For the unified node effectivePlatform can be ANY of the 19 networks (a
  // string), not just the original 7 SocialPlatformType — guard the 7-keyed
  // maps below.
  const effectivePlatform: string | undefined = allAccounts ? d.platform : platform
  const platformActions = PLATFORM_ACTIONS()
  const actions = (effectivePlatform && effectivePlatform in platformActions)
    ? platformActions[effectivePlatform as SocialPlatformType]
    : []
  const charLimit = (effectivePlatform && effectivePlatform in CAPTION_LIMITS)
    ? CAPTION_LIMITS[effectivePlatform as SocialPlatformType]
    : 4096
  const captionLen = (d.caption || "").length

  // Auto-select first connection if none selected. For the unified node this
  // also seeds platform + a sensible default action from that connection.
  useEffect(() => {
    if (!d.connectionId && connections.length > 0) {
      const first = connections[0]
      if (allAccounts) {
        onUpdate({ connectionId: first.id, platform: first.platform, action: defaultActionFor(first.platform) })
      } else {
        onUpdate({ connectionId: first.id })
      }
    }
  }, [connections, d.connectionId, onUpdate, allAccounts])

  const selectedConnection = connections.find((c) => c.id === d.connectionId)

  // Unified account change: write connectionId + derived platform + reset the
  // action to that platform's default (the old action may not exist there).
  const onSelectConnection = (id: string) => {
    const conn = connections.find((c) => c.id === id)
    if (allAccounts && conn) {
      onUpdate({
        connectionId: id,
        platform: conn.platform,
        action: defaultActionFor(conn.platform),
        // What was declared for one account is not declared for another.
        tiktok: undefined,
        aiGenerated: undefined,
        paidPromotion: undefined,
        madeForKids: undefined,
        categoryId: undefined,
        youtubeThumbnailUrl: undefined,
        collaborators: undefined,
        replySettings: undefined,
        linkUrl: undefined,
        firstComment: undefined,
        firstCommentDelayMinutes: undefined,
      })
    } else {
      onUpdate({ connectionId: id, ...(d.tiktok ? { tiktok: undefined } : {}) })
    }
  }

  // Its post is the Calendar step's now: a change made here would reach nothing.
  if (d.movedToCalendar) return <MoveToCalendar data={d} connection={selectedConnection} onUpdate={onUpdate} />

  return (
    <div className="space-y-4">
      <MoveToCalendar data={d} connection={selectedConnection} onUpdate={onUpdate} />

      {/* Connection status */}
      {!loading && connections.length === 0 && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
          <AlertCircle className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
          <div className="text-xs text-amber-700 dark:text-amber-400">
            <p className="font-medium">{t("cfgext.socialNotConnected")}</p>
            <a href="/integrations" className="underline inline-flex items-center gap-1 mt-1">
              {t("cfgext.socialConnectIn", { surface: t("nav.integrations") })} <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      )}

      {/* Account selector */}
      {!loading && connections.length > 0 && (
        <div>
          <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("cfgext.socialAccount")}</Label>
          <Select
            value={d.connectionId || ""}
            onValueChange={onSelectConnection}
          >
            <SelectTrigger className="mt-1.5">
              <SelectValue placeholder={t("cfgext.socialSelectAccount")}>
                {selectedConnection && (
                  <div className="flex items-center gap-2">
                    {selectedConnection.platform_avatar_url && (
                      <img src={selectedConnection.platform_avatar_url} alt="" className="h-4 w-4 rounded-full" />
                    )}
                    <span>{selectedConnection.display_name || selectedConnection.platform_username || t("integ.connected")}</span>
                    {allAccounts && <span className="text-[11px] text-muted-foreground">· {platformLabel(selectedConnection.platform)}</span>}
                  </div>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {connections.map((conn) => (
                <SelectItem key={conn.id} value={conn.id}>
                  <div className="flex items-center gap-2">
                    {conn.platform_avatar_url && (
                      <img src={conn.platform_avatar_url} alt="" className="h-4 w-4 rounded-full" />
                    )}
                    <span>{conn.display_name || conn.platform_username || t("integ.connected")}</span>
                    {allAccounts && <span className="text-[11px] text-muted-foreground">· {platformLabel(conn.platform)}</span>}
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Action selector (hidden for Telegram — auto-detected from connected media) */}
      {actions.length > 1 && effectivePlatform !== "telegram" && (
        <div>
          <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("scriptcfg.sceneAction")}</Label>
          <Select value={d.action} onValueChange={(v) => onUpdate({ action: v })}>
            <SelectTrigger className="mt-1.5">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {actions.map((a) => (
                <SelectItem key={a.value} value={a.value}>{localizeOption(a.label)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Telegram-specific: Chat ID (required — a bot can sit in many chats,
          so every send needs an explicit target) */}
      {effectivePlatform === "telegram" && (
        <div>
          <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">
            {t("cfgext.socialChatId")} <span className="text-red-500">*</span>
          </Label>
          <Input
            value={d.chatId || ""}
            onChange={(e) => onUpdate({ chatId: e.target.value })}
            placeholder={t("cfgext.socialChatIdPh")}
            className={`mt-1.5${(d.chatId || "").trim() ? "" : " border-red-400 dark:border-red-500 focus-visible:ring-red-400"}`}
          />
          <div className="flex items-center justify-between mt-1 gap-2">
            <p className={`text-[11px] ${(d.chatId || "").trim() ? "text-muted-foreground" : "text-red-500 dark:text-red-400"}`}>
              {(d.chatId || "").trim()
                ? t("cfgext.socialChatIdHint")
                : t("cfgext.socialChatIdRequired")}
            </p>
            <button
              type="button"
              onClick={() => setChatIdHelpOpen((v) => !v)}
              className="text-[11px] text-primary-ink hover:text-[#e0005f] underline underline-offset-2 shrink-0"
            >
              {t("cfgext.socialChatIdHelpToggle")}
            </button>
          </div>
          {chatIdHelpOpen && (
            <div className="mt-2 rounded-lg border border-gray-200 dark:border-[#2D2D2D] bg-gray-50 dark:bg-[#252525] p-3 text-[11px] leading-relaxed text-gray-600 dark:text-gray-300 space-y-2">
              {/* Keyed per text run so the <code> tokens (identifiers, never
                  translated) keep their styling and their place in the sentence.
                  A literal space sits beside a code token (every language
                  spaces one); the dictionary joiners carry the rest. */}
              <p>
                <b>{t("cfgext.socialHelpPublicChannel")}</b>{t("common.fragmentGap")}{t("cfgext.socialHelpUseIts")} <code>@username</code> {t("cfgext.socialHelpPartAfter")}{t("common.fragmentGap")}
                <code>t.me/</code>{t("common.sentenceEnd")}{t("common.fragmentGap")}{t("cfgext.kling3ExampleLabel")}{t("common.fragmentGap")}<code>t.me/mychannel</code> → <code>@mychannel</code>{t("common.sentenceEnd")}
              </p>
              <p>
                <b>{t("cfgext.socialHelpPrivateChannel")}</b>{t("common.fragmentGap")}{t("cfgext.socialHelpNumericId")} <code>-100…</code> {t("cfgext.socialHelpAddBot")}{" "}
                <code className="break-all">api.telegram.org/bot&lt;TOKEN&gt;/getUpdates</code> {t("cfgext.socialHelpInBrowser")}{t("common.fragmentGap")}<code>"chat":&#123;"id":-100…&#125;</code>{t("common.sentenceEnd")}{t("common.fragmentGap")}{t("cfgext.socialHelpOrForwardPre")} <code>@getidsbot</code>{t("cfgext.socialHelpOrForwardPost")}
              </p>
              <p className="text-amber-600 dark:text-amber-400">
                {t("cfgext.socialHelpEitherWay")}{t("common.fragmentGap")}
                <b>{t("cfgext.socialHelpAdmin")}</b>{t("common.fragmentGap")}{t("cfgext.socialHelpWithPermission")}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Caption */}
      <MappableField
        field="caption"
        label={effectivePlatform === "youtube" ? t("settings.descriptionTab") : t("cfgext.socialCaption")}
        sources={sources}
        fieldMappings={fieldMappings}
        onMapField={onMapField}
      >
        <TagTextarea
          value={d.caption || ""}
          onChange={(v) => onUpdate({ caption: v })}
          placeholder={platform === "x" ? t("cfgext.socialWriteTweet") : t("cfgext.socialWriteCaption")}
          className="min-h-[80px]"
          maxLength={charLimit}
          rows={3}
          nodeRefs={nodeRefs}
          displayMode={variableDisplayMode}
          refMap={refMap}
        />
        <p className={`text-[11px] mt-1 ${captionLen > charLimit * 0.9 ? "text-amber-500" : "text-muted-foreground"}`}>
          {captionLen}/{charLimit}
        </p>
      </MappableField>

      {/* YouTube-specific fields */}
      {effectivePlatform === "youtube" && (
        <>
          <MappableField
            field="title"
            label={t("scriptcfg.scriptTitle")}
            sources={sources}
            fieldMappings={fieldMappings}
            onMapField={onMapField}
          >
            <TagTextarea
              value={d.title || ""}
              onChange={(v) => onUpdate({ title: v })}
              placeholder={t("cfgext.socialVideoTitlePh")}
              className="mt-1.5"
              maxLength={100}
              rows={1}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
            />
          </MappableField>
          <div>
            <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("apps.tagsLabel")}</Label>
            <Input
              value={(d.tags || []).join(", ")}
              onChange={(e) => onUpdate({ tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })}
              placeholder={t("cfgext.socialTagsPlaceholder")}
              className="mt-1.5"
            />
          </div>
          <div>
            <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("cfgext.socialPrivacy")}</Label>
            <Select value={d.privacy || "private"} onValueChange={(v) => onUpdate({ privacy: v })}>
              <SelectTrigger className="mt-1.5">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="private">{t("cfgext.socialPrivate")}</SelectItem>
                <SelectItem value="unlisted">{t("apps.unlisted")}</SelectItem>
                <SelectItem value="public">{t("cfgext.socialPublic")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </>
      )}

      {(effectivePlatform === "youtube" || effectivePlatform === "x" || effectivePlatform === "instagram" || effectivePlatform === "instagram-standalone" ||
        // Facebook has the label for reels only.
        (effectivePlatform === "facebook" && d.action === "post-video")) && (
        <PostDisclosureSettings platform={effectivePlatform} data={d} onUpdate={onUpdate} />
      )}

      {effectivePlatform === "youtube" && d.action !== "upload-short" && (
        <YoutubeThumbnailField
          value={d.youtubeThumbnailUrl}
          onChange={(youtubeThumbnailUrl) => onUpdate({ youtubeThumbnailUrl })}
          {...(nodeId ? { uploadId: `${nodeId}:youtubeThumbnailUrl` } : {})}
        />
      )}

      {(effectivePlatform === "x" || effectivePlatform === "linkedin") && (
        <PostReplySettings platform={effectivePlatform} data={d} onUpdate={onUpdate} />
      )}

      {effectivePlatform === "tiktok" && <TiktokPostSettingsFields data={d} onUpdate={onUpdate} />}

      {/* Published result */}
      {d.executionStatus === "completed" && d.platformPostUrl && (
        <div className="p-2 rounded-lg bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800">
          <a
            href={d.platformPostUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-green-700 dark:text-green-400 underline inline-flex items-center gap-1"
          >
            {t("cfgext.socialViewPost")} <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      {d.executionStatus === "completed" && d.platformPostWarning && (
        <p className="text-xs text-amber-700 dark:text-amber-400">{d.platformPostWarning}</p>
      )}

      {d.executionStatus === "failed" && d.errorMessage && (
        <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800">
          <p className="text-xs text-red-700 dark:text-red-400">{d.errorMessage}</p>
        </div>
      )}
    </div>
  )
}

export function InstagramPostConfig(props: ConfigProps<SocialPostData>) {
  return <SocialConfigBase {...props} platform="instagram" />
}

export function TiktokPostConfig(props: ConfigProps<SocialPostData>) {
  return <SocialConfigBase {...props} platform="tiktok" />
}

export function YoutubeUploadConfig(props: ConfigProps<SocialPostData> & { nodeId?: string }) {
  return <SocialConfigBase {...props} platform="youtube" />
}

export function LinkedinPostConfig(props: ConfigProps<SocialPostData>) {
  return <SocialConfigBase {...props} platform="linkedin" />
}

export function XPostConfig(props: ConfigProps<SocialPostData>) {
  return <SocialConfigBase {...props} platform="x" />
}

export function FacebookPostConfig(props: ConfigProps<SocialPostData>) {
  return <SocialConfigBase {...props} platform="facebook" />
}

export function TelegramPostConfig(props: ConfigProps<SocialPostData>) {
  return <SocialConfigBase {...props} platform="telegram" />
}

/** Unified node — one account picker across ALL connected networks; the
 *  platform follows the chosen connection. */
export function PublishSocialConfig(props: ConfigProps<SocialPostData> & { nodeId?: string }) {
  return <SocialConfigBase {...props} allAccounts />
}
