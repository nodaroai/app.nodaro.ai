// @test-watches backend/src/providers/kie/video.ts backend/src/providers/kie/seedance-draft.ts backend/src/providers/kie/grok-extend.ts backend/src/providers/kie/audio.ts
/**
 * A video lane of this provider records what it billed for its task (`jobs.provider_cost`)
 * through ONE rule, `kieRecordedCost` (billed-cost.ts): the task record's
 * `creditsConsumed`, marked `provider_bill`, else the lane's own estimate,
 * marked `list_price` (the catalog figure) or `formula` (a figure the code
 * computes). The basis rides to `jobs.provider_cost_basis`.
 *
 * Video files (video.ts, seedance-draft.ts, grok-extend.ts), read as syntax:
 *  1. Every object that sets a `cost` (other than `null`) also states its
 *     `costBasis`. A cost with no basis fails, whatever produces it: the
 *     catalog figure, a variable, or a function's figure (`cost: tierCostUsd`,
 *     `cost: someFormula(...)`): route it through `kieRecordedCost`.
 *  2. A basis written as a literal (`costBasis: "list_price"`) is an estimate
 *     recorded without reading the task's record. Each such site is listed
 *     below by the method that holds it, with how many and why. The list only
 *     shrinks.
 *  3. Every lane that reads the record calls `kieRecordedCost`, counted per
 *     method below.
 *
 * Audio (audio.ts) keeps the older text rule: no lane there reads a task's
 * bill yet, and its catalog-figure sites are listed.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import ts from "typescript"

const KIE_DIR = join(__dirname, "..")

/** Video lanes that state an estimate without reading the task's record, per file: method → how many sites, and why. */
const STATED_ESTIMATE_SITES: Readonly<Record<string, Readonly<Record<string, { count: number; why: string }>>>> = {
  "video.ts": {
    imageToVideo: { count: 1, why: "this model's record-detail poll returns only the video's URL (runway-client.ts pollRunwayRecordDetail)" },
    textToVideo: { count: 1, why: "this model's record-detail poll returns only the video's URL (runway-client.ts pollRunwayRecordDetail)" },
    videoToVideo: { count: 1, why: "Runway Aleph: its record-info poll returns only the video's URL (runway-client.ts pollAlephRecordInfo)" },
  },
  "seedance-draft.ts": {},
  "grok-extend.ts": {},
}

/** Video methods that read the task's record: each calls `kieRecordedCost` once per branch it holds. */
const RECORDED_COST_SITES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  // The generic createTask branch of Image and Text to Video, through one helper.
  // VEO (Image/Text to Video). Kling 3.0 and 3 Omni, Gemini Omni (1.1 and Flash 1.2), Wan 3.0,
  // Vidu Q4, Kling 4.0 and 4.5 Preview, Grok 1.5, PixVerse V6 Max and V7, LTX 2.5, Magi 2: their formula as the estimate.
  // Video to Video: Luma Modify, HappyHorse Edit, Wan VideoEdit, and the shared branch.
  // Motion Transfer: Kling 3.0, Wan Animate, Kling 2.6. Lip Sync (two estimates), Video Lip Sync, Speech to Video.
  "video.ts": {
    recordedGenericVideoCost: 1,
    imageToVideo: 1,
    textToVideo: 1,
    runKling3: 1,
    runKling3Omni: 1,
    runGeminiOmni: 1,
    runGeminiOmni12: 1,
    runWan3: 1,
    runViduQ4: 1,
    runKling4: 1,
    runKling45: 1,
    runGrokVideo15: 1,
    runPixverseV6Max: 1,
    runPixverseV7: 1,
    runLtx25: 1,
    runMagi2: 1,
    runMuseVideo2: 1,
    videoToVideo: 4,
    motionTransfer: 3,
    lipSync: 2,
    lipSyncVideo: 1,
    speechToVideo: 1,
  },
  // The Draft finalize: its seconds formula as the estimate.
  "seedance-draft.ts": { runSeedanceDraftFinalize: 1 },
  // Grok Extend: its rate for the seconds added, at the source's size, as the estimate.
  "grok-extend.ts": { runGrokExtend: 1 },
}

interface CostObject { owner: string; line: number; basis: "none" | "literal" | "value" }

function nameOf(node: ts.Node): string | null {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name && ts.isIdentifier(node.name)) return node.name.text
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) return node.name.text
  return null
}

function propName(p: ts.ObjectLiteralElementLike): string | null {
  if ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return p.name.text
  return null
}

