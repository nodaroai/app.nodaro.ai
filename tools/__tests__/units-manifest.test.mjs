// tools/__tests__/units-manifest.test.mjs
// The unit manifest validator (G6) and loader, tools/units/manifest.mjs, on
// the fixture unit (tools/units/__fixtures__/tree) and on mutations of it.
// @test-watches tools/units/** packages/render-rules/src/use-case-*.ts packages/render-rules/src/unit-list-rules.ts frontend/src/lib/node-families.ts frontend/src/lib/node-options.tsx frontend/src/lib/*macro*.ts backend/src/ee/billing/credits.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { LANE_CAPABILITIES, familyIdsFrom, familyTypesFrom, insertAtPositions, loadUnits, optionTypesFrom, repoContext, reservedIdsFrom, unitListRulesFrom, validateUnits } from "../units/manifest.mjs"
import { ALL_SEAM_IDS, liveSeams } from "../units/seams.mjs"
import { useCaseBuildersFrom } from "../units/use-case-rules.mjs"
import { CAPABILITIES } from "../units/capabilities.mjs"
import * as vocabulary from "../units/vocabulary.mjs"
import { descriptorSource, keptLengthsSource } from "../units/templates.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const FIXTURE = path.join(here, "../units/__fixtures__/tree")
const REPO = path.join(here, "../..")
const UNIT = "frontend/src/nodes/fixture-echo"
const BACKEND = "backend/src/nodes/fixture-echo"
// The fixture use-case unit (execution.kind "use-case", builder "fixture").
const CASE = "frontend/src/nodes/fixture-case"
const CASE_BACKEND = "backend/src/nodes/fixture-case"

function tree() {
  const dir = mkdtempSync(path.join(tmpdir(), "units-manifest-"))
  cpSync(FIXTURE, dir, { recursive: true })
  return dir
}
const LANES = Object.fromEntries(LANE_CAPABILITIES.map((c) => [c, CAPABILITIES[c]]))
const allLive = () => liveSeams(Object.fromEntries(ALL_SEAM_IDS.map((id) => [id, true])))
const ctxFor = (root, over = {}) => ({
  legacyTypes: new Set(["text-prompt", "upload-video"]),
  families: new Set(["fixture-family"]),
  live: allLive(),
  capabilities: {},
  useCaseBuilders: new Set(["fixture"]),
  unitListRules: new Set(["layer-split-layers", "object-segment-cutouts"]),
  exists: (p) => { try { readFileSync(path.join(root, p)); return true } catch { return false } },
  readText: (p) => { try { return readFileSync(path.join(root, p), "utf8") } catch { return null } },
  ...over,
  // The fixture worker carries "lane:local": every worker counts in one concurrency lane.
  capabilities: { ...LANES, ...over.capabilities },
})
function withManifest(root, edit, dir = UNIT) {
  const file = path.join(root, dir, "unit.json")
  const m = JSON.parse(readFileSync(file, "utf8"))
  edit(m)
  writeFileSync(file, JSON.stringify(m))
}
const problems = (root, ctx = ctxFor(root)) => validateUnits(loadUnits(root), ctx)

