// @vitest-environment node
import { describe, it, expectTypeOf } from "vitest"
import type {
  AnyWorkflowNode,
  GenerateVideoNodeData,
  ImageToVideoData,
  ListNodeData,
  LoopNodeData,
  NodeDataByType,
  SceneNodeData,
  SceneNodeType,
  TextToVideoData,
  UnitNodeDataByType,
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

  it("reads the editor's type and data unions from the map, units included", () => {
    expectTypeOf<SceneNodeType>().toEqualTypeOf<keyof NodeDataByType>()
    expectTypeOf<SceneNodeData>().toEqualTypeOf<NodeDataByType[keyof NodeDataByType]>()
    expectTypeOf<keyof UnitNodeDataByType>().toExtend<SceneNodeType>()
  })
})
