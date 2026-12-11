/**
 * Which declarations of backend/src reach one setting, followed by name
 * through imports: the pure analysis behind the HIDE_PROVIDER_DETAILS guard
 * (provider-details-setting.test.ts), which hands it the tree it read. It
 * reads no file itself.
 *
 * A declaration (a top-level function, class or const, and a module's own
 * top-level statements as `(module)`) REACHES the setting when its code names
 * one that does: a declaration of the seed module whose text reads the
 * variable, another declaration of its own module that reaches, or one it
 * imports (statically, destructured from a dynamic `import()`, or through a
 * namespace, re-exports followed) that its module exports and that reaches.
 * Worked to a fixed point outward from the seed, re-reading only the importers
 * of a module whose reaching exports grew.
 *
 * Names, not values: a name in a type position counts, and so does a
 * parameter that shadows a reaching name; both over-report, never under. What
 * a callee does with an argument is not read either, so a declaration that
 * names a reader without asking it the setting is a BOUNDARY the guard states
 * with its proof. A boundary is a declaration (`<module>#<name>`) or one
 * member of an object a declaration builds (`<module>#<name> > <member.path>`).
 */
import { posix } from "node:path"
import ts from "typescript"
import { parseText } from "./source-ast.js"

/** One name, in a declaration that reaches the setting, that reaches it: where, and what. */
export interface ReachRef {
  /** `<module>#<declaration>`, the module relative to backend/src. */
  readonly unit: string
  /** The member of an object the declaration builds that holds the name (`jobs.waitForJob`), "" outside one. */
  readonly member: string
  /** What it names: a declaration of its own module, or `<module>#<export>` of another. */
  readonly via: string
}

export interface ReachResult {
  /** Every name that reaches, in every declaration that reaches: why each one does. */
  readonly refs: readonly ReachRef[]
  /** The boundaries that held back a name that reaches; one missing here holds back nothing (stale). */
  readonly boundariesUsed: ReadonlySet<string>
}

export interface ReachInput {
  /** Every shipped source file: its path relative to backend/src (`lib/x.ts`), and its text. */
  readonly files: ReadonlyMap<string, string>
  /** The module that reads the variable (`lib/provider-details.ts`). */
  readonly seed: string
  /** A read of the variable: a declaration of the seed module whose text matches reaches it. */
  readonly seedReads: RegExp
  /** Declarations, or members of what they build, that never pass the setting on (see the module comment). */
  readonly boundaries: Iterable<string>
}

/** The name of a module's own top-level statements, as one declaration. */
export const MODULE_UNIT = "(module)"

type Ref =
  | { readonly kind: "local"; readonly name: string; readonly member: string }
  | { readonly kind: "import"; readonly module: string; readonly name: string; readonly member: string }

interface Unit {
  readonly name: string
  /** The names it is exported under (none when it is the module's own). */
  readonly exportedAs: readonly string[]
  readonly refs: readonly Ref[]
  readonly text: string
}

interface ParsedModule {
  readonly units: ReadonlyMap<string, Unit>
  /** `export … from`: what it re-exports of another module (`*` for all). */
  readonly reexports: ReadonlyArray<{ readonly module: string; readonly from: string; readonly to: string }>
}

/** A relative specifier as the module it names in `files`, or null (a package, or a file not shipped). */
function resolveSpecifier(files: ReadonlyMap<string, string>, from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null
  const base = posix.normalize(posix.join(posix.dirname(from), spec)).replace(/\.js$/, "")
  for (const candidate of [`${base}.ts`, `${base}/index.ts`]) if (files.has(candidate)) return candidate
  return null
}

/** Every module that names `module` in an import or re-export: a superset, from the text alone. */
function importersIndex(files: ReadonlyMap<string, string>): Map<string, Set<string>> {
  const specifier = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+)["']/g
  const index = new Map<string, Set<string>>()
  for (const [rel, text] of files) {
    for (const match of text.matchAll(specifier)) {
      const module = resolveSpecifier(files, rel, match[1])
      if (module === null) continue
      const importers = index.get(module) ?? new Set<string>()
      importers.add(rel)
      index.set(module, importers)
    }
  }
  return index
}

function propertyNameText(name: ts.PropertyName | undefined): string | null {
  if (!name) return null
  return ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isPrivateIdentifier(name) ? name.text : null
}