test("the fixture unit is valid with every seam live", () => {
  const root = tree()
  try {
    const units = loadUnits(root)
    assert.deepEqual(units.map((u) => u.type), ["fixture-case", "fixture-echo"])
    assert.deepEqual(problems(root), [])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("an input and an output may share an id — only one side's ids must be unique", () => {
  const root = tree()
  try {
    withManifest(root, (m) => { m.handles.outputs[0].id = "in" })
    assert.deepEqual(problems(root), [])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("no unit folders is zero units, never an error", () => {
  const root = mkdtempSync(path.join(tmpdir(), "units-empty-"))
  try {
    assert.deepEqual(loadUnits(root), [])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("a unit whose seams are not live fails: a node builds the seam it needs in its own PR", () => {
  const root = tree()
  try {
    const errs = problems(root, ctxFor(root, { live: liveSeams(Object.fromEntries(ALL_SEAM_IDS.map((id) => [id, false]))) }))
    assert.ok(errs.some((e) => /every unit needs the "definitions" seam, which is not live/.test(e)), errs.join("\n"))
    assert.ok(errs.some((e) => /exec\.ts needs the "executors" seam/.test(e)))
    assert.ok(errs.some((e) => /contract\.producer needs the "contracts" seam/.test(e)))
    // How a server-run workflow runs its execution.kind is a seam too.
    assert.ok(errs.some((e) => /execution\.kind "worker" \(a server-run workflow cannot run it: .*\) needs the "run-worker" seam/.test(e)), errs.join("\n"))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

const cases = [
  ["type differs from its folder", (m) => { m.type = "other-echo" }, /must equal its folder name/],
  ["a legacy type", null, /also a legacy node/, { legacyTypes: new Set(["fixture-echo", "upload-video"]) }],
  ["parameter pickers are not units", (m) => { m.kind = "parameter-picker" }, /parameter pickers/],
  ["macros are not units", (m) => { m.kind = "macro" }, /canvas macros/],
  ["unknown top-level key", (m) => { m.extra = 1 }, /unknown key "extra"/],
  ["position.after missing", (m) => { delete m.position.after }, /position\.after is required/],
  ["position.after unknown type", (m) => { m.position.after = "no-such-node" }, /"no-such-node" is not a node type/],
  ["picker missing", (m) => { delete m.picker }, /picker is required/],
  ["picker.after missing", (m) => { delete m.picker.after }, /picker\.after is required/],
  ["unknown family", (m) => { m.picker.family = "nope" }, /picker\.family "nope"/],
  ["duplicate handle ids", (m) => { m.handles.inputs.push({ ...m.handles.inputs[0] }) }, /handle ids must be unique within handles\.inputs: in/],
  ["unknown handle kind", (m) => { m.handles.inputs[0].accepts = ["smell"] }, /"smell" is not a handle kind/],
  ["media output without producer", (m) => { delete m.contract }, /declares no contract\.producer/],
  ["producer disagrees with outputs", (m) => { m.contract.producer = "audio" }, /contract\.producer is "audio"/],
  ["contract is a whitelist", (m) => { m.contract.creditId = "x" }, /the contract is a whitelist/],
  ["no price in a manifest", (m) => { m.defaultData.creditCost = 20 }, /no price or credit field/],
  ["no prompt text in a manifest", (m) => { m.defaultData.prompt = "Write a poem" }, /no prompt text/],
  ["unknown capability", (m) => { m.capabilities = ["teleport"] }, /capability "teleport" is not in tools\/units\/capabilities\.mjs/],
  ["bad execution kind", (m) => { m.execution.kind = "magic" }, /execution\.kind must be one of/],
  ["worker needs a queue", (m) => { delete m.execution.queue }, /execution\.queue/],
  ["registry needs a description", (m) => { m.registry.description = "" }, /registry needs a description/],
  ["docs needs a page or a reason", (m) => { delete m.docs.page }, /docs needs exactly one of page/],
  ["docs page must exist", (m) => { m.docs.page = "docs/nodes/utility/missing.md" }, /does not exist/],
  ["an input kind with no connection rule", (m) => { m.handles.inputs[0].accepts = ["mask"] }, /"mask" has no editor connection rule for a unit input yet/],
  ["mcp is an object", (m) => { m.mcp = ["fixture_echo"] }, /mcp must be an object/],
  ["mcp keys are a whitelist", (m) => { m.mcp = { widgetModelFor: ["fixture_echo"], model: "x" } }, /mcp\.model: unknown \(widgetModelFor\)/],
  ["mcp.widgetModelFor is a non-empty list", (m) => { m.mcp = { widgetModelFor: [] } }, /mcp\.widgetModelFor must list the MCP tools/],
  ["mcp.widgetModelFor names MCP tools, not node types", (m) => { m.mcp = { widgetModelFor: ["fixture-echo"] } }, /"fixture-echo" is not an MCP tool name \(snake_case/],
  ["mcp.widgetModelFor without duplicates", (m) => { m.mcp = { widgetModelFor: ["fixture_echo", "fixture_echo"] } }, /lists fixture_echo more than once/],
  ["length:unknown with length:pass-video", (m) => { m.capabilities = ["length:unknown", "length:pass-video"] }, /"length:unknown" \(no rule bounds its length\) contradicts "length:pass-video"/, { capabilities: CAPABILITIES }],
  ["length:unknown with length:exact-video", (m) => { m.capabilities = ["length:exact-video", "length:unknown"] }, /"length:unknown" \(no rule bounds its length\) contradicts "length:exact-video"/, { capabilities: CAPABILITIES }],
  ["length:unknown without a reason", (m) => { m.capabilities = ["length:unknown"] }, /"length:unknown" needs lengthUnknownReason/, { capabilities: CAPABILITIES }],
  ["a reason without length:unknown", (m) => { m.lengthUnknownReason = "Its length is the file's." }, /lengthUnknownReason is only for a unit with the "length:unknown" capability/],
  ["an empty reason", (m) => { m.capabilities = ["length:unknown"]; m.lengthUnknownReason = " " }, /lengthUnknownReason must be a non-empty sentence/, { capabilities: CAPABILITIES }],
  ["length:unknown on a node with no video output", (m) => { m.capabilities = ["length:unknown"]; m.handles.outputs[0].kind = "audio"; m.contract.producer = "audio" }, /"length:unknown" is the length rule of a video output — it needs contract\.producer "video"/, { capabilities: CAPABILITIES }],
  ["inline runs no route", (m) => { m.execution = { kind: "inline" }; m.contract = { producer: "video" } }, /runs no route/],
]
for (const [name, edit, re, over] of cases) {
  test(`G6 rejects: ${name}`, () => {
    const root = tree()
    try {
      if (edit) withManifest(root, edit)
      const errs = problems(root, ctxFor(root, over))
      assert.ok(errs.some((e) => re.test(e)), `expected ${re} in:\n${errs.join("\n")}`)
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
}

test("\"input:entity-subject\" needs an input whose field is imageUrl (both input resolvers put the entity there)", () => {
  const root = tree()
  try {
    const ctx = ctxFor(root, { capabilities: { "input:entity-subject": CAPABILITIES["input:entity-subject"] } })
    const rule = /capability "input:entity-subject" puts a wired entity in imageUrl/
    withManifest(root, (m) => { m.capabilities = ["input:entity-subject", "lane:local"] })
    assert.ok(problems(root, ctx).some((e) => rule.test(e)), "an input on videoUrl only is refused")
    withManifest(root, (m) => { m.handles.inputs[0].field = "imageUrl"; m.handles.inputs[0].accepts = ["image"] })
    assert.deepEqual(problems(root, ctx), [])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("\"input:entity-subject\" needs its imageUrl input to accept image (an entity is an image)", () => {
  const root = tree()
  try {
    const ctx = ctxFor(root, { capabilities: { "input:entity-subject": CAPABILITIES["input:entity-subject"] } })
    const rule = /capability "input:entity-subject": its imageUrl input must accept "image"/
    withManifest(root, (m) => { m.capabilities = ["input:entity-subject", "lane:local"]; m.handles.inputs[0].field = "imageUrl"; m.handles.inputs[0].accepts = ["video"] })
    const errs = problems(root, ctx)
    assert.ok(errs.some((e) => rule.test(e)), errs.join("\n"))
    assert.ok(!errs.some((e) => /it needs an input whose field is "imageUrl"/.test(e)), "the field rule is met: only the accepts rule fires")
    withManifest(root, (m) => { m.handles.inputs[0].accepts = ["video", "image"] })
    assert.deepEqual(problems(root, ctx), [])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("a capability read by both trees needs each tree's seam live (\"input:entity-subject\": the definitions and the registry)", () => {
  assert.deepEqual(CAPABILITIES["input:entity-subject"].seams, ["definitions", "registry"])
  const root = tree()
  try {
    withManifest(root, (m) => { m.capabilities = ["input:entity-subject", "lane:local"]; m.handles.inputs[0].field = "imageUrl"; m.handles.inputs[0].accepts = ["image"] })
    for (const seam of ["definitions", "registry"]) {
      const ctx = ctxFor(root, { capabilities: { "input:entity-subject": CAPABILITIES["input:entity-subject"] }, live: liveSeams({ ...Object.fromEntries(ALL_SEAM_IDS.map((id) => [id, true])), [seam]: false }) })
      const errs = problems(root, ctx)
      assert.ok(errs.some((e) => e.includes(`capability "input:entity-subject" needs the "${seam}" seam, which is not live`)), errs.join("\n"))
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("every capability names seams that exist", () => {
  for (const [name, cap] of Object.entries(CAPABILITIES)) {
    const seams = cap.seams
    assert.ok(Array.isArray(seams) && seams.length > 0, `${name}: needs seams: ["<seam id>", …]`)
    for (const seam of seams) assert.ok(ALL_SEAM_IDS.includes(seam), `${name}: "${seam}" is not a seam in tools/units/seams.mjs`)
  }
})

test("G6 accepts: an input that takes images, alone or with another kind (the canvas judges it by unit-connections.ts)", () => {
  for (const accepts of [["image"], ["video", "image"]]) {
    const root = tree()
    try {
      withManifest(root, (m) => { m.handles.inputs[0].accepts = accepts })
      const errs = problems(root, ctxFor(root)).filter((e) => /accepts/.test(e))
      assert.deepEqual(errs, [], `accepts ${accepts.join(", ")}`)
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
})

// The inputs a test sets after the unit's first (fixture-echo's `in`, which execution.requires names).
const inputProblems = (inputs, dir = UNIT) => {
  const root = tree()
  try {
    withManifest(root, (m) => { m.handles.inputs = [m.handles.inputs[0], ...inputs] }, dir)
    return problems(root, ctxFor(root))
  } finally { rmSync(root, { recursive: true, force: true }) }
}

test("a JSON input (accepts look) is valid alone, and never beside another kind", () => {
  assert.deepEqual(inputProblems([{ id: "plan", label: "Plan", accepts: ["look"] }]), [])
  for (const accepts of [["look", "video"], ["audio", "look"], ["look", "image"]]) {
    assert.match(inputProblems([{ id: "x", label: "X", accepts }]).join("\n"), /handles\.inputs\[1\]: a JSON input \(accepts "look"\) accepts nothing else/, accepts.join(", "))
  }
})

test("a JSON input declares no field: its wire lands in unitInputs (no resolver reads a field)", () => {
  assert.match(inputProblems([{ id: "plan", label: "Plan", accepts: ["look"], field: "planJson" }]).join("\n"), /handles\.inputs\[1\]\.field: a JSON input \(accepts "look"\) lands in unitInputs, never a data field — remove field/)
})

test("an image input with no field is the image lane: valid alone or beside others, and it accepts only image", () => {
  assert.deepEqual(inputProblems([{ id: "front", label: "Front", accepts: ["image"] }, { id: "back", label: "Back", accepts: ["image"] }]), [])
  // With a field it routes by its source's type, as before, and may take other kinds too.
  assert.deepEqual(inputProblems([{ id: "photo", label: "Photo", accepts: ["image", "video"], field: "imageUrl" }]), [])
  for (const accepts of [["image", "video"], ["audio", "image"]]) {
    assert.match(inputProblems([{ id: "x", label: "X", accepts }]).join("\n"), /handles\.inputs\[1\]: an image input with no field lands in unitInputs by its id \(the image lane\) and accepts only "image"/, accepts.join(", "))
  }
})

test("many: only true, only on a video/audio input, never with a field", () => {
  for (const accepts of [["video", "audio"], ["video"], ["audio"]]) {
    assert.deepEqual(inputProblems([{ id: "sources", label: "Sources", accepts, many: true }]), [], accepts.join(", "))
  }
  for (const accepts of [["look"], ["image"], ["video", "image"]]) {
    assert.match(inputProblems([{ id: "p", label: "P", accepts, many: true }]).join("\n"), /handles\.inputs\[1\]\.many: only on a video\/audio input/, accepts.join(", "))
  }
  assert.match(inputProblems([{ id: "s", label: "S", accepts: ["video"], many: true, field: "otherUrl" }]).join("\n"), /handles\.inputs\[1\]\.many: an input that takes every wire lands in unitInputs, never a data field/)
  for (const many of ["yes", false, 1]) {
    assert.match(inputProblems([{ id: "s", label: "S", accepts: ["video"], many }]).join("\n"), /handles\.inputs\[1\]\.many: only true/, String(many))
  }
})

test("a use-case input is never JSON and never many (routeUseCaseInput routes media, music, introCard, masterAudio)", () => {
  // Refused by id already: a use-case input is one of the vocabulary's handles.
  assert.match(inputProblems([{ id: "plan", label: "P", accepts: ["look"] }], CASE).join("\n"), /a use-case input is one of/)
  // Refused by kind: a media pip that would take JSON.
  const root = tree()
  try {
    withManifest(root, (m) => { m.handles.inputs[0].accepts = ["look"] }, CASE)
    assert.match(problems(root).join("\n"), /handles\.inputs\[0\]\.accepts: a use-case input takes media, never JSON/)
  } finally { rmSync(root, { recursive: true, force: true }) }
  const many = tree()
  try {
    withManifest(many, (m) => { m.handles.inputs[0].many = true }, CASE)
    assert.match(problems(many).join("\n"), /handles\.inputs\[0\]\.many: a use-case input already takes every wire \(routeUseCaseInput\) — remove it/)
  } finally { rmSync(many, { recursive: true, force: true }) }
})

test("a use-case unit may take Master audio beside its media; any other id is refused naming every lane", () => {
  const master = { id: "masterAudio", label: "Master audio", accepts: ["audio"] }
  assert.deepEqual(inputProblems([master], CASE), [])
  const refused = inputProblems([{ id: "master", label: "Master", accepts: ["audio"] }], CASE).join("\n")
  assert.match(refused, /handles\.inputs\[1\]\.id "master": a use-case input is one of media, music, introCard, masterAudio \(routeUseCaseInput routes only these\)/)
  assert.match(inputProblems([{ ...master, field: "audioUrl" }], CASE).join("\n"), /handles\.inputs\[1\]\.field: a use-case input lands in useCaseMedia \/ useCaseMusic \/ useCaseIntroCard \/ useCaseMasterAudio, never a data field/)
  assert.match(inputProblems([{ ...master, accepts: ["look"] }], CASE).join("\n"), /handles\.inputs\[1\]\.accepts: a use-case input takes media, never JSON \(routeUseCaseInput routes it into useCaseMedia \/ useCaseMusic \/ useCaseIntroCard \/ useCaseMasterAudio\)/)
})

const fileCases = [
  ["a worker without worker.ts", (root) => rmSync(path.join(root, BACKEND, "worker.ts")), /needs backend\/src\/nodes\/fixture-echo\/worker\.ts/],
  ["a route without price.ee.ts", (root) => rmSync(path.join(root, BACKEND, "price.ee.ts")), /needs backend\/src\/nodes\/fixture-echo\/price\.ee\.ts/],
  ["route.ts and route.ee.ts together", (root) => writeFileSync(path.join(root, BACKEND, "route.ee.ts"), "export const route = 1\n"), /exclusive/],
  ["a unit without node.tsx", (root) => rmSync(path.join(root, UNIT, "node.tsx")), /every unit needs frontend\/src\/nodes\/fixture-echo\/node\.tsx/],
  ["a unit without types.ts", (root) => rmSync(path.join(root, UNIT, "types.ts")), /every unit needs frontend\/src\/nodes\/fixture-echo\/types\.ts exporting FixtureEchoData \(its node data type/],
  ["a picker unit without option.tsx", (root) => rmSync(path.join(root, UNIT, "option.tsx")), /needs frontend\/src\/nodes\/fixture-echo\/option\.tsx \(its icon\)/],
  // The fixture is a worker with no "ffmpeg-media" capability: the harness characterizes ffmpeg workers only.
  ["characterize.char.ts on a unit that is not an ffmpeg worker", (root) => writeFileSync(path.join(root, BACKEND, "characterize.char.ts"), "export const characterization = 1\n"), /characterize\.char\.ts characterizes an ffmpeg worker/],
  ["an unknown unit file", (root) => writeFileSync(path.join(root, UNIT, "helpers.ts"), "export const x = 1\n"), /not a unit file/],
  ["types.ts without the <Pascal>Data interface", (root) => writeFileSync(path.join(root, UNIT, "types.ts"), "export interface Other { a: 1 }\n"), /must export FixtureEchoData/],
  ["a backend folder with no manifest", (root) => cpSync(path.join(root, BACKEND), path.join(root, "backend/src/nodes/orphan-node"), { recursive: true }), /orphan-node: frontend\/src\/nodes\/orphan-node\/unit\.json is missing/],
  ["a strings key missing a locale", (root) => {
    const f = path.join(root, UNIT, "strings.json")
    const s = JSON.parse(readFileSync(f, "utf8"))
    delete s.keys["node.fixtureEcho"].ko
    writeFileSync(f, JSON.stringify(s))
  }, /needs a non-empty "ko"/],
]
for (const [name, mutate, re] of fileCases) {
  test(`G6 rejects: ${name}`, () => {
    const root = tree()
    try {
      mutate(root)
      const errs = problems(root)
      assert.ok(errs.some((e) => re.test(e)), `expected ${re} in:\n${errs.join("\n")}`)
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
}

test("docs.index \"hand-written\": needs docs.page and a hand-written README row linking it (outside the region)", () => {
  const root = tree()
  try {
    const readme = path.join(root, "docs/nodes/README.md")
    const ctx = ctxFor(root, { readText: (p) => { try { return readFileSync(path.join(root, p), "utf8") } catch { return null } } })
    withManifest(root, (m) => { m.docs.index = "hand-written" })
    assert.ok(problems(root, ctx).some((e) => /has no hand-written row linking docs\/nodes\/utility\/fixture-echo\.md/.test(e)))
    // A link inside the generated region is not a hand-written row.
    writeFileSync(readme, readFileSync(readme, "utf8").replace("<!-- gen:units start -->", "<!-- gen:units start -->\n| [Fixture Echo](./utility/fixture-echo.md) | x | y |"))
    assert.ok(problems(root, ctx).some((e) => /has no hand-written row/.test(e)))
    writeFileSync(readme, readFileSync(readme, "utf8").replace("| Node |", "| [Fixture Echo](./utility/fixture-echo.md) | Echo | Test |\n| Node |"))
    assert.deepEqual(problems(root, ctx), [])
    withManifest(root, (m) => { m.docs.index = "generated" })
    assert.ok(problems(root, ctx).some((e) => /docs\.index: "generated" — the only value is "hand-written"/.test(e)))
    withManifest(root, (m) => { m.docs = { awaiting: "not written yet", index: "hand-written" } })
    assert.ok(problems(root, ctx).some((e) => /needs docs\.page/.test(e)))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("mcp.widgetModelFor: a valid declaration passes; two units may not claim one MCP tool", () => {
  const root = tree()
  try {
    withManifest(root, (m) => { m.mcp = { widgetModelFor: ["fixture_echo", "echo_twice"] } })
    assert.deepEqual(problems(root), [])
    // A second unit, copied from the fixture, claiming the same tool.
    cpSync(path.join(root, UNIT), path.join(root, "frontend/src/nodes/fixture-twin"), { recursive: true })
    withManifest(root, (m) => { m.type = "fixture-twin"; m.mcp = { widgetModelFor: ["echo_twice"] } }, "frontend/src/nodes/fixture-twin")
    assert.ok(problems(root).includes('fixture-twin: mcp.widgetModelFor: "echo_twice" is already claimed by fixture-echo — an MCP tool\'s widget names one node'), problems(root).join("\n"))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("registry.after: a known type or null; unknown registry keys are refused", () => {
  const root = tree()
  try {
    withManifest(root, (m) => { m.registry.after = "text-prompt" })
    assert.deepEqual(problems(root), [])
    withManifest(root, (m) => { m.registry.after = null })
    assert.deepEqual(problems(root), [])
    withManifest(root, (m) => { m.registry.after = "no-such-node" })
    assert.ok(problems(root).some((e) => /registry\.after: "no-such-node" is not a node type/.test(e)))
    withManifest(root, (m) => { delete m.registry.after; m.registry.order = 3 })
    assert.ok(problems(root).some((e) => /registry\.order: unknown/.test(e)))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("insertAtPositions: each unit right after its anchor, null first, chains followed, cycles refused", () => {
  assert.deepEqual(insertAtPositions(["a", "b", "c"], [{ type: "x", after: "a" }, { type: "y", after: "x" }, { type: "w", after: null }]), ["w", "a", "x", "y", "b", "c"])
  assert.deepEqual(insertAtPositions(["a"], [{ type: "q", after: "a" }, { type: "p", after: "a" }]), ["a", "p", "q"])
  assert.throws(() => insertAtPositions(["a"], [{ type: "x", after: "y" }, { type: "y", after: "x" }]), /cycle/)
  assert.throws(() => insertAtPositions(["a"], [{ type: "x", after: "zz" }]), /not a node type/)
})

test("the real tree: its units are valid, and the context reads the legacy list and the families", () => {
  const ctx = repoContext(REPO)
  assert.ok(ctx.legacyTypes.size > 200, "legacy-nodes.json lists every hand-written node")
  assert.ok(ctx.families.size > 20, "node-families.ts family ids are found")
  assert.deepEqual(validateUnits(loadUnits(REPO), ctx), [])
})

test("a reserved id is refused: an Object.prototype name, a canvas macro, an add-node option, a credit id", () => {
  const reserved = reservedIdsFrom({
    credits: 'const OTHER = {\n  mood: 1,\n  "not-credit": 2,\n}\nexport const STATIC_CREDIT_COSTS = composeRecord("STATIC_CREDIT_COSTS", {\n  "ai-writer": 10,\n  "seedance-2:720p": 50,\n  ffmpeg: 2,\n  ...SPREAD,\n}, x)\nexport const CREDIT_COSTS = composeRecord<(d: D) => string>("CREDIT_COSTS", {\n  "beeble-switchx": (data) => {\n    inner: 1\n    return "beeble-switchx"\n  },\n}, y)\n',
    codeBuiltCreditIds: ["meta-ads-analysis"],
    options: 'const LEGACY_NODE_OPTIONS = [\n  {\n    type: "macro-like",\n  },\n]\n',
    macros: ['export const REFRAME_MACRO_ID = "reframe"\n'],
  })
  for (const id of ["constructor", "reframe", "macro-like", "ai-writer", "beeble-switchx", "ffmpeg"]) assert.ok(reserved.has(id), id)
  assert.equal(reserved.has("seedance-2"), false, "only a whole credit id is reserved, not a composite's prefix")
  for (const id of ["mood", "not-credit", "inner"]) assert.equal(reserved.has(id), false, `${id}: only the top-level keys of the two credit literals are credit ids`)
  assert.match(reserved.get("meta-ads-analysis"), /built in code: tools\/units\/reserved-credit-ids\.json/)
  for (const [type, why] of [["constructor", /Object\.prototype/], ["reframe", /canvas macro/], ["ai-writer", /credit id/], ["seedance-2", /credit id/]]) {
    const root = tree()
    try {
      cpSync(path.join(root, UNIT), path.join(root, `frontend/src/nodes/${type}`), { recursive: true })
      rmSync(path.join(root, UNIT), { recursive: true })
      cpSync(path.join(root, "backend/src/nodes/fixture-echo"), path.join(root, `backend/src/nodes/${type}`), { recursive: true })
      rmSync(path.join(root, "backend/src/nodes/fixture-echo"), { recursive: true })
      withManifest(root, (m) => { m.type = type }, `frontend/src/nodes/${type}`)
      const ctx = ctxFor(root, { reserved: new Map([...reserved, ["seedance-2", "a credit id in backend/src/ee/billing/credits.ts"]]) })
      if (type === "constructor") delete ctx.reserved // Object.prototype names are refused whatever context is built
      const errs = problems(root, ctx)
      assert.ok(errs.some((e) => e.startsWith(`${type}: "${type}" is reserved: `) && why.test(e)), `${type}: ${errs.join("\n")}`)
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
})

test("picker.after names a type of the unit's own family (or null)", () => {
  const root = tree()
  try {
    const ctx = ctxFor(root, { familyTypes: new Map([["fixture-family", ["upload-video"]], ["other", ["text-prompt"]]]) })
    withManifest(root, (m) => { m.picker.after = "upload-video" })
    assert.deepEqual(problems(root, ctx), [])
    withManifest(root, (m) => { m.picker.after = "text-prompt" })
    assert.ok(problems(root, ctx).some((e) => /picker\.after: "text-prompt" is not in family "fixture-family" — a unit follows a type of its own family \(upload-video\)/.test(e)))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

// composeNodeOptions places a family-first unit after its position.after:
// one with no add-node option is refused here, before anything is written,
// rather than thrown at the editor's module load.
test("a unit first in its family follows a position.after that has an add-node option (or a picker unit)", () => {
  const root = tree()
  try {
    const ctx = ctxFor(root, { optionTypes: new Set(["upload-video"]) })
    withManifest(root, (m) => { m.picker.after = null; m.position.after = "upload-video" })
    assert.deepEqual(problems(root, ctx), [])
    withManifest(root, (m) => { m.position.after = "text-prompt" })
    assert.ok(problems(root, ctx).some((e) => /^fixture-echo: picker\.after is null \(first in its family\), so the add-node list places it after position\.after "text-prompt" — which has no add-node option/.test(e)), problems(root, ctx).join("\n"))
    // A unit in the picker is an option too; null (first of all) and a stated picker.after need none.
    withManifest(root, (m) => { m.position.after = "upload-video" }, CASE)
    withManifest(root, (m) => { m.position.after = "fixture-case" })
    assert.deepEqual(problems(root, ctx), [])
    withManifest(root, (m) => { m.position.after = null })
    assert.deepEqual(problems(root, ctx), [])
    withManifest(root, (m) => { m.position.after = "text-prompt"; m.picker.after = "fixture-case" })
    assert.ok(!problems(root, ctx).some((e) => /no add-node option/.test(e)))
    // A context that reads no node-options.tsx (fixture contexts) does not apply it.
    withManifest(root, (m) => { m.picker.after = null })
    assert.ok(!problems(root, ctxFor(root)).some((e) => /no add-node option/.test(e)))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("optionTypesFrom: the LEGACY_NODE_OPTIONS types", () => {
  assert.deepEqual([...optionTypesFrom('const OTHER = [\n    type: "no",\n]\nconst LEGACY_NODE_OPTIONS = [\n  {\n    type: "a",\n  },\n  {\n    type: "b",\n  },\n]\n')], ["a", "b"])
  assert.ok(repoContext(REPO).optionTypes.has("remove-audio") === false, "a unit's option is composed, never in the legacy list")
  assert.ok(repoContext(REPO).optionTypes.has("apply-edl"))
})

test("familyTypesFrom: each legacy family's string types", () => {
  const src = 'const LEGACY_NODE_FAMILIES: readonly F[] = [\n  {\n    id: "a",\n    types: ["x", "y"],\n  },\n  {\n    id: "b",\n    types: [MACRO_ID],\n  },\n]\n'
  assert.deepEqual([...familyTypesFrom(src)], [["a", ["x", "y"]], ["b", []]])
})

test("familyIdsFrom reads only NODE_FAMILIES", () => {
  const src = 'export const NODE_FAMILIES = [\n  { id: "a", x: [] },\n  { id: "b" },\n]\nexport const COMMON = [\n  { id: "not-a-family" },\n]\n'
  assert.deepEqual(familyIdsFrom(src), ["a", "b"])
  const composed = 'const LEGACY_NODE_FAMILIES: readonly F[] = [\n  { id: "a" },\n]\n\nexport const NODE_FAMILIES = LEGACY_NODE_FAMILIES.map((f) => ({ id: "x", ...f }))\nexport const COMMON = [\n  { id: "c" },\n]\n'
  assert.deepEqual(familyIdsFrom(composed), ["a"], "the legacy literal of a composed NODE_FAMILIES")
})

test("unit.schema.json's enums are the validator's vocabularies", () => {
  const schema = JSON.parse(readFileSync(path.join(here, "../units/unit.schema.json"), "utf8"))
  assert.deepEqual(schema.properties.category.enum, vocabulary.CATEGORIES)
  assert.deepEqual(schema.properties.handles.properties.outputs.items.properties.kind.enum, vocabulary.HANDLE_KINDS)
  assert.deepEqual(schema.properties.handles.properties.inputs.items.properties.accepts.items.enum, vocabulary.ACCEPTS_KINDS)
  assert.deepEqual(schema.properties.execution.properties.kind.enum, vocabulary.EXECUTION_KINDS)
  assert.deepEqual(schema.properties.execution.properties.queue.enum, vocabulary.QUEUES)
  assert.deepEqual(schema.properties.registry.properties.outputType.enum, vocabulary.OUTPUT_TYPES)
  assert.deepEqual(schema.properties.contract.properties.producer.enum, vocabulary.PRODUCER_KINDS)
  assert.deepEqual(schema.properties.contract.properties.presents.enum, vocabulary.PRESENTS)
  assert.deepEqual(schema.properties.registry.properties.category.enum, vocabulary.SERVER_CATEGORIES)
  assert.deepEqual(schema.properties.contract.properties.jsonPips.additionalProperties.enum, vocabulary.JSON_PIP_KINDS)
  assert.deepEqual(schema.properties.picker.oneOf[1].properties.alsoOnTabs.items.enum, vocabulary.PICKER_TABS)
  assert.deepEqual(Object.keys(schema.properties.contract.properties), vocabulary.CONTRACT_KEYS)
})

// ── execution.kind "use-case" and the contract keys @nodaro/shared composes ──

/** The problems of the fixture tree after `mutate(root)`; `over` widens the context. */
function problemsAfter(mutate, over = {}) {
  const root = tree()
  try {
    mutate(root)
    return problems(root, ctxFor(root, over))
  } finally { rmSync(root, { recursive: true, force: true }) }
}
const expectProblem = (errs, re) => assert.ok(errs.some((e) => re.test(e)), `expected ${re} in:\n${errs.join("\n")}`)

test("use-case: the fixture unit (use-case.ts + price.ee.ts, no route, a known builder) is valid", () => {
  assert.deepEqual(problemsAfter(() => {}), [])
})

test("use-case: price.ee.ts without a route passes only for a use-case node", () => {
  const errs = problemsAfter((root) => withManifest(root, (m) => { m.execution = { kind: "inline" } }, CASE))
  expectProblem(errs, /^fixture-case: price\.ee\.ts without a route prices nothing/)
  assert.ok(!problemsAfter(() => {}).some((e) => /prices nothing/.test(e)))
})

test("use-case: exec.ts, api.ts, route.ts, payload.ts and worker.ts are each refused, naming the kind", () => {
  for (const [tree_, file] of [["frontend", "exec.ts"], ["frontend", "api.ts"], ["backend", "route.ts"], ["backend", "payload.ts"], ["backend", "worker.ts"]]) {
    const dir = tree_ === "frontend" ? CASE : CASE_BACKEND
    const errs = problemsAfter((root) => writeFileSync(path.join(root, dir, file), "export const x = 1\n"))
    expectProblem(errs, new RegExp(`^fixture-case: .*${file.replace(".", "\\.")}.*|^fixture-case: execution\\.kind "use-case" .*${file.replace(".", "\\.")}`))
    assert.ok(errs.some((e) => e.includes(file) && e.includes('"use-case"')), `${file}: ${errs.join("\n")}`)
  }
})

test("use-case: route.ee.ts, characterize.char.ts, execution.queue and execution.requires are each refused", () => {
  expectProblem(problemsAfter((root) => writeFileSync(path.join(root, CASE_BACKEND, "route.ee.ts"), "export const x = 1\n")), /^fixture-case: execution\.kind "use-case" runs no route — remove route\.ee\.ts or change the kind$/)
  expectProblem(problemsAfter((root) => writeFileSync(path.join(root, CASE_BACKEND, "characterize.char.ts"), "export const x = 1\n")), /^fixture-case: characterize\.char\.ts characterizes an ffmpeg worker: it needs execution\.kind "worker" and the "ffmpeg-media" capability$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.execution.queue = vocabulary.QUEUES[0] }, CASE)), /^fixture-case: execution\.queue is only for execution\.kind "worker"$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.execution.requires = { anyOf: ["videoUrl"], kind: "video", noun: "a video" } }, CASE)), /^fixture-case: execution\.requires is only for execution\.kind "worker" or "sync"$/)
})

test("budget.ts is only for a worker (the video worker's liveness budget)", () => {
  const MSG = /^fixture-case: budget\.ts is only for execution\.kind "worker" \(the video worker's liveness budget\)$/
  expectProblem(problemsAfter((root) => writeFileSync(path.join(root, CASE_BACKEND, "budget.ts"), "export const budget = () => 1\n")), MSG)
  for (const kind of ["inline", "source"]) {
    const errs = problemsAfter((root) => {
      withManifest(root, (m) => { m.execution = { kind } }, CASE)
      writeFileSync(path.join(root, CASE_BACKEND, "budget.ts"), "export const budget = () => 1\n")
    })
    expectProblem(errs, MSG)
  }
  // The fixture worker carries one: no problem.
  assert.ok(!problemsAfter(() => {}).some((e) => /budget\.ts/.test(e)))
})

test("use-case: a missing or unknown execution.builder is refused", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { delete m.execution.builder }, CASE)), /^fixture-case: execution\.builder is required for a use-case node/)
  expectProblem(
    problemsAfter((root) => withManifest(root, (m) => { m.execution.builder = "nope" }, CASE)),
    /^fixture-case: execution\.builder "nope" is not a use-case spec in packages\/render-rules\/src\/use-case-specs\.ts — write its builder first$/,
  )
  expectProblem(problemsAfter(() => {}, { useCaseBuilders: new Set() }), /execution\.builder "fixture" is not a use-case spec/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.execution.builder = "fixture" })), /^fixture-echo: execution\.builder is only for execution\.kind "use-case"/)
})

test("use-case: two units naming one builder are refused", () => {
  const errs = problemsAfter((root) => {
    cpSync(path.join(root, CASE), path.join(root, "frontend/src/nodes/fixture-case-two"), { recursive: true })
    cpSync(path.join(root, CASE_BACKEND), path.join(root, "backend/src/nodes/fixture-case-two"), { recursive: true })
    withManifest(root, (m) => { m.type = "fixture-case-two" }, "frontend/src/nodes/fixture-case-two")
  })
  expectProblem(errs, /^fixture-case, fixture-case-two: execution\.builder "fixture" is named by more than one unit/)
})

test("contract.nonPromptInputs naming an input twice is refused", () => {
  expectProblem(
    problemsAfter((root) => withManifest(root, (m) => { m.contract.nonPromptInputs = ["media", "media"] }, CASE)),
    /^fixture-case: contract\.nonPromptInputs lists "media" more than once — name each input once$/,
  )
})

test("use-case: an input with a field or an unknown id, and an output with from, are refused", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.handles.inputs[0].field = "videoUrl" }, CASE)), /handles\.inputs\[0\]\.field: a use-case input lands in useCaseMedia/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.handles.inputs[0].id = "video" }, CASE)), /handles\.inputs\[0\]\.id "video": a use-case input is one of media, music, introCard, masterAudio \(/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.handles.outputs[0].from = "text" }, CASE)), /handles\.outputs\[0\]\.from: a use-case node's outputs are read by the use-case reader/)
})

test("use-case: a worker's capability is refused", () => {
  const capabilities = { "length:pass-video": { seams: ["lengths"], why: "t" } }
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.capabilities = ["length:pass-video"] }, CASE), { capabilities }), /capability "length:pass-video" describes a worker; a use-case node's output length is its spec's outputLength \(packages\/render-rules\/src\/use-case-specs\.ts\)/)
  const ffmpeg = { "ffmpeg-media": { seams: ["definitions"], why: "t" } }
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.capabilities = ["ffmpeg-media"] }, CASE), { capabilities: ffmpeg }), /capability "ffmpeg-media" describes a worker; a use-case node runs none/)
})

// A worker's job counts in one concurrency lane (backend/src/lib/concurrency-lanes/registry.ts reads it).
test("a worker unit with no lane capability fails validation", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.capabilities = [] })), /^fixture-echo: a worker needs one concurrency lane capability \(lane:provider, lane:llm, lane:local\)/)
})

test("a worker unit with two lane capabilities fails validation", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.capabilities = ["lane:local", "lane:llm"] })), /^fixture-echo: a worker counts in exactly one concurrency lane — "lane:local", "lane:llm" name two$/)
})

test("a lane capability is a worker's: any other kind is refused", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.capabilities = [...m.capabilities, "lane:provider"] }, CASE)), /^fixture-case: capability "lane:provider" is a worker's concurrency lane; execution\.kind "use-case" runs no worker job$/)
})

// A 3D model (decided 2026-12-27): a kind of its own, not one of the three media.
const asModelUnit = (m) => {
  m.handles.outputs = [{ id: "model", label: "3D model", kind: "model3d", from: "generatedModelUrl" }]
  m.contract = { ...m.contract, producer: "model3d", presents: "model3d" }
  m.registry.outputType = "model3d"
}
const noModelProblem = (errs) => assert.deepEqual(errs.filter((e) => /model3d|3D model/.test(e)), [])

test("model3d: one output naming its field, with producer and presents model3d, raises no model problem", () => {
  noModelProblem(problemsAfter((root) => withManifest(root, asModelUnit)))
})

test("model3d: the output is its unit's only output, names its field, and its producer is model3d", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { asModelUnit(m); m.handles.outputs.push({ id: "video-out", label: "Video", kind: "video", from: "generatedVideoUrl" }) })), /a model3d output is its unit's only output/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { asModelUnit(m); delete m.handles.outputs[0].from })), /a model3d output is its unit's only output and names the node-data field/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { asModelUnit(m); m.contract.producer = "dynamic" })), /contract\.producer is "dynamic" but an output carries a 3D model/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { asModelUnit(m); m.contract.producer = "video" })), /^fixture-echo: .*producer/)
})

