// @test-watches backend/src/**/*.ts
/**
 * Every write that puts a job back on the `pre-task` sentinel, or clears its
 * task id, also stamps `provider_call_started_at` (decided 2026-12-09).
 *
 * The stamp is how a worker shows it is alive: the dead-send rule
 * (`dead-send.ts`) fails and refunds a sent job on the `pre-task` sentinel
 * with no task id and a stale stamp, and the reconcile sweep fails one too. A
 * writer that resets a live row to that shape but keeps an old stamp makes a
 * running job look dead until its next beat. Source-scanned, so a new writer
 * cannot reintroduce it.
 */
import { describe, expect, it } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join, relative, sep } from "node:path"

const SRC = join(__dirname, "..", "..", "..")

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules") continue
      sourceFiles(p, out)
    } else if (p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.endsWith(".d.ts")) {
      out.push(p)
    }
  }
  return out
}

/** The object literal each `.update({…})` call writes, comments removed. */
function updateLiterals(code: string): string[] {
  const out: string[] = []
  const re = /\.update\(\s*\{/g
  for (let m = re.exec(code); m; m = re.exec(code)) {
    let depth = 0
    let i = m.index + m[0].length - 1
    const start = i
    for (; i < code.length; i++) {
      if (code[i] === "{") depth++
      else if (code[i] === "}" && --depth === 0) break
    }
    out.push(code.slice(start, i + 1))
  }
  return out
}

const RESETS = /provider_kind:\s*["']pre-task["']|provider_task_id:\s*null/
const STAMPS = /provider_call_started_at\s*:/

const writes = sourceFiles(SRC).flatMap((f) => {
  const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
  return updateLiterals(code).filter((lit) => RESETS.test(lit)).map((lit) => ({ file: relative(SRC, f).split(sep).join("/"), lit }))
})

describe("a job reset to the pre-task sentinel is stamped", () => {
  it("finds the writers (the scan reads what it should)", () => {
    expect(writes.map((w) => w.file)).toEqual(expect.arrayContaining(["lib/alternate-route.ts", "lib/image-route.ts"]))
  })

  it("every write that sets the pre-task kind or clears the task id also stamps the call start", () => {
    const unstamped = writes.filter((w) => !STAMPS.test(w.lit)).map((w) => `${w.file}: ${w.lit.replace(/\s+/g, " ").slice(0, 120)}`)
    expect(unstamped).toEqual([])
  })
})
