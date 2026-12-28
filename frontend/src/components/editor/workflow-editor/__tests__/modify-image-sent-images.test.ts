/**
 * The count of the images a Modify Image run sends, shown on its image input,
 * is the run's own: it is read from the very request the editor's run sends
 * (`modifyImageSourceImages` + `assembleModifyImagePrompt`, in the executor), counted with the
 * route's `imageToImageSentImages`, and the image input's verdict is the
 * route's (`sent > requestImageLimit(model, { masked })`) — at 12, 13 and 14
 * images on Nano Banana 3 with a mask (13 at most, decided 2026-12-19).
 */
import { describe, it, expect } from "vitest"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"
import type { CharacterDef } from "@nodaro/shared/types"
import { imageToImageSentImages, klingImage4EstimatedItems } from "@nodaro/shared/model-catalog"
import { requestImageLimit } from "@nodaro/shared/models"
import { assembleModifyImagePrompt, modifyImageSourceImages } from "@/components/editor/workflow-editor/execute-node"
import { modifyImageSentImages } from "@/components/editor/workflow-editor/modify-image-sent-images"
import { resolveNodeInputs } from "@/components/editor/workflow-editor/node-input-resolver"
import { buildNodeRefMap } from "@/lib/node-refs"
import { getHandleConnectionLimit } from "@/lib/handle-limits"

const NB3 = "nano-banana-3"

function modifyNode(data: Record<string, unknown>): WorkflowNode {
  return {
    id: "mi",
    type: "modify-image",
    position: { x: 0, y: 0 },
    data: { label: "Modify Image", prompt: "make the sky pink", provider: NB3, maskUrl: "https://cdn.example/mask.png", fieldMappings: {}, ...data },
  } as unknown as WorkflowNode
}
function upload(i: number, url: string | undefined = `https://cdn.example/photo-${i}.png`): WorkflowNode {
  return { id: `up${i}`, type: "upload-image", position: { x: 0, y: 0 }, data: { label: `Photo ${i}`, ...(url ? { url } : {}) } } as unknown as WorkflowNode
}
function wire(i: number): WorkflowEdge {
  return { id: `e${i}`, source: `up${i}`, target: "mi", sourceHandle: "image", targetHandle: "image" } as WorkflowEdge
}
function graph(rows: number, data: Record<string, unknown> = {}, extraNodes: WorkflowNode[] = []) {
  const uploads = Array.from({ length: rows }, (_, i) => upload(i + 1))
  const node = modifyNode(data)
  return { node, nodes: [...uploads, ...extraNodes, node], edges: uploads.map((_, i) => wire(i + 1)) }
}

/** What the editor's run sends for this graph, counted as the route counts it. */
function routeCount(node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[], defs: readonly CharacterDef[] = []): number {
  const inputs = resolveNodeInputs(node, nodes, edges)
  const { orderedImageUrls, imageUrl } = modifyImageSourceImages(node, inputs)
  const { provider, result } = assembleModifyImagePrompt({
    node, nodes, edges, refMap: buildNodeRefMap(node.id, nodes, edges), imageUrl, orderedImageUrls, characterDefinitions: defs,
  })
  return imageToImageSentImages(provider, imageUrl, result.referenceImageUrls)
}

/** The image input's verdict, as the popover reads it: rows past the limit are refused. */
function inputRefuses(node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[], defs: readonly CharacterDef[] = []): boolean {
  const rows = edges.filter((e) => e.target === node.id && e.targetHandle === "image").length
  const lim = getHandleConnectionLimit(node, "image", {
    masked: true,
    imagesBesideRows: modifyImageSentImages(node, nodes, edges, defs) - rows,
  })
  return lim !== null && rows > lim.limit
}