test("model3d: an input that takes a model takes nothing else, lands in unitInputs and takes one", () => {
  const modelIn = (edit) => (m) => { const h = { id: "mesh", label: "Mesh", accepts: ["model3d"] }; edit(h); m.handles.inputs.push(h) }
  noModelProblem(problemsAfter((root) => withManifest(root, modelIn(() => {}))))
  expectProblem(problemsAfter((root) => withManifest(root, modelIn((h) => { h.accepts = ["model3d", "image"] }))), /a 3D model input \(accepts "model3d"\) accepts nothing else/)
  expectProblem(problemsAfter((root) => withManifest(root, modelIn((h) => { h.field = "meshUrl" }))), /a 3D model input \(accepts "model3d"\) lands in unitInputs, never a data field/)
  expectProblem(problemsAfter((root) => withManifest(root, modelIn((h) => { h.many = true }))), /a 3D model input takes one model/)
})

test("runtimeTyped: only on a media output, and only with contract.producer \"dynamic\"", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.handles.outputs[1].runtimeTyped = true }, CASE)), /^fixture-case: handles\.outputs\[1\]\.runtimeTyped: only true, and only on an audio\/video\/image output/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.handles.outputs[0].runtimeTyped = true })), /^fixture-echo: handles\.outputs\[0\]\.runtimeTyped needs contract\.producer "dynamic"/)
  assert.deepEqual(problemsAfter((root) => withManifest(root, (m) => { m.handles.outputs[0].runtimeTyped = true; m.contract.producer = "dynamic" })), [])
})

