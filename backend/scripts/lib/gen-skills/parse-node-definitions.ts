/**
 * ts-morph-based parser for NODE_DEFINITIONS literal + *Data interfaces in
 * frontend/src/types/nodes.ts.
 *
 * Why ts-morph rather than runtime import: nodes.ts (6050 lines, 66
 * interfaces) imports frontend-only modules. A runtime import would
 * require bundling or shimming those deps. AST parsing at gen-time has
 * none of those concerns and gives access to TypeScript interface
 * declarations (which don't survive to runtime).
 *
 * Used only by backend/scripts/gen-skills.ts.
 */
// @reads frontend/src/** packages/shared/src/** packages/prompts/src/**
import { existsSync } from "node:fs"
import path from "node:path"
import { insertAtPositions, loadUnits } from "../../../../tools/units/manifest.mjs"
import {
  Project,
  SyntaxKind,
  type ObjectLiteralExpression,
  type SourceFile,
  type VariableDeclaration,
} from "ts-morph"

/**
 * Map non-relative module specifiers to their on-disk source roots.
 * Add new entries here when nodes.ts starts spreading a const from another
 * workspace package — the parser can only follow paths it knows about.
 * A subpath entry (`@nodaro/shared/<entry>`, which is how app code imports
 * these packages) resolves to `src/entries/<entry>` — see workspacePackageSource.
 */
const WORKSPACE_PACKAGE_ROOTS: Record<string, string> = {
  "@nodaro/shared": "packages/shared/src/index",
  "@nodaro/prompts": "packages/prompts/src/index",
}

/**
 * The source path (without extension) a workspace-package specifier points at:
 * the root's `src/index`, or `src/entries/<entry>` for `<package>/<entry>` —
 * the same file the package's `exports` map builds that subpath from. An
 * unknown package or a malformed entry name gives undefined.
 */
function workspacePackageSource(spec: string): string | undefined {
  if (WORKSPACE_PACKAGE_ROOTS[spec]) return WORKSPACE_PACKAGE_ROOTS[spec]
  for (const [pkg, root] of Object.entries(WORKSPACE_PACKAGE_ROOTS)) {
    if (!spec.startsWith(`${pkg}/`)) continue
    const entry = spec.slice(pkg.length + 1)
    return /^[a-z0-9][a-z0-9-]*$/.test(entry) ? root.replace(/\/index$/, `/entries/${entry}`) : undefined
  }
  return undefined
}

/**
 * NOTE: no `creditCost`. `NODE_DEFINITIONS.creditCost` is a frontend constant
 * nothing at runtime reads — it survived the ×10 re-denomination untouched and
 * published a wrong price on every generated skill. The skill header takes its
 * figure from the backend `NODE_REGISTRY` instead (`credit-line.ts`); leaving
 * the frontend number off this shape is what stops it coming back.
 */
export interface NodeDef {
  type: string
  label: string
  category: string
  inputs: string[]
  outputs: string[]
  defaultData: Record<string, unknown>
  /**
   * The keys of `defaultData`, also when its literal is written `{ … } satisfies T` (which
   * `defaultData` leaves empty, so the skill docs render as before). Read by the node-data-fields table.
   */
  defaultDataKeys?: string[]
  /**
   * The node's `exposableFields` entries of `type: "slider"`: key and bounds only. These numbers are UI
   * control ranges (what a published app's slider allows), not prices — the no-numbers rule above is about
   * `creditCost`. They feed `backend/src/lib/mcp/generated/exposable-sliders.ts`, so the app-input schema
   * MCP and the SDK see types a slider as a number with its real range instead of free text.
   */
  sliders: ExposableSliderDef[]
  /**
   * Set for a node unit (frontend/src/nodes/<type>/unit.json, tools/units/README.md):
   * where its `<Pascal>Data` interface lives, when it has one, and the data fields its output
   * handles read (`handles.outputs[].from`): what its run writes.
   */
  unit?: { typesFile?: string; outputFields?: string[] }
}

export interface ExposableSliderDef {
  key: string
  min?: number
  max?: number
  step?: number
}

export interface InterfaceField {
  name: string
  type: string
  optional: boolean
}

export interface InterfaceShape {
  name: string
  fields: InterfaceField[]
}

/**
 * The NODE_DEFINITIONS literal entries PLUS one NodeDef per node unit, each
 * unit inserted at its manifest's `position.after` — the order the composed
 * NODE_DEFINITIONS has at run time. The literal parse cannot resolve a
 * spread of the unit aggregate (identifiers are invisible to it), so units are
 * read from their manifests through the one shared loader (tools/units/manifest.mjs).
 * `opts.unitsRoot`: the tree to read units from (default: the repo root).
 */
