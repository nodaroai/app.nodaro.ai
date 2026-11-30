// tools/ci/pin-watch.mjs
// @reads Dockerfile
// The weekly pin watch (.github/workflows/pin-watch.yml): compares every pin the
// Dockerfile marks for watching with its upstream's latest GitHub release, and
// keeps ONE open issue (label `pin-watch`) listing the pins that fell behind —
// opened when the first falls behind, updated each week, closed once every
// watched pin is current again.
//
// WHY: a pin that falls behind does not fail anything. yt-dlp's default YouTube
// clients are upstream's moving answer to what YouTube still serves, and a
// five-month-old pin landed every YouTube part at 360p with every check green.
//
// A pin is watched by a comment on the line right above its ARG:
//
//   # pin-watch: yt-dlp/yt-dlp
//   ARG YT_DLP_VERSION=2026.11.23
//
// The repository is the GitHub owner/name whose latest release (not a
// pre-release) the pin is compared with; a leading `v` on either side is ignored.
//
// Run: node tools/ci/pin-watch.mjs [--dockerfile <path>] [--dry-run]
//   GH_TOKEN (or GITHUB_TOKEN) and GITHUB_REPOSITORY are needed for the issue;
//   --dry-run prints the comparison and touches no issue.
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

export const LABEL = "pin-watch"
const ANNOTATION = /^#\s*pin-watch:\s*(\S+)\s*$/
const ARG_LINE = /^ARG\s+([A-Z0-9_]+)=(\S+)\s*$/
const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

/**
 * The watched pins of a Dockerfile: `{ arg, version, repo, line }` for every
 * `# pin-watch: <owner/repo>` comment, read from the ARG right below it. A
 * comment that is not directly above an `ARG NAME=value` line, or that names no
 * owner/repo, throws: a watch that silently watches nothing is the failure
 * this exists to stop.
 */
export function parseWatchedPins(dockerfile) {
  const lines = dockerfile.split("\n")
  const pins = []
  lines.forEach((text, i) => {
    const annotation = ANNOTATION.exec(text.trim())
    if (!annotation) return
    const repo = annotation[1]
    if (!REPO_NAME.test(repo)) throw new Error(`line ${i + 1}: "pin-watch: ${repo}" is not a GitHub owner/repo`)
    const arg = ARG_LINE.exec((lines[i + 1] ?? "").trim())
    if (!arg) throw new Error(`line ${i + 1}: "pin-watch: ${repo}" is not directly above an ARG NAME=value line`)
    pins.push({ arg: arg[1], version: arg[2], repo, line: i + 2 })
  })
  return pins
}

/** A version's numeric parts: `v2.9.8` → [2, 9, 8], `2026.11.23.1` → [2026, 11, 23, 1]. */
function versionParts(version) {
  return version.replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10))
}

/**
 * Negative when `a` is older than `b`, 0 when equal, positive when newer —
 * part by part, a missing part counting as 0. A version that is not dotted
 * numbers compares as text.
 */
