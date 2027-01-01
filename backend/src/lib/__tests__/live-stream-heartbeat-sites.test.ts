// @test-watches backend/src/**/*.ts
/**
 * Every text call keeps its job looking live while it is in flight
 * (`lib/live-stream-heartbeat.ts`). Two rules, each with its own checker here:
 *
 *  - a supplier is called only through the client's one door (`laneCall`,
 *    `lib/llm/lane-call.ts`), where the call is watched for the job its request
 *    stamped: "every supplier call goes through the door", below;
 *  - a STREAM runs, besides, inside the wrapper that names its job: the rest of
 *    this comment.
 *
 * A synchronous stream is stamped once, when its call starts, and its lanes
 * run with no total deadline: a long answer — or a long silent reasoning phase
 * before it — would be read by the reconcile cron as a job whose handler died,
 * and its hold settled under it. So every use of the LLM client's streaming
 * entry points outside the client runs inside `withLiveStreamHeartbeat`, the
 * one heartbeat.
 *
 * The guard holds by WHAT IS IMPORTED, never by how it is spelled locally:
 *  - every binding of a streaming entry point (`llmStream`,
 *    `llmStreamStructured`) taken from the client — a named import under any
 *    alias, a namespace import (`ns.llmStream`), a destructured dynamic import
 *    under any name, `(await import(…)).llmStream` — is found, and every
 *    REFERENCE to it (a call, `.call`, a comma form, passing it as a value)
 *    must sit inside a function handed to the heartbeat (itself under any
 *    local name);
 *  - the client's lower-level stream functions (its lanes and fallbacks) are
 *    not imported outside the client at all, and no file outside it
 *    re-exports a stream function.
 * A file whose streaming call is reached through a function the heartbeat
 * wraps further up is listed with where, and must call the heartbeat itself.
 * The module itself is followed wherever a name takes it whole: a namespace
 * import, a dynamic import held whole, a rest element (`{ a, ...rest }`), an
 * alias of any of those, the parameter of a `.then` callback on a dynamic
 * import (whole or destructured), and an element of an array pattern over
 * `Promise.all([import(…), …])` (awaited, or a `.then` callback's).
 *
 * What it still cannot see (by a parse of one file): the module reached
 * through an assignment after its declaration (`let m; m = await import(…)`),
 * passed whole to another function (`use(await import(…))`) or stored in an
 * object or array (`Promise.all` over an array held in a variable, or an
 * element read by index, `mods[0]`, included), a computed key (`m[name]`,
 * `Reflect.get`), `eval` or
 * `require`, a `.then` whose callback is not written inline, and a call made
 * by a helper in another file that is itself inside the heartbeat there
 * (that file is checked on its own). What such an evasion loses is the beat
 * between the stream's supplier calls: each call itself is watched at the door.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, normalize, posix, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

/** The LLM client: it defines and routes the streams, it does not run one for a job. */
const isClientFile = (file: string) => file.startsWith("lib/llm/") || file === "lib/llm-client.ts" || file.startsWith("lib/gemini/")

/** The streaming entry points a route may use, inside the heartbeat. */
const STREAM_ENTRY_POINTS: ReadonlySet<string> = new Set(["llmStream", "llmStreamStructured"])

/** The client's lower-level stream functions: never imported outside the client. */
const LOWER_LEVEL_STREAMS: ReadonlySet<string> = new Set([
  "streamWithFallback",
  "streamWithDirectFallback",
  "streamWithExhaustionFallback",
  "streamWithDirectFirstFallback",
  "exhaustionKieStreamFallback",
  "streamKie",
  "streamKieMessages",
  "streamAnthropicDirect",
  "streamAnthropicStructured",
  "streamGeminiDirect",
  "parseSseStream",
])

/** Client exports named for streams that run no stream (a text or error utility), and why. */
const NOT_A_STREAM: Readonly<Record<string, string>> = {
  asStoppedStream: "turns an error into a stopped stream's billed error; it sends nothing",
  reconcileResponsesStreamText: "reconciles the text of a stream already read; it sends nothing",
}

const HEARTBEAT_MODULE = "lib/live-stream-heartbeat.ts"
const HEARTBEAT = "withLiveStreamHeartbeat"

/**
 * Files whose streaming call is reached through a function the heartbeat
 * wraps further up, and where. The file must still call the heartbeat itself.
 */
const WRAPPED_UPSTREAM: Readonly<Record<string, string>> = {
  "routes/describe-to-picker.ts":
    "runAnalyzer makes the call for both answers; streamAnalysis, the only one that streams, runs analyze (and so runAnalyzer) inside withLiveStreamHeartbeat",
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

/** The file (relative to `src`, `.ts`) a module specifier names from `file`, or undefined for a package. */
function resolveSpecifier(file: string, spec: string): string | undefined {
  let target: string
  if (spec.startsWith("@/")) target = spec.slice(2)
  else if (spec.startsWith(".")) target = posix.normalize(posix.join(posix.dirname(file), spec))
  else return undefined
  return normalize(target).split(sep).join("/").replace(/\.js$/, ".ts")
}

/** A module specifier as written, when `node` is a string literal. */
const specOf = (node: ts.Node | undefined): string | undefined => (node && ts.isStringLiteralLike(node) ? node.text : undefined)

/** `import("x")`, possibly awaited and parenthesised: its specifier. */
function dynamicImportSpec(node: ts.Expression): string | undefined {
  let e: ts.Expression = node
  while (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e)) e = e.expression
  if (ts.isCallExpression(e) && e.expression.kind === ts.SyntaxKind.ImportKeyword) return specOf(e.arguments[0])
  return undefined
}

/** The name of a property access or a string-keyed element access, if any. */
function memberName(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) return node.argumentExpression.text
  return undefined
}

interface Finding {
  line: number
  what: string
}

