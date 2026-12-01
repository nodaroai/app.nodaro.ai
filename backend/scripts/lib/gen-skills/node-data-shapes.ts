/**
 * Each node type's data shape, read from the editor's `NodeDataByType` map (frontend/src/types/nodes.ts):
 * its legacy rows (`LegacyNodeDataByType`) and the units' rows gen:units writes
 * (`UnitNodeDataByType`, frontend/src/nodes/_generated/definitions.ts). A row's type is resolved to a
 * field list by walking the declarations (interfaces, `type X = { … }`, intersections, unions, `extends`,
 * `Omit` / `OmitKnown` / `Pick` / `Partial` / `Required` / `Readonly`, across imports and re-exports),
 * so each field is printed as its source writes it. A part the walk cannot read structurally (a
 * `z.infer<typeof Schema>`) is asked of the TypeScript checker.
 *
 * Nothing here guesses: a row, or any part of one, that cannot be resolved throws, naming the node type.
 * Decided 2026-11-30: this replaces the kebab-case → PascalCase name heuristic and its two override
 * tables, which missed some types silently (their docs then listed no fields).
 *
 * Used only by backend/scripts/gen-skills.ts (and its tests).
 */
// @reads frontend/src/** packages/shared/src/** packages/prompts/src/**
import { existsSync } from "node:fs"
import path from "node:path"
import {
  Project,
  SyntaxKind,
  TypeFormatFlags,
  type InterfaceDeclaration,
  type Node,
  type SourceFile,
  type TypeAliasDeclaration,
} from "ts-morph"

import { workspacePackageSource, type InterfaceField, type InterfaceShape } from "./parse-node-definitions.js"

/** A row of NodeDataByType, or a part of one, that gen:skills cannot read. */
export class UnresolvedNodeDataError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "UnresolvedNodeDataError"
  }
}

type Declaration =
  | { kind: "interface"; file: SourceFile; name: string; node: InterfaceDeclaration }
  | { kind: "alias"; file: SourceFile; name: string; node: TypeAliasDeclaration }

interface Ctx {
  project: Project
  repoRoot: string
  /** One checker project per tsconfig, made only when a part needs the checker. */
  checkers: Map<string, Project>
}

function newCtx(anyFile: string): Ctx {
  return { project: new Project({ skipAddingFilesFromTsConfig: true }), repoRoot: repoRootOf(anyFile), checkers: new Map() }
}

/** The repo root: the directory above the file's `frontend/`, `packages/` or `tools/` tree. */
function repoRootOf(file: string): string {
  const abs = path.resolve(file)
  const m = abs.match(/^(.*?)[\\/](?:frontend|packages|tools)[\\/]/)
  return m ? m[1] : path.resolve(abs, "..", "..", "..", "..")
}

function addFile(ctx: Ctx, file: string): SourceFile {
  return ctx.project.getSourceFile(file) ?? ctx.project.addSourceFileAtPath(file)
}

/**
 * The source file a module specifier names, from `from`: a relative path (a `.js` suffix stripped), a
 * workspace package (`@nodaro/shared`, `@nodaro/shared/<entry>`) or the frontend's `@/` alias. Undefined
 * when it is none of those (a third-party package).
 */
function resolveModule(spec: string, from: SourceFile, ctx: Ctx): SourceFile | undefined {
  let base: string
  if (spec.startsWith(".")) {
    base = path.resolve(path.dirname(from.getFilePath()), spec.replace(/\.js$/, ""))
  } else if (spec.startsWith("@/")) {
    const fromPath = from.getFilePath()
    const at = fromPath.lastIndexOf("/frontend/src/")
    if (at < 0) return undefined
    base = path.join(fromPath.slice(0, at), "frontend", "src", spec.slice(2))
  } else {
    const rel = workspacePackageSource(spec)
    if (!rel) return undefined
    base = path.resolve(ctx.repoRoot, rel)
  }
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}.d.ts`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (existsSync(candidate)) return addFile(ctx, candidate)
  }
  return undefined
}

/**
 * Where `name`, as `file` sees it, is declared: in the file itself, or through one of its imports
 * (renamed or not), followed to the module that exports it. Undefined when the file neither declares
 * nor imports it. An import gen:skills cannot follow throws.
 */
function findDeclaration(file: SourceFile, name: string, ctx: Ctx): Declaration | undefined {
  const local = localDeclaration(file, name)
  if (local) return local
  for (const imp of file.getImportDeclarations()) {
    for (const named of imp.getNamedImports()) {
      const seenAs = named.getAliasNode()?.getText() ?? named.getName()
      if (seenAs !== name) continue
      const spec = imp.getModuleSpecifierValue()
      const target = resolveModule(spec, file, ctx)
      if (!target) throw new UnresolvedNodeDataError(`\`${name}\` is imported from "${spec}", a module gen:skills cannot read`)
      const found = findExported(target, named.getName(), ctx, new Set())
      if (!found) throw new UnresolvedNodeDataError(`"${spec}" does not export \`${named.getName()}\``)
      return found
    }
  }
  return undefined
}

