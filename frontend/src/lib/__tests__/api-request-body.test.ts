import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// ---------------------------------------------------------------------------
// Mock: Supabase client
// ---------------------------------------------------------------------------

const mockGetSession = vi.fn()

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: { getSession: mockGetSession },
  }),
}))

import {
  addWorkflowCollaborator,
  saveVideoRemakeDefaults,
  setWorkflowVisibility,
  updateWorkflowCollaborator,
  type VideoRemakeDefaults,
} from "../api"

/**
 * `apiRequest` encodes the body it is given. A caller that encodes it first
 * sends the route a JSON string, and the route's schema refuses it as
 * "expected object, received string": the Run defaults save and the three
 * workflow-sharing writes shipped that way. Each is held here to the body its
 * route reads; the helper's `body` type refuses an encoded string for every
 * other caller.
 */

function fetchReturning(data: unknown) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve(data),
    text: () => Promise.resolve(JSON.stringify(data)),
  })
}

/** The one request sent: its address, its method, and the body as the route's JSON parser hands it over. */
function requestSent(mock: ReturnType<typeof fetchReturning>): { url: string; method: string | undefined; body: unknown } {
  expect(mock).toHaveBeenCalledTimes(1)
  const [url, init] = mock.mock.calls[0] as [string, RequestInit]
  return { url, method: init.method, body: JSON.parse(init.body as string) }
}

beforeEach(() => {
  mockGetSession.mockResolvedValue({ data: { session: { access_token: "tok" } } })
})

afterEach(() => {
  vi.unstubAllGlobals()
  mockGetSession.mockReset()
})

describe("a request body is encoded once", () => {
  it("the Run defaults save sends the defaults as an object", async () => {
    const fetchMock = fetchReturning({ data: { defaults: {}, engines: [], resolutions: {}, quality: {} } })
    vi.stubGlobal("fetch", fetchMock)
    const defaults: VideoRemakeDefaults = {
      "nodaro-prism": { style: "precise", resolution: "720p" },
      "nodaro-pulse": { style: "precise", quality: "full" },
    }

    await saveVideoRemakeDefaults(defaults)

    const sent = requestSent(fetchMock)
    expect(sent.url).toContain("/v1/admin/video-remake/defaults")
    expect(sent.method).toBe("PUT")
    expect(sent.body).toEqual({ defaults })
  })

  it("sharing a workflow with a person sends the person and the role as an object", async () => {
    const fetchMock = fetchReturning({ data: {} })
    vi.stubGlobal("fetch", fetchMock)

    await addWorkflowCollaborator("wf-1", { email: "person@example.com" }, "editor")

    const sent = requestSent(fetchMock)
    expect(sent.url).toContain("/v1/workflows/wf-1/collaborators")
    expect(sent.method).toBe("POST")
    expect(sent.body).toEqual({ email: "person@example.com", role: "editor" })
  })

  it("changing a person's role on a workflow sends the role as an object", async () => {
    const fetchMock = fetchReturning({ data: {} })
    vi.stubGlobal("fetch", fetchMock)

    await updateWorkflowCollaborator("wf-1", "user-1", "viewer")

    const sent = requestSent(fetchMock)
    expect(sent.url).toContain("/v1/workflows/wf-1/collaborators/user-1")
    expect(sent.method).toBe("PATCH")
    expect(sent.body).toEqual({ role: "viewer" })
  })

  it("changing who in the workspace can reach a workflow sends the choice as an object", async () => {
    const fetchMock = fetchReturning({ data: {} })
    vi.stubGlobal("fetch", fetchMock)

    await setWorkflowVisibility("wf-1", "workspace")

    const sent = requestSent(fetchMock)
    expect(sent.url).toContain("/v1/workflows/wf-1")
    expect(sent.method).toBe("PATCH")
    expect(sent.body).toEqual({ visibility: "workspace" })
  })
})
