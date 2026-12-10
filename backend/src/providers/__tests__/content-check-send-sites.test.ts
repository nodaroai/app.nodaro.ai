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
 *
 * The default provider (`kie`, decided 2026-12-10) is held the same way, on
 * its own clients (the second describe below): every request that starts a
 * task there is checked first (`checkKieSend`), either in the function that
 * sends it or in each listed entry of a private sender; an exempt or inert
 * send skips the check with no `await` (`kieSendInert(…) ? input :
 * await checkKieSend(…)`); and nothing outside its clients names its address
 * but the listed readers (its LLM lanes, which are not checked, among them).
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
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

// ---------------------------------------------------------------------------
// The default provider (decided 2026-12-10)
// ---------------------------------------------------------------------------

/**
 * A send to the default provider that a listed function makes for a request
 * its callers checked: the sender is private, and each entry (a function of
 * the same file) runs the check before it calls the sender (or the sender's
 * resend wrapper, `via`).
 */
const KIE_SENDERS: Readonly<Record<string, { readonly entries: readonly string[]; readonly via?: readonly string[] }>> = {
  "providers/kie/client.ts#postKieCreateTask": { entries: ["createKieTask", "runKieTask"] },
  "providers/kie/client.ts#runVeoTaskOnce": { entries: ["runVeoTask"], via: ["runVeoTaskResent"] },
  "providers/kie/client.ts#runVeoExtendTaskOnce": { entries: ["runVeoExtendTask"], via: ["runVeoExtendTaskResent"] },
  "providers/kie/runway-client.ts#postKieEndpoint": { entries: ["runRunwayTask", "runRunwayExtendTask", "runAlephTask"] },
}

/** A POST to the default provider that starts no generation, and why. */
const KIE_POST_READERS: Readonly<Record<string, string>> = {
  "providers/kie/credit-lookup.ts#fetchPaginated": "reads the account's own usage records (a listing): nothing is made",
}

/** Files outside the default provider's clients that name its address, and why none of them sends a generation. */
const KIE_ADDRESS_READERS: Readonly<Record<string, string>> = {
  "lib/config.ts": "declares the address",
  "lib/llm/kie-lane.ts": "plain LLM chat calls, which the content check does not read",
  "ee/copilot/kie-client.ts": "the assistant's LLM turns, which the content check does not read",
  "ee/routes/admin-kie-credits.ts": "reads the account's balance (GET)",
  "lib/content-check-tools.ts": "reads the state of the content check's own task (GET); its create goes through the client, declared exempt",
}

const KIE_ADDRESS = /\bKIE_API_BASE(?:_URL)?\b|\bapi\.kie\.ai\b/

interface Located {
  readonly file: string
  readonly sf: ts.SourceFile
}

/** The name of the function a node sits in: a declared function or method, or a function bound to a name. */
function enclosingFunction(node: ts.Node): { name: string; node: ts.Node } | null {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) return { name: n.name.getText(), node: n }
    if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name)) {
      return { name: n.parent.name.text, node: n }
    }
  }
  return null
}

function calls(root: ts.Node, name: string): ts.CallExpression[] {
  const found: ts.CallExpression[] = []
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) found.push(n)
    n.forEachChild(visit)
  }
  visit(root)
  return found
}

/** The value of a property of an object literal, when it is a string literal. */
function stringProp(obj: ts.Expression | undefined, key: string): string | null {
  if (!obj || !ts.isObjectLiteralExpression(obj)) return null
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p) && p.name.getText() === key && ts.isStringLiteralLike(p.initializer)) return p.initializer.text
  }
  return null
}

/** Every `providerFetch` POST that names the default provider, with the function it sits in. */
function kiePosts(files: readonly Located[]): Array<{ file: string; fn: string; call: ts.CallExpression; scope: ts.Node | null }> {
  const out: Array<{ file: string; fn: string; call: ts.CallExpression; scope: ts.Node | null }> = []
  for (const { file, sf } of files) {
    for (const call of calls(sf, "providerFetch")) {
      if (stringProp(call.arguments[0], "provider") !== "kie") continue
      if ((stringProp(call.arguments[2], "method") ?? "GET").toUpperCase() !== "POST") continue
      const fn = enclosingFunction(call)
      out.push({ file, fn: fn?.name ?? "(top level)", call, scope: fn?.node ?? null })
    }
  }
  return out
}

/**
 * Why a `providerFetch` call cannot be read statically, or null: its supplier
 * is not a string in an object literal; or, for the default provider, its
 * request's init is not an object literal (or is spread), or its method is not
 * a string. Such a call fails closed (decided 2026-12-10): it is listed below
 * with why it sends nothing to be made, or written so the scan can read it.
 */
