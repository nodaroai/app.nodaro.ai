// tools/units/templates.mjs
// The string emitters of gen:units. Pure and deterministic: units arrive
// sorted by type, keys sort by code unit, output is LF with no timestamps.
//
// Every aggregate line that exists because of one unit ends `// unit:<type>`.
// The test-select engine reads that: a diff to an aggregate made only of such
// lines is a member added or removed, and it is narrowed like a unit change
// (tools/test-select/registry.mjs). Anything else in an aggregate (the
// template itself) is fixed text, so a template change is a plain change.
import path from "node:path"
import { GENERATED_HEADER } from "./seams.mjs"
import { USE_CASE_INPUT_HANDLES } from "./vocabulary.mjs"
import { dataInterfaceName, insertAtPositions, unitBinding } from "./manifest.mjs"

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const tag = (type) => `// unit:${type}`
const json = (value) => JSON.stringify(value, null, 2)

/** The specifier an aggregate at `from` uses for the unit file `to` (repo paths). */
export function importSpecifier(from, to) {
  let rel = path.posix.relative(path.posix.dirname(from), to)
  if (!rel.startsWith(".")) rel = `./${rel}`
  // Backend modules are Node ESM: every relative import ends in `.js`.
  if (to.startsWith("backend/")) return rel.replace(/\.tsx?$/, ".js")
  return rel.replace(/\.tsx?$/, "")
}

/** The aggregate module of one seam over its members (units that have `agg.member`). */
export function aggregateSource(agg, members) {
  const lines = [
    GENERATED_HEADER,
    `// @registry ${agg.tree === "frontend" ? "frontend/src/nodes" : "backend/src/nodes"}/*/${agg.member}`,
    `// @registry-exports ${agg.id}: ${agg.exportName}${agg.id === "definitions" ? " UnitNodeType UnitNodeDataByType" : ""}`,
  ]
  const dir = (u) => u.dirs[agg.tree]
  // The unit kit types the collection, so a member that does not fit fails typecheck at its line.
  // The definitions aggregate also holds each unit's app fields to its data type (UnitAppFieldsFit).
  const kitTypes = agg.id === "definitions" ? `UnitAppFieldsFit, ${agg.kitType}` : agg.kitType
  lines.push(`import type { ${kitTypes} } from "${importSpecifier(agg.out, `${agg.tree === "frontend" ? "frontend/src/nodes" : "backend/src/nodes"}/${agg.kitFile ?? "kit.ts"}`)}"`)
  for (const u of members) lines.push(`import { ${agg.binding} as ${unitBinding(u.type)} } from "${importSpecifier(agg.out, `${dir(u)}/${agg.member}`)}" ${tag(u.type)}`)
  const typed = agg.id === "definitions" ? members.filter((u) => u.typesSource !== null) : []
  for (const u of typed) {
    lines.push(`import type { ${dataInterfaceName(u.type)} as ${unitBinding(u.type)}_data } from "${importSpecifier(agg.out, `${u.dirs.frontend}/types.ts`)}" ${tag(u.type)}`)
  }
  lines.push("")
  if (agg.id === "definitions") {
    // An array: the composer inserts each one at its position.after.
    lines.push(`export const ${agg.exportName}: ReadonlyArray<${agg.kitType}> = [`)
    for (const u of members) lines.push(`  ${unitBinding(u.type)}, ${tag(u.type)}`)
    lines.push("]", "", "export type UnitNodeType =", "  | never")
    for (const u of members) lines.push(`  | ${JSON.stringify(u.type)} ${tag(u.type)}`)
    // The units' half of NodeDataByType, from which SceneNodeType and SceneNodeData are read.
    // The validator requires types.ts, so every unit has its row (NodeDataByTypeChecked holds it).
    lines.push("", "// Each unit's data type (types.ts) by its type id: the units' half of NodeDataByType (types/nodes.ts).", "export type UnitNodeDataByType = {")
    for (const u of typed) lines.push(`  ${JSON.stringify(u.type)}: ${unitBinding(u.type)}_data ${tag(u.type)}`)
    lines.push("}")
    // unit.json appFields against types.ts: a value the unit's data type does not take
    // for that field fails typecheck at the unit's line (the validator requires types.ts).
    lines.push("", "// Each unit's app fields (unit.json appFields) against its data type (types.ts): a value it does not take fails typecheck at its line.", "export type UnitAppFieldsChecked = [")
    for (const u of typed.filter((x) => Array.isArray(x.manifest?.appFields))) {
      lines.push(`  UnitAppFieldsFit<${unitBinding(u.type)}_data, typeof ${unitBinding(u.type)}.appFields>, ${tag(u.type)}`)
    }
    lines.push("]")
  } else {
    // Null-prototype: composers look a unit up by any node.type a workflow
    // carries, and on a plain object "constructor" / "toString" / "__proto__"
    // would answer with Object's own members instead of undefined.
    // Object.create(null) is `any`, so the annotation alone checks no member:
    // `satisfies` holds each one to the collection's type, failing at its line.
    // The configs are typed by type: each unit's panel takes its own node's data
    // (UnitConfigPanel<Data>); a unit may have no config.tsx, so each key is optional.
    let type = `Readonly<Record<string, ${agg.kitType}>>`
    if (agg.id === "configs") {
      lines.splice(3, 0, 'import type { UnitNodeDataByType } from "./definitions"')
      type = `{ readonly [K in keyof UnitNodeDataByType]?: ${agg.kitType}<UnitNodeDataByType[K]> }`
    }
    lines.push(`export const ${agg.exportName}: ${type} = Object.assign(Object.create(null), {`)
    for (const u of members) lines.push(`  ${JSON.stringify(u.type)}: ${unitBinding(u.type)}, ${tag(u.type)}`)
    lines.push(`} satisfies ${type})`)
  }
  return `${lines.join("\n")}\n`
}