test("jsonPips: every look output declared, every key a look output (any kind of unit)", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { delete m.contract.jsonPips }, CASE)), /^fixture-case: outputs "json" is JSON \(kind "look"\) but contract\.jsonPips does not say what it carries/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.contract.jsonPips = { "video-out": "other" } })), /^fixture-echo: contract\.jsonPips\.video-out: not a "look" output/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.contract.jsonPips = { json: "subtitles" } }, CASE)), /contract\.jsonPips\.json: "subtitles" is not transcript \| edl \| other/)
})

// The JSON-only worker both engines' JSON-output tests derive from fixture-echo
// (tools/units/__fixtures__/unit-json-outputs.json): it validates as a manifest.
const JSON_WORKER = JSON.parse(readFileSync(path.join(here, "../units/__fixtures__/unit-json-outputs.json"), "utf8")).unit
const asJsonWorker = (m) => {
  m.handles.outputs = structuredClone(JSON_WORKER.outputs)
  m.contract = structuredClone(JSON_WORKER.contract)
  m.registry.outputType = JSON_WORKER.outputType
}

test("a worker's JSON (look) outputs: the engines' JSON-only worker validates", () => {
  assert.deepEqual(problemsAfter((root) => withManifest(root, asJsonWorker)), [])
})

test("a JSON (look) output of a unit that is not a use case names the field it lands on (from)", () => {
  expectProblem(
    problemsAfter((root) => withManifest(root, (m) => { asJsonWorker(m); delete m.handles.outputs[1].from })),
    /^fixture-echo: handles\.outputs\[1\]\.from: a JSON \(look\) output names the node-data field its value lands on/,
  )
})

