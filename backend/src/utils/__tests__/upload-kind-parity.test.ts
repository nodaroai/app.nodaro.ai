// @test-watches packages/client/src/upload-kinds.ts
/**
 * The SDK reads a file's kind before it sends it (`uploads.upload` and
 * `uploads.uploadLarge` refuse a file over its kind's limit from
 * `GET /v1/uploads/limits`), so it must read the kind exactly as
 * `POST /v1/upload` does: `resolveUploadMime` then `detectCategory`, limited
 * to the kinds the limits route lists. The SDK keeps copies of the three
 * tables that reading uses, for a server that does not send its own
 * (`typeResolution` on the limits route); they are held equal here, and the
 * readings (with the copy, and with the tables the route sends) are compared
 * with the server's over every type and extension it knows.
 */
import { describe, expect, it } from "vitest"
import {
  EXTENSION_MIME,
  MIME_ALIASES,
  UNINFORMATIVE_MIME_TYPES,
  detectCategory,
  resolveUploadMime,
  uploadTypesOf,
  type FileCategory,
} from "../file-validation.js"
import { ADVERTISED_UPLOAD_KINDS } from "../../lib/upload-limits.js"
import { uploadLimits } from "../../routes/upload-limits.js"
import {
  UPLOAD_EXTENSION_TYPES,
  UPLOAD_MIME_ALIASES,
  UPLOAD_UNINFORMATIVE_TYPES,
  uploadKindOf,
} from "../../../../packages/client/src/upload-kinds.js"

const ALL_CATEGORIES: readonly FileCategory[] = ["image", "video", "audio", "data", "document"]

/** The limits route's `direct` kinds with their types, as the SDK receives them. */
const advertised = Object.fromEntries(ADVERTISED_UPLOAD_KINDS.map((kind) => [kind, { mimeTypes: [...uploadTypesOf(kind)] }]))

/** The tables `GET /v1/uploads/limits` sends (`typeResolution`). */
const SENT_TABLES = uploadLimits(null).data.typeResolution

/** The server's kind for a file, or undefined when the limits route does not list it. */
function serverKind(type: string, name: string | undefined): string | undefined {
  const category = detectCategory(resolveUploadMime(type, name))
  return category !== null && (ADVERTISED_UPLOAD_KINDS as readonly string[]).includes(category) ? category : undefined
}

describe("the SDK's copy of how the server reads a file's kind", () => {
  it("has the server's tables", () => {
    expect(UPLOAD_EXTENSION_TYPES).toEqual(EXTENSION_MIME)
    expect(UPLOAD_MIME_ALIASES).toEqual(MIME_ALIASES)
    expect([...UPLOAD_UNINFORMATIVE_TYPES].sort()).toEqual([...UNINFORMATIVE_MIME_TYPES].sort())
  })

  it("reads the same kind as the server for every type and extension it knows", () => {
    const base = new Set<string>([
      ...ALL_CATEGORIES.flatMap((c) => uploadTypesOf(c)),
      ...Object.keys(MIME_ALIASES),
      ...UNINFORMATIVE_MIME_TYPES,
      "text/plain",
      "video/x-unknown",
    ])
    const types = [...base].flatMap((t) => [t, t.toUpperCase(), `${t}; codecs=x`])
    const names = [
      undefined,
      "noext",
      "trailing.",
      ...Object.keys(EXTENSION_MIME).flatMap((ext) => [`file.${ext}`, `FILE.${ext.toUpperCase()}`]),
      "file.txt",
    ]
    const differ: string[] = []
    for (const type of types) {
      for (const name of names) {
        const server = serverKind(type, name)
        // With its own copy (a server that does not send its tables), and with the tables the limits route sends.
        const own = uploadKindOf(type, name, advertised)?.kind
        const sent = uploadKindOf(type, name, advertised, SENT_TABLES)
        if (own !== server) differ.push(`${JSON.stringify(type)} ${String(name)}: sdk ${String(own)}, server ${String(server)}`)
        if (sent?.kind !== server) differ.push(`${JSON.stringify(type)} ${String(name)}: sdk with sent tables ${String(sent?.kind)}, server ${String(server)}`)
        if (sent && !sent.certain) differ.push(`${JSON.stringify(type)} ${String(name)}: not certain with the server's tables`)
      }
    }
    expect(differ).toEqual([])
  })
})
