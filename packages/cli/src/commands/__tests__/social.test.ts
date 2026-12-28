import { beforeEach, describe, expect, it, vi } from "vitest"
import { Command } from "commander"
import { momentOf, socialCommand } from "../social.js"

const mocks = { connections: vi.fn(), posts: vi.fn(), savePost: vi.fn(), updatePost: vi.fn(), cancelPost: vi.fn() }

vi.mock("../../client.js", () => ({
  buildClient: () => ({ social: mocks }),
  handleError: (err: unknown) => {
    throw err
  },
}))

vi.mock("../../output.js", async () => {
  const actual = await vi.importActual<typeof import("../../output.js")>("../../output.js")
  return { ...actual, emit: vi.fn(), success: vi.fn(), table: vi.fn() }
})

const POST = { id: "p1", platform: "x", status: "draft", scheduled_at: null, payload: { caption: "hi" }, platform_post_url: null }

async function run(...args: string[]): Promise<void> {
  const program = new Command().exitOverride()
  program.addCommand(socialCommand())
  await program.parseAsync(["node", "test", "social", ...args])
}

describe("social command", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.connections.mockResolvedValue([{ id: "a1", platform: "x", display_name: null, platform_username: "maker", reconnect_needed: false }])
    mocks.posts.mockResolvedValue([POST])
    mocks.savePost.mockResolvedValue(POST)
    mocks.updatePost.mockResolvedValue(POST)
  })

  it("lists accounts and posts", async () => {
    await run("accounts")
    await run("posts", "--status", "draft", "--undated", "--limit", "5")
    expect(mocks.connections).toHaveBeenCalled()
    expect(mocks.posts).toHaveBeenCalledWith({ from: undefined, to: undefined, status: "draft", undated: true, limit: 5 })
  })

  it("saves a draft unless told to schedule", async () => {
    await run("save", "--account", "a1", "--action", "post-tweet", "--text", "hi", "--at", "2027-01-10T18:00:00+02:00")
    expect(mocks.savePost.mock.calls[0]![0]).toMatchObject({ connectionId: "a1", action: "post-tweet", status: "draft", caption: "hi", scheduledAt: "2027-01-10T16:00:00.000Z" })
    await run("save", "--account", "a1", "--action", "post-reel", "--video", "https://cdn.example/v.mp4", "--at", "2027-01-10T18:00:00Z", "--schedule")
    expect(mocks.savePost.mock.calls[1]![0]).toMatchObject({ status: "queued", media: [{ type: "video", url: "https://cdn.example/v.mp4" }] })
  })

  it("refuses to schedule with no time, and two files", async () => {
    await expect(run("save", "--account", "a1", "--action", "post-tweet", "--schedule")).rejects.toThrow("--schedule needs --at")
    await expect(run("save", "--account", "a1", "--action", "post-reel", "--video", "u", "--image", "u")).rejects.toThrow("not both")
    expect(mocks.savePost).not.toHaveBeenCalled()
  })

  it("changes only what is given, and cancels", async () => {
    await run("update", "p1", "--draft")
    expect(mocks.updatePost).toHaveBeenCalledWith("p1", { status: "draft" })
    await expect(run("update", "p1")).rejects.toThrow("nothing to change")
    await expect(run("update", "p1", "--draft", "--schedule")).rejects.toThrow("not both")
    await run("cancel", "p1")
    expect(mocks.cancelPost).toHaveBeenCalledWith("p1")
  })

  it("says so when the date is not one", () => {
    expect(() => momentOf("soon")).toThrow("not a date")
  })
})
