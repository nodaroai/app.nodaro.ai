/**
 * HDR below the sizes it renders (decided 2026-12-19): a node that holds HDR at
 * a size HDR does not render (HappyWan Prime below 4K, Kling 4.0 at 720p: a
 * model switch made elsewhere, an import) has HDR turned off and keeps its size
 * when a quick menu over it is opened (the quick-edit modal's selects, a
 * published app's size card). The resolution menu never snaps the
 * size up to the HDR sizes; only ticking HDR moves the size.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render } from "@testing-library/react"
import type { WorkflowState } from "@/hooks/use-workflow-store"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

const updateNodeData = vi.fn<WorkflowState["updateNodeData"]>()
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    // A getter: the factory runs before this file's own declarations.
    get updateNodeData() {
      return updateNodeData
    },
    nodes: [],
    edges: [],
  }),
}))

import { QuickConfigSelect, getQuickConfigs, type NodeQuickConfigControl } from "../node-quick-configs"
import { QuickFieldCard } from "@/components/presentation/quick-field-card"

const control = (field: string): NodeQuickConfigControl => getQuickConfigs("generate-video").find((c) => c.field === field)!

/** The quick-edit modal's footer for these two fields: one select each, over the same node data. */
function openQuickEdit(data: Record<string, unknown>) {
  for (const field of ["resolution", "dynamicRange"]) {
    const c = control(field)
    render(<QuickConfigSelect nodeId="n1" control={c} value={data[field] != null ? String(data[field]) : ""} data={data} />)
  }
}

/** Every patch the opened menus wrote, merged. */
const written = () => Object.assign({}, ...updateNodeData.mock.calls.map((call) => call[1] as Record<string, unknown>))

beforeEach(() => updateNodeData.mockClear())

describe("a quick menu opened on a node with HDR at a size HDR does not render", () => {
  it("HappyWan Prime 1080p + HDR: HDR turns off, 1080p is kept", () => {
    openQuickEdit({ provider: "happywan-prime", resolution: "1080p", dynamicRange: "hdr" })
    expect(written()).toEqual({ dynamicRange: undefined })
    expect(updateNodeData.mock.calls.some((call) => "resolution" in (call[1] as object))).toBe(false)
  })

  it("Kling 4.0 720p + HDR: HDR turns off, 720p is kept (one rule for both models)", () => {
    openQuickEdit({ provider: "kling-4", resolution: "720p", dynamicRange: "hdr" })
    expect(written()).toEqual({ dynamicRange: undefined })
  })

  it("HappyWan Prime 4K + HDR and Kling 4.0 1080p + HDR are left as they are", () => {
    openQuickEdit({ provider: "happywan-prime", resolution: "4k", dynamicRange: "hdr" })
    openQuickEdit({ provider: "kling-4", resolution: "1080p", dynamicRange: "hdr" })
    expect(updateNodeData).not.toHaveBeenCalled()
  })

  it("the resolution menu lists every size on a stale HDR node, and only the HDR sizes while HDR holds", () => {
    const opts = (data: Record<string, unknown>) => {
      const c = control("resolution")
      return (typeof c.options === "function" ? c.options(data) : c.options).map((o) => o.value)
    }
    expect(opts({ provider: "happywan-prime", resolution: "1080p", dynamicRange: "hdr" })).toEqual(["480p", "720p", "1080p", "4k"])
    expect(opts({ provider: "happywan-prime", resolution: "4k", dynamicRange: "hdr" })).toEqual(["4k"])
    expect(opts({ provider: "kling-4", resolution: "720p", dynamicRange: "hdr" })).toEqual(["720p", "1080p", "4k"])
    expect(opts({ provider: "kling-4", resolution: "1080p", dynamicRange: "hdr" })).toEqual(["1080p", "4k"])
  })

  it("a published app's size card (HDR is not an app field) turns HDR off and keeps 1080p", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={control("resolution")} nodeData={{ provider: "happywan-prime", resolution: "1080p", dynamicRange: "hdr" }} onPatch={onPatch} />)
    expect(onPatch).toHaveBeenCalledWith({ dynamicRange: undefined })
    expect(onPatch.mock.calls.some((call) => "resolution" in (call[0] as object))).toBe(false)
  })

  it("an unset size (the node renders 720p) with HDR on: HDR turns off, the size stays unset", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={control("resolution")} nodeData={{ provider: "happywan-prime", dynamicRange: "hdr" }} onPatch={onPatch} />)
    expect(onPatch).toHaveBeenCalledWith({ dynamicRange: undefined })
    expect(onPatch.mock.calls.some((call) => "resolution" in (call[0] as object))).toBe(false)
  })

  it("the size card leaves a 4K + HDR node alone", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={control("resolution")} nodeData={{ provider: "happywan-prime", resolution: "4k", dynamicRange: "hdr" }} onPatch={onPatch} />)
    expect(onPatch).not.toHaveBeenCalled()
  })

  it("an HDR the app's run values already cleared (null) is not cleared again", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={control("resolution")} nodeData={{ provider: "happywan-prime", resolution: "1080p", dynamicRange: null }} onPatch={onPatch} />)
    expect(onPatch).not.toHaveBeenCalled()
  })

  it("ticking HDR yourself still moves a HappyWan Prime 1080p node to 4K", () => {
    const write = control("dynamicRange").write!
    expect(write("hdr", { provider: "happywan-prime", resolution: "1080p" })).toEqual({ dynamicRange: "hdr", resolution: "4k" })
    expect(write("hdr", { provider: "kling-4", resolution: "720p" })).toEqual({ dynamicRange: "hdr", resolution: "1080p" })
  })
})