function localDeclaration(file: SourceFile, name: string): Declaration | undefined {
  const iface = file.getInterface(name)
  if (iface) return { kind: "interface", file, name, node: iface }
  const alias = file.getTypeAlias(name)
  if (alias) return { kind: "alias", file, name, node: alias }
  return undefined
}

/** `name` as the module `file` exports it: its own declaration, a re-export, or an `export *`. */
function findExported(file: SourceFile, name: string, ctx: Ctx, visited: Set<string>): Declaration | undefined {
  const key = `${file.getFilePath()}#${name}`
  if (visited.has(key)) return undefined
  visited.add(key)
  const own = findDeclaration(file, name, ctx)
  if (own) return own
  for (const exp of file.getExportDeclarations()) {
    const spec = exp.getModuleSpecifierValue()
    const named = exp.getNamedExports()
    if (named.length > 0) {
      for (const n of named) {
        const exportedAs = n.getAliasNode()?.getText() ?? n.getName()
        if (exportedAs !== name) continue
        if (!spec) return findDeclaration(file, n.getName(), ctx)
        const target = resolveModule(spec, file, ctx)
        if (!target) throw new UnresolvedNodeDataError(`\`${name}\` is re-exported from "${spec}", a module gen:skills cannot read`)
        return findExported(target, n.getName(), ctx, visited)
      }
      continue
    }
    if (spec && !exp.getNamespaceExport()) {
      const target = resolveModule(spec, file, ctx)
      if (!target) continue
      const found = findExported(target, name, ctx, visited)
      if (found) return found
    }
  }
  return undefined
}

function membersToFields(members: Node[]): InterfaceField[] {
  const fields: InterfaceField[] = []
  for (const member of members) {
    if (member.getKind() !== SyntaxKind.PropertySignature) continue
    const ps = member.asKindOrThrow(SyntaxKind.PropertySignature)
    const typeNode = ps.getTypeNode()
    fields.push({ name: ps.getName(), type: typeNode ? typeNode.getText() : "unknown", optional: ps.hasQuestionToken() })
  }
  return fields
}

/**
 * A declaration's fields. `top`: the shape documented as is (a row's own type, or a member of a row's
 * union), whose own members come first in declaration order and inherited ones after; a declaration
 * reached through another (an `extends` base, an intersection part) lists inherited fields first, its
 * own overriding them by name. Both orders are the ones the skill docs have always printed.
 */
function declarationFields(decl: Declaration, ctx: Ctx, seen: Set<string>, top: boolean): InterfaceField[] {
  const key = `${decl.file.getFilePath()}#${decl.name}`
  if (seen.has(key)) return [] // a reference cycle: the outer walk already holds these fields
  // Only the declarations on the way here count: one reached again through a sibling part (two bases
  // sharing a mixin, an Omit of a type also joined whole) is read again, never dropped.
  seen.add(key)
  try {
    return ownDeclarationFields(decl, ctx, seen, top)
  } finally {
    seen.delete(key)
  }
}

