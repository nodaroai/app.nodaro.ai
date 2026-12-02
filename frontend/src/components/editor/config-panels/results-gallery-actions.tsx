"use client"

import type { ComponentType } from "react"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { isNodeOf } from "@/lib/workflow-node"
import { VoiceDesignSave } from "@/components/nodes/voice-design-save"

/**
 * What a node type adds to the actions of its shown result, in the settings
 * panel's Latest results, under Save to Library.
 *
 * An action a node draws on its own card belongs here too: the panel is where
 * a result's actions are looked for. One row per node type, each drawing the
 * SAME component the node draws, so the two can never say different things.
 */
type ResultAction = ComponentType<{ readonly nodeId: string }>

/** Save voice, for the result a Voice Design node shows (voice-design-save.tsx). */
function VoiceDesignResultAction({ nodeId }: { readonly nodeId: string }) {
  // The node as the store holds it now, read through its type: the gallery's
  // own copy of the data is untyped.
  const node = useWorkflowStore((s) => s.nodes.find((candidate) => candidate.id === nodeId))
  if (!isNodeOf(node, "voice-design")) return null
  return <VoiceDesignSave nodeId={nodeId} data={node.data} placement="panel" />
}

const RESULT_ACTIONS: Readonly<Partial<Record<string, ResultAction>>> = {
  "voice-design": VoiceDesignResultAction,
}

/** The actions `nodeType` adds for the node `nodeId`; nothing for a type that adds none. */
export function ResultsGalleryNodeActions({ nodeId, nodeType }: { readonly nodeId: string | null; readonly nodeType: string }) {
  const Action = RESULT_ACTIONS[nodeType]
  if (!Action || !nodeId) return null
  return <Action nodeId={nodeId} />
}