export function parseNodeDefinitions(filePath: string, opts: { unitsRoot?: string } = {}): NodeDef[] {
  const legacy = parseLegacyNodeDefinitions(filePath)
  const unitsRoot = opts.unitsRoot ?? path.resolve(filePath, "..", "..", "..", "..")
  const units = loadUnits(unitsRoot).filter((u) => u.manifest)
  if (units.length === 0) return legacy
  const byType = new Map<string, NodeDef>(legacy.map((d) => [d.type, d]))
  for (const u of units) {
    const m = u.manifest
    const defaultData = (m.defaultData ?? {}) as Record<string, unknown>
    byType.set(u.type, {
      type: u.type,
      label: String(m.label),
      category: String(m.category),
      inputs: (m.handles?.inputs ?? []).map((h: { id: string }) => h.id),
      outputs: (m.handles?.outputs ?? []).map((h: { id: string }) => h.id),
      defaultData,
      defaultDataKeys: Object.keys(defaultData),
      sliders: [],
      unit: {
        ...(u.typesSource !== null ? { typesFile: path.join(unitsRoot, u.dirs.frontend, "types.ts") } : {}),
        outputFields: unitOutputFields(m),
      },
    })
  }
  const order = insertAtPositions(legacy.map((d) => d.type), units.map((u) => ({ type: u.type, after: u.manifest.position?.after ?? null })))
  return order.map((t) => byType.get(t)!)
}

function parseLegacyNodeDefinitions(filePath: string): NodeDef[] {
  const project = new Project({ skipAddingFilesFromTsConfig: true })
  const sourceFile = project.addSourceFileAtPath(filePath)
  // frontend/src/types/nodes.ts → repo root is 4 levels up. Used to resolve
  // workspace-package module specifiers (e.g. `@nodaro/shared`) to on-disk
  // source files for the spread resolver.
  const repoRoot = path.resolve(filePath, "..", "..", "..", "..")
  const ctx: ParseContext = { project, repoRoot }

  // The hand-written literal: LEGACY_NODE_DEFINITIONS since NODE_DEFINITIONS
  // became `legacy ∪ units` (frontend/src/types/nodes.ts); a tree that still
  // writes the literal as NODE_DEFINITIONS (a test fixture) reads the same.
  const decl = sourceFile.getVariableDeclaration("LEGACY_NODE_DEFINITIONS") ?? sourceFile.getVariableDeclaration("NODE_DEFINITIONS")
  if (!decl) throw new Error(`LEGACY_NODE_DEFINITIONS not found in ${filePath}`)

  const init = decl.getInitializer()
  if (!init || init.getKind() !== SyntaxKind.ArrayLiteralExpression) {
    throw new Error(`${decl.getName()} initializer is not an array literal`)
  }

  const elements = init
    .asKindOrThrow(SyntaxKind.ArrayLiteralExpression)
    .getElements()

  const results: NodeDef[] = []
  for (const el of elements) {
    if (el.getKind() !== SyntaxKind.ObjectLiteralExpression) continue
    results.push(readNodeDefObject(el.asKindOrThrow(SyntaxKind.ObjectLiteralExpression), ctx))
  }
  return results
}

interface ParseContext {
  project: Project
  repoRoot: string
}

function readNodeDefObject(obj: ObjectLiteralExpression, ctx: ParseContext): NodeDef {
  const type = readStringProp(obj, "type")
  const label = readStringProp(obj, "label")
  const category = readStringProp(obj, "category")
  const inputs = readStringArrayProp(obj, "inputs") ?? []
  const outputs = readStringArrayProp(obj, "outputs") ?? []

  let defaultData: Record<string, unknown> = {}
  let defaultDataKeys: string[] = []
  const dataProp = obj.getProperty("defaultData")
  if (dataProp && dataProp.getKind() === SyntaxKind.PropertyAssignment) {
    const initExpr = dataProp
      .asKindOrThrow(SyntaxKind.PropertyAssignment)
      .getInitializer()
    if (initExpr) {
      defaultData = readObjectLiteralOrCast(initExpr, ctx) ?? {}
      defaultDataKeys = Object.keys(defaultData)
      if (defaultDataKeys.length === 0 && initExpr.getKind() === SyntaxKind.SatisfiesExpression) {
        const inner = initExpr.asKindOrThrow(SyntaxKind.SatisfiesExpression).getExpression()
        defaultDataKeys = Object.keys(readObjectLiteralOrCast(inner, ctx) ?? {})
      }
    }
  }

  return { type, label, category, inputs, outputs, defaultData, defaultDataKeys, sliders: readExposableSliders(obj, type, ctx) }
}

