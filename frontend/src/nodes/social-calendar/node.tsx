import { memo } from "react"
import { Position, type NodeProps } from "@xyflow/react"
import { AlertCircle, Braces, CalendarClock, ExternalLink, Film, Image as ImageIcon, Loader2, Type } from "lucide-react"
import { BaseNode } from "@/components/nodes/base-node"
import { EditableNodeLabel } from "@/components/nodes/editable-node-label"
import { HandleWithPopover, HANDLE_COLORS, TEXT_HANDLE_COLOR } from "@/components/nodes/handle-with-popover"
import { NodeJobProgress } from "@/components/nodes/node-job-progress"
import { RunNodeButton } from "@/components/nodes/run-node-button"
import { useUnitNodeKit } from "@/components/nodes/use-unit-node-kit"
import { useModelCredits } from "@/hooks/use-model-credit-cost"
import { calendarPageUrl } from "@/lib/calendar-page"
import { DATA_HANDLE_COLORS } from "@/lib/data-handles"
import { ACCEPTS_VIDEO, FFMPEG_COLORS, unitInputConnectionAccepted } from "@/lib/ffmpeg-handles"
import { uiLocale, useT, type MessageKey } from "@/lib/i18n"
import { PLATFORM_LABELS } from "@/lib/social-media-specs"
import type { UnitNodeComponent } from "../kit"
import { definition } from "./definition.generated"
import type { CalendarAccount, CalendarPosts, SocialCalendarData } from "./types"

const ACCEPTS_PICTURE = (type: string) => unitInputConnectionAccepted(definition, "image", type)
const ACCEPTS_TEXT = (type: string) => unitInputConnectionAccepted(definition, "text", type)

const WHEN: Readonly<Record<CalendarAccount["when"], MessageKey>> = {
  usual: "socialCalendar.whenUsual",
  nextDay: "socialCalendar.whenNextDay",
  now: "socialCalendar.whenNow",
}
const SKIPPED: Readonly<Record<CalendarPosts["skipped"][number]["reason"], MessageKey>> = {
  gone: "socialCalendar.skippedGone",
  network: "socialCalendar.skippedNetwork",
  file: "socialCalendar.skippedFile",
}
const platformName = (platform: string): string => (PLATFORM_LABELS as Record<string, string>)[platform] ?? platform

const postsOf = (raw: unknown): CalendarPosts | null => {
  const value = raw as CalendarPosts | null | undefined
  return Array.isArray(value?.posts) && Array.isArray(value.skipped) ? value : null
}

const WAITS: Readonly<Record<string, MessageKey>> = {
  "network-waits": "socialCalendar.waitsNetwork",
  "tiktok-choices": "socialCalendar.waitsTiktok",
  reconnect: "socialCalendar.reconnect",
  "text-too-long": "socialCalendar.waitsText",
  "no-title": "socialCalendar.waitsTitle",
  "step-name": "socialCalendar.waitsStepName",
  "no-clock": "socialCalendar.waitsClock",
  "needs-changes": "socialCalendar.waitsChanges",
}

function Row({ name, platform, detail, note }: { readonly name: string; readonly platform: string; readonly detail: string; readonly note?: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3 border-t border-border/60 py-1.5 first:border-t-0">
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-medium">{name}</span>
        <span className="block text-[11px] text-muted-foreground">{platformName(platform)}</span>
        {note && <span className="block text-[11px] text-muted-foreground">{note}</span>}
      </span>
      <span className="shrink-0 text-[11px] text-end">{detail}</span>
    </li>
  )
}