/** The member name a node gives what is under it, or null. */
function memberKey(node: ts.Node): string | null {
  if (ts.isShorthandPropertyAssignment(node)) return node.name.text
  if (
    ts.isPropertyAssignment(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  ) {
    return propertyNameText(node.name)
  }
  return null
}

/** An identifier that is only a name here (a property, a key, a name being declared, an import's own name), never a use of a binding. */
function isNameOnly(id: ts.Identifier, parent: ts.Node | undefined): boolean {
  if (!parent) return false
  if (ts.isPropertyAccessExpression(parent)) return parent.name === id
  if (ts.isQualifiedName(parent)) return parent.right === id
  if (ts.isBindingElement(parent)) return parent.propertyName === id || parent.name === id
  if (
    ts.isVariableDeclaration(parent) ||
    ts.isParameter(parent) ||
    ts.isFunctionDeclaration(parent) ||
    ts.isFunctionExpression(parent) ||
    ts.isClassDeclaration(parent) ||
    ts.isClassExpression(parent)
  ) {
    return parent.name === id
  }
  if (
    ts.isPropertyAssignment(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isGetAccessorDeclaration(parent) ||
    ts.isSetAccessorDeclaration(parent) ||
    ts.isEnumMember(parent)
  ) {
    return parent.name === id
  }
  return (
    ts.isImportSpecifier(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isLabeledStatement(parent) ||
    ts.isBreakOrContinueStatement(parent)
  )
}

function withoutWrappers(expr: ts.Expression): ts.Expression {
  let current = expr
  while (ts.isParenthesizedExpression(current) || ts.isAwaitExpression(current) || ts.isAsExpression(current) || ts.isNonNullExpression(current)) {
    current = current.expression
  }
  return current
}

function hasExportModifier(node: ts.Node): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
}

function hasDefaultModifier(node: ts.Node): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
}

function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : boundNames(element.name)))
}

