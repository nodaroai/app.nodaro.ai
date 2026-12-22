import { beforeEach, describe, expect, it } from "vitest"
import { dialogueReplicaHome, ttsReplicaHome } from "../voice-clone-home"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { resetListKeys } from "@/lib/list-keys"
import { useLocaleStore } from "@/lib/locale-store"
import type { WorkflowNode } from "@/types/nodes"

// A clone's recording waits for Retry in its node's settings: a failure left
// there with the panel closed is told with that place, by the node's name.

const node = (id: string, data: Record<string, unknown>): WorkflowNode =>
  ({ id, type: "text-to-speech", position: { x: 0, y: 0 }, data }) as unknown as WorkflowNode

describe("where a clone's recording waits for Retry", () => {
  beforeEach(() => {
    resetListKeys()
    useLocaleStore.setState({ locale: "en" })
    useWorkflowStore.getState().clearWorkflow()
  })

  it("names the Text to Speech node's settings", () => {
    useWorkflowStore.setState({ nodes: [node("n1", { label: "Narrator", replica: { name: "v" } })] })
    expect(ttsReplicaHome("n1").capture()?.retryWhere()).toBe("the settings of Narrator")
  })

  it("names the Text to Dialogue node's settings, or its node when it has no name", () => {
    const speakers = [{ voiceId: "a" }]
    useWorkflowStore.setState({ nodes: [node("n2", { speakers })] })
    expect(dialogueReplicaHome("n2", speakers as never, 0).capture()?.retryWhere()).toBe("the settings of its node")
  })
})
