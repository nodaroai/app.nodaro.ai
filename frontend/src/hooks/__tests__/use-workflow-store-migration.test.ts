import { describe, it, expect, vi } from "vitest"
import type { Connection, EdgeChange, NodeChange } from "@xyflow/react"
import type { SceneNodeType, WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { workflowNode } from "@/test-utils/typed-mocks"

/** The ids a change list removes. */
function removedIds(changes: ReadonlyArray<NodeChange<WorkflowNode> | EdgeChange<WorkflowEdge>>): string[] {
  return changes.flatMap((c) => (c.type === "remove" ? [c.id] : []))
}

// Mock @xyflow/react before importing the store (matches sibling tests)
vi.mock("@xyflow/react", () => ({
  applyNodeChanges: vi.fn((changes: NodeChange<WorkflowNode>[], nodes: WorkflowNode[]) => {
    const removeIds = removedIds(changes)
    if (removeIds.length > 0) {
      return nodes.filter((n) => !removeIds.includes(n.id))
    }
    return nodes
  }),
  applyEdgeChanges: vi.fn((changes: EdgeChange<WorkflowEdge>[], edges: WorkflowEdge[]) => {
    const removeIds = removedIds(changes)
    if (removeIds.length > 0) {
      return edges.filter((e) => !removeIds.includes(e.id))
    }
    return edges
  }),
  addEdge: vi.fn((connection: WorkflowEdge | Connection, edges: WorkflowEdge[]): WorkflowEdge[] => [
    ...edges,
    { ...connection, id: "id" in connection ? connection.id : `edge_mock` },
  ]),
}))

// Deliberately a retired node type (no longer a SceneNodeType): loadWorkflow migrates it to llm-chat.
const AI_WRITER = "ai-writer" as unknown as SceneNodeType

import { useWorkflowStore } from "../use-workflow-store"

describe("loadWorkflow — autoLoopTrim → loopTrim migration", () => {
  it("migrates autoLoopTrim=true to loopTrim={enabled:true,framesToTest:8,quality:'precise'}", () => {
    const nodes = [workflowNode("n1", "image-to-video", { label: "i2v", provider: "veo3.1", autoLoopTrim: true, fieldMappings: {} })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "n1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.loopTrim).toEqual({ enabled: true, framesToTest: 8, quality: "precise" })
    expect(data.autoLoopTrim).toBeUndefined()
  })

  it("migrates autoLoopTrim=false to loopTrim={enabled:false}", () => {
    const nodes = [workflowNode("n1", "image-to-video", { label: "i2v", provider: "veo3.1", autoLoopTrim: false, fieldMappings: {} })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "n1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.loopTrim).toEqual({ enabled: false })
    expect(data.autoLoopTrim).toBeUndefined()
  })

  it("leaves loopTrim untouched when autoLoopTrim is not present", () => {
    const nodes = [workflowNode("n1", "image-to-video", { label: "i2v", provider: "veo3.1", fieldMappings: {} })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "n1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.loopTrim).toBeUndefined()
  })

  it("prefers existing loopTrim and drops orphan autoLoopTrim", () => {
    const nodes = [workflowNode("n1", "image-to-video", {
      label: "i2v", provider: "veo3.1", fieldMappings: {},
      autoLoopTrim: true,
      loopTrim: { enabled: true, framesToTest: 32, quality: "lossless" },
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "n1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.loopTrim).toEqual({ enabled: true, framesToTest: 32, quality: "lossless" })
    expect(data.autoLoopTrim).toBeUndefined()
  })

  it("leaves non-i2v nodes untouched", () => {
    const nodes = [workflowNode("n1", "loop-video", { label: "loop", autoLoopTrim: true, fieldMappings: {} })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "n1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.autoLoopTrim).toBe(true)  // not migrated — wrong node type
    expect(data.loopTrim).toBeUndefined()
  })
})

describe("loadWorkflow — character node migration", () => {
  it("migrates customVariations into expressions and clears it", () => {
    const nodes = [workflowNode("c1", "character", {
      label: "char", characterName: "Ada", fieldMappings: {},
      expressions: [],
      customVariations: [{ prompt: "winking playfully", url: "https://x/a.png", createdAt: "2026-01-01" }],
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "c1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.expressions).toEqual([{ name: "winking playfully", url: "https://x/a.png" }])
    expect(data.customVariations).toEqual([])
  })

  it("de-dupes customVariations against existing expression urls when migrating", () => {
    const nodes = [workflowNode("c1", "character", {
      label: "char", characterName: "Ada", fieldMappings: {},
      expressions: [{ name: "existing", url: "https://x/a.png" }],
      customVariations: [
        { prompt: "winking playfully", url: "https://x/a.png", createdAt: "2026-01-01" },
        { prompt: "smiling warmly", url: "https://x/b.png", createdAt: "2026-01-02" },
      ],
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "c1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.expressions).toEqual([
      { name: "existing", url: "https://x/a.png" },
      { name: "smiling warmly", url: "https://x/b.png" },
    ])
    expect(data.customVariations).toEqual([])
  })

  it("defaults motions/motionStatus/voice/personality on legacy character nodes", () => {
    const nodes = [workflowNode("c2", "character", { label: "char", characterName: "Legacy", fieldMappings: {}, expressions: [], customVariations: [] })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "c2")
    const data = loaded?.data as Record<string, unknown>
    expect(data.motions).toEqual([])
    expect(data.motionStatus).toBe("idle")
    expect(data.voice).toBeNull()
    expect(data.personality).toBeNull()
  })

  it("preserves existing motions/motionStatus/voice/personality when present", () => {
    const voice = { voiceId: "v1", voiceName: "Rachel", traits: "calm" }
    const personality = { mood: "serious", speechStyle: "terse", movementStyle: "deliberate", behavioralNotes: "" }
    const nodes = [workflowNode("c3", "character", {
      label: "char", characterName: "Full", fieldMappings: {}, expressions: [], customVariations: [],
      motions: [{ name: "wave", url: "https://x/wave.mp4" }],
      motionStatus: "completed", voice, personality,
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "c3")
    const data = loaded?.data as Record<string, unknown>
    expect(data.motions).toEqual([{ name: "wave", url: "https://x/wave.mp4" }])
    expect(data.motionStatus).toBe("completed")
    expect(data.voice).toEqual(voice)
    expect(data.personality).toEqual(personality)
  })

  it("leaves non-character nodes untouched", () => {
    const nodes = [workflowNode("n1", "image-to-video", { label: "i2v", provider: "veo3.1", fieldMappings: {} })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "n1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.motions).toBeUndefined()
    expect(data.motionStatus).toBeUndefined()
  })
})

describe("useWorkflowStore — characterStudioNodeId state", () => {
  it("starts null and is updated by setCharacterStudioNodeId", () => {
    expect(useWorkflowStore.getState().characterStudioNodeId).toBeNull()
    useWorkflowStore.getState().setCharacterStudioNodeId("c1")
    expect(useWorkflowStore.getState().characterStudioNodeId).toBe("c1")
    useWorkflowStore.getState().setCharacterStudioNodeId(null)
    expect(useWorkflowStore.getState().characterStudioNodeId).toBeNull()
  })
})

describe("loadWorkflow — location node migration", () => {
  it("migrates customVariations into angles and clears the deprecated field", () => {
    const nodes = [workflowNode("loc1", "location", {
      label: "loc", locationName: "Forest", fieldMappings: {},
      angles: [],
      customVariations: [{ prompt: "from above", url: "https://x/a.png", createdAt: "2026-01-01" }],
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "loc1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.angles).toEqual([{ name: "from above", url: "https://x/a.png" }])
    expect(data.customVariations).toEqual([])
  })

  it("de-dupes customVariations against existing angle urls when migrating", () => {
    const nodes = [workflowNode("loc1", "location", {
      label: "loc", locationName: "Forest", fieldMappings: {},
      angles: [{ name: "existing", url: "https://x/a.png" }],
      customVariations: [
        { prompt: "from above", url: "https://x/a.png", createdAt: "2026-01-01" },
        { prompt: "low angle", url: "https://x/b.png", createdAt: "2026-01-02" },
      ],
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "loc1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.angles).toEqual([
      { name: "existing", url: "https://x/a.png" },
      { name: "low angle", url: "https://x/b.png" },
    ])
    expect(data.customVariations).toEqual([])
  })

  it("defaults the 9 new Phase-2 location fields on legacy nodes", () => {
    const nodes = [workflowNode("loc2", "location", { label: "loc", locationName: "Legacy", fieldMappings: {}, angles: [], customVariations: [] })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "loc2")
    const data = loaded?.data as Record<string, unknown>
    expect(data.lighting).toEqual([])
    expect(data.lightingStatus).toBe("idle")
    expect(data.seasons).toEqual([])
    expect(data.seasonsStatus).toBe("idle")
    expect(data.atmosphereMotions).toEqual([])
    expect(data.atmosphereStatus).toBe("idle")
    expect(data.referencePhotos).toEqual([])
    expect(data.canonicalDescription).toBe("")
    expect(data.styleLock).toBe(true)
  })

  it("preserves existing Phase-2 location values when present", () => {
    const lighting = [{ name: "golden hour", url: "https://x/golden.png" }]
    const seasons = [{ name: "winter", url: "https://x/winter.png" }]
    const atmosphereMotions = [{ name: "fog drift", url: "https://x/fog.mp4" }]
    const referencePhotos = [{ kind: "wide", url: "https://x/wide.png" }]
    const nodes = [workflowNode("loc3", "location", {
      label: "loc", locationName: "Full", fieldMappings: {}, angles: [], customVariations: [],
      lighting, lightingStatus: "completed",
      seasons, seasonsStatus: "running",
      atmosphereMotions, atmosphereStatus: "failed",
      referencePhotos,
      canonicalDescription: "A misty pine forest",
      styleLock: false,
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "loc3")
    const data = loaded?.data as Record<string, unknown>
    expect(data.lighting).toEqual(lighting)
    expect(data.lightingStatus).toBe("completed")
    expect(data.seasons).toEqual(seasons)
    expect(data.seasonsStatus).toBe("running")
    expect(data.atmosphereMotions).toEqual(atmosphereMotions)
    expect(data.atmosphereStatus).toBe("failed")
    expect(data.referencePhotos).toEqual(referencePhotos)
    expect(data.canonicalDescription).toBe("A misty pine forest")
    expect(data.styleLock).toBe(false)
  })

  it("leaves non-location nodes untouched", () => {
    const nodes = [workflowNode("n1", "character", { label: "char", characterName: "Ada", fieldMappings: {}, expressions: [], customVariations: [] })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "n1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.lighting).toBeUndefined()
    expect(data.seasonsStatus).toBeUndefined()
    expect(data.atmosphereMotions).toBeUndefined()
  })
})

describe("useWorkflowStore — locationStudioNodeId state", () => {
  it("starts null and is updated by setLocationStudioNodeId", () => {
    expect(useWorkflowStore.getState().locationStudioNodeId).toBeNull()
    useWorkflowStore.getState().setLocationStudioNodeId("loc1")
    expect(useWorkflowStore.getState().locationStudioNodeId).toBe("loc1")
    useWorkflowStore.getState().setLocationStudioNodeId(null)
    expect(useWorkflowStore.getState().locationStudioNodeId).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Object Studio (Phase E1) — loadWorkflow migration tests.
// 5-field backfill + legacyPickerSelection breadcrumb per spec Pass 12 F-97
// + Pass 6 F-74.
// ---------------------------------------------------------------------------

describe("loadWorkflow — object node migration", () => {
  it("defaults the 5 new Phase-A object fields on legacy nodes", () => {
    const nodes = [workflowNode("obj1", "object", { label: "obj", objectName: "Legacy", fieldMappings: {}, angles: [] })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "obj1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.motionClips).toEqual([])
    expect(data.motionStatus).toBe("idle")
    expect(data.referencePhotos).toEqual([])
    expect(data.canonicalDescription).toBe("")
    expect(data.styleLock).toBe(true)
  })

  it("preserves existing Phase-A object values when present", () => {
    const motionClips = [{ name: "spinning", url: "https://x/spin.mp4" }]
    const referencePhotos = [{ kind: "front", url: "https://x/front.png" }]
    const nodes = [workflowNode("obj2", "object", {
      label: "obj", objectName: "Full", fieldMappings: {}, angles: [],
      motionClips, motionStatus: "completed",
      referencePhotos,
      canonicalDescription: "Brass compass with worn leather case",
      styleLock: false,
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "obj2")
    const data = loaded?.data as Record<string, unknown>
    expect(data.motionClips).toEqual(motionClips)
    expect(data.motionStatus).toBe("completed")
    expect(data.referencePhotos).toEqual(referencePhotos)
    expect(data.canonicalDescription).toBe("Brass compass with worn leather case")
    expect(data.styleLock).toBe(false)
  })

  it("migrates animalId → legacyPickerSelection when category matches and clears *Id", () => {
    const nodes = [workflowNode("obj3", "object", {
      label: "obj", objectName: "Legacy animal", fieldMappings: {}, angles: [],
      category: "animal",
      animalId: "dog-golden-retriever",
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "obj3")
    const data = loaded?.data as Record<string, unknown>
    expect(data.legacyPickerSelection).toEqual({ kind: "animal", id: "dog-golden-retriever" })
    expect(data.animalId).toBeUndefined()
  })

  it("migrates vehicleId, furnitureId, weaponId on category match", () => {
    const nodes = [
      workflowNode("v", "object", { label: "v", fieldMappings: {}, category: "vehicle", vehicleId: "sedan" }),
      workflowNode("f", "object", { label: "f", fieldMappings: {}, category: "furniture", furnitureId: "sofa" }),
      workflowNode("w", "object", { label: "w", fieldMappings: {}, category: "weapon", weaponId: "katana" }),
    ]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const all = useWorkflowStore.getState().nodes
    expect((all.find((n) => n.id === "v")?.data as Record<string, unknown>).legacyPickerSelection)
      .toEqual({ kind: "vehicle", id: "sedan" })
    expect((all.find((n) => n.id === "v")?.data as Record<string, unknown>).vehicleId).toBeUndefined()
    expect((all.find((n) => n.id === "f")?.data as Record<string, unknown>).legacyPickerSelection)
      .toEqual({ kind: "furniture", id: "sofa" })
    expect((all.find((n) => n.id === "f")?.data as Record<string, unknown>).furnitureId).toBeUndefined()
    expect((all.find((n) => n.id === "w")?.data as Record<string, unknown>).legacyPickerSelection)
      .toEqual({ kind: "weapon", id: "katana" })
    expect((all.find((n) => n.id === "w")?.data as Record<string, unknown>).weaponId).toBeUndefined()
  })

  it("does NOT migrate when animalId is set but category mismatches", () => {
    const nodes = [workflowNode("obj4", "object", {
      label: "obj", objectName: "Mismatch", fieldMappings: {}, angles: [],
      category: "weapon",  // mismatch
      animalId: "dog-golden-retriever",
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "obj4")
    const data = loaded?.data as Record<string, unknown>
    expect(data.legacyPickerSelection).toBeUndefined()
    // animalId NOT cleared — no migration happened
    expect(data.animalId).toBe("dog-golden-retriever")
  })

  it("re-migration prevention: legacyPickerSelection === null (user dismissed) is preserved", () => {
    const nodes = [workflowNode("obj5", "object", {
      label: "obj", objectName: "Dismissed", fieldMappings: {}, angles: [],
      category: "animal",
      animalId: "dog-golden-retriever",  // legacy field still present
      legacyPickerSelection: null,  // user dismissed the banner
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "obj5")
    const data = loaded?.data as Record<string, unknown>
    // Must remain null, NOT re-migrated to { kind, id }
    expect(data.legacyPickerSelection).toBeNull()
    // animalId NOT cleared because no migration happened (guard tripped)
    expect(data.animalId).toBe("dog-golden-retriever")
  })

  it("re-migration prevention: pre-set legacyPickerSelection object is preserved", () => {
    const nodes = [workflowNode("obj6", "object", {
      label: "obj", objectName: "Already-set", fieldMappings: {}, angles: [],
      category: "animal",
      animalId: "cat-tabby",
      legacyPickerSelection: { kind: "animal", id: "dog-golden-retriever" },
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "obj6")
    const data = loaded?.data as Record<string, unknown>
    // Existing breadcrumb preserved, NOT overwritten
    expect(data.legacyPickerSelection).toEqual({ kind: "animal", id: "dog-golden-retriever" })
    expect(data.animalId).toBe("cat-tabby")  // not cleared
  })

  it("multi-field *Id: category determines which wins (animal vs weapon both set)", () => {
    const nodes = [workflowNode("obj7", "object", {
      label: "obj", objectName: "Multi", fieldMappings: {}, angles: [],
      category: "weapon",  // category drives selection
      animalId: "dog-golden-retriever",
      weaponId: "katana",
    })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "obj7")
    const data = loaded?.data as Record<string, unknown>
    // Weapon wins because category === "weapon"
    expect(data.legacyPickerSelection).toEqual({ kind: "weapon", id: "katana" })
    // Both *Id fields cleared
    expect(data.animalId).toBeUndefined()
    expect(data.weaponId).toBeUndefined()
  })

  it("leaves non-object nodes untouched", () => {
    const nodes = [workflowNode("n1", "character", { label: "char", characterName: "Ada", fieldMappings: {}, expressions: [], customVariations: [] })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "n1")
    const data = loaded?.data as Record<string, unknown>
    expect(data.motionClips).toBeUndefined()
    expect(data.canonicalDescription).toBeUndefined()
    expect(data.legacyPickerSelection).toBeUndefined()
  })
})

describe("useWorkflowStore — objectStudioNodeId state", () => {
  it("starts null and is updated by setObjectStudioNodeId", () => {
    expect(useWorkflowStore.getState().objectStudioNodeId).toBeNull()
    useWorkflowStore.getState().setObjectStudioNodeId("obj1")
    expect(useWorkflowStore.getState().objectStudioNodeId).toBe("obj1")
    useWorkflowStore.getState().setObjectStudioNodeId(null)
    expect(useWorkflowStore.getState().objectStudioNodeId).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// ai-writer ("AI Agent") → llm-chat ("Generate Text") merge migration.
// One-way, non-destructive: converts saved ai-writer nodes on load, preserves
// the effective model (ai-writer defaulted to claude-sonnet-4.6 — must NOT
// silently fall to llm-chat's gemini-flash default), drops deprecated
// provider/model, and remaps the edge target handle "in" → "prompt".
// ---------------------------------------------------------------------------

describe("loadWorkflow — ai-writer → llm-chat merge migration", () => {
  it("converts ai-writer nodes to llm-chat, defaults missing model to claude-sonnet-4.6, preserves explicit model, drops provider/model, carries data, remaps edge in→prompt", () => {
    const nodes = [
      // Source node so the edge below survives loadWorkflow's
      // "drop edges referencing nonexistent nodes" filter and reaches migration.
      workflowNode("src", "text-prompt", { label: "src", text: "hi", fieldMappings: {} }),
      workflowNode("w1", AI_WRITER, {
        label: "AI Agent", templateId: "storyboard", systemPrompt: "s", userInput: "u",
        provider: "claude", model: "old", generatedItems: ["a", "b"],
        temperature: 0.7, maxTokens: 4096, fieldMappings: {},
      }),
      workflowNode("w2", AI_WRITER, {
        label: "AI Agent 2", templateId: "custom", systemPrompt: "s2", userInput: "u2",
        llmModel: "gpt-5.4", provider: "claude", model: "old2",
        temperature: 0.7, maxTokens: 4096, fieldMappings: {},
      }),
    ]
    const edges: WorkflowEdge[] = [
      { id: "e1", source: "src", target: "w1", targetHandle: "in" },
    ]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, edges)

    const w1 = useWorkflowStore.getState().nodes.find((n) => n.id === "w1")
    const w2 = useWorkflowStore.getState().nodes.find((n) => n.id === "w2")
    const d1 = w1?.data as Record<string, unknown>
    const d2 = w2?.data as Record<string, unknown>

    // node-type conversion
    expect(w1?.type).toBe("llm-chat")
    expect(w2?.type).toBe("llm-chat")
    // effective-model preservation
    expect(d1.llmModel).toBe("claude-sonnet-4.6") // defaulted (no llmModel in source)
    expect(d2.llmModel).toBe("gpt-5.4") // preserved
    // deprecated fields dropped
    expect(d1.provider).toBeUndefined()
    expect(d1.model).toBeUndefined()
    expect(d2.provider).toBeUndefined()
    expect(d2.model).toBeUndefined()
    // data carried over via spread
    expect(d1.templateId).toBe("storyboard")
    expect(d1.generatedItems).toEqual(["a", "b"])
    expect(d1.systemPrompt).toBe("s")
    expect(d1.userInput).toBe("u")
    // edge target handle remapped in → prompt
    const e1 = useWorkflowStore.getState().edges.find((e) => e.id === "e1")
    expect(e1?.targetHandle).toBe("prompt")
  })

  it("leaves non-ai-writer nodes and their edges untouched", () => {
    const nodes = [
      workflowNode("src", "text-prompt", { label: "src", text: "hi", fieldMappings: {} }),
      workflowNode("k1", "llm-chat", { label: "Generate Text", systemPrompt: "", userInput: "", temperature: 0.7, maxTokens: 2048, fieldMappings: {} }),
    ]
    const edges: WorkflowEdge[] = [
      { id: "e1", source: "src", target: "k1", targetHandle: "in" },
    ]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, edges)
    const k1 = useWorkflowStore.getState().nodes.find((n) => n.id === "k1")
    expect(k1?.type).toBe("llm-chat")
    // edge to a non-ai-writer target keeps its original "in" handle
    const e1 = useWorkflowStore.getState().edges.find((e) => e.id === "e1")
    expect(e1?.targetHandle).toBe("in")
  })
})

// ---------------------------------------------------------------------------
// image-to-video + text-to-video → generate-video unification migration.
// Wires migrateGenerateVideoNodes (Task 4.2) into loadWorkflow so legacy
// workflows auto-migrate at load time.
// ---------------------------------------------------------------------------

describe("loadWorkflow — image-to-video + text-to-video → generate-video migration", () => {
  it("loadWorkflow migrates image-to-video to generate-video", () => {
    const nodes = [workflowNode("v1", "image-to-video", { label: "i2v", provider: "veo3.1", fieldMappings: {} })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "v1")
    expect(loaded?.type).toBe("generate-video")
  })

  it("loadWorkflow migrates text-to-video to generate-video", () => {
    const nodes = [workflowNode("v2", "text-to-video", { label: "t2v", provider: "veo3.1", fieldMappings: {} })]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, [])
    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "v2")
    expect(loaded?.type).toBe("generate-video")
  })
})

describe("loadWorkflow — legacy target handles judged by what the source pip emits", () => {
  // The same rule the server's write-time normalizer applies: UGC Creator's
  // `image` pip is a plain image to the classifiers; its `creator` record is not.
  it("the creator's image lands on the image lanes; its creator record keeps UGC Creator's own routing", () => {
    const nodes = [
      workflowNode("c", "ugc-creator", { label: "UGC Creator", source: "sampled", gender: "woman", keepResult: false, fieldMappings: {} }),
      workflowNode("mt", "motion-transfer", { label: "Motion Transfer", fieldMappings: {} }),
      workflowNode("g", "generate-image", { label: "Generate Image", fieldMappings: {} }),
    ]
    const edges: WorkflowEdge[] = [
      { id: "a", source: "c", sourceHandle: "image", target: "mt", targetHandle: "in" },
      { id: "b", source: "c", sourceHandle: "creator", target: "mt", targetHandle: "in" },
      { id: "d", source: "c", sourceHandle: "image", target: "g", targetHandle: null },
    ]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, edges)
    const handles = Object.fromEntries(useWorkflowStore.getState().edges.map((e) => [e.id, e.targetHandle]))
    expect(handles).toEqual({ a: "image", b: "prompt", d: "references" })
  })
})

describe("loadWorkflow — legacy null-sourceHandle picker migration", () => {
  // Pre-typed-pip edges from picker outputs saved with `sourceHandle = null`.
  // The strict-handleId match in `useHandleConnections` would render them
  // invisible to the popover (uncleanable). Backfill the picker's default
  // source handle id so every downstream lookup sees a uniform shape.
  it("backfills sourceHandle on legacy edges from picker sources", () => {
    const nodes = [
      workflowNode("picker", "mood", { label: "Mood" }),
      workflowNode("tgt", "generate-image", { label: "GI", fieldMappings: {} }, { position: { x: 200, y: 0 } }),
      workflowNode("tp", "text-prompt", { label: "TP" }, { position: { x: 0, y: 200 } }),
    ]
    const edges: WorkflowEdge[] = [
      // Legacy: null sourceHandle on a mood node's output
      { id: "e1", source: "picker", sourceHandle: null, target: "tgt", targetHandle: "elements" },
      // Legacy: null sourceHandle on a text-prompt node's output
      { id: "e2", source: "tp", sourceHandle: null, target: "tgt", targetHandle: "prompt" },
    ]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, edges)
    const loaded = useWorkflowStore.getState().edges
    expect(loaded.find((e) => e.id === "e1")?.sourceHandle).toBe("out")
    expect(loaded.find((e) => e.id === "e2")?.sourceHandle).toBe("prompt")
  })

  it("leaves non-null sourceHandle untouched", () => {
    const nodes = [
      workflowNode("picker", "mood", { label: "Mood" }),
      workflowNode("tgt", "generate-image", { label: "GI", fieldMappings: {} }, { position: { x: 200, y: 0 } }),
    ]
    const edges: WorkflowEdge[] = [
      { id: "e1", source: "picker", sourceHandle: "out", target: "tgt", targetHandle: "elements" },
    ]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, edges)
    const e = useWorkflowStore.getState().edges.find((edge) => edge.id === "e1")
    expect(e?.sourceHandle).toBe("out")
  })

  it("leaves non-picker source edges with null sourceHandle untouched", () => {
    const nodes = [
      // An image producer (NOT a picker) — its legacy null sourceHandle is
      // handled by other migration paths if needed; we don't touch it here.
      workflowNode("img", "generate-image", { label: "GI", fieldMappings: {} }),
      workflowNode("tgt", "image-to-video", { label: "I2V", fieldMappings: {} }, { position: { x: 200, y: 0 } }),
    ]
    const edges: WorkflowEdge[] = [
      { id: "e1", source: "img", sourceHandle: null, target: "tgt", targetHandle: "image" },
    ]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, edges)
    const e = useWorkflowStore.getState().edges.find((edge) => edge.id === "e1")
    // sourceHandle stays null (or whatever generate-image-handle-migration set it to)
    expect(e?.sourceHandle).not.toBe("out")
  })
})

// ---------------------------------------------------------------------------
// Legacy bare-"in" edge rewrite for pre-unification `loop` ("Table") nodes.
//
// loadWorkflow runs an early PRE-migration block that rewrites a node's bare
// global "in" edge onto its first column's `col_*_in` handle (and stamps
// connectedSourceId on column 0). That block runs BEFORE migrateListLoopNodes
// renames `loop` → `list`, so at that point a legacy node is still typed
// "loop" and the block MUST recognize the "loop" type. Regression guard for
// commit 37974448 having narrowed the type filter to `list`-only, which left
// loaded/imported pre-unification `loop` nodes with a dangling "in" edge and
// unset column metadata.
// ---------------------------------------------------------------------------

describe("loadWorkflow — legacy loop bare-\"in\" edge rewrite (runs before loop→list rename)", () => {
  it("rewires a loop node's bare \"in\" edge to the first column's col_*_in handle and sets connectedSourceId on column 0, while renaming loop → list", () => {
    const nodes = [
      // Upstream source so the edge survives loadWorkflow's "drop edges
      // referencing nonexistent nodes" filter and reaches the migration.
      workflowNode("src", "text-prompt", { label: "src", text: "a\nb", fieldMappings: {} }),
      workflowNode("loop1", "loop", {
        label: "Table",
        columns: [{ id: "a", name: "Items", handleId: "col_a", type: "text" }],
        rows: [[""]],
        fieldMappings: {},
      }, { position: { x: 200, y: 0 } }),
    ]
    const edges: WorkflowEdge[] = [
      { id: "e1", source: "src", sourceHandle: "prompt", target: "loop1", targetHandle: "in" },
    ]
    useWorkflowStore.getState().loadWorkflow("w1", "test", nodes, edges)

    const loaded = useWorkflowStore.getState().nodes.find((n) => n.id === "loop1")
    // (a) loop → list rename applied
    expect(loaded?.type).toBe("list")

    // (b) bare "in" edge rewired to the first column's input handle
    const e1 = useWorkflowStore.getState().edges.find((e) => e.id === "e1")
    expect(e1?.targetHandle).toBe("col_a_in")

    // ...and column 0 now carries the connected source metadata
    const cols = (loaded?.data as { columns?: ReadonlyArray<Record<string, unknown>> }).columns ?? []
    expect(cols[0]?.connectedSourceId).toBe("src")
    expect(cols[0]?.connectedSourceHandle).toBe("prompt")
  })
})
