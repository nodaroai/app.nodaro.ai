// @vitest-environment node
import { describe, it, expectTypeOf } from "vitest"
import type {
  AnyWorkflowNode,
  GenerateVideoNodeData,
  ImageToVideoData,
  ListNodeData,
  LoopNodeData,
  NodeDataByType,
  NodeTypeDefinitionOf,
  SceneNodeData,
  SceneNodeDataType,
  SceneNodeFrontendData,
  SceneNodeType,
  TextToVideoData,
  UnitNodeDataByType,
  UploadImageData,
  WorkflowNodeIn,
  WorkflowNodeOf,
} from "@/types/nodes"

/** Compile-time only (typecheck runs over the tests): a node's data is tied to its type. */
describe("node data by type", () => {
  it("narrows a node's data by its type", () => {
    const dataOf = (node: AnyWorkflowNode) => {
      if (node.type === "generate-video") return node.data
      return undefined
    }
    expectTypeOf(dataOf).returns.toEqualTypeOf<GenerateVideoNodeData | undefined>()
    expectTypeOf<WorkflowNodeOf<"text-to-video">["data"]>().toEqualTypeOf<TextToVideoData>()
    expectTypeOf<NodeDataByType["image-to-video"]>().toEqualTypeOf<ImageToVideoData>()
    expectTypeOf<WorkflowNodeIn<"text-to-video" | "image-to-video">["data"]>().toEqualTypeOf<TextToVideoData | ImageToVideoData>()
  })

  it("gives a list node either shape it may carry", () => {
    expectTypeOf<NodeDataByType["list"]>().toEqualTypeOf<ListNodeData | LoopNodeData>()
    expectTypeOf<NodeDataByType["loop"]>().toEqualTypeOf<ListNodeData | LoopNodeData>()
  })

  it("gives a scene node either shape it may carry: the Scene Director's, or Expand Storyboard's legacy one", () => {
    expectTypeOf<NodeDataByType["scene"]>().toEqualTypeOf<SceneNodeFrontendData | SceneNodeDataType>()
  })

  it("checks a definition's default against its own type's data", () => {
    expectTypeOf<NodeTypeDefinitionOf<"generate-video">["defaultData"]>().toEqualTypeOf<GenerateVideoNodeData>()
    // A default that leaves out a field its type requires (Generate Video's duration) is no default of that type.
    expectTypeOf<{ label: string; provider: "seedance-2-fast"; duration: number; fieldMappings: Record<string, never> }>().toExtend<NodeTypeDefinitionOf<"generate-video">["defaultData"]>()
    expectTypeOf<{ label: string; provider: "seedance-2-fast"; fieldMappings: Record<string, never> }>().not.toExtend<NodeTypeDefinitionOf<"generate-video">["defaultData"]>()
    // An upload's results are set by the upload, not by its default.
    expectTypeOf<{ label: string; assetId: string; url: string }>().toExtend<UploadImageData>()
  })

  it("reads the editor's type and data unions from the map, units included", () => {
    expectTypeOf<SceneNodeType>().toEqualTypeOf<keyof NodeDataByType>()
    expectTypeOf<SceneNodeData>().toEqualTypeOf<NodeDataByType[keyof NodeDataByType]>()
    expectTypeOf<keyof UnitNodeDataByType>().toExtend<SceneNodeType>()
  })
})