/** The last run's posts: when each goes out, how many wait for the person, and what was left out. */
function RunResult({ result }: { readonly result: CalendarPosts }) {
  const t = useT()
  const date = new Intl.DateTimeFormat(uiLocale(), { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })
  const waiting = result.posts.filter((post) => post.status === "draft").length
  const scheduled = result.posts.length - waiting
  const page = calendarPageUrl()
  return (
    <div className="flex flex-col gap-1.5 text-xs">
      <p role="status" className="font-medium">
        {[waiting > 0 && t("socialCalendar.waiting", { count: waiting }), scheduled > 0 && t("socialCalendar.scheduled", { count: scheduled })].filter(Boolean).join(" · ")}
      </p>
      <ul>
        {result.posts.map((post) => (
          <Row
            key={post.accountId}
            name={post.name}
            platform={post.platform}
            detail={post.scheduledAt ? date.format(new Date(post.scheduledAt)) : t("socialCalendar.noDate")}
            note={post.status === "queued" ? t("socialCalendar.isScheduled") : [t("socialCalendar.isWaiting"), post.waits && WAITS[post.waits] && t(WAITS[post.waits]!)].filter(Boolean).join(". ")}
          />
        ))}
      </ul>
      {result.skipped.map((skip) => (
        <p key={skip.accountId} className="text-[11px] text-amber-600 dark:text-amber-400">{t(SKIPPED[skip.reason], { account: skip.name })}</p>
      ))}
      {page && (
        <a href={page} target="_blank" rel="noopener noreferrer" className="nodrag inline-flex items-center justify-center gap-1.5 rounded-md border border-border py-1.5 hover:bg-muted/40" onClick={(e) => e.stopPropagation()}>
          {t("socialCalendar.open")} <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </div>
  )
}

// The pips render beside BaseNode (its handles are `external`), as every
// media node's do: handle-color-guard resolves their colours, and
// unit.json handles is the one declaration they must match.
function SocialCalendarNode({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as SocialCalendarData
  const kit = useUnitNodeKit(id)
  const credits = useModelCredits("social-calendar", 0)
  const status = nodeData.executionStatus ?? "idle"
  const running = status === "running" || status === "pending"
  const accounts = nodeData.accounts ?? []
  const result = running || status === "failed" ? null : postsOf(nodeData.calendarPosts)
  return (
    <div className="relative" style={{ maxWidth: "300px" }}>
      <EditableNodeLabel label={nodeData.label} icon={<CalendarClock className="w-3.5 h-3.5" />} onSave={(label) => kit.updateNodeData({ label })} />
      <BaseNode
        id={id}
        label={nodeData.label}
        icon={<CalendarClock className="h-4 w-4" />}
        category="output"
        credits={credits}
        selected={selected}
        isRunning={running}
        hideHeader
        minWidth={270}
        topToolbarContent={<RunNodeButton nodeId={id} credits={credits} isRunning={running} onRun={() => kit.run()} disabled={accounts.length === 0} disabledReason={accounts.length === 0 ? t("socialCalendar.needAccount") : undefined} />}
        handles={[
          { id: "videos", type: "target", position: Position.Left, customStyle: { top: "24px", left: "-29px" }, external: true },
          { id: "image", type: "target", position: Position.Left, customStyle: { top: "50%", left: "-29px" }, external: true },
          { id: "text", type: "target", position: Position.Left, customStyle: { top: "calc(100% - 24px)", left: "-29px" }, external: true },
          { id: "posts", type: "source", position: Position.Right, customStyle: { top: "24px", right: "-29px" }, external: true },
        ]}
      >
        <div className="flex flex-col gap-2 p-3" style={{ minHeight: 130 }}>
          {running && (
            <div className="flex flex-1 flex-col items-center justify-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
              <NodeJobProgress progress={nodeData.currentJobProgress} />
            </div>
          )}
          {status === "failed" && (
            <div role="alert" className="flex flex-col items-center gap-1 rounded-md bg-red-500/5 p-2 text-xs text-red-500">
              <span className="flex items-center gap-1.5 font-medium"><AlertCircle className="w-4 h-4 shrink-0" />{t("node.failed")}</span>
              {nodeData.errorMessage && <p className="text-[11px] text-center line-clamp-3" title={nodeData.errorMessage}>{nodeData.errorMessage}</p>}
            </div>
          )}
          {result && <RunResult result={result} />}
          {!running && !result && accounts.length > 0 && (
            <div className="flex flex-col gap-1 text-xs">
              <p className="text-[11px] text-muted-foreground">{t(nodeData.mode === "auto" ? "socialCalendar.modeAuto" : "socialCalendar.modeWait")}</p>
              <ul>{accounts.map((a) => <Row key={a.id} name={a.name} platform={a.platform} detail={t(WHEN[a.when] ?? WHEN.usual)} />)}</ul>
            </div>
          )}
          {!running && !result && accounts.length === 0 && (
            <button type="button" onClick={() => kit.toggleSettings()} className="nodrag flex flex-1 flex-col items-center justify-center gap-1.5 rounded-md border-2 border-dashed border-muted-foreground/20 p-3 text-muted-foreground hover:bg-muted/30">
              <CalendarClock className="w-6 h-6" />
              <span className="text-xs text-center">{t("socialCalendar.chooseAccounts")}</span>
            </button>
          )}
        </div>
      </BaseNode>
      <HandleWithPopover nodeId={id} nodeType="social-calendar" handleId="videos" type="target" position={Position.Left} label="Videos" color={FFMPEG_COLORS.video} icon={<Film />} side="left" top="24px" accepts={ACCEPTS_VIDEO} />
      <HandleWithPopover nodeId={id} nodeType="social-calendar" handleId="image" type="target" position={Position.Left} label="Picture" color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left" top="50%" accepts={ACCEPTS_PICTURE} />
      <HandleWithPopover nodeId={id} nodeType="social-calendar" handleId="text" type="target" position={Position.Left} label="Text" color={TEXT_HANDLE_COLOR} icon={<Type />} side="left" top="calc(100% - 24px)" accepts={ACCEPTS_TEXT} />
      <HandleWithPopover nodeId={id} nodeType="social-calendar" handleId="posts" type="source" position={Position.Right} label="Posts" color={DATA_HANDLE_COLORS.json} icon={<Braces />} side="right" top="24px" />
    </div>
  )
}

export const NodeComponent: UnitNodeComponent = memo(SocialCalendarNode)
