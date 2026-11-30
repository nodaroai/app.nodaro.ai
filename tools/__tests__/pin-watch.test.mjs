// @test-watches Dockerfile .github/workflows/pin-watch.yml
// The weekly pin watch (tools/ci/pin-watch.mjs): which Dockerfile pins it
// reads, how it decides a pin is behind, and what the one issue says.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { codeSpan, compareVersions, inert, issueBody, issueTitle, parseWatchedPins, pinsBehind, watch } from "../ci/pin-watch.mjs"

const root = new URL("../../", import.meta.url)
const dockerfile = readFileSync(new URL("Dockerfile", root), "utf8")

test("the Dockerfile watches the yt-dlp pin against yt-dlp/yt-dlp", () => {
  const pins = parseWatchedPins(dockerfile)
  const ytdlp = pins.find((p) => p.arg === "YT_DLP_VERSION")
  assert.ok(ytdlp, "ARG YT_DLP_VERSION carries no # pin-watch comment")
  assert.equal(ytdlp.repo, "yt-dlp/yt-dlp")
  assert.match(ytdlp.version, /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/)
})

test("deno, yt-dlp's JavaScript runtime, is watched too wherever the Dockerfile pins it", () => {
  if (!/^ARG DENO_VERSION=/m.test(dockerfile)) return
  const deno = parseWatchedPins(dockerfile).find((p) => p.arg === "DENO_VERSION")
  assert.ok(deno, "ARG DENO_VERSION carries no # pin-watch comment")
  assert.equal(deno.repo, "denoland/deno")
})

test("a pin-watch comment must sit right above an ARG and name an owner/repo", () => {
  assert.deepEqual(parseWatchedPins("# pin-watch: denoland/deno\nARG DENO_VERSION=2.9.8\n"), [
    { arg: "DENO_VERSION", version: "2.9.8", repo: "denoland/deno", line: 2 },
  ])
  assert.throws(() => parseWatchedPins("# pin-watch: denoland/deno\n\nARG DENO_VERSION=2.9.8\n"), /not directly above an ARG/)
  assert.throws(() => parseWatchedPins("# pin-watch: deno\nARG DENO_VERSION=2.9.8\n"), /not a GitHub owner\/repo/)
  assert.deepEqual(parseWatchedPins("ARG X_VERSION=1\n# a comment\n"), [])
})

test("versions compare part by part, a leading v ignored", () => {
  assert.ok(compareVersions("2026.11.23", "2026.12.01") < 0)
  assert.ok(compareVersions("2026.11.23", "2026.11.23.1") < 0)
  assert.equal(compareVersions("2026.11.23", "2026.11.23"), 0)
  assert.equal(compareVersions("2.9.8", "v2.9.8"), 0)
  assert.ok(compareVersions("2.10.0", "v2.9.8") > 0) // numeric, not text: 10 > 9
  assert.ok(compareVersions("2.9.8", "v3.0.0") < 0)
})

test("only pins older than their upstream's latest release are behind", () => {
  const pins = [
    { arg: "YT_DLP_VERSION", version: "2026.11.23", repo: "yt-dlp/yt-dlp", line: 1 },
    { arg: "DENO_VERSION", version: "2.9.8", repo: "denoland/deno", line: 2 },
  ]
  const latest = {
    "yt-dlp/yt-dlp": { tag: "2026.12.20", publishedAt: "2026-12-20T23:00:00Z" },
    "denoland/deno": { tag: "v2.9.8", publishedAt: "2026-10-21T15:28:53Z" },
  }
  const behind = pinsBehind(pins, latest)
  assert.deepEqual(behind.map((p) => [p.arg, p.version, p.latest]), [["YT_DLP_VERSION", "2026.11.23", "2026.12.20"]])
  // A pin ahead of the latest release (a pre-release, a nightly) is not behind.
  assert.deepEqual(pinsBehind([{ ...pins[1], version: "2.10.0" }], latest), [])
})

test("the issue names each pin behind, its upstream, both versions and the release date", () => {
  const behind = [{ arg: "YT_DLP_VERSION", version: "2026.11.23", repo: "yt-dlp/yt-dlp", line: 1, latest: "2026.12.20", publishedAt: "2026-12-20T23:00:00Z" }]
  assert.equal(issueTitle(behind), "Pinned binaries behind upstream: YT_DLP_VERSION 2026.11.23 → 2026.12.20")
  const body = issueBody(behind, "dev")
  assert.match(body, /The Dockerfile on `dev`/)
  assert.match(body, /\| `YT_DLP_VERSION` \| \[yt-dlp\/yt-dlp\]\(https:\/\/github\.com\/yt-dlp\/yt-dlp\/releases\) \| `2026\.11\.23` \| `2026\.12\.20` \| 2026-12-20 \|/)
})