/** A module's declarations, each with every name it uses, read once. */
function parseModule(files: ReadonlyMap<string, string>, rel: string): ParsedModule {
  const text = files.get(rel) ?? ""
  const sf = parseText(rel, text)
  const imports = new Map<string, { module: string; name: string }>()
  const reexports: Array<{ module: string; from: string; to: string }> = []
  const exportedLocals = new Map<string, string[]>()
  const exportAs = (local: string, as: string): void => {
    exportedLocals.set(local, [...(exportedLocals.get(local) ?? []), as])
  }
  const importCall = (expr: ts.Expression): string | null => {
    const bare = withoutWrappers(expr)
    if (!ts.isCallExpression(bare) || bare.expression.kind !== ts.SyntaxKind.ImportKeyword) return null
    const arg = bare.arguments[0]
    return arg && ts.isStringLiteralLike(arg) ? resolveSpecifier(files, rel, arg.text) : null
  }

  // Bindings: static imports, re-exports, and names destructured from (or bound to) a dynamic import().
  const collect = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const module = resolveSpecifier(files, rel, node.moduleSpecifier.text)
      const clause = node.importClause
      if (module && clause && !clause.isTypeOnly) {
        if (clause.name) imports.set(clause.name.text, { module, name: "default" })
        const bindings = clause.namedBindings
        if (bindings && ts.isNamedImports(bindings)) {
          for (const s of bindings.elements) if (!s.isTypeOnly) imports.set(s.name.text, { module, name: (s.propertyName ?? s.name).text })
        }
        if (bindings && ts.isNamespaceImport(bindings)) imports.set(bindings.name.text, { module, name: "*" })
      }
    }
    if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
      const module = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? resolveSpecifier(files, rel, node.moduleSpecifier.text) : null
      if (module && !node.exportClause) reexports.push({ module, from: "*", to: "*" })
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const s of node.exportClause.elements) {
          if (s.isTypeOnly) continue
          if (module) reexports.push({ module, from: (s.propertyName ?? s.name).text, to: s.name.text })
          else if (!node.moduleSpecifier) exportAs((s.propertyName ?? s.name).text, s.name.text)
        }
      }
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const module = importCall(node.initializer)
      if (module && ts.isObjectBindingPattern(node.name)) {
        for (const element of node.name.elements) {
          if (!ts.isIdentifier(element.name)) continue
          const imported = element.propertyName && ts.isIdentifier(element.propertyName) ? element.propertyName.text : element.name.text
          imports.set(element.name.text, { module, name: imported })
        }
      }
      if (module && ts.isIdentifier(node.name)) imports.set(node.name.text, { module, name: "*" })
    }
    node.forEachChild(collect)
  }
  collect(sf)

  /** The module a namespace expression stands for (`ns` bound to a module, or an `import()` itself). */
  const namespaceOf = (expr: ts.Expression): string | null => {
    const bare = withoutWrappers(expr)
    if (ts.isIdentifier(bare)) {
      const bound = imports.get(bare.text)
      return bound && bound.name === "*" ? bound.module : null
    }
    return importCall(bare)
  }

  const localNames = new Set<string>()
  const declared: Array<{ name: string; roots: readonly ts.Node[]; own: ts.Node | undefined; exportedAs: string[] }> = []
  const moduleRoots: ts.Node[] = []
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      const isDefault = hasDefaultModifier(statement)
      const name = statement.name?.text ?? (isDefault ? "default" : null)
      if (name === null) continue
      const exported = hasExportModifier(statement) ? [isDefault ? "default" : name] : []
      declared.push({ name, roots: [statement], own: ts.isFunctionDeclaration(statement) ? statement : undefined, exportedAs: exported })
    } else if (ts.isVariableStatement(statement)) {
      const exported = hasExportModifier(statement)
      for (const declaration of statement.declarationList.declarations) {
        const initializer = declaration.initializer ? withoutWrappers(declaration.initializer) : undefined
        const own = initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) ? initializer : undefined
        for (const name of boundNames(declaration.name)) declared.push({ name, roots: [declaration], own, exportedAs: exported ? [name] : [] })
      }
    } else if (ts.isExportAssignment(statement)) {
      declared.push({ name: "default", roots: [statement.expression], own: undefined, exportedAs: ["default"] })
    } else if (
      !ts.isImportDeclaration(statement) &&
      !ts.isExportDeclaration(statement) &&
      !ts.isInterfaceDeclaration(statement) &&
      !ts.isTypeAliasDeclaration(statement) &&
      !ts.isModuleDeclaration(statement) &&
      !ts.isImportEqualsDeclaration(statement) &&
      !ts.isEnumDeclaration(statement)
    ) {
      moduleRoots.push(statement)
    }
  }
  for (const d of declared) localNames.add(d.name)

  const refsIn = (roots: readonly ts.Node[], own: ts.Node | undefined, self: string): Ref[] => {
    const out: Ref[] = []
    const visit = (node: ts.Node, parent: ts.Node | undefined, member: string, frozen: boolean): void => {
      if (ts.isIdentifier(node)) {
        if (isNameOnly(node, parent) || node.text === self) return
        if (localNames.has(node.text)) out.push({ kind: "local", name: node.text, member })
        else {
          const bound = imports.get(node.text)
          if (bound && bound.name !== "*") out.push({ kind: "import", module: bound.module, name: bound.name, member })
        }
        return
      }
      if (ts.isPropertyAccessExpression(node)) {
        const module = namespaceOf(node.expression)
        if (module) out.push({ kind: "import", module, name: node.name.text, member })
      }
      const key = frozen ? null : memberKey(node)
      const childMember = key === null ? member : member ? `${member}.${key}` : key
      // Below a function of its own, or a call's arguments, a property is the callee's business, not a member.
      const childFrozen = frozen || (node !== own && (ts.isFunctionLike(node) || ts.isCallExpression(node) || ts.isNewExpression(node)))
      node.forEachChild((child) => visit(child, node, childMember, childFrozen))
    }
    for (const root of roots) visit(root, undefined, "", false)
    return out
  }

  const units = new Map<string, Unit>()
  for (const d of declared) {
    const exportedAs = [...d.exportedAs, ...(exportedLocals.get(d.name) ?? [])]
    const previous = units.get(d.name)
    const refs = refsIn(d.roots, d.own, d.name)
    const unitText = d.roots.map((root) => text.slice(root.pos, root.end)).join("\n")
    // An overloaded function is one declaration: its signatures and its body read together.
    units.set(d.name, previous
      ? { name: d.name, exportedAs: [...new Set([...previous.exportedAs, ...exportedAs])], refs: [...previous.refs, ...refs], text: `${previous.text}\n${unitText}` }
      : { name: d.name, exportedAs, refs, text: unitText })
  }
  if (moduleRoots.length > 0) {
    units.set(MODULE_UNIT, {
      name: MODULE_UNIT,
      exportedAs: [],
      refs: refsIn(moduleRoots, undefined, MODULE_UNIT),
      text: moduleRoots.map((root) => text.slice(root.pos, root.end)).join("\n"),
    })
  }
  return { units, reexports }
}

