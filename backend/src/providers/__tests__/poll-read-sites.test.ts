// @test-watches backend/src/**/*.ts
/**
 * Every provider poll loop reads through the shared poll helper
 * (`providers/poll-read.ts`), so a short network drop is ridden out the same
 * way everywhere and a long one ends the loop with a readable error.
 *
 * Two rules, read from the source:
 * - no poll loop keeps the old hand-written read, a `catch` that continues on
 *   a `TimeoutError` and rethrows everything else — a dropped connection
 *   (`TypeError: fetch failed`) escaped that catch and failed the run;
 * - a file that paces poll loops (the KIE cadence `pollDelay(`, or the
 *   helper's `pollPause(`) reads through the helper at least once for every
 *   pause it takes, so a second loop written by hand in a file that already
 *   has one is caught too: its pause has no read to match.
 *
 * A loop paced by a bare timer instead is found from the syntax tree (the
 * third rule, `timerPacedLoops`): an awaited wait inside a loop or inside a
 * function that calls itself — an inline `new Promise(… setTimeout …)`, a
 * function that only makes such a promise or only hands back another wait, the
 * shared `sleep` (lib/sleep.ts, the KIE client's), `timers/promises`, any
 * `.sleep(…)` — every `setInterval`, and a `setTimeout` whose callback calls
 * the function it is armed in. A wait built in another module is followed
 * there (`timerIndex`): imported under any name, re-exported, wrapped, or
 * taken as a namespace. A pause paced by `pollPause` / `pollDelay` is the
 * second rule's. What the third rule finds is either read through the helper
 * or listed in `TIMER_LOOPS_KEPT` with why it is not a provider poll and how
 * many loops its function holds; the list only shrinks. Not covered: a sleep
 * passed in as an argument under another name, and a default import. Replicate's
 * wait is the one provider loop outside: the Replicate SDK reads its status and
 * sends a failed read again by itself.
 */
import { describe, expect, it } from "vitest"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import ts from "typescript"

const PROVIDERS = join(__dirname, "..")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sourceFiles(path)
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : []
  })
}

const FILES = sourceFiles(PROVIDERS).map((path) => ({ rel: relative(PROVIDERS, path), text: readFileSync(path, "utf8") }))

/** The helper's own files: they define the pause and the read, and run no loop. */
const HELPER_FILES = new Set(["poll-read.ts", "kie/poll-delay.ts"])

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0
}

/**
 * Pauses and reads in one file's source. A pause is an AWAITED wait between
 * reads (`await pollPause(…)`, `await sleep(pollDelay(…))`): a file that only
 * adds up `pollDelay` to size a budget polls nothing.
 */
function pacing(text: string): { pauses: number; reads: number } {
  return { pauses: count(text, /\bawait\s+(?:pollPause\(|[\w.]+\(\s*pollDelay\()/g), reads: count(text, /\bpollRead(?:Text)?\(/g) }
}

/** One loop paced by a bare timer: its file, the function it runs in, how it was found. */
interface TimerLoop {
  file: string
  fn: string
  kind: "loop" | "recursion" | "interval" | "re-arm"
}

function isFunctionLike(n: ts.Node): n is ts.FunctionLikeDeclaration {
  return ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n)
}

function isLoop(n: ts.Node): boolean {
  return ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n)
}

function calleeName(call: ts.CallExpression): string | undefined {
  const c = call.expression
  if (ts.isIdentifier(c)) return c.text
  if (ts.isPropertyAccessExpression(c)) return c.name.text
  return undefined
}

/** What a timer promise's executor may call besides its own resolve / reject. */
const TIMER_EXECUTOR_CALLS = new Set(["setTimeout", "clearTimeout", "unref", "addEventListener", "removeEventListener"])

/**
 * `new Promise((resolve) => setTimeout(resolve, ms))`: a promise only a timer
 * settles. Its executor calls `setTimeout` and nothing but its own settlers and
 * the timer's plumbing (an abortable wait included); a promise that also does
 * work (spawns a process, opens a socket) and arms a time limit is not a wait.
 */
function isTimerPromise(e: ts.Node): boolean {
  if (!ts.isNewExpression(e) || !ts.isIdentifier(e.expression) || e.expression.text !== "Promise") return false
  const executor = e.arguments?.[0]
  if (!executor || !(ts.isArrowFunction(executor) || ts.isFunctionExpression(executor))) return false
  const settlers = new Set(executor.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : "")))
  let timer = false
  let other = false
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const name = calleeName(n)
      if (name === "setTimeout") timer = true
      else if (name === undefined || (!TIMER_EXECUTOR_CALLS.has(name) && !settlers.has(name))) other = true
    }
    ts.forEachChild(n, visit)
  }
  visit(executor.body)
  return timer && !other
}

