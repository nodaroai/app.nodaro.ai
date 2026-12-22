// @vitest-environment node
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { migrateRetiredImageNodes, retiredImageNodeTarget } from "../retired-image-node-migration"
import { migrateSnapshot } from "@/components/tutorials/migrate-snapshot"
import { retiredNodeType } from "@/test-utils/typed-mocks-workflow-editor"
import { workflowNode } from "@/test-utils/typed-mocks"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

// @test-watches frontend/src/hooks/use-workflow-store.ts frontend/src/hooks/use-app-runner-store.ts frontend/src/hooks/use-presentation-store.ts frontend/src/components/templates/template-preview-modal.tsx frontend/src/components/tutorials/migrate-snapshot.ts frontend/src/components/editor/workflow-canvas.tsx

const RESULT = { url: "https://cdn.example.com/out-1.png", jobId: "job-1", createdAt: "2026-03-01T10:00:00.000Z" }

/** Saved shapes as `test-workflows/*.json` and stored workflows hold them, with a run's results. */
function saved(id: string, type: "edit-image" | "image-to-image", data: Record<string, unknown>, x: number): WorkflowNode {
  return workflowNode(id, retiredNodeType(type), {
    label: id,
    fieldMappings: {},
    executionStatus: "completed",
    generatedImageUrl: RESULT.url,
    generatedResults: [RESULT],
    activeResultIndex: 0,
    ...data,
  }, { position: { x, y: 0 } })
}

const upload: WorkflowNode = workflowNode("upload-1", "upload-image", { label: "Upload", imageUrl: "https://cdn.example.com/in.png", fieldMappings: {} })
const nodes: WorkflowNode[] = [
  upload,
  saved("edit-recraft-upscale", "edit-image", { prompt: "", provider: "recraft-upscale" }, 500),
  saved("edit-topaz", "edit-image", { prompt: "", provider: "topaz-image-upscale", upscaleFactor: "4", targetResolution: "4K" }, 500),
  saved("edit-recraft-removebg", "edit-image", { prompt: "", provider: "recraft-remove-bg" }, 500),
  saved("edit-nano-basic", "edit-image", { prompt: "Make the sky a vivid sunset", provider: "nano-banana-edit", aspectRatio: "16:9", seed: 7 }, 500),
  saved("edit-grok", "edit-image", { prompt: "night", provider: "grok-2-edit" }, 500),
  saved("edit-none", "edit-image", { prompt: "" }, 500),
  saved("i2i_1", "image-to-image", { prompt: "Transform into an oil painting", provider: "nano-banana", aspectRatio: "16:9", strength: 0.6, quality: "high" }, 500),
]
const edges: WorkflowEdge[] = [
  { id: "e-upload-recraft-up", source: "upload-1", target: "edit-recraft-upscale", sourceHandle: "image", targetHandle: "image" },
  { id: "e-upload-nano-basic", source: "upload-1", target: "edit-nano-basic", sourceHandle: "image", targetHandle: "image" },
  { id: "e_1", source: "upload_1", target: "i2i_1", sourceHandle: "image", targetHandle: "image" },
  { id: "e-mask", source: "upload-1", target: "i2i_1", sourceHandle: "image", targetHandle: "mask" },
  { id: "e-out", source: "i2i_1", target: "edit-topaz", sourceHandle: "image", targetHandle: "image" },
]

describe("migrateRetiredImageNodes", () => {
  const loaded = migrateRetiredImageNodes(nodes)
  const byId = new Map(loaded.map((n) => [n.id, n]))

  it("loads each retired node as the node that runs its operation", () => {
    expect(Object.fromEntries(loaded.map((n) => [n.id, n.type]))).toEqual({
      "upload-1": "upload-image",
      "edit-recraft-upscale": "upscale-image",
      "edit-topaz": "upscale-image",
      "edit-recraft-removebg": "remove-background",
      "edit-nano-basic": "modify-image",
      // No node takes a prior Grok task id: Upscale Image's run refuses it.
      "edit-grok": "upscale-image",
      "edit-none": "upscale-image",
      i2i_1: "modify-image",
    })
  })

  it("keeps each node's id, position and data, its results included", () => {
    for (const before of nodes) {
      const after = byId.get(before.id)!
      expect(after.position).toEqual(before.position)
      expect(after.data).toEqual(before.data)
    }
    expect(byId.get("edit-topaz")!.data).toMatchObject({ upscaleFactor: "4", targetResolution: "4K", generatedResults: [RESULT] })
    expect(byId.get("i2i_1")!.data).toMatchObject({ prompt: "Transform into an oil painting", strength: 0.6, generatedImageUrl: RESULT.url })
  })

  it("passes every other node through by reference, and changes nothing it was given", () => {
    expect(byId.get("upload-1")).toBe(upload)
    expect(nodes[1].type).toBe("edit-image")
  })

  it("is idempotent", () => {
    expect(migrateRetiredImageNodes(loaded)).toEqual(loaded)
    migrateRetiredImageNodes(loaded).forEach((n, i) => expect(n).toBe(loaded[i]))
  })

  it("names its target the way the server's migration does", () => {
    expect(retiredImageNodeTarget("generate-image", "nano-banana-edit")).toBeUndefined()
    expect(retiredImageNodeTarget("image-to-image", undefined)).toBe("modify-image")
    expect(retiredImageNodeTarget("edit-image", "nodaro-image-upscale")).toBe("upscale-image")
  })

  it("loads an Edit Image node on an edit model Modify Image also lists as Modify Image, never as an upscale", () => {
    expect(retiredImageNodeTarget("edit-image", "muse-image-2-i2i")).toBe("modify-image")
    expect(retiredImageNodeTarget("edit-image", "nano-banana-edit")).toBe("modify-image")
    // A Modify Image model Edit Image does not take keeps today's target.
    expect(retiredImageNodeTarget("edit-image", "flux-kontext")).toBe("upscale-image")
  })
})

describe("a read-only snapshot (tutorials) loads them too", () => {
  it("rewrites the types and keeps every edge and its handles", () => {
    const out = migrateSnapshot(nodes, edges)
    expect(out.nodes.find((n) => n.id === "i2i_1")!.type).toBe("modify-image")
    expect(out.nodes.find((n) => n.id === "edit-recraft-removebg")!.type).toBe("remove-background")
    expect(out.edges).toEqual(edges)
  })
})

describe.each([
  "hooks/use-workflow-store.ts",
  "hooks/use-app-runner-store.ts",
  "hooks/use-presentation-store.ts",
  "components/templates/template-preview-modal.tsx",
  "components/tutorials/migrate-snapshot.ts",
  "components/editor/workflow-canvas.tsx",
])("every path that reads a saved graph runs it: %s", (file) => {
  it("calls the shared migration", () => {
    const src = readFileSync(resolve(__dirname, "../..", file), "utf8")
    expect(src).toMatch(/migrateRetiredImageNodes\(/)
  })
})

describe("the store runs it on a load and on a realtime adoption", () => {
  it("calls it in loadWorkflow and reconcileFromRemote", () => {
    const src = readFileSync(resolve(__dirname, "../../hooks/use-workflow-store.ts"), "utf8")
    expect(src.match(/migrateRetiredImageNodes\(/g)?.length).toBe(2)
  })
})
