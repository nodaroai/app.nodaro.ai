// tools/__tests__/estimate-count-arrays-guard.test.mjs
// @test-watches backend/src/** frontend/src/** packages/*/src/**
// A run estimate counts how many times a node runs (`nodeRuns`) and how many
// clips a Bundle hands a join (`itemsOnWire`) from what the graph holds:
// a list's items, a setting read through a unit's run rule, nested fan-outs
// multiplied together. Those counts are user-controlled and can be very large
// (a list of 2 through four chained splits of up to 99 layers is ~192 million
// runs), so an estimate prices by the COUNT — per wire, per run, arithmetic —
// and never builds a list one entry per item (decided 2026-12-24: such a list
// once took the server's estimate down with a RangeError and hung the editor).
//
// This fails an estimate module (tests excluded) that builds an array whose
// length is not a constant: `Array.from({ length: <expr> })` (or the shorthand
// `{ length }`), `new Array(<expr>)`, or `Array(<expr>)` read on (`.fill`,
// `.keys()` as in `[...Array(n).keys()]`, `.map`, `.entries`, `.values`). An
// estimate module is one that reads a fan-out count (it names one of
// FAN_OUT_COUNTS, the count parameters included), or one of the pricing rules
// such a count is handed to (PRICED_BY_COUNT). A length that is a numeric
// literal or an UPPER_CASE constant passes; any other is listed in ALLOWED,
// keyed by its file, the function it is in and its length, with the reason its
// length is bounded by something other than a fan-out count. A text scan, not a
// parser: the function is the nearest named one declared above the array.
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

const root = new URL("../../", import.meta.url)
const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 }).split("\n").filter(Boolean)

/** The names a module reads a fan-out count through: naming one makes it an estimate module. */
const FAN_OUT_COUNTS = /\b(?:graphRunsOf|serverRunsOf|runCounterOf|nodeRunsBy|nodeRuns|itemsOnWire|runsOnWire|runsOf|wireFanInCount|selectedFanOutCount|selectedItemCount|unitListMost|getFanOutMultiplier|editPlanClipFanOut)\b/

/** The pricing rules a count is handed to (by clip runs and counts), scanned whether or not they name a count. */
const PRICED_BY_COUNT = [
  "frontend/src/lib/upstream-duration.ts",
  // The lists a run hands on, and the groups of its equal runs with their prices: all by their counts.
  "frontend/src/lib/priced-groups.ts",
  "packages/render-rules/src/counted-list.ts",
  "packages/render-rules/src/group-prices.ts",
  "packages/render-rules/src/run-groups.ts",
  "packages/render-rules/src/video-utility-units.ts",
  "packages/shared/src/credit-estimators/",
  "packages/shared/src/selector.ts",
]

/** `<file>#<function>: <length expression>` → why that length is bounded by something other than a fan-out count. */
const ALLOWED = new Map([
  // The listing's "one more item" price fills a List with the items it saved plus one: as long as the
  // list the workflow already stores (its text is in memory, and the request body bounds it). Where a
  // longer list stands beside it, it is filled past that one too, only while that one is no longer
  // than the constant LONGEST_LIST_OUTGROWN: never with a count multiplied through the graph.
  ["backend/src/ee/billing/credits.ts#withListItemCount: count", "the saved items of a stored List plus one, else held to the constant LONGEST_LIST_OUTGROWN"],
  // The pictures one wire gives one run, each by a name of its own: the first ITEMS_NAMED_AT_MOST of them at most.
  ["backend/src/ee/billing/minimax-h3-wired-pictures.ts#picturesOn: count - known.length", "held to the constant ITEMS_NAMED_AT_MOST"],
])

const SOURCE = /^(?:backend\/src|frontend\/src|packages\/[^/]+\/src)\/.*\.[cm]?[jt]sx?$/
const TEST = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/
const GENERATED = /\.generated\.[cm]?[jt]s$|\/_generated\//

/** A length that cannot follow a count: a numeric literal, or an UPPER_CASE constant (optionally a member of one, or a difference of two). */
const CONSTANT = /^(?:\d+|[A-Z][A-Z0-9_]*(?:\.[A-Z][A-Z0-9_]*)*)(?:\s*[-+]\s*(?:\d+|[A-Z][A-Z0-9_]*(?:\.[A-Z][A-Z0-9_]*)*))*$/

/** The named functions a module declares, by where each starts: `function f`, or `const f = (` / `= async (` / `= function`. */
const DECLARATION = /\bfunction\s+([A-Za-z_$][\w$]*)|\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>)/g

/** The nearest named function declared above `index` ("<top>" when none). */
function enclosingFunction(src, index) {
  let name = "<top>"
  for (const m of src.matchAll(DECLARATION)) {
    if (m.index >= index) break
    name = m[1] ?? m[2]
  }
  return name
}