const handleIds = (list) => (Array.isArray(list) ? list.map((h) => h.id) : [])

/** frontend/src/nodes/<type>/definition.generated.ts — the manifest as the editor reads it. */
export function definitionSource(unit, priceRows) {
  const m = unit.manifest
  const def = {
    type: m.type,
    label: m.label,
    category: m.category,
    inputs: handleIds(m.handles?.inputs),
    outputs: handleIds(m.handles?.outputs),
    defaultData: m.defaultData,
    position: m.position,
    picker: m.picker,
    handles: m.handles,
    execution: m.execution,
    capabilities: m.capabilities,
    // The settings a published app may expose (exposable-fields.ts), only when declared.
    ...(m.appFields ? { appFields: m.appFields } : {}),
    // What kind of media its output is (contract.producer; null when it outputs
    // none) — the editor's video sets compose it (VIDEO_SOURCE_TYPES_FOR_RENDER).
    producer: m.contract?.producer ?? null,
    docs: m.docs,
    // The editor's price mirror (estimates before the server answers): every
    // staticCosts row of price.ee.ts — never written by hand, never in unit.json.
    priceRows: Object.fromEntries(Object.keys(priceRows ?? {}).sort(byCodeUnit).map((k) => [k, priceRows[k]])),
    // A worker that declares a job budget (backend budget.ts) runs long: a reload
    // re-attaches its poll for the long horizon (single-node-restore.ts). Absent otherwise.
    ...(unit.files.backend.includes("budget.ts") ? { longRunning: true } : {}),
  }
  return [GENERATED_HEADER, "// The projection of unit.json the editor reads: edit unit.json, then run npm run gen:units.", "", `export const definition = ${json(def)} as const`, ""].join("\n")
}

/** frontend/src/nodes/<type>/labels.generated.ts — the node-label translations of strings.json. */
export function labelsSource(unit) {
  const labels = unit.strings?.labels ?? {}
  const sorted = Object.fromEntries(Object.keys(labels).sort(byCodeUnit).map((k) => [k, labels[k]]))
  return [GENERATED_HEADER, "", `export const labels = ${json(sorted)} as const`, ""].join("\n")
}