test("a JSON (look) output stands only beside other look outputs or media (no lane lands a job's JSON beside a text yet)", () => {
  const errs = problemsAfter((root) => withManifest(root, (m) => {
    asJsonWorker(m)
    m.handles.outputs.push({ id: "extra", label: "Extra", kind: "text", from: "generatedText" })
  }))
  expectProblem(errs, /^fixture-echo: handles\.outputs: a unit with a JSON \(look\) output has only look or media \(image\/video\/audio\) outputs beside it — no lane lands a job's JSON beside its text yet/)
  // Beside media it stands, the media take first (runProcessingNode lands the take, then the JSON beside it).
  assert.deepEqual(problemsAfter((root) => withManifest(root, (m) => {
    asJsonWorker(m)
    m.handles.outputs.unshift({ id: "video-out", label: "Video", kind: "video", from: "generatedVideoUrl" })
    m.contract.producer = "video"
  })), [])
  // A use-case node's outputs are read by the use-case reader: media, text and JSON together.
  assert.deepEqual(problemsAfter(() => {}).filter((e) => /only look or media/.test(e)), [])
})

// The media worker with side outputs both engines' list-output tests derive from
// fixture-echo (tools/units/__fixtures__/unit-list-outputs.json): it validates as a manifest.
const LIST_UNIT = JSON.parse(readFileSync(path.join(here, "../units/__fixtures__/unit-list-outputs.json"), "utf8")).unit
const asListUnit = (m) => {
  m.handles.outputs = structuredClone(LIST_UNIT.outputs)
  m.contract = structuredClone(LIST_UNIT.contract)
  m.registry.outputType = LIST_UNIT.outputType
}

test("a list output beside the media take: the engines' list-output unit validates", () => {
  assert.deepEqual(problemsAfter((root) => withManifest(root, asListUnit)), [])
})

test("a list output: only true, only on an image/video/audio output, with from, never runtime-typed", () => {
  const listAt = (edit) => problemsAfter((root) => withManifest(root, (m) => { asListUnit(m); edit(m.handles.outputs) }))
  expectProblem(listAt((o) => { o[1].list = false }), /^fixture-echo: handles\.outputs\[1\]\.list: only true \(or absent\)$/)
  expectProblem(listAt((o) => { o[2].list = true }), /^fixture-echo: handles\.outputs\[2\]\.list: only on a image\/video\/audio output — a list pip carries files$/)
  expectProblem(listAt((o) => { delete o[1].from }), /^fixture-echo: handles\.outputs\[1\]\.list: a list output names the node-data field its list lands on — add from$/)
  expectProblem(listAt((o) => { o[1].runtimeTyped = true }), /^fixture-echo: handles\.outputs\[1\]\.list: a list output's medium is its kind, never decided at run time — remove runtimeTyped$/)
})

test("listRule: only on a list output, naming a rule of UNIT_LIST_RULES; the old field readings are refused", () => {
  const ruleAt = (edit, over) => problemsAfter((root) => withManifest(root, (m) => { asListUnit(m); m.defaultData.maxLayers = 9; m.handles.outputs[1].listLimit = 99; m.handles.outputs[1].listReads = ["maxLayers"]; edit(m) }), over)
  assert.deepEqual(ruleAt((m) => { m.handles.outputs[1].listRule = "layer-split-layers" }), [])
  expectProblem(ruleAt((m) => { delete m.handles.outputs[1].listReads; m.handles.outputs[0].listRule = "layer-split-layers" }), /^fixture-echo: handles\.outputs\[0\]\.listRule: only on a list output \(list: true\)$/)
  expectProblem(ruleAt((m) => { m.handles.outputs[1].listRule = "" }), /^fixture-echo: handles\.outputs\[1\]\.listRule must name a rule of UNIT_LIST_RULES \(packages\/render-rules\/src\/unit-list-rules\.ts\)$/)
  expectProblem(ruleAt((m) => { m.handles.outputs[1].listRule = 3 }), /^fixture-echo: handles\.outputs\[1\]\.listRule must name a rule of UNIT_LIST_RULES/)
  expectProblem(ruleAt((m) => { m.handles.outputs[1].listRule = "nope" }), /^fixture-echo: handles\.outputs\[1\]\.listRule "nope" is not a rule of UNIT_LIST_RULES in packages\/render-rules\/src\/unit-list-rules\.ts — write the rule there first$/)
  for (const gone of ["listMax", "listCount"]) {
    expectProblem(ruleAt((m) => { m.handles.outputs[1].listRule = "layer-split-layers"; m.handles.outputs[1][gone] = "maxLayers" }), new RegExp(`^fixture-echo: handles\\.outputs\\[1\\]\\.${gone}: no longer read — name the unit's own run rule with listRule`))
  }
})

test("unitListRulesFrom: the keys of UNIT_LIST_RULES, read as text", () => {
  assert.deepEqual([...unitListRulesFrom('export const UNIT_LIST_RULES = {\n  /** a */\n  "a-rule": a,\n  "b-rule": b,\n} as const satisfies X\nconst OTHER = {\n  "c-rule": c,\n}')], ["a-rule", "b-rule"])
  assert.deepEqual([...unitListRulesFrom("")], [])
  // The real registry reads as its keys, so every manifest naming one validates (the repo check below).
  const real = unitListRulesFrom(readFileSync(path.join(REPO, "packages/render-rules/src/unit-list-rules.ts"), "utf8"))
  assert.ok(real.has("layer-split-layers") && real.has("object-segment-cutouts"), [...real].join(", "))
})

test("listLimit: only on a list output, a whole number of at least 1, required with listRule", () => {
  const limitAt = (edit) => problemsAfter((root) => withManifest(root, (m) => { asListUnit(m); m.defaultData.maxLayers = 9; edit(m.handles.outputs, m) }))
  // A list output sized by nothing needs none, and may still state one.
  assert.deepEqual(limitAt(() => {}), [])
  assert.deepEqual(limitAt((o) => { o[1].listLimit = 4 }), [])
  assert.deepEqual(limitAt((o) => { o[1].listRule = "layer-split-layers"; o[1].listLimit = 99; o[1].listReads = ["maxLayers"] }), [])
  expectProblem(limitAt((o) => { o[1].listRule = "layer-split-layers"; o[1].listReads = ["maxLayers"] }), /^fixture-echo: handles\.outputs\[1\]: a list output sized by its run rule \(listRule\) states listLimit/)
  expectProblem(limitAt((o) => { o[0].listLimit = 6 }), /^fixture-echo: handles\.outputs\[0\]\.listLimit: only on a list output \(list: true\)$/)
  for (const bad of [0, -1, 2.5, "6", null]) {
    expectProblem(limitAt((o) => { o[1].listRule = "layer-split-layers"; o[1].listReads = ["maxLayers"]; o[1].listLimit = bad }), /^fixture-echo: handles\.outputs\[1\]\.listLimit must be a whole number of items, at least 1/)
  }
})

test("listReads: only with listRule, one or more data keys each once, required with listRule", () => {
  const readsAt = (edit) => problemsAfter((root) => withManifest(root, (m) => { asListUnit(m); m.defaultData.maxLayers = 9; edit(m.handles.outputs, m) }))
  const sized = (o) => { o[1].listRule = "layer-split-layers"; o[1].listLimit = 99 }
  assert.deepEqual(readsAt((o) => { sized(o); o[1].listReads = ["provider", "maxLayers"] }), [])
  expectProblem(readsAt((o) => { sized(o) }), /^fixture-echo: handles\.outputs\[1\]: a list output sized by its run rule \(listRule\) states listReads/)
  expectProblem(readsAt((o) => { o[1].listReads = ["maxLayers"] }), /^fixture-echo: handles\.outputs\[1\]\.listReads: only on a list output sized by its run rule/)
  for (const bad of [[], "maxLayers", [""], [3], ["maxLayers", "maxLayers"], null]) {
    expectProblem(readsAt((o) => { sized(o); o[1].listReads = bad }), /^fixture-echo: handles\.outputs\[1\]\.listReads must list the node's settings the rule reads to decide the count/)
  }
})

// Every real list output tells the run estimate how many items one run makes before the run
// (listRule). One that cannot — its count truly unknown until it runs — is listed here with
// the reason, and its Each wires are quoted one run before a first run. The list only shrinks
// (decided 2026-12-24).
const LIST_OUTPUTS_SIZED_ONLY_AFTER_A_RUN = {}

test("every real list output is sized before a first run (listRule), or listed with its reason", () => {
  const unsized = loadUnits(REPO).flatMap((u) => (u.manifest.handles?.outputs ?? [])
    .filter((h) => h?.list === true && h.listRule === undefined)
    .map((h) => `${u.manifest.type}:${h.id}`))
  assert.deepEqual(unsized.filter((k) => !(k in LIST_OUTPUTS_SIZED_ONLY_AFTER_A_RUN)), [], "name the unit's own run rule (listRule, a key of UNIT_LIST_RULES), or list the output here with why its count is unknown before the run")
  assert.deepEqual(Object.keys(LIST_OUTPUTS_SIZED_ONLY_AFTER_A_RUN).filter((k) => !unsized.includes(k)), [], "a listed output is now sized (or gone): remove it")
})

test("alignedWith: only on a JSON (look) output, naming a list output of the same unit", () => {
  const alignAt = (edit) => problemsAfter((root) => withManifest(root, (m) => { asListUnit(m); edit(m.handles.outputs) }))
  // The fixture's Layer data lines up with its Layers.
  assert.equal(LIST_UNIT.outputs[2].alignedWith, "layers")
  assert.deepEqual(alignAt(() => {}), [])
  // Optional: a JSON output beside the media need not line up with a list.
  assert.deepEqual(alignAt((o) => { delete o[2].alignedWith }), [])
  expectProblem(alignAt((o) => { o[1].alignedWith = "layers" }), /^fixture-echo: handles\.outputs\[1\]\.alignedWith: only on a JSON \(look\) output$/)
  expectProblem(alignAt((o) => { o[2].alignedWith = "" }), /^fixture-echo: handles\.outputs\[2\]\.alignedWith must name a list output$/)
  expectProblem(alignAt((o) => { o[2].alignedWith = "base" }), /^fixture-echo: handles\.outputs\[2\]\.alignedWith: "base" is not a list output \(list: true\) of this unit/)
  expectProblem(alignAt((o) => { o[2].alignedWith = "nope" }), /^fixture-echo: handles\.outputs\[2\]\.alignedWith: "nope" is not a list output \(list: true\) of this unit/)
  // A use-case node's outputs are read by the use-case reader, never row by row.
  expectProblem(
    problemsAfter((root) => withManifest(root, (m) => { m.handles.outputs.find((o) => o.kind === "look").alignedWith = "json" }, CASE)),
    /^fixture-case: handles\.outputs\[\d+\]\.alignedWith: a use-case node's outputs are read by the use-case reader, never row by row — remove alignedWith$/,
  )
})

test("side outputs ride on the media take: the first output is a plain media output", () => {
  const order = (edit) => problemsAfter((root) => withManifest(root, (m) => { asListUnit(m); edit(m.handles.outputs) }))
  const FIRST = /^fixture-echo: handles\.outputs\[0\]: a unit with list or JSON outputs beside its media puts the media take first/
  expectProblem(order((o) => { o.reverse() }), FIRST)
  expectProblem(order((o) => { o.push(o.shift()) }), FIRST)
  // A list with no plain media output beside it has no take to ride on.
  expectProblem(order((o) => { o.splice(0, 1) }), FIRST)
})

test("a list output needs the contracts seam (its UNIT_LIST_PIPS row)", () => {
  const off = liveSeams(Object.fromEntries(ALL_SEAM_IDS.map((id) => [id, id !== "contracts"])))
  expectProblem(problemsAfter((root) => withManifest(root, asListUnit), { live: off }), /^fixture-echo: handles\.outputs\[\]\.list needs the "contracts" seam/)
})

test("registry.category: required when the category is not a /v1/nodes one, refused when it is, a server category", () => {
  const cat = (edit) => problemsAfter((root) => withManifest(root, edit))
  expectProblem(cat((m) => { m.category = "ai" }), /^fixture-echo: category "ai" is not a \/v1\/nodes category .* — name the one \/v1\/nodes lists it under in registry\.category/)
  assert.deepEqual(cat((m) => { m.category = "ai"; m.registry.category = "ai-image" }), [])
  expectProblem(cat((m) => { m.registry.category = "ai-image" }), /^fixture-echo: registry\.category: category "utility" is a \/v1\/nodes category already — remove registry\.category$/)
  expectProblem(cat((m) => { m.category = "ai"; m.registry.category = "ai" }), /^fixture-echo: registry\.category: "ai" is not a \/v1\/nodes category/)
  assert.deepEqual(vocabulary.SERVER_CATEGORIES.filter((c) => vocabulary.CATEGORIES.includes(c)), vocabulary.REGISTRY_CATEGORIES)
})

test("provider:* — a worker in the provider lane names the one provider it calls; no other unit does", () => {
  const capabilities = CAPABILITIES
  const caps = (list, dir = UNIT) => problemsAfter((root) => withManifest(root, (m) => { m.capabilities = list }, dir), { capabilities })
  expectProblem(caps(["lane:provider"]), /^fixture-echo: a worker in the provider lane names the provider it calls \(provider:kie\)/)
  assert.deepEqual(caps(["lane:provider", "provider:kie"]), [])
  expectProblem(caps(["lane:local", "provider:kie"]), /^fixture-echo: capability "provider:kie" attributes a provider-lane worker's job; this unit has no "lane:provider" worker job$/)
  expectProblem(caps(["provider:kie"], CASE), /^fixture-case: capability "provider:kie" attributes a provider-lane worker's job/)
  assert.deepEqual(CAPABILITIES["provider:kie"].seams, ["registry"])
})

test("quote.ts prices the unit's run route: only a unit with a route has one", () => {
  const QUOTE = "export const quote = { body: () => undefined, pricing: { prechecks: [], modelResolver: () => \"x\" } }\n"
  // The fixture worker has a route: valid.
  assert.ok(!problemsAfter((root) => writeFileSync(path.join(root, BACKEND, "quote.ts"), QUOTE)).some((e) => /quote\.ts/.test(e)))
  // A use-case node runs the factory route, not a route of its own.
  expectProblem(
    problemsAfter((root) => writeFileSync(path.join(root, CASE_BACKEND, "quote.ts"), QUOTE)),
    /^fixture-case: quote\.ts prices the unit's run route: it needs backend\/src\/nodes\/fixture-case\/route\.ts \(or route\.ee\.ts\)$/,
  )
})

test("recover.ts: only an own-writer worker on a provider whose reconcile reads it (RECOVERING_PROVIDERS) has one", () => {
  const capabilities = CAPABILITIES
  const withRecover = (list, dir = UNIT, backend = BACKEND) => problemsAfter((root) => {
    if (list) withManifest(root, (m) => { m.capabilities = list }, dir)
    writeFileSync(path.join(root, backend, "recover.ts"), "export const recover = async () => ({ ok: true })\n")
  }, { capabilities })
  const NOT_OWN_WRITER = /recover\.ts finishes an own-writer worker's job from its provider task: it needs execution\.kind "worker" and the "finalize:own-writer" capability$/
  // An own-writer KIE worker: valid.
  assert.ok(!withRecover(["lane:provider", "provider:kie", "finalize:own-writer"]).some((e) => /recover\.ts/.test(e)))
  // The fixture worker as it is (lane:local, no own-writer), or a provider worker that finalizes generically.
  expectProblem(withRecover(null), new RegExp(`^fixture-echo: ${NOT_OWN_WRITER.source}`))
  expectProblem(withRecover(["lane:provider", "provider:kie"]), new RegExp(`^fixture-echo: ${NOT_OWN_WRITER.source}`))
  // An own-writer worker on no provider a reconcile reads it for (a local one).
  expectProblem(withRecover(["lane:local", "finalize:own-writer"]), /^fixture-echo: recover\.ts is read only by the reconcile of provider:kie \(backend\/src\/lib\/reconcile\/kie\.ts\)/)
  // A use-case node runs no worker.
  expectProblem(withRecover(null, CASE, CASE_BACKEND), new RegExp(`^fixture-case: ${NOT_OWN_WRITER.source}`))
})

test("price-id.ts: a worker whose price.ee.ts names its id from the node's data has the editor's twin, and only such a unit", () => {
  // fixture-echo's price.ee.ts exports creditId, and its price-id.ts is the editor's rule.
  assert.deepEqual(problemsAfter(() => {}), [])
  expectProblem(problemsAfter((root) => rmSync(path.join(root, UNIT, "price-id.ts"))), /^fixture-echo: price\.ee\.ts names the credit id from the node's data \(creditId\): the editor needs the same rule — add frontend\/src\/nodes\/fixture-echo\/price-id\.ts$/)
  // A flat-priced unit (its comment may say "no creditId resolver") has none.
  const flat = 'export const staticCosts = { "fixture-echo": 3 } as const\n// Flat-priced: there is no creditId resolver.\nexport const price = { staticCosts }\n'
  expectProblem(problemsAfter((root) => writeFileSync(path.join(root, BACKEND, "price.ee.ts"), flat)), /^fixture-echo: price-id\.ts is only for a worker or sync unit whose price\.ee\.ts exports creditId/)
  assert.deepEqual(problemsAfter((root) => { writeFileSync(path.join(root, BACKEND, "price.ee.ts"), flat); rmSync(path.join(root, UNIT, "price-id.ts")) }), [])
  // A use-case node's fee is its own branch.
  expectProblem(problemsAfter((root) => writeFileSync(path.join(root, CASE, "price-id.ts"), "export const creditId = () => \"x\"\n")), /^fixture-case: price-id\.ts is only for a worker or sync unit/)
})

test("contract.reviewHold, nonPromptInputs and presents", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.contract.reviewHold = true })), /^fixture-echo: contract\.reviewHold is only for execution\.kind "use-case"/)
  assert.deepEqual(problemsAfter((root) => withManifest(root, (m) => { m.contract.reviewHold = true; m.contract.nonPromptInputs = ["media"] }, CASE)), [])
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.contract.nonPromptInputs = ["music"] }, CASE)), /contract\.nonPromptInputs must list input handle ids/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.contract.presents = "data" }, CASE)), /contract\.presents: "data" is not image \| video \| audio \| text/)
})

