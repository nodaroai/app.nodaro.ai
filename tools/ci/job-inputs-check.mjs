#!/usr/bin/env node
// tools/ci/job-inputs-check.mjs <job key> [--write]
// Holds a gated job's declared inputs (job-inputs.json) to what its tests
// really reach. A Vitest job: Vitest's own import graph of every test file the
// job runs and of its setup files (tools/test-select/graph.mjs — workspace
// packages resolve to packages/<dir>/dist/, so it needs `npm ci` and the
// built packages), plus every @reads / @test-watches glob on the way. A job
// whose Playwright check drives a page its web server builds with Vite: the
// Playwright config and every file of its test directory (and what they
// import), and each page build as Vite runs it — its module graph, its config
// files and what they declare they read (@reads), and what each stylesheet it
// reaches loads by itself. A file outside the inputs is an error: a PR
// changing it would skip the job. So is a test that reads files without
// declaring what (no @test-watches, no @test-reads-none), unless it is on the
// job's `untaggedScanners`, the ones that predate the rule (decided
// 2026-11-08; the list only shrinks).
// `--write` adds what is missing to job-inputs.json instead (sorted); review
// the diff — a directory glob may read better than a list of its files.
//
// It runs as a step of each such gated job, so it runs exactly when the
// declaration can have gone stale: on every PR that changed an input, and on
// every push. Locally: `node tools/ci/job-inputs-check.mjs remotion` after
// `npm run build:packages`.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { isScanner, parseReads } from "../test-select/annotations.mjs"
import { buildTestGraph } from "../test-select/graph.mjs"
import {
  INPUTS_FILE, isCovered, isGlobCovered, localReach, pageBuilds, playwrightInvocation, playwrightTestDir, requiredInputs, vitestInvocation, workflowJobs,
} from "./job-inputs.mjs"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const readJson = (root, p) => JSON.parse(readFileSync(path.join(root, p), "utf8"))

// The workspace packages `packages/<dir>` depends on, transitively, by dir.
function workspaceDepsOf(root) {
  const manifests = new Map(readdirSync(path.join(root, "packages"))
    .filter((dir) => existsSync(path.join(root, "packages", dir, "package.json")))
    .map((dir) => [dir, readJson(root, `packages/${dir}/package.json`)]))
  const byName = new Map([...manifests].map(([dir, pkg]) => [pkg.name, dir]))
  return (dir) => {
    const seen = new Set()
    const queue = [dir]
    while (queue.length > 0) {
      const pkg = manifests.get(queue.shift())
      for (const name of Object.keys({ ...pkg?.dependencies, ...pkg?.devDependencies, ...pkg?.peerDependencies })) {
        const d = byName.get(name)
        if (d && d !== dir && !seen.has(d)) { seen.add(d); queue.push(d) }
      }
    }
    return [...seen].sort()
  }
}

// Every file under a directory of `root` (its node_modules aside).
function filesUnder(root, dir) {
  const out = []
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (entry.name === "node_modules") continue
    const p = `${dir}/${entry.name}`
    if (entry.isDirectory()) out.push(...filesUnder(root, p))
    else out.push(p)
  }
  return out
}

// The module ids of one Vite build of `projectDir`'s `viteConfig` (null: the
// project's own config), and the files its config loaded. Built as the web
// server builds it: from the project's directory (a stylesheet's class scan
// starts there), with the project's Vite, writing nothing.
async function viteBuildReach(projectDir, viteConfig) {
  const viteManifest = createRequire(path.join(projectDir, "package.json")).resolve("vite/package.json")
  const esm = (entry) => (typeof entry === "string" ? entry : esm(entry.import ?? entry.default))
  const { build } = await import(pathToFileURL(path.join(path.dirname(viteManifest), esm(JSON.parse(readFileSync(viteManifest, "utf8")).exports["."]))).href)
  const ids = new Set()
  let configFiles = []
  const cwd = process.cwd()
  process.chdir(projectDir)
  try {
    await build({
      configFile: viteConfig ? path.join(projectDir, viteConfig) : undefined,
      logLevel: "silent",
      build: { write: false },
      plugins: [{
        name: "job-inputs-reach",
        configResolved(config) { configFiles = config.configFileDependencies },
        generateBundle() { for (const id of this.getModuleIds()) ids.add(id) },
      }],
    })
  } finally {
    process.chdir(cwd)
  }
  return { ids: [...ids], configFiles }
}

