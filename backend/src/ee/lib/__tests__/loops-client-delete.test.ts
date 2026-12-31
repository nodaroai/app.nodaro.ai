import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/config.js", () => ({ config: { LOOPS_API_KEY: "" } }))

import { deleteContact } from "../loops-client.js"
import { config } from "../../../lib/config.js"

const setKey = (key: string) => {
  ;(config as { LOOPS_API_KEY: string }).LOOPS_API_KEY = key
}

beforeEach(() => setKey("test-key"))
afterEach(() => vi.unstubAllGlobals())

describe("loops deleteContact", () => {
  it("does nothing without a key", async () => {
    setKey("")
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    expect(await deleteContact({ email: "a@b.com" })).toEqual({ ok: false, error: "loops_not_configured" })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("POSTs the email or the user id to /contacts/delete", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "" })
    vi.stubGlobal("fetch", fetchMock)
    expect((await deleteContact({ email: "a@b.com" })).ok).toBe(true)
    expect((await deleteContact({ userId: "u-1" })).ok).toBe(true)
    const [url, opts] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }]
    expect(url).toMatch(/\/contacts\/delete$/)
    expect(opts.method).toBe("POST")
    expect(opts.headers.Authorization).toBe("Bearer test-key")
    expect(JSON.parse(opts.body as string)).toEqual({ email: "a@b.com" })
    expect(JSON.parse((fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string)).toEqual({ userId: "u-1" })
  })

  it("counts a contact Loops does not have as gone", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404, text: async () => "not found" }))
    expect(await deleteContact({ email: "a@b.com" })).toMatchObject({ ok: true, absent: true })
  })

  it("reports a refusal or an outage as not done, never throws", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => "oops" }))
    expect(await deleteContact({ email: "a@b.com" })).toMatchObject({ ok: false, status: 500, error: "oops" })
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")))
    expect(await deleteContact({ email: "a@b.com" })).toMatchObject({ ok: false, error: "timeout" })
  })
})
