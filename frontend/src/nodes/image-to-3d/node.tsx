import { memo } from "react"
import { Position, type NodeProps } from "@xyflow/react"
import { AlertCircle, Box, Image as ImageIcon, Loader2, RotateCcw } from "lucide-react"
import { IMAGE_MODEL3D_IMAGE_INPUTS } from "@nodaro/render-rules"
import { model3dOutputOf } from "@nodaro/shared/media"
import { BaseNode } from "@/components/nodes/base-node"
import { HandleWithPopover, HANDLE_COLORS } from "@/components/nodes/handle-with-popover"
import { NodeJobProgress } from "@/components/nodes/node-job-progress"
import { RunNodeButton } from "@/components/nodes/run-node-button"
import { useUnitNodeKit } from "@/components/nodes/use-unit-node-kit"
import { Model3dPreview } from "@/components/model3d/model3d-preview"
import { videoNodeSizing } from "@/components/nodes/video-node-defaults"
import { unitInputConnectionAccepted } from "@/lib/ffmpeg-handles"
import { useT } from "@/lib/i18n"
import type { UnitNodeComponent } from "../kit"
import { useRunCredits } from "./config"
import { definition } from "./definition.generated"
import { VIEW_KEYS } from "./exec"
import type { ImageTo3dData } from "./types"

/** What a photo input takes: the unit's own declaration (unit.json), read by the connection rules too. */
const ACCEPTS_IMAGE = (t: string) => unitInputConnectionAccepted(definition, "front", t)

/** Where each photo's pip sits on the left edge, top to bottom in the views' order (the front one first). */
const PIP_TOP = (i: number): string => `${24 + i * 30}px`

/** A model's view has no shape of its own: the node is a square at the shared media-node size. */
const MODEL_VIEW_ASPECT = 1

// The pips render beside BaseNode (its handles are `external`), as every
// media node's do: handle-color-guard resolves their colours, and unit.json
// handles is the one declaration they must match. The result is a file: the
// body shows its name, its format and size, and Download, under a rotatable
// preview when the model is a GLB a viewer may open (Model3dPreview).
function ImageTo3dNode({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as ImageTo3dData
  // The workflow store's services, bound to this node (the unit kit — a unit never imports the store).
  const kit = useUnitNodeKit(id)
  const credits = useRunCredits(nodeData)
  const status = nodeData.executionStatus ?? "idle"
  const isRunning = status === "running"
  const model = model3dOutputOf(nodeData.generatedModel)
  return (
    <div className="relative" style={{ width: "100%", height: "100%", overflow: "visible" }}>
      <BaseNode
        id={id}
        label={nodeData.label}
        icon={<Box className="h-4 w-4" />}
        category="processing"
        selected={selected}
        isRunning={isRunning}
        {...videoNodeSizing(MODEL_VIEW_ASPECT)}
        topToolbarContent={<RunNodeButton nodeId={id} credits={credits} isRunning={isRunning} onRun={() => kit.run()} />}
        handles={[
          ...IMAGE_MODEL3D_IMAGE_INPUTS.map((view, i) => ({ id: view, type: "target" as const, position: Position.Left, customStyle: { top: PIP_TOP(i), left: "-29px" }, external: true })),
          { id: "model", type: "source" as const, position: Position.Right, customStyle: { top: "24px", right: "-29px" }, external: true },
        ]}
      >
        <div className="flex h-full flex-col justify-center gap-2 p-3">
          {isRunning && (
            <div className="flex min-h-24 flex-1 flex-col items-center justify-center gap-2 rounded-xl bg-muted/30">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              <NodeJobProgress progress={nodeData.currentJobProgress} />
            </div>
          )}
          {!isRunning && model && <Model3dPreview model={model} className="h-full" areaClassName="flex-1" surface="canvas" />}
          {!isRunning && !model && status === "failed" && (
            <div className="flex min-h-24 flex-1 flex-col items-center justify-center gap-1.5 rounded-xl bg-red-500/5 p-3 text-center">
              <AlertCircle className="h-5 w-5 text-red-500" />
              <span className="text-[11px] font-medium text-red-400">{t("node.failed")}</span>
              {nodeData.errorMessage && <p className="line-clamp-3 text-[11px] text-muted-foreground" title={nodeData.errorMessage}>{nodeData.errorMessage}</p>}
              <button type="button" className="nodrag mt-1 flex h-7 items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-500/10 px-3 text-xs text-red-400 hover:bg-red-500/20"
                onClick={(e) => { e.stopPropagation(); kit.run() }}>
                <RotateCcw className="h-3 w-3" /> {t("editor.retry")}
              </button>
            </div>
          )}
          {!isRunning && !model && status !== "failed" && (
            <div className="flex min-h-24 flex-1 flex-col items-center justify-center gap-2 rounded-xl bg-muted/30 p-3 text-center">
              <Box className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
              <span className="text-[11px] text-muted-foreground">{t("imageTo3d.photosHint")}</span>
            </div>
          )}
        </div>
      </BaseNode>
      <HandleWithPopover nodeId={id} nodeType="image-to-3d" handleId="front" type="target" position={Position.Left} label={t(VIEW_KEYS.front)} color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left" top={PIP_TOP(0)} accepts={ACCEPTS_IMAGE} />
      <HandleWithPopover nodeId={id} nodeType="image-to-3d" handleId="back" type="target" position={Position.Left} label={t(VIEW_KEYS.back)} color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left" top={PIP_TOP(1)} accepts={ACCEPTS_IMAGE} />
      <HandleWithPopover nodeId={id} nodeType="image-to-3d" handleId="left" type="target" position={Position.Left} label={t(VIEW_KEYS.left)} color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left" top={PIP_TOP(2)} accepts={ACCEPTS_IMAGE} />
      <HandleWithPopover nodeId={id} nodeType="image-to-3d" handleId="right" type="target" position={Position.Left} label={t(VIEW_KEYS.right)} color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left" top={PIP_TOP(3)} accepts={ACCEPTS_IMAGE} />
      <HandleWithPopover nodeId={id} nodeType="image-to-3d" handleId="top" type="target" position={Position.Left} label={t(VIEW_KEYS.top)} color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left" top={PIP_TOP(4)} accepts={ACCEPTS_IMAGE} />
      <HandleWithPopover nodeId={id} nodeType="image-to-3d" handleId="bottom" type="target" position={Position.Left} label={t(VIEW_KEYS.bottom)} color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left" top={PIP_TOP(5)} accepts={ACCEPTS_IMAGE} />
      <HandleWithPopover nodeId={id} nodeType="image-to-3d" handleId="model" type="source" position={Position.Right} label={t("imageTo3d.pipModel")} color={HANDLE_COLORS.model3d} icon={<Box />} side="right" top="24px" />
    </div>
  )
}

export const NodeComponent: UnitNodeComponent = memo(ImageTo3dNode)
