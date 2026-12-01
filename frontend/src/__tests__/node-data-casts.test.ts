// @test-watches frontend/src/**/*.{ts,tsx}
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * A node's data is read through its type, never cast to one.
 *
 * `node.data` is tied to `node.type` (NodeDataByType, types/nodes.ts), so
 * `node.type === "loop"`, `switch (node.type)` or `isNodeOf(node, "loop")`
 * (lib/workflow-node.ts) hands back the loop's data. `node.data as LoopNodeData`
 * compiles whatever the node is, and keeps compiling after the type and its
 * data drift apart; narrowing fails the typecheck instead.
 *
 * This counts every `.data as <Name>Data…` cast in the source, tests included
 * (`.data as Readonly<…Data>`, `.data as …DataType` and `.data as …Data |
 * undefined` too). KNOWN is
 * the burn-down: the casts that predate the rule, by file, each with why it is
 * still a cast. It only shrinks. A file not on it, or more casts than it lists,
 * fails; a file that has fewer fails too, so its entry is lowered or removed.
 */

const KNOWN: Readonly<Record<string, { readonly count: number; readonly why: string }>> = {
  "src/components/editor/workflow-editor/ai-writer-handlers.ts": {
    count: 2,
    why: "a writer node may be the retired `ai-writer` type, which saved workflows still carry and which has no row in NodeDataByType",
  },
  "src/components/editor/workflow-editor/node-input-resolver.ts": {
    count: 1,
    why: "resolveLoopColumnValues takes a loose `{ id, data: Record }` its callers copy out of the node; typing it means retyping them",
  },
  "src/components/editor/workflow-editor/types.ts": {
    count: 2,
    why: "estimateNodeCredits takes a loose `{ type?, data?: Record }` (saved and agent graphs), not a typed node",
  },
  "src/components/editor/workflow-editor/execute-node.ts": {
    count: 154,
    why: "the in-browser run's dispatch, narrowed in a PR of its own (node data types PR 6b)",
  },
  "src/components/nodes/scene-node.tsx": {
    count: 1,
    why: "React Flow's NodeProps data, and the scene row is two shapes: Expand Storyboard still makes the legacy one, which this node draws as the new one; no field tells them apart, so a guard would change what a legacy scene shows",
  },
}

const CAST = /\.data\s+as\s+(?:Readonly<\s*)?[A-Z]\w*Data\w*\b/g

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) sourceFiles(path, out)
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(path)
  }
  return out
}

describe("node data casts", () => {
  it("no NEW `.data as XData` cast; the known ones only shrink", () => {
    const root = process.cwd()
    const self = relative(root, new URL(import.meta.url).pathname).replaceAll("\\", "/")
    const counts = new Map<string, number>()
    const where: string[] = []
    for (const path of sourceFiles(join(root, "src"))) {
      const rel = relative(root, path).replaceAll("\\", "/")
      if (rel === self) continue
      const lines = readFileSync(path, "utf8").split("\n")
      lines.forEach((line, i) => {
        const found = line.match(CAST)?.length ?? 0
        if (!found) return
        counts.set(rel, (counts.get(rel) ?? 0) + found)
        where.push(`${rel}:${i + 1}  ${line.trim()}`)
      })
    }

    const unexpected = [...counts]
      .filter(([file, n]) => n > (KNOWN[file]?.count ?? 0))
      .map(([file, n]) => `${file}: ${n} (allowed ${KNOWN[file]?.count ?? 0})`)
    expect(
      unexpected,
      `New node data casts: narrow by the node's type (node.type === "x", switch (node.type), isNodeOf) instead:\n${where.join("\n")}`,
    ).toEqual([])

    const paidDown = Object.keys(KNOWN).filter((file) => (counts.get(file) ?? 0) < KNOWN[file]!.count)
    expect(paidDown, "These files now carry fewer casts than KNOWN lists: lower or remove their entries").toEqual([])
  })
})
