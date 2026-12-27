/**
 * A TikTok post runs only once the person chose who can see it, and carries
 * their choices. TikTok's rules forbid a default, so a missing choice stops the
 * run before anything is sent.
 */
import { act } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const publish = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<object>()), socialPublishApi: publish }))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { workflowNode } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import { executeNode } from "../execute-node"

const run = (type: "tiktok-post" | "publish-social", over: Record<string, unknown>) => {
  const node = workflowNode("post", type, {
    label: "Post", platform: "tiktok", action: "post-video", caption: "Hi", fieldMappings: {}, connectionId: "c1", ...over,
  } as never)
  act(() => useWorkflowStore.setState({ nodes: [node], edges: [] }))
  return executeNode(node, executionContext({}), "https://media.example.com/a.mp4")
}

beforeEach(() => publish.mockReset().mockResolvedValue({ jobId: "j1", platformPostUrl: "https://www.tiktok.com/@maker/video/1" }))

describe.each(["tiktok-post", "publish-social"] as const)("a TikTok post on %s", (type) => {
  it("stops before sending when nobody chose who can see it", async () => {
    await expect(run(type, { privacy: "public" })).rejects.toThrow("Choose who can see this TikTok post.")
    expect(publish).not.toHaveBeenCalled()
    expect(useWorkflowStore.getState().nodes[0]!.data).toMatchObject({ executionStatus: "failed" })
  })

  it("sends the visibility and the person's choices", async () => {
    const tiktok = { privacy: "friends", allowComment: true, aiGenerated: false }
    await run(type, { tiktok })
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ platform: "tiktok", tiktok }))
  })
})

it("sends what was declared about a YouTube video", async () => {
  const said = { aiGenerated: false, madeForKids: true, categoryId: "27" }
  await run("publish-social", { platform: "youtube", action: "upload-video", ...said })
  expect(publish).toHaveBeenCalledWith(expect.objectContaining({ platform: "youtube", ...said }))
})

it("sends no TikTok choices to another network", async () => {
  await run("publish-social", { platform: "x", action: "post-text", tiktok: { allowComment: true } })
  expect(publish.mock.calls[0]![0].tiktok).toBeUndefined()
})