function nameOf(fn: ts.FunctionLikeDeclaration | undefined): string {
  if (!fn) return "<module>"
  if (fn.name && (ts.isIdentifier(fn.name) || ts.isPrivateIdentifier(fn.name))) return fn.name.text
  const p = fn.parent
  if (p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && ts.isIdentifier(p.name)) return p.name.text
  return "<anonymous>"
}

function enclosingFunction(n: ts.Node): ts.FunctionLikeDeclaration | undefined {
  let p = n.parent
  while (p && !isFunctionLike(p)) p = p.parent
  return p
}

function insideLoop(n: ts.Node): boolean {
  for (let p = n.parent; p && !isFunctionLike(p); p = p.parent) if (isLoop(p)) return true
  return false
}

/** Whether `body` calls the function named `name` (a nested function of the same name is its own). */
function callsByName(body: ts.Node, name: string, self: ts.Node): boolean {
  let found = false
  const visit = (n: ts.Node): void => {
    if (found || (n !== self && isFunctionLike(n) && nameOf(n) === name)) return
    if (ts.isCallExpression(n)) {
      const c = n.expression
      if ((ts.isIdentifier(c) && c.text === name) || (ts.isPropertyAccessExpression(c) && c.expression.kind === ts.SyntaxKind.ThisKeyword && c.name.text === name)) found = true
    }
    ts.forEachChild(n, visit)
  }
  visit(body)
  return found
}

/** The backend's source folder: a relative import may name a module anywhere in it. */
const SRC = join(__dirname, "..", "..")

/** A module's source text by its absolute path, or undefined when there is no such file. */
type ReadModule = (path: string) => string | undefined

function readModule(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8")
  } catch {
    return undefined
  }
}

/**
 * The file a relative module specifier names from `fromFile` (`./x.js` is
 * `./x.ts`); undefined for a package, and for a file outside the backend's
 * source folder (the files this test reads are the ones it declares).
 */
function resolveModule(fromFile: string, spec: string): string | undefined {
  if (!spec.startsWith(".")) return undefined
  const base = resolve(dirname(fromFile), spec)
  if (!base.startsWith(SRC + sep)) return undefined
  return base.endsWith(".js") ? `${base.slice(0, -3)}.ts` : base.endsWith(".ts") ? base : `${base}.ts`
}

/**
 * Modules whose `sleep` is a timer the tree cannot tell is one: the shared one
 * (it takes an abort signal) and the KIE client's (it waits on a drain).
 */
const KNOWN_TIMER_EXPORTS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [join(SRC, "lib/sleep.ts"), new Set(["sleep"])],
  [join(SRC, "providers/kie/client.ts"), new Set(["sleep"])],
])

const NO_TIMERS: ReadonlySet<string> = new Set()

/**
 * Each module a source imports or re-exports from, and the names it takes
 * (`*` for all), read from the text without parsing it: the cheap test before
 * a parse. A default import is not followed.
 */
const MODULE_REF = /\b(?:import|export)\s+(?:type\s+)?(?:\{([^}]*)\}|\*(?:\s+as\s+\w+)?)\s*from\s*["']([^"']+)["']/g

function moduleRefs(text: string): Array<{ spec: string; names: readonly string[] | "*" }> {
  return [...text.matchAll(MODULE_REF)].map((m) => ({
    spec: m[2] ?? "",
    names: m[1] === undefined ? "*" : m[1].split(",").map((n) => (n.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0] ?? "").trim()).filter(Boolean),
  }))
}

/** The names in one source that are a timer wait: its own, and a namespace import's (`t.wait`). */
interface TimerNames {
  locals: Set<string>
  namespaces: Map<string, ReadonlySet<string>>
}

/** A wait the poll pacing rule already counts: `pollPause(…)`, `sleep(pollDelay(…))`. */
function pacedByHelper(call: ts.CallExpression): boolean {
  if (calleeName(call) === "pollPause") return true
  const [first] = call.arguments
  return first !== undefined && ts.isCallExpression(first) && calleeName(first) === "pollDelay"
}

