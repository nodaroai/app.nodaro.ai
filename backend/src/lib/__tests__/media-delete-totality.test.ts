import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import ts from "typescript"

const root = join(dirname(fileURLToPath(import.meta.url)), "../..")
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "__tests__") return []
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : []
  })
}
describe("physical object deletion boundaries", () => {
  it("requires every new S3 delete site to account for retained image protection", () => {
    const counts: Record<string, number> = {}
    for (const path of files(root)) {
      const text = readFileSync(path, "utf8")
      // The AST predicate below matches these exact constructor names. Files
      // without either spelling cannot match; avoid parsing the entire backend
      // under coverage just to discover that. Keep scanning every source file.
      if (!/DeleteObjects?Command/.test(text)) continue
      const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
      const visit = (node: ts.Node) => {
        if (ts.isNewExpression(node) && /^(DeleteObjectCommand|DeleteObjectsCommand)$/.test(node.expression.getText(source))) {
          const file = relative(root, path)
          counts[file] = (counts[file] ?? 0) + 1
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
    expect(counts).toEqual({
      // Ordinary single/batch deletes reject the reserved namespace; so does a
      // restricted file's move to or from evidence (migration 583): its
      // ordinary side passes the same check, its other side is `evidence/…`.
      "lib/storage.ts": 3,
      // Only claimed tombstones can enter this exceptional delete lane.
      "lib/retained-images.ts": 1,
      "lib/retained-videos.ts": 1,
      // Independently configured private bucket; cannot be the public bucket.
      "services/scene3d-artifacts/object-store.ts": 1,
      // The video-editor projects' own private bucket; cannot be the public bucket.
      "ee/lib/editor-projects/bucket.ts": 1,
      // A blocked result's held files: content-check held keys alone (any other
      // key throws before anything is sent), never a retained snapshot's.
      "lib/held-objects.ts": 1,
    })
  })
})