/** Everything wrong with one file. Pure: a source text and its path. */
function scanFile(file: string, source: string): { findings: Finding[]; streamSites: number; heartbeatCalls: number } {
  const findings: Finding[] = []
  if (isClientFile(file)) return { findings, streamSites: 0, heartbeatCalls: 0 }
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1
  const isClient = (spec: string | undefined) => {
    const target = spec === undefined ? undefined : resolveSpecifier(file, spec)
    return target !== undefined && isClientFile(target)
  }
  const isHeartbeatModule = (spec: string | undefined) => spec !== undefined && resolveSpecifier(file, spec) === HEARTBEAT_MODULE

  /** Local names bound to a streaming entry point (with the export each names), and to the client as a namespace. */
  const streamNames = new Map<string, string>()
  const clientNamespaces = new Set<string>()
  /** Local names of the heartbeat (any alias), and of its module as a namespace. */
  const heartbeatNames = new Set<string>()
  const heartbeatNamespaces = new Set<string>()
  /** The identifier nodes that ARE the bindings (not references). */
  const declarations = new Set<ts.Node>()

  const bindFromClient = (imported: string, local: ts.Identifier, at: ts.Node) => {
    if (STREAM_ENTRY_POINTS.has(imported)) {
      streamNames.set(local.text, imported)
      declarations.add(local)
    } else if (LOWER_LEVEL_STREAMS.has(imported)) {
      findings.push({ line: lineOf(at), what: `imports the client's lower-level stream ${imported}: use llmStream inside ${HEARTBEAT}` })
    }
  }
  /** A local name that holds the whole module (a namespace import, a dynamic import held whole, a rest element, an alias of one). */
  const bindNamespace = (local: ts.Identifier, fromClient: boolean, fromHeartbeat: boolean) => {
    if (fromClient) {
      clientNamespaces.add(local.text)
      declarations.add(local)
    }
    if (fromHeartbeat) {
      heartbeatNamespaces.add(local.text)
      declarations.add(local)
    }
  }
  const bindPattern = (pattern: ts.ObjectBindingPattern, fromClient: boolean, fromHeartbeat: boolean) => {
    for (const el of pattern.elements) {
      if (!ts.isIdentifier(el.name)) continue
      // `{ a, ...rest }`: what is left of the module, its stream functions included.
      if (el.dotDotDotToken) {
        bindNamespace(el.name, fromClient, fromHeartbeat)
        continue
      }
      const imported = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text
      if (fromClient) bindFromClient(imported, el.name, el)
      if (fromHeartbeat && imported === HEARTBEAT) {
        heartbeatNames.add(el.name.text)
        declarations.add(el.name)
      }
    }
  }

  /** `Promise.all([import(a), import(b), …])`, possibly awaited: each element's specifier (undefined where it is no dynamic import). */
  const promiseAllSpecs = (node: ts.Expression): Array<string | undefined> | undefined => {
    let e: ts.Expression = node
    while (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e)) e = e.expression
    if (!ts.isCallExpression(e) || memberName(e.expression) !== "all") return undefined
    const target = (e.expression as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression
    if (!ts.isIdentifier(target) || target.text !== "Promise") return undefined
    const list = e.arguments[0]
    if (!list || !ts.isArrayLiteralExpression(list)) return undefined
    return list.elements.map((el) => dynamicImportSpec(el))
  }
  /** An array pattern over `Promise.all` of dynamic imports: each element bound as its module. */
  const bindArray = (pattern: ts.ArrayBindingPattern, specs: Array<string | undefined>) => {
    pattern.elements.forEach((el, i) => {
      const spec = specs[i]
      if (!ts.isBindingElement(el) || spec === undefined) return
      const fromClient = isClient(spec)
      const fromHeartbeat = isHeartbeatModule(spec)
      if (ts.isIdentifier(el.name)) bindNamespace(el.name, fromClient, fromHeartbeat)
      else if (ts.isObjectBindingPattern(el.name)) bindPattern(el.name, fromClient, fromHeartbeat)
    })
  }

  // 1. The bindings: static imports, re-exports, dynamic imports.
  const collect = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && node.importClause && !node.importClause.isTypeOnly) {
      const spec = specOf(node.moduleSpecifier)
      const clause = node.importClause
      const bindings = clause.namedBindings
      if (isClient(spec)) {
        if (bindings && ts.isNamespaceImport(bindings)) {
          clientNamespaces.add(bindings.name.text)
          declarations.add(bindings.name)
        } else if (bindings && ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) if (!el.isTypeOnly) bindFromClient((el.propertyName ?? el.name).text, el.name, el)
        }
      }
      if (isHeartbeatModule(spec)) {
        if (bindings && ts.isNamespaceImport(bindings)) {
          heartbeatNamespaces.add(bindings.name.text)
          declarations.add(bindings.name)
        } else if (bindings && ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) {
            if ((el.propertyName ?? el.name).text === HEARTBEAT) {
              heartbeatNames.add(el.name.text)
              declarations.add(el.name)
            }
          }
        }
      }
    }
    if (ts.isExportDeclaration(node) && isClient(specOf(node.moduleSpecifier))) {
      const named = node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements.map((e) => (e.propertyName ?? e.name).text) : undefined
      if (!named) findings.push({ line: lineOf(node), what: "re-exports the whole LLM client: its stream functions would leave the client unwatched" })
      else for (const name of named) {
        if (STREAM_ENTRY_POINTS.has(name) || LOWER_LEVEL_STREAMS.has(name)) findings.push({ line: lineOf(node), what: `re-exports the stream function ${name} outside the client` })
      }
    }
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isArrayBindingPattern(node.name)) {
      const specs = promiseAllSpecs(node.initializer)
      if (specs) bindArray(node.name, specs)
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const spec = dynamicImportSpec(node.initializer)
      // The module from a dynamic import, or from a name that already holds it whole (`const { …rest } = ns`, `const m2 = ns`).
      const init = node.initializer
      const fromClient = spec !== undefined ? isClient(spec) : ts.isIdentifier(init) && clientNamespaces.has(init.text)
      const fromHeartbeat = spec !== undefined ? isHeartbeatModule(spec) : ts.isIdentifier(init) && heartbeatNamespaces.has(init.text)
      if (fromClient || fromHeartbeat) {
        if (ts.isObjectBindingPattern(node.name)) bindPattern(node.name, fromClient, fromHeartbeat)
        else if (ts.isIdentifier(node.name)) bindNamespace(node.name, fromClient, fromHeartbeat)
      }
    }
    // `import("x").then((m) => …)` / `.then(({ … }) => …)`: the callback's first parameter is the module.
    if (ts.isCallExpression(node) && memberName(node.expression) === "then") {
      const target = (node.expression as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression
      const spec = dynamicImportSpec(target)
      const callback = node.arguments[0]
      // `Promise.all([import(…), …]).then(([a, b]) => …)`: the callback's first parameter is the array of modules.
      const specs = promiseAllSpecs(target)
      const first = callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) ? callback.parameters[0]?.name : undefined
      if (specs && first && ts.isArrayBindingPattern(first)) bindArray(first, specs)
      if (spec !== undefined && callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
        const param = callback.parameters[0]?.name
        const fromClient = isClient(spec)
        const fromHeartbeat = isHeartbeatModule(spec)
        if (param && ts.isIdentifier(param)) bindNamespace(param, fromClient, fromHeartbeat)
        else if (param && ts.isObjectBindingPattern(param)) bindPattern(param, fromClient, fromHeartbeat)
      }
    }
    ts.forEachChild(node, collect)
  }
  collect(sf)

  /** Is this call the heartbeat, under any of its names? */
  const isHeartbeatCall = (call: ts.CallExpression): boolean => {
    const callee = call.expression
    if (ts.isIdentifier(callee)) return heartbeatNames.has(callee.text)
    const name = memberName(callee)
    if (name !== HEARTBEAT) return false
    const target = (callee as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression
    return (ts.isIdentifier(target) && heartbeatNamespaces.has(target.text)) || dynamicImportSpec(target) !== undefined
  }
  const insideHeartbeat = (node: ts.Node): boolean => {
    for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) {
      if (ts.isCallExpression(cur) && isHeartbeatCall(cur) && cur.arguments.some((a) => a.pos <= node.pos && node.end <= a.end)) return true
    }
    return false
  }

  // 2. Every reference to a streaming entry point.
  let streamSites = 0
  let heartbeatCalls = 0
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isHeartbeatCall(node)) heartbeatCalls++
    let reference: ts.Node | undefined
    let name: string | undefined
    if (ts.isIdentifier(node) && streamNames.has(node.text) && !declarations.has(node)) {
      // Not the name of a property (`x.llmStream` on something else) nor a key in an object literal.
      const p = node.parent
      const isPropertyName = (ts.isPropertyAccessExpression(p) && p.name === node) || (ts.isPropertyAssignment(p) && p.name === node)
      if (!isPropertyName) {
        reference = node
        const imported = streamNames.get(node.text)!
        name = imported === node.text ? imported : `${node.text} (${imported})`
      }
    }
    const member = memberName(node)
    if (member !== undefined && STREAM_ENTRY_POINTS.has(member)) {
      const target = (node as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression
      if ((ts.isIdentifier(target) && clientNamespaces.has(target.text)) || (dynamicImportSpec(target) !== undefined && isClient(dynamicImportSpec(target)))) {
        reference = node
        name = member
      }
    }
    if (reference && name) {
      streamSites++
      if (!insideHeartbeat(reference) && !(file in WRAPPED_UPSTREAM)) {
        findings.push({ line: lineOf(reference), what: `uses ${name} outside ${HEARTBEAT}(jobId, () => …)` })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { findings, streamSites, heartbeatCalls }
}

describe("every streamed LLM call runs inside the heartbeat", { timeout: scaledTimeout(30_000) }, () => {
  const files = walk(SRC)
    .map((f) => relative(SRC, f).split(sep).join("/"))
    .map((f) => ({ file: f, ...scanFile(f, readFileSync(join(SRC, f), "utf8")) }))

  it("the scan finds today's streaming routes (the walk, the parse and the import resolution work)", () => {
    const streaming = new Set(files.filter((f) => f.streamSites > 0).map((f) => f.file))
    for (const route of ["routes/llm-chat.ts", "routes/ai-writer.ts", "routes/describe-to-picker.ts"]) {
      expect(streaming.has(route), route).toBe(true)
    }
  })

  it("no file outside the client uses a stream export of the client outside the heartbeat, imports a lower-level stream, or re-exports one", () => {
    const found = files.flatMap((f) => f.findings.map((x) => `${f.file}:${x.line} ${x.what}`))
    expect(found).toEqual([])
  })

  it("a file listed as wrapping upstream does call the heartbeat, and still streams", () => {
    for (const listed of Object.keys(WRAPPED_UPSTREAM)) {
      const entry = files.find((f) => f.file === listed)
      expect(entry, `${listed} is listed but was not scanned`).toBeDefined()
      expect(entry!.streamSites, `${listed} no longer streams: take it off the list`).toBeGreaterThan(0)
      expect(entry!.heartbeatCalls, `${listed} must call ${HEARTBEAT}`).toBeGreaterThan(0)
    }
  })

  it("every stream function the client exports is classified (a new one fails here until it is)", () => {
    const exported = new Set<string>()
    for (const f of walk(SRC).map((p) => relative(SRC, p).split(sep).join("/")).filter(isClientFile)) {
      const src = readFileSync(join(SRC, f), "utf8")
      for (const m of src.matchAll(/^export (?:async )?function (\w+)/gm)) if (/stream/i.test(m[1]!)) exported.add(m[1]!)
    }
    const unclassified = [...exported].filter((n) => !STREAM_ENTRY_POINTS.has(n) && !LOWER_LEVEL_STREAMS.has(n) && !(n in NOT_A_STREAM))
    expect(unclassified).toEqual([])
    for (const n of [...STREAM_ENTRY_POINTS, ...LOWER_LEVEL_STREAMS]) expect(exported.has(n), `${n} is no longer exported by the client`).toBe(true)
  })
})

describe("the checker itself", () => {
  const at = "routes/fixture.ts"
  const findingsOf = (src: string) => scanFile(at, src).findings

  it("the reviewer's evasion — the entry point imported under another name — is caught", () => {
    expect(findingsOf(`import { llmStream as streamText } from "../lib/llm-client.js"\nawait streamText(req, onToken, signal)`)).toEqual([
      expect.objectContaining({ what: expect.stringContaining("llmStream") }),
    ])
  })

  it.each([
    ["a namespace import", `import * as llm from "../lib/llm-client.js"\nawait llm.llmStream(req, f, s)`],
    ["an element access on a namespace", `import * as llm from "../lib/llm-client.js"\nawait llm["llmStream"](req, f, s)`],
    ["a destructured dynamic import under a new name", `export async function f() {\n  const { llmStream: go } = await import("../lib/llm-client.js")\n  await go(req, f, s)\n}`],
    ["a dynamic import held whole", `export async function f() {\n  const m = await import("../lib/llm-client.js")\n  await m.llmStream(req, f, s)\n}`],
    ["a member of an awaited dynamic import", `export async function f() {\n  await (await import("../lib/llm-client.js")).llmStream(req, f, s)\n}`],
    ["the .call form", `import { llmStream as t } from "../lib/llm-client.js"\nawait t.call(null, req, f, s)`],
    ["the comma form", `import { llmStream as t } from "../lib/llm-client.js"\nawait (0, t)(req, f, s)`],
    ["passed on as a value", `import { llmStream } from "../lib/llm-client.js"\nrun(llmStream)`],
    ["the structured entry point", `import { llmStreamStructured } from "../lib/llm-client.js"\nawait llmStreamStructured(req, schema, { onToolJson })`],
    ["the entry point from the router module itself", `import { llmStream } from "../lib/llm/router.js"\nawait llmStream(req, f, s)`],
    ["an alias path", `import { llmStream as s } from "@/lib/llm-client.js"\nawait s(req, f, sig)`],
    // The second review's evasions: the module handed to a callback, and a rest element.
    ["the module handed to a .then callback", `export function f() {\n  return import("../lib/llm-client.js").then((m) => m.llmStream(req, f, s))\n}`],
    ["a destructured .then callback parameter", `export function f() {\n  return import("../lib/llm-client.js").then(({ llmStream: go }) => go(req, f, s))\n}`],
    ["a rest element of a .then callback parameter", `export function f() {\n  return import("../lib/llm-client.js").then(({ llmComplete, ...rest }) => rest.llmStream(req, f, s))\n}`],
    ["a rest-destructured dynamic import", `export async function f() {\n  const { llmComplete, ...rest } = await import("../lib/llm-client.js")\n  await rest.llmStream(req, f, s)\n}`],
    ["a rest-destructured namespace", `import * as llm from "../lib/llm-client.js"\nconst { llmComplete, ...rest } = llm\nawait rest.llmStream(req, f, s)`],
    // The third review's evasion: an array pattern over Promise.all of dynamic imports (a shape used elsewhere here).
    ["a destructured element of Promise.all of dynamic imports", `export async function f() {\n  const [{ llmStream }, { getAppSettings }] = await Promise.all([import("../lib/llm-client.js"), import("../lib/app-settings.js")])\n  await llmStream(req, f, s)\n}`],
    ["a whole element of Promise.all of dynamic imports", `export async function f() {\n  const [, llm] = await Promise.all([import("../lib/app-settings.js"), import("../lib/llm-client.js")])\n  await llm.llmStream(req, f, s)\n}`],
    ["an element of a .then callback over Promise.all", `export function f() {\n  return Promise.all([import("../lib/llm-client.js")]).then(([{ llmStream: go }]) => go(req, f, s))\n}`],
  ])("%s is caught", (_name, src) => {
    expect(findingsOf(src).length).toBeGreaterThan(0)
  })

  it.each([
    ["streamKie", `import { streamKie } from "../lib/llm/kie-lane.js"`],
    ["streamAnthropicDirect", `import { streamAnthropicDirect as d } from "../lib/llm/anthropic-lane.js"`],
    ["streamWithFallback", `export async function f() {\n  const { streamWithFallback } = await import("../lib/llm/lane-fallback.js")\n}`],
  ])("importing the lower-level %s outside the client is caught", (_name, src) => {
    expect(findingsOf(src)).toEqual([expect.objectContaining({ what: expect.stringContaining("lower-level") })])
  })

  it("re-exporting a stream function, or the whole client, outside it is caught", () => {
    expect(findingsOf(`export { llmStream } from "../lib/llm-client.js"`).length).toBe(1)
    expect(findingsOf(`export * from "../lib/llm-client.js"`).length).toBe(1)
  })

  it.each([
    ["wrapped directly", `import { llmStream as t } from "../lib/llm-client.js"\nimport { withLiveStreamHeartbeat } from "../lib/live-stream-heartbeat.js"\nawait withLiveStreamHeartbeat(id, () => t(req, f, s))`],
    ["wrapped however deep", `import { llmStream } from "../lib/llm-client.js"\nimport { withLiveStreamHeartbeat } from "../lib/live-stream-heartbeat.js"\nawait withLiveStreamHeartbeat(id, () => withFileLinks(id, req, plan, (sent) => llmStream(sent, f, s)))`],
    ["the heartbeat under another name", `import { llmStream } from "../lib/llm-client.js"\nimport { withLiveStreamHeartbeat as beat } from "../lib/live-stream-heartbeat.js"\nawait beat(id, () => llmStream(req, f, s))`],
    ["a namespace call wrapped", `import * as llm from "../lib/llm-client.js"\nimport { withLiveStreamHeartbeat } from "../lib/live-stream-heartbeat.js"\nawait withLiveStreamHeartbeat(id, () => llm.llmStream(req, f, s))`],
    ["the non-streaming call, unwrapped", `import { llmComplete } from "../lib/llm-client.js"\nawait llmComplete(req)`],
    ["a property that only shares the name", `const x = { llmStream: 1 }\nconsole.log(other.llmStream, x)`],
    ["a .then callback wrapped", `import { withLiveStreamHeartbeat } from "../lib/live-stream-heartbeat.js"\nawait withLiveStreamHeartbeat(id, () => import("../lib/llm-client.js").then((m) => m.llmStream(req, f, s)))`],
    ["a .then on another module", `export function f() {\n  return import("../lib/other.js").then((m) => m.llmStream(req, f, s))\n}`],
    ["Promise.all of other modules", `export async function f() {\n  const [{ llmStream }] = await Promise.all([import("../lib/other.js")])\n  await llmStream(req, f, s)\n}`],
  ])("%s passes", (_name, src) => {
    expect(findingsOf(src)).toEqual([])
  })

  it("a heartbeat elsewhere in the file does not cover a call outside it", () => {
    const src = `import { llmStream } from "../lib/llm-client.js"\nimport { withLiveStreamHeartbeat } from "../lib/live-stream-heartbeat.js"\nawait withLiveStreamHeartbeat(id, () => other())\nawait llmStream(req, f, s)`
    expect(findingsOf(src)).toEqual([expect.objectContaining({ line: 4 })])
  })

  it("a function NAMED like the heartbeat but not imported from it does not cover a call", () => {
    const src = `import { llmStream } from "../lib/llm-client.js"\nconst withLiveStreamHeartbeat = (_id: string, f: () => unknown) => f()\nawait withLiveStreamHeartbeat(id, () => llmStream(req, f, s))`
    expect(findingsOf(src).length).toBe(1)
  })
})

/**
 * The door. Every supplier call of a text model goes through `laneCall`
 * (`lib/llm/lane-call.ts`), where it is watched for the job its request
 * stamped. One that skips it is seen by nobody: its own job is charged when the
 * process serving it dies; and in a request that makes a watched call too, no
 * beat keeps the job looking live while it runs, so a long one could be read as
 * dead, and its hold returned, while it is still being answered.
 *
 * Inside the client, a supplier call (`fetch`, `messages.create|stream`,
 * `generateContent*`) makes the function it stands in RAW, unless it stands
 * inside the door's callback; so does the use of a raw function outside one. No
 * module of the client exports a raw function, but for the ones listed. Outside
 * the client, every file that reaches a text supplier itself is listed with why
 * its calls are not watched, and a private plugin's text call that core makes is
 * made inside `watchSyncLlmCall`.
 *
 * Not seen: a supplier reached through a value the scan cannot follow (a client
 * object under a name it does not know, a computed key), or by a plain `fetch`
 * outside the client to an address spelled in none of the ways listed.
 */
const DOOR_MODULE = "lib/llm/lane-call.ts"
const DOOR = "laneCall"

/** What sends a request to a supplier, by the shape of the call. */
function supplierCall(node: ts.Node): string | undefined {
  if (!ts.isCallExpression(node)) return undefined
  const callee = node.expression
  if (ts.isIdentifier(callee)) return callee.text === "fetch" ? "fetch" : undefined
  const name = memberName(callee)
  if (name === "fetch" || name === "generateContent" || name === "generateContentStream") return name
  if (name !== "create" && name !== "stream") return undefined
  return memberName((callee as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression) === "messages" ? `messages.${name}` : undefined
}

/** The raw functions the client exports all the same, by module: each calls a model, and who takes it through the door. */
const RAW_EXPORTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "lib/gemini/client.ts": {
    callGeminiDirect: "the Google adapter: lib/llm/router.ts takes it through the door",
    streamGeminiDirect: "its streamed twin, the same way",
  },
}
const RAW_NAMES: Readonly<Record<string, readonly string[]>> =
  Object.fromEntries(Object.entries(RAW_EXPORTS).map(([file, names]) => [file, Object.keys(names)]))

const parse = (file: string, source: string) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const lineIn = (sf: ts.SourceFile, node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart()).line + 1
const ancestors = (node: ts.Node): ts.Node[] => (node.parent ? [node.parent, ...ancestors(node.parent)] : [])
const isTypeOnly = (node: ts.Node) => ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)

/**
 * The exports of one client module that reach a supplier around the door, on
 * their own or through functions of the module. A use of another module's raw
 * export (RAW_NAMES) counts as a supplier call.
 */
function rawExports(file: string, source: string): { name: string; line: number; what: string }[] {
  const sf = parse(file, source)
  const doors = new Set<string>()
  const rawImports = new Map<string, string>()
  /** Top-level declarations and what they hold; `<top>` is whatever runs when the module loads, so it counts as exported. */
  const bodies = new Map<string, ts.Node[]>()
  const exported = new Set<string>(["<top>"])
  const add = (name: string, body: ts.Node) => bodies.set(name, [...(bodies.get(name) ?? []), body])
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) {
      const target = resolveSpecifier(file, specOf(st.moduleSpecifier) ?? "") ?? ""
      const bindings = st.importClause?.isTypeOnly ? undefined : st.importClause?.namedBindings
      if (bindings && ts.isNamespaceImport(bindings) && RAW_NAMES[target]) rawImports.set(bindings.name.text, `the raw functions of ${target}`)
      if (!bindings || !ts.isNamedImports(bindings)) continue
      for (const el of bindings.elements) {
        const name = (el.propertyName ?? el.name).text
        if (target === DOOR_MODULE && name === DOOR) doors.add(el.name.text)
        if (RAW_NAMES[target]?.includes(name)) rawImports.set(el.name.text, name)
      }
    } else if (ts.isExportDeclaration(st)) {
      const target = resolveSpecifier(file, specOf(st.moduleSpecifier) ?? "")
      const names = st.exportClause && ts.isNamedExports(st.exportClause) ? st.exportClause.elements.map((e) => (e.propertyName ?? e.name).text) : undefined
      if (!target) names?.forEach((n) => exported.add(n))
      else if (RAW_NAMES[target]?.some((n) => !names || names.includes(n))) add("<top>", st)
    } else {
      const isExported = ts.canHaveModifiers(st) && (ts.getModifiers(st) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      const named: { name: string; body: ts.Node }[] = ts.isVariableStatement(st)
        ? st.declarationList.declarations.map((d) => ({ name: d.name.getText(), body: d }))
        : [{ name: (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name ? st.name.text : "<top>", body: st }]
      for (const { name, body } of named) {
        add(name, body)
        if (isExported) exported.add(name)
      }
    }
  }

  const throughTheDoor = (node: ts.Node) => ancestors(node).some((up) => {
    const callback = ts.isCallExpression(up) && ts.isIdentifier(up.expression) && doors.has(up.expression.text) ? up.arguments[1] : undefined
    return callback !== undefined && callback.pos <= node.pos && node.end <= callback.end
  })
  /** Why a declaration is raw, once it is known to be; and what each uses of the others, outside the door. */
  const raw = new Map<string, { line: number; what: string }>()
  const uses = new Map<string, { line: number; name: string }[]>()
  for (const [owner, roots] of bodies) {
    const used: { line: number; name: string }[] = []
    const found = (node: ts.Node, what: string) => { if (!raw.has(owner)) raw.set(owner, { line: lineIn(sf, node), what }) }
    const visit = (node: ts.Node): void => {
      if (isTypeOnly(node)) return
      if (ts.isExportDeclaration(node)) return found(node, "another module's raw function, handed on")
      const call = supplierCall(node)
      if (call && !throughTheDoor(node)) found(node, call)
      if (ts.isIdentifier(node) && node.text !== owner && !throughTheDoor(node)) {
        if (rawImports.has(node.text)) found(node, rawImports.get(node.text)!)
        else if (bodies.has(node.text) && memberName(node.parent) !== node.text) used.push({ line: lineIn(sf, node), name: node.text })
      }
      ts.forEachChild(node, visit)
    }
    roots.forEach(visit)
    uses.set(owner, used)
  }
  for (let grew = true; grew; ) {
    grew = false
    for (const [owner, used] of uses) {
      const via = raw.has(owner) ? undefined : used.find((u) => raw.has(u.name))
      if (!via) continue
      raw.set(owner, { line: via.line, what: `${via.name}, which reaches ${raw.get(via.name)!.what}` })
      grew = true
    }
  }
  return [...raw].filter(([name]) => exported.has(name)).map(([name, why]) => ({ name, ...why }))
}

const TEXT_SDK = /^(?:@anthropic-ai\/sdk|openai|@google\/genai)(?:\/|$)/
const TEXT_SUPPLIER_ADDRESS = /\/v1\/(?:chat\/completions|messages|responses)\b|generativelanguage\.googleapis\.com|api\.(?:anthropic|openai)\.com/
/** The clients the house keeps for a text supplier. */
const SUPPLIER_CLIENTS: ReadonlySet<string> = new Set(["getAnthropicClient", "getGeminiClient", "getCopilotKieClient"])

/** Whether a file outside the client reaches a text supplier itself: builds its SDK, takes a client of one, calls one, or spells its address. */
function reachesSupplier(source: string): boolean {
  const sf = parse("file.ts", source)
  const sdk = new Set<string>()
  let reaches = false
  const visit = (node: ts.Node): void => {
    if (reaches || isTypeOnly(node)) return
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      if (!TEXT_SDK.test(specOf(node.moduleSpecifier) ?? "") || !clause || clause.isTypeOnly) return
      const bindings = clause.namedBindings
      if (clause.name) sdk.add(clause.name.text)
      if (bindings && ts.isNamespaceImport(bindings)) sdk.add(bindings.name.text)
      if (bindings && ts.isNamedImports(bindings)) for (const el of bindings.elements) if (!el.isTypeOnly) sdk.add(el.name.text)
      return
    }
    const called = (ts.isCallExpression(node) || ts.isNewExpression(node)) && ts.isIdentifier(node.expression) ? node.expression.text : ""
    const shape = supplierCall(node)
    const text = ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : ""
    reaches = SUPPLIER_CLIENTS.has(called) || (ts.isNewExpression(node) && sdk.has(called)) || (shape !== undefined && shape !== "fetch") || TEXT_SUPPLIER_ADDRESS.test(text)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return reaches
}

/** The files outside the client that reach a text supplier themselves, and why their calls are not watched. */
const REACHES_A_SUPPLIER_ITSELF: Readonly<Record<string, string>> = {
  "lib/anthropic.ts": "builds the one Anthropic client the lanes and the two callers below use; it calls nothing",
  "lib/structured-llm.ts": "an older structured call that nothing in the app uses (the client's own replaced it)",
  "ee/copilot/kie-client.ts": "builds the Copilot's own client; it calls nothing",
  "ee/copilot/agent-loop.ts": "a Copilot turn: its job carries a kind of its own (`copilot-turn`) and settles under its own ceilings",
  "ee/pipelines/llms/call-llm.ts": "a film pipeline's step: priced with its product, on a job that never carries the kind",
}

/** The text calls of a private plugin (`alternateRoutes.*` that answer with text) that core makes, and the file that makes each. */
const PLUGIN_TEXT_CALLS: Readonly<Record<string, string>> = {
  photoLabels: "lib/photo-label-recovery.ts",
  remixShots: "lib/remix-shot-writer.ts",
}

/** The calls of a plugin's text call in one file, and the lines of those outside `watchSyncLlmCall`. */
function pluginTextCall(source: string, member: string): { calls: number; unwatched: number[] } {
  const sf = parse("file.ts", source)
  const locals = new Set<string>()
  const calls: ts.Node[] = []
  const isTheMember = (node: ts.Node) =>
    memberName(node) === member && memberName((node as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression) === "alternateRoutes"
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer && isTheMember(node.initializer) && ts.isIdentifier(node.name)) locals.add(node.name.text)
    if (ts.isCallExpression(node) && (isTheMember(node.expression) || (ts.isIdentifier(node.expression) && locals.has(node.expression.text)))) calls.push(node)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  const watched = (node: ts.Node) => ancestors(node).some((up) => ts.isCallExpression(up) && ts.isIdentifier(up.expression) && up.expression.text === "watchSyncLlmCall")
  return { calls: calls.length, unwatched: calls.filter((c) => !watched(c)).map((c) => lineIn(sf, c)) }
}

describe("every supplier call goes through the door", { timeout: scaledTimeout(30_000) }, () => {
  const sources = walk(SRC).map((p) => ({ file: relative(SRC, p).split(sep).join("/"), source: readFileSync(p, "utf8") }))
  const sourceOf = (file: string) => sources.find((s) => s.file === file)?.source ?? ""

  it("no module of the client exports a function that calls a supplier around it", () => {
    const found = sources.filter((s) => isClientFile(s.file)).flatMap((s) =>
      rawExports(s.file, s.source).filter((r) => !RAW_EXPORTS[s.file]?.[r.name]).map((r) => `${s.file}:${r.line} ${r.name} reaches ${r.what} outside ${DOOR}`))
    expect(found).toEqual([])
  })

  it("the listed raw exports are raw today, and nothing outside the client names them", () => {
    for (const [file, names] of Object.entries(RAW_NAMES)) {
      expect(rawExports(file, sourceOf(file)).map((r) => r.name)).toEqual(expect.arrayContaining([...names]))
      const outside = sources.filter((s) => !isClientFile(s.file) && names.some((n) => new RegExp(`\\b${n}\\b`).test(s.source))).map((s) => s.file)
      expect(outside, `takes a raw function of ${file}: call it through the client`).toEqual([])
    }
  })

  it("the scan sees the supplier calls the client makes today (the parse and the shapes work)", () => {
    const shapes = (file: string) => {
      const seen = new Set<string>()
      const visit = (n: ts.Node): void => { const c = supplierCall(n); if (c) seen.add(c); ts.forEachChild(n, visit) }
      visit(parse(file, sourceOf(file)))
      return [...seen].sort()
    }
    expect(shapes("lib/llm/kie-lane.ts")).toEqual(["fetch"])
    expect(shapes("lib/llm/anthropic-lane.ts")).toEqual(["messages.create", "messages.stream"])
    expect(shapes("lib/gemini/client.ts")).toEqual(["generateContent", "generateContentStream"])
  })

  it("outside the client, a file that reaches a text supplier itself is listed, with why its calls are not watched", () => {
    const found = sources.filter((s) => !isClientFile(s.file) && reachesSupplier(s.source)).map((s) => s.file).sort()
    expect(found).toEqual(Object.keys(REACHES_A_SUPPLIER_ITSELF).sort())
  })

  it("a private plugin's text call that core makes is watched, and a new one is listed first", () => {
    const routes = parse("types.ts", sourceOf("lib/private-plugins/types.ts")).statements
      .find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === "PluginAlternateRoutesService")
    const answerWithText = [...(routes?.members ?? [])]
      .filter((m): m is ts.MethodSignature => ts.isMethodSignature(m) && /\btext\s*:\s*string\b/.test(m.type?.getText() ?? ""))
      .map((m) => m.name.getText()).sort()
    expect(answerWithText).toEqual(Object.keys(PLUGIN_TEXT_CALLS).sort())
    for (const [member, file] of Object.entries(PLUGIN_TEXT_CALLS)) {
      const readers = sources.filter((s) => new RegExp(`alternateRoutes\\??\\.${member}\\b`).test(s.source)).map((s) => s.file)
      expect(readers, `who calls the plugin's ${member}`).toEqual([file])
      expect(pluginTextCall(sourceOf(file), member), `${file} must call ${member} inside watchSyncLlmCall`).toEqual({ calls: expect.any(Number), unwatched: [] })
      expect(pluginTextCall(sourceOf(file), member).calls, `${file} no longer calls ${member}`).toBeGreaterThan(0)
    }
  })

  it("a request notes the job it stamps: the app opens the scope, and no module writes the kind around the two stamps that note it", () => {
    expect(sourceOf("app.ts")).toMatch(/\bregisterRequestUserScope\(app\)/)
    const WRITES_THE_PLAIN_KIND = /provider_kind\s*:\s*["'`]anthropic-sync["'`]/
    expect(`.update({ provider_kind: "anthropic-sync" })`).toMatch(WRITES_THE_PLAIN_KIND)
    expect(sources.filter((s) => WRITES_THE_PLAIN_KIND.test(s.source)).map((s) => s.file)).toEqual([])
    // The two stamps take the kind from their caller, and each notes the job when it is this one.
    const stamps = ["markProviderCallStart", "markProviderCallStartIfLive"].map((fn) => {
      const source = sourceOf("lib/reconcile/persistence.ts")
      const at = source.indexOf(`export async function ${fn}(`)
      return source.slice(at, source.indexOf("\n}\n", at))
    })
    for (const stamp of stamps) expect(stamp).toContain(`if (kind === "anthropic-sync") noteSyncCallJob(jobId)`)
  })

  describe("the checker itself", () => {
    const door = `import { laneCall } from "./lane-call.js"\n`
    const rawIn = (src: string) => rawExports("lib/llm/fixture-lane.ts", src).map((r) => r.name)

    it.each([
      ["a new adapter that fetches", `export async function callNew() { return fetch(url) }`],
      ["one that calls the SDK", `export const callNew = async () => sdk.messages.create({})`],
      ["one that streams the SDK", `export const callNew = () => sdk.messages.stream({})`],
      ["one that calls Google", `export const callNew = () => ai.models.generateContent({})`],
      ["one that reaches a private adapter around the door", `async function raw() { return fetch(url) }\nasync function mid() { return raw() }\nexport function callNew() { return mid() }`],
      ["one leg through the door, the other around it", `${door}async function raw() { return fetch(url) }\nexport async function callNew() {\n  try { return await laneCall(ctx, () => raw()) } catch { return raw() }\n}`],
      ["a call made in the door's context argument", `${door}export const callNew = () => laneCall(ctxOf(fetch(url)), () => done())`],
      ["a function only named like the door", `const laneCall = (_c: unknown, f: () => unknown) => f()\nexport const callNew = () => laneCall(ctx, () => fetch(url))`],
      ["another module's raw function, around the door", `import { callGeminiDirect as g } from "../gemini/client.js"\nexport const callNew = () => g(model, req)`],
      ["another module's raw functions, taken whole", `import * as g from "../gemini/client.js"\nexport const callNew = () => g.callGeminiDirect(model, req)`],
      ["a private adapter exported by name", `async function callNew() { return fetch(url) }\nexport { callNew }`],
    ])("%s is caught", (_name, src) => {
      expect(rawIn(src)).toEqual(["callNew"])
    })

    it.each([
      ["another module's raw function handed on", `export { callGeminiDirect } from "../gemini/client.js"`],
      ["a call made as the module loads", `void fetch(url)`],
    ])("%s is caught", (_name, src) => {
      expect(rawIn(src)).toEqual(["<top>"])
    })

    it.each([
      ["an adapter through the door", `${door}async function raw() { return fetch(url) }\nexport function callNew() { return laneCall(ctx, () => raw()) }`],
      ["the door under another name", `import { laneCall as go } from "./lane-call.js"\nexport const callNew = () => go(ctx, () => fetch(url))`],
      ["another module's raw function, through the door", `${door}import { callGeminiDirect as g } from "../gemini/client.js"\nexport const callNew = () => laneCall(ctx, () => g(model, req))`],
      ["a raw adapter nobody exports", `async function raw() { return fetch(url) }`],
      ["a helper that calls nothing", `export const bodyOf = (req: Req) => ({ messages: req.messages })`],
      ["a type that only shares a name", `export interface X { fetch(): void }`],
    ])("%s passes", (_name, src) => {
      expect(rawIn(src)).toEqual([])
    })

    it.each([
      ["a supplier's SDK, built", `import OpenAI from "openai"\nconst c = new OpenAI()`, true],
      ["the house's client of one", `import { getAnthropicClient } from "../lib/anthropic.js"\nawait getAnthropicClient().beta.go()`, true],
      ["its address", "await fetch(`${base}/claude/v1/messages`)", true],
      ["an SDK's types", `import type Anthropic from "@anthropic-ai/sdk"\nlet m: Anthropic.Message`, false],
      ["its address in a comment", `// POST /claude/v1/messages\nconst x = 1`, false],
      ["another service's address", `await fetch("https://example.com/v1/files")`, false],
    ])("outside the client, %s: reaches a supplier %s", (_name, src, reaches) => {
      expect(reachesSupplier(src)).toBe(reaches)
    })

    it("a plugin's text call around the watch is caught, however it is named", () => {
      const local = `const recover = getPluginServices().alternateRoutes?.photoLabels\nawait recover({})`
      expect(pluginTextCall(`await getPluginServices().alternateRoutes?.photoLabels?.({})`, "photoLabels")).toEqual({ calls: 1, unwatched: [1] })
      expect(pluginTextCall(local, "photoLabels")).toEqual({ calls: 1, unwatched: [2] })
      expect(pluginTextCall(local.replace("recover({})", "watchSyncLlmCall(() => recover({}))"), "photoLabels")).toEqual({ calls: 1, unwatched: [] })
    })
  })
})

/**
 * The invariant the live sweep's return rests on: a row carries the watched
 * kind (`anthropic-sync-heartbeat`, HEARTBEAT_SYNC_KIND) only if the process
 * serving it runs the heartbeat. So only the heartbeat's start may write it —
 * through `switchToHeartbeatKind` — and every other file that names the kind
 * only reads it. A new file naming it fails here until its reason is listed.
 */
describe("only the heartbeat writes the watched kind", { timeout: scaledTimeout(30_000) }, () => {
  const sources = walk(SRC).map((p) => ({ file: relative(SRC, p).split(sep).join("/"), source: readFileSync(p, "utf8") }))
  const NAMES_THE_KIND = /\bHEARTBEAT_SYNC_KIND\b|["'`]anthropic-sync-heartbeat["'`]/
  const WRITES_THE_KIND = /provider_kind\s*:\s*(?:HEARTBEAT_SYNC_KIND\b|["'`]anthropic-sync-heartbeat["'`])/g
  const MAY_NAME_THE_KIND: Readonly<Record<string, string>> = {
    [HEARTBEAT_MODULE]: "the heartbeat itself: names the kind in its comments, writes it only through switchToHeartbeatKind",
    "lib/reconcile/types.ts": "defines the kind (its threshold and sync-kind entry, as anthropic-sync's)",
    "lib/reconcile/persistence.ts": "the switch's one write (switchToHeartbeatKind) and the beat's compare-and-set filter",
    "lib/reconcile/sync-sweep.ts": "reads it: the live sweep's cap rules apply to that kind alone",
    "lib/stop-rule.ts": "reads it: a filter list of call kinds no cancel may refund once started",
    "lib/cancel-dead-text-call.ts": "reads it: a cancel returns a dead call's hold on a row of that kind alone",
    "lib/private-plugins/types.ts": "the plugin contract's docstring: a plugin's stamp of it writes nothing",
    "lib/app-settings.ts": "the setting's comment: analytics must map the kind before the setting is switched on",
    "ee/billing/llm-billing-impl.ts": "reads it: a settle that finds its hold refunded reports it only for a job of that kind",
  }

  it("switchToHeartbeatKind is defined in persistence.ts and called only from the heartbeat", () => {
    const naming = sources.filter((s) => /\bswitchToHeartbeatKind\b/.test(s.source)).map((s) => s.file).sort()
    expect(naming).toEqual([HEARTBEAT_MODULE, "lib/reconcile/persistence.ts"].sort())
  })

  it("every other file that names the kind is listed, with its reason", () => {
    const naming = sources.filter((s) => NAMES_THE_KIND.test(s.source)).map((s) => s.file).sort()
    expect(naming).toEqual(Object.keys(MAY_NAME_THE_KIND).sort())
  })

  it("the kind is written as a provider_kind value once, inside switchToHeartbeatKind", () => {
    const writes = sources.flatMap((s) => [...s.source.matchAll(WRITES_THE_KIND)].map((m) => ({ file: s.file, at: m.index ?? 0, source: s.source })))
    expect(writes.map((w) => w.file)).toEqual(["lib/reconcile/persistence.ts"])
    const w = writes[0]!
    const fnAt = w.source.indexOf("export async function switchToHeartbeatKind(")
    const nextFn = w.source.indexOf("\nexport ", fnAt + 1)
    expect(w.at).toBeGreaterThan(fnAt)
    expect(w.at).toBeLessThan(nextFn)
  })
})
