// @test-watches backend/src/services/workflow-engine/** backend/src/workers/orchestrator-worker.ts
/**
 * Every call the engine makes to one of our own routes names the run it is made
 * for (`lib/step-of-run.ts`), so a run it makes there is counted as that run's
 * step. A call that makes no run, or none that is a result, is listed here with
 * why: a new call is one or the other.
 */
import { readdirSync, readFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { STEP_OF_RUN_HEADER } from "../../../lib/step-of-run.js"
import { syncLaneHeaders } from "../sync-lane-headers.js"
import type { OrchestratorContext } from "../types.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const ENGINE = join(HERE, "..")
const WORKER = join(HERE, "../../../workers/orchestrator-worker.ts")

/** File → why the calls in it name no run. */
const NAMES_NO_RUN: Readonly<Record<string, string>> = {
  "edit-plan-per-minute-loopback.ts": "asks for a price; no run is made",
  "house-models-served-loopback.ts": "asks which models are there; no run is made",
  "plugin-node-voices-loopback.ts": "asks for a list of voices; no run is made",
  "reference-sheet-stage-a.ts": "makes the panels on the way to a sheet: what they cost counts, and the sheet is the result",
}

function filesOf(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === "__tests__" ? [] : e.isDirectory() ? filesOf(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []))
}

const sources = [...filesOf(ENGINE), WORKER].map((path) => ({ file: basename(path), text: readFileSync(path, "utf8").replace(/\r\n/g, "\n") }))
const calling = sources.filter(({ file, text }) => file !== "loopback-fetch.ts" && /\bloopbackFetch\(/.test(text))

/** What stands between a bracket at a place and the one that closes it. */
function bracketed(text: string, open: number): string {
  const closes: Readonly<Record<string, string>> = { "(": ")", "{": "}" }
  const opening = text[open]!
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === opening) depth += 1
    if (text[i] === closes[opening]) depth -= 1
    if (depth === 0) return text.slice(open + 1, i)
  }
  return text.slice(open + 1)
}

/** Whether the headers of a call name its run: themselves, or through the constant they are made of, as it was last set before. */
function namesItsRun(text: string, at: number): boolean {
  const call = bracketed(text, text.indexOf("(", at))
  const found = /\bheaders\b\s*(:\s*)?/.exec(call)
  if (!found) return false
  const value = found[1] === undefined ? "headers" : call[found.index + found[0].length] === "{" ? bracketed(call, found.index + found[0].length) : call.slice(found.index + found[0].length).split(/[,\n}]/)[0]!
  if (/\[STEP_OF_RUN_HEADER\]: ctx\.executionId/.test(value) || /\bsyncLaneHeaders\(ctx\)/.test(value)) return true
  if (!/^headers$|\.\.\.headers\b/.test(value.trim())) return false
  return /^syncLaneHeaders\(ctx\)/.test([...text.slice(0, at).matchAll(/\bconst headers\b[^=\n]*= ?(.*)/g)].at(-1)?.[1] ?? "")
}

describe("the engine's calls to our own routes", () => {
  it("carry the run in the headers they share", () => {
    const ctx = { executionId: "00000000-0000-4000-8000-0000000000e1", userId: "u1", billingContext: { payer: "user", userId: "u1" } } as unknown as OrchestratorContext
    expect(syncLaneHeaders(ctx)[STEP_OF_RUN_HEADER]).toBe(ctx.executionId)
  })

  it("are all here: the shared headers, the run by itself, or a reason", () => {
    const calls = calling.flatMap(({ file, text }) => [...text.matchAll(/\bloopbackFetch\(/g)].map((m) => ({ file, named: namesItsRun(text, m.index) })))
    expect(calls.length).toBeGreaterThanOrEqual(9)
    expect(calls.filter((c) => !c.named && !(c.file in NAMES_NO_RUN)).map((c) => c.file)).toEqual([])
    expect(calls.filter((c) => c.named && c.file in NAMES_NO_RUN).map((c) => c.file)).toEqual([])
  })

  it("go through the one that retries, so none is missed here", () => {
    expect(sources.filter(({ text }) => /(?<![\w.])fetch\(\s*(`|"|')?http:\/\/localhost/.test(text)).map((s) => s.file)).toEqual([])
    expect(sources.filter(({ file, text }) => file !== "loopback-fetch.ts" && text.includes("http://localhost:") && !text.includes("loopbackFetch(")).map((s) => s.file)).toEqual([])
  })

  it("are judged by their own headers", () => {
    const judged = (text: string) => namesItsRun(text, text.lastIndexOf("loopbackFetch("))
    expect(judged("const headers = syncLaneHeaders(ctx)\nawait loopbackFetch(url, { method, headers })")).toBe(true)
    expect(judged("await loopbackFetch(url, { headers: { ...syncLaneHeaders(ctx), a: 1 } })")).toBe(true)
    expect(judged("await loopbackFetch(url, { headers: { a: 1, [STEP_OF_RUN_HEADER]: ctx.executionId } })")).toBe(true)
    expect(judged("const headers = syncLaneHeaders(ctx)\nloopbackFetch(url, { headers })\nawait loopbackFetch(other, { headers: { a: 1 } })")).toBe(false)
    expect(judged("function a() { const headers = syncLaneHeaders(ctx) }\nconst b = () => { const headers = { a: 1 }\nreturn loopbackFetch(url, { headers }) }")).toBe(false)
    expect(judged("await loopbackFetch(url, { method: 'POST' })")).toBe(false)
  })

  it("lists no call that is not there", () => {
    expect(Object.keys(NAMES_NO_RUN).filter((f) => !calling.some((c) => c.file === f))).toEqual([])
  })
})
