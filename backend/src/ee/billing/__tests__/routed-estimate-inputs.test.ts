import { expect, it } from "vitest"
import { routedEstimateData, routedPriceOfAllItems } from "../routed-estimate-inputs.js"

const source = { id: "picture", type: "upload-image" }
const video = { id: "video", type: "generate-video", data: { provider: "seedance-2-5" } }

it("prices a connected frame with the image service even before its result exists", () => {
  expect(routedEstimateData(video, [source, video], [
    { source: "picture", target: "video", targetHandle: "startFrame" },
  ], 2)).toMatchObject({ hasStartFrame: true, hasEndFrame: false, unknownReferenceVideos: 2 })
})

it("keeps a lone end frame and selected-node fallback as frame inputs", () => {
  expect(routedEstimateData(video, [source, video], [
    { source: "picture", target: "video", targetHandle: "endFrame" },
  ])).toMatchObject({ hasStartFrame: false, hasEndFrame: true })
  expect(routedEstimateData({ ...video, data: { ...video.data, selectedStartFrameNodeId: "picture" } }, [source, video], []))
    .toMatchObject({ hasStartFrame: true })
})

it("does not treat reference images, dangling selections or caller flags as start frames", () => {
  const input = { ...video, data: { ...video.data, hasStartFrame: true, selectedStartFrameNodeId: "missing" } }
  expect(routedEstimateData(input, [source, video], [
    { source: "picture", target: "video", targetHandle: "imageReferences" },
  ])).toMatchObject({ hasStartFrame: false, hasEndFrame: false })
  expect(input.data.hasStartFrame).toBe(true)
})

it("asks a route about a list of millions as about a long one", () => {
  const asked: number[] = []
  const run = { run: {}, clipsSec: [], unknownClips: 0, imageRefCount: 1, audioRefCount: 0, priceId: "seedance-2-5:8s:720p" } as unknown as Parameters<typeof routedPriceOfAllItems>[1]
  const ask = ({ imageRefCount }: typeof run) => {
    asked.push(imageRefCount)
    return imageRefCount > 9 ? { kind: "default" as const } : { kind: "route" as const, credits: 10 }
  }
  expect(routedPriceOfAllItems(ask, run, video, [{ source: "picture", target: "video", targetHandle: "imageReferences" }], () => 192_000_000)).toEqual({ kind: "route", credits: 10, alsoDefault: true })
  expect(asked).toEqual([1, 101])
})