function unreadableFetch(call: ts.CallExpression): string | null {
  const head = call.arguments[0]
  if (!head || !ts.isObjectLiteralExpression(head) || head.properties.some((p) => ts.isSpreadAssignment(p))) return "its supplier is not an object literal the scan can read"
  const provider = stringProp(head, "provider")
  if (provider === null) return "its supplier is not a string"
  if (provider !== "kie") return null
  const init = call.arguments[2]
  if (init === undefined) return null
  if (!ts.isObjectLiteralExpression(init) || init.properties.some((p) => ts.isSpreadAssignment(p))) return "its request's init is not an object literal the scan can read"
  const method = init.properties.find((p) => p.name?.getText() === "method")
  if (method && !(ts.isPropertyAssignment(method) && ts.isStringLiteralLike(method.initializer))) return "its method is not a string"
  return null
}

/** Every `providerFetch` call the scan cannot read, with the function it sits in. */
function unreadableFetches(files: readonly Located[]): string[] {
  const out: string[] = []
  for (const { file, sf } of files) {
    for (const call of calls(sf, "providerFetch")) {
      const why = unreadableFetch(call)
      if (why) out.push(`${file}#${enclosingFunction(call)?.name ?? "(top level)"}: ${why}`)
    }
  }
  return out.sort()
}

/** `providerFetch` calls the scan cannot read, and why each sends nothing to be made (listed: the scan fails closed on any other). */
const UNREADABLE_FETCHES: Readonly<Record<string, string>> = {}

/** Whether `scope` runs the content check before position `at`. */
const checksBefore = (scope: ts.Node | null, at: number): boolean => scope !== null && calls(scope, "checkKieSend").some((c) => c.getStart() < at)