// What a job's Playwright check of a Vite-built page reaches: { paths, globs,
// problems }, paths relative to `root` (the repository). The check's own
// files: its config and every file of its test directory, with what they
// import. Each page its web server builds, as Vite builds it: the module graph
// (each file by its real path, so a workspace package linked under
// node_modules counts as its own files; a dependency's file is the lockfile's
// to change; a virtual module, or one no file holds, is made by one of the
// config's files), the config's files (Vite names them by their real paths)
// with what each declares it reads, and what each stylesheet reached loads by
// itself.
export async function pageReach({ project, config }, { root = repoRoot } = {}) {
  const readFile = (p) => {
    const abs = path.join(root, p)
    return existsSync(abs) && statSync(abs).isFile() ? readFileSync(abs, "utf8") : null
  }
  // Vite names files by their real paths: so is the root compared.
  const realRoot = realpathSync(root)
  const inRoot = (abs) => path.relative(realRoot, abs).split(path.sep).join("/")
  const configPath = path.posix.join(project, config ?? "playwright.config.ts")
  const configText = readFile(configPath)
  if (configText === null) throw new Error(`${configPath}, the job's Playwright config, is not there`)
  const builds = pageBuilds(configText)
  if (builds.length === 0) throw new Error(`${configPath} builds no page with Vite — nothing for this check to hold`)
  const testDir = path.posix.normalize(path.posix.join(path.posix.dirname(configPath), playwrightTestDir(configText)))
  const paths = new Set()
  const globs = new Set()
  const problems = []
  const styles = []
  for (const viteConfig of builds) {
    const { ids, configFiles } = await viteBuildReach(path.join(root, project), viteConfig)
    for (const id of ids) {
      const file = id.split("?")[0]
      if (!existsSync(file)) continue
      const real = realpathSync(file)
      if (real.split(path.sep).includes("node_modules")) continue
      const rel = inRoot(real)
      if (rel.startsWith("../")) { problems.push(`the page build of ${configPath} reaches ${real}, outside the repository`); continue }
      paths.add(rel)
      if (rel.endsWith(".css")) styles.push(rel)
    }
    for (const abs of configFiles) {
      const rel = inRoot(abs)
      if (rel.startsWith("../")) { problems.push(`the page build of ${configPath} loads ${abs}, outside the repository`); continue }
      paths.add(rel)
      const source = readFile(rel)
      const { reads, readsNone } = parseReads(source)
      if (reads.length === 0 && !readsNone && isScanner(source)) problems.push(`${rel}, a file of the page build's config, reads files and declares no @reads`)
      for (const g of reads) globs.add(g)
    }
  }
  const local = localReach([configPath, ...filesUnder(root, testDir), ...styles], readFile)
  problems.push(...local.problems)
  for (const p of local.paths) paths.add(p)
  return { paths: [...paths].sort(), globs: [...globs].sort(), problems }
}

