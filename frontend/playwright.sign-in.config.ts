/**
 * Sign-in across Nodaro's sites (playwright/sign-in/), separate from the E2E
 * config beside it (playwright.config.ts), which runs against a local dev
 * server. These open the live sites, so they need nothing running:
 *
 *   cd frontend && npm run test:sign-in
 *
 * The signed-out tests always run. The signed-in ones need a test account
 * (the spec's header names the variables) and are skipped without it. CI runs
 * them once a night and on demand (.github/workflows/nightly-sign-in-e2e.yml),
 * never on a pull request: they test what is deployed, not a branch.
 */
import { defineConfig, devices } from "@playwright/test"

export default defineConfig({
  testDir: "./playwright/sign-in",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // A live site can be mid-deploy: one more try before a failure counts.
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { trace: "retain-on-failure", locale: "en-US" },
  // Playwright's bundled Chromium, or an installed browser: E2E_BROWSER_CHANNEL=chrome
  // uses the machine's Google Chrome.
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], ...(process.env.E2E_BROWSER_CHANNEL ? { channel: process.env.E2E_BROWSER_CHANNEL } : {}) } }],
})