/** Every array a module builds by length, as `<function>: <length expression>`, in order of the patterns below. */
export function countArrayLengths(src) {
  // An argument with up to two levels of nested parentheses (`Math.max(1, wireFanInCount(e))`).
  const arg = String.raw`((?:[^{}()]|\((?:[^()]|\([^()]*\))*\))+?)`
  const patterns = [
    String.raw`Array\.from\(\s*\{\s*length:\s*${arg}\s*\}`,
    // The shorthand `{ length }`: a variable named length.
    String.raw`Array\.from\(\s*\{\s*(length)\s*\}`,
    String.raw`\bnew Array\(\s*${arg}\s*\)`,
    // `Array(n)` read on: `.fill(…)`, `[...Array(n).keys()]`, `.map`, `.entries()`, `.values()` — never a
    // member named Array (`x.Array(`) or `new Array(` (above); a spread (`...Array(`) is one.
    String.raw`(?<![\w$])(?<!(?<!\.\.)\.)(?<!\bnew\s+)Array\(\s*${arg}\s*\)\s*\.(?:fill|keys|map|entries|values)\b`,
  ]
  const out = []
  for (const pattern of patterns) {
    for (const m of src.matchAll(new RegExp(pattern, "g"))) out.push(`${enclosingFunction(src, m.index)}: ${m[1].trim()}`)
  }
  return out
}

/** The length expression of a `countArrayLengths` entry. */
const lengthOf = (entry) => entry.slice(entry.indexOf(": ") + 2)

/** The estimate modules: product sources that read a fan-out count, and the rules a count is priced by. */
function estimateModules() {
  return tracked.filter((f) => SOURCE.test(f) && !TEST.test(f) && !GENERATED.test(f)).filter((f) => {
    if (PRICED_BY_COUNT.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p))) return true
    return FAN_OUT_COUNTS.test(readFileSync(new URL(f, root), "utf8"))
  })
}

test("countArrayLengths finds every array built by length, constant or not, in the function it is built in", () => {
  const src = [
    "function listed(n) {",
    "  const a = Array.from({ length: n }, () => e)",
    "  const b = Array.from({ length: itemsOnWire(e) }, () => e)",
    "}",
    "const priced = (items, count) => {",
    "  const c = new Array(items.length).fill('')",
    "  const d = Array(count).fill(0)",
    "  const e = Array.from({ length: MAX_ITEMS }, (_, i) => i)",
    "}",
    "export async function joined(length, ordered) {",
    "  const f = LIMITS.flatMap(() => Array.from({ length: LIMITS.MAX - LIMITS.MIN + 1 }))",
    "  const g = ordered.flatMap((e) => Array.from({ length: Math.max(1, wireFanInCount(e)) }, () => d))",
    "  const h = Array.from({ length }, () => 0)",
    "  const i = [...Array(runs).keys()]",
    "  const j = Array(runs).map((_, k) => k)",
    "  const k = shape.Array(runs).fill(0)",
    "}",
  ].join("\n")
  assert.deepEqual(countArrayLengths(src), [
    "listed: n",
    "listed: itemsOnWire(e)",
    "priced: MAX_ITEMS",
    "joined: LIMITS.MAX - LIMITS.MIN + 1",
    "joined: Math.max(1, wireFanInCount(e))",
    "joined: length",
    "priced: items.length",
    "priced: count",
    "joined: runs",
    "joined: runs",
  ])
  assert.equal(CONSTANT.test("MAX_ITEMS"), true)
  assert.equal(CONSTANT.test("VIDEO_DEPTH_LIMITS.FAL_MAX_SECONDS"), true)
  assert.equal(CONSTANT.test("42"), true)
  assert.equal(CONSTANT.test("KLING_SET_MAX - KLING_SET_MIN + 1"), true)
  assert.equal(CONSTANT.test("n"), false)
  assert.equal(CONSTANT.test("clipCount"), false)
  assert.equal(CONSTANT.test("itemsOnWire(e)"), false)
})

test("the scan reaches the estimate modules it guards", () => {
  const scanned = new Set(estimateModules())
  for (const f of [
    "packages/render-rules/src/node-fan-out.ts",
    "packages/render-rules/src/run-counter.ts",
    "packages/render-rules/src/run-groups.ts",
    "packages/render-rules/src/counted-list.ts",
    "packages/render-rules/src/node-run-lists.ts",
    "frontend/src/lib/run-counts.ts",
    "packages/render-rules/src/video-utility-units.ts",
    "packages/shared/src/credit-estimators/video-utils.ts",
    "backend/src/ee/billing/credits.ts",
    "frontend/src/lib/video-utility-estimate.ts",
    "frontend/src/lib/upstream-duration.ts",
  ]) assert.ok(scanned.has(f), `${f} is not scanned`)
})

test("no estimate module builds an array as long as a count it did not fix", () => {
  const found = new Set()
  const offenders = []
  for (const f of estimateModules()) {
    for (const entry of countArrayLengths(readFileSync(new URL(f, root), "utf8"))) {
      if (CONSTANT.test(lengthOf(entry))) continue
      const key = `${f}#${entry}`
      if (ALLOWED.has(key)) found.add(key)
      else offenders.push(key)
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "price by the count (per wire, per run: estimateCombineVideosCreditsOfRuns, videoUtilityUnitsOfRuns, selectedItemCount) — never a list one entry per item; a length bounded by something else goes in ALLOWED with its reason",
  )
  assert.deepEqual([...ALLOWED.keys()].filter((k) => !found.has(k)), [], "an ALLOWED entry that no longer matches: remove it")
})