/** Whether an expression is a bare timer wait: a timer promise, a timer named in the source, or any `.sleep(…)`. */
function isTimerWait(e: ts.Expression, names: TimerNames): boolean {
  if (isTimerPromise(e)) return true
  if (!ts.isCallExpression(e) || pacedByHelper(e)) return false
  const c = e.expression
  if (ts.isIdentifier(c)) return names.locals.has(c.text)
  if (!ts.isPropertyAccessExpression(c)) return false
  if (c.name.text === "sleep") return true
  return ts.isIdentifier(c.expression) && (names.namespaces.get(c.expression.text)?.has(c.name.text) ?? false)
}

function unwrap(e: ts.Expression): ts.Expression {
  let cur = e
  while (ts.isParenthesizedExpression(cur) || ts.isAwaitExpression(cur)) cur = cur.expression
  return cur
}

/**
 * A function whose only work is a wait: it makes a timer promise
 * (`const wait = (ms) => new Promise(r => setTimeout(r, ms))`), or it only
 * hands back another timer's wait (`function nap(ms) { return sleep(ms) }`).
 */
function onlyWaits(fn: ts.FunctionLikeDeclaration, names: TimerNames): boolean {
  const body = fn.body
  if (!body) return false
  if (!ts.isBlock(body)) return isTimerWait(unwrap(body), names)
  const only = body.statements[0]
  if (body.statements.length !== 1 || only === undefined) return false
  const e = ts.isReturnStatement(only) ? only.expression : ts.isExpressionStatement(only) ? only.expression : undefined
  return e !== undefined && isTimerWait(unwrap(e), names)
}

/**
 * Resolves timer names across modules: a wait built in one module and imported
 * into another under any name, re-exported, or wrapped (`TimerIndex.names`), and
 * whether a source imports one at all (`importsTimer`, the test before a parse).
 * Modules are read on demand and cached by path.
 */