describe("modifyImageSentImages — the count is the request the run sends", () => {
  it("counts the photo and its wired references as the route does", () => {
    const { node, nodes, edges } = graph(5)
    expect(modifyImageSentImages(node, nodes, edges, [])).toBe(5)
    expect(modifyImageSentImages(node, nodes, edges, [])).toBe(routeCount(node, nodes, edges))
  })

  it("counts the node's own reference image, an attached character and attached images", () => {
    const defs = [{ id: "c1", name: "Mira", type: "reference", referenceImageUrl: "https://cdn.example/mira.png" }] as unknown as CharacterDef[]
    const { node, nodes, edges } = graph(2, {
      referenceImageUrl: "https://cdn.example/own-ref.png",
      characterDefinitionIds: ["c1"],
      extraRefs: [{ id: "x1", url: "https://cdn.example/extra.png" }],
    })
    const sent = modifyImageSentImages(node, nodes, edges, defs)
    expect(sent).toBe(routeCount(node, nodes, edges, defs))
    // 2 wired + own reference + the attached character + the attached image.
    expect(sent).toBe(5)
  })

  it("counts every image a wired Location adds", () => {
    const location = {
      id: "loc", type: "location", position: { x: 0, y: 0 },
      data: {
        label: "Old library", locationName: "Old library", sourceImageUrl: "https://cdn.example/library.png",
        referencePhotos: [{ id: "p1", kind: "wide", url: "https://cdn.example/library-wide.png" }],
      },
    } as unknown as WorkflowNode
    const { node, nodes } = graph(1, {}, [location])
    const edges = [wire(1), { id: "e-loc", source: "loc", target: "mi", sourceHandle: "locationRef", targetHandle: "image" } as WorkflowEdge]
    const sent = modifyImageSentImages(node, nodes, edges, [])
    expect(sent).toBe(routeCount(node, nodes, edges))
    expect(sent).toBeGreaterThan(edges.length)
  })

  it("leaves a wired video reference out of the photo and its references, even first in the media order", () => {
    const clip = { id: "clip", type: "upload-video", position: { x: 0, y: 0 }, data: { label: "Clip", url: "https://cdn.example/clip.mp4" } } as unknown as WorkflowNode
    const { node, nodes, edges } = graph(2, { maskUrl: undefined, connectedMediaOrder: ["clip", "up2", "up1"] }, [clip])
    const withVideo = [...edges, { id: "e-clip", source: "clip", target: "mi", sourceHandle: "video", targetHandle: "videoReference" } as WorkflowEdge]
    const inputs = resolveNodeInputs(node, nodes, withVideo)
    // The references alone: the picture that is edited is not one of them.
    const { imageUrl, orderedImageUrls } = modifyImageSourceImages(node, inputs)
    expect(imageUrl).toBe("https://cdn.example/photo-2.png")
    expect(orderedImageUrls).toStrictEqual(["https://cdn.example/photo-1.png"])
  })

  // The panels of a sheet go as the whole set they are, put in an order or not.
  it("every panel of a Reference Sheet among media put in an order counts, in the run and in the Kling Image 4.0 price", () => {
    const sheet = {
      id: "sheet", type: "reference-sheet", position: { x: 0, y: 0 },
      data: { label: "Sheet", generatedResults: [{ url: "https://cdn.example/sheet.png" }], panelUrls: ["front", "back", "side"].map((name) => `https://cdn.example/${name}.png`) },
    } as unknown as WorkflowNode
    const { node, nodes } = graph(1, { provider: "kling-image-4-i2i", maskUrl: undefined, connectedMediaOrder: ["up1", "sheet"] }, [sheet])
    const panels = { id: "e-sheet", source: "sheet", target: "mi", sourceHandle: "panels", targetHandle: "image" } as WorkflowEdge
    for (const edges of [[panels, wire(1)], [wire(1), panels]]) {
      expect(routeCount(node, nodes, edges)).toBe(4)
      expect(klingImage4EstimatedItems("kling-image-4-i2i", node.data as Record<string, unknown>, "mi", nodes, edges)).toBe(4)
    }
  })

  it("counts a wired row that has made nothing yet as the one image it will send", () => {
    const { node, nodes, edges } = graph(3)
    const empty = [...nodes.filter((n) => n.id !== "up3"), upload(3, undefined)]
    expect(modifyImageSentImages(node, empty, edges, [])).toBe(3)
    const none = [upload(1, undefined), node]
    expect(modifyImageSentImages(node, none, [wire(1)], [])).toBe(1)
  })
})

describe("Nano Banana 3 with a mask — the image input refuses exactly what the route refuses", () => {
  const limit = requestImageLimit(NB3, { masked: true })

  for (const total of [12, 13, 14]) {
    it(`${total} images in all (wired rows only)`, () => {
      const { node, nodes, edges } = graph(total)
      const sent = routeCount(node, nodes, edges)
      expect(sent).toBe(total)
      expect(inputRefuses(node, nodes, edges)).toBe(sent > limit)
    })

    it(`${total} images in all, three of them on the node itself`, () => {
      const defs = [{ id: "c1", name: "Mira", type: "reference", referenceImageUrl: "https://cdn.example/mira.png" }] as unknown as CharacterDef[]
      const { node, nodes, edges } = graph(total - 3, {
        referenceImageUrl: "https://cdn.example/own-ref.png",
        characterDefinitionIds: ["c1"],
        extraRefs: [{ id: "x1", url: "https://cdn.example/extra.png" }],
      })
      const sent = routeCount(node, nodes, edges, defs)
      expect(sent).toBe(total)
      expect(inputRefuses(node, nodes, edges, defs)).toBe(sent > limit)
    })
  }

  it("without a mask the input holds the model to its own 14", () => {
    const { node, nodes, edges } = graph(14, { maskUrl: undefined })
    expect(getHandleConnectionLimit(node, "image", { masked: false, imagesBesideRows: 0 })).toBeNull()
    expect(routeCount(node, nodes, edges)).toBe(requestImageLimit(NB3))
  })
})
