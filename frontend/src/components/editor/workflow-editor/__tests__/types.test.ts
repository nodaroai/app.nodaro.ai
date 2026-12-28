import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/api", () => ({
  StorageExceededError: class StorageExceededError extends Error {
    usedBytes: number
    quotaBytes: number
    remainingBytes: number
    tier: string
    constructor(
      msg: string,
      used: number,
      quota: number,
      remaining: number,
      tier: string,
    ) {
      super(msg)
      this.name = "StorageExceededError"
      this.usedBytes = used
      this.quotaBytes = quota
      this.remainingBytes = remaining
      this.tier = tier
    }
  },
}))

import {
  isExecutableNode,
  NODE_CREDIT_COSTS,
  EXECUTABLE_TYPES,
  FAN_IN_NODE_TYPES,
  MAX_CONSECUTIVE_POLL_FAILURES,
} from "../types"
import type { SceneNodeType, WorkflowNode } from "@/types/nodes"
import { nodeOf } from "@/test-utils/typed-mocks"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A node of `type`, labelled with its type unless told otherwise. */
function makeNode(type: SceneNodeType, label: string = type): WorkflowNode {
  return nodeOf("test-node", type, { label })
}

// ---------------------------------------------------------------------------
// isExecutableNode
// ---------------------------------------------------------------------------

