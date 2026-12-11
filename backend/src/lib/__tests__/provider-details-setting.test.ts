// @test-watches backend/src/**/*.ts
// HIDE_PROVIDER_DETAILS (lib/provider-details.ts): one server setting that
// hides a deployment's provider details from everyone who uses it, its own
// admins included. These tests hold the setting itself: how it is read, that
// a bad value refuses to boot, that it is read in ONE place, and that nothing
// on the side that RUNS work reaches it, directly or through a helper — the
// setting changes what is shown, never how a generation is routed or run.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import {
  HIDE_PROVIDER_DETAILS,
  adminSeesProviderDetails,
  parseHideProviderDetails,
  providerDetailsBootLine,
  providerDetailsHidden,
} from "../provider-details.js"
import { jobRowFailureTextReachesNonAdmin } from "../provider-words.js"
import { SCAN_TIMEOUT_MS } from "./source-ast.js"
import { settingReach, type ReachRef, type ReachResult } from "./setting-reach.js"

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

function restore(): void {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
}

describe("parseHideProviderDetails", () => {
  it.each([
    [undefined, false],
    ["", false],
    ["  ", false],
    ["false", false],
    ["FALSE", false],
    ["0", false],
    [" false ", false],
    ["true", true],
    ["TRUE", true],
    ["1", true],
    [" true ", true],
  ])("reads %j as %s", (raw, expected) => {
    expect(parseHideProviderDetails(raw)).toBe(expected)
  })

  it.each(["yes", "on", "2", "hide", "tru"])("reads %j as no value at all (the config refuses it)", (raw) => {
    expect(parseHideProviderDetails(raw)).toBeUndefined()
  })
})

describe("providerDetailsHidden — read at call time", () => {
  afterEach(restore)

  it("is off when the variable is unset, blank, false or 0", () => {
    for (const value of [undefined, "", "false", "0"]) {
      if (value === undefined) delete process.env.HIDE_PROVIDER_DETAILS
      else process.env.HIDE_PROVIDER_DETAILS = value
      expect(providerDetailsHidden()).toBe(false)
    }
  })

  it("is on for true and 1, and follows a change without a reload", () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    expect(providerDetailsHidden()).toBe(true)
    process.env.HIDE_PROVIDER_DETAILS = "0"
    expect(providerDetailsHidden()).toBe(false)
    process.env.HIDE_PROVIDER_DETAILS = "1"
    expect(providerDetailsHidden()).toBe(true)
  })

  it("counts a value the config would refuse as on: a typo never shows what it meant to hide", () => {
    process.env.HIDE_PROVIDER_DETAILS = "yes"
    expect(providerDetailsHidden()).toBe(true)
  })

  it("an admin sees the details only where they are not hidden; anyone else never through this", () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    expect(adminSeesProviderDetails(true)).toBe(true)
    expect(adminSeesProviderDetails(false)).toBe(false)
    process.env.HIDE_PROVIDER_DETAILS = "true"
    expect(adminSeesProviderDetails(true)).toBe(false)
    expect(adminSeesProviderDetails(false)).toBe(false)
  })

  it("logs one boot line only where the details are hidden", () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    expect(providerDetailsBootLine("server")).toBeNull()
    process.env.HIDE_PROVIDER_DETAILS = "true"
    expect(providerDetailsBootLine("server")).toBe(
      `[provider-details] server: provider details are hidden on this deployment (${HIDE_PROVIDER_DETAILS})`,
    )
  })
})

describe("HIDE_PROVIDER_DETAILS in the config schema", () => {
  beforeEach(() => {
    vi.resetModules()
  })
  afterEach(restore)

  it.each(["true", "1", "false", "0", "", " TRUE "])("boots with %j", async (raw) => {
    process.env.HIDE_PROVIDER_DETAILS = raw
    await expect(import("../config.js")).resolves.toBeDefined()
  })

  it("boots with the variable unset", async () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    await expect(import("../config.js")).resolves.toBeDefined()
  })

  it("refuses to boot on anything else", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "yes"
    await expect(import("../config.js")).rejects.toThrow(/HIDE_PROVIDER_DETAILS/)
  })
})

// ── Who reads it ────────────────────────────────────────────────────────────

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === "node_modules" || name === "__tests__" || name === "_generated") continue
      out.push(...sourceFiles(full))
    } else if (name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts")) {
      out.push(full)
    }
  }
  return out
}

const FILES = sourceFiles(SRC).map((file) => ({
  rel: relative(SRC, file).split(sep).join("/"),
  text: readFileSync(file, "utf8"),
}))

/** The setting's own module and the config schema entry that documents it. */
const NAMES_THE_VARIABLE = new Set(["lib/provider-details.ts", "lib/config.ts"])

/**
 * The side that RUNS work: providers, workers, the workflow engine, the
 * routing seams and the recovery passes, the film pipeline and the video
 * director, the wait the in-worker callers share, the plugin toolkit (what a
 * plugin runs with), and what holds, charges and settles. The setting changes
 * what a deployment SHOWS, so none of these may reach it — a run is routed,
 * sent, charged and finished the same way whatever it says.
 */
