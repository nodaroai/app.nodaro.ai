// @vitest-environment node
import { describe, it, expect } from "vitest"
import { runMediaRows, recordedVideoLengthField, runResultIdentity, runResultRowIdentity } from "../run-result-identity"

describe("runResultIdentity — what a landed take carries (A1b)", () => {
  it("a Grok Imagine video take (its job recorded its resolution beside its task) carries both on its row, exactly as stored", () => {
    for (const type of ["generate-video", "image-to-video", "text-to-video"]) {
      expect(runResultIdentity(type, { videoUrl: "v", kieTaskId: "task-1", recordedResolution: "480p" }), type).toEqual({ kieTaskId: "task-1", recordedResolution: "480p" })
      expect(runResultIdentity(type, { videoUrl: "v", kieTaskId: "task-1", recordedResolution: "720P" }), type).toEqual({ kieTaskId: "task-1", recordedResolution: "720P" })
    }
  })

  it("reads the task under either of its output names: providerTaskId alone, as a deployment that hides its provider details serves it", () => {
    for (const type of ["generate-video", "image-to-video", "text-to-video"]) {
      expect(runResultIdentity(type, { videoUrl: "v", providerTaskId: "task-1", recordedResolution: "480p" }), type).toEqual({ kieTaskId: "task-1", recordedResolution: "480p" })
      expect(runResultIdentity(type, { videoUrl: "v", providerTaskId: "task-1", kieTaskId: "task-1", recordedResolution: "480p" }), type).toEqual({ kieTaskId: "task-1", recordedResolution: "480p" })
    }
    // Still nothing for a take that carries no task of its own.
    expect(runResultIdentity("extend-video", { videoUrl: "v", providerTaskId: "task-ext", recordedResolution: "720p" })).toEqual({})
    expect(runResultIdentity("generate-image", { imageUrl: "i", providerTaskId: "task-img", recordedResolution: "1K" })).toEqual({})
  })

  it("any other take carries no task of its own, as before: an image take (a Grok Imagine image too), a video take whose job recorded no resolution, an extension's", () => {
    // A Grok image's take: the refine / segment section keeps reading the node's own task for it.
    expect(runResultIdentity("generate-image", { imageUrl: "i", kieTaskId: "task-img" })).toEqual({})
    expect(runResultIdentity("generate-image", { imageUrl: "i", kieTaskId: "task-img", recordedResolution: "1K" })).toEqual({})
    // Another model's video (the job records no resolution beside its task).
    expect(runResultIdentity("generate-video", { videoUrl: "v", kieTaskId: "task-veo" })).toEqual({})
    // A recorded resolution without a task names no take.
    expect(runResultIdentity("generate-video", { videoUrl: "v", recordedResolution: "480p" })).toEqual({})
    // An Extend or Upscale Video node's `kieTaskId` is the task it works on.
    for (const type of ["extend-video", "video-upscale"]) {
      expect(runResultIdentity(type, { videoUrl: "v", kieTaskId: "task-ext", recordedResolution: "720p" }), type).toEqual({})
    }
  })

  it("a render's thumbnail, quality and clip", () => {
    expect(runResultIdentity("apply-edl", { videoUrl: "v", thumbnailUrl: "t", quality: "proxy", clipKey: "0-9" })).toEqual({
      thumbnailUrl: "t", quality: "proxy", clipKey: "0-9",
    })
  })

  it("a render's plan basis and render basis (A3-1), as 16 hex digits only", () => {
    expect(runResultIdentity("apply-edl", { videoUrl: "v", quality: "final", planBasis: "0123456789abcdef", renderBasis: "fedcba9876543210" })).toEqual({
      quality: "final", planBasis: "0123456789abcdef", renderBasis: "fedcba9876543210",
    })
    expect(runResultIdentity("apply-edl", { videoUrl: "v", planBasis: "nope" })).toEqual({})
    expect(runResultIdentity("generate-video", { videoUrl: "v", planBasis: "0123456789abcdef" })).toEqual({})
  })

  it("a render's cut length, as the result row's duration (what a Trim after it is charged by)", () => {
    expect(runResultIdentity("apply-edl", { videoUrl: "v", quality: "final", durationSec: 190 })).toEqual({ quality: "final", duration: 190 })
    expect(runResultIdentity("apply-edl", { videoUrl: "v", durationSec: 0 })).toEqual({})
    expect(runResultIdentity("lip-sync", { videoUrl: "v", durationSec: 190 })).toEqual({})
  })

  it("a generated video's recorded length (an automatic length, a Seedance Edit / Extend), as the result row's duration", () => {
    for (const type of ["generate-video", "image-to-video", "text-to-video", "video-to-video"]) {
      expect(runResultIdentity(type, { videoUrl: "v", thumbnailUrl: "t", durationSec: 23.4 }), type).toEqual({ thumbnailUrl: "t", duration: 23.4 })
      // A run that recorded nothing (a fixed length, an older job): nothing, as before.
      expect(runResultIdentity(type, { videoUrl: "v", thumbnailUrl: "t" }), type).toEqual({ thumbnailUrl: "t" })
      // Never a render's stamps.
      expect(runResultIdentity(type, { videoUrl: "v", quality: "proxy", durationSec: 23.4 }), type).toEqual({ duration: 23.4 })
    }
    // Another video producer's `durationSec` (an avatar's) is not a generation's record.
    for (const type of ["ai-avatar", "extend-video", "speech-to-video"]) {
      expect(runResultIdentity(type, { videoUrl: "v", durationSec: 23.4 }), type).toEqual({})
    }
  })

  it("a Trim's recorded length (the file it cut, exact), as the result row's duration; Loop and Combine Videos record none", () => {
    expect(runResultIdentity("trim-video", { videoUrl: "v", thumbnailUrl: "t", durationSec: 8.083 })).toEqual({ thumbnailUrl: "t", duration: 8.083 })
    expect(runResultIdentity("trim-video", { videoUrl: "v", thumbnailUrl: "t" })).toEqual({ thumbnailUrl: "t" })
    for (const type of ["loop-video", "combine-videos"]) {
      expect(runResultIdentity(type, { videoUrl: "v", durationSec: 23.4 }), type).toEqual({})
    }
  })

  it("recordedVideoLengthField reads the recorded length only", () => {
    expect(recordedVideoLengthField({ durationSec: 23.4 })).toStrictEqual({ duration: 23.4 })
    for (const bad of [undefined, null, {}, { durationSec: 0 }, { durationSec: -1 }, { durationSec: Number.NaN }, { durationSec: "23" }]) {
      expect(recordedVideoLengthField(bad), String(bad)).toStrictEqual({})
    }
  })

  it("a use-case node's episode length (Tighten Episode: its cut's), as the result row's duration", () => {
    expect(runResultIdentity("tighten-episode", { videoUrl: "v", quality: "final", durationSec: 1834.5 })).toEqual({ quality: "final", duration: 1834.5 })
    expect(runResultIdentity("tighten-episode", { videoUrl: "v", quality: "final" })).toEqual({ quality: "final" })
  })

  it("another node keeps its thumbnail and never a render quality", () => {
    expect(runResultIdentity("generate-image", { imageUrl: "i", thumbnailUrl: "t", quality: "proxy" })).toEqual({ thumbnailUrl: "t" })
    expect(runResultIdentity("apply-edl", undefined)).toEqual({})
  })
})