describe("isExecutableNode", () => {
  it("returns true for a known executable type (generate-image)", () => {
    expect(isExecutableNode(makeNode("generate-image"))).toBe(true)
  })

  it("returns true for another executable type (combine-videos)", () => {
    expect(isExecutableNode(makeNode("combine-videos"))).toBe(true)
  })

  it("returns true for generate-video (unified video node)", () => {
    expect(isExecutableNode(makeNode("generate-video"))).toBe(true)
  })

  it("returns true for scene type", () => {
    expect(isExecutableNode(makeNode("scene"))).toBe(true)
  })

  it("returns false for a non-executable type (text-prompt)", () => {
    expect(isExecutableNode(makeNode("text-prompt"))).toBe(false)
  })

  it("returns false for another non-executable type (upload-image)", () => {
    expect(isExecutableNode(makeNode("upload-image"))).toBe(false)
  })

  it("returns false for an unknown type", () => {
    // Deliberately not a SceneNodeType: the case is a node of a type the editor does not know.
    expect(isExecutableNode(makeNode("totally-made-up" as unknown as SceneNodeType))).toBe(false)
  })

  it("returns false when type is undefined", () => {
    // Deliberately not a SceneNodeType: the case is a node saved with no type at all.
    expect(isExecutableNode(makeNode(undefined as unknown as SceneNodeType, "unknown"))).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// NODE_CREDIT_COSTS
// ---------------------------------------------------------------------------

describe("NODE_CREDIT_COSTS", () => {
  it("has generate-image at 20 credits", () => {
    expect(NODE_CREDIT_COSTS["generate-image"]).toBe(20)
  })

  it("has generate-script at 20 credits", () => {
    expect(NODE_CREDIT_COSTS["generate-script"]).toBe(20)
  })

  it("has trim-video at 10 credit", () => {
    expect(NODE_CREDIT_COSTS["trim-video"]).toBe(10)
  })

  it("has 3d-title at 20 credits", () => {
    expect(NODE_CREDIT_COSTS["3d-title"]).toBe(20)
  })

  it("has motion-graphics at 10 credits (lottie engine standard tier — the default)", () => {
    expect(NODE_CREDIT_COSTS["motion-graphics"]).toBe(10)
  })

  it("has composite at 0 credits", () => {
    expect(NODE_CREDIT_COSTS["composite"]).toBe(0)
  })

  it("has image-to-video at 500 credits (worst-case fallback reserve)", () => {
    expect(NODE_CREDIT_COSTS["image-to-video"]).toBe(500)
  })

  it("has lip-sync at 130 credits", () => {
    expect(NODE_CREDIT_COSTS["lip-sync"]).toBe(130)
  })

  it("has render-video at 50 credits", () => {
    expect(NODE_CREDIT_COSTS["render-video"]).toBe(50)
  })

  it("returns undefined for a non-existent node type", () => {
    expect(NODE_CREDIT_COSTS["non-existent"]).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// EXECUTABLE_TYPES
// ---------------------------------------------------------------------------

describe("EXECUTABLE_TYPES", () => {
  it("contains generate-image", () => {
    expect(EXECUTABLE_TYPES.has("generate-image")).toBe(true)
  })

  it("contains combine-videos", () => {
    expect(EXECUTABLE_TYPES.has("combine-videos")).toBe(true)
  })

  it("contains llm-chat", () => {
    expect(EXECUTABLE_TYPES.has("llm-chat")).toBe(true)
  })

  it("contains scene", () => {
    expect(EXECUTABLE_TYPES.has("scene")).toBe(true)
  })

  it("contains character", () => {
    expect(EXECUTABLE_TYPES.has("character")).toBe(true)
  })

  it("contains trim-video", () => {
    expect(EXECUTABLE_TYPES.has("trim-video")).toBe(true)
  })

  it("contains render-video", () => {
    expect(EXECUTABLE_TYPES.has("render-video")).toBe(true)
  })

  it("contains generate-video (unified video node)", () => {
    expect(EXECUTABLE_TYPES.has("generate-video")).toBe(true)
  })

  it("does NOT contain text-prompt", () => {
    expect(EXECUTABLE_TYPES.has("text-prompt")).toBe(false)
  })

  it("does NOT contain upload-image", () => {
    expect(EXECUTABLE_TYPES.has("upload-image")).toBe(false)
  })

  it("does NOT contain upload-video", () => {
    expect(EXECUTABLE_TYPES.has("upload-video")).toBe(false)
  })

  it("does NOT contain upload-audio", () => {
    expect(EXECUTABLE_TYPES.has("upload-audio")).toBe(false)
  })

  it("does NOT contain list", () => {
    expect(EXECUTABLE_TYPES.has("list")).toBe(false)
  })

  it("does NOT contain loop", () => {
    expect(EXECUTABLE_TYPES.has("loop")).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// New nodes: EXECUTABLE_TYPES membership
// ---------------------------------------------------------------------------

describe("EXECUTABLE_TYPES — new nodes", () => {
  it("contains suno-mashup", () => {
    expect(EXECUTABLE_TYPES.has("suno-mashup")).toBe(true)
  })

  it("contains suno-replace-section", () => {
    expect(EXECUTABLE_TYPES.has("suno-replace-section")).toBe(true)
  })

  it("contains suno-style-boost", () => {
    expect(EXECUTABLE_TYPES.has("suno-style-boost")).toBe(true)
  })

  it("contains suno-add-instrumental", () => {
    expect(EXECUTABLE_TYPES.has("suno-add-instrumental")).toBe(true)
  })

  it("contains suno-add-vocals", () => {
    expect(EXECUTABLE_TYPES.has("suno-add-vocals")).toBe(true)
  })

  it("contains suno-convert-wav", () => {
    expect(EXECUTABLE_TYPES.has("suno-convert-wav")).toBe(true)
  })

  it("contains suno-upload-extend", () => {
    expect(EXECUTABLE_TYPES.has("suno-upload-extend")).toBe(true)
  })

  it("contains speech-to-video", () => {
    expect(EXECUTABLE_TYPES.has("speech-to-video")).toBe(true)
  })

  it("leaves out the retired edit-image and image-to-image (they load as Modify / Upscale Image / Remove Background)", () => {
    expect(EXECUTABLE_TYPES.has("edit-image")).toBe(false)
    expect(EXECUTABLE_TYPES.has("image-to-image")).toBe(false)
  })

  it("contains generate-mask", () => {
    expect(EXECUTABLE_TYPES.has("generate-mask")).toBe(true)
  })

})

// ---------------------------------------------------------------------------
// New nodes: NODE_CREDIT_COSTS values
// ---------------------------------------------------------------------------

describe("NODE_CREDIT_COSTS — new nodes", () => {
  it("has a Song Mashup row for each Vocals choice", () => {
    expect(NODE_CREDIT_COSTS["suno-mashup"]).toBe(65)
    expect(NODE_CREDIT_COSTS["suno-mashup:song1"]).toBe(60)
    expect(NODE_CREDIT_COSTS["suno-mashup:song2"]).toBe(60)
    expect(NODE_CREDIT_COSTS["suno-mashup:music-only"]).toBe(54)
    expect(NODE_CREDIT_COSTS["suno-mashup:lyrics"]).toBe(54)
  })

  it("has suno-replace-section at 20 credits", () => {
    expect(NODE_CREDIT_COSTS["suno-replace-section"]).toBe(20)
  })

  it("has suno-style-boost at 10 credit", () => {
    expect(NODE_CREDIT_COSTS["suno-style-boost"]).toBe(10)
  })

  it("has suno-add-instrumental at 30 credits", () => {
    expect(NODE_CREDIT_COSTS["suno-add-instrumental"]).toBe(30)
  })

  it("has suno-add-vocals at 30 credits", () => {
    expect(NODE_CREDIT_COSTS["suno-add-vocals"]).toBe(30)
  })

  it("has suno-convert-wav at 10 credit", () => {
    expect(NODE_CREDIT_COSTS["suno-convert-wav"]).toBe(10)
  })

  it("has suno-upload-extend at 30 credits", () => {
    expect(NODE_CREDIT_COSTS["suno-upload-extend"]).toBe(30)
  })

  it("has speech-to-video at 150 credits, its default run's row", () => {
    expect(NODE_CREDIT_COSTS["speech-to-video"]).toBe(150)
  })

})

// ---------------------------------------------------------------------------
// MAX_CONSECUTIVE_POLL_FAILURES
// ---------------------------------------------------------------------------

describe("MAX_CONSECUTIVE_POLL_FAILURES", () => {
  it("equals 20", () => {
    expect(MAX_CONSECUTIVE_POLL_FAILURES).toBe(20)
  })
})

// ---------------------------------------------------------------------------
// reduce node type sets
// ---------------------------------------------------------------------------

describe("reduce node type sets", () => {
  it("reduce IS executable", () => {
    expect(isExecutableNode(makeNode("reduce"))).toBe(true)
  })
  it("FAN_IN_NODE_TYPES exports 'reduce'", () => {
    expect(FAN_IN_NODE_TYPES.has("reduce")).toBe(true)
  })
})