function ownDeclarationFields(decl: Declaration, ctx: Ctx, seen: Set<string>, top: boolean): InterfaceField[] {
  if (decl.kind === "alias") return typeNodeFields(decl.node.getTypeNodeOrThrow(), decl.file, ctx, seen)
  const own = membersToFields(decl.node.getMembers())
  const inherited: InterfaceField[] = []
  for (const ext of decl.node.getExtends()) {
    if (ext.getTypeArguments().length > 0) throw new UnresolvedNodeDataError(`\`${decl.name}\` extends \`${ext.getText()}\`, a generic base gen:skills does not read`)
    inherited.push(...namedFields(decl.file, ext.getExpression().getText(), ctx, seen))
  }
  const merged = new Map<string, InterfaceField>()
  if (top) {
    for (const f of own) merged.set(f.name, f)
    for (const f of inherited) if (!merged.has(f.name)) merged.set(f.name, f)
  } else {
    for (const f of inherited) merged.set(f.name, f)
    for (const f of own) merged.set(f.name, f)
  }
  return [...merged.values()]
}

function namedFields(file: SourceFile, name: string, ctx: Ctx, seen: Set<string>, top = false): InterfaceField[] {
  const decl = findDeclaration(file, name, ctx)
  if (!decl) throw new UnresolvedNodeDataError(`\`${name}\` is not declared in ${path.relative(ctx.repoRoot, file.getFilePath())} nor imported there`)
  return declarationFields(decl, ctx, seen, top)
}

/** The string-literal keys of an `Omit` / `Pick` key argument; anything else throws. */
function literalKeys(node: Node): Set<string> {
  const keys = new Set<string>()
  const visit = (n: Node): void => {
    if (n.getKind() === SyntaxKind.UnionType) {
      for (const t of n.asKindOrThrow(SyntaxKind.UnionType).getTypeNodes()) visit(t)
      return
    }
    if (n.getKind() === SyntaxKind.LiteralType) {
      const lit = n.asKindOrThrow(SyntaxKind.LiteralType).getLiteral()
      if (lit.getKind() === SyntaxKind.StringLiteral) {
        keys.add(lit.asKindOrThrow(SyntaxKind.StringLiteral).getLiteralText())
        return
      }
    }
    throw new UnresolvedNodeDataError(`the key \`${n.getText()}\` is not a string literal`)
  }
  visit(node)
  return keys
}

/**
 * A union's fields: every member's, in first-seen order. A field is required only where every member
 * requires it; a field the members type differently is the union of their types.
 */
function unionFields(members: InterfaceField[][]): InterfaceField[] {
  const order: string[] = []
  const byName = new Map<string, { types: string[]; requiredIn: number; presentIn: number }>()
  for (const fields of members) {
    for (const f of fields) {
      let entry = byName.get(f.name)
      if (!entry) {
        entry = { types: [], requiredIn: 0, presentIn: 0 }
        byName.set(f.name, entry)
        order.push(f.name)
      }
      if (!entry.types.includes(f.type)) entry.types.push(f.type)
      entry.presentIn += 1
      if (!f.optional) entry.requiredIn += 1
    }
  }
  return order.map((name) => {
    const e = byName.get(name)!
    return { name, type: e.types.join(" | "), optional: e.requiredIn < members.length }
  })
}

function typeNodeFields(node: Node, file: SourceFile, ctx: Ctx, seen: Set<string>, top = false): InterfaceField[] {
  switch (node.getKind()) {
    case SyntaxKind.TypeLiteral:
      return membersToFields(node.asKindOrThrow(SyntaxKind.TypeLiteral).getMembers())
    case SyntaxKind.ParenthesizedType:
      return typeNodeFields(node.asKindOrThrow(SyntaxKind.ParenthesizedType).getTypeNode(), file, ctx, seen, top)
    case SyntaxKind.IntersectionType: {
      // Later parts override earlier ones by name (an inline block wins over the bases it joins).
      const merged = new Map<string, InterfaceField>()
      for (const part of node.asKindOrThrow(SyntaxKind.IntersectionType).getTypeNodes()) {
        for (const f of typeNodeFields(part, file, ctx, seen)) merged.set(f.name, f)
      }
      return [...merged.values()]
    }
    case SyntaxKind.UnionType:
      return unionFields(node.asKindOrThrow(SyntaxKind.UnionType).getTypeNodes().map((m) => typeNodeFields(m, file, ctx, new Set(seen), true)))
    case SyntaxKind.TypeReference: {
      const ref = node.asKindOrThrow(SyntaxKind.TypeReference)
      const name = ref.getTypeName().getText()
      const args = ref.getTypeArguments()
      // OmitKnown (types/nodes.ts) is Omit that keeps a data type's named fields past its index signature.
      if ((name === "Omit" || name === "OmitKnown") && args.length === 2) {
        const keys = literalKeys(args[1])
        return typeNodeFields(args[0], file, ctx, seen).filter((f) => !keys.has(f.name))
      }
      if (name === "Pick" && args.length === 2) {
        const keys = literalKeys(args[1])
        return typeNodeFields(args[0], file, ctx, seen).filter((f) => keys.has(f.name))
      }
      if (args.length === 1 && (name === "Partial" || name === "Required" || name === "Readonly")) {
        const base = typeNodeFields(args[0], file, ctx, seen)
        if (name === "Partial") return base.map((f) => ({ ...f, optional: true }))
        if (name === "Required") return base.map((f) => ({ ...f, optional: false }))
        return base
      }
      if (args.length === 0) return namedFields(file, name, ctx, seen, top)
      // Any other generic (`z.infer<typeof Schema>`): a type the declarations do not spell out field by
      // field. The checker evaluates it; that is resolution, not a guess.
      return checkerFields(node, file, ctx)
    }
    default:
      throw new UnresolvedNodeDataError(`\`${node.getText()}\` is a ${node.getKindName()}, not a shape gen:skills reads`)
  }
}