test("contract.fanOutEach: the fixture's row is valid; its each pips and primary must be outputs, never a look pip, no other key", () => {
  assert.deepEqual(problemsAfter(() => {}), [], "fixture-case declares { each: [\"text\"], primary: \"text\" }")
  const fanOut = (v) => problemsAfter((root) => withManifest(root, (m) => { m.contract.fanOutEach = v }, CASE))
  expectProblem(fanOut({ each: [], primary: "text" }), /^fixture-case: contract\.fanOutEach\.each: one or more output ids/)
  expectProblem(fanOut({ each: ["nope"], primary: "text" }), /^fixture-case: contract\.fanOutEach\.each: "nope" is not an output id/)
  expectProblem(fanOut({ each: ["text"], primary: "nope" }), /^fixture-case: contract\.fanOutEach\.primary: "nope" is not an output id/)
  expectProblem(fanOut({ each: ["json"], primary: "json" }), /^fixture-case: contract\.fanOutEach\.each: "json" — a JSON \(kind "look"\) output never fans out$/)
  expectProblem(fanOut({ each: ["text"], primary: "text", mode: "each" }), /^fixture-case: contract\.fanOutEach\.mode: fanOutEach is \{ each, primary \}/)
  expectProblem(fanOut(["text"]), /^fixture-case: contract\.fanOutEach must be \{ each: <output ids>, primary: <output id> \}/)
})