describe("runResultRowIdentity — a server fan-out row's own job", () => {
  const output = {
    listResults: ["a.mp4", "", "c.mp4"],
    listResultStamps: [
      { jobId: "job-a", thumbnailUrl: "a.jpg", quality: "proxy" as const, clipKey: "0-1" },
      {},
      { jobId: "job-c", quality: "proxy" as const, clipKey: "4-5", planBasis: "00000000000000cc" },
    ],
  }

  it("pairs by row, never by position among the URLs", () => {
    expect(runResultRowIdentity("apply-edl", output, 2)).toEqual({ jobId: "job-c", quality: "proxy", clipKey: "4-5", planBasis: "00000000000000cc" })
    expect(runResultRowIdentity("apply-edl", output, 0)).toEqual({ jobId: "job-a", thumbnailUrl: "a.jpg", quality: "proxy", clipKey: "0-1" })
  })

  it("a run that published no stamps (or an unknown URL) gives nothing", () => {
    expect(runResultRowIdentity("apply-edl", { listResults: ["a.mp4"] }, 0)).toEqual({})
    expect(runResultRowIdentity("apply-edl", output, 3)).toEqual({})
  })
})

it("pairs Pro fan-out rows by job through blank rows and identical first clips", () => {
  const url = "https://media/first"
  const output = { listResults: [url, "", url], listResultStamps: [{ jobId: "a" }, {}, { jobId: "b" }] }
  expect(runMediaRows("edit-video-pro", output, [{ jobId: "a", url }])).toEqual({
    multiple: true, newRows: [{ url, i: 2 }],
  })
  expect(runResultRowIdentity("edit-video-pro", output, 2).jobId).toBe("b")
})
