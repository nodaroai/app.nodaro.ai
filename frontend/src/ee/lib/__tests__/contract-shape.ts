import ts from "typescript"

/**
 * A type of the panel contract read as data, from its source text alone (no
 * compiler program): every member with its place, whether it is optional and
 * readonly, and its type, named types inlined, so two files that spell one
 * shape differently (an alias here, an inline object there) read the same.
 */
type Shape =
  | { readonly k: "obj"; readonly members: ReadonlyMap<string, Member> }
  | { readonly k: "union"; readonly parts: readonly Shape[] }
  | { readonly k: "leaf"; readonly text: string }
  | { readonly k: "arr"; readonly readonly: boolean; readonly el: Shape }

interface Member {
  readonly optional: boolean
  readonly readonly: boolean
  readonly type: Shape
}

type Decl = ts.InterfaceDeclaration | ts.TypeAliasDeclaration

interface Source {
  readonly decls: ReadonlyMap<string, Decl>
  /** `const X = ["a", "b"] as const`: the strings of each such list, for `(typeof X)[number]`. */
  readonly lists: ReadonlyMap<string, readonly string[]>
}

function sourceOf(text: string): Source {
  const file = ts.createSourceFile("contract.ts", text, ts.ScriptTarget.Latest, true)
  const decls = new Map<string, Decl>()
  const lists = new Map<string, readonly string[]>()
  for (const statement of file.statements) {
    if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) decls.set(statement.name.text, statement)
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      let init = declaration.initializer
      while (init && (ts.isAsExpression(init) || ts.isSatisfiesExpression(init))) init = init.expression
      if (ts.isIdentifier(declaration.name) && init && ts.isArrayLiteralExpression(init) && init.elements.every(ts.isStringLiteral)) {
        lists.set(declaration.name.text, init.elements.map((element) => (element as ts.StringLiteral).text))
      }
    }
  }
  return { decls, lists }
}

const leaf = (text: string): Shape => ({ k: "leaf", text })

function union(parts: readonly Shape[]): Shape {
  const flat = parts.flatMap((part) => (part.k === "union" ? part.parts : [part]))
  const unique = [...new Map(flat.map((part) => [serialize(part), part])).entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, part]) => part)
  return unique.length === 1 ? unique[0]! : { k: "union", parts: unique }
}

function merge(a: Shape, b: Shape): Shape {
  if (a.k === "union") return union(a.parts.map((part) => merge(part, b)))
  if (b.k === "union") return union(b.parts.map((part) => merge(a, part)))
  if (a.k === "obj" && b.k === "obj") return { k: "obj", members: new Map([...a.members, ...b.members]) }
  return leaf(`${serialize(a)} & ${serialize(b)}`)
}

/** The string literals a `kind` member allows, or none. */
function kindsOf(shape: Shape): readonly string[] {
  if (shape.k !== "obj") return []
  const kind = shape.members.get("kind")?.type
  const parts = kind?.k === "union" ? kind.parts : kind ? [kind] : []
  return parts.flatMap((part) => (part.k === "leaf" && part.text.startsWith('"') ? [part.text] : []))
}

function shapeOfNode(node: ts.TypeNode, src: Source, stack: readonly string[]): Shape {
  if (ts.isParenthesizedTypeNode(node)) return shapeOfNode(node.type, src, stack)
  if (ts.isUnionTypeNode(node)) return union(node.types.map((type) => shapeOfNode(type, src, stack)))
  if (ts.isIntersectionTypeNode(node)) return node.types.map((type) => shapeOfNode(type, src, stack)).reduce(merge)
  if (ts.isTypeLiteralNode(node)) return objectOf(node.members, src, stack)
  if (ts.isArrayTypeNode(node)) return { k: "arr", readonly: false, el: shapeOfNode(node.elementType, src, stack) }
  if (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.ReadonlyKeyword && ts.isArrayTypeNode(node.type)) {
    return { k: "arr", readonly: true, el: shapeOfNode(node.type.elementType, src, stack) }
  }
  if (ts.isLiteralTypeNode(node)) return leaf(ts.isStringLiteral(node.literal) ? JSON.stringify(node.literal.text) : node.literal.getText())
  if (ts.isIndexedAccessTypeNode(node)) {
    let object = node.objectType
    while (ts.isParenthesizedTypeNode(object)) object = object.type
    const list = ts.isTypeQueryNode(object) && ts.isIdentifier(object.exprName) ? src.lists.get(object.exprName.text) : undefined
    if (list) return union(list.map((value) => leaf(JSON.stringify(value))))
  }
  if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) return referenceOf(node, src, stack)
  return leaf(node.getText())
}