const RUNNING_SIDE = [
  /^providers\//,
  /^workers\//,
  /^services\/workflow-engine\//,
  /^lib\/reconcile\//,
  /^lib\/alternate-route/,
  /^lib\/image-route/,
  /^lib\/llm\//,
  /^lib\/llm-client/,
  /^nodes\/[^/]+\/(?:worker|payload)\.ts$/,
  /^ee\/video-director\//,
  /^ee\/pipelines\//,
  /^ee\/workers\//,
  /^lib\/mcp\/tools\/_wait-for-job\.ts$/,
  /^lib\/private-plugins\/toolkit\.ts$/,
  /^lib\/insert-job\.ts$/,
  /^lib\/job-finalize\.ts$/,
  /^lib\/job-failure\.ts$/,
  /^lib\/concurrency-lanes\//,
  /^middleware\/credit-guard\.ts$/,
  /^ee\/lib\/credit-guard-impl\.ts$/,
  /^ee\/billing\/credits\.ts$/,
]

/** A read of the variable: from the environment or the parsed config, by name or by the exported constant. */
const READS_THE_VARIABLE =
  /\b(?:env|config)\s*(?:\.\s*HIDE_PROVIDER_DETAILS\b|\[\s*(?:["']HIDE_PROVIDER_DETAILS["']|HIDE_PROVIDER_DETAILS)\s*\])/

describe("HIDE_PROVIDER_DETAILS has one reader", () => {
  it("only lib/provider-details.ts reads the variable (and config.ts declares it)", () => {
    const readers = FILES.filter(({ rel, text }) => !NAMES_THE_VARIABLE.has(rel) && READS_THE_VARIABLE.test(text)).map(({ rel }) => rel)
    expect(readers, "read the setting through providerDetailsHidden(), never the variable").toEqual([])
  })

  it("the scan sees the one reader it allows", () => {
    const own = FILES.find(({ rel }) => rel === "lib/provider-details.ts")
    expect(own && READS_THE_VARIABLE.test(own.text)).toBe(true)
  })
})

// ── What reaches it ─────────────────────────────────────────────────────────

/**
 * Where the running side names something that reaches the setting while the
 * setting never changes what it does (lib/__tests__/setting-reach.ts reads
 * names, not what a callee does with them). Each entry must still name such a
 * thing, so the list only shrinks; the first carries its proof below.
 */
const BOUNDARIES = new Map<string, string>([
  [
    "lib/provider-words.ts#jobRowFailureTextReachesNonAdmin",
    "judges the words as they are KEPT: it asks providerWordsShownTo with \"kept\", which never reads the setting",
  ],
  [
    "lib/private-plugins/toolkit.ts#readJobsOwnedBy",
    "what a plugin reads of its own jobs to answer the person it serves: the view rewrites only words (the failure text and the notices), never a key, a status or a result, and the plugins decide from a job's status and links, never from those words",
  ],
  [
    "lib/private-plugins/toolkit.ts#buildToolkit > features.providerDetailsHidden",
    "the setting handed to a plugin for what it serves; the host decides nothing from it",
  ],
  [
    "lib/private-plugins/toolkit.ts#buildToolkit > sse.create",
    "a plugin's event stream to its client, sent through the funnel every stream is (lib/sse.ts)",
  ],
  [
    "lib/private-plugins/toolkit.ts#foundersSlackFor > post",
    "a plugin's message to the founders' Slack: a message the deployment sends, held where the details are hidden (ee/notifications/plugin-founders-slack.ts)",
  ],
])

const FILE_TEXT = new Map(FILES.map(({ rel, text }) => [rel, text]))

let treeReach: ReachResult | undefined
/** The analysis of the whole tree, once for every test that reads it. */
function reachOfTree(): ReachResult {
  treeReach ??= settingReach({ files: FILE_TEXT, seed: "lib/provider-details.ts", seedReads: READS_THE_VARIABLE, boundaries: BOUNDARIES.keys() })
  return treeReach
}

const onRunningSide = (unit: string): boolean => RUNNING_SIDE.some((pattern) => pattern.test(unit.slice(0, unit.indexOf("#"))))
const described = (ref: ReachRef): string => `${ref.unit}${ref.member ? ` > ${ref.member}` : ""} -> ${ref.via}`

describe("nothing on the running side reaches HIDE_PROVIDER_DETAILS, directly or through a helper", () => {
  it("no declaration on the running side names one that reaches the setting, at any depth", () => {
    const reached = reachOfTree().refs.filter((ref) => onRunningSide(ref.unit)).map(described)
    expect(reached, "the setting hides what is shown; routing and running must not read it, through any module").toEqual([])
  }, SCAN_TIMEOUT_MS)

  it("every boundary still names something that reaches the setting (the list only shrinks)", () => {
    const used = reachOfTree().boundariesUsed
    expect([...BOUNDARIES.keys()].filter((boundary) => !used.has(boundary))).toEqual([])
  }, SCAN_TIMEOUT_MS)

  it("the scan follows helpers: a served job answer reaches the setting several modules away", () => {
    const units = new Set(reachOfTree().refs.map((ref) => ref.unit))
    // jobView -> jobOutputShown (public-job-data) -> failureTextShown -> withoutProviderNames -> providerDetailsHidden
    expect(units).toContain("lib/failure-text-shown.ts#failureTextShown")
    expect(units).toContain("lib/mcp/tools/_job-view.ts#jobView")
  }, SCAN_TIMEOUT_MS)

  it("jobRowFailureTextReachesNonAdmin answers alike whatever the setting says (its boundary's proof)", () => {
    const rows = [
      { status: "failed", error_message: "KIE returned 500", error_detail: "upstream said no" },
      { status: "completed", error_message: null, error_detail: "upstream said no" },
      { status: "cancelled", error_message: "Stopped", error_detail: null },
      { error_detail: "upstream said no" },
      {},
    ]
    const answers = (value: string | undefined) => {
      if (value === undefined) delete process.env.HIDE_PROVIDER_DETAILS
      else process.env.HIDE_PROVIDER_DETAILS = value
      return rows.flatMap((row) => [jobRowFailureTextReachesNonAdmin(row, false), jobRowFailureTextReachesNonAdmin(row, true)])
    }
    try {
      expect(answers("true")).toEqual(answers(undefined))
      expect(answers("1")).toEqual(answers("false"))
    } finally {
      restore()
    }
  })
})

describe("settingReach — the analysis the guard runs, on a tree of its own", () => {
  const SEED = "lib/setting.ts"
  const SEED_TEXT = [
    "export const NAME = \"HIDE_PROVIDER_DETAILS\"",
    "export function hidden(): boolean { return process.env.HIDE_PROVIDER_DETAILS === \"true\" }",
  ].join("\n")
  const workersOf = (files: Record<string, string>, boundaries: string[] = []): string[] =>
    settingReach({ files: new Map(Object.entries({ [SEED]: SEED_TEXT, ...files })), seed: SEED, seedReads: READS_THE_VARIABLE, boundaries })
      .refs.filter((ref) => ref.unit.startsWith("workers/"))
      .map(described)
      .sort()

  it("follows a helper module, a re-export, a namespace and a destructured dynamic import; naming the variable is no read", () => {
    expect(workersOf({
      "lib/view.ts": "import { hidden } from \"./setting.js\"\nexport function shown(text: string): string { return hidden() ? \"x\" : text }\n",
      "lib/index.ts": "export { shown as shownText } from \"./view.js\"\n",
      "workers/a.ts": "import { shownText } from \"../lib/index.js\"\nexport function runA(): string { return shownText(\"t\") }\n",
      "workers/b.ts": "export async function runB(): Promise<string> {\n  const { shown } = await import(\"../lib/view.js\")\n  return shown(\"t\")\n}\n",
      "workers/c.ts": "import * as view from \"../lib/view.js\"\nexport const runC = (): string => view.shown(\"t\")\n",
      "workers/d.ts": "import { NAME } from \"../lib/setting.js\"\nexport function runD(): string { return NAME }\n",
      "workers/e.ts": "import { shown } from \"../lib/view.js\"\nawait Promise.resolve(shown(\"at load\"))\n",
    })).toEqual([
      "workers/a.ts#runA -> lib/index.ts#shownText",
      "workers/b.ts#runB -> lib/view.ts#shown",
      "workers/c.ts#runC -> lib/view.ts#shown",
      "workers/e.ts#(module) -> lib/view.ts#shown",
    ])
  })

  it("names the member of an object a declaration builds; a boundary there holds back that member alone", () => {
    const files = {
      "lib/view.ts": "import { hidden } from \"./setting.js\"\nexport const view = (t: string) => (hidden() ? \"x\" : t)\n",
      "workers/kit.ts": [
        "import { hidden } from \"../lib/setting.js\"",
        "import { view } from \"../lib/view.js\"",
        "export function kit() {",
        "  return { flags: { hidden: hidden() }, jobs: { read: (t: string) => view(t), wait: () => 1 } }",
        "}",
        "export const caller = () => kit()",
      ].join("\n"),
    }
    expect(workersOf(files)).toEqual([
      "workers/kit.ts#caller -> kit",
      "workers/kit.ts#kit > flags.hidden -> lib/setting.ts#hidden",
      "workers/kit.ts#kit > jobs.read -> lib/view.ts#view",
    ])
    expect(workersOf(files, ["workers/kit.ts#kit > flags.hidden"])).toEqual([
      "workers/kit.ts#caller -> kit",
      "workers/kit.ts#kit > jobs.read -> lib/view.ts#view",
    ])
    expect(workersOf(files, ["workers/kit.ts#kit > flags.hidden", "workers/kit.ts#kit > jobs.read"])).toEqual([])
  })
})