describe("the default provider's sends are checked first (decided 2026-12-10)", () => {
  const all = walk(SRC).map((f) => ({ file: relative(SRC, f).split(sep).join("/"), path: f, text: readFileSync(f, "utf8") }))
  // Parsed only where a send or a check can be (a superset: the AST decides).
  const parsed = all
    .filter(({ text }) => text.includes("providerFetch(") || text.includes("checkKieSend("))
    .map(({ file, path, text }) => ({ file, sf: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true) }))
  const kieFiles = parsed.filter(({ file }) => file.startsWith("providers/kie/"))
  const posts = kiePosts(parsed)

  it("the scan finds the default provider's sends (the walk itself works)", () => {
    const where = new Set(posts.map((p) => `${p.file}#${p.fn}`))
    for (const sender of Object.keys(KIE_SENDERS)) expect(where.has(sender), sender).toBe(true)
    for (const reader of Object.keys(KIE_POST_READERS)) expect(where.has(reader), reader).toBe(true)
    expect(posts.length).toBeGreaterThanOrEqual(10)
  })

  it("no file outside the default provider's clients posts to it", () => {
    expect(posts.filter((p) => !p.file.startsWith("providers/kie/")).map((p) => `${p.file}#${p.fn}`)).toEqual([])
  })

  it("fails closed: every providerFetch names its supplier, and every one to the default provider its method, so the scan can read it", () => {
    expect(unreadableFetches(parsed)).toEqual(Object.keys(UNREADABLE_FETCHES).sort())
  })

  it("fails closed: no file of the default provider's clients sends by a bare fetch the scan does not follow", () => {
    const bare: string[] = []
    for (const { file, path } of all.filter(({ file }) => file.startsWith("providers/kie/"))) {
      const sf = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true)
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n)) {
          const callee = n.expression
          const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) && callee.expression.getText() === "globalThis" ? callee.name.text : null
          if (name === "fetch") bare.push(`${file}#${enclosingFunction(n)?.name ?? "(top level)"}`)
        }
        n.forEachChild(visit)
      }
      visit(sf)
    }
    expect(bare).toEqual([])
  })

  it("every post that starts a task is checked first: in its own function, or in every entry of a private sender", () => {
    const unchecked: string[] = []
    for (const p of posts) {
      const key = `${p.file}#${p.fn}`
      if (key in KIE_POST_READERS || key in KIE_SENDERS) continue
      if (!checksBefore(p.scope, p.call.getStart())) unchecked.push(key)
    }
    expect(unchecked).toEqual([])
  })

  it("each private sender is reached only from its listed entries, and each entry checks before it sends", () => {
    for (const [key, { entries, via = [] }] of Object.entries(KIE_SENDERS)) {
      const [file, sender] = key.split("#") as [string, string]
      const sf = kieFiles.find((f) => f.file === file)!.sf
      const names = [sender, ...via]
      const decl = sf.statements.find((st): st is ts.FunctionDeclaration => ts.isFunctionDeclaration(st) && st.name?.text === sender)
      expect(decl, `${key} is a function declaration`).toBeDefined()
      expect(decl!.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false, `${key} is not exported`).toBe(false)
      for (const name of names) {
        for (const call of calls(sf, name)) {
          const fn = enclosingFunction(call)?.name ?? "(top level)"
          if (names.includes(fn)) continue
          expect(entries, `${file}: ${name} is called from ${fn}`).toContain(fn)
          expect(checksBefore(enclosingFunction(call)!.node, call.getStart()), `${file}#${fn} checks before ${name}`).toBe(true)
        }
      }
      // A wrapper (`via`) is only ever the resend of its sender.
      for (const wrapper of via) {
        const bound = sf.statements.flatMap((st) => (ts.isVariableStatement(st) ? [...st.declarationList.declarations] : [])).find((d) => d.name.getText() === wrapper)
        expect(bound?.initializer?.getText() ?? "", wrapper).toMatch(new RegExp(`^withProviderTimeoutRetry\\([^,]+, ${sender}\\)$`))
      }
    }
  })

  it("an exempt or inert send skips the check with no await: every check sits behind the synchronous test", () => {
    const loose: string[] = []
    for (const { file, sf } of kieFiles) {
      for (const call of calls(sf, "checkKieSend")) {
        let n: ts.Node = call
        let ok = false
        for (let depth = 0; depth < 6 && n.parent; depth++, n = n.parent) {
          const parent = n.parent
          if (ts.isConditionalExpression(parent) && parent.whenFalse === n) {
            const test = parent.condition
            ok = ts.isCallExpression(test) && ts.isIdentifier(test.expression) && test.expression.text === "kieSendInert"
            break
          }
        }
        if (!ok) loose.push(`${file}:${sf.getLineAndCharacterOfPosition(call.getStart()).line + 1}`)
      }
    }
    expect(loose).toEqual([])
  })

  it("no file outside the default provider's clients names its address, except the listed readers", () => {
    const found: string[] = []
    for (const { file, text } of all) {
      if (file.startsWith("providers/kie/") || !KIE_ADDRESS.test(code(text))) continue
      if (!(file in KIE_ADDRESS_READERS)) found.push(`${file}: the default provider's address outside its clients`)
    }
    expect(found).toEqual([])
    for (const reader of Object.keys(KIE_ADDRESS_READERS)) {
      expect(code(all.find(({ file }) => file === reader)?.text ?? ""), reader).toMatch(KIE_ADDRESS)
    }
  })

  it("the patterns catch what they name (a sample of each)", () => {
    const sample = (src: string) => [{ file: "providers/kie/sample.ts", sf: ts.createSourceFile("sample.ts", src, ts.ScriptTarget.Latest, true) }]
    const unchecked = sample(`async function send(body) { return providerFetch({ provider: "kie", operation: "x" }, url, { method: "POST", body }) }`)
    const [post] = kiePosts(unchecked)
    expect(post?.fn).toBe("send")
    expect(checksBefore(post!.scope, post!.call.getStart())).toBe(false)
    const checked = sample(`async function send(input, declared) { const body = kieSendInert(declared) ? input : await checkKieSend(input, declared); return providerFetch({ provider: "kie" }, url, { method: "POST", body }) }`)
    const [ok] = kiePosts(checked)
    expect(checksBefore(ok!.scope, ok!.call.getStart())).toBe(true)
    expect(kiePosts(sample(`async function poll() { return providerFetch({ provider: "kie" }, url, { headers }) }`))).toEqual([])
    expect(KIE_ADDRESS.test("fetch(`${KIE_API_BASE}/api/v1/jobs/createTask`)")).toBe(true)
    // What the scan cannot read fails closed.
    expect(unreadableFetches(sample(`async function a(meta, init) { return providerFetch(meta, url, init) }`))).toEqual(["providers/kie/sample.ts#a: its supplier is not an object literal the scan can read"])
    expect(unreadableFetches(sample(`async function b(p) { return providerFetch({ provider: p }, url) }`))).toEqual(["providers/kie/sample.ts#b: its supplier is not a string"])
    expect(unreadableFetches(sample(`async function c(init) { return providerFetch({ provider: "kie" }, url, init) }`))).toEqual(["providers/kie/sample.ts#c: its request's init is not an object literal the scan can read"])
    expect(unreadableFetches(sample(`async function d(init) { return providerFetch({ provider: "kie" }, url, { ...init, body }) }`))).toEqual(["providers/kie/sample.ts#d: its request's init is not an object literal the scan can read"])
    expect(unreadableFetches(sample(`async function e(m) { return providerFetch({ provider: "kie" }, url, { method: m, body }) }`))).toEqual(["providers/kie/sample.ts#e: its method is not a string"])
    expect(unreadableFetches(sample(`async function f() { return providerFetch({ provider: "kie", operation: "x" }, url, { method: "POST", body }) }`))).toEqual([])
  })
})
