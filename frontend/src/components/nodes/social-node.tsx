"use client"

import { useT } from "@/lib/i18n"
import { memo } from "react"
import { Position, type NodeProps } from "@xyflow/react"
import { Instagram, Video, Youtube, Linkedin, Twitter, Facebook, CheckCircle, AlertCircle, Send, Loader2, CalendarClock } from "lucide-react"
import { BaseNode } from "./base-node"
import { EditableNodeLabel } from "./editable-node-label"
import { HandleIcon } from "./handle-icon"
import { RunNodeButton } from "./run-node-button"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { NodeJobProgress } from "./node-job-progress"
import { PLATFORM_LABELS } from "@/lib/social-media-specs"
import { isTiktokPost, tiktokPostProblem } from "@/lib/tiktok-post"
import type { SocialPostData, SocialPlatformType } from "@/types/nodes"

const PLATFORM_ICONS: Record<SocialPlatformType, React.ReactNode> = {
  instagram: <Instagram className="h-4 w-4" />,
  tiktok: <Video className="h-4 w-4" />,
  youtube: <Youtube className="h-4 w-4" />,
  linkedin: <Linkedin className="h-4 w-4" />,
  x: <Twitter className="h-4 w-4" />,
  facebook: <Facebook className="h-4 w-4" />,
  telegram: <Send className="h-4 w-4" />,
}

function SocialNodeComponent({ id, type, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as SocialPostData
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  const platform = nodeData.platform
  const icon = PLATFORM_ICONS[platform] || PLATFORM_ICONS.instagram
  const moved = nodeData.movedToCalendar === true
  const status = nodeData.executionStatus ?? "idle"
  const problem = !moved && isTiktokPost(type, platform) ? tiktokPostProblem(nodeData) : null
  const credits = useModelCredits("social-publish", 1)
  const listTotal = (nodeData as Record<string, unknown>).__listTotal as number | undefined

  return (
    <div className="relative max-w-[220px]">
      <EditableNodeLabel
        label={nodeData.label}
        icon={icon}
        onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
      />
      <BaseNode
        id={id}
        label={nodeData.label}
        icon={icon}
        category="output"
        credits={credits}
        selected={selected}
        isRunning={status === "running"}
        minWidth={220}
        hideHeader
        topToolbarContent={
                      <RunNodeButton nodeId={id} credits={credits} isRunning={status === "running"} onRun={(nid) => runSingleNode?.(nid)} disabled={problem !== null} disabledReason={problem ? t(problem) : undefined} />
        }
        handles={[
          { id: "in", type: "target", position: Position.Left, customStyle: { top: 'calc(100% - 24px)', left: '-29px' }, hideHandle: true },
          { id: "out", type: "source", position: Position.Right, customStyle: { top: '24px', right: '-29px' }, hideHandle: true },
        ]}
      >
        <div className="p-3 flex flex-col items-center justify-center gap-2" style={{ minHeight: '100px' }}>
          {moved && status !== "running" && (
            <div className="flex flex-col items-center gap-2 text-muted-foreground">
              <CalendarClock className="w-8 h-8" />
              <span className="text-[11px] text-center">{t("cfgext.socialMovedToCalendar")}</span>
            </div>
          )}

          {status === "running" && (
            <div className="flex flex-col items-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              <NodeJobProgress progress={nodeData.currentJobProgress} />
              <span className="text-[11px] text-muted-foreground">{t("node.publishing")}</span>
            </div>
          )}

          {!moved && status === "completed" && (
            <div className="flex flex-col items-center gap-2">
              <CheckCircle className="w-6 h-6 text-green-500" />
              <span className="text-[11px] font-medium text-green-600 dark:text-green-400">{t("node.published")}</span>
              {nodeData.platformPostUrl && (
                <a
                  href={nodeData.platformPostUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] text-primary-ink hover:underline truncate max-w-[180px]"
                  onClick={(e) => e.stopPropagation()}
                >
                  {t("cfgext.socialViewPost")}
                </a>
              )}
            </div>
          )}

          {!moved && status === "failed" && (
            <div className="flex flex-col items-center gap-1.5">
              <AlertCircle className="w-6 h-6 text-red-500" />
              <span className="text-[11px] font-medium text-red-500">{t("node.failed")}</span>
              {nodeData.errorMessage && (
                <p className="text-[11px] text-center text-red-400 line-clamp-2 max-w-[180px]" title={nodeData.errorMessage}>
                  {nodeData.errorMessage}
                </p>
              )}
            </div>
          )}

          {!moved && status === "idle" && (
            <div className="flex flex-col items-center gap-2 text-muted-foreground">
              <Send className="w-8 h-8" />
              <span className="text-[11px]">
                {nodeData.caption
                  ? nodeData.caption.slice(0, 50) + (nodeData.caption.length > 50 ? "..." : "")
                  : t("node.postToPlatform", { platform: PLATFORM_LABELS[platform] })}
              </span>
              {nodeData.action === "post-carousel" && listTotal && listTotal > 0 && (
                <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted/40 text-muted-foreground">
                  {listTotal === 1 ? t("inputcfg.itemOne", { n: listTotal }) : t("inputcfg.items2", { n: listTotal })}
                </span>
              )}
            </div>
          )}
        </div>
      </BaseNode>
      <HandleIcon icon={icon} color="green" side="left" top="calc(100% - 24px)" />
      <HandleIcon icon={icon} color="green" top="24px" />
    </div>
  )
}

export const SocialNode = memo(SocialNodeComponent)