const SLIDER_BOUNDS = ["min", "max", "step"] as const

/**
 * Read the slider entries of `exposableFields`. Only `type`, `key` and the bounds are read: other entries
 * (and other properties of a slider, e.g. a `defaultValue` read from a constant) may be any expression.
 * Fails loudly when it cannot tell whether a slider is there — a non-array value, a spread or a non-literal
 * element, a spread inside any entry — or when it cannot read a slider's bounds: a key or bound that is not a
 * literal, or a slider property that is not a plain `name: value` (computed name, shorthand, accessor). So a
 * slider, or one of its bounds, never silently drops out of the generated table.
 */
function readExposableSliders(obj: ObjectLiteralExpression, nodeType: string, ctx: ParseContext): ExposableSliderDef[] {
  const prop = obj.getProperty("exposableFields")
  if (!prop) return []
  const where = `node '${nodeType}' exposableFields`
  const init = prop.asKindOrThrow(SyntaxKind.PropertyAssignment).getInitializer()
  if (!init || init.getKind() !== SyntaxKind.ArrayLiteralExpression) {
    throw new Error(`gen-skills parser: ${where} is not an array literal. Write the entries inline so their slider bounds can be read.`)
  }
  const sliders: ExposableSliderDef[] = []
  for (const el of init.asKindOrThrow(SyntaxKind.ArrayLiteralExpression).getElements()) {
    if (el.getKind() !== SyntaxKind.ObjectLiteralExpression) {
      throw new Error(`gen-skills parser: ${where} has a ${el.getKindName()} element (${el.getText().slice(0, 60)}). Write each entry as an object literal.`)
    }
    const entry = el.asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
    // A spread can set `type` (making any entry a slider) or a bound, and the parser cannot see through it.
    const spread = entry.getProperties().find((p) => p.getKind() === SyntaxKind.SpreadAssignment)
    if (spread) {
      throw new Error(
        `gen-skills parser: ${where} entry ${entryName(entry)} has a spread (${spread.getText().slice(0, 60)}). Write the entry's properties inline so its type and slider bounds can be read.`,
      )
    }
    // Looked up by unquoted name: `getProperty("max")` misses a quoted `"max": 9`, which would drop the bound.
    const props = plainProperties(entry)
    if (readEntryString(props, "type", `${where} entry ${entryName(entry)}`) !== "slider") continue
    const key = readEntryString(props, "key", `${where} slider entry`)
    // Every property of a slider must be a plain `name: value` with a literal name, or a bound could be
    // set where the name lookup never looks (a computed `["max"]`, a shorthand `max`, an accessor).
    for (const p of entry.getProperties()) {
      const nameKind = p.getKind() === SyntaxKind.PropertyAssignment
        ? p.asKindOrThrow(SyntaxKind.PropertyAssignment).getNameNode().getKind()
        : undefined
      if (nameKind !== SyntaxKind.Identifier && nameKind !== SyntaxKind.StringLiteral) {
        throw new Error(
          `gen-skills parser: ${where} slider '${key}' has a property it cannot read: ${p.getText().slice(0, 60)}. Write each property as \`name: value\`.`,
        )
      }
    }
    const slider: ExposableSliderDef = { key }
    for (const bound of SLIDER_BOUNDS) {
      const boundProp = props.get(bound)
      if (!boundProp) continue
      const boundInit = boundProp.getInitializer()
      let value: unknown
      try {
        value = boundInit ? readLiteralValue(boundInit, ctx) : undefined
      } catch {
        value = undefined
      }
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(`gen-skills parser: ${where} slider '${key}' has a ${bound} that is not a numeric literal: ${boundProp.getText().slice(0, 60)}`)
      }
      slider[bound] = value
    }
    sliders.push(slider)
  }
  return sliders
}

/**
 * An entry's `name: value` properties keyed by their unquoted name (`max` and `"max"` alike); later ones win,
 * as in JavaScript. Other property kinds (spread, shorthand, computed name, accessor) are left out.
 */
function plainProperties(entry: ObjectLiteralExpression): Map<string, import("ts-morph").PropertyAssignment> {
  const out = new Map<string, import("ts-morph").PropertyAssignment>()
  for (const p of entry.getProperties()) {
    if (p.getKind() !== SyntaxKind.PropertyAssignment) continue
    const pa = p.asKindOrThrow(SyntaxKind.PropertyAssignment)
    const nameNode = pa.getNameNode()
    if (nameNode.getKind() === SyntaxKind.Identifier) out.set(nameNode.getText(), pa)
    else if (nameNode.getKind() === SyntaxKind.StringLiteral) {
      out.set(nameNode.asKindOrThrow(SyntaxKind.StringLiteral).getLiteralText(), pa)
    }
  }
  return out
}