// `inputs`: the declaration to hold the job to (job-inputs.json's by default);
// `root`: the repository (this one by default).
export async function checkJob(key, { write = false, inputs, root = repoRoot } = {}) {
  const declaration = readJson(root, INPUTS_FILE)
  if (!declaration.jobs[key]) throw new Error(`${INPUTS_FILE} declares no job "${key}" (it has ${Object.keys(declaration.jobs).join(", ")})`)
  const job = inputs ? { ...declaration.jobs[key], inputs } : declaration.jobs[key]
  const body = workflowJobs(readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8"))[job.job]
  if (!body) throw new Error(`ci.yml has no job ${job.job}`)
  const scriptOf = (dir, name) => readJson(root, `${dir}/package.json`).scripts?.[name] ?? null
  const run = vitestInvocation(body, scriptOf)
  const page = run ? null : playwrightInvocation(body, scriptOf)
  if (!run && !page) throw new Error(`${job.job} runs no Vitest suite and no Playwright check — nothing for this check to hold`)

  const workspaceDeps = workspaceDepsOf(root)
  const problems = []
  const missing = new Set()
  const need = (p, what) => {
    if (p.startsWith("../")) { problems.push(`${what} reaches ${p}, outside the repository`); return }
    for (const n of requiredInputs(p, workspaceDeps)) {
      if (!(n === p ? isCovered(p, job.inputs) : isGlobCovered(n, job.inputs))) missing.add(n)
    }
  }
  let kind
  let count
  if (page) {
    const reach = await pageReach(page, { root })
    problems.push(...reach.problems)
    for (const p of reach.paths) need(p, job.job)
    for (const g of reach.globs) if (!isGlobCovered(g, job.inputs)) missing.add(g)
    // `untaggedScanners` name Vitest test files; a page check has none.
    if (job.untaggedScanners) problems.push(`${key} runs no Vitest suite, so it has no untaggedScanners — remove them from ${INPUTS_FILE}`)
    kind = "page"
    count = reach.paths.length
  } else {
    const tests = await buildTestGraph(root, run.project, { config: run.config, files: run.files, setupFiles: true })
    const scanners = new Set()
    for (const t of tests) {
      const what = t.setup ? `setup file ${t.file}` : t.file
      if (t.always) problems.push(`${what} declares @test-always (${t.always}) — it may read anything, so no input list can hold it`)
      if (t.undeclaredReader) problems.push(`${what} reaches ${t.undeclaredReader}, which reads files and declares no @reads`)
      // A test that reads files (itself or through a test-side helper) and
      // declares neither what (@test-watches) nor that it reads nothing of the
      // repo (@test-reads-none) runs on every change in the suites; in a gated
      // job a change to what it reads would skip it. The ones that predate the
      // rule are the job's `untaggedScanners` (only shrinks).
      if (t.scanner && !t.setup) scanners.add(t.file)
      for (const p of [t.file, ...t.deps]) need(p, what)
      for (const g of [...t.watches, ...t.reads]) if (!isGlobCovered(g, job.inputs)) missing.add(g)
    }
    const known = new Set(job.untaggedScanners ?? [])
    for (const f of [...scanners].sort()) {
      if (!known.has(f)) problems.push(`${f} reads files and declares neither @test-watches nor @test-reads-none — no input list can hold what it reads; declare what it reads`)
    }
    for (const f of [...known].sort()) {
      if (!scanners.has(f)) problems.push(`${f} is in ${key}'s untaggedScanners but is no longer an untagged scanner this job runs — remove it from ${INPUTS_FILE} (the list only shrinks)`)
    }
    kind = "vitest"
    count = tests.filter((t) => !t.setup).length
  }
  if (write && missing.size > 0) {
    declaration.jobs[key] = { ...job, inputs: [...new Set([...job.inputs, ...missing])].sort() }
    writeFileSync(path.join(root, INPUTS_FILE), `${JSON.stringify(declaration, null, 2)}\n`)
  }
  return { job: job.job, kind, tests: count, problems, missing: write ? [] : [...missing].sort(), added: write ? [...missing].sort() : [] }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [key, ...flags] = process.argv.slice(2)
  if (!key) {
    console.error("usage: node tools/ci/job-inputs-check.mjs <job key> [--write]")
    process.exit(2)
  }
  const result = await checkJob(key, { write: flags.includes("--write") })
  for (const p of result.problems) console.log(`::error::${p}`)
  if (result.added.length > 0) console.log(`added to ${INPUTS_FILE} → ${key}:\n  ${result.added.join("\n  ")}`)
  if (result.missing.length > 0) {
    console.log(`::error::${result.job}'s ${result.kind === "page" ? "check and page build" : "tests"} reach ${result.missing.length} path(s) that ${INPUTS_FILE} does not declare as its inputs — a PR changing one would skip the job`)
    console.log(`  ${result.missing.join("\n  ")}`)
    console.log(`Declare them: node tools/ci/job-inputs-check.mjs ${key} --write (after npm run build:packages), then review the diff.`)
  }
  if (result.problems.length > 0 || result.missing.length > 0) process.exit(1)
  console.log(result.kind === "page"
    ? `${result.job}: its check and its page build reach only declared inputs (${result.tests} file(s))`
    : `${result.job}: the ${result.tests} test file(s) reach only declared inputs`)
}
