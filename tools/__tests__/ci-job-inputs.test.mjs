// tools/__tests__/ci-job-inputs.test.mjs
// The CI job gate (tools/ci/, decided 2026-10-20): six jobs run on a PR only
// when one of their declared inputs changed (Media E2E joined them 2026-11-08,
// the Agent Dialog Browser Check 2026-12-14). These tests hold the gate's
// decisions, its wiring in ci.yml, and the declaration to the tree — the
// scripts and SQL each job's steps run. What a job's Vitest suite, or its
// Playwright check and the page that check builds, reaches is held by
// tools/ci/job-inputs-check.mjs, a step of each such job; a test here runs it
// too when this checkout has the install and the build.
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { WAIT_TURN_MS, WAIT_TURNS } from "../test-select/ci-mode.mjs"
import { matchesAny } from "../test-select/glob.mjs"
import {
  cssLoads, gateJobs, isCovered, isGlobCovered, loadJobInputs, localReach, pageBuilds, playwrightInvocation, playwrightTestDir, staticJobReach, vitestInvocation, workflowJobs,
} from "../ci/job-inputs.mjs"

const root = fileURLToPath(new URL("../../", import.meta.url))
const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 }).split("\n").filter(Boolean)
const trackedSet = new Set(tracked)
const read = (p) => (trackedSet.has(p) && existsSync(path.join(root, p)) ? readFileSync(path.join(root, p), "utf8") : null)
const workflow = read(".github/workflows/ci.yml")
const jobs = workflowJobs(workflow)
const declared = loadJobInputs()
const KEYS = ["remotion", "characterize", "migrations", "ffmpeg_ledger", "media_e2e", "agent_dialog"]
const scriptOf = (dir, name) => JSON.parse(read(`${dir}/package.json`)).scripts?.[name] ?? null

const pr = (files, baseRef = "dev") => gateJobs({ event: "pull_request", baseRef, files, jobs: declared })
const running = (d) => Object.keys(d.outputs).filter((k) => d.outputs[k]).sort()

// ── the declaration ─────────────────────────────────────────────────────

test("the gated jobs are declared, each naming a ci.yml job", () => {
  assert.deepEqual(Object.keys(declared).sort(), [...KEYS].sort())
  for (const [key, job] of Object.entries(declared)) {
    assert.ok(jobs[job.job], `${key}: ci.yml has no job ${job.job}`)
    assert.ok(Array.isArray(job.inputs) && job.inputs.length > 0, key)
    assert.deepEqual(job.inputs, [...new Set(job.inputs)].sort(), `${key}: inputs sorted, no duplicates`)
    assert.deepEqual(Object.keys(job).filter((k) => !["job", "inputs", "untaggedScanners"].includes(k)), [], key)
    // The tests that read files they do not declare, from before the rule
    // (tools/ci/job-inputs-check.mjs holds each to the graph): tracked tests, sorted.
    const scanners = job.untaggedScanners ?? []
    assert.deepEqual(scanners, [...new Set(scanners)].sort(), `${key}: untaggedScanners sorted, no duplicates`)
    for (const f of scanners) assert.ok(trackedSet.has(f) && /\.test\.[cm]?[jt]sx?$/.test(f), `${key}: ${f} is not a tracked test file`)
  }
  // The newest job declares everything its tests read.
  assert.equal(declared.media_e2e.untaggedScanners, undefined)
})

