"use client"

import { useState } from "react"
import { Copy, Check, Plus, Trash2 } from "lucide-react"
import { nanoid } from "nanoid"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useT, tx } from "@/lib/i18n"
import { formatDateTime } from "@/lib/i18n/format"
import { useLocalizeNodeLabel } from "@/lib/i18n/labels"
import { toast } from "sonner"
import { TELEGRAM_FEED_LIMIT_MAX, TELEGRAM_FEED_PEEK_MAX } from "@nodaro/shared/social"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useResetTelegramFeedCursorMutation, useTelegramFeedCursor } from "@/hooks/queries/use-telegram-feed-queries"
import { telegramChannelFetchApi } from "@/lib/api"
import { withRunInFlight } from "@/hooks/run-in-flight"
import type { WebhookParam, TelegramTriggerData, TelegramChannelFeedData } from "@/types/nodes"
import type { ConfigProps } from "./types"
import { useSocialConnections } from "./social-configs"
import { useWebhookTriggerUrl } from "@/hooks/use-webhook-trigger-url"
import { webhookEndpointUrl } from "@/lib/webhook-url"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

// ── Webhook Trigger ────────────────────────────────────────────

interface WebhookTriggerData {
  webhookToken?: string
  webhookUrl?: string
  label?: string
  params?: WebhookParam[]
}

