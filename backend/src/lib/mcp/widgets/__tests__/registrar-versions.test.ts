import { describe, it, expect } from "vitest"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WIDGET_URI, registerWidgetResources } from "../registrar.js"
import { mcpLaneAddresses } from "../../../mcp-lane-addresses.js"
import { config } from "../../../config.js"
import { largeUploadOrigin, largeUploadOriginNow } from "../../../large-upload-storage.js"

/**
 * A widget page that changed is published under a new URI version, since a host keeps the page it
 * fetched for a URI; the versions before it keep answering, with the current page, for a client
 * whose stored tool list still names them.
 */
type Read = (uri: URL) => Promise<{ contents: { text: string }[] }>

function registered(): Map<string, Read> {
  const pages = new Map<string, Read>()
  const server = { registerResource: (_name: string, uri: string, _meta: unknown, read: Read) => void pages.set(uri, read) }
  registerWidgetResources(server as unknown as McpServer, mcpLaneAddresses())
  return pages
}

describe("widget resource versions", () => {
  it("the current version is v6, and the job card it serves has the price-quote state", async () => {
    expect(WIDGET_URI.jobVideo).toBe("ui://nodaro/widget/v6/job-video")
    const page = await registered().get(WIDGET_URI.jobVideo)!(new URL(WIDGET_URI.jobVideo))
    expect(page.contents[0]!.text).toContain("quote-price")
  })

  it.each(["ui://nodaro/widget/job-video", "ui://nodaro/widget/v2/job-video", "ui://nodaro/widget/v3/job-video", "ui://nodaro/widget/v4/job-video", "ui://nodaro/widget/v5/job-video"])(
    "%s still answers, with the current page",
    async (uri) => {
      const pages = registered()
      const current = await pages.get(WIDGET_URI.jobVideo)!(new URL(WIDGET_URI.jobVideo))
      const old = await pages.get(uri)!(new URL(uri))
      expect(old.contents[0]!.text).toBe(current.contents[0]!.text)
    },
  )

  it("the upload widgets are at v8 (large files in parts), and v7, v6 and every older version still answer with the v8 page", async () => {
    const pages = registered()
    for (const kind of ["image", "audio", "video"] as const) {
      const current = `ui://nodaro/widget/v8/upload-${kind}`
      expect(Object.values(WIDGET_URI)).toContain(current)
      const page = await pages.get(current)!(new URL(current))
      expect(page.contents[0]!.text).toContain("var MAX_BYTES")
      expect(page.contents[0]!.text).toContain("window.NodaroLinkUpload")
      for (const old of [`ui://nodaro/widget/v7/upload-${kind}`, `ui://nodaro/widget/v6/upload-${kind}`, `ui://nodaro/widget/v5/upload-${kind}`, `ui://nodaro/widget/upload-${kind}`]) {
        expect((await pages.get(old)!(new URL(old))).contents[0]!.text).toBe(page.contents[0]!.text)
      }
    }
    // Every other widget stays at v6, with no v7 or v8 address.
    expect(pages.has("ui://nodaro/widget/v7/job-video")).toBe(false)
    expect(pages.has("ui://nodaro/widget/v8/job-video")).toBe(false)
  })
})


describe("the widgets' connect-src while large files go up in parts", () => {
  type Meta = { _meta: { ui: { csp: { connectDomains: string[] } } } }
  function policies(): Map<string, string[]> {
    const csp = new Map<string, string[]>()
    const server = { registerResource: (_name: string, uri: string, meta: Meta) => void csp.set(uri, meta._meta.ui.csp.connectDomains) }
    registerWidgetResources(server as unknown as McpServer, mcpLaneAddresses())
    return csp
  }

  it("names the parts' origin on the upload widgets' policy only, and on none while the setting is off", async () => {
    const saved = config.LARGE_UPLOAD_AUTO
    try {
      config.LARGE_UPLOAD_AUTO = "on"
      // The origin the parts are signed for, learned once (as the server does at its first upload-limits answer).
      await largeUploadOrigin()
      const parts = largeUploadOriginNow()
      expect(parts).toMatch(/^https?:\/\/[^/]+$/)
      const on = policies()
      for (const [uri, domains] of on) {
        if (/\/upload-(image|audio|video)$/.test(uri)) expect(domains, uri).toContain(parts)
        else expect(domains, uri).not.toContain(parts)
      }
      expect(on.get(WIDGET_URI.uploadVideo)).toHaveLength(2)
      expect(on.get(WIDGET_URI.jobVideo)).toHaveLength(1)

      config.LARGE_UPLOAD_AUTO = "off"
      for (const [uri, domains] of policies()) expect(domains, uri).toHaveLength(1)
    } finally {
      config.LARGE_UPLOAD_AUTO = saved
    }
  })
})