test("every input names something in the tree: a literal path is tracked, a glob matches a tracked file", () => {
  for (const [key, job] of Object.entries(declared)) {
    for (const input of job.inputs) {
      if (/[*?{]/.test(input)) assert.ok(tracked.some((f) => matchesAny(f, [input])), `${key}: ${input} matches no tracked file`)
      else assert.ok(trackedSet.has(input), `${key}: ${input} is not tracked — renamed or removed? Update tools/ci/job-inputs.json`)
    }
  }
})

// ── the gate's decisions ────────────────────────────────────────────────

// A tracked input of `key` that no other job declares.
const ownInput = (key) => tracked.find((f) => matchesAny(f, declared[key].inputs)
  && KEYS.every((k) => k === key || !matchesAny(f, declared[k].inputs)) && !isCovered(f, []))

test("a change only inside one job's inputs runs that job alone", () => {
  for (const key of KEYS) {
    const file = ownInput(key)
    assert.ok(file, `${key} has no input of its own`)
    const d = pr([file, "frontend/src/main.tsx"])
    assert.deepEqual(running(d), [key], `${file}`)
    assert.match(d.reasons[key], new RegExp(`^${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} is one of its inputs$`))
  }
})

test("an unrelated change runs none of them", () => {
  for (const files of [["frontend/src/main.tsx"], ["docs/nodes/README.md", "backend/src/routes/health.ts"], []]) {
    const d = pr(files)
    assert.deepEqual(running(d), [], files.join(", "))
    for (const k of KEYS) assert.equal(d.reasons[k], "no input of this job changed")
  }
})

test("a shared input runs every job that reaches it", () => {
  assert.deepEqual(running(pr(["packages/shared/src/index.ts"])), ["agent_dialog", "characterize", "ffmpeg_ledger", "media_e2e", "remotion"])
  // the dialog's English and Hebrew strings are what its browser check lays out
  assert.deepEqual(running(pr(["frontend/src/lib/i18n/he.ts"])), ["agent_dialog"])
  assert.deepEqual(running(pr(["supabase/migrations/001_x.sql"])), ["migrations"])
})

test("a global trigger, or the gate itself, runs all of them", () => {
  for (const f of ["package-lock.json", "backend/package.json", ".github/workflows/ci.yml", ".github/actions/restore-ci-build/action.yml",
    "Dockerfile", "tools/install-pinned-ffmpeg.sh", "backend/vitest.characterize.config.ts", "tools/test-select/glob.mjs",
    "backend/vitest.media-e2e.config.ts", "backend/src/test/media-e2e-files.json",
    "tools/ci/job-inputs.json", "tools/ci/job-gate.mjs"]) {
    const d = pr(["frontend/src/main.tsx", f])
    assert.deepEqual(running(d), [...KEYS].sort(), f)
    assert.equal(d.reasons.remotion, `${f} can affect every gated job`)
  }
})

test("a push, a PR into main, an unreadable or oversized diff: every job runs", () => {
  for (const event of ["push", "workflow_dispatch", undefined]) {
    assert.deepEqual(running(gateJobs({ event, baseRef: "", files: [], jobs: declared })), [...KEYS].sort(), String(event))
  }
  assert.deepEqual(running(pr(["frontend/src/main.tsx"], "main")), [...KEYS].sort())
  assert.deepEqual(running(pr(null)), [...KEYS].sort())
  assert.deepEqual(running(pr(Array.from({ length: 2900 }, (_, i) => `frontend/src/f${i}.ts`))), [...KEYS].sort())
  // a PR into any other branch (a stacked PR) is gated like one into dev
  assert.deepEqual(running(pr(["frontend/src/main.tsx"], "feat/x")), [])
})

// ── the gate as the Diff Gate runs it ───────────────────────────────────

// The Diff Gate checks out only these directories, with no npm install: the
// gate must load from them alone, and must stay correct when it cannot.
const SPARSE = workflow.match(/sparse-checkout: \|\n((?: {12}\S.*\n)+)/)?.[1].trim().split(/\s+/)

function runGate({ files, ghFails = false, env = {} }) {
  const dir = mkdtempSync(path.join(tmpdir(), "job-gate-"))
  try {
    for (const d of SPARSE) cpSync(path.join(root, d), path.join(dir, d), { recursive: true })
    const bin = path.join(dir, "bin")
    mkdirSync(bin)
    writeFileSync(path.join(bin, "gh"), ghFails
      ? "#!/bin/sh\necho 'HTTP 502' >&2\nexit 1\n"
      : `#!/bin/sh\nprintf '%s\\n' "$*" > "${path.join(dir, "gh-args")}"\ncat "${path.join(dir, "files.txt")}"\n`)
    chmodSync(path.join(bin, "gh"), 0o755)
    writeFileSync(path.join(dir, "files.txt"), files.join("\n"))
    const out = path.join(dir, "out")
    const r = spawnSync(process.execPath, ["tools/ci/job-gate.mjs"], { cwd: dir, encoding: "utf8", env: {
      PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: out, EVENT_NAME: "pull_request", BASE_REF: "dev", REPO: "o/r", PR_NUMBER: "7", ...env,
    } })
    assert.equal(r.status, 0, r.stderr)
    const outputs = Object.fromEntries(readFileSync(out, "utf8").trim().split("\n").map((l) => l.split("=")))
    const ghArgs = existsSync(path.join(dir, "gh-args")) ? readFileSync(path.join(dir, "gh-args"), "utf8") : ""
    return { outputs, ghArgs, stdout: r.stdout }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test("the Diff Gate's sparse checkout holds everything the gate loads", () => {
  assert.deepEqual(SPARSE, ["tools/test-select", "tools/ci"])
  const r = runGate({ files: ["frontend/src/main.tsx", ownInput("migrations")] })
  assert.deepEqual(r.outputs, { remotion: "false", characterize: "false", migrations: "true", ffmpeg_ledger: "false", media_e2e: "false", agent_dialog: "false" })
  // renames count under both names: a move out of a job's inputs runs it
  assert.match(r.ghArgs, /pulls\/7\/files --paginate --jq \.\[\] \| \.filename, \(\.previous_filename \/\/ empty\)/)
})

test("a gate that cannot read the diff runs every job; a push never asks", () => {
  const failed = runGate({ files: [], ghFails: true })
  assert.deepEqual(failed.outputs, { remotion: "true", characterize: "true", migrations: "true", ffmpeg_ledger: "true", media_e2e: "true", agent_dialog: "true" })
  assert.match(failed.stdout, /could not list the PR's files/)
  const push = runGate({ files: ["frontend/src/main.tsx"], env: { EVENT_NAME: "push", BASE_REF: "" } })
  assert.deepEqual(push.outputs, { remotion: "true", characterize: "true", migrations: "true", ffmpeg_ledger: "true", media_e2e: "true", agent_dialog: "true" })
  assert.equal(push.ghArgs, "")
})

// ── the wiring in ci.yml ────────────────────────────────────────────────

test("the Diff Gate emits one output per declared job, from a step that cannot fail it", () => {
  const gate = jobs.changes
  for (const key of KEYS) assert.match(gate, new RegExp(`^      ${key}: \\$\\{\\{ steps\\.jobs\\.outputs\\.${key} \\}\\}$`, "m"), key)
  const step = gate.match(/- name: Decide the gated jobs\n((?: {8}.*\n)+)/)?.[1]
  assert.ok(step, "the gate step moved")
  assert.match(step, /^ {8}id: jobs$/m)
  assert.match(step, /^ {8}continue-on-error: true$/m)
  assert.match(step, /^ {8}run: node tools\/ci\/job-gate\.mjs$/m)
  for (const v of ["GH_TOKEN", "EVENT_NAME", "REPO", "PR_NUMBER", "BASE_REF"]) assert.match(step, new RegExp(`^ {10}${v}: `, "m"), v)
  assert.ok(gate.indexOf("sparse-checkout") < gate.indexOf("Decide the gated jobs"), "the gate runs after the checkout")
})

// The job's `if:`, evaluated as GitHub would.
const conditionOf = (body) => body.match(/^    if: \$\{\{ (.+) \}\}$/m)?.[1]
const evaluate = (condition, needs) => Function("needs", "cancelled", `return (${condition.replace(/needs\.([a-z0-9-]+)/g, "needs['$1']")})`)(needs, () => false)

test("each gated job runs unless its output is exactly 'false' — a failed or silent gate runs it", () => {
  for (const [key, { job }] of Object.entries(declared)) {
    const body = jobs[job]
    const needs = body.match(/^    needs: \[(.+)\]$/m)?.[1].split(", ") ?? []
    assert.ok(needs.includes("changes"), `${job} needs the Diff Gate`)
    const condition = conditionOf(body)
    assert.ok(condition?.startsWith("!cancelled() && ("), `${job}: ${condition}`)
    assert.match(condition, new RegExp(`needs\\.changes\\.outputs\\.${key} != 'false'`), job)
    const prep = needs.includes("prepare-packages")
    const at = (changes, output, prepare = "success") => evaluate(condition, {
      changes: { result: changes, outputs: { [key]: output } }, "prepare-packages": { result: prepare },
    })
    assert.equal(at("success", "false"), false, `${job}: skips when the gate says false`)
    for (const output of ["true", "", undefined]) assert.equal(at("success", output), true, `${job}: runs on ${output}`)
    for (const result of ["failure", "skipped", "cancelled"]) assert.equal(at(result, undefined), true, `${job}: runs when the gate ${result}`)
    if (prep) for (const result of ["failure", "skipped"]) assert.equal(at("success", "false", result), true, `${job}: a failed preparation still runs (and fails) it`)
  }
})

test("a Diff Gate failure cannot fail a gated job by itself: its preparation check reads prepare-packages only", () => {
  for (const { job } of Object.values(declared)) {
    const step = jobs[job].match(/- name: Require successful preparation\n((?: {8}.*\n)+)/)?.[1]
    if (!step) continue
    assert.match(step, /PREPARE_RESULT: \$\{\{ needs\.prepare-packages\.result \}\}/, job)
    assert.doesNotMatch(step, /toJSON\(needs\)/, job)
  }
})

test("each job with a Vitest suite or a Playwright check checks its declaration before its tests; a job with neither never runs the check", () => {
  const vitestJobs = []
  const pageJobs = []
  for (const [key, { job }] of Object.entries(declared)) {
    const body = jobs[job]
    const run = vitestInvocation(body, scriptOf)
    const page = run ? null : playwrightInvocation(body, scriptOf)
    if (!run && !page) {
      assert.doesNotMatch(body, /job-inputs-check/, `${job} runs no Vitest suite and no Playwright check`)
      continue
    }
    ;(run ? vitestJobs : pageJobs).push(key)
    const project = (run ?? page).project
    const check = body.indexOf(`run: node tools/ci/job-inputs-check.mjs ${key}\n`)
    assert.ok(check > 0, `${job} must run the declaration check`)
    assert.equal(body.indexOf("job-inputs-check.mjs"), body.lastIndexOf("job-inputs-check.mjs"), `${job} runs the check once`)
    assert.ok(check > body.indexOf("kind: packages"), `${job}: after the packages are restored`)
    assert.ok(check < body.lastIndexOf(`working-directory: ${project}`), `${job}: before the tests`)
    if (run) {
      for (const f of run.files ?? []) assert.ok(isCovered(`${run.project}/${f}`, declared[key].inputs), `${job} runs ${f}, an undeclared input`)
      if (run.config) assert.ok(isCovered(`${run.project}/${run.config}`, declared[key].inputs), `${run.config}`)
    } else {
      // the check's config, and every page its web server builds, are inputs
      const config = `${page.project}/${page.config ?? "playwright.config.ts"}`
      assert.ok(trackedSet.has(config) && isCovered(config, declared[key].inputs), `${job}: ${config}`)
      const builds = pageBuilds(read(config))
      assert.ok(builds.length > 0, `${job}: ${config} builds no page`)
      for (const b of builds) assert.ok(isCovered(`${page.project}/${b ?? "vite.config.ts"}`, declared[key].inputs), `${job}: ${b}`)
      assert.equal(declared[key].untaggedScanners, undefined, `${key}: a page check has no Vitest test files`)
    }
  }
  assert.deepEqual(vitestJobs.sort(), ["characterize", "ffmpeg_ledger", "media_e2e", "remotion"])
  assert.deepEqual(pageJobs, ["agent_dialog"])
  assert.deepEqual(vitestInvocation(jobs["remotion-tests"], scriptOf), { project: "packages/remotion", config: null, files: null })
  assert.deepEqual(vitestInvocation(jobs.characterize, scriptOf), { project: "backend", config: "vitest.characterize.config.ts", files: null })
  assert.equal(vitestInvocation(jobs["ffmpeg-ledger-redis"], scriptOf).files.length, 14)
  assert.deepEqual(vitestInvocation(jobs["media-e2e"], scriptOf), { project: "backend", config: "vitest.media-e2e.config.ts", files: null })
  assert.deepEqual(playwrightInvocation(jobs["agent-dialog-browser"], scriptOf), { project: "frontend", config: "playwright.agent-dialog.config.ts" })
  // a job's own Playwright install is not its check
  assert.equal(playwrightInvocation("    steps:\n      - name: x\n        run: npx playwright install --with-deps chromium\n        working-directory: frontend\n", scriptOf), null)
})

test("reading a Playwright check: its config, the pages its web server builds, its tests, what a stylesheet loads by itself", () => {
  const job = (...steps) => `    steps:\n${steps.map(([dir, run]) => `      - name: x\n        run: ${run}\n        working-directory: ${dir}\n`).join("")}`
  assert.deepEqual(playwrightInvocation(job(["frontend", "npx playwright test -c a.config.ts --project webkit"]), scriptOf), { project: "frontend", config: "a.config.ts" })
  assert.deepEqual(playwrightInvocation(job(["frontend", "npx playwright test"]), scriptOf), { project: "frontend", config: null })
  assert.deepEqual(playwrightInvocation(job(["frontend", "npm run test:agent-dialog"]), scriptOf), { project: "frontend", config: "playwright.agent-dialog.config.ts" })
  assert.equal(playwrightInvocation(job(["frontend", "npx vitest run"]), scriptOf), null)
  assert.throws(() => playwrightInvocation(job(["frontend", "npx playwright test"], ["frontend", "npx playwright test -c b.ts"]), scriptOf), /2 Playwright checks/)
  assert.deepEqual(pageBuilds("command: `vite build -c p/vite.config.ts --logLevel error && vite preview -c p/vite.config.ts --port 1`"), ["p/vite.config.ts"])
  assert.deepEqual(pageBuilds('command: "vite build --config x.ts && vite build && vite preview"'), ["x.ts", null])
  assert.deepEqual(pageBuilds('command: "vite preview"'), [])
  assert.equal(playwrightTestDir('testDir: "./playwright/x",'), "./playwright/x")
  assert.equal(playwrightTestDir("export default {}"), ".")
  assert.deepEqual(cssLoads('@import "tailwindcss";\n@import "./tokens.css";\n@import url("../a.css") layer(x);\n@plugin "./p.js";\n@config "../tw.config.js";\n@reference "./r.css";\n@source "../../node_modules/x/dist";\n'),
    ["./tokens.css", "../a.css", "./p.js", "../tw.config.js", "./r.css"])
  // followed through: a script's relative imports (extension and index found as its loader finds them), a stylesheet's own loads
  const files = {
    "c/check.config.ts": 'import { defineConfig } from "@playwright/test"\nimport { PORT } from "./c/port"\n',
    "c/c/port.ts": 'export const PORT = 1\nimport("./lazy")\n',
    "c/c/lazy/index.mjs": "export {}\n",
    "c/c/x.spec.ts": 'import type { A } from "../shapes"\nimport "./gone"\n',
    "c/shapes.tsx": "export type A = 1\n",
    "s/app.css": '@import "tailwindcss";\n@import "./tokens.css";\n@import "./absent.css";\n@source "./never";\n',
    "s/tokens.css": '@plugin "../p/plugin.js";\n',
    "p/plugin.js": 'import "./helper.js"\n',
    "p/helper.js": "\n",
  }
  const r = localReach(["c/check.config.ts", "c/c/x.spec.ts", "s/app.css", "c/missing.ts"], (p) => files[p] ?? null)
  assert.deepEqual(r.paths, ["c/c/lazy/index.mjs", "c/c/port.ts", "c/c/x.spec.ts", "c/check.config.ts", "c/shapes.tsx", "p/helper.js", "p/plugin.js", "s/app.css", "s/tokens.css"])
  assert.deepEqual(r.problems, ["c/c/x.spec.ts imports ./gone, which is not there", "s/app.css loads ./absent.css, which is not there", "c/missing.ts is not there"])
})

test("what each job's steps run is declared: its scripts, their imports and reads, the actions it uses, the SQL it applies", () => {
  for (const [key, { job, inputs }] of Object.entries(declared)) {
    const reach = staticJobReach(jobs[job], { read, tracked })
    assert.deepEqual(reach.paths.filter((p) => !isCovered(p, inputs)), [], `${key}: declare these in tools/ci/job-inputs.json`)
    assert.deepEqual(reach.globs.filter((g) => !isGlobCovered(g, inputs)), [], `${key}: these @reads globs`)
  }
  // the migration job's reach, spelled out: the whole chain, every proof and
  // what it includes, every script
  const m = staticJobReach(jobs["migration-behavior"], { read, tracked })
  assert.ok(m.paths.includes("backend/scripts/run-migrations.mjs"))
  assert.ok(m.paths.some((p) => p.startsWith("supabase/tests/fixtures/")), "\\ir includes are followed")
  assert.ok(m.paths.filter((p) => /^supabase\/migrations\/\d{3}_/.test(p)).length > 400)
  assert.deepEqual(m.globs, ["supabase/deferred-indexes/**", "supabase/migrations/**"])
})

test("the static walk: includes, imports, reads, actions — and a step naming a missing file fails", () => {
  const files = {
    "s/a.mjs": 'import { b } from "./lib/b.mjs"\n',
    "s/lib/b.mjs": '// @reads data/**\nimport { readFileSync } from "node:fs"\n',
    "s/c.mjs": 'import { readFileSync } from "node:fs"\nreadFileSync("x")\n',
    "supabase/tests/x.behavior.sql": "\\ir fixtures/f.sql\n\\i supabase/other.sql\n",
    "supabase/tests/fixtures/f.sql": "select 1;\n",
    "supabase/other.sql": "select 2;\n",
    ".github/actions/a/action.yml": "runs:\n  steps:\n    - run: bash s/d.sh\n",
    "s/d.sh": "echo\n",
  }
  const t = { read: (p) => files[p] ?? null, tracked: Object.keys(files) }
  const r = staticJobReach("      - run: node s/a.mjs\n      - uses: ./.github/actions/a\n      - run: |\n          files=(supabase/tests/*.behavior.sql)\n", t)
  assert.deepEqual(r.paths, [".github/actions/a/action.yml", "s/a.mjs", "s/d.sh", "s/lib/b.mjs",
    "supabase/other.sql", "supabase/tests/fixtures/f.sql", "supabase/tests/x.behavior.sql"])
  assert.deepEqual(r.globs, ["data/**"])
  assert.throws(() => staticJobReach("      - run: node s/c.mjs\n", t), /an @reads declaration in s\/c\.mjs/)
  assert.throws(() => staticJobReach("      - run: node s/gone.mjs\n", t), /s\/gone\.mjs \(named by the job\)/)
})

// ── the Vitest graph (when this checkout can build it) ──────────────────

const canGraph = existsSync(path.join(root, "node_modules/vitest/package.json")) && existsSync(path.join(root, "node_modules/vite/package.json")) && existsSync(path.join(root, "packages/shared/dist"))
test("each Vitest job's tests reach only its declared inputs (Vitest's graph)", { skip: canGraph ? false : "needs npm ci and npm run build:packages — each gated job runs this check itself" }, async () => {
  const { checkJob } = await import("../ci/job-inputs-check.mjs")
  for (const key of ["remotion", "characterize", "ffmpeg_ledger", "media_e2e"]) {
    const r = await checkJob(key)
    assert.deepEqual(r.problems, [], key)
    assert.deepEqual(r.missing, [], `${key}: node tools/ci/job-inputs-check.mjs ${key} --write`)
    assert.ok(r.tests > 0, key)
  }
})

test("the page check's own files and its page build reach only its declared inputs (Vite's graph)", { skip: canGraph ? false : "needs npm ci and npm run build:packages — the job runs this check itself" }, async () => {
  const { checkJob, pageReach } = await import("../ci/job-inputs-check.mjs")
  const r = await checkJob("agent_dialog")
  assert.equal(r.kind, "page")
  assert.deepEqual(r.problems, [])
  assert.deepEqual(r.missing, [], "node tools/ci/job-inputs-check.mjs agent_dialog --write")
  // An input taken away is named again: a file of the page, a config file's @reads, a workspace package by its sources.
  const without = (...gone) => checkJob("agent_dialog", { inputs: declared.agent_dialog.inputs.filter((i) => !gone.includes(i)) })
  assert.deepEqual((await without("frontend/src/lib/i18n/he.ts", "frontend/src/lib/i18n/platform-languages.ts", "packages/shared/**")).missing,
    ["frontend/src/lib/i18n/he.ts", "frontend/src/lib/i18n/platform-languages.ts", "packages/shared/**"])
  // What the reach must hold, by where it comes from: the check's own files, the page's module graph (the dialog, its
  // strings, a workspace package's build output), the build config's files and what they declare they read.
  const reach = await pageReach(playwrightInvocation(jobs["agent-dialog-browser"], scriptOf))
  for (const f of [
    "frontend/playwright.agent-dialog.config.ts", "frontend/playwright/agent-dialog/run-limit-dialog.spec.ts",
    "frontend/playwright/agent-dialog/panel.tsx", "frontend/src/ee/components/freecut-ai/agent/run-limit-dialog.tsx",
    "frontend/src/ee/components/freecut-ai/agent/allow-press.ts", "frontend/src/ee/components/freecut-ai/agent/panel-presence.ts",
    "frontend/src/lib/i18n/he.ts", "frontend/src/globals.css", "frontend/vite.config.ts", "frontend/src/lib/phone-layout.ts",
  ]) assert.ok(reach.paths.includes(f), f)
  assert.ok(reach.paths.some((p) => p.startsWith("packages/shared/dist/")), "a workspace package, by its build output")
  assert.ok(reach.globs.includes("frontend/src/lib/i18n/platform-languages.ts"), "a config file's @reads")
  assert.ok(!reach.paths.some((p) => p.includes("node_modules")), "a dependency's files are the lockfile's")
  // the check's stand-ins keep the app's language machinery and server calls out of the page
  for (const f of ["frontend/src/lib/i18n/index.ts", "frontend/src/lib/i18n/dicts.ts", "frontend/src/lib/locale-store.ts", "frontend/src/lib/api.ts"]) {
    assert.ok(!reach.paths.includes(f), f)
  }
})

// A small repository in a temporary directory, its page built by the real Vite: every way a page check reaches a file,
// every way the declaration check refuses one, and `--write`.
test("a page job's declaration check, on a repository made for it: what it reaches, what it refuses, what --write declares", { skip: canGraph ? false : "needs npm ci — the job runs this check itself" }, async () => {
  const { checkJob, pageReach } = await import("../ci/job-inputs-check.mjs")
  const t = mkdtempSync(path.join(tmpdir(), "page-reach-"))
  const outside = mkdtempSync(path.join(tmpdir(), "page-reach-outside-"))
  try {
    const put = (p, text) => { mkdirSync(path.dirname(path.join(t, p)), { recursive: true }); writeFileSync(path.join(t, p), text) }
    symlinkSync(path.join(root, "node_modules"), path.join(t, "node_modules"))
    writeFileSync(path.join(outside, "far.js"), "export const far = 1\n")
    writeFileSync(path.join(outside, "far-config.mjs"), "export const farConfig = {}\n")
    put(".github/workflows/ci.yml", "jobs:\n  page-check:\n    steps:\n      - name: The page\n        run: npm run test:page\n        working-directory: proj\n")
    put("tools/ci/job-inputs.json", `${JSON.stringify({ jobs: { page: { job: "page-check", inputs: ["proj/main.js"], untaggedScanners: ["proj/checks/a.spec.ts"] } } }, null, 2)}\n`)
    put("proj/package.json", '{ "name": "fixture", "private": true, "type": "module", "scripts": { "test:page": "playwright test -c check.config.ts" } }\n')
    put("proj/check.config.ts", 'import { PORT } from "./checks/port"\nexport default { testDir: "./checks", webServer: { command: `vite build -c page/vite.config.mjs --logLevel error && vite preview --port ${PORT}` } }\n')
    put("proj/checks/port.ts", "export const PORT = 1\n")
    put("proj/checks/a.spec.ts", 'import { PORT } from "./port"\nimport "./gone"\n')
    const stamp = 'import { readFileSync } from "node:fs"\nexport const peek = () => readFileSync("data/x.txt", "utf8")\nexport const stamp = () => ({ name: "stamp" })\n'
    put("proj/page/stamp.mjs", `// @reads proj/data/**\n${stamp}`)
    put("proj/page/vite.config.mjs", [
      'import { stamp } from "./stamp.mjs"',
      `import { farConfig } from ${JSON.stringify(path.join(outside, "far-config.mjs"))}`,
      "export default {",
      "  ...farConfig,",
      "  resolve: { preserveSymlinks: true },",
      "  plugins: [stamp(), {",
      '    name: "made", resolveId: (id) => (id === "made" ? "/page-reach-nowhere/made.js" : id === "virtual:x" ? "\\0virtual:x" : null),',
      '    load: (id) => (id === "/page-reach-nowhere/made.js" || id === "\\0virtual:x" ? "export const made = 1" : null),',
      "  }],",
      "}",
    ].join("\n"))
    put("proj/index.html", '<script type="module" src="./main.js"></script>\n')
    put("proj/main.js", ['import "./style.css"', 'import { made } from "made"', 'import "virtual:x"', 'import { lib } from "@fx/shared/dist/lib.js"', 'import { create } from "zustand"',
      `import { far } from ${JSON.stringify(path.join(outside, "far.js"))}`, "console.log(made, lib, create, far)", ""].join("\n"))
    put("proj/style.css", '@import "./tokens.css";\n.a { color: red }\n')
    put("proj/tokens.css", ".b { color: blue }\n")
    // a workspace package linked under node_modules counts as its own sources, not as a dependency's files
    put("packages/fxshared/package.json", '{ "name": "@fx/shared", "type": "module" }\n')
    put("packages/fxshared/dist/lib.js", "export const lib = 1\n")
    mkdirSync(path.join(t, "proj/node_modules/@fx"), { recursive: true })
    symlinkSync(path.join(t, "packages/fxshared"), path.join(t, "proj/node_modules/@fx/shared"))

    const reach = await pageReach({ project: "proj", config: "check.config.ts" }, { root: t })
    assert.deepEqual(reach.paths, ["packages/fxshared/dist/lib.js", "proj/check.config.ts", "proj/checks/a.spec.ts", "proj/checks/port.ts", "proj/index.html", "proj/main.js",
      "proj/page/stamp.mjs", "proj/page/vite.config.mjs", "proj/style.css", "proj/tokens.css"])
    assert.deepEqual(reach.globs, ["proj/data/**"])
    assert.equal(reach.problems.length, 3, reach.problems.join("\n"))
    assert.match(reach.problems[0], /^the page build of proj\/check\.config\.ts reaches .*\/far\.js, outside the repository$/)
    assert.match(reach.problems[1], /^the page build of proj\/check\.config\.ts loads .*\/far-config\.mjs, outside the repository$/)
    assert.equal(reach.problems[2], "proj/checks/a.spec.ts imports ./gone, which is not there")

    // The job found from its workflow step and its npm script; what the declaration lacks is named (a workspace
    // package by its sources, a global trigger never), and every refusal is passed on.
    const r = await checkJob("page", { root: t })
    assert.equal(r.kind, "page")
    assert.deepEqual(r.missing, ["packages/fxshared/**", "proj/check.config.ts", "proj/checks/a.spec.ts", "proj/checks/port.ts", "proj/data/**", "proj/index.html",
      "proj/page/stamp.mjs", "proj/style.css", "proj/tokens.css"])
    assert.deepEqual(r.problems, [...reach.problems, "page runs no Vitest suite, so it has no untaggedScanners — remove them from tools/ci/job-inputs.json"])
    // --write declares exactly what was missing; then nothing is
    const w = await checkJob("page", { root: t, write: true })
    assert.deepEqual(w.added, r.missing)
    assert.deepEqual(JSON.parse(readFileSync(path.join(t, "tools/ci/job-inputs.json"), "utf8")).jobs.page.inputs, ["proj/main.js", ...r.missing].sort())
    assert.deepEqual((await checkJob("page", { root: t })).missing, [])

    // a config file that reads files and says neither what nor that it reads none
    put("proj/page/stamp.mjs", stamp)
    const undeclared = await pageReach({ project: "proj", config: "check.config.ts" }, { root: t })
    assert.deepEqual(undeclared.globs, [])
    assert.ok(undeclared.problems.includes("proj/page/stamp.mjs, a file of the page build's config, reads files and declares no @reads"), undeclared.problems.join("\n"))
    // a check whose web server builds no page has nothing for the check to hold
    put("proj/check.config.ts", 'export default { testDir: "./checks", webServer: { command: "vite preview" } }\n')
    await assert.rejects(pageReach({ project: "proj", config: "check.config.ts" }, { root: t }), /proj\/check\.config\.ts builds no page with Vite/)
  } finally {
    rmSync(t, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test("a red gated job on the post-merge dev run is attributed to its PR; a skipped one never is", () => {
  const job = jobs["attribute-dev-failure"]
  const needs = job.match(/^    needs: \[(.+)\]$/m)[1].split(", ")
  const condition = conditionOf(job)
  for (const { job: id } of Object.values(declared)) {
    assert.ok(needs.includes(id), `attribute-dev-failure needs ${id}`)
    const at = (result) => Function("needs", "always", "github", `return (${condition.replace(/needs\.([a-z0-9-]+)/g, "needs['$1']")})`)(
      Object.fromEntries(needs.map((n) => [n, { result: n === id ? result : "success" }])), () => true,
      { event_name: "push", ref: "refs/heads/dev" })
    assert.equal(at("failure"), true, `${id} failed`)
    for (const result of ["skipped", "success", "cancelled"]) assert.equal(at(result), false, `${id} ${result}`)
  }
  assert.match(job, /NEEDS: \$\{\{ toJSON\(needs\) \}\}/)
  assert.match(job, /failedJobs: failedJobsFrom\(JSON\.parse\(process\.env\.NEEDS \|\| "\{\}"\)\)/)
})

test("a failed declaration check fails the job but never hides the tests' result", () => {
  let checked = 0
  for (const [key, { job }] of Object.entries(declared)) {
    const body = jobs[job]
    if (!vitestInvocation(body, scriptOf) && !playwrightInvocation(body, scriptOf)) continue
    const steps = body.split(/\n(?=      - )/)
    const at = steps.findIndex((st) => st.includes(`run: node tools/ci/job-inputs-check.mjs ${key}\n`) || st.endsWith(`job-inputs-check.mjs ${key}`))
    assert.ok(at > 0, job)
    assert.doesNotMatch(steps[at], /continue-on-error/, `${job}: the check still fails the job`)
    const testStep = steps[at + 1]
    assert.match(testStep, /^        if: \$\{\{ !cancelled\(\) && steps\.build-packages\.outcome == 'success' \}\}$/m, `${job}: its tests run after a failed check`)
    assert.match(body, /- name: Restore shared packages\n        id: build-packages\n/, job)
    checked += 1
  }
  assert.equal(checked, 5)
})

test("a hung gate cannot hold the Diff Gate", () => {
  assert.match(jobs.changes, /^    timeout-minutes: \d+$/m)
  assert.match(jobs.changes.match(/- name: Decide the gated jobs\n((?: {8}.*\n)+)/)[1], /^ {8}timeout-minutes: \d+$/m)
})

// GitHub skips a job by default when ANY job above it was skipped, however far
// up, and the release-wait jobs are skipped on everything but a release PR: a
// job left to that default would never run on a push, the production migrations
// first of all.
test("no job below the skipped release waits is left to GitHub's default condition", () => {
  const needs = (name) => {
    const block = jobs[name].match(/^    needs: *(?:\[([^\]]+)\]|((?:\n +- .+)+)|(.+))/m)
    return block ? (block[1] ?? block[2] ?? block[3]).split(/[,\n]/).map((s) => s.replace(/^\s*-?\s*/, "").trim()).filter(Boolean) : []
  }
  const above = (name) => needs(name).flatMap((n) => [n, ...above(n)])
  const below = Object.keys(jobs).filter((name) => !name.startsWith("release-wait-") && above(name).includes("release-wait-1"))
  assert.ok(below.includes("changes") && below.includes("migrate") && below.length > 10)
  for (const name of below) assert.match(jobs[name].match(/^    if: (.+)$/m)?.[1] ?? "", /!cancelled\(\)|always\(\)/, name)

  // GitHub's `needs.*` in a job's condition also holds the jobs above the needs
  // (measured 2026-12-24), so it finds the skipped waits: each need by its name.
  for (const [name, block] of Object.entries(jobs)) assert.doesNotMatch(block.match(/^    if: (.+)$/m)?.[1] ?? "", /needs\.\*/, name)
  const condition = jobs.migrate.match(/^    if: \$\{\{ (.+) \}\}$/m)[1].replaceAll("!cancelled()", "true").replace(/needs\.([\w-]+)/g, "needs['$1']")
  const list = needs("migrate")
  const migrates = (changed = {}, github = {}) => Function("needs", "github", `return Boolean(${condition})`)(
    Object.fromEntries(list.map((n) => [n, { result: changed[n] ?? "success" }])),
    { repository: "nodaroai/app.nodaro.ai-internal", ref: "refs/heads/main", event_name: "push", ...github })
  assert.ok(list.includes("changes") && list.length > 10)
  assert.equal(migrates(), true)
  for (const n of list) for (const bad of ["failure", "cancelled", "skipped"]) assert.equal(migrates({ [n]: bad }), false, `${n}: ${bad}`)
  for (const github of [{ ref: "refs/heads/dev" }, { event_name: "pull_request" }, { repository: "nodaroai/app.nodaro.ai" }]) assert.equal(migrates({}, github), false)
})

test("a PR into main waits in turns the cheapest runner allows, then the Diff Gate looks once", () => {
  // ubuntu-slim cancels any job at 15 minutes, whatever timeout-minutes says.
  assert.ok(WAIT_TURN_MS <= 13 * 60_000, "a turn leaves room for its checkout")
  const turns = Object.keys(jobs).filter((name) => name.startsWith("release-wait-"))
  assert.equal(turns.length, WAIT_TURNS)
  const runs = (name, github, settled) => Function("github", "needs", `return (${jobs[name].match(/^    if: (.+)$/m)[1].replace(/needs\.([\w-]+)/g, "needs['$1']")})`)(
    github, Object.fromEntries(turns.map((t) => [t, { outputs: { settled } }])))
  const release = { event_name: "pull_request", base_ref: "main" }
  turns.forEach((name, i) => {
    assert.match(jobs[name], /^    runs-on: ubuntu-slim$/m)
    assert.match(jobs[name], /^    continue-on-error: true$/m, "a failed turn never blocks a release: the Diff Gate decides")
    assert.match(jobs[name], /run: node tools\/test-select\/ci-mode\.mjs wait$/m)
    assert.doesNotMatch(jobs[name], /secrets\.|: write$/m)
    assert.equal(runs(name, release, "false"), true, name)
    for (const settled of ["true", ""]) assert.equal(runs(name, release, settled), i === 0, `${name} after settled=${settled}`)
    for (const github of [{ event_name: "pull_request", base_ref: "dev" }, { event_name: "push", base_ref: "" }]) assert.equal(runs(name, github, "false"), false)
  })
  assert.match(jobs.changes, /^    needs: \[release-wait-1, release-wait-2, release-wait-3, release-wait-4, release-wait-5, release-wait-6, release-wait-7, release-wait-8, release-wait-9\]\n    if: \$\{\{ !cancelled\(\) \}\}\n    runs-on: ubuntu-slim$/m)
})