test("contract.fanOutEach needs the contracts seam, and the contract whitelist knows it", () => {
  const off = liveSeams(Object.fromEntries(ALL_SEAM_IDS.map((id) => [id, id !== "contracts"])))
  expectProblem(problemsAfter(() => {}, { live: off }), /^fixture-case: contract\.fanOutEach needs the "contracts" seam/)
  assert.ok(vocabulary.CONTRACT_KEYS.includes("fanOutEach"))
})

test("picker.alsoOnTabs: each a picker tab", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.picker.alsoOnTabs = ["nowhere"] }, CASE)), /^fixture-case: picker\.alsoOnTabs: each a picker tab/)
})

test("use-case: price.ee.ts must export creditId (the fee row a run reserves)", () => {
  const errs = problemsAfter((root) => writeFileSync(path.join(root, CASE_BACKEND, "price.ee.ts"), 'export const staticCosts = { "use-case-fee:fixture-case": 1 } as const\nexport const price = { staticCosts }\n'))
  expectProblem(errs, /^fixture-case: a use-case unit reserves its fee row: price\.ee\.ts exports creditId$/)
})

test("use-case.ts is refused on any other kind", () => {
  expectProblem(problemsAfter((root) => writeFileSync(path.join(root, BACKEND, "use-case.ts"), "export const useCase = 1\n")), /^fixture-echo: use-case\.ts is only for execution\.kind "use-case"/)
})

test("use-case: its execution seam and its data files must be live", () => {
  const off = (ids) => liveSeams(Object.fromEntries(ALL_SEAM_IDS.map((id) => [id, !ids.includes(id)])))
  const errs = problemsAfter(() => {}, { live: off(["run-use-case", "use-case-rows", "use-cases"]) })
  expectProblem(errs, /^fixture-case: execution\.kind "use-case" \(a server-run workflow cannot run it: isUseCaseNodeType .*\) needs the "run-use-case" seam/)
  expectProblem(errs, /^fixture-case: execution\.kind "use-case" \(its builder row\) needs the "use-case-rows" seam/)
  expectProblem(errs, /^fixture-case: use-case\.ts needs the "use-cases" seam/)
  expectProblem(problemsAfter(() => {}, { live: off(["contracts"]) }), /^fixture-case: contract\.jsonPips needs the "contracts" seam/)
  // All three are live: the execution seam and the builder rows (@nodaro/render-rules'
  // use-case-rows.ts composes them) and the body aggregate (backend/src/lib/use-case/bodies.ts).
  for (const id of ["run-use-case", "use-case-rows", "use-cases"]) assert.equal(liveSeams().has(id), true, id)
})

test("a capability names every seam that reads it, and each must be live", () => {
  const capabilities = { "test:two-seams": { seams: ["definitions", "lengths"], why: "t" } }
  const errs = problemsAfter((root) => withManifest(root, (m) => { m.capabilities = ["test:two-seams"] }), { capabilities, live: liveSeams(Object.fromEntries(ALL_SEAM_IDS.map((id) => [id, id !== "lengths"]))) })
  expectProblem(errs, /^fixture-echo: capability "test:two-seams" needs the "lengths" seam/)
})

test("useCaseBuildersFrom: the `  <key>: defineUseCase` lines of USE_CASE_SPECS, read as text", () => {
  assert.deepEqual([...useCaseBuildersFrom(readFileSync(path.join(FIXTURE, "packages/render-rules/src/use-case-specs.ts"), "utf8"))], ["fixture"])
  const src = 'const OTHER = {\n  early: defineUseCase({}),\n}\nexport const USE_CASE_SPECS = {\n  tighten: defineUseCase({\n    nested: defineUseCase,\n  }),\n  chapters: defineUseCase({}),\n  plain: 1,\n}\n'
  assert.deepEqual([...useCaseBuildersFrom(src)], ["tighten", "chapters"])
  assert.deepEqual([...useCaseBuildersFrom("")], [])
  assert.ok(repoContext(REPO).useCaseBuilders instanceof Set, "the repo context reads packages/render-rules/src/use-case-specs.ts")
})

test("length:unknown: a video unit may hold it alone, and it adds no kept-length row (the run estimates read the node's own length)", () => {
  const root = tree()
  try {
    const reason = "Its length is the fixture's, which only the file says."
    // The fixture tree holds fixture-case (the use-case fixture) beside fixture-echo: read echo's descriptor by type.
    const echo = () => loadUnits(root).find((u) => u.manifest.type === "fixture-echo")
    withManifest(root, (m) => { m.capabilities = ["length:unknown", "lane:local"]; m.lengthUnknownReason = reason })
    assert.deepEqual(problems(root, ctxFor(root, { capabilities: CAPABILITIES })), [])
    assert.deepEqual(CAPABILITIES["length:unknown"].seams, ["registry"])
    assert.doesNotMatch(keptLengthsSource(loadUnits(root)), /fixture-echo/)
    // The descriptor carries the reason the server's UNBOUNDED_LENGTH_REASONS reads, and only when stated.
    assert.match(descriptorSource(echo()), new RegExp(`"lengthUnknownReason": ${JSON.stringify(reason).replace(/[.']/g, "\\$&")}`))
    withManifest(root, (m) => { m.capabilities = ["length:pass-video", "lane:local"]; delete m.lengthUnknownReason })
    assert.match(keptLengthsSource(loadUnits(root)), /\["fixture-echo", "bound"\]/)
    assert.doesNotMatch(descriptorSource(echo()), /lengthUnknownReason/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

// ---------------------------------------------------------------------------
// appFields (tools/units/app-field-rules.mjs): the settings a published app may
// expose. fixture-echo declares a select (`size`) and an integer (`maxLayers`).
// ---------------------------------------------------------------------------

const sizeField = (m) => m.appFields.find((f) => f.field === "size")
const layersField = (m) => m.appFields.find((f) => f.field === "maxLayers")

test("appFields: the fixture's select and integer validate, and reach both projections only when declared", () => {
  const root = tree()
  try {
    assert.deepEqual(problems(root), [])
    const echo = () => loadUnits(root).find((u) => u.manifest.type === "fixture-echo")
    assert.match(descriptorSource(echo()), /"appFields": \[\n {4}\{\n {6}"field": "size",\n {6}"kind": "select"/)
    withManifest(root, (m) => { delete m.appFields })
    assert.deepEqual(problems(root), [])
    assert.doesNotMatch(descriptorSource(echo()), /appFields/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("appFields: its shape — a non-empty list of known kinds, each with only its own keys", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.appFields = [] })), /^fixture-echo: appFields must list the settings a published app may expose \(omit it when there are none\)$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.appFields = { size: {} } })), /^fixture-echo: appFields must list/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { sizeField(m).kind = "slider" })), /^fixture-echo: appFields\[0\]\.kind: "slider" is not an app-field kind \(select, integer\)$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { sizeField(m).min = 1 })), /^fixture-echo: appFields\[0\]\.min: unknown for kind "select" \(field, kind, labelKey, options\)$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { layersField(m).options = [] })), /^fixture-echo: appFields\[1\]\.options: unknown for kind "integer"/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { delete sizeField(m).field })), /^fixture-echo: appFields\[0\]\.field must name the node-data field the setting writes$/)
})

