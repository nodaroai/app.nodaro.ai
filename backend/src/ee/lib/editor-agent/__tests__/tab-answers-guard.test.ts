// @test-watches backend/src/ee/routes/*.ts
/**
 * No route of an agent's side hands on what the person's editor tab wrote
 * without the shaping step (`tab-answers.ts`):
 *
 *  - the routes of an agent's side are found, not listed: every route file
 *    with a route behind the MCP hop's gate (`onlyTheMcpHop`);
 *  - in each, every read of a relay outcome's answer (`.reply`, beyond asking
 *    whether it is `ok`) and every view of a run or a quote is made inside
 *    `tabAnswerForApp` / `tabFieldsForApp`, or is one of the reads below that
 *    never reach an app (each with why, and each still in the code);
 *  - every route file that sends a command to a tab shapes its answers;
 *  - every route of those files is behind the MCP hop's gate, so the person's
 *    own panel, which calls only its tab's routes, never reads a shaped answer;
 *  - the answer fields this server builds with an address are exactly the
 *    declared ones, and the frames route strips the tab's own spellings of
 *    them from that one list.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { SERVER_BUILT_ADDRESS_FIELDS } from "../tab-answers.js"

const ROUTES = fileURLToPath(new URL("../../../routes/", import.meta.url))
const routeFiles = readdirSync(ROUTES)
  .filter((name) => name.endsWith(".ts"))
  .map((name) => ({ name, text: readFileSync(join(ROUTES, name), "utf8") }))
const agentSide = routeFiles.filter((file) => /preHandler:\s*\[\s*onlyTheMcpHop\b/.test(file.text))

/** A read of what the tab answered, or a view built from what it reported. */
const TAB_READ = /\.reply\b(?!\.ok\b)|\brunView\(|\bquoteView\(|\bexportView\(|\.report\b/
const SHAPED = /\btabAnswerForApp\(|\btabFieldsForApp\(/

/** Reads of what the tab wrote that never reach an app as they are, by the text of their line. */
const NEVER_HANDED_ON: ReadonlyArray<{ file: string; line: string; why: string }> = [
  {
    file: "editor-agent-internal-runs.ts",
    line: "const quote = await keepQuote(record.sessionId, plan, video, outcome.reply.result)",
    why: "the tab's quote is checked to its strict shape (`tabQuoteOf`) and priced here; an app is handed it only through `quoteAnswer`, shaped",
  },
  {
    file: "editor-agent-internal-runs.ts",
    line: 'if (outcome.status === "answered" && !outcome.reply.ok && "error" in outcome.reply && outcome.reply.error.code === "run_not_found") {',
    why: "the tab's code only picks this server's own answer",
  },
  {
    file: "editor-agent-internal-runs.ts",
    line: 'if (outcome.status !== "answered" || outcome.reply.ok || !("error" in outcome.reply)) return null',
    why: "`tabRefusalOf`: the tab's refusal of a run command, read for its code (the run's end reason) and its new quote (kept as above); handed on through `refuseOutcome`, shaped",
  },
  {
    file: "editor-agent-internal-runs.ts",
    line: "return outcome.reply.error",
    why: "the same `tabRefusalOf`",
  },
  {
    file: "editor-agent-internal-exports.ts",
    line: "const said = isRecordOf(outcome.reply.result)?.state",
    why: "the tab's word only picks one of two of this server's own states (`awaiting_person`, `rendering`); nothing else of the result is answered",
  },
  {
    file: "editor-agent-internal-exports.ts",
    line: 'if (outcome.status !== "answered" || outcome.reply.ok || !("error" in outcome.reply)) return null',
    why: "`tabRefusalOf`: the tab's refusal of an export command, read for its code (the export's end reason, or which of this server's answers); handed on through `refuseOutcome`, shaped",
  },
  {
    file: "editor-agent-internal-exports.ts",
    line: "return outcome.reply.error",
    why: "the same `tabRefusalOf`",
  },
]

/**
 * A source's text with every comment blanked, its lines where they were: the comments the TypeScript parser finds
 * around every node and token (so a "//" inside a string, a template or a regular expression stays). A call named
 * only in a comment never counts as made.
 */
function withoutComments(text: string): string {
  const file = ts.createSourceFile("route.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const comments = new Map<number, number>()
  const collect = (at: number) => {
    for (const range of [...(ts.getLeadingCommentRanges(text, at) ?? []), ...(ts.getTrailingCommentRanges(text, at) ?? [])]) comments.set(range.pos, range.end)
  }
  const visit = (node: ts.Node) => {
    collect(node.getFullStart())
    collect(node.getEnd())
    for (const child of node.getChildren(file)) visit(child)
  }
  visit(file)
  let out = text
  for (const [from, to] of comments) out = out.slice(0, from) + out.slice(from, to).replace(/[^\n]/g, " ") + out.slice(to)
  return out
}

const codeLines = (text: string) =>
  withoutComments(text)
    .split("\n")
    .map((line, n) => ({ n: n + 1, line: line.trim() }))
    .filter(({ line }) => line !== "")

describe("what the tab wrote, on an agent's side", () => {
  it("the agent's side is found: the commands and the runs routes among its files", () => {
    expect(agentSide.map((file) => file.name)).toEqual(expect.arrayContaining(["editor-agent-internal.ts", "editor-agent-internal-runs.ts"]))
  })

  it("every read of a tab's answer or report is shaped, or is a read that never reaches an app", () => {
    const unshaped: string[] = []
    const used = new Set<(typeof NEVER_HANDED_ON)[number]>()
    for (const file of agentSide) {
      for (const { n, line } of codeLines(file.text)) {
        if (!TAB_READ.test(line) || SHAPED.test(line)) continue
        const known = NEVER_HANDED_ON.find((entry) => entry.file === file.name && entry.line === line)
        if (known) used.add(known)
        else unshaped.push(`${file.name}:${n}: ${line}`)
      }
    }
    expect(unshaped).toEqual([])
    // Every entry still names a line: a read that moved or went away leaves no stale reason behind.
    expect(NEVER_HANDED_ON.filter((entry) => !used.has(entry))).toEqual([])
  })

  it("a call named only in a comment is no call: comments are blanked before a line is read, strings kept", () => {
    const source = [
      "const a = outcome.reply.result // tabFieldsForApp(view)",
      "/* tabAnswerForApp( */ const b = outcome.reply.result",
      'const c = "https://example.invalid/x" + outcome.reply.result',
      "const d = `${x}//${y}` + tabFieldsForApp(view)",
      "if (x) { f({ a: `${g({ b: 1 })}` }) } // tabAnswerForApp(",
      "const e = `a` + outcome.reply.result",
      "const f = /^https?:\\/\\// .test(x) && outcome.reply.result",
      "const g = /[/*]/.test(x)",
      "const h = outcome.reply.result",
    ].join("\n")
    const lines = codeLines(source)
    expect(lines.map(({ line }) => SHAPED.test(line))).toEqual([false, false, false, true, false, false, false, false, false])
    // A regular expression ending in "//" or holding "/*" opens no comment: the reads after it are still read.
    expect(lines[6]!.line).toContain("outcome.reply.result")
    expect(lines[8]!.line).toBe("const h = outcome.reply.result")
    expect(lines[2]!.line).toContain('"https://example.invalid/x"')
    expect(lines[3]!.line).toBe("const d = `${x}//${y}` + tabFieldsForApp(view)")
    // As the files' own check reads them: the commented call does not make the read shaped.
    expect(lines.filter(({ line }) => TAB_READ.test(line) && !SHAPED.test(line))).toHaveLength(6)
  })

  it("every route file that sends a tab a command shapes its answers, and answers only over the MCP hop", () => {
    const senders = routeFiles.filter((file) => /\brelay\(\)\.send\(/.test(file.text))
    expect(senders.length).toBeGreaterThan(0)
    for (const file of senders) {
      expect(SHAPED.test(withoutComments(file.text)), `${file.name} sends a command and never shapes its answer`).toBe(true)
      // Each of its routes is behind the gate: the panel's routes live in another file.
      const routes = [...file.text.matchAll(/app\.(?:get|post|put|patch|delete)\b[^(]*\(\s*\n?\s*"[^"]+",\s*\n?\s*\{([^}]*)\}/g)]
      // Every route of the file is read (one written another way would otherwise go unchecked).
      expect(routes.length, file.name).toBe(file.text.match(/\bapp\.(?:get|post|put|patch|delete)\b/g)!.length)
      for (const [route, options] of routes) expect(options, route.slice(0, 120)).toMatch(/preHandler:\s*\[\s*onlyTheMcpHop\b/)
    }
  })

  it("the fields this server builds with an address are exactly the declared ones, read from one list", () => {
    expect(SERVER_BUILT_ADDRESS_FIELDS).toEqual({ session: ["link"], frames: ["urls", "sheetUrl", "expiresAt", "image"] })
    const framesRoute = routeFiles.find((file) => file.name === "editor-agent.ts")!.text
    expect(framesRoute).toContain("const STORED_FRAME_KEYS = SERVER_BUILT_ADDRESS_FIELDS.frames")
    // A frames answer is the tab's result without those keys, in any spelling, and then what this server stored:
    // the shaping step passes those fields on as this server's own.
    expect(framesRoute).toContain("result: { ...tabFramesResult(input.result), ...stored }")
  })
})
