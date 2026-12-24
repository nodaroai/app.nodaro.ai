import { describe, it, expect } from "vitest"
import { buildUploadWidget } from "../upload.js"
import { getSizeLimit, tokenUploadAccept } from "../../../../utils/file-validation.js"

describe("upload widget template (per-kind)", () => {
  const kinds = ["image", "audio", "video"] as const

  for (const kind of kinds) {
    describe(kind, () => {
      const html = buildUploadWidget(kind)

      it(`offers exactly the ${kind} types the upload takes and shows the file picker shell`, () => {
        expect(html).toContain('id="file"')
        expect(html).toContain('id="drop"')
        expect(html).toContain(`accept="${tokenUploadAccept(kind)}"`)
        // Never a wildcard: `image/*` would offer an SVG, which the upload refuses.
        expect(html).not.toContain(`accept="${kind}/*"`)
        expect(html).not.toContain("svg+xml")
        // multi-file is now standard across all kinds
        expect(html).toContain("multiple")
      })

      it("does NOT use capture attribute (forces camera-only on Android)", () => {
        // capture="environment" was removed — Android Chrome and the
        // Claude Android app's WebView interpret it as "open camera
        // directly", skipping the gallery picker. Without it, mobile
        // users get the standard picker with both options.
        expect(html).not.toContain("capture=")
      })

      it("listens for mcp-tool-result and reads BOTH uploads array AND legacy single-file shape", () => {
        expect(html).toContain("mcp-tool-result")
        // multi-file shape (preferred)
        expect(html).toContain("uploads")
        // single-file fallback (back-compat with cached structuredContent)
        expect(html).toContain("upload_url")
        expect(html).toContain("public_url")
      })

      it("announces results via NodaroMCP.pushUserMessage", () => {
        expect(html).toContain("NodaroMCP.pushUserMessage")
      })

      it("announces each file's Media id: the upload's answer `asset_id`, else the slot's", () => {
        // The upload's answer (lib/mcp/widgets/upload-client.ts reads `asset_id` from it), else the slot's own.
        expect(html).toContain("body.asset_id")
        expect(html).toContain("r.assetId || j.slot.asset_id")
        expect(html).toContain("u.asset_id")
        expect(html).toContain("(Media id ")
        // The runtime scripts still parse.
        for (const block of html.match(/<script>([\s\S]*?)<\/script>/g) ?? []) {
          expect(() => new Function(block.replace(/^<script>|<\/script>$/g, ""))).not.toThrow()
        }
      })

      it("does NOT use innerHTML in the runtime script (DOM-construction safety)", () => {
        const scriptBlocks = html.match(/<script>[\s\S]*?<\/script>/g) ?? []
        for (const block of scriptBlocks) {
          expect(block).not.toMatch(/\.(inner|outer)HTML\s*=|\binsertAdjacentHTML\b|\bdocument\.write\b/)
        }
      })
    })
  }

  it("varies the picker types per kind (no cross-contamination)", () => {
    expect(buildUploadWidget("image")).toContain('accept="image/png,')
    expect(buildUploadWidget("image")).not.toContain("audio/mpeg")
    expect(buildUploadWidget("audio")).toContain('accept="audio/mpeg,')
    expect(buildUploadWidget("audio")).not.toContain("image/png")
    expect(buildUploadWidget("video")).toContain('accept="video/mp4,')
    expect(buildUploadWidget("video")).toContain(".mkv")
    expect(buildUploadWidget("video")).not.toContain("audio/mpeg")
  })

  it("states and checks the web upload's limit for each kind before sending", () => {
    const shown = { image: "25 MB", audio: "50 MB", video: "500 MB" } as const
    for (const kind of ["image", "audio", "video"] as const) {
      const html = buildUploadWidget(kind)
      expect(html).toContain(`up to ${shown[kind]} each`)
      expect(html).toContain(`var MAX_BYTES = ${getSizeLimit(kind)};`)
      // The size the server's limits allow (MAX_BYTES while they are not known), before a byte is sent.
      expect(html).toContain("routeOf(picked[i], KIND, LIMITS, MAX_BYTES)")
    }
  })

  it("checks a picked file's type as the upload resolves it: aliases and a bare extension pass, an SVG does not", () => {
    /** The widget's own `RULES` and `typeAccepted`, run on their own. */
    const typeAccepted = (kind: "image" | "audio" | "video") => {
      const html = buildUploadWidget(kind)
      const rules = html.match(/var RULES = (.*);\n/)![1]!
      const fn = html.match(/function typeAccepted\(file\) \{[\s\S]*?\n    \}/)![0]
      return new Function(`var RULES = ${rules}; ${fn}; return typeAccepted;`)() as (f: { type: string; name: string }) => boolean
    }
    const audio = typeAccepted("audio")
    expect(audio({ type: "audio/vnd.dlna.adts", name: "x.aac" })).toBe(true) // Windows' type for a plain .aac
    expect(audio({ type: "audio/webm;codecs=opus", name: "x.weba" })).toBe(true)
    expect(audio({ type: "", name: "voice.m4a" })).toBe(true)
    expect(audio({ type: "video/mp4", name: "x.mp4" })).toBe(false)
    const image = typeAccepted("image")
    expect(image({ type: "image/jpg", name: "x.jpg" })).toBe(true)
    expect(image({ type: "image/svg+xml", name: "x.svg" })).toBe(false)
    expect(image({ type: "", name: "x.svg" })).toBe(false)
    expect(image({ type: "image/bmp", name: "x.bmp" })).toBe(false)
    const video = typeAccepted("video")
    expect(video({ type: "", name: "clip.mkv" })).toBe(true)
    expect(video({ type: "video/x-matroska", name: "clip.mkv" })).toBe(true)
    expect(video({ type: "video/avi", name: "clip.avi" })).toBe(true)
    expect(video({ type: "application/octet-stream", name: "clip" })).toBe(false)
  })
})
