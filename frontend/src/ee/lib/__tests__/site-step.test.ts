import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/runtime-config", () => ({ runtimeApiUrl: () => "https://api.example.test" }))

import { sendSiteStep } from "../site-step"

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const sent = () => {
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const [url, init] = fetchMock.mock.calls[0]!
  return { url, init, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Record<string, unknown> }
}

describe("sendSiteStep", () => {
  it("posts plain text with no cookie and keepalive when signed out", () => {
    sendSiteStep({ mark: "signin_shown", reason: "app-login-page" })
    const { url, init, headers, body } = sent()
    expect(url).toBe("https://api.example.test/v1/site/step")
    expect(init.method).toBe("POST")
    expect(init.credentials).toBe("omit")
    expect(init.keepalive).toBe(true)
    expect(headers).toEqual({ "Content-Type": "text/plain;charset=UTF-8" })
    expect(body).toEqual({ mark: "signin_shown", reason: "app-login-page" })
  })

  it("carries the session and no keepalive when given a token", () => {
    sendSiteStep({ mark: "pricing_open", signedIn: true }, "tok")
    const { init, headers, body } = sent()
    expect(headers).toEqual({ "Content-Type": "text/plain;charset=UTF-8", Authorization: "Bearer tok" })
    expect("keepalive" in init).toBe(false)
    expect(init.credentials).toBe("omit")
    expect(body).toEqual({ mark: "pricing_open", signedIn: true })
  })

  it("sends only the keys that are set, never a site", () => {
    sendSiteStep({ mark: "service_open", service: "create-video", reason: "", signedIn: false })
    const { body } = sent()
    expect(body).toEqual({ mark: "service_open", service: "create-video", signedIn: false })
    expect(body).not.toHaveProperty("site")
  })

  it("returns before the answer and never throws, whatever the network does", async () => {
    let settle: (r: Response) => void = () => undefined
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)))
    expect(sendSiteStep({ mark: "visit" })).toBeUndefined()
    settle(new Response(null, { status: 204 }))

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    expect(() => sendSiteStep({ mark: "visit" })).not.toThrow()

    fetchMock.mockImplementationOnce(() => {
      throw new TypeError("keepalive refused")
    })
    expect(() => sendSiteStep({ mark: "visit" })).not.toThrow()
    // Let a swallowed rejection surface, if it were not swallowed.
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
})
