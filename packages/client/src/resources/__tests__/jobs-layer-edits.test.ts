import { describe, expect, it, vi } from "vitest"
import { createClient, StaticTokenAuth } from "../../index.js"
import type { LayerEdit } from "../../entries/jobs.js"

function mockOk<T>(body: T, status = 200) {
  return Promise.resolve({ ok: true, status, json: async () => body } as unknown as Response)
}
function make(fetchMock: ReturnType<typeof vi.fn>) {
  return createClient({
    baseUrl: "https://api.example.com",
    auth: new StaticTokenAuth("t"),
    fetch: fetchMock as unknown as typeof fetch,
  })
}

const EDIT: LayerEdit = {
  id: "edit-1",
  jobId: "job-1",
  name: "No sky",
  background: { split: "job-1" },
  backgroundHidden: false,
  layers: [{ split: "job-1", key: 2, visible: true, box: { x1: 0, y1: 0, x2: 500, y2: 500 }, rotation: 15 }, { split: "job-2", key: 1, visible: false, missing: true }],
  createdAt: "2026-12-30T10:00:00Z",
  updatedAt: "2026-12-30T10:00:00Z",
}

describe("jobs: the saved edits of a split", () => {
  it("listLayerEdits GETs /v1/jobs/:id/layer-edits", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: [EDIT] }))
    const out = await make(fetchMock).jobs.listLayerEdits("job-1")
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/jobs/job-1/layer-edits")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("GET")
    expect(out.data[0]!.layers[1]!.missing).toBe(true)
  })

  it("createLayerEdit POSTs the edit as given", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: EDIT }, 201))
    const params = { name: "No sky", backgroundHidden: true, background: { split: "job-2" }, layers: [{ split: "job-1", key: 2, rotation: 15 }] }
    const out = await make(fetchMock).jobs.createLayerEdit("job-1", params)
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/jobs/job-1/layer-edits")
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual(params)
    expect(out.data.id).toBe("edit-1")
  })

  it("updateLayerEdit PATCHes only the fields sent", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: { ...EDIT, name: "Night" } }))
    const out = await make(fetchMock).jobs.updateLayerEdit("job-1", "edit-1", { name: "Night" })
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/jobs/job-1/layer-edits/edit-1")
    expect(init.method).toBe("PATCH")
    expect(JSON.parse(init.body)).toEqual({ name: "Night" })
    expect(out.data.name).toBe("Night")
  })

  it("deleteLayerEdit DELETEs the edit, and both ids are encoded in the path", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: { id: "c/d", deleted: true } }))
    const out = await make(fetchMock).jobs.deleteLayerEdit("a/b", "c/d")
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/jobs/a%2Fb/layer-edits/c%2Fd")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("DELETE")
    expect(out.data.deleted).toBe(true)
  })
})

describe("jobs.updateLayerEdit: another change landed first", () => {
  it("throws the server's 409 conflict, by status and code", async () => {
    const fetchMock = vi.fn().mockReturnValue(
      Promise.resolve({
        ok: false,
        status: 409,
        headers: new Headers(),
        json: async () => ({ error: { code: "conflict", message: "Another change to this edit landed first. Read the edit and try again." } }),
        text: async () => JSON.stringify({ error: { code: "conflict", message: "Another change to this edit landed first. Read the edit and try again." } }),
      } as unknown as Response),
    )
    await expect(make(fetchMock).jobs.updateLayerEdit("job-1", "edit-1", { backgroundHidden: true })).rejects.toMatchObject({ status: 409, code: "conflict" })
  })
})

describe("media.mergeLayers()", () => {
  it("POSTs /v1/merge-layers with the body verbatim, the edit included, and returns { jobId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "job-9" }))
    const body = {
      imageUrl: "https://x/base.png",
      layerData: [{ url: "https://x/1.png", zIndex: 1 }, { url: "https://x/2.png", zIndex: 2 }],
      edit: { backgroundHidden: true, layers: [{ key: 2, rotation: -30 }, { key: 1, box: { x1: 0, y1: 0, x2: 500, y2: 500 }, visible: false }] },
    }
    const out = await make(fetchMock).media.mergeLayers(body, { idempotencyKey: "merge-key-1" })
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string; headers: Record<string, string> }
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/merge-layers")
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual(body)
    expect(init.headers["Idempotency-Key"]).toBe("merge-key-1")
    expect(out).toEqual({ jobId: "job-9" })
  })
})