export function compareVersions(a, b) {
  const pa = versionParts(a)
  const pb = versionParts(b)
  if (pa.some(Number.isNaN) || pb.some(Number.isNaN)) return a.replace(/^v/, "").localeCompare(b.replace(/^v/, ""))
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/** The watched pins that are older than their upstream's latest release. `latest`: repo → { tag, publishedAt }. */
export function pinsBehind(pins, latest) {
  return pins
    .filter((pin) => latest[pin.repo] && compareVersions(pin.version, latest[pin.repo].tag) < 0)
    .map((pin) => ({ ...pin, latest: latest[pin.repo].tag.replace(/^v/, ""), publishedAt: latest[pin.repo].publishedAt }))
}

/** Zero-width space: after an `@`, it keeps GitHub from reading a mention. */
const ZWSP = "\u200b"

/**
 * A value that came from upstream (a release's tag name, its date), made inert
 * for the issue: no backtick, line break or control character to break out of
 * a code span, an escaped `|` so it cannot end a table cell, an `@` that
 * mentions no one, and at most 80 characters. Exported for tests.
 */
export function inert(text) {
  return String(text ?? "")
    .replace(/[`\u0000-\u001f\u007f]/g, "")
    .replace(/\|/g, "\\|")
    .replace(/@/g, `@${ZWSP}`)
    .slice(0, 80)
}

/** `inert(text)` as a code span: markdown, links and mentions inside it stay text. */
export function codeSpan(text) {
  return `\`${inert(text)}\``
}

/** A release's date as YYYY-MM-DD, or nothing when it is not one. */
function dateOf(publishedAt) {
  const day = String(publishedAt ?? "").slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : ""
}

/** The issue's title for the pins behind (a title is not markdown: the values are made inert, not code spans). */
export function issueTitle(behind) {
  return `Pinned binaries behind upstream: ${behind.map((p) => `${p.arg} ${inert(p.version)} → ${inert(p.latest)}`).join(", ")}`
}

/** The issue's body for the pins behind, read from `ref`'s Dockerfile. Every value read from upstream is a code span. */
export function issueBody(behind, ref) {
  const rows = behind.map(
    (p) => `| \`${p.arg}\` | [${p.repo}](https://github.com/${p.repo}/releases) | ${codeSpan(p.version)} | ${codeSpan(p.latest)} | ${dateOf(p.publishedAt)} |`,
  )
  return [
    `The Dockerfile on \`${ref}\` pins binaries older than their upstream's latest release:`,
    "",
    "| Pin | Upstream | Pinned | Latest | Released |",
    "|---|---|---|---|---|",
    ...rows,
    "",
    "A stale pin fails nothing: it degrades quietly. yt-dlp's default YouTube clients are upstream's answer to what YouTube still serves, and a five-month-old yt-dlp pin once landed every YouTube part at 360p with every check green.",
    "",
    "To bump: change the ARG and any checksum ARGs beside it (each pin's comment in the Dockerfile says where its checksums come from), run `backend/src/providers/video/__tests__/ytdlp-pin.test.ts`, and check that a YouTube part lands in HD on staging (`section landed` in its logs).",
    "",
    "This issue is updated weekly by `.github/workflows/pin-watch.yml` and closed when every watched pin is current.",
  ].join("\n")
}

async function github(path, { method = "GET", body } = {}) {
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok && !(method === "POST" && path.endsWith("/labels") && res.status === 422)) {
    throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`)
  }
  return res.status === 204 ? undefined : res.json()
}

/**
 * One watch: compare the pins with upstream, then open, update or close the one
 * issue. `github(path, { method, body })` is the REST call (injected for tests).
 * Returns what it did: "opened #n", "updated #n", "closed #n", or "nothing".
 */
export async function watch({ dockerfile, ref, repo, dryRun = false, github, log = console.log }) {
  const pins = parseWatchedPins(dockerfile)
  if (pins.length === 0) throw new Error('no "# pin-watch:" pin in the Dockerfile')

  const latest = {}
  for (const upstream of new Set(pins.map((p) => p.repo))) {
    const release = await github(`/repos/${upstream}/releases/latest`)
    latest[upstream] = { tag: release.tag_name, publishedAt: release.published_at }
  }
  for (const pin of pins) log(`${pin.arg}=${pin.version} (${pin.repo}): latest ${latest[pin.repo].tag}`)
  const behind = pinsBehind(pins, latest)
  log(behind.length === 0 ? "every watched pin is current" : `${behind.length} pin(s) behind`)
  if (dryRun) return "nothing"
  if (!repo) throw new Error("GITHUB_REPOSITORY is not set")

  await github(`/repos/${repo}/labels`, {
    method: "POST",
    body: { name: LABEL, color: "FBCA04", description: "a Dockerfile pin is behind its upstream release" },
  })
  const open = await github(`/repos/${repo}/issues?labels=${LABEL}&state=open&per_page=10`)
  const issue = open.find((i) => !i.pull_request)
  if (behind.length > 0) {
    const fields = { title: issueTitle(behind), body: issueBody(behind, ref) }
    if (issue) {
      await github(`/repos/${repo}/issues/${issue.number}`, { method: "PATCH", body: fields })
      return `updated #${issue.number}`
    }
    const created = await github(`/repos/${repo}/issues`, { method: "POST", body: { ...fields, labels: [LABEL] } })
    return `opened #${created.number}`
  }
  if (!issue) return "nothing"
  await github(`/repos/${repo}/issues/${issue.number}/comments`, {
    method: "POST",
    body: { body: `Every watched pin is current on \`${ref}\` (${pins.map((p) => `${p.arg} ${p.version}`).join(", ")}). Closing.` },
  })
  await github(`/repos/${repo}/issues/${issue.number}`, { method: "PATCH", body: { state: "closed" } })
  return `closed #${issue.number}`
}

async function main(argv) {
  const dockerfilePath = argv.includes("--dockerfile") ? argv[argv.indexOf("--dockerfile") + 1] : "Dockerfile"
  const done = await watch({
    dockerfile: readFileSync(dockerfilePath, "utf8"),
    ref: process.env.PIN_WATCH_REF ?? "dev",
    repo: process.env.GITHUB_REPOSITORY,
    dryRun: argv.includes("--dry-run"),
    github,
  })
  console.log(done)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