export function WebhookTriggerConfig({ data, onUpdate, nodeId }: ConfigProps<WebhookTriggerData> & { nodeId?: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)

  // The URL lives on the trigger row the server keeps for this node; node data
  // only ever carried one in workflows from before the rows existed.
  const live = useWebhookTriggerUrl(nodeId)
  const webhookUrl = live.url ?? (data.webhookUrl ? webhookEndpointUrl(data.webhookUrl) : "")
  const webhookToken = live.token ?? data.webhookToken ?? ""
  const hasToken = !!webhookUrl && !!webhookToken
  const params = data.params ?? []

  const handleCopy = () => {
    if (!webhookUrl) return
    navigator.clipboard.writeText(webhookUrl)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const addParam = () => {
    onUpdate({
      params: [...params, { id: nanoid(), name: "", type: "text" }],
    })
  }

  const updateParam = (index: number, patch: Partial<WebhookParam>) => {
    const updated = params.map((p, i) => (i === index ? { ...p, ...patch } : p))
    onUpdate({ params: updated })
  }

  const removeParam = (index: number) => {
    onUpdate({ params: params.filter((_, i) => i !== index) })
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Label>{t("utilcfg.webhookUrl")}</Label>
        {hasToken ? (
          <div className="flex items-center gap-2 mt-1">
            <Input dir="ltr"
              value={webhookUrl}
              readOnly
              className="text-xs font-mono bg-muted/30"
            />
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 h-9 w-9 p-0"
              onClick={handleCopy}
              title={t("cfgshared.copyUrl")}
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-green-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground mt-1 p-2 bg-muted/30 rounded-md border border-dashed border-border">
            {live.loading ? t("common.loading") : t("cfgext.trigWebhookSaveHint")}
          </p>
        )}
      </div>

      {hasToken && (
        <div className="text-xs text-muted-foreground bg-muted/30 rounded-lg px-3 py-2 border border-border">
          <span className="font-medium">{t("cfgext.trigTokenLabel")}</span>{" "}
          <span className="font-mono">{webhookToken.slice(0, 8)}{"••••••••"}</span>
          <Button
            variant="ghost"
            size="sm"
            className="h-5 text-[11px] ms-2 px-1.5"
            onClick={() => navigator.clipboard.writeText(webhookToken)}
          >
            {t("apiTok.copy")}
          </Button>
        </div>
      )}

      <div className="border-t border-border pt-3">
        <div className="flex items-center justify-between mb-2">
          <Label>{t("cfgext.trigOutputParameters")}</Label>
          <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={addParam}>
            <Plus className="h-3 w-3" />
            {t("cfgshared.add")}
          </Button>
        </div>

        {params.length === 0 && (
          <p className="text-[11px] text-muted-foreground bg-muted/30 rounded-md px-3 py-2 border border-dashed border-border">
            {t("cfgext.trigNoParams")}
          </p>
        )}

        <div className="flex flex-col gap-2">
          {params.map((param, i) => (
            <div key={param.id} className="flex items-center gap-1.5">
              <Input
                value={param.name}
                onChange={(e) => updateParam(i, { name: e.target.value })}
                placeholder={t("utilcfg.phParamName")}
                className="text-xs h-8 flex-1"
              />
              <Select
                value={param.type}
                onValueChange={(v) => updateParam(i, { type: v as WebhookParam["type"] })}
              >
                <SelectTrigger className="h-8 w-[100px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="text">{t("out.text")}</SelectItem>
                  <SelectItem value="imageUrl">{t("inputcfg.imageUrl")}</SelectItem>
                  <SelectItem value="videoUrl">{t("inputcfg.videoUrl")}</SelectItem>
                  <SelectItem value="audioUrl">{t("inputcfg.audioUrl")}</SelectItem>
                </SelectContent>
              </Select>
              <Button aria-label={t("common.delete")}
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0 shrink-0 text-muted-foreground hover:text-destructive"
                onClick={() => removeParam(i)}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ── Schedule Trigger ───────────────────────────────────────────
// Lives in ./schedule-trigger-config.tsx (rules, preview, Active/Paused).

// ── Telegram Trigger ────────────────────────────────────────────

// Same rule as INTERVAL_OPTIONS: a live getter, never a frozen module const.
function TELEGRAM_MESSAGE_TYPES(): ReadonlyArray<{ value: string; label: string }> {
  return [
    { value: "text", label: tx("out.text") },
    { value: "photo", label: tx("cfgext.trigPhoto") },
    { value: "video", label: tx("common.video") },
    { value: "audio", label: tx("usage.catAudio") },
    { value: "document", label: tx("cfgext.trigDocument") },
  ]
}

// Spelled out rather than derived from the table above: deriving it would call
// tx() at import time — exactly the boot-locale freeze the getter avoids.
const DEFAULT_MESSAGE_TYPE_FILTERS = ["text", "photo", "video", "audio", "document"]

export function TelegramTriggerConfig({ data, onUpdate }: ConfigProps<TelegramTriggerData>) {
  const t = useT()
  const d = data as TelegramTriggerData
  const { connections, loading: loadingConnections } = useSocialConnections("telegram")

  const selectedFilters: string[] = d.messageTypeFilters ?? DEFAULT_MESSAGE_TYPE_FILTERS

  const toggleMessageType = (value: string, checked: boolean) => {
    const next = checked
      ? [...selectedFilters, value]
      : selectedFilters.filter((v) => v !== value)
    onUpdate({ messageTypeFilters: next })
  }

  const isActive = d.isActive ?? false
  // A bot is what there is to point at Telegram — "active" without one is a
  // wish, and the server projects nothing for it. Say so instead of showing
  // a green light for a trigger that will never fire.
  const hasBot = !!d.connectionId
  const listening = isActive && hasBot

  const handleToggleActive = () => {
    onUpdate({ isActive: !isActive })
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Status indicator */}
      <div className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium ${
        listening
          ? "bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800 text-green-700 dark:text-green-400"
          : isActive
            ? "bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-400"
            : "bg-gray-50 dark:bg-[#2D2D2D] border-gray-200 dark:border-[#2D2D2D] text-gray-500 dark:text-[#64748B]"
      }`}>
        <div className={`h-2 w-2 rounded-full ${listening ? "bg-green-500" : isActive ? "bg-amber-500" : "bg-gray-400"}`} />
        {listening ? t("cfgext.trigActiveListening") : isActive ? t("cfgext.trigPickBotFirst") : t("sched.inactive")}
      </div>

      {/* Connection selector */}
      <div>
        <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("cfgext.trigTelegramBot")}</Label>
        {!loadingConnections && connections.length === 0 ? (
          <p className="text-xs text-muted-foreground mt-1.5 p-2 bg-muted/30 rounded-md border border-dashed border-border">
            {t("cfgext.trigNoTelegramBot")}{t("common.fragmentGap")}
            <a href="/integrations" className="underline">{t("cfgext.socialConnectIn", { surface: t("nav.integrations") })}</a>
            {t("common.sentenceEnd")}
          </p>
        ) : (
          <Select
            value={d.connectionId || ""}
            onValueChange={(v) => onUpdate({ connectionId: v })}
          >
            <SelectTrigger className="mt-1.5">
              <SelectValue placeholder={t("cfgext.trigSelectBot")} />
            </SelectTrigger>
            <SelectContent>
              {connections.map((conn) => (
                <SelectItem key={conn.id} value={conn.id}>
                  {conn.display_name || conn.platform_username || t("cfgext.trigTelegramBot")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Chat ID filter */}
      <div>
        <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("cfgext.trigChatIdFilter")}</Label>
        <Input
          value={d.chatIdFilter || ""}
          onChange={(e) => onUpdate({ chatIdFilter: e.target.value })}
          placeholder={t("cfgext.trigChatIdFilterPh")}
          className="mt-1.5"
        />
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("cfgext.trigChatIdFilterHint")}
        </p>
      </div>

      {/* Message type filters */}
      <div>
        <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("cfgext.trigMessageTypes")}</Label>
        <div className="flex flex-col gap-2 mt-2">
          {TELEGRAM_MESSAGE_TYPES().map((type) => (
            <div key={type.value} className="flex items-center gap-2">
              <Checkbox
                id={`msg-type-${type.value}`}
                checked={selectedFilters.includes(type.value)}
                onCheckedChange={(checked) => toggleMessageType(type.value, !!checked)}
              />
              <label htmlFor={`msg-type-${type.value}`} className="text-sm cursor-pointer">
                {type.label}
              </label>
            </div>
          ))}
        </div>
      </div>

      {/* Activate / Deactivate */}
      <div>
        <Button
          variant={isActive ? "outline" : "default"}
          className={isActive ? "w-full border-destructive/30 text-destructive hover:bg-destructive/10" : "w-full bg-cta hover:bg-cta-hover text-white"}
          onClick={handleToggleActive}
          disabled={!isActive && !hasBot}
        >
          {isActive ? t("cfgext.trigDeactivate") : t("cfgext.trigActivate")}
        </Button>
        {/* The switch is intent; the server registers the bot with Telegram
            when the graph is saved, so never let the button imply otherwise. */}
        <p className="text-[11px] text-muted-foreground mt-1.5 text-center">
          {t("cfgext.trigAppliesOnSave")}
        </p>
      </div>
    </div>
  )
}

export function TelegramChannelFeedConfig({ data, onUpdate, nodeId }: ConfigProps<TelegramChannelFeedData> & { nodeId?: string }) {
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const d = data as TelegramChannelFeedData
  const workflowId = useWorkflowStore((s) => s.workflowId)
  const tracked = !!workflowId && !!nodeId
  const { data: cursor } = useTelegramFeedCursor(tracked ? workflowId : null, nodeId ?? "", d.channel)
  const resetCursor = useResetTelegramFeedCursorMutation(workflowId, nodeId ?? "", d.channel)
  const [confirmReset, setConfirmReset] = useState(false)
  const [peeking, setPeeking] = useState(false)
  const limit = d.limit ?? 5
  const peekCount = Math.min(limit, TELEGRAM_FEED_PEEK_MAX)
  const peek = async () => {
    const channel = (d.channel || "").trim()
    if (!channel || peeking || !nodeId) return
    setPeeking(true)
    try {
      // A paid fetch whose posts land on the node: the node shows a run in
      // flight from before the request until the posts are written (T100), so
      // a read-only answer reaching the canvas meanwhile cannot drop them.
      const res = await withRunInFlight(nodeId, async () => {
        const fetched = await telegramChannelFetchApi({ channel, limit: peekCount, mode: "peek" })
        onUpdate({ generatedJson: fetched.posts, generatedText: fetched.text, executionStatus: "completed", errorMessage: undefined })
        return fetched
      })
      if (!res) return
      toast.success(res.count > 0 ? tx("nodeRun.readNewPostS", { count: res.count }) : tx("nodeRun.noNewPosts"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tx("nodeRun.failedToReadChannel"), ...walletOfferToastArgs(err))
    } finally {
      setPeeking(false)
    }
  }
  return (
    <div className="space-y-4">
      <div>
        <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">
          {t("utilcfg.channel")} <span className="text-red-500">*</span>
        </Label>
        <Input
          value={d.channel || ""}
          onChange={(e) => onUpdate({ channel: e.target.value })}
          placeholder={t("cfgext.trigChannelPh")}
          className="mt-1.5"
        />
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("cfgext.trigChannelHint")}
        </p>
      </div>

      <div>
        <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("cfgext.trigMaxPostsPerRun")}</Label>
        <Input
          type="number"
          min={1}
          max={TELEGRAM_FEED_LIMIT_MAX}
          value={d.limit ?? 5}
          onChange={(e) => {
            const n = parseInt(e.target.value, 10)
            onUpdate({ limit: Number.isFinite(n) ? Math.max(1, Math.min(TELEGRAM_FEED_LIMIT_MAX, n)) : 5 })
          }}
          className="mt-1.5"
        />
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("cfgext.feedMaxPostsHint")}
        </p>
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("cfgext.trigPairWithSchedule", { node: localizeNode("Schedule Trigger") })}
        </p>
      </div>

      <div>
        <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("cfgext.feedPosition")}</Label>
        <p className="text-xs text-muted-foreground mt-1.5">
          {!tracked
            ? t("cfgext.feedSaveFirst")
            : cursor?.lastSeenId != null
              ? t("cfgext.feedLastSeen", { id: cursor.lastSeenId, when: cursor.updatedAt ? formatDateTime(cursor.updatedAt) : "" })
              : t("cfgext.feedNotStarted")}
        </p>
        <div className="flex flex-wrap gap-2 mt-2">
          {confirmReset ? (
            <>
              <Button
                size="sm"
                variant="destructive"
                disabled={resetCursor.isPending}
                onClick={() =>
                  resetCursor.mutate(undefined, {
                    onSuccess: () => {
                      toast.success(tx("cfgext.feedResetDone"))
                      setConfirmReset(false)
                    },
                    onError: (err) => toast.error(err instanceof Error ? err.message : tx("apiErr.resetFeedCursor"), ...walletOfferToastArgs(err)),
                  })
                }
              >
                {t("cfgext.feedResetConfirm", { n: limit })}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmReset(false)}>
                {t("common.cancel")}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="outline" disabled={!tracked || cursor?.lastSeenId == null} onClick={() => setConfirmReset(true)}>
              {t("cfgext.feedReset")}
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={peeking || !d.channel} onClick={() => void peek()}>
            {t("cfgext.feedPeek", { n: peekCount })}
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground mt-1">{t("cfgext.feedPeekHint")}</p>
      </div>

      <div className="space-y-1">
        <p className="text-[11px] text-muted-foreground">{t("cfgext.feedOutputsHint")}</p>
        <p className="text-[11px] text-muted-foreground">{t("cfgext.feedMediaExpiry")}</p>
      </div>

      {d.executionStatus === "failed" && d.errorMessage && (
        <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800">
          <p className="text-xs text-red-700 dark:text-red-400">{d.errorMessage}</p>
        </div>
      )}
    </div>
  )
}