/** backend/src/nodes/<type>/descriptor.generated.ts — what /v1/nodes and the engine read. No price. */
export function descriptorSource(unit) {
  const m = unit.manifest
  const desc = {
    type: m.type,
    label: m.label,
    category: m.category,
    description: m.registry.description,
    outputType: m.registry.outputType,
    // Its /v1/nodes category when its own category is not one the server shares (registry.category).
    ...(m.registry.category !== undefined ? { registryCategory: m.registry.category } : {}),
    position: m.position,
    // Its place in /v1/nodes, when the manifest states one apart from position.after.
    ...("after" in m.registry ? { registryPosition: { after: m.registry.after } } : {}),
    inputs: handleIds(m.handles?.inputs),
    outputs: handleIds(m.handles?.outputs),
    handles: m.handles,
    execution: m.execution,
    capabilities: m.capabilities,
    // The settings a published app may expose: what a run is held to (exposed-unit-field-check.ts), only when declared.
    ...(m.appFields ? { appFields: m.appFields } : {}),
    // What kind of media its output is (contract.producer; null when it outputs
    // none) — the server's image sets compose it (as the editor's definition does).
    producer: m.contract?.producer ?? null,
    // The MCP verbs whose widget names this unit (backend/src/lib/mcp/widget-models.ts), only when declared.
    ...(m.mcp ? { mcp: m.mcp } : {}),
    // Why no rule bounds its length (the "length:unknown" capability), when it has one.
    ...(m.lengthUnknownReason !== undefined ? { lengthUnknownReason: m.lengthUnknownReason } : {}),
  }
  return [GENERATED_HEADER, "// The projection of frontend/src/nodes/" + m.type + "/unit.json the server reads.", "", `export const descriptor = ${json(desc)} as const`, ""].join("\n")
}

/** The `"key": value,` lines of every unit's strings.json for one dict locale. */
export function i18nLines(units, locale) {
  const out = []
  for (const u of units) {
    const keys = u.strings?.keys ?? {}
    for (const k of Object.keys(keys).sort(byCodeUnit)) out.push(`  ${JSON.stringify(k)}: ${JSON.stringify(keys[k][locale])},`)
  }
  return out
}

const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ")
/**
 * The docs/nodes/README.md region: a table of every unit that has a docs page
 * (except a docs.index "hand-written" one, whose row stays where it is),
 * WITH its own header row — in GitHub-flavoured Markdown the region's comment
 * line ends any table above it, so bare rows would render as a paragraph.
 * Nothing at all when no unit has a page.
 */
export function docsRows(units) {
  // A unit with docs.index "hand-written" keeps its hand-placed row (a migrated node).
  const rows = units.filter((u) => u.manifest.docs?.page && u.manifest.docs.index !== "hand-written").map((u) => {
    const m = u.manifest
    return `| [${cell(m.label)}](./${path.posix.relative("docs/nodes", m.docs.page)}) | ${cell(m.registry.description)} | ${cell(m.docs.useCase)} |`
  })
  return rows.length ? ["| Node | Description | When to Use |", "|------|-------------|-------------|", ...rows] : []
}

/**
 * Units in position order: tools/units/legacy-nodes.json's list (alphabetical,
 * not the NODE_DEFINITIONS literal's order) with each unit inserted right after
 * the type its position.after names — a unit that follows a unit comes right
 * after it. The editor's composer places units over the literal's order
 * instead, so units anchored to different legacy types may be listed in a
 * different relative order there; a chain (one unit after another) reads the
 * same in both.
 */
export function inPositionOrder(units, legacyTypes) {
  const order = insertAtPositions([...legacyTypes], units.filter((u) => u.manifest?.position).map((u) => ({ type: u.type, after: u.manifest.position.after })))
  const rank = new Map(order.map((t, i) => [t, i]))
  return [...units].sort((a, b) => (rank.get(a.type) ?? 0) - (rank.get(b.type) ?? 0))
}

const isUseCase = (u) => u.manifest.execution?.kind === "use-case"
/** The ids of a unit's list outputs (handles.outputs[].list), in manifest order. */
const listPips = (u) => (Array.isArray(u.manifest.handles?.outputs) ? u.manifest.handles.outputs.filter((h) => h?.list === true).map((h) => h.id) : [])
const row = (type, values) => `  [${[JSON.stringify(type), ...values].join(", ")}], ${tag(type)}`

/**
 * packages/shared/src/generated/unit-contracts.ts — type ids with closed
 * vocabularies, nothing else: the producer kind, the use-case types, what each
 * JSON pip carries, the non-prompt input pips, the review holds and how an app
 * presents the result. Comments are `//` lines only (unit-contracts.test.ts
 * holds every other line to a declaration or a row). Every block lists its
 * units in position order (inPositionOrder): one order for the whole file, the
 * one the use-case types need.
 */