function timerIndex(read: ReadModule) {
  const exportsCache = new Map<string, ReadonlySet<string>>()
  const parsed = new Map<string, { text: string; sf: ts.SourceFile }>()

  /** One parse per file and text, shared by the export lookups and the loop search. */
  function parse(path: string, text: string): ts.SourceFile {
    const kept = parsed.get(path)
    if (kept?.text === text) return kept.sf
    const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
    parsed.set(path, { text, sf })
    return sf
  }

  /** The timer names a module specifier gives an importer. */
  function importedTimers(fromFile: string, spec: string): ReadonlySet<string> {
    if (/^(node:)?timers\/promises$/.test(spec)) return new Set(["setTimeout"])
    const path = resolveModule(fromFile, spec)
    return path ? exportsOf(path) : NO_TIMERS
  }

  function importsTimer(file: string, text: string): boolean {
    return moduleRefs(text).some(({ spec, names }) => {
      const timers = importedTimers(file, spec)
      return timers.size > 0 && (names === "*" || names.some((n) => timers.has(n)))
    })
  }

  /** The names a module exports that are a timer wait. A module in an import cycle reads as none while it is read. */
  function exportsOf(path: string): ReadonlySet<string> {
    const cached = exportsCache.get(path)
    if (cached) return cached
    const known = KNOWN_TIMER_EXPORTS.get(path) ?? NO_TIMERS
    exportsCache.set(path, known)
    const text = read(path)
    // A module exports a timer only when it makes one (a promise a timer
    // settles, `timers/promises`) or takes one from a module that does.
    if (text === undefined) return known
    const makesOne = (/\bnew Promise\b/.test(text) && /\bsetTimeout\b/.test(text)) || /timers\/promises/.test(text)
    if (!makesOne && !importsTimer(path, text)) return known
    const sf = parse(path, text)
    const { locals } = names(sf, path)
    const exported = new Set(known)
    for (const st of sf.statements) {
      const isExported = ts.canHaveModifiers(st) && (ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false)
      if (isExported && ts.isFunctionDeclaration(st) && st.name && locals.has(st.name.text)) exported.add(st.name.text)
      if (isExported && ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && locals.has(d.name.text)) exported.add(d.name.text)
      }
      if (!ts.isExportDeclaration(st) || st.isTypeOnly) continue
      const source = st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) ? importedTimers(path, st.moduleSpecifier.text) : locals
      if (!st.exportClause) for (const n of source) exported.add(n)
      else if (ts.isNamedExports(st.exportClause)) {
        for (const el of st.exportClause.elements) if (source.has((el.propertyName ?? el.name).text)) exported.add(el.name.text)
      }
    }
    exportsCache.set(path, exported)
    return exported
  }

  /** The names in one parsed source that are a timer wait (see the header). */
  function names(sf: ts.SourceFile, file: string): TimerNames {
    const found: TimerNames = { locals: new Set(), namespaces: new Map() }
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.importClause?.isTypeOnly) continue
      const timers = importedTimers(file, st.moduleSpecifier.text)
      const bindings = st.importClause?.namedBindings
      if (timers.size === 0 || !bindings) continue
      if (ts.isNamespaceImport(bindings)) found.namespaces.set(bindings.name.text, timers)
      else for (const el of bindings.elements) if (timers.has((el.propertyName ?? el.name).text)) found.locals.add(el.name.text)
    }
    // Local waits, until none is added (a wrapper of a wrapper), and a name
    // given a timer as its value or default (`sleep = defaultSleep`). The
    // nodes that can name one are gathered once; the passes run over them.
    const fns: ts.FunctionLikeDeclaration[] = []
    const aliases: Array<{ name: string; from: string }> = []
    const gather = (n: ts.Node): void => {
      if (isFunctionLike(n) && !nameOf(n).startsWith("<")) fns.push(n)
      else if ((ts.isParameter(n) || ts.isVariableDeclaration(n) || ts.isBindingElement(n)) && ts.isIdentifier(n.name) && n.initializer && ts.isIdentifier(n.initializer)) aliases.push({ name: n.name.text, from: n.initializer.text })
      ts.forEachChild(n, gather)
    }
    gather(sf)
    for (let added = true; added; ) {
      added = false
      for (const fn of fns) {
        const name = nameOf(fn)
        if (!found.locals.has(name) && onlyWaits(fn, found)) {
          found.locals.add(name)
          added = true
        }
      }
      for (const a of aliases) {
        if (!found.locals.has(a.name) && found.locals.has(a.from)) {
          found.locals.add(a.name)
          added = true
        }
      }
    }
    return found
  }

  return { names, importsTimer, parse }
}

/** The index over the real source tree. */
const TIMERS = timerIndex(readModule)

/** Whether a provider file can pace a loop with a timer: it names one, or imports one under any name. */
function mayPaceWithTimer(rel: string, text: string, index = TIMERS): boolean {
  return /setTimeout|setInterval|\bsleep\b/.test(text) || index.importsTimer(join(PROVIDERS, rel), text)
}

