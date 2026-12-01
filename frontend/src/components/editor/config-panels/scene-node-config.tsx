import type { ComponentProps } from "react"
import type { NodeDataByType } from "@/types/nodes"
import type { ConfigProps } from "./types"
import { SceneConfig, isDirectorSceneData } from "./scene-configs"
import { SceneConfig as LegacySceneConfig } from "../scene-config"

interface SceneNodeConfigProps extends ConfigProps<NodeDataByType["scene"]> {
  readonly nodeId?: string
  readonly stageOutput?: ComponentProps<typeof SceneConfig>["stageOutput"]
}

/**
 * A scene node's config panel, by the shape of its data (NodeDataByType["scene"]
 * is either; decided 2026-12-01). A scene with a shot list, planned by the
 * Scene Director or laid over its defaults by Expand Storyboard, gets the
 * Scene Director's panel; a legacy scene saved before those defaults, which
 * carries only the legacy fields, gets the legacy scene panel, which reads and
 * edits them (all its sections at once, as the scene editor shows them step by
 * step).
 */
export function SceneNodeConfig({ data, nodeId, stageOutput, ...base }: SceneNodeConfigProps) {
  if (isDirectorSceneData(data)) return <SceneConfig {...base} data={data} stageOutput={stageOutput} />
  return <LegacySceneConfig data={data} onUpdate={base.onUpdate} nodeId={nodeId} />
}