test("appFields: a field is one of the node's settings, exposed once, starting at its default", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.appFields.push(structuredClone(sizeField(m))) })), /^fixture-echo: appFields\[2\] \("size"\): the field is exposed twice — one app field per setting$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { delete m.defaultData.size })), /^fixture-echo: appFields\[0\] \("size"\): defaultData has no "size" — an app field starts at the node's default$/)
  // A wire's landing field and a result are not settings.
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { sizeField(m).field = "videoUrl"; m.defaultData.videoUrl = "1K" })), /^fixture-echo: appFields\[0\] \("videoUrl"\): "videoUrl" is an input's field — a wire lands there; an app field is a setting$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { sizeField(m).field = "generatedVideoUrl"; m.defaultData.generatedVideoUrl = "1K" })), /^fixture-echo: appFields\[0\] \("generatedVideoUrl"\): "generatedVideoUrl" is an output's field — a run writes it; an app field is a setting$/)
  // Its values are held to types.ts at typecheck, so types.ts must be there.
  expectProblem(problemsAfter((root) => rmSync(path.join(root, UNIT, "types.ts"))), /^fixture-echo: appFields needs frontend\/src\/nodes\/fixture-echo\/types\.ts: each field's values are held to its data type there/)
})

test("appFields: every label is a key of the unit's own strings.json (all seven dicts)", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { sizeField(m).labelKey = "field.size" })), /^fixture-echo: appFields\[0\]\.labelKey: "field\.size" is not a key of the unit's strings\.json keys/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { sizeField(m).options[0].labelKey = "fixtureEcho.size.nope" })), /^fixture-echo: appFields\[0\] \("size"\)\.options\[0\]\.labelKey: "fixtureEcho\.size\.nope" is not a key/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { delete layersField(m).labelKey })), /^fixture-echo: appFields\[1\]\.labelKey must be a message key of the unit's strings\.json keys$/)
  // A key the unit declares in four dicts only is refused by the strings rule itself.
  expectProblem(problemsAfter((root) => {
    const file = path.join(root, UNIT, "strings.json")
    const s = JSON.parse(readFileSync(file, "utf8"))
    delete s.keys["fixtureEcho.field.size"].ja
    writeFileSync(file, JSON.stringify(s))
  }), /^fixture-echo: strings\.json keys\."fixtureEcho\.field\.size" needs a non-empty "ja"$/)
})

test("appFields: a select lists unique string values, its default among them", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { sizeField(m).options = [] })), /^fixture-echo: appFields\[0\] \("size"\)\.options must list the values a run may take/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { sizeField(m).options.push({ value: "1K" }) })), /^fixture-echo: appFields\[0\] \("size"\)\.options\[4\]: "1K" is listed twice$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { sizeField(m).options[1] = { value: 1 } })), /^fixture-echo: appFields\[0\] \("size"\)\.options\[1\]\.value must be a non-empty string \(a select card writes the option's string\)$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { sizeField(m).options[1].label = "One K" })), /^fixture-echo: appFields\[0\] \("size"\)\.options\[1\]\.label: unknown \(value, labelKey\)$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.defaultData.size = "4K" })), /^fixture-echo: appFields\[0\] \("size"\): its default "4K" \(defaultData\) is not one of its options \(auto, 1K, 1\.5K, 2K\)$/)
})

test("appFields: an integer's bounds are whole numbers, max reachable from min, its default on the grid", () => {
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { layersField(m).max = 9.5 })), /^fixture-echo: appFields\[1\] \("maxLayers"\): max must be a whole number$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { layersField(m).step = 0 })), /^fixture-echo: appFields\[1\] \("maxLayers"\)\.step must be at least 1$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { layersField(m).min = 99 })), /^fixture-echo: appFields\[1\] \("maxLayers"\): min 99 must be below max 99$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { layersField(m).step = 5 })), /^fixture-echo: appFields\[1\] \("maxLayers"\): max 99 is not reached from min 1 in steps of 5$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.defaultData.maxLayers = 100 })), /^fixture-echo: appFields\[1\] \("maxLayers"\): its default 100 \(defaultData\) is not a whole number from 1 to 99$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.defaultData.maxLayers = "9" })), /its default "9" \(defaultData\) is not a whole number from 1 to 99$/)
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { Object.assign(layersField(m), { min: 1, max: 97, step: 2 }); m.defaultData.maxLayers = 8 })), /its default 8 \(defaultData\) is not a whole number from 1 to 97 in steps of 2$/)
})

test("unit.schema.json's appFields kinds are the validator's APP_FIELD_KINDS", () => {
  const schema = JSON.parse(readFileSync(path.join(here, "../units/unit.schema.json"), "utf8"))
  assert.deepEqual(schema.properties.appFields.items.properties.kind.enum, vocabulary.APP_FIELD_KINDS)
  assert.deepEqual(schema.properties.appFields.items.oneOf.map((b) => b.properties.kind.const), vocabulary.APP_FIELD_KINDS)
})

// appFields beside the other manifest keys: neither rule set refuses the other's valid manifest.
test("appFields beside list outputs, a JSON pip, an AI category and a provider lane: all valid together", () => {
  const appFieldsOf = (m) => m.appFields.map((f) => f.field)
  // The list-output unit (a base image, its layers as a list, their JSON) keeps fixture-echo's app fields.
  assert.deepEqual(problemsAfter((root) => withManifest(root, (m) => { asListUnit(m); assert.deepEqual(appFieldsOf(m), ["size", "maxLayers"]) })), [])
  // An AI node listed under a server category, in the provider lane.
  assert.deepEqual(problemsAfter((root) => withManifest(root, (m) => {
    asListUnit(m)
    m.category = "ai"
    m.registry.category = "ai-image"
    m.capabilities = ["lane:provider", "provider:kie"]
  }), { capabilities: CAPABILITIES }), [])
  // A list output's field is a result, never a setting an app may set.
  expectProblem(
    problemsAfter((root) => withManifest(root, (m) => { asListUnit(m); m.appFields[0].field = "generatedLayerUrls"; m.defaultData.generatedLayerUrls = "1K" })),
    /^fixture-echo: appFields\[0\] \("generatedLayerUrls"\): "generatedLayerUrls" is an output's field — a run writes it; an app field is a setting$/,
  )
})

test("appFields: never a field the override merge deletes, the label or the field mappings (read from @nodaro/shared)", async () => {
  const { reservedAppFieldsFrom } = await import("../units/app-field-rules.mjs")
  const reservedAppFields = reservedAppFieldsFrom((p) => readFileSync(path.join(REPO, p), "utf8"))
  for (const name of ["generatedResults", "generatedVideoUrl", "useCaseContinue", "rightsConfirmationId", "quality", "editedEdl", "__injectedPortValues", "label", "fieldMappings"]) {
    assert.ok(reservedAppFields.has(name), name)
    const errs = problemsAfter((root) => withManifest(root, (m) => {
      m.appFields[0].field = name
      m.appFields[0].options = [{ value: "a" }]
      m.defaultData[name] = "a"
    }), { reservedAppFields })
    expectProblem(errs, new RegExp(`^fixture-echo: appFields\\[0\\] \\("${name}"\\): "${name}" cannot be an app field: `))
  }
  // Without the shared source (a fixture-only context), the label and the field mappings are still refused.
  expectProblem(problemsAfter((root) => withManifest(root, (m) => { m.appFields[0].field = "label"; m.appFields[0].options = [{ value: "Fixture Echo" }] })), /"label" cannot be an app field: the node's label/)
  // The repo's context reads it.
  assert.ok(repoContext(REPO).reservedAppFields.has("generatedResults"))
})

test("the reserved-name lists are read strictly: either quote; a spread, a reference or a missing list or file throws", async () => {
  const { readConstList, reservedAppFieldsFrom, RESERVED_FIELD_LISTS } = await import("../units/app-field-rules.mjs")
  assert.deepEqual(readConstList('export const L = ["a", \'b\'] as const\n', "L", "f.ts"), ["a", "b"])
  // Typed, multi-line, with comments and a trailing comma.
  assert.deepEqual(readConstList('export const L: readonly string[] = [\n  "a", // one\n  /* two */ "b",\n]\n', "L", "f.ts"), ["a", "b"])
  assert.deepEqual(readConstList("export const L = [] as const\n", "L", "f.ts"), [])
  assert.throws(() => readConstList('export const L = [...OTHER, "a"] as const\n', "L", "f.ts"), /cannot read "\.\.\.OTHER" in L \(f\.ts\)/)
  assert.throws(() => readConstList('export const L = [A_FIELD] as const\n', "L", "f.ts"), /cannot read "A_FIELD" in L/)
  assert.throws(() => readConstList("export const L = [`a`] as const\n", "L", "f.ts"), /cannot read "`a`" in L/)
  assert.throws(() => readConstList('export const L = ["a,b"] as const\n', "L", "f.ts"), /cannot read/)
  assert.throws(() => readConstList('export const M = ["a"] as const\n', "L", "f.ts"), /f\.ts declares no "export const L = \[\.\.\.\]"/)
  // A list file that is absent throws: a validator that read nothing would let a reserved name through.
  assert.throws(() => reservedAppFieldsFrom(() => null), /packages\/shared\/src\/preview-gate\.ts is missing/)
  // A repo without the list's source: the repo context refuses it rather than read no reserved name.
  const bare = mkdtempSync(path.join(tmpdir(), "units-bare-repo-"))
  try {
    mkdirSync(path.join(bare, "tools/units"), { recursive: true })
    writeFileSync(path.join(bare, "tools/units/legacy-nodes.json"), '{"types":[]}')
    assert.throws(() => repoContext(bare), /packages\/shared\/src\/preview-gate\.ts is missing — it holds/)
  } finally { rmSync(bare, { recursive: true, force: true }) }
  // Every list the validator reads is read from the repo.
  const reserved = reservedAppFieldsFrom((p) => readFileSync(path.join(REPO, p), "utf8"))
  assert.ok(RESERVED_FIELD_LISTS.length >= 3)
  for (const name of ["quality", "editedEdl", "__injectedPortValues", "useCaseContinue", "generatedResults"]) assert.ok(reserved.has(name), name)
})
