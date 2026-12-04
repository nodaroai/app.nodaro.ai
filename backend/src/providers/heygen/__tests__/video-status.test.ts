import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

vi.mock("@/lib/config.js", () => ({
  config: { HEYGEN_API_KEY: "test-heygen-key", NODE_ENV: "test" },
}))

import { getVideoStatus, VIDEO_STATUS_OPERATION } from "../video-status.js"
import { HeygenError } from "../client.js"
import { setEgressDecorator, clearEgressDecorator, type EgressCall } from "../../egress.js"

function makeResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

describe("getVideoStatus: GET /v3/videos/{video_id}", () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    clearEgressDecorator()
    vi.unstubAllGlobals()
  })

  it("asks HeyGen's v3 video address with a GET, the id encoded (the v1 status address is retired)", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse({ data: { id: "vid 1/2", status: "processing" } }))

    await getVideoStatus("vid 1/2")

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit | undefined]
    expect(url).toBe("https://api.heygen.com/v3/videos/vid%201%2F2")
    expect((init?.method ?? "GET").toUpperCase()).toBe("GET")
  })

  it("reads a completed video's address and its length in seconds", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse({
        data: {
          id: "vid-1",
          status: "completed",
          video_url: "https://cdn.heygen.com/vid-1.mp4",
          duration: 11.5344,
          thumbnail_url: "https://cdn.heygen.com/vid-1.jpg",
          created_at: 1761998000,
          completed_at: 1761998090,
        },
      }),
    )

    await expect(getVideoStatus("vid-1")).resolves.toEqual({
      status: "completed",
      videoUrl: "https://cdn.heygen.com/vid-1.mp4",
      durationSec: 11.5344,
    })
  })

  it("passes pending and processing through, with nothing else", async () => {
    for (const status of ["pending", "processing"]) {
      fetchMock.mockResolvedValueOnce(
        makeResponse({ data: { id: "vid-1", status, video_url: null, duration: null } }),
      )
      await expect(getVideoStatus("vid-1")).resolves.toEqual({ status })
    }
  })

  it("explains a failure with failure_message, else failure_code", async () => {
    fetchMock
      .mockResolvedValueOnce(
        makeResponse({
          data: {
            id: "vid-1",
            status: "failed",
            failure_code: "rendering_failed",
            failure_message: "Avatar rendering timed out",
          },
        }),
      )
      .mockResolvedValueOnce(
        makeResponse({
          data: { id: "vid-1", status: "failed", failure_code: "rendering_failed", failure_message: null },
        }),
      )
      .mockResolvedValueOnce(makeResponse({ data: { id: "vid-1", status: "failed" } }))

    await expect(getVideoStatus("vid-1")).resolves.toEqual({ status: "failed", error: "Avatar rendering timed out" })
    await expect(getVideoStatus("vid-1")).resolves.toEqual({ status: "failed", error: "rendering_failed" })
    await expect(getVideoStatus("vid-1")).resolves.toEqual({ status: "failed" })
  })

  it("throws HeygenError on HeyGen's error answer, keeping its status and code", async () => {
    fetchMock.mockResolvedValueOnce(
      makeResponse({ error: { code: "video_not_found", message: "Video vid-x not found" } }, 404),
    )

    await expect(getVideoStatus("vid-x")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HeygenError &&
        err.status === 404 &&
        err.code === "video_not_found" &&
        err.message === "Video vid-x not found",
    )
  })

  it("throws HeygenError when HeyGen answers without a video", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse({}))

    await expect(getVideoStatus("vid-1")).rejects.toSatisfy(
      (err: unknown) => err instanceof HeygenError && err.message === "HeyGen returned no video status",
    )
  })

  it("is recorded under one label, never one per video id, and carries no billing key", async () => {
    const seen: EgressCall[] = []
    setEgressDecorator({ decorate: (c) => { seen.push(c); return null } })
    fetchMock.mockImplementation(() => Promise.resolve(makeResponse({ data: { id: "x", status: "processing" } })))

    await getVideoStatus("vid-a")
    await getVideoStatus("vid-b")

    expect(VIDEO_STATUS_OPERATION).toBe("heygen/v3/videos/{video_id}")
    expect(seen.map((c) => c.operation)).toEqual([VIDEO_STATUS_OPERATION, VIDEO_STATUS_OPERATION])
    expect(seen.every((c) => c.provider === "heygen" && c.modelKey === null)).toBe(true)
  })
})