/** The nearest tsconfig.json above a file. */
function tsconfigOf(file: string): string | undefined {
  let dir = path.dirname(file)
  for (;;) {
    const candidate = path.join(dir, "tsconfig.json")
    if (existsSync(candidate)) return candidate
    const up = path.dirname(dir)
    if (up === dir) return undefined
    dir = up
  }
}

const CHECKER_TEXT = TypeFormatFlags.UseAliasDefinedOutsideCurrentScope | TypeFormatFlags.NoTruncation

/**
 * A type part's fields as the TypeScript checker evaluates it, in the project of the file's own
 * tsconfig. Each field's type is the checker's text of it (an optional field's `| undefined` left off,
 * as its source would write it).
 */
function checkerFields(node: Node, file: SourceFile, ctx: Ctx): InterfaceField[] {
  const filePath = file.getFilePath()
  const tsconfig = tsconfigOf(filePath)
  if (!tsconfig) throw new UnresolvedNodeDataError(`\`${node.getText()}\` needs the type checker, and ${filePath} has no tsconfig.json`)
  let project = ctx.checkers.get(tsconfig)
  if (!project) {
    project = new Project({ tsConfigFilePath: tsconfig, skipAddingFilesFromTsConfig: true })
    ctx.checkers.set(tsconfig, project)
  }
  const sf = project.getSourceFile(filePath) ?? project.addSourceFileAtPath(filePath)
  project.resolveSourceFileDependencies()
  const same = sf.getDescendantAtStartWithWidth(node.getStart(), node.getWidth())
  if (!same) throw new UnresolvedNodeDataError(`\`${node.getText()}\` could not be found again for the type checker`)
  const type = same.getType()
  if (type.isAny() || type.isUnknown() || type.isUnion()) {
    throw new UnresolvedNodeDataError(`\`${node.getText()}\` evaluates to \`${type.getText(same)}\`, which has no single field list`)
  }
  const props = type.getProperties()
  if (props.length === 0) throw new UnresolvedNodeDataError(`\`${node.getText()}\` evaluates to a type with no fields (is its module resolvable?)`)
  return props.map((prop) => {
    const optional = prop.isOptional()
    // The checker spells every optional member `?: T | undefined`; the source would write `?: T`.
    const propType = prop.getTypeAtLocation(same)
    let text = propType.getText(same, CHECKER_TEXT).replace(/(\?: [^;]*?) \| undefined;/g, "$1;")
    if (optional) text = text.replace(/ \| undefined$/, "")
    return { name: prop.getName(), type: text.length > LONG_TYPE ? topLevelKeys(propType) ?? text : text, optional }
  })
}

/** Above this length an inferred object type is printed as its top-level keys alone. */
const LONG_TYPE = 200

/**
 * A long inferred object type (or an array of one), as its top-level keys: `{ shot_id: …; camera: …; }[]`.
 * A `z.infer` has no name the checker could print instead, and the whole shape runs to kilobytes on one
 * doc line. Undefined for any other type, which is then printed whole.
 */