function readEntryString(
  props: Map<string, import("ts-morph").PropertyAssignment>,
  name: string,
  where: string,
): string {
  const init = props.get(name)?.getInitializer()
  if (!init) throw new Error(`gen-skills parser: ${where} has no readable '${name}' (write it as \`${name}: "..."\`).`)
  return readStringExpr(init, name)
}

/** An exposableFields entry's `key` for an error message, or its opening text when the key is not a plain literal. */
function entryName(entry: ObjectLiteralExpression): string {
  try {
    return `'${readEntryString(plainProperties(entry), "key", "entry")}'`
  } catch {
    return entry.getText().slice(0, 40)
  }
}

function readStringProp(obj: ObjectLiteralExpression, name: string): string {
  const prop = obj.getProperty(name)
  if (!prop) throw new Error(`property '${name}' missing on NODE_DEFINITIONS entry`)
  const init = prop.asKindOrThrow(SyntaxKind.PropertyAssignment).getInitializer()
  if (!init) throw new Error(`property '${name}' has no initializer`)
  return readStringExpr(init, name)
}

function readStringExpr(expr: import("ts-morph").Node, name: string): string {
  if (expr.getKind() === SyntaxKind.StringLiteral) {
    return expr.asKindOrThrow(SyntaxKind.StringLiteral).getLiteralText()
  }
  if (expr.getKind() === SyntaxKind.NoSubstitutionTemplateLiteral) {
    return expr.asKindOrThrow(SyntaxKind.NoSubstitutionTemplateLiteral).getLiteralText()
  }
  // Peel `as Foo` / `as const` casts that wrap a string literal.
  if (expr.getKind() === SyntaxKind.AsExpression) {
    const inner = expr.asKindOrThrow(SyntaxKind.AsExpression).getExpression()
    return readStringExpr(inner, name)
  }
  throw new Error(`property '${name}' is not a string literal: kind=${expr.getKindName()}`)
}

// A number reader lived here for `creditCost` alone. It went with the field —
// see the note on NodeDef: nothing in a NODE_DEFINITIONS entry is a number the
// generator is allowed to publish.

function readStringArrayProp(obj: ObjectLiteralExpression, name: string): string[] | undefined {
  const prop = obj.getProperty(name)
  if (!prop) return undefined
  const init = prop.asKindOrThrow(SyntaxKind.PropertyAssignment).getInitializer()
  if (!init || init.getKind() !== SyntaxKind.ArrayLiteralExpression) return undefined
  const arr = init.asKindOrThrow(SyntaxKind.ArrayLiteralExpression)
  return arr.getElements().map((e) => {
    if (e.getKind() === SyntaxKind.StringLiteral) {
      return e.asKindOrThrow(SyntaxKind.StringLiteral).getLiteralText()
    }
    return e.getText()
  })
}

function readObjectLiteralOrCast(
  expr: import("ts-morph").Node,
  ctx: ParseContext,
): Record<string, unknown> | undefined {
  if (expr.getKind() === SyntaxKind.ObjectLiteralExpression) {
    return readObjectLiteral(expr.asKindOrThrow(SyntaxKind.ObjectLiteralExpression), ctx)
  }
  if (expr.getKind() === SyntaxKind.AsExpression) {
    const inner = expr.asKindOrThrow(SyntaxKind.AsExpression).getExpression()
    return readObjectLiteralOrCast(inner, ctx)
  }
  return undefined
}