export function contractsSource(units, legacyTypes = []) {
  const ordered = inPositionOrder(units, legacyTypes)
  const contract = (u) => u.manifest.contract ?? {}
  const rows = ordered.filter((u) => u.manifest.contract?.producer)
  const sorted = (o) => Object.fromEntries(Object.keys(o).sort(byCodeUnit).map((k) => [k, o[k]]))
  return [
    GENERATED_HEADER,
    "// The unit contract published in @nodaro/shared (decided 2026-10-16, widened 2026-10-18): node type",
    "// ids with closed vocabularies — each unit's producer kind, the use-case types, what each JSON pip",
    "// carries, the input pips that are never a prompt lane, the review holds, how a published app",
    "// presents the result, which outputs fan out item by item and which carry a list. Never a price, credit id, number,",
    "// prompt or doctrine string. Each block feeds a published table that composes its rows with the",
    "// hand-written ones (unit-contract-compose.ts); every row is an irrevocable Apache grant.",
    "",
    "export const UNIT_CONTRACTS: ReadonlyArray<readonly [type: string, producer: \"audio\" | \"video\" | \"image\" | \"dynamic\" | \"model3d\"]> = [",
    ...rows.map((u) => `  [${JSON.stringify(u.type)}, ${JSON.stringify(u.manifest.contract.producer)}], ${tag(u.type)}`),
    "]",
    "",
    "// The use-case node units (execution.kind \"use-case\"), in position order — each a route POST /v1/<type> (+ /estimate, /continue).",
    "export const UNIT_USE_CASE_TYPES = [",
    ...ordered.filter(isUseCase).map((u) => `  ${JSON.stringify(u.type)}, ${tag(u.type)}`),
    "] as const",
    "",
    "// What each JSON (look) output pip carries (contract.jsonPips) — json-kinds.ts composes these.",
    "export const UNIT_JSON_PIPS: ReadonlyArray<readonly [type: string, pips: Readonly<Record<string, \"transcript\" | \"edl\" | \"other\">>]> = [",
    ...ordered.filter((u) => Object.keys(contract(u).jsonPips ?? {}).length).map((u) => row(u.type, [`{ ${Object.entries(sorted(contract(u).jsonPips)).map(([pip, v]) => `${JSON.stringify(pip)}: ${JSON.stringify(v)}`).join(", ")} }`])),
    "]",
    "",
    "// Input pips that are never a prompt lane (contract.nonPromptInputs) — fan-out-rows.ts composes these.",
    "export const UNIT_NON_PROMPT_INPUTS: ReadonlyArray<readonly [type: string, handles: ReadonlyArray<string>]> = [",
    ...ordered.filter((u) => (contract(u).nonPromptInputs ?? []).length).map((u) => row(u.type, [`[${contract(u).nonPromptInputs.map((h) => JSON.stringify(h)).join(", ")}]`])),
    "]",
    "",
    "// Use-case units whose review-on run ends at a Preview that holds what follows (contract.reviewHold) — preview-gate.ts.",
    "export const UNIT_REVIEW_HOLDS: ReadonlyArray<string> = [",
    ...ordered.filter((u) => contract(u).reviewHold === true).map((u) => `  ${JSON.stringify(u.type)}, ${tag(u.type)}`),
    "]",
    "",
    "// How a published app shows each unit's result where the producer sets do not decide it (contract.presents) — presentation-utils.ts.",
    "export const UNIT_PRESENTS: ReadonlyArray<readonly [type: string, presents: \"image\" | \"video\" | \"audio\" | \"text\" | \"model3d\"]> = [",
    ...ordered.filter((u) => contract(u).presents).map((u) => row(u.type, [JSON.stringify(contract(u).presents)])),
    "]",
    "",
    "// The outputs an \"each\" edge reads item by item when the unit ran once per item, and the pip an edge naming none reads (contract.fanOutEach) — producer-types.ts.",
    "export const UNIT_FAN_OUT_EACH: ReadonlyArray<readonly [type: string, handles: { readonly each: ReadonlyArray<string>; readonly primary: string }]> = [",
    ...ordered.filter((u) => contract(u).fanOutEach).map((u) => row(u.type, [`{ "each": [${contract(u).fanOutEach.each.map((h) => JSON.stringify(h)).join(", ")}], "primary": ${JSON.stringify(contract(u).fanOutEach.primary)} }`])),
    "]",
    "",
    "// The outputs that carry one run's list of files (handles.outputs[].list), whose wires run the next node once per item by default — producer-types.ts.",
    "export const UNIT_LIST_PIPS: ReadonlyArray<readonly [type: string, pips: ReadonlyArray<string>]> = [",
    ...ordered.filter((u) => listPips(u).length).map((u) => row(u.type, [`[${listPips(u).map((h) => JSON.stringify(h)).join(", ")}]`])),
    "]",
    "",
  ].join("\n")
}