function topLevelKeys(type: import("ts-morph").Type): string | undefined {
  const element = type.isArray() ? type.getArrayElementType() : type
  if (!element || !element.isObject() || element.isArray() || element.getCallSignatures().length > 0) return undefined
  const keys = element.getProperties().map((p) => `${p.getName()}${p.isOptional() ? "?" : ""}: …;`)
  if (keys.length === 0) return undefined
  return `{ ${keys.join(" ")} }${type.isArray() ? "[]" : ""}`
}

/** The property rows of a map declaration (an interface or `type X = { … }`), with their type nodes. */
function mapRows(decl: Declaration): Array<{ type: string; typeNode: Node }> {
  const members =
    decl.kind === "interface"
      ? decl.node.getMembers()
      : (() => {
          const t = decl.node.getTypeNodeOrThrow()
          if (t.getKind() !== SyntaxKind.TypeLiteral) throw new UnresolvedNodeDataError(`\`${decl.name}\` is not a type literal of rows`)
          return t.asKindOrThrow(SyntaxKind.TypeLiteral).getMembers()
        })()
  const rows: Array<{ type: string; typeNode: Node }> = []
  for (const m of members) {
    if (m.getKind() !== SyntaxKind.PropertySignature) continue
    const ps = m.asKindOrThrow(SyntaxKind.PropertySignature)
    const nameNode = ps.getNameNode()
    const type = nameNode.getKind() === SyntaxKind.StringLiteral ? nameNode.asKindOrThrow(SyntaxKind.StringLiteral).getLiteralText() : ps.getName()
    const typeNode = ps.getTypeNode()
    if (!typeNode) throw new UnresolvedNodeDataError(`the row "${type}" of \`${decl.name}\` has no type`)
    rows.push({ type, typeNode })
  }
  return rows
}

/**
 * Every row of `NodeDataByType` (declared in `nodesFile`) resolved to its fields, keyed by node type:
 * the rows of each interface it extends (the legacy rows, the units' generated rows) and its own. A row
 * that cannot be resolved throws, naming its node type; so does a type with a row in two places.
 */
export function readNodeDataByType(nodesFile: string): Map<string, InterfaceShape> {
  const ctx = newCtx(nodesFile)
  const file = addFile(ctx, nodesFile)
  const map = file.getInterface("NodeDataByType")
  if (!map) throw new UnresolvedNodeDataError(`NodeDataByType is not declared in ${nodesFile}`)
  const halves: Declaration[] = [{ kind: "interface", file, name: "NodeDataByType", node: map }]
  for (const ext of map.getExtends()) {
    const name = ext.getExpression().getText()
    const decl = findDeclaration(file, name, ctx)
    if (!decl) throw new UnresolvedNodeDataError(`NodeDataByType extends \`${name}\`, which gen:skills cannot find`)
    halves.push(decl)
  }
  const shapes = new Map<string, InterfaceShape>()
  for (const half of halves) {
    for (const row of mapRows(half)) {
      if (shapes.has(row.type)) throw new UnresolvedNodeDataError(`the node type "${row.type}" has a row in NodeDataByType twice (in \`${half.name}\` too)`)
      let fields: InterfaceField[]
      try {
        fields = typeNodeFields(row.typeNode, half.file, ctx, new Set(), true)
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        throw new UnresolvedNodeDataError(`gen:skills cannot resolve the data type of the node type "${row.type}" (its NodeDataByType row is \`${row.typeNode.getText()}\`): ${reason}`)
      }
      shapes.set(row.type, { name: row.typeNode.getText(), fields })
    }
  }
  return shapes
}

/**
 * One named interface or type alias's fields, as `filePath` sees the name (declared there or imported).
 * Undefined when the file neither declares nor imports it; a declaration whose shape cannot be resolved
 * throws.
 */
export function parseDataInterface(filePath: string, interfaceName: string): InterfaceShape | undefined {
  const ctx = newCtx(filePath)
  const file = addFile(ctx, filePath)
  const decl = findDeclaration(file, interfaceName, ctx)
  if (!decl) return undefined
  return { name: interfaceName, fields: declarationFields(decl, ctx, new Set(), true) }
}
