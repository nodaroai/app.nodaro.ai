// @test-watches frontend/src/components/presentation/publish-dialog.tsx backend/src/routes/published-apps.ts
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { getOutputType } from "@/lib/presentation-utils"
import { COMPONENT_HANDLE_KINDS, unpublishableComponentHandles } from "../component-handle-kinds"

const repo = (path: string) => readFileSync(resolve(__dirname, "../../../../..", path), "utf8")

describe("publishing a Component whose output is a 3D model", () => {
  it("a node that makes a 3D model gives a handle the dialog refuses, by name", () => {
    expect(getOutputType("image-to-3d")).toBe("model3d")
    const handles = {
      inputs: [{ id: "in", name: "Photo", type: "image" }],
      outputs: [{ id: "a", name: "Picture", type: "image" }, { id: "m", name: "Chair model", type: getOutputType("image-to-3d") }],
    }
    expect(unpublishableComponentHandles(handles).map((h) => h.name)).toEqual(["Chair model"])
    expect(unpublishableComponentHandles({ inputs: handles.inputs, outputs: [handles.outputs[0]!] })).toEqual([])
  })

  it("the kinds it lets through are the ones the publish route takes", () => {
    const route = repo("backend/src/routes/published-apps.ts")
    const schema = route.slice(route.indexOf("const componentIOSchema"), route.indexOf("const componentMetadataSchema"))
    expect(schema).toContain(`type: z.enum([${COMPONENT_HANDLE_KINDS.map((k) => `"${k}"`).join(", ")}])`)
  })

  it("the dialog says so in a sentence and holds the Publish button", () => {
    const dialog = repo("frontend/src/components/presentation/publish-dialog.tsx")
    expect(dialog).toContain("unpublishableComponentHandles(componentHandles)")
    expect(dialog).toContain('t("pubDialog.componentModel3dRefused"')
    expect(dialog).toMatch(/disabled=\{publishing \|\| !publishName\.trim\(\) \|\| refusedHandles\.length > 0\}/)
  })
})
