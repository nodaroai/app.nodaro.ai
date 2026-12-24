/**
 * The agent-run spending-limit dialog in three real browser engines (playwright/agent-dialog/): the real dialog and
 * press rule, framed by a page on another origin, at phone-sized panels. Separate from the E2E config beside it
 * (playwright.config.ts): it builds its own pages in production mode and serves them with `vite preview`, so it needs
 * nothing running:
 *
 *   cd frontend && npx playwright install chromium webkit firefox && npm run test:agent-dialog
 *
 * CI runs it as the Agent Dialog Browser Check job (ci.yml), on a pull request that touches its inputs
 * (tools/ci/job-inputs.json) and on every push.
 */
import { defineConfig, devices } from "@playwright/test"

// Set by CI on a machine several jobs share, so two runs never want one port.
const PORT = Number(process.env.AGENT_DIALOG_PORT || 4329)

export default defineConfig({
  testDir: "./playwright/agent-dialog",
  testMatch: /\.spec\.ts$/,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // A shared runner can stall a page for a moment; a broken dialog fails both tries. A test that passes only on its
  // retry still fails the run: no retry ever turns a red press-rule test green.
  retries: process.env.CI ? 1 : 0,
  failOnFlakyTests: !!process.env.CI,
  // One at a time: the dialog's rule waits on time, and a busy machine is the next test's noise.
  workers: 1,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    // The page that hosts the panel; it frames the panel from http://localhost (another origin).
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: `vite build -c playwright/agent-dialog/vite.config.ts --logLevel error && vite preview -c playwright/agent-dialog/vite.config.ts --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/host.html`,
    reuseExistingServer: false,
    timeout: 300_000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ],
})