/** packages/render-rules/src/unit-use-cases.generated.ts — each use-case unit's builder key, label and inputs (private package). */
export function useCaseRowsSource(units, legacyTypes = []) {
  const rows = inPositionOrder(units, legacyTypes).filter(isUseCase)
  return [
    GENERATED_HEADER,
    "// The use-case node units (execution.kind \"use-case\"), in position order: each one's graph",
    "// builder (a USE_CASE_SPECS key), label and input pips. use-case-rows.ts composes them.",
    "",
    `export const UNIT_USE_CASE_ROWS: ReadonlyArray<{ readonly type: string; readonly builder: string; readonly label: string; readonly inputs: ReadonlyArray<${USE_CASE_INPUT_HANDLES.map((h) => JSON.stringify(h)).join(" | ")}> }> = [`,
    ...rows.map((u) => `  { type: ${JSON.stringify(u.type)}, builder: ${JSON.stringify(u.manifest.execution.builder)}, label: ${JSON.stringify(u.manifest.label)}, inputs: [${u.manifest.handles.inputs.map((h) => JSON.stringify(h.id)).join(", ")}] }, ${tag(u.type)}`),
    "]",
    "",
  ].join("\n")
}

/**
 * packages/render-rules/src/unit-list-outputs.generated.ts — each unit's list
 * outputs (handles.outputs[].list) as the run estimate counts them
 * (node-fan-out.ts): the field holding the list a run made, and — when
 * declared — the unit's own run rule that says how many items a run makes
 * (listRule, a key of UNIT_LIST_RULES), counted before a first run and never
 * above the most one run can make (listLimit), with the node's settings the
 * rule reads to decide the count (listReads) — the unit's media take pip
 * (`take`, its first output when that is not a list), whose Each wire lists
 * the batch of a run once per upstream item — and its JSON outputs that line up
 * with the list (`aligned`, their `alignedWith`), whose Each wire lists an
 * entry for each of its items. After it, every other JSON output of a worker
 * unit: after a run once per upstream item it holds the first run's value, and
 * a unit that has no other kind of output (`alone`) hands on nothing per run.
 */
export function listOutputsSource(units, legacyTypes = []) {
  const ordered = inPositionOrder(units, legacyTypes)
  const outputsOf = (u) => (Array.isArray(u.manifest.handles?.outputs) ? u.manifest.handles.outputs : [])
  const firstRunJson = ordered.filter((u) => u.manifest.execution?.kind === "worker").flatMap((u) => {
    const alone = outputsOf(u).every((o) => o?.kind === "look") ? ", alone: true" : ""
    return outputsOf(u)
      .filter((o) => o?.kind === "look" && o.alignedWith === undefined)
      .map((o) => `  { type: ${JSON.stringify(u.type)}, pip: ${JSON.stringify(o.id)}${alone} }, ${tag(u.type)}`)
  })
  const rows = ordered.flatMap((u) => {
    const outputs = outputsOf(u)
    const first = outputs[0]
    const take = first && first.list !== true && typeof first.id === "string" ? `, take: ${JSON.stringify(first.id)}` : ""
    return outputs
      .filter((h) => h?.list === true)
      .map((h) => {
        const rule = typeof h.listRule === "string" ? `, rule: ${JSON.stringify(h.listRule)}` : ""
        const limit = Number.isInteger(h.listLimit) ? `, limit: ${h.listLimit}` : ""
        const reads = Array.isArray(h.listReads) ? `, reads: [${h.listReads.map((k) => JSON.stringify(k)).join(", ")}]` : ""
        const lined = outputs.filter((o) => o?.alignedWith === h.id)
        const aligned = lined.length > 0 ? `, aligned: [${lined.map((o) => JSON.stringify(o.id)).join(", ")}]` : ""
        return `  { type: ${JSON.stringify(u.type)}, pip: ${JSON.stringify(h.id)}, from: ${JSON.stringify(h.from)}${rule}${limit}${reads}${take}${aligned} }, ${tag(u.type)}`
      })
  })
  return [
    GENERATED_HEADER,
    "// The node units' list outputs (handles.outputs[].list), in position order, as the run estimate",
    "// counts an Each wire from one (node-fan-out.ts): the list a run made (`from`), the unit's own run",
    "// rule that says how many items a run makes (`rule`, listRule: a key of UNIT_LIST_RULES), counted",
    "// before a first run and never above the most one run can make (`limit`, listLimit), the node's",
    "// settings that rule reads to decide the count (`reads`, listReads), the unit's media take pip",
    "// (`take`), whose Each wire lists a run once per upstream item's batch, and the JSON outputs that",
    "// line up with the list (`aligned`, alignedWith): as many entries as it has items. render-rules is",
    "// private (never published).",
    "",
    'import type { UnitListRule } from "./unit-list-rules"',
    "",
    "export const UNIT_LIST_OUTPUTS: ReadonlyArray<{ readonly type: string; readonly pip: string; readonly from: string; readonly rule?: UnitListRule; readonly limit?: number; readonly reads?: readonly string[]; readonly take?: string; readonly aligned?: readonly string[] }> = [",
    ...rows,
    "]",
    "",
    "// The units' JSON outputs that line up with no list, in position order: after a run once per upstream",
    "// item each holds the first run's value. `alone`: the unit hands on JSON and nothing else, so such a",
    "// run leaves an Each wire no value per item.",
    "export const UNIT_FIRST_RUN_JSON: ReadonlyArray<{ readonly type: string; readonly pip: string; readonly alone?: true }> = [",
    ...firstRunJson,
    "]",
    "",
  ].join("\n")
}

