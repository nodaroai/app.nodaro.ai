// @vitest-environment node
// @test-watches frontend/src/ee/lib/freecut-ai/run/*.ts frontend/src/ee/lib/freecut-ai/run-ai-edit.ts frontend/src/ee/lib/freecut-ai/agent/run-quote.ts backend/src/ee/lib/editor-agent/run-parts.ts
/**
 * Every job request an Edit with AI run makes goes through its jobs
 * (`ctx.jobs.run`, `.start` or `.call`, `run/jobs.ts`): that is where an
 * agent's run names the request with its label (an unnamed job of an agent's
 * run would be neither bound to its quote nor capped) and hears of its job id.
 * This reads the run's code and fails a call of a job route's client function
 * made anywhere else. The only exception is the one helper that is itself
 * such a call (its callers are held).
 *
 * The label goes only on the routes of the server's part → route table (it
 * refuses a run's label anywhere else): the run's own list of them, and the
 * routes its job calls post to, are held equal to that table.
 */
import { describe, expect, it } from "vitest"
import fs from "node:fs"
import path from "node:path"
import ts from "typescript"

const ROOT = path.resolve(__dirname, "..")
const FILES = [path.join(ROOT, "run-ai-edit.ts"), ...fs.readdirSync(path.join(ROOT, "run")).filter((f) => f.endsWith(".ts")).map((f) => path.join(ROOT, "run", f))]

/** The client functions of the job routes an Edit with AI run calls, by the route each posts to (`lib/__tests__/api-job-headers.test.ts` holds each to it). */
const ROUTE_OF: Readonly<Record<string, string>> = {
  llmStructuredApi: "/v1/llm/structured",
  transcribeApi: "/v1/transcribe",
  podcastPack: "/v1/podcast-pack",
  editPlan: "/v1/edit-plan",
  sunoGenerateApi: "/v1/suno/generate",
  generateImage: "/v1/generate-image",
  trimVideoApi: "/v1/trim-video",
  videoToVideo: "/v1/video-to-video",
  speakerFrames: "/v1/speaker-frames",
  cameraSwitch: "/v1/camera-switch",
}
/** …and the run's own helper around one of them. */
const JOB_CALLS: ReadonlySet<string> = new Set([...Object.keys(ROUTE_OF), "startPictureJob"])
/** Helpers that are themselves a job call, by file: their callers are held instead. */
const HELPERS: ReadonlyArray<readonly [string, string]> = [["run/broll.ts", "startPictureJob"]]

/** Whether `node` is inside a function passed as the first argument to `<…>jobs.run|start|call(…)`. */
function throughJobs(node: ts.Node): boolean {
  for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) {
    if (!(ts.isArrowFunction(cur) || ts.isFunctionExpression(cur))) continue
    const call: ts.Node | undefined = cur.parent
    if (call && ts.isCallExpression(call) && call.arguments[0] === cur && ts.isPropertyAccessExpression(call.expression)) {
      const method = call.expression.name.text
      const owner = call.expression.expression
      const jobs = ts.isIdentifier(owner) ? owner.text : ts.isPropertyAccessExpression(owner) ? owner.name.text : ""
      if (jobs === "jobs" && (method === "run" || method === "start" || method === "call")) return true
    }
  }
  return false
}

function helperName(node: ts.Node): string | null {
  for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) {
    if (ts.isVariableDeclaration(cur) && ts.isIdentifier(cur.name)) return cur.name.text
    if (ts.isFunctionDeclaration(cur) && cur.name) return cur.name.text
  }
  return null
}

describe("an Edit with AI run's job requests", () => {
  it("all go through the run's jobs, where an agent's run names them", () => {
    const strays: string[] = []
    let seen = 0
    for (const file of FILES) {
      const rel = path.relative(ROOT, file).split(path.sep).join("/")
      const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && JOB_CALLS.has(node.expression.text)) {
          seen += 1
          const helper = helperName(node)
          const allowed = HELPERS.some(([f, name]) => f === rel && name === helper)
          if (!allowed && !throughJobs(node)) strays.push(`${rel}: ${node.expression.text} (line ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1})`)
        }
        node.forEachChild(visit)
      }
      visit(source)
    }
    expect(seen).toBeGreaterThan(8)
    expect(strays).toEqual([])
  })
})

describe("the routes an agent's run names its job requests on", () => {
  const table = (): Set<string> => {
    const source = fs.readFileSync(path.resolve(__dirname, "../../../../../../backend/src/ee/lib/editor-agent/run-parts.ts"), "utf8")
    const block = /export const RUN_PART_ROUTES[^{]*\{([\s\S]*?)\n\}/.exec(source)?.[1] ?? ""
    return new Set([...block.matchAll(/"(\/v1\/[^"]+)"\s*:/g)].map((m) => m[1]!))
  }
  /** The run's own list (`run/jobs.ts`), read as written: this file runs without the browser the client needs. */
  const ours = (): Set<string> => {
    const source = fs.readFileSync(path.join(ROOT, "run", "jobs.ts"), "utf8")
    const block = /export const RUN_PART_ROUTES[^[]*\[([\s\S]*?)\]\)/.exec(source)?.[1] ?? ""
    return new Set([...block.matchAll(/"(\/v1\/[^"]+)"/g)].map((m) => m[1]!))
  }

  it("are the server's part to route table, exactly", () => {
    expect(table().size).toBeGreaterThan(5)
    expect(ours()).toEqual(table())
  })

  it("each quoted part is started on exactly the routes the server's table gives it", () => {
    const server = fs.readFileSync(path.resolve(__dirname, "../../../../../../backend/src/ee/lib/editor-agent/run-parts.ts"), "utf8")
    const block = /export const RUN_PART_ROUTES[^{]*\{([\s\S]*?)\n\}/.exec(server)?.[1] ?? ""
    const serverPairs = new Set<string>()
    for (const m of block.matchAll(/"(\/v1\/[^"]+)"\s*:\s*\[([^\]]*)\]/g)) for (const part of m[2]!.matchAll(/"([a-z]+)"/g)) serverPairs.add(`${part[1]} ${m[1]}`)
    const panel = fs.readFileSync(path.join(ROOT, "agent", "run-quote.ts"), "utf8")
    const ours = /export const QUOTE_PART_ROUTES[^{]*\{([\s\S]*?)\n\}/.exec(panel)?.[1] ?? ""
    const panelPairs = new Set<string>()
    for (const m of ours.matchAll(/(\w+):\s*\[([^\]]*)\]/g)) for (const route of m[2]!.matchAll(/"(\/v1\/[^"]+)"/g)) panelPairs.add(`${m[1]} ${route[1]}`)
    expect(serverPairs.size).toBeGreaterThan(8)
    expect(panelPairs).toEqual(serverPairs)
  })

  it("are where the run's job calls post", () => {
    expect(new Set(Object.values(ROUTE_OF))).toEqual(ours())
  })
})
