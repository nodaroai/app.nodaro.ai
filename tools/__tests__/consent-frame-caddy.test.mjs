import { test } from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { spawn, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

/**
 * The OAuth consent page (/oauth/authorize) is never shown inside another
 * site's frame: its document carries Content-Security-Policy
 * frame-ancestors 'none' and X-Frame-Options DENY, under every spelling the
 * editor routes to it (any case, a trailing slash, an escaped letter). Every
 * other page keeps today's headers, so the pages other products frame (the
 * account pages, embeds) still load in a frame.
 *
 * Runs the real Caddyfile against a stand-in backend, like
 * robots-noindex-caddy.test.mjs; skipped without a Caddy binary (CI installs
 * the image's version; set CADDY_BIN to point at one).
 */

const CADDY = process.env.CADDY_BIN ?? "caddy"
const available = spawnSync(CADDY, ["version"]).status === 0
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)))

async function withSite(run) {
  const temp = mkdtempSync(join(tmpdir(), "consent-frame-"))
  // Caddy on Windows reads forward slashes; elsewhere they are already the separator.
  const dist = join(temp, "dist").replace(/\\/g, "/")
  mkdirSync(join(dist, "assets"), { recursive: true })
  writeFileSync(join(dist, "index.html"), "<!doctype html><title>Nodaro.ai</title>")
  writeFileSync(join(dist, "assets", "index-Abc.js"), "export {}")
  writeFileSync(join(dist, "config.js"), "window.__NODARO_RUNTIME__={};")
  const backend = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" })
    res.end('{"ok":true}')
  })
  const backendPort = await listen(backend)
  const probe = createServer()
  const port = await listen(probe)
  await new Promise((resolve) => probe.close(resolve))
  const config = join(temp, "Caddyfile")
  writeFileSync(
    config,
    readFileSync(new URL("../../frontend/Caddyfile", import.meta.url), "utf8")
      .replace(":3000 {", `:${port} {`)
      .replaceAll("/app/frontend/dist", dist)
      .replaceAll("127.0.0.1:9000", `127.0.0.1:${backendPort}`),
  )
  const child = spawn(CADDY, ["run", "--config", config, "--adapter", "caddyfile"], {
    env: { ...process.env },
    stdio: ["ignore", "ignore", "pipe"],
  })
  let logs = ""
  child.stderr.on("data", (data) => {
    logs += data
  })
  const exited = new Promise((resolve) => child.once("exit", resolve))
  const get = async (path) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: "manual" })
    const body = await response.text()
    return { response, body }
  }
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        await fetch(`http://127.0.0.1:${port}/config.js`)
        break
      } catch {
        if (child.exitCode !== null) assert.fail(logs)
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
    await run(get)
  } finally {
    child.kill("SIGTERM")
    await exited
    backend.closeAllConnections()
    await new Promise((resolve) => backend.close(resolve))
    rmSync(temp, { recursive: true })
  }
}

const CONSENT_SPELLINGS = [
  "/oauth/authorize",
  "/oauth/authorize?client_id=app_1&redirect_uri=https%3A%2F%2Fexample.com%2Fcb&scope=editor%3Awrite&state=s",
  "/oauth/authorize/",
  "/OAuth/Authorize",
  "/OAUTH/AUTHORIZE?client_id=app_1",
  "/oauth/%61uthorize",
  "/oauth/authorize/extra",
]

const FRAMEABLE = ["/", "/login", "/billing", "/settings/connected-apps", "/pricing", "/embed/abc", "/oauth", "/oauth/authorized", "/oauth-authorize", "/v1/oauth/app-info?client_id=app_1"]

test("the consent page refuses every frame, under every spelling the editor routes to it", { skip: !available }, async () => {
  await withSite(async (get) => {
    for (const path of CONSENT_SPELLINGS) {
      const { response, body } = await get(path)
      assert.equal(response.status, 200, path)
      // It is the editor's page, answered as before, with the two headers added.
      if (!path.endsWith("/extra")) assert.match(body, /<title>Nodaro\.ai<\/title>/, path)
      assert.equal(response.headers.get("content-security-policy"), "frame-ancestors 'none'", path)
      assert.equal(response.headers.get("x-frame-options"), "DENY", path)
      assert.equal(response.headers.get("x-content-type-options"), "nosniff", `${path} keeps the site's own headers`)
    }
  })
})

test("every other page keeps today's headers, so the pages other products frame still load in a frame", { skip: !available }, async () => {
  await withSite(async (get) => {
    for (const path of FRAMEABLE) {
      const { response } = await get(path)
      assert.equal(response.headers.get("content-security-policy"), null, path)
      assert.equal(response.headers.get("x-frame-options"), null, path)
    }
  })
})
