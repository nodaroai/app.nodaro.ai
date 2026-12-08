import { describe, it, expect, afterEach, vi } from "vitest"
import ts from "typescript"
import { readFileSync, readdirSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import {
  registerUploadPolicy,
  clearUploadPolicies,
  hasUploadPolicies,
  applyUploadPolicies,
  uploadKindFromMime,
  uploadBlockedBody,
  type UploadCheckInput,
} from "../upload-policy.js"

const INPUT: UploadCheckInput = {
  kind: "image",
  lane: "upload-image",
  mime: "image/png",
  sizeBytes: 12,
  userId: "u1",
  buffer: Buffer.from("not-a-real-png"),
}

afterEach(() => clearUploadPolicies())

describe("upload-policy seam — inert default, ordered, fail-closed", () => {
  it("no policy registered = allow (mainline byte-identical)", async () => {
    expect(hasUploadPolicies()).toBe(false)
    expect(await applyUploadPolicies(INPUT)).toEqual({ allow: true })
  })

  it("first deny wins, carries the reason and the denying policy id", async () => {
    const order: string[] = []
    registerUploadPolicy({ id: "a", check: () => (order.push("a"), { allow: true }) })
    registerUploadPolicy({ id: "b", check: () => (order.push("b"), { allow: false, reason: "nope" }) })
    registerUploadPolicy({ id: "c", check: () => (order.push("c"), { allow: true }) })
    const d = await applyUploadPolicies(INPUT)
    expect(d).toEqual({ allow: false, reason: "nope", policyId: "b" })
    expect(order).toEqual(["a", "b"]) // deny short-circuits — c never runs
  })

  it("a policy that THROWS denies, loudly (fail-closed: a registered gate wants a gate)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    registerUploadPolicy({ id: "boom", check: () => Promise.reject(new Error("moderation timeout")) })
    const d = await applyUploadPolicies(INPUT)
    expect(d.allow).toBe(false)
    expect(d.policyId).toBe("boom")
    expect(spy.mock.calls.some((c) => String(c[0]).includes("fail-closed"))).toBe(true)
    spy.mockRestore()
  })

  it("async allow flows through", async () => {
    registerUploadPolicy({ id: "ok", check: async () => ({ allow: true }) })
    expect((await applyUploadPolicies(INPUT)).allow).toBe(true)
  })

  it("kind mapping from mime", () => {
    expect(uploadKindFromMime("image/jpeg")).toBe("image")
    expect(uploadKindFromMime("video/mp4")).toBe("video")
    expect(uploadKindFromMime("audio/mpeg")).toBe("audio")
    expect(uploadKindFromMime("application/json")).toBe("json")
    expect(uploadKindFromMime("application/pdf")).toBe("other")
  })

  it("deny body: one uniform shape, user-safe fallback message", () => {
    expect(uploadBlockedBody({ allow: false, reason: "modesty" }).error).toEqual({
      code: "upload_blocked",
      message: "modesty",
    })
    expect(uploadBlockedBody({ allow: false }).error.message).toContain("not allowed")
  })
})

// Most files cannot contain this decoded literal. Escapes always take the full
// parser path, preserving AST semantics around regexes and template expressions.
function importsPresigner(text: string): boolean {
  if (!text.includes("s3-request-presigner") && !text.includes("\\")) return false
  const source = ts.createSourceFile("scan.ts", text, ts.ScriptTarget.Latest, false)
  let found = false
  const inspect = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) && node.text.includes("s3-request-presigner")) found = true
    if (!found) ts.forEachChild(node, inspect)
  }
  inspect(source)
  return found
}

/**
 * Totality half (mirrors prompt-policy-totality): every lane where upload
 * bytes flow through this backend must ask the seam before writing. The MCP
 * prepare/request upload verbs mint /v1/upload-proxy and /v1/upload-page
 * URLs (never raw presigned R2 PUTs — grep guard below), so policing these
 * three route files covers every ingestion path.
 */