function readObjectLiteral(obj: ObjectLiteralExpression, ctx: ParseContext): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const prop of obj.getProperties()) {
    if (prop.getKind() === SyntaxKind.SpreadAssignment) {
      const spread = prop.asKindOrThrow(SyntaxKind.SpreadAssignment)
      const resolved = resolveSpread(spread, ctx)
      // Loud failure: with a resolver in place, any unresolved spread is a
      // real bug — either a new identifier the resolver can't follow, or a
      // missing workspace-package mapping. Silent skipping would let the
      // rendered skill drift past CI's drift gate.
      if (resolved === undefined) {
        const sf = prop.getSourceFile()
        throw new Error(
          `gen-skills parser cannot resolve spread '${prop.getText()}' at ${sf.getFilePath()}:${prop.getStartLineNumber()}. ` +
            `Inline the spread's keys into the literal, or add a resolution path (same-file const, relative import, or workspace-package entry in WORKSPACE_PACKAGE_ROOTS).`,
        )
      }
      Object.assign(out, resolved)
      continue
    }
    if (prop.getKind() !== SyntaxKind.PropertyAssignment) continue
    const pa = prop.asKindOrThrow(SyntaxKind.PropertyAssignment)
    const name = pa.getNameNode().getText().replace(/^["']|["']$/g, "")
    const init = pa.getInitializer()
    if (!init) continue
    out[name] = readLiteralValue(init, ctx)
  }
  return out
}

function readLiteralValue(expr: import("ts-morph").Node, ctx: ParseContext): unknown {
  switch (expr.getKind()) {
    case SyntaxKind.StringLiteral:
      return expr.asKindOrThrow(SyntaxKind.StringLiteral).getLiteralText()
    case SyntaxKind.NoSubstitutionTemplateLiteral:
      return expr.asKindOrThrow(SyntaxKind.NoSubstitutionTemplateLiteral).getLiteralText()
    case SyntaxKind.NumericLiteral:
      return Number(expr.asKindOrThrow(SyntaxKind.NumericLiteral).getLiteralText())
    case SyntaxKind.TrueKeyword:
      return true
    case SyntaxKind.FalseKeyword:
      return false
    case SyntaxKind.NullKeyword:
      return null
    case SyntaxKind.UndefinedKeyword:
      return undefined
    case SyntaxKind.Identifier: {
      // The only legal Identifier in defaultData today is the `undefined`
      // global (e.g. `{ actionFx: undefined }` at nodes.ts:4149). Anything
      // else is an unresolved module-scoped reference the parser can't follow
      // and must surface loudly.
      const text = expr.getText()
      if (text === "undefined") return undefined
      const sf = expr.getSourceFile()
      throw new Error(
        `gen-skills parser cannot resolve identifier '${text}' at ${sf.getFilePath()}:${expr.getStartLineNumber()}. Either rewrite the source to use a literal, or extend readLiteralValue to resolve module-scoped const refs.`,
      )
    }
    case SyntaxKind.PrefixUnaryExpression: {
      // Handle negative numeric literals (`-1`, `-0.5`, etc.). The operand
      // must itself be a recognized literal — anything else falls through to
      // the loud default branch.
      const pu = expr.asKindOrThrow(SyntaxKind.PrefixUnaryExpression)
      const operator = pu.getOperatorToken()
      const operand = readLiteralValue(pu.getOperand(), ctx)
      if (typeof operand === "number") {
        if (operator === SyntaxKind.MinusToken) return -operand
        if (operator === SyntaxKind.PlusToken) return operand
      }
      const sf = expr.getSourceFile()
      throw new Error(
        `gen-skills parser cannot serialize PrefixUnaryExpression at ${sf.getFilePath()}:${expr.getStartLineNumber()}: ${expr.getText().slice(0, 80)}. Only -<number> / +<number> are supported.`,
      )
    }
    case SyntaxKind.ArrayLiteralExpression: {
      const arr = expr.asKindOrThrow(SyntaxKind.ArrayLiteralExpression)
      return arr.getElements().map((e) => readLiteralValue(e, ctx))
    }
    case SyntaxKind.ObjectLiteralExpression:
      return readObjectLiteral(expr.asKindOrThrow(SyntaxKind.ObjectLiteralExpression), ctx)
    case SyntaxKind.AsExpression:
      return readLiteralValue(expr.asKindOrThrow(SyntaxKind.AsExpression).getExpression(), ctx)
    default: {
      const sf = expr.getSourceFile()
      throw new Error(
        `gen-skills parser cannot serialize expression kind '${expr.getKindName()}' at ${sf.getFilePath()}:${expr.getStartLineNumber()}: ${expr.getText().slice(0, 80)}. Either rewrite the source to use a literal, or extend readLiteralValue to handle this kind.`,
      )
    }
  }
}

/**
 * Resolve `...IDENT` inside an object literal back to a `Record<string, unknown>`.
 *
 * Strategy: identifier → same-file VariableDeclaration; failing that, scan
 * ImportDeclarations in the current file, resolve the module specifier to an
 * on-disk source file (relative path or workspace package), then recursively
 * follow `export ... from` re-exports until a `VariableDeclaration` is found.
 * Returns undefined if no resolution path exists — the caller throws.
 */
function resolveSpread(
  spread: import("ts-morph").SpreadAssignment,
  ctx: ParseContext,
): Record<string, unknown> | undefined {
  const expr = spread.getExpression()
  if (expr.getKind() !== SyntaxKind.Identifier) return undefined
  const name = expr.getText()
  return resolveExportedConst(spread.getSourceFile(), name, ctx)
}

function resolveExportedConst(
  file: SourceFile,
  name: string,
  ctx: ParseContext,
): Record<string, unknown> | undefined {
  const local = file.getVariableDeclaration(name)
  if (local) return evalObjectDecl(local, ctx)

  for (const imp of file.getImportDeclarations()) {
    const named = imp.getNamedImports().find((n) => {
      const alias = n.getAliasNode()?.getText()
      return (alias ?? n.getName()) === name
    })
    if (!named) continue
    const target = resolveModuleToSourceFile(imp.getModuleSpecifierValue(), file, ctx)
    if (!target) continue
    return resolveExportedConst(target, named.getName(), ctx)
  }

  for (const exp of file.getExportDeclarations()) {
    const moduleSpec = exp.getModuleSpecifierValue()
    if (!moduleSpec) continue
    const target = resolveModuleToSourceFile(moduleSpec, file, ctx)
    if (!target) continue
    const named = exp.getNamedExports()
    if (named.length === 0) {
      // export * from "./x" — recurse with the same name
      const resolved = resolveExportedConst(target, name, ctx)
      if (resolved !== undefined) return resolved
      continue
    }
    const match = named.find((n) => {
      const alias = n.getAliasNode()?.getText()
      return (alias ?? n.getName()) === name
    })
    if (match) return resolveExportedConst(target, match.getName(), ctx)
  }

  return undefined
}

function evalObjectDecl(
  decl: VariableDeclaration,
  ctx: ParseContext,
): Record<string, unknown> | undefined {
  const init = decl.getInitializer()
  if (!init) return undefined
  return readObjectLiteralOrCast(init, ctx)
}

/**
 * Map a module specifier to an on-disk `.ts` source file and load it into the
 * shared project (idempotent). Handles:
 *   - relative paths (`./foo`, `../foo/bar`) — strips a trailing `.js` since
 *     ESM-internal re-exports in this repo write `from "./foo.js"`
 *   - bare specifiers listed in WORKSPACE_PACKAGE_ROOTS (e.g. `@nodaro/shared`)
 *     and their subpath entries (`@nodaro/shared/models` → src/entries/models)
 * Returns undefined for unknown bare specifiers so the caller can keep looking.
 */
function resolveModuleToSourceFile(
  spec: string | undefined,
  fromFile: SourceFile,
  ctx: ParseContext,
): SourceFile | undefined {
  if (!spec) return undefined
  let basePath: string
  if (spec.startsWith(".")) {
    const stripped = spec.replace(/\.js$/, "")
    basePath = path.resolve(path.dirname(fromFile.getFilePath()), stripped)
  } else {
    const rel = workspacePackageSource(spec)
    if (!rel) return undefined
    basePath = path.resolve(ctx.repoRoot, rel)
  }
  for (const candidate of [`${basePath}.ts`, `${basePath}.tsx`, `${basePath}/index.ts`, `${basePath}/index.tsx`]) {
    if (existsSync(candidate)) {
      // ts-morph throws on a duplicate add; check first.
      return ctx.project.getSourceFile(candidate) ?? ctx.project.addSourceFileAtPath(candidate)
    }
  }
  return undefined
}

export function parseDataInterface(
  filePath: string,
  interfaceName: string,
): InterfaceShape | undefined {
  const project = new Project({ skipAddingFilesFromTsConfig: true })
  const sourceFile = project.addSourceFileAtPath(filePath)

  // An interface may mix fields in through `extends` (PickerConsumerData,
  // PickerHintModeFields, …). Resolve those here: own members win on a name
  // collision and keep their declaration order, then anything inherited is
  // appended. Without this a field declared ONLY on a shared mixin was
  // invisible to every generated skill doc for interface-shaped node data —
  // it already worked for the `type X = { … } & Mixin` alias form, so the
  // two spellings documented different shapes for the same node.
  const iface = sourceFile.getInterface(interfaceName)
  if (iface) {
    const own = membersToFields(iface.getMembers())
    const merged = new Map<string, InterfaceField>(own.map((f) => [f.name, f]))
    for (const f of resolveHeritageFields(sourceFile, iface, new Set([interfaceName]))) {
      if (!merged.has(f.name)) merged.set(f.name, f)
    }
    return { name: interfaceName, fields: [...merged.values()] }
  }

  // nodes.ts mixes `interface Foo { ... }` and `type Foo = { ... }`. Both
  // produce a member-bearing node: the InterfaceDeclaration itself, or the
  // TypeLiteralNode inside the alias's type. Fall back from interface →
  // type alias so callers don't need to know which form was used.
  const members = collectInterfaceMembers(sourceFile, interfaceName)
  if (!members) return undefined

  const fields = membersToFields(members)
  // A plain interface or `type X = { ... }` yields its fields directly.
  if (fields.length > 0) return { name: interfaceName, fields }

  // The name exists but has no direct member list — it's an intersection /
  // Omit / Pick / mapped type (e.g. `GenerateVideoNodeData =
  // Omit<ImageToVideoData,…> & Omit<TextToVideoData,…> & { … }`). Expand it
  // through the ts-morph type checker, which flattens those forms into a
  // concrete property set. Union aliases (e.g. SceneNodeData) are left empty —
  // they have no single data shape.
  const resolved = resolveIntersectionFields(sourceFile, interfaceName)
  return { name: interfaceName, fields: resolved ?? [] }
}

function membersToFields(members: import("ts-morph").Node[]): InterfaceField[] {
  const fields: InterfaceField[] = []
  for (const member of members) {
    if (member.getKind() !== SyntaxKind.PropertySignature) continue
    const ps = member.asKindOrThrow(SyntaxKind.PropertySignature)
    const typeNode = ps.getTypeNode()
    fields.push({
      name: ps.getName(),
      type: typeNode ? typeNode.getText() : "unknown",
      optional: ps.hasQuestionToken(),
    })
  }
  return fields
}

/**
 * Flatten an intersection / Omit / Pick alias into a concrete field list by
 * walking the AST (NOT the type checker — gen-skills runs ts-morph without a
 * tsconfig/lib, so the checker can't evaluate the `Omit<…>` utility and would
 * silently drop the omitted bases, leaving only the inline literal). Used ONLY
 * as a fallback when {@link collectInterfaceMembers} found the name but it had
 * no direct member list — plain interfaces / `type X = { … }` keep their fast
 * path. Returns undefined for union aliases (no single shape) so the caller
 * renders an empty block, preserving prior behavior for types like
 * SceneNodeData.
 */
function resolveIntersectionFields(
  sourceFile: import("ts-morph").SourceFile,
  name: string,
): InterfaceField[] | undefined {
  const alias = sourceFile.getTypeAlias(name)
  if (!alias) return undefined
  const typeNode = alias.getTypeNode()
  if (!typeNode) return undefined
  if (typeNode.getKind() === SyntaxKind.UnionType) return undefined
  return resolveTypeNodeFields(sourceFile, typeNode, new Set([name]))
}

/**
 * Resolve a type NODE to a field list, following same-file interface/alias
 * references and interpreting `Omit` / `Pick` / `Partial` / `Required` /
 * `Readonly` / intersections. `seen` guards against reference cycles. Returns
 * undefined for shapes with no field list (e.g. unions, unresolved externals).
 */
function resolveTypeNodeFields(
  sourceFile: import("ts-morph").SourceFile,
  typeNode: import("ts-morph").Node,
  seen: Set<string>,
): InterfaceField[] | undefined {
  const kind = typeNode.getKind()

  if (kind === SyntaxKind.TypeLiteral) {
    return membersToFields(typeNode.asKindOrThrow(SyntaxKind.TypeLiteral).getMembers())
  }

  if (kind === SyntaxKind.IntersectionType) {
    // Merge constituents left → right; later members override earlier by name
    // (so `GenerateVideoNodeData`'s inline block wins over the Omit'd bases).
    const merged = new Map<string, InterfaceField>()
    for (const constituent of typeNode.asKindOrThrow(SyntaxKind.IntersectionType).getTypeNodes()) {
      for (const f of resolveTypeNodeFields(sourceFile, constituent, seen) ?? []) {
        merged.set(f.name, f)
      }
    }
    return [...merged.values()]
  }

  if (kind === SyntaxKind.TypeReference) {
    const ref = typeNode.asKindOrThrow(SyntaxKind.TypeReference)
    const typeName = ref.getTypeName().getText()
    const args = ref.getTypeArguments()
    // OmitKnown (types/nodes.ts) is Omit that keeps a data type's named fields past its index signature.
    if ((typeName === "Omit" || typeName === "OmitKnown") && args.length === 2) {
      const base = resolveTypeNodeFields(sourceFile, args[0], seen) ?? []
      const keys = extractStringLiteralKeys(args[1])
      return base.filter((f) => !keys.has(f.name))
    }
    if (typeName === "Pick" && args.length === 2) {
      const base = resolveTypeNodeFields(sourceFile, args[0], seen) ?? []
      const keys = extractStringLiteralKeys(args[1])
      return base.filter((f) => keys.has(f.name))
    }
    if (args.length === 1 && (typeName === "Partial" || typeName === "Required" || typeName === "Readonly")) {
      const base = resolveTypeNodeFields(sourceFile, args[0], seen) ?? []
      if (typeName === "Partial") return base.map((f) => ({ ...f, optional: true }))
      if (typeName === "Required") return base.map((f) => ({ ...f, optional: false }))
      return base
    }
    // Plain reference to an interface / alias declared in this file.
    return resolveNamedTypeFields(sourceFile, typeName, seen)
  }

  return undefined
}

/**
 * Fields an interface picks up through its `extends` clauses.
 *
 * A heritage clause is an `ExpressionWithTypeArguments`, NOT a `TypeReference`
 * — so it cannot be handed to `resolveTypeNodeFields`, which is where an
 * earlier version silently dropped every inherited field. Resolve the base by
 * NAME instead, which also gets `extends A, B` and multi-level chains right.
 */
function resolveHeritageFields(
  sourceFile: import("ts-morph").SourceFile,
  iface: import("ts-morph").InterfaceDeclaration,
  seen: Set<string>,
): InterfaceField[] {
  const out: InterfaceField[] = []
  for (const ext of iface.getExtends()) {
    const baseName = ext.getExpression().getText()
    for (const f of resolveNamedTypeFields(sourceFile, baseName, seen) ?? []) out.push(f)
  }
  return out
}

function resolveNamedTypeFields(
  sourceFile: import("ts-morph").SourceFile,
  name: string,
  seen: Set<string>,
): InterfaceField[] | undefined {
  if (seen.has(name)) return [] // cycle guard
  seen.add(name)

  const iface = sourceFile.getInterface(name)
  if (iface) {
    // Own members first; follow `extends` clauses so derived interfaces resolve fully.
    const fields = new Map<string, InterfaceField>()
    for (const f of resolveHeritageFields(sourceFile, iface, seen)) fields.set(f.name, f)
    for (const f of membersToFields(iface.getMembers())) fields.set(f.name, f)
    return [...fields.values()]
  }

  const alias = sourceFile.getTypeAlias(name)
  if (!alias) return undefined
  const typeNode = alias.getTypeNode()
  if (!typeNode || typeNode.getKind() === SyntaxKind.UnionType) return undefined
  return resolveTypeNodeFields(sourceFile, typeNode, seen)
}

/** Collect string-literal keys from a `K` type node (single literal or a union). */
function extractStringLiteralKeys(node: import("ts-morph").Node): Set<string> {
  const keys = new Set<string>()
  const visit = (n: import("ts-morph").Node): void => {
    if (n.getKind() === SyntaxKind.UnionType) {
      for (const t of n.asKindOrThrow(SyntaxKind.UnionType).getTypeNodes()) visit(t)
      return
    }
    if (n.getKind() === SyntaxKind.LiteralType) {
      const lit = n.asKindOrThrow(SyntaxKind.LiteralType).getLiteral()
      if (lit.getKind() === SyntaxKind.StringLiteral) {
        keys.add(lit.asKindOrThrow(SyntaxKind.StringLiteral).getLiteralText())
      }
    }
  }
  visit(node)
  return keys
}

function collectInterfaceMembers(
  sourceFile: import("ts-morph").SourceFile,
  name: string,
): import("ts-morph").Node[] | undefined {
  const iface = sourceFile.getInterface(name)
  if (iface) return iface.getMembers()

  const alias = sourceFile.getTypeAlias(name)
  if (!alias) return undefined

  const typeNode = alias.getTypeNode()
  if (!typeNode) return undefined
  if (typeNode.getKind() === SyntaxKind.TypeLiteral) {
    return typeNode.asKindOrThrow(SyntaxKind.TypeLiteral).getMembers()
  }
  // Other type alias shapes (unions, intersections, references) don't have a
  // simple member list — surface as "no fields" (empty array, not undefined)
  // so parseDataInterface knows the alias EXISTS and can try the type-checker
  // fallback (resolveIntersectionFields) for intersections / Omit / Pick.
  return []
}

/** The data fields a unit's output handles read (`handles.outputs[].from`), sorted: what its run writes. */
function unitOutputFields(manifest: { readonly handles?: { readonly outputs?: ReadonlyArray<{ readonly from?: string }> } }): string[] {
  return [...new Set((manifest.handles?.outputs ?? []).flatMap((h) => (h.from ? [h.from] : [])))].sort()
}