/** Every object literal that sets a non-null `cost`, and every `kieRecordedCost(` call, by the named function that holds it. */
function scan(text: string): { costObjects: CostObject[]; recordedCalls: Record<string, number> } {
  const sf = ts.createSourceFile("x.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const costObjects: CostObject[] = []
  const recordedCalls: Record<string, number> = {}
  const visit = (node: ts.Node, owner: string): void => {
    const here = nameOf(node) ?? owner
    if (ts.isObjectLiteralExpression(node)) {
      const cost = node.properties.find((p) => propName(p) === "cost")
      const isNull = cost !== undefined && ts.isPropertyAssignment(cost) && cost.initializer.kind === ts.SyntaxKind.NullKeyword
      if (cost && !isNull) {
        const basis = node.properties.find((p) => propName(p) === "costBasis")
        const literal = basis !== undefined && ts.isPropertyAssignment(basis) && ts.isStringLiteralLike(basis.initializer)
        costObjects.push({ owner: here, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, basis: !basis ? "none" : literal ? "literal" : "value" })
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "kieRecordedCost") {
      recordedCalls[here] = (recordedCalls[here] ?? 0) + 1
    }
    node.forEachChild((c) => visit(c, here))
  }
  visit(sf, "(top level)")
  return { costObjects, recordedCalls }
}

function countBy<T>(items: readonly T[], key: (t: T) => string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1
  return out
}

describe("the guard's matcher", () => {
  it("sees a cost set through a function or a variable with no basis", () => {
    const { costObjects, recordedCalls } = scan([
      "function runA() { return { url, cost: tierCostUsd } }",
      "function runB() { return { url, cost: someFormula(1, 2) } }",
      "function runC() { return { url, cost: null } }",
      "function runD() { const r = kieRecordedCost(rec, 1, \"formula\"); return { url, ...r } }",
      "function runE() { return { url, cost: 1, costBasis: \"list_price\" } }",
    ].join("\n"))
    expect(costObjects.map((o) => `${o.owner}:${o.basis}`)).toEqual(["runA:none", "runB:none", "runE:literal"])
    expect(recordedCalls).toEqual({ runD: 1 })
  })
})

describe("video lanes state their cost's basis and read the task's bill through kieRecordedCost", () => {
  for (const file of Object.keys(RECORDED_COST_SITES)) {
    const parsed = () => scan(readFileSync(join(KIE_DIR, file), "utf8"))

    it(`${file}: no cost is set without its basis`, () => {
      expect(parsed().costObjects.filter((o) => o.basis === "none").map((o) => `${o.owner} (line ${o.line})`)).toEqual([])
    })

    it(`${file}: only the listed branches state an estimate without reading the task's record`, () => {
      const expected = Object.fromEntries(Object.entries(STATED_ESTIMATE_SITES[file] ?? {}).map(([k, v]) => [k, v.count]))
      expect(countBy(parsed().costObjects.filter((o) => o.basis === "literal"), (o) => o.owner)).toEqual(expected)
    })

    it(`${file}: every covered branch reads the task's bill`, () => {
      expect(parsed().recordedCalls).toEqual(RECORDED_COST_SITES[file])
    })
  }
})

/** audio.ts: methods still recording the catalog figure directly, with how many and why. */
const AUDIO_CATALOG_FIGURE_SITES: Readonly<Record<string, { count: number; why: string }>> = {
  generateMusic: { count: 1, why: "Music: not a lane of this change" },
  textToSpeech: { count: 1, why: "KIE ElevenLabs TTS proxy: not on the live path (ElevenLabs runs direct)" },
  speechToText: { count: 1, why: "KIE ElevenLabs STT proxy: not on the live path (transcription runs Scribe direct)" },
}

const OWNER = /^(?:export )?(?:async )?function (\w+)|^ {2}async (\w+)\(/
const CATALOG_FIGURE = /\bcost:\s*modelConfig\.cost\b|=\s*modelConfig\.cost\s*$/

describe("audio lanes", () => {
  it("audio.ts: only the listed branches record the catalog figure directly", () => {
    const counts: Record<string, number> = {}
    let owner = "(top level)"
    for (const line of readFileSync(join(KIE_DIR, "audio.ts"), "utf8").split("\n")) {
      const m = OWNER.exec(line)
      if (m) owner = (m[1] ?? m[2])!
      if (CATALOG_FIGURE.test(line) && !line.trimStart().startsWith("import")) counts[owner] = (counts[owner] ?? 0) + 1
    }
    expect(counts).toEqual(Object.fromEntries(Object.entries(AUDIO_CATALOG_FIGURE_SITES).map(([k, v]) => [k, v.count])))
  })
})