describe("upload-policy totality — every byte-carrying lane polices", () => {
  const HERE = dirname(fileURLToPath(import.meta.url))
  const SRC = resolve(HERE, "..", "..")

  it("HTTP ingestion and retained capture call applyUploadPolicies", () => {
    for (const f of ["routes/upload.ts", "routes/upload-proxy.ts", "routes/upload-handoff.ts", "lib/retained-images.ts", "lib/retained-videos.ts", "lib/media-url-import.ts", "lib/site-capture-store.ts", "lib/outside-input-copy.ts", "lib/llm-file-link.ts", "ee/lib/editor-agent/frames-store.ts"]) {
      const src = readFileSync(resolve(SRC, f), "utf8")
      expect(src.includes("applyUploadPolicies("), `${f} never asks the upload policy`).toBe(true)
    }
    // /v1/upload has four endpoints — each polices (4 asks in upload.ts).
    const uploadSrc = readFileSync(resolve(SRC, "routes/upload.ts"), "utf8")
    expect(uploadSrc.split("applyUploadPolicies(").length - 1).toBeGreaterThanOrEqual(4)
  })

  it("the presigner scan preserves decoded literals, template expressions and comments", () => {
    expect(importsPresigner(String.raw`import { getSignedUrl } from "@aws-sdk/s3-request-\u0070resigner"`)).toBe(true)
    expect(importsPresigner('const loader = import(`@aws-sdk/s3-request-presigner`)')).toBe(true)
    expect(importsPresigner('const nested = `${import("@aws-sdk/s3-request-presigner")}`')).toBe(true)
    expect(importsPresigner('// @aws-sdk/s3-request-presigner\nconst other = "safe"')).toBe(false)
  })

  // A source-tree scan: 7 s on a slow CI runner, over the default 5 s budget —
  // it timed out on two unrelated PRs in the same minute (2026-09-22).
  it("public ingestion cannot mint presigned PUTs; private build output has one scoped quarantine lane", { timeout: 60_000 }, () => {
    // If someone imports @aws-sdk/s3-request-presigner, bytes could go
    // browser→R2 directly and bypass every policed lane — that lane must then
    // either be dropped again or grow its own policing point. The two private
    // scene adapters below are the only authorized signing entrypoints: one
    // that mints conditional PUTs for trusted build output, and one that can
    // only ever mint a bounded GET.
    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) {
          if (e.name !== "__tests__" && e.name !== "node_modules") walk(resolve(dir, e.name))
        } else if (e.name.endsWith(".ts")) {
          const file = resolve(dir, e.name)
          if (!importsPresigner(readFileSync(file, "utf8"))) continue
          // Trusted build outputs land in a separate private bucket. They have
          // no readable revision until receipt verification, and their signed
          // conditional PUT cannot replace an existing artifact. This is not
          // the browser/MCP ingestion lane protected by the checks above.
          if (file === resolve(SRC, "lib/private-plugins/scene3d-upload-grants.ts")) continue
          // The ONE read-capability minter: `signScene3DPrivateObjectGet`.
          // Every caller that needs a signed read of a private scene object —
          // the revision-authorized GLB input grant, and a delivery still bound
          // for an external provider that cannot send a bearer token — goes
          // through it instead of reaching for the presigner, which is what
          // keeps this allowlist at two files and the question "can anything
          // here mint an upload capability?" answerable by reading them.
          //
          // Allowlisted on a PROOF, not on trust: the function must build a GET
          // and the file must contain no command that can write bytes. A future
          // edit that teaches it PutObject fails HERE, before it can open an
          // unpoliced ingestion lane.
          if (file === resolve(SRC, "services/scene3d-artifacts/object-store.ts")) {
            const source = readFileSync(file, "utf8")
            expect(source).toContain("new GetObjectCommand(")
            expect(source).not.toMatch(/(?:PutObject|UploadPart|CreateMultipartUpload|CopyObject)Command/)
            // One signing call site in the file, so "GET-only" is a property of
            // the whole module rather than of the one call this test happened
            // to read.
            expect(source.match(/getSignedUrl\(/g) ?? []).toHaveLength(1)
            continue
          }
          // The large-upload lane (a browser's long video straight to storage
          // in parts). Its bytes never reach us, so no policy could read them:
          // allowed on the PROOF that the lane is closed while any policy is
          // registered — every function that signs a PUT, opens an upload or
          // finishes one asks `assertLargeUploadLaneOpen()` (which asks
          // `hasUploadPolicies()`) first, and the only other signature is a
          // GET. The behaviour is pinned in routes/__tests__/large-upload.test.ts.
          if (file === resolve(SRC, "lib/large-upload-storage.ts")) {
            const source = readFileSync(file, "utf8")
            expect(source).toMatch(/function assertLargeUploadLaneOpen\(\): void \{\s*if \(hasUploadPolicies\(\)\) throw/)
            for (const fn of ["createLargeUpload", "presignLargeUploadParts", "completeLargeUpload"]) {
              const body = source.slice(source.indexOf(`export async function ${fn}(`))
              const firstStatement = body.slice(body.indexOf("{") + 1).trimStart()
              expect(firstStatement.startsWith("assertLargeUploadLaneOpen()"), `${fn} must close with the lane`).toBe(true)
            }
            // Two signing sites: the part PUTs (inside presignLargeUploadParts) and one GET.
            expect(source.match(/getSignedUrl\(/g) ?? []).toHaveLength(2)
            expect(source.match(/new UploadPartCommand\(/g) ?? []).toHaveLength(1)
            expect(source).not.toMatch(/(?:PutObject|CopyObject)Command/)
            continue
          }
          offenders.push(file)
        }
      }
    }
    walk(SRC)
    expect(offenders, `presigner imported by: ${offenders.join(", ")}`).toEqual([])
  })
})

describe("upload-policy — the site-capture lane", () => {
  it("a policy sees the lane and can deny it", async () => {
    const seen: string[] = []
    registerUploadPolicy({ id: "lane-check", check: (i) => (seen.push(i.lane), { allow: i.lane !== "site-capture" }) })
    expect(await applyUploadPolicies({ ...INPUT, lane: "site-capture" })).toEqual({ allow: false, reason: undefined, policyId: "lane-check" })
    expect(seen).toEqual(["site-capture"])
  })
})

describe("upload-policy — the editor-frame lane", () => {
  it("a policy sees the lane and can deny it", async () => {
    const seen: string[] = []
    registerUploadPolicy({ id: "lane-check", check: (i) => (seen.push(i.lane), { allow: i.lane !== "editor-frame" }) })
    expect(await applyUploadPolicies({ ...INPUT, mime: "image/jpeg", lane: "editor-frame" })).toEqual({ allow: false, reason: undefined, policyId: "lane-check" })
    expect(seen).toEqual(["editor-frame"])
  })
})
