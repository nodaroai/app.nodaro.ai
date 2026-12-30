// @test-watches backend/src/**/*.ts
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The text of a failed job is the owner's to read (`error_message`, and
 * `error_detail` where a read shows it), and a download error names the link
 * it could not read: often a provider's or the route's own signed address
 * (decided 2026-12-10). So:
 *  - the failure funnel (`markJobFailedDetailed`, lib/job-failure.ts) replaces
 *    every link that is not this install's own in both, before the 500
 *    character cut;
 *  - a direct `jobs` write of failure text outside the funnel is listed
 *    below: fixed words of ours, or text passed through the same replacement;
 *  - the download helpers name a link without its query and fragment
 *    (`linkForErrorText`), where a signed link keeps its signature.
 * A write of failure text through an object built elsewhere, or by SQL, is
 * not seen here.
 */

const SRC = join(__dirname, "..")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : sourceFiles(path)
    return path.endsWith(".ts") && !path.endsWith(".test.ts") && !path.endsWith(".d.ts") ? [path] : []
  })
}

const rel = (path: string): string => relative(SRC, path).split(sep).join("/")

function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1")
}

/** The text between the parenthesis at `open` and its match. */
function argumentAt(src: string, open: number): string {
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === "(") depth++
    else if (src[i] === ")" && --depth === 0) return src.slice(open + 1, i)
  }
  return ""
}

/** Each failure-text value a direct `jobs` write sets (not to null): `error_message: <value>`. */
function directFailureTextWrites(src: string): string[] {
  const values: string[] = []
  for (const from of src.matchAll(/\.from\(\s*["'`]jobs["'`]\s*\)/g)) {
    const tail = src.slice(from.index, from.index + 600)
    const write = /\.(?:update|insert|upsert)\(/.exec(tail)
    if (!write || /\.from\(|;\s*$/m.test(tail.slice(6, write.index))) continue
    const arg = argumentAt(src, from.index + write.index + write[0].length - 1)
    // A value runs to the next comma outside parentheses (two levels deep).
    for (const m of arg.matchAll(/\berror_(?:message|detail)\s*:\s*((?:[^,\n()]|\((?:[^()]|\([^()]*\))*\))+)/g)) {
      const value = m[1]!.trim()
      if (!/^null\b/.test(value)) values.push(value)
    }
  }
  return values
}

/**
 * Every direct `jobs` write of failure text outside the funnel, by file:
 * `fixed` (words of ours only), `replaced` (each value is one string of
 * ours or passes through `withoutForeignLinksInText`), or `theirs` (text
 * about the person's own destination), and why it is written there.
 */
const DIRECT_WRITERS: Record<string, { readonly count: number; readonly kind: "fixed" | "replaced" | "theirs"; readonly why: string }> = {
  "lib/job-failure.ts": { count: 2, kind: "replaced", why: "the failure funnel itself" },
  "lib/reconcile/replicate.ts": { count: 2, kind: "replaced", why: "a cancelled training (not a failure): our words, the provider's detail replaced" },
  "routes/character-training.ts": { count: 2, kind: "replaced", why: "a training dispatch that failed before its job could be claimed" },
  "routes/replicate-training-webhook.ts": { count: 1, kind: "replaced", why: "a training the provider reports cancelled" },
  "lib/reconcile/cancel-inflight-jobs.ts": { count: 1, kind: "fixed", why: "an attempt a resumed run superseded" },
  "lib/cancel-dead-text-call.ts": { count: 2, kind: "fixed", why: "a run that had already stopped responding when it was cancelled, and that its credits came back" },
  "lib/reconcile/hold-expiry.ts": { count: 1, kind: "fixed", why: "a hold that expired" },
  "lib/content-check-charge.ts": { count: 1, kind: "fixed", why: "a result the content check refused" },
  "services/workflow-engine/node-executor.ts": { count: 1, kind: "fixed", why: "a component's timeout (a number of minutes)" },
  "services/workflow-engine/inline-executor.ts": {
    count: 1,
    kind: "theirs",
    why: "the person's own webhook's send error (their own destination; a credentialed send never keeps a transport error's text)",
  },
  "ee/copilot/reconcile.ts": { count: 1, kind: "fixed", why: "a copilot turn that ended before it answered" },
  "ee/routes/copilot.ts": { count: 1, kind: "fixed", why: "a copilot turn another one claimed first" },
}

describe("a failed job's text names no link that is not this install's own", () => {
  it("the failure funnel replaces them in error_message and error_detail, before the cut", () => {
    const src = code(readFileSync(join(SRC, "lib/job-failure.ts"), "utf8"))
    // After raw network words become a sentence (`shown = readableFailureText(...)`).
    expect(src).toMatch(/const shown = readableFailureText\(input\.error_message\)/)
    // The links the job's own request carried stay readable without their query (decided 2026-12-11).
    expect(src).toMatch(/const request = await requestLinksForFailure\(jobId, shown, detail\)/)
    expect(src).toMatch(/error_message: withoutForeignLinksInText\(shown, request\)\.slice\(0, 500\)/)
    expect(src).toMatch(/const detail = input\.error_detail\b/)
    expect(src).toMatch(/error_detail: detail === null \? null : withoutForeignLinksInText\(detail, request\)/)
  })

  it("every direct jobs write of failure text is listed, and a listed one that carries outside text replaces its links", () => {
    const found: Record<string, number> = {}
    for (const f of sourceFiles(SRC)) {
      const values = directFailureTextWrites(code(readFileSync(f, "utf8")))
      if (values.length === 0) continue
      found[rel(f)] = values.length
      const listed = DIRECT_WRITERS[rel(f)]
      if (listed?.kind === "replaced") {
        // Each value is either our own words (one string) or passes through the replacement.
        for (const v of values) expect(v, `${rel(f)}: ${v}`).toMatch(/withoutForeignLinksInText\(|^"[^"]*"$/)
      }
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(DIRECT_WRITERS).map(([f, w]) => [f, w.count])))
  })

  it("the download helpers never put a link's query (a signed link's signature) in an error's text", () => {
    const src = code(readFileSync(join(SRC, "providers/video/ffmpeg-utils.ts"), "utf8"))
    const messages = [...src.matchAll(/new Error\(\s*`([^`]*)`/g)].map((m) => m[1]!)
    const naming = messages.filter((m) => /\$\{[^}]*\burl\b[^}]*\}/.test(m))
    expect(naming.length).toBeGreaterThan(5)
    for (const m of naming) expect(m).not.toMatch(/\$\{url\}/)
  })
})
