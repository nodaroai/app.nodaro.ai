// @test-watches frontend/src/components/editor/freecut-import-picker.tsx
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { timelineImportable } from "../freecut-importable"

describe("the video editor's Library import", () => {
  it("lists pictures, video and sound, and never a 3D model file", () => {
    const assets = [{ id: "a", type: "video" as const }, { id: "m", type: "model3d" as const }, { id: "b", type: "image" as const }, { id: "c", type: "audio" as const }]
    expect(timelineImportable(assets).map((a) => a.id)).toEqual(["a", "b", "c"])
  })

  it("the picker keeps only what that rule lets through, on every page it loads", () => {
    const source = readFileSync(resolve(__dirname, "../freecut-import-picker.tsx"), "utf8")
    expect(source).toContain("const page = timelineImportable(result.data)")
    expect(source).not.toMatch(/setLibraryAssets\([^)]*result\.data/)
  })
})
