/**
 * The words that lists wired to Audio Style bring the run of `row`. A picker and a
 * Text are read from the node by the composition itself; without a list's run, none.
 */
export function audioStyleWords(
  consumerId: string,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
  row: number | undefined,
): string[] {
  if (row === undefined) return []
  const onWire = wireReader(nodes, edges, row)
  return edges.flatMap((edge) => {
    if (edge.target !== consumerId || edge.targetHandle !== "audio-style") return []
    const source = nodes.find((node) => node.id === edge.source)
    const words = source && !getParameterPromptHint(source) ? onWire(edge) : undefined
    // The address of a sound is a sound, no words about one.
    return words && !isFanOutUrlItem(words) ? [words] : []
  })
}

/**
 * Frontend canvas-side audio-style hint collector. Parallel to
 * `cinematography-hints.ts`. Both this and the backend payload-builder
 * call `composeSoundHintFromConnections` from @nodaro/shared so the
 * preview the user sees is byte-identical to what the backend
 * orchestrator computes.
 */

import { composeSoundHintFromConnections, type SoundConsumerType, type SoundComposition } from "@nodaro/prompts/assembly"
export { truncateForField, appendField } from "@nodaro/prompts/assembly"
import { getParameterPromptHint } from "@nodaro/prompts/picker-catalogs"
import { isFanOutUrlItem } from "@nodaro/shared/workflow"
import { wireReader } from "@/lib/wire-in-run"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"

// Re-export shared helpers so existing call sites keep working.

export function collectAudioStyleHints(
  consumer: WorkflowNode,
  consumerType: SoundConsumerType,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
  /** The row of the list that makes this run: words of a list on Audio Style describe its sound. */
  row?: number,
): SoundComposition {
  // Short-circuit: if no picker-bearing edge targets this consumer, skip the
  // O(N) graph projection entirely. Preview/runtime call this on every
  // render of every audio config panel, so the empty-graph case is hot.
  // Must mirror `collectAudioStyleSources` (shared): a descriptive picker can
  // ride the `voice` pip too (suno-generate), not only `audio-style` — gating on
  // `audio-style` alone made a voice-only picker connection short-circuit to
  // empty before the aggregator ever ran.
  const hasPickerEdge = edges.some(
    (e) => e.target === consumer.id && (e.targetHandle === "audio-style" || e.targetHandle === "voice"),
  )
  if (!hasPickerEdge) {
    return { text: "", fields: {}, warnings: [] }
  }

  const words = audioStyleWords(consumer.id, nodes, edges, row)

  return composeSoundHintFromConnections(
    {
      id: consumer.id,
      type: consumer.type as string | undefined,
      data: consumer.data,
    },
    consumerType,
    {
      nodes: nodes.map((n) => ({ id: n.id, type: n.type as string | undefined, data: n.data })),
      edges: edges.map((e) => ({
        source: e.source, target: e.target,
        sourceHandle: e.sourceHandle ?? null, targetHandle: e.targetHandle ?? null,
      })),
    },
    words,
  )
}
