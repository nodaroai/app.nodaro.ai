// tools/__tests__/agent-dialog-browser-ci.test.mjs
// @test-watches .github/workflows/ci.yml frontend/package.json frontend/playwright.agent-dialog.config.ts package-lock.json
// The agent-run spending-limit dialog's real-browser check (decided 2026-12-14): a ci.yml job, gated by its declared
// inputs (tools/ci/job-inputs.json `agent_dialog`, held by ci-job-inputs.test.mjs), that runs the real dialog in three
// browser engines with the Playwright the lockfile pins, its browsers kept between runs.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { workflowJobs } from "../ci/job-inputs.mjs"

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8")
const job = workflowJobs(read(".github/workflows/ci.yml"))["agent-dialog-browser"]
const lock = JSON.parse(read("package-lock.json"))

test("the lockfile pins one Playwright: a single version of the runner and its test library", () => {
  const versions = new Set(
    Object.entries(lock.packages)
      .filter(([path]) => /(^|\/)node_modules\/(playwright|playwright-core|@playwright\/test)$/.test(path))
      .map(([, pkg]) => pkg.version),
  )
  assert.equal(versions.size, 1, `one Playwright version, not ${[...versions].join(", ")}`)
})

test("the job installs that Playwright's browsers, downloading them only when its cache has none", () => {
  assert.ok(job, "ci.yml has the agent-dialog-browser job")
  // At home on the machine that keeps the browsers; on GitHub, the named image Playwright knows.
  assert.match(job, /^    runs-on: \$\{\{ .+ && fromJSON\('\["home-ci","itaypc"\]'\) \|\| 'ubuntu-24\.04' \}\}$/m)
  // Its token reads the repository and nothing else (the workflow's default also lets it write to pull requests).
  assert.match(job, /^    permissions:\n {6}contents: read\n {4}steps:$/m)
  assert.match(job, /require\('\.\/package-lock\.json'\)\.packages\['node_modules\/@playwright\/test'\]\.version/)
  const key = "key: playwright-browsers-\\$\\{\\{ runner\\.os \\}\\}-\\$\\{\\{ steps\\.playwright\\.outputs\\.version \\}\\}-chromium-webkit-firefox\\n"
  assert.match(job, new RegExp(`id: browsers\\n {8}if: runner\\.environment == 'github-hosted'\\n {8}uses: actions/cache/restore@v4\\n {8}with:\\n {10}path: ~/\\.cache/ms-playwright\\n {10}${key}`))
  assert.match(job, /if: runner\.environment == 'github-hosted' && steps\.browsers\.outputs\.cache-hit != 'true'\n {8}run: npx playwright install --with-deps chromium webkit firefox\n/)
  // A fresh download is saved before the check runs: a run that finds a broken dialog still leaves the next one warm.
  assert.match(job, new RegExp(`if: runner\\.environment == 'github-hosted' && steps\\.browsers\\.outputs\\.cache-hit != 'true'\\n {8}uses: actions/cache/save@v4\\n {8}with:\\n {10}path: ~/\\.cache/ms-playwright\\n {10}${key}`))
  assert.ok(job.indexOf("actions/cache/save@v4") < job.indexOf("npm run test:agent-dialog"))
  assert.match(job, /if: steps\.browsers\.outputs\.cache-hit == 'true'\n {8}run: npx playwright install-deps chromium webkit firefox\n/)
  // A home machine is shared: no apt, no clean-up of other jobs' browsers, and a port of its own.
  const home = job.split(/\n(?=      - )/).find((step) => step.includes("on a home machine"))
  assert.match(home, /if: runner\.environment == 'self-hosted'\n/)
  assert.match(home, /PLAYWRIGHT_SKIP_BROWSER_GC: "1"/)
  assert.doesNotMatch(home, /--with-deps|install-deps/)
  assert.match(home, /AGENT_DIALOG_PORT=/)
  assert.match(read("frontend/playwright.agent-dialog.config.ts"), /const PORT = Number\(process\.env\.AGENT_DIALOG_PORT \|\| 4329\)/)
  assert.match(job, /run: npm run test:agent-dialog\n {8}working-directory: frontend\n/)
})

test("the check runs in the three engines, with the config its script names", () => {
  assert.equal(JSON.parse(read("frontend/package.json")).scripts["test:agent-dialog"], "playwright test -c playwright.agent-dialog.config.ts")
  const config = read("frontend/playwright.agent-dialog.config.ts")
  for (const engine of ["chromium", "webkit", "firefox"]) assert.match(config, new RegExp(`\\{ name: "${engine}", use: `), engine)
  assert.match(config, /testDir: "\.\/playwright\/agent-dialog"/)
})

test("a retry never turns a failing test green: in CI a test that passes only on its retry fails the run", () => {
  const config = read("frontend/playwright.agent-dialog.config.ts")
  assert.match(config, /^ {2}failOnFlakyTests: !!process\.env\.CI,$/m)
})
