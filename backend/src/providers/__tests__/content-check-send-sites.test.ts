// @test-watches backend/src/**/*.ts
/**
 * Every request to fal and Replicate goes out through its client, where the
 * content check runs (lib/content-check-send.ts): `runFalRequest` for fal, and
 * `createReplicatePrediction` / `runReplicateModel` / `createReplicateTraining`
 * for Replicate. Each takes the send's declaration (the fields to check, or
 * `exempt` with the reason) as a required argument, so the compiler holds
 * every call to say it. This guard holds the other half: nothing outside the
 * two clients reaches either SDK's create directly (a create, a run, a stream
 * or a raw request of the SDK), nothing else builds its own SDK client or
 * loads either SDK, and nothing else names either supplier's API address but
 * the listed readers, which send nothing to be made. A new direct send fails
 * here until it moves onto the client.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

const CLIENTS = new Set(["providers/replicate/client.ts", "providers/fal/client.ts"])

/** A direct SDK create, a client of one's own, or a value import of either SDK. */
const DIRECT_SEND: ReadonlyArray<readonly [RegExp, string]> = [
  [/\.predictions\.create\(/, "a Replicate prediction created directly"],
  [/\.trainings\.create\(/, "a Replicate training created directly"],
  [/\breplicate\.run\(/, "a Replicate model run directly"],
  [/\breplicate\.(?:stream|request)\(/, "a Replicate request sent directly (a stream or a raw request of the SDK)"],
  [/\bnew Replicate\(/, "a Replicate client of its own"],
  [/^\s*import\s+(?!type\b)[^;]*?from\s+["']replicate["']/m, "a value import of the Replicate SDK"],
  [/\b(?:import|require)\(\s*["'`]replicate["'`]\s*\)/, "a dynamic import of the Replicate SDK"],
  [/\bfal\.(?:queue\.submit|subscribe|run|stream)\(/, "a fal request sent directly"],
  [/^\s*import\s+(?!type\b)[^;]*?from\s+["']@fal-ai\/client["']/m, "a value import of the fal SDK"],
  [/\b(?:import|require)\(\s*["'`]@fal-ai\/client["'`]\s*\)/, "a dynamic import of the fal SDK"],
]

/** Either supplier's API address: a raw request to it would skip the client and its check. */
const SUPPLIER_ADDRESS = /\bapi\.replicate\.com\b|\b(?:queue\.)?fal\.run\//

/** The files outside the clients that name an API address, and why none of them sends anything to be made. */
const ADDRESS_READERS: Readonly<Record<string, string>> = {
  "lib/reconcile/replicate.ts": "reads a prediction's or a training's state by its id (GET)",
  "providers/replicate/training.ts": "deletes a trained model (DELETE)",
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name === "__tests__" || name === "node_modules" || name === "test") continue
      walk(path, out)
    } else if (name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts")) out.push(path)
  }
  return out
}

/** The source without its comments, so a sentence about a call is not a call. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")

describe("supplier sends go through their client", () => {
  const files = walk(SRC).map((f) => [relative(SRC, f).split(sep).join("/"), code(readFileSync(f, "utf8"))] as const)

  it("the scan reads both clients (the walk itself works)", () => {
    const names = new Set(files.map(([f]) => f))
    for (const client of CLIENTS) expect(names.has(client)).toBe(true)
  })

  it("no file but the two clients creates a request with either SDK", () => {
    const found: string[] = []
    for (const [file, src] of files) {
      if (CLIENTS.has(file)) continue
      for (const [re, what] of DIRECT_SEND) if (re.test(src)) found.push(`${file}: ${what}`)
    }
    expect(found).toEqual([])
  })

  it("no file but the two clients names either supplier's API address, except the listed readers, and those send no POST", () => {
    const found: string[] = []
    for (const [file, src] of files) {
      if (CLIENTS.has(file) || !SUPPLIER_ADDRESS.test(src)) continue
      if (!(file in ADDRESS_READERS)) found.push(`${file}: a supplier's API address outside its client`)
      else if (/["'`]POST["'`]/.test(src)) found.push(`${file}: a POST beside a supplier's API address`)
    }
    expect(found).toEqual([])
    for (const reader of Object.keys(ADDRESS_READERS)) {
      expect(files.find(([f]) => f === reader)?.[1] ?? "", reader).toMatch(SUPPLIER_ADDRESS)
    }
  })

  it("the patterns catch what they name (a sample of each)", () => {
    const samples = [
      "await replicate.stream(model, { input })",
      "await replicate.request(\"/predictions\", { method: \"POST\" })",
      "const { default: Replicate } = await import(\"replicate\")",
      "const { fal } = await import(\"@fal-ai/client\")",
    ]
    for (const sample of samples) expect(DIRECT_SEND.some(([re]) => re.test(sample)), sample).toBe(true)
    expect(SUPPLIER_ADDRESS.test("fetch(`https://api.replicate.com/v1/predictions`, { method: \"POST\" })")).toBe(true)
    expect(SUPPLIER_ADDRESS.test("fetch(`https://queue.fal.run/${endpoint}`, { method: \"POST\" })")).toBe(true)
    expect(SUPPLIER_ADDRESS.test("fetch(`https://fal.run/${endpoint}`)")).toBe(true)
  })

  it("each client's creates read the content check before the SDK call", () => {
    const replicate = files.find(([f]) => f === "providers/replicate/client.ts")![1]
    for (const create of [/replicate\.predictions\.create\(/g, /replicate\.run\(/g, /replicate\.trainings\.create\(/g]) {
      const calls = [...replicate.matchAll(create)]
      expect(calls.length, String(create)).toBe(1)
      const before = replicate.slice(Math.max(0, calls[0]!.index! - 600), calls[0]!.index!)
      expect(before, String(create)).toMatch(/await checkedInput\(/)
    }
    const fal = files.find(([f]) => f === "providers/fal/client.ts")![1]
    const submits = [...fal.matchAll(/fal\.queue\.submit\(/g)]
    expect(submits.length).toBe(1)
    expect(fal.slice(Math.max(0, submits[0]!.index! - 400), submits[0]!.index!)).toMatch(/await checkSupplierSend\("fal",/)
  })
})