function memberBoundary(boundaries: ReadonlySet<string>, unit: string, member: string): string | null {
  if (member === "") return null
  const parts = member.split(".")
  for (let i = 1; i <= parts.length; i++) {
    const candidate = `${unit} > ${parts.slice(0, i).join(".")}`
    if (boundaries.has(candidate)) return candidate
  }
  return null
}

/** Every declaration of `files` that reaches the setting, and why (see the module comment). */
export function settingReach(input: ReachInput): ReachResult {
  const { files, seed, seedReads } = input
  const boundaries = new Set(input.boundaries)
  const importers = importersIndex(files)
  const parsed = new Map<string, ParsedModule>()
  const moduleOf = (rel: string): ParsedModule => {
    const known = parsed.get(rel)
    if (known) return known
    const module = parseModule(files, rel)
    parsed.set(rel, module)
    return module
  }
  /** module -> the names it exports that reach. */
  const readers = new Map<string, Set<string>>()
  /** module -> its declarations that reach, each with the names that make it. */
  const reach = new Map<string, Map<string, ReachRef[]>>()

  const reachingRefsOf = (rel: string, unit: Unit, reached: ReadonlyMap<string, unknown>, ignoreBoundaries: boolean): ReachRef[] => {
    const id = `${rel}#${unit.name}`
    if (!ignoreBoundaries && boundaries.has(id)) return []
    // Each name once per member: a declaration that calls one helper three times reaches it once.
    const out = new Map<string, ReachRef>()
    for (const ref of unit.refs) {
      if (!ignoreBoundaries && memberBoundary(boundaries, id, ref.member) !== null) continue
      const via = ref.kind === "local"
        ? (reached.has(ref.name) ? ref.name : null)
        : (readers.get(ref.module)?.has(ref.name) ? `${ref.module}#${ref.name}` : null)
      if (via !== null) out.set(`${ref.member}\u0000${via}`, { unit: id, member: ref.member, via })
    }
    return [...out.values()]
  }

  const analyse = (rel: string): { reached: Map<string, ReachRef[]>; exported: Set<string> } => {
    const module = moduleOf(rel)
    const reached = new Map<string, ReachRef[]>()
    if (rel === seed) {
      for (const unit of module.units.values()) {
        if (seedReads.test(unit.text)) reached.set(unit.name, [{ unit: `${rel}#${unit.name}`, member: "", via: "the variable" }])
      }
    }
    let grew = true
    while (grew) {
      grew = false
      for (const unit of module.units.values()) {
        if (reached.has(unit.name)) continue
        const refs = reachingRefsOf(rel, unit, reached, false)
        if (refs.length > 0) {
          reached.set(unit.name, refs)
          grew = true
        }
      }
    }
    const exported = new Set<string>()
    for (const name of reached.keys()) for (const as of module.units.get(name)?.exportedAs ?? []) exported.add(as)
    for (const r of module.reexports) {
      const source = readers.get(r.module)
      if (!source) continue
      if (r.from === "*") for (const name of source) exported.add(name)
      else if (source.has(r.from)) exported.add(r.to)
    }
    return { reached, exported }
  }

  const queue = [seed]
  const queued = new Set(queue)
  while (queue.length > 0) {
    const rel = queue.shift() as string
    queued.delete(rel)
    const { reached, exported } = analyse(rel)
    reach.set(rel, reached)
    const before = readers.get(rel)
    if (exported.size > (before?.size ?? 0)) {
      readers.set(rel, exported)
      for (const importer of importers.get(rel) ?? []) {
        if (!queued.has(importer)) {
          queued.add(importer)
          queue.push(importer)
        }
      }
    }
  }

  // A boundary holds back a name only if, read without it, its declaration would reach through that name.
  const boundariesUsed = new Set<string>()
  for (const [rel, module] of parsed) {
    const reached = reach.get(rel) ?? new Map<string, ReachRef[]>()
    for (const unit of module.units.values()) {
      const id = `${rel}#${unit.name}`
      for (const ref of reachingRefsOf(rel, unit, reached, true)) {
        if (boundaries.has(id)) boundariesUsed.add(id)
        const member = memberBoundary(boundaries, id, ref.member)
        if (member !== null) boundariesUsed.add(member)
      }
    }
  }

  const refs = [...reach.values()].flatMap((reached) => [...reached.values()].flat())
  return { refs, boundariesUsed }
}
