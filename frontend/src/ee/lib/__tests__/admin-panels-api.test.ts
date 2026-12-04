// @vitest-environment node
/**
 * The admin panels client: the list tolerates a server without the route
 * (404) and a non-admin (403), keeps only well-formed entries, and a panel's
 * view is read and posted on its own admin route only, with the auth headers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  getAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer jwt" })),
}))

vi.mock("@/lib/api", () => ({ getAuthHeaders: h.getAuthHeaders }))

import { PanelRequestError, getPanelView, isPanelRoute, listAdminPanels, postPanelView } from "../admin-panels-api"

const VIEW = { dir: "ltr", title: "A panel", blocks: [{ kind: "text", text: "Hello" }] }

let calls: { url: string; init?: RequestInit }[] = []

function responds(payload: unknown, status = 200, json = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => {
          if (!json) throw new SyntaxError("Unexpected token <")
          return payload
        },
      }
    }),
  )
}

beforeEach(() => {
  calls = []
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe("listAdminPanels", () => {
  it("reads the declared panels with the auth headers", async () => {
    responds({ data: [{ id: "first", title: { en: "First", he: "ראשון" }, route: "/v1/admin/first" }] })
    await expect(listAdminPanels()).resolves.toEqual([{ id: "first", title: { en: "First", he: "ראשון" }, route: "/v1/admin/first" }])
    expect(calls[0]?.url).toBe("/v1/admin/panels")
    expect(calls[0]?.init?.headers).toEqual({ Authorization: "Bearer jwt" })
  })

  it("is empty on a server without the route, and for a non-admin", async () => {
    for (const status of [404, 403]) {
      responds({ error: { code: "x" } }, status)
      await expect(listAdminPanels()).resolves.toEqual([])
    }
  })

  it("is empty when the answer holds no list", async () => {
    responds({ data: null })
    await expect(listAdminPanels()).resolves.toEqual([])
  })

  it("keeps only well-formed entries", async () => {
    responds({
      data: [
        { id: "kept", title: { en: "Kept" }, route: "/v1/admin/kept" },
        { id: "Bad Id", title: { en: "X" }, route: "/v1/admin/x" },
        { id: "no-title", route: "/v1/admin/x" },
        { id: "outside", title: { en: "X" }, route: "https://elsewhere.test/v1/admin/x" },
        { id: "query", title: { en: "X" }, route: "/v1/admin/x?y=1" },
        { id: "bad-he", title: { en: "X", he: 3 }, route: "/v1/admin/x" },
        "junk",
      ],
    })
    await expect(listAdminPanels()).resolves.toEqual([{ id: "kept", title: { en: "Kept" }, route: "/v1/admin/kept" }])
  })

  it("fails on any other error", async () => {
    responds({}, 500)
    await expect(listAdminPanels()).rejects.toThrow(/500/)
  })
})

describe("isPanelRoute", () => {
  it("accepts a plain admin path only", () => {
    expect(isPanelRoute("/v1/admin/a/b-c")).toBe(true)
    for (const route of ["/v1/other", "/v1/admin/", "//evil.test/v1/admin/x", "/v1/admin/../users", "/v1/admin//x", "/v1/admin/x?y", "/v1/admin/x#y", 3, null]) {
      expect(isPanelRoute(route)).toBe(false)
    }
  })
})

describe("getPanelView", () => {
  it("GETs the route with the language and the view", async () => {
    responds(VIEW)
    await expect(getPanelView("/v1/admin/first", { lang: "he", view: "second" })).resolves.toEqual(VIEW)
    expect(calls[0]?.url).toBe("/v1/admin/first?lang=he&view=second")
    expect(calls[0]?.init?.method).toBe("GET")
    expect(calls[0]?.init?.headers).toEqual({ Authorization: "Bearer jwt" })
  })

  it("leaves the view out when none is known yet", async () => {
    responds(VIEW)
    await getPanelView("/v1/admin/first", { lang: "en" })
    expect(calls[0]?.url).toBe("/v1/admin/first?lang=en")
  })

  it("accepts a view wrapped in a data envelope", async () => {
    responds({ data: VIEW })
    await expect(getPanelView("/v1/admin/first", { lang: "en" })).resolves.toEqual(VIEW)
  })

  it("refuses a route outside the admin API without calling it", async () => {
    responds(VIEW)
    await expect(getPanelView("https://elsewhere.test/x", { lang: "en" })).rejects.toBeInstanceOf(PanelRequestError)
    expect(calls).toEqual([])
  })

  it("fails with the server's message, or the status when there is none", async () => {
    responds({ error: { code: "bad", message: "Not allowed here" } }, 400)
    await expect(getPanelView("/v1/admin/first", { lang: "en" })).rejects.toThrow("Not allowed here")
    responds("<html>", 502, false)
    await expect(getPanelView("/v1/admin/first", { lang: "en" })).rejects.toThrow(/502/)
  })

  it("fails when the answer is not a view", async () => {
    responds({ title: "No blocks" })
    await expect(getPanelView("/v1/admin/first", { lang: "en" })).rejects.toBeInstanceOf(PanelRequestError)
  })
})

describe("postPanelView", () => {
  it("POSTs the body as JSON to the route", async () => {
    responds(VIEW)
    const body = { lang: "en" as const, view: "main", state: { a: 1 }, changed: "a" }
    await expect(postPanelView("/v1/admin/first", body)).resolves.toEqual(VIEW)
    expect(calls[0]?.url).toBe("/v1/admin/first")
    expect(calls[0]?.init?.method).toBe("POST")
    expect(calls[0]?.init?.headers).toEqual({ Authorization: "Bearer jwt", "Content-Type": "application/json" })
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(body)
  })
})