/** The loops of one provider file (`file` relative to `providers/`) paced by a bare timer (see the header). */
function timerPacedLoops(file: string, text: string, index = TIMERS): TimerLoop[] {
  const sf = index.parse(join(PROVIDERS, file), text)
  const names = index.names(sf, join(PROVIDERS, file))

  const found: TimerLoop[] = []
  const visit = (n: ts.Node): void => {
    if (ts.isAwaitExpression(n)) {
      let e: ts.Expression = n.expression
      while (ts.isParenthesizedExpression(e)) e = e.expression
      if (isTimerWait(e, names)) {
        const fn = enclosingFunction(n)
        if (insideLoop(n)) found.push({ file, fn: nameOf(fn), kind: "loop" })
        else if (fn?.body && !nameOf(fn).startsWith("<") && callsByName(fn.body, nameOf(fn), fn)) found.push({ file, fn: nameOf(fn), kind: "recursion" })
      }
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const fn = enclosingFunction(n)
      if (n.expression.text === "setInterval") found.push({ file, fn: nameOf(fn), kind: "interval" })
      const callback = n.arguments[0]
      if (n.expression.text === "setTimeout" && callback && fn && !nameOf(fn).startsWith("<")) {
        const rearms = ts.isIdentifier(callback) ? callback.text === nameOf(fn) : (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && callsByName(callback.body, nameOf(fn), fn)
        if (rearms) found.push({ file, fn: nameOf(fn), kind: "re-arm" })
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return found
}

/**
 * The timer-paced loops in `providers/` that are not provider polls, by
 * `file::function`, with how many loops the rule finds in that function and
 * why they are kept. The count is pinned, so a new loop written inside a listed
 * function fails like one anywhere else. The list only shrinks: a new entry, or
 * a higher count, needs a reason a reviewer accepts, never a poll loop that
 * should read through `pollRead`.
 */
const TIMER_LOOPS_KEPT: Readonly<Record<string, { loops: number; why: string }>> = {
  "apify/site-capture-page.ts::scrollThroughPage": { loops: 1, why: "stringified and run in the scraped page on the scraping service: paces its own scrolling" },
  "apify/site-capture-page.ts::runCapture": { loops: 2, why: "stringified and run on the scraping service: settles the page between its own screenshots" },
  "egress.ts::fetchClassified": { loops: 1, why: "the pause before re-sending a request that never left this machine (two re-sends), not a poll" },
  "kie/nemotron-transcribe.ts::readNemotronResultFile": { loops: 1, why: "re-reads a finished task's result file three times with backoff; its failure is handled (the text falls back), not a status poll" },
  "nodaro/index.ts::registerNodaroCloudProviderWithRetry": { loops: 1, why: "boot-time retry of reading this install's own connection state (database), not a provider read" },
  "rss/parser.ts::fetchRssItems": { loops: 1, why: "retries one feed fetch inside a single time budget, classified per answer; not a status poll" },
  "video/ffmpeg-shortage-retry.ts::retryOnShortage": { loops: 1, why: "retries a local ffmpeg spawn the kernel refused for a thread or process; no network" },
  "video/ffmpeg-memory-gate.ts::startHeartbeat": { loops: 1, why: "local memory heartbeat (setInterval) for ffmpeg admission; no network" },
  "video/ffmpeg-stall-watchdog.ts::watchForStall": { loops: 1, why: "local watchdog (setInterval) over a running ffmpeg's progress; no network" },
  "index.ts::watchProviderCredentials": { loops: 1, why: "refreshes this install's saved provider keys from the database (setInterval); not a provider read" },
}

/** The old shape: a catch that continues on a TimeoutError (and so rethrows a dropped connection). */
const RAW_TIMEOUT_CONTINUE = /name === "TimeoutError"\)\s*(?:\{[^}]*?\bcontinue\b|continue\b)/

describe("provider poll loops read through the shared poll helper", () => {
  it("finds the poll loops it guards", () => {
    const paced = FILES.filter((f) => !HELPER_FILES.has(f.rel) && pacing(f.text).pauses > 0).map((f) => f.rel)
    expect(paced.length).toBeGreaterThanOrEqual(10)
    expect(paced).toEqual(expect.arrayContaining(["heygen/video.ts", "heygen/cinematic.ts", "elevenlabs/dubbing.ts", "fal/client.ts"]))
  })

  it("no poll loop keeps the hand-written TimeoutError-continue read", () => {
    const offenders = FILES.filter((f) => f.rel !== "poll-read.ts" && RAW_TIMEOUT_CONTINUE.test(f.text)).map((f) => f.rel)
    expect(offenders, "read through pollRead / pollReadText (providers/poll-read.ts) instead").toEqual([])
  })

  it("every file that paces poll loops reads through the helper once for every pause", () => {
    const offenders = FILES.filter((f) => {
      if (HELPER_FILES.has(f.rel)) return false
      const { pauses, reads } = pacing(f.text)
      return pauses > reads
    }).map((f) => `${f.rel} (${pacing(f.text).pauses} pauses, ${pacing(f.text).reads} reads)`)
    expect(offenders, "read each loop through pollRead / pollReadText (providers/poll-read.ts), and pause once per loop").toEqual([])
  })

  it("the count catches a second loop written by hand beside one that reads through the helper", () => {
    const one = `
      const drops = pollDrops()
      while (true) {
        await pollPause(1000)
        const read = await pollRead(drops, call, () => status())
        if (read === POLL_MISSED) continue
      }`
    const two = `${one}
      while (true) {
        await pollPause(1000)
        const res = await providerFetch(call, url, {})
      }`
    expect(pacing(one).pauses > pacing(one).reads).toBe(false)
    expect(pacing(two).pauses > pacing(two).reads).toBe(true)
    // The KIE loops' pause counts too; a budget that only adds the waits up does not.
    expect(pacing("if (attempts > 1) await sleep(pollDelay(attempts))").pauses).toBe(1)
    expect(pacing("for (let a = 1; a <= n; a++) ms += pollDelay(a)").pauses).toBe(0)
  })

  // It parses every provider file that can pace a loop with a timer and each
  // module that may build one it imports (about 65 files): a whole-tree scan.
  it("a loop paced by a bare timer reads through the helper, or is listed with why it is not a provider poll", { timeout: scaledTimeout(15_000) }, () => {
    // Only a file that names a timer, or imports one under any name, can pace a loop with one (parsing every file is slow).
    const found = FILES.filter((f) => !HELPER_FILES.has(f.rel) && mayPaceWithTimer(f.rel, f.text)).flatMap((f) => timerPacedLoops(f.rel, f.text))
    const counts = new Map<string, number>()
    for (const l of found) counts.set(`${l.file}::${l.fn}`, (counts.get(`${l.file}::${l.fn}`) ?? 0) + 1)
    const unlisted = found.filter((l) => !Object.hasOwn(TIMER_LOOPS_KEPT, `${l.file}::${l.fn}`)).map((l) => `${l.file}::${l.fn} (${l.kind})`)
    expect(unlisted, "read the loop through pollRead / pollReadText and pace it with pollPause (providers/poll-read.ts)").toEqual([])
    // Each entry still names the loops the rule finds there, no more and no fewer:
    // a fixed one leaves the list, and a new loop inside a listed function fails.
    const byKey = (entries: Iterable<[string, number]>) => Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)))
    expect(byKey(counts), "a listed function holds exactly the loops it was listed with").toEqual(byKey(Object.entries(TIMER_LOOPS_KEPT).map(([k, v]) => [k, v.loops])))
    // The list only shrinks.
    expect(Object.keys(TIMER_LOOPS_KEPT).length).toBeLessThanOrEqual(10)
    expect(Object.values(TIMER_LOOPS_KEPT).reduce((sum, v) => sum + v.loops, 0)).toBeLessThanOrEqual(11)
  })

  it("a second loop inside a listed function is counted", () => {
    const one = `async function fetchClassified() { for (;;) { try { return await send() } catch { await sleep(5) } } }`
    const two = `async function fetchClassified() { for (;;) { try { return await send() } catch { await sleep(5) } }\n  while (x) await new Promise((r) => setTimeout(r, 5)) }`
    const head = `import { sleep } from "../lib/sleep.js"\n`
    expect(timerPacedLoops("egress.ts", head + one)).toHaveLength(1)
    expect(timerPacedLoops("egress.ts", head + two)).toHaveLength(2)
  })

  it("a wait imported under another name is resolved through the module that builds it", () => {
    const modules: Record<string, string> = {
      [join(PROVIDERS, "x/waits.ts")]: `export const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))`,
      [join(PROVIDERS, "x/again.ts")]: `export { pause as hold } from "./waits.js"`,
      [join(PROVIDERS, "x/nap.ts")]: `import { sleep } from "../../lib/sleep.js"\nexport async function nap(ms: number) { await sleep(ms) }`,
      [join(PROVIDERS, "x/all.ts")]: `export * from "./waits.js"`,
      [join(PROVIDERS, "x/none.ts")]: `export const label = (ms: number) => String(ms)`,
    }
    const index = timerIndex((path) => modules[path])
    const kinds = (text: string) => timerPacedLoops("x/y.ts", text, index).map((l) => `${l.fn}:${l.kind}`)
    const loop = (name: string) => `async function poll() { for (;;) await ${name}(5) }`
    // A wait built in another module, renamed on import, re-exported, wrapped, re-exported whole, or taken as a namespace.
    expect(kinds(`import { pause as wait } from "./waits.js"\n${loop("wait")}`)).toEqual(["poll:loop"])
    expect(kinds(`import { hold } from "./again.js"\n${loop("hold")}`)).toEqual(["poll:loop"])
    expect(kinds(`import { nap } from "./nap.js"\n${loop("nap")}`)).toEqual(["poll:loop"])
    expect(kinds(`import { pause } from "./all.js"\n${loop("pause")}`)).toEqual(["poll:loop"])
    expect(kinds(`import * as t from "./waits.js"\nasync function poll() { for (;;) await t.pause(5) }`)).toEqual(["poll:loop"])
    // A wrapper written in the file itself is a timer too.
    expect(kinds(`import { sleep as zz } from "../../lib/sleep.js"\nconst backoff = (i: number) => zz(1000 * i)\n${loop("backoff")}`)).toEqual(["poll:loop"])
    // A name that is not a timer stays one that is not.
    expect(kinds(`import { label } from "./none.js"\n${loop("label")}`)).toEqual([])
    // The file test before a parse finds the import although the file names no timer itself.
    const renamed = `import { pause as wait } from "./waits.js"\n${loop("wait")}`
    expect(/setTimeout|setInterval|\bsleep\b/.test(renamed)).toBe(false)
    expect(mayPaceWithTimer("x/y.ts", renamed, index)).toBe(true)
    expect(mayPaceWithTimer("x/y.ts", `import { label } from "./none.js"`, index)).toBe(false)
  })

  it("the tree rule catches every bare-timer shape, and leaves the helper's pauses to the count", () => {
    const kinds = (text: string) => timerPacedLoops("x/y.ts", text).map((l) => `${l.fn}:${l.kind}`)
    // An inline timer promise in a loop.
    expect(kinds(`async function poll() { while (true) { await new Promise((r) => setTimeout(r, 1000)); await read() } }`)).toEqual(["poll:loop"])
    // A local wait, the shared sleep, timers/promises, an injected .sleep.
    expect(kinds(`const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))\nasync function poll() { for (;;) await wait(5) }`)).toEqual(["poll:loop"])
    expect(kinds(`import { sleep } from "../../lib/sleep.js"\nasync function poll() { do { await sleep(5) } while (x) }`)).toEqual(["poll:loop"])
    expect(kinds(`import { setTimeout as delay } from "node:timers/promises"\nasync function poll() { for (const a of as) await delay(5) }`)).toEqual(["poll:loop"])
    expect(kinds(`async function poll(deps: Deps) { while (x) await deps.sleep(5) }`)).toEqual(["poll:loop"])
    expect(kinds(`async function boot({ sleep = defaultSleep } = {}) { for (;;) await sleep(5) }\nconst defaultSleep = (ms: number) => new Promise((r) => setTimeout(r, ms))`)).toEqual(["boot:loop"])
    // Recursion with a delay, a re-armed timer, an interval.
    expect(kinds(`async function poll(): Promise<void> { await new Promise((r) => setTimeout(r, 5)); if (!(await done())) return poll() }`)).toEqual(["poll:recursion"])
    expect(kinds(`function tick() { void read(); setTimeout(() => tick(), 5000) }`)).toEqual(["tick:re-arm"])
    expect(kinds(`function start() { setInterval(async () => { await read() }, 5000) }`)).toEqual(["start:interval"])
    // The helper's pauses are the count's (the second rule), not this one's.
    expect(kinds(`async function poll() { while (true) { await pollPause(1000); await pollRead(d, c, r) } }`)).toEqual([])
    const kie = `import { sleep } from "./client.js"\nasync function poll() { for (;;) await sleep(pollDelay(1)) }\nasync function backoff() { for (;;) await sleep(1000) }`
    expect(timerPacedLoops("kie/z.ts", kie).map((l) => `${l.fn}:${l.kind}`)).toEqual(["backoff:loop"])
    // A one-off wait, a timeout race and a function that only contains a timer are not loops.
    expect(kinds(`async function once() { await new Promise((r) => setTimeout(r, 5)) }`)).toEqual([])
    expect(kinds(`async function race() { for (;;) await Promise.race([read(), new Promise((_, j) => setTimeout(j, 5))]) }`)).toEqual([])
    expect(kinds(`async function run() { const t = setTimeout(() => kill(), 5); await work(); clearTimeout(t) }\nasync function loop() { for (;;) await run() }`)).toEqual([])
  })

  it("the rule catches the old shape", () => {
    const old = `    } catch (err) {
      if (err instanceof DOMException && err.name === "TimeoutError") {
        console.warn("timeout, retrying...")
        continue
      }
      throw err
    }`
    expect(RAW_TIMEOUT_CONTINUE.test(old)).toBe(true)
    expect(RAW_TIMEOUT_CONTINUE.test(`if (err instanceof DOMException && err.name === "TimeoutError") continue`)).toBe(true)
  })
})