function referenceOf(node: ts.TypeReferenceNode, src: Source, stack: readonly string[]): Shape {
  const name = (node.typeName as ts.Identifier).text
  const args = node.typeArguments ?? []
  if (name === "ReadonlyArray" && args[0]) return { k: "arr", readonly: true, el: shapeOfNode(args[0], src, stack) }
  if (name === "Array" && args[0]) return { k: "arr", readonly: false, el: shapeOfNode(args[0], src, stack) }
  if (name === "Extract" && args[0] && args[1]) {
    const wanted = new Set(kindsOf(shapeOfNode(args[1], src, stack)).concat(...partsOf(shapeOfNode(args[1], src, stack)).map(kindsOf)))
    return union(partsOf(shapeOfNode(args[0], src, stack)).filter((part) => kindsOf(part).some((kind) => wanted.has(kind))))
  }
  const decl = src.decls.get(name)
  if (!decl) return leaf(args.length > 0 ? `${name}<${args.map((arg) => serialize(shapeOfNode(arg, src, stack))).join(", ")}>` : name)
  if (stack.includes(name)) return leaf(`@${name}`)
  const inner = [...stack, name]
  if (ts.isTypeAliasDeclaration(decl)) return shapeOfNode(decl.type, src, inner)
  const bases = (decl.heritageClauses ?? []).flatMap((clause) => clause.types.map((base) => shapeOfNode(ts.factory.createTypeReferenceNode(base.expression.getText()), src, inner)))
  return [...bases, objectOf(decl.members, src, inner)].reduce(merge)
}

const partsOf = (shape: Shape): readonly Shape[] => (shape.k === "union" ? shape.parts : [shape])

function objectOf(members: ts.NodeArray<ts.TypeElement>, src: Source, stack: readonly string[]): Shape {
  const out = new Map<string, Member>()
  for (const member of members) {
    if (!ts.isPropertySignature(member) || !member.type) {
      out.set(`<${member.getText()}>`, { optional: false, readonly: true, type: leaf("") })
      continue
    }
    out.set(member.name.getText(), {
      optional: member.questionToken !== undefined,
      readonly: member.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword) === true,
      type: shapeOfNode(member.type, src, stack),
    })
  }
  return { k: "obj", members: out }
}

function serialize(shape: Shape): string {
  switch (shape.k) {
    case "leaf":
      return shape.text
    case "arr":
      return `${shape.readonly ? "readonly " : ""}(${serialize(shape.el)})[]`
    case "union":
      return shape.parts.map(serialize).join(" | ")
    case "obj":
      return `{ ${[...shape.members].sort(([a], [b]) => a.localeCompare(b)).map(([name, m]) => `${m.readonly ? "readonly " : ""}${name}${m.optional ? "?" : ""}: ${serialize(m.type)}`).join("; ")} }`
  }
}

/** A part of a union by its `kind` (`<kind=sentence>`), else by its place. */
const partName = (part: Shape, i: number): string => {
  const kinds = kindsOf(part)
  return kinds.length > 0 ? `<kind=${kinds.join("|").replace(/"/g, "")}>` : `<${i}>`
}

/**
 * One line per member, by its path from the root: its optional and readonly
 * marks and, at a leaf, its type (a union of words with every word it takes).
 */
function linesOf(shape: Shape, path: string, out: string[]): void {
  if (shape.k === "arr") return linesOf(shape.el, `${path}[]${shape.readonly ? "" : "(mutable)"}`, out)
  if (shape.k === "union" && shape.parts.some((part) => part.k !== "leaf")) {
    shape.parts.forEach((part, i) => (part.k === "leaf" ? out.push(`${path} | ${part.text}`) : linesOf(part, `${path}${partName(part, i)}`, out)))
    return
  }
  if (shape.k === "obj") {
    for (const [name, member] of shape.members) {
      const at = `${path}.${name}${member.optional ? "?" : ""}${member.readonly ? "" : " (not readonly)"}`
      if (member.type.k === "leaf" || (member.type.k === "union" && member.type.parts.every((part) => part.k === "leaf"))) out.push(`${at}: ${serialize(member.type)}`)
      else linesOf(member.type, at, out)
    }
    return
  }
  out.push(`${path}: ${serialize(shape)}`)
}

/** The contract's type `root` as one line per member, sorted (see `linesOf`). */
export function contractLines(text: string, root: string): string[] {
  const src = sourceOf(text)
  if (!src.decls.has(root)) throw new Error(`${root} is not declared`)
  const out: string[] = []
  linesOf(referenceOf(ts.factory.createTypeReferenceNode(root), src, []), root, out)
  return out.sort()
}