/** packages/render-rules/src/unit-kept-lengths.generated.ts — the units that hand on their video input's length. */
export function keptLengthsSource(units) {
  const mode = (u) => (u.manifest.capabilities?.includes("length:exact-video") ? "exact" : u.manifest.capabilities?.includes("length:pass-video") ? "bound" : null)
  const rows = units.filter((u) => mode(u) !== null)
  return [
    GENERATED_HEADER,
    "// The node units whose output keeps their video input's length (the \"length:*\" capabilities,",
    "// tools/units/capabilities.mjs): \"bound\" keeps at most it, \"exact\" exactly it. kept-length.ts",
    "// composes these rows into LENGTH_KEEPING_VIDEO_TYPES / EXACT_LENGTH_VIDEO_TYPES.",
    "",
    "export const UNIT_KEPT_LENGTHS: ReadonlyArray<readonly [type: string, mode: \"bound\" | \"exact\"]> = [",
    ...rows.map((u) => `  [${JSON.stringify(u.type)}, ${JSON.stringify(mode(u))}], ${tag(u.type)}`),
    "]",
    "",
  ].join("\n")
}

/** packages/render-rules/src/unit-file-inputs.generated.ts — the units whose `in` pip takes one kind of file and nothing else. */
export function fileInputsSource(units) {
  const rows = units.flatMap((u) => u.manifest.handles.inputs
    .filter(({ id, accepts }) => id === "in" && accepts?.length === 1 && ["image", "video", "audio"].includes(accepts[0]))
    .map(({ accepts }) => `  [${JSON.stringify(u.type)}, ${JSON.stringify(accepts[0])}], ${tag(u.type)}`))
  return [
    GENERATED_HEADER,
    "// The node units whose In is a file and nothing else, with its kind (handles.inputs, accepts):",
    "// a link among the words of a list is that file there. wire-landing.ts composes these rows.",
    "",
    "export const UNIT_FILE_INPUTS: ReadonlyArray<readonly [type: string, kind: \"image\" | \"video\" | \"audio\"]> = [",
    ...rows,
    "]",
    "",
  ].join("\n")
}

/**
 * `source` with the lines between the `start` and `end` marker lines replaced
 * by `lines`. Each marker must be one whole line, present exactly once, start
 * before end. CRLF files keep their line endings.
 */
export function spliceRegion(source, start, end, lines, where = "file") {
  const eol = source.includes("\r\n") ? "\r\n" : "\n"
  const all = source.split(/\r?\n/)
  const at = (marker) => all.reduce((acc, l, i) => (l.trimEnd() === marker ? [...acc, i] : acc), [])
  const s = at(start)
  const e = at(end)
  if (s.length !== 1 || e.length !== 1 || s[0] > e[0]) {
    throw new Error(`${where}: needs exactly one "${start.trim()}" line followed by one "${end.trim()}" line (found ${s.length} and ${e.length})`)
  }
  return [...all.slice(0, s[0] + 1), ...lines, ...all.slice(e[0])].join(eol)
}