test("a tag name from upstream cannot add a mention, a link, markdown or a table cell to the issue", () => {
  const hostile = "v9`@admin [click](https://evil.example) | **x**\n# heading"
  const behind = [{ arg: "YT_DLP_VERSION", version: "2026.11.23", repo: "yt-dlp/yt-dlp", line: 1, latest: hostile, publishedAt: "not a date" }]
  const body = issueBody(behind, "dev")
  const row = body.split("\n").find((line) => line.startsWith("| `YT_DLP_VERSION`"))
  // One row, five cells: the tag's own `|` is escaped, its line break gone.
  assert.equal(row.split(/(?<!\\)\|/).length - 2, 5)
  // The tag sits in ONE code span: its backtick stripped, so nothing ends the span early.
  assert.ok(row.includes("`v9@\u200badmin [click](https://evil.example) \\| **x**# heading`"))
  // No live mention anywhere: every @ is followed by a zero-width space.
  for (const text of [body, issueTitle(behind)]) assert.doesNotMatch(text, /@(?!\u200b)/)
  // A date that is not one is left out.
  assert.doesNotMatch(row, /not a date/)
  // The title is no markdown: the values are made inert there too.
  assert.ok(!issueTitle(behind).includes("`"))
  assert.ok(!issueTitle(behind).includes("\n"))
  assert.equal(inert("a`b\u0007c@d|e"), "abc@\u200bd\\|e")
  assert.equal(codeSpan("2.9.8"), "`2.9.8`")
})

test("the workflow runs weekly on the internal repository, reads dev, and may only write issues", () => {
  const workflow = readFileSync(new URL(".github/workflows/pin-watch.yml", root), "utf8")
  assert.match(workflow, /^\s+- cron: '\d+ \d+ \* \* \d'/m)
  assert.match(workflow, /if: github\.repository == 'nodaroai\/app\.nodaro\.ai-internal'/)
  assert.match(workflow, /ref: dev/)
  assert.match(workflow, /^permissions: \{ contents: read, issues: write \}$/m)
  assert.match(workflow, /run: node tools\/ci\/pin-watch\.mjs$/m)
})

/** A fake GitHub: the latest releases it answers, the open issues it has, and every write it was asked for. */
function fakeGithub({ latest, openIssues }) {
  const writes = []
  const github = async (path, { method = "GET", body } = {}) => {
    if (method === "GET" && path.endsWith("/releases/latest")) return latest[path.split("/").slice(2, 4).join("/")]
    if (method === "GET" && path.includes("/issues?")) return openIssues
    writes.push({ method, path, body })
    return path.endsWith("/issues") && method === "POST" ? { number: 7 } : {}
  }
  return { github, writes }
}

const ONE_PIN = "# pin-watch: yt-dlp/yt-dlp\nARG YT_DLP_VERSION=2026.11.23\n"
const run = (fake, extra = {}) =>
  watch({ dockerfile: ONE_PIN, ref: "dev", repo: "o/r", github: fake.github, log: () => {}, ...extra })

test("a pin behind with no open issue opens one, labelled pin-watch", async () => {
  const fake = fakeGithub({ latest: { "yt-dlp/yt-dlp": { tag_name: "2026.12.20", published_at: "2026-12-20T00:00:00Z" } }, openIssues: [] })
  assert.equal(await run(fake), "opened #7")
  const create = fake.writes.find((w) => w.path === "/repos/o/r/issues")
  assert.deepEqual(create.body.labels, ["pin-watch"])
  assert.match(create.body.title, /YT_DLP_VERSION 2026\.11\.23 → 2026\.12\.20/)
})

test("a pin behind with the issue open updates that one issue — never a second", async () => {
  const fake = fakeGithub({ latest: { "yt-dlp/yt-dlp": { tag_name: "2026.12.20" } }, openIssues: [{ number: 3 }] })
  assert.equal(await run(fake), "updated #3")
  assert.deepEqual(fake.writes.filter((w) => w.path !== "/repos/o/r/labels").map((w) => [w.method, w.path]), [["PATCH", "/repos/o/r/issues/3"]])
})

test("every pin current: the open issue is closed with a comment; with none open, nothing is written but the label", async () => {
  const current = { "yt-dlp/yt-dlp": { tag_name: "2026.11.23" } }
  const open = fakeGithub({ latest: current, openIssues: [{ number: 3 }] })
  assert.equal(await run(open), "closed #3")
  assert.deepEqual(open.writes.filter((w) => w.path !== "/repos/o/r/labels").map((w) => [w.method, w.path, w.body.state]), [
    ["POST", "/repos/o/r/issues/3/comments", undefined],
    ["PATCH", "/repos/o/r/issues/3", "closed"],
  ])
  const none = fakeGithub({ latest: current, openIssues: [] })
  assert.equal(await run(none), "nothing")
  assert.deepEqual(none.writes.map((w) => w.path), ["/repos/o/r/labels"])
})

test("a dry run writes nothing; a pull request carrying the label is never taken for the issue", async () => {
  const dry = fakeGithub({ latest: { "yt-dlp/yt-dlp": { tag_name: "2026.12.20" } }, openIssues: [] })
  assert.equal(await run(dry, { dryRun: true }), "nothing")
  assert.deepEqual(dry.writes, [])
  const pr = fakeGithub({ latest: { "yt-dlp/yt-dlp": { tag_name: "2026.12.20" } }, openIssues: [{ number: 9, pull_request: {} }] })
  assert.equal(await run(pr), "opened #7")
})
