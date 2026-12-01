"use client"

import { useT } from "@/lib/i18n"
import { memo, useCallback, useEffect } from "react"
import { CachedImage } from "@/components/ui/cached-image"
import { Position, type NodeProps } from "@xyflow/react"
import { Eye, FileText, ImageIcon, Film, Music } from "lucide-react"
import { BaseNode } from "./base-node"
import { RunNodeButton } from "./run-node-button"
import { EditableNodeLabel } from "./editable-node-label"
import { HandleWithPopover, HANDLE_COLORS } from "./handle-with-popover"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { isMediaUrl } from "@/lib/media-type"
import { getPreviewItemKey } from "@/lib/preview-items"
import { isNodeOf } from "@/lib/workflow-node"
import {
  buildPreviewFingerprint,
  collectPreviewItems,
} from "@/components/editor/workflow-editor/preview-items"
import type { PreviewNodeData, PreviewItem } from "@/types/nodes"

const TYPE_ICON: Record<PreviewItem["type"], React.ReactNode> = {
  text: <FileText className="w-3 h-3 shrink-0 text-blue-400" />,
  image: <ImageIcon className="w-3 h-3 shrink-0 text-pink-400" />,
  video: <Film className="w-3 h-3 shrink-0 text-purple-400" />,
  audio: <Music className="w-3 h-3 shrink-0 text-amber-400" />,
  data: <FileText className="w-3 h-3 shrink-0 text-slate-400" />,
}

// Preview is a neutral pass-through that accepts ANY source type.
const ACCEPTS_ANY = () => true

function PreviewItemRow({ item }: { readonly item: PreviewItem }) {
  return (
    <div className="flex items-start gap-1.5 px-1.5 py-1 rounded bg-muted/30">
      {TYPE_ICON[item.type]}
      <div className="flex-1 min-w-0">
        <span className="text-[11px] text-muted-foreground block truncate">{item.sourceNodeLabel}</span>
        {item.type === "image" && isMediaUrl(item.value) ? (
          <CachedImage
            src={item.value}
            alt=""
            className="w-full h-14 object-cover rounded mt-0.5"
            loading="lazy"
            thumbnail
            thumbnailWidth={120}
          />
        ) : item.type === "video" && isMediaUrl(item.value) ? (
          <video
            src={item.value}
            crossOrigin="anonymous"
            className="w-full h-14 object-cover rounded mt-0.5"
            muted
            playsInline
            preload="none"
          />
        ) : item.type === "audio" && isMediaUrl(item.value) ? (
          <span className="text-[11px] text-foreground/80 truncate block">{item.value.split("/").pop()}</span>
        ) : (
          <p className="text-[11px] text-foreground/80 line-clamp-2 break-words">{item.value}</p>
        )}
      </div>
    </div>
  )
}

function PreviewNodeComponent({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as PreviewNodeData
  const allItems = nodeData.previewItems ?? []
  const visibleItems = allItems.filter((item) => item.visible !== false)
  const runFromHere = useWorkflowStore((s) => s.runFromHere)
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const status = nodeData.executionStatus ?? "idle"
  const hiddenCount = allItems.length - visibleItems.length

  // Auto-collect: compute a fingerprint of upstream outputs so we re-render
  // only when an edge changes or an upstream node produces new output.
  const upstreamFingerprint = useWorkflowStore(
    useCallback((s) => {
      return buildPreviewFingerprint(id, s.nodes, s.edges)
    }, [id])
  )

  // When the fingerprint changes, re-collect upstream data without requiring
  // manual execution. This mirrors the logic in execute-node.ts for "preview".
  useEffect(() => {
    const { nodes: currentNodes, edges: currentEdges } = useWorkflowStore.getState()
    const thisNode = currentNodes.find((n) => n.id === id)
    if (!isNodeOf(thisNode, "preview")) return
    const prevData = thisNode.data

    const { ordered, itemOrder } = collectPreviewItems(id, currentNodes, currentEdges, prevData)

    // Only update if items actually changed to avoid infinite loops
    const prevItems = prevData.previewItems ?? []
    const changed =
      ordered.length !== prevItems.length ||
      ordered.some((item, i) =>
        item.value !== prevItems[i]?.value ||
        item.type !== prevItems[i]?.type ||
        getPreviewItemKey(item) !== getPreviewItemKey(prevItems[i] ?? item) ||
        item.sourceNodeLabel !== prevItems[i]?.sourceNodeLabel
      )

    if (changed) {
      updateNodeData(id, {
        previewItems: ordered,
        itemOrder,
      })
    }
  }, [upstreamFingerprint, id, updateNodeData])

  return (
    <div className="relative" style={{ maxWidth: '260px' }}>
      <EditableNodeLabel
        label={nodeData.label}
        icon={<Eye className="w-3.5 h-3.5" />}
        onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
      />
      <BaseNode
        id={id}
        label={nodeData.label}
        icon={<Eye className="h-4 w-4" />}
        category="processing"
        credits={0}
        selected={selected}
        isRunning={status === "running"}
        hideHeader
        minWidth={220}
        topToolbarContent={
                      <RunNodeButton nodeId={id} credits={0} isRunning={status === "running"} onRun={(nid) => runFromHere?.(nid)} runFromHere />
        }
        handles={[
          { id: "in",  type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 24px)', left: '-29px' }, external: true },
          { id: "out", type: "source", position: Position.Right, customStyle: { top: '24px',              right: '-29px' }, external: true },
        ]}
      >
        {visibleItems.length > 0 ? (
          <div className="flex flex-col gap-1 max-h-48 overflow-y-auto">
            {visibleItems.map((item) => (
              <PreviewItemRow key={getPreviewItemKey(item)} item={item} />
            ))}
            {hiddenCount > 0 && (
              <span className="text-[11px] text-muted-foreground text-center py-0.5">
                {t("node.plusNHidden", { n: hiddenCount })}
              </span>
            )}
          </div>
        ) : allItems.length > 0 ? (
          <div className="flex flex-col items-center justify-center h-14 rounded-md border-2 border-dashed border-muted-foreground/20 text-muted-foreground gap-1">
            <Eye className="w-5 h-5" />
            <span className="text-[11px]">{t("node.nItemsAllHidden", { n: allItems.length })}</span>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-14 rounded-md border-2 border-dashed border-muted-foreground/20 text-muted-foreground gap-1">
            <Eye className="w-5 h-5" />
            <span className="text-[11px]">{t("node.connectNodesToPreview")}</span>
          </div>
        )}
      </BaseNode>
      <HandleWithPopover nodeId={id} nodeType="preview" handleId="in"  type="target" position={Position.Left}  label="Input"  color={HANDLE_COLORS.control} icon={<Eye />} side="left"  top="calc(100% - 24px)" accepts={ACCEPTS_ANY} />
      <HandleWithPopover nodeId={id} nodeType="preview" handleId="out" type="source" position={Position.Right} label="Output" color={HANDLE_COLORS.control} icon={<Eye />} side="right" top="24px" />
    </div>
  )
}

export const PreviewNode = memo(PreviewNodeComponent)
