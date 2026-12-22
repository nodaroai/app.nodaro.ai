import type { TtsReplica } from "@nodaro/shared/models"
import { withRecording, type ReplicaRecording } from "@/lib/voice-clone"
import {
  listItemKeyAt,
  nodeDataNow,
  nodeListItem,
  nodeListItemUploadTarget,
  nodeSettingsPlace,
  nodeTarget,
  subscribeWorkflow,
  writeNodeData,
  writeNodeListItem,
} from "@/lib/upload-target"
import type { UploadTarget } from "@/lib/upload-tracker"
import type { DialogueSpeakerDirection } from "@/types/nodes"

/**
 * Where a one-off clone lives, for its recordings' uploads: the ids they are
 * tracked under, and, captured when a file is picked, where its result goes.
 * The result lands in THAT clone as it is when the upload lands (the other
 * recording kept), whichever node the panel shows by then, and nowhere once
 * the clone, its node or its workflow is gone.
 */
export interface ReplicaHome {
  readonly uploadIdOf: (which: ReplicaRecording) => string
  readonly capture: () => {
    readonly target: UploadTarget
    readonly write: (which: ReplicaRecording, url: string) => boolean
    /** Where a failure waits for Retry when the panel is closed (`retryWhere`). */
    readonly retryWhere: () => string
  } | null
}

/** Text to Speech: the node's own clone (`replica`). */
export function ttsReplicaHome(nodeId: string): ReplicaHome {
  return {
    uploadIdOf: (which) => `${nodeId}:replica-${which}`,
    capture: () => {
      const node = nodeTarget(nodeId)
      const replicaNow = (): TtsReplica | undefined => nodeDataNow(node)?.replica as TtsReplica | undefined
      if (!replicaNow()) return null
      return {
        target: { exists: () => nodeDataNow(node) !== null, gone: () => !replicaNow(), subscribe: subscribeWorkflow },
        retryWhere: nodeSettingsPlace(node),
        write: (which, url) =>
          writeNodeData(node, (data) => (data.replica ? withRecording(data.replica, which, url) : null)),
      }
    },
  }
}

const speakersOf = (data: Record<string, unknown>): readonly unknown[] | undefined =>
  data.speakers as DialogueSpeakerDirection[] | undefined

/** Text to Dialogue: the clone of one speaker entry (at `index` of `speakers` as the panel shows them), followed by its key. */
export function dialogueReplicaHome(nodeId: string, speakers: readonly DialogueSpeakerDirection[], index: number): ReplicaHome {
  const key = listItemKeyAt(nodeTarget(nodeId), "speakers", speakers, index) ?? `new-${index}`
  return {
    uploadIdOf: (which) => `${nodeId}:speaker-${key}-${which}`,
    capture: () => {
      const item = nodeListItem(nodeTarget(nodeId), "speakers", speakersOf, index)
      if (!item) return null
      return {
        target: nodeListItemUploadTarget(item),
        retryWhere: nodeSettingsPlace(item.node),
        write: (which, url) =>
          writeNodeListItem(item, (data, at) => ({
            speakers: ((speakersOf(data) ?? []) as DialogueSpeakerDirection[]).map((s, i) =>
              i === at ? { ...s, ...withRecording(s.replica, which, url) } : s,
            ),
          })),
      }
    },
  }
}
