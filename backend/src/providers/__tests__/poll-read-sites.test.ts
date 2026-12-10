// @test-watches backend/src/providers/**/*.ts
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
 * Not covered: a loop paced some other way (a bare timer). Replicate's wait
 * is the one provider loop outside: the Replicate SDK reads its status and
 * sends a failed read again by itself.
 */
import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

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
