/**
 * The caught-error guard's other direction: what a deployment's external
 * wallet said is the run's person's alone, so neither its reason nor its
 * offer's link is written into node data (a save, a publish and a copy hand
 * node data to others) — the link only under a key the save strip takes away
 * (`WALLET_REFUSAL_DATA_KEYS`). Pure on the source it is handed.
 */
import ts from "typescript"
import { WALLET_REFUSAL_DATA_KEYS } from "@nodaro/shared/workflow"
import {
  NODE_DATA_WRITERS,
  REASON_HELPERS,
  boundNames,
  calleeName,
  contains,
  isFunctionLike,
  isReasonLookup,
  lineOf,
  normalized,
  receiverName,
  returnsOf,
  unwrap,
  type LocalFunctions,
} from "./caught-error-ast"

/**
 * What carries the offer's link: the link helpers, and the readers that hand back a refusal whole
 * (its `actionUrl` with it). Kept in node data only under a key the save strip takes away.
 */
export const LINK_HELPERS: ReadonlySet<string> = new Set([
  "walletOfferLink",
  "walletOfferAction",
  "walletRefusalOf",
  "walletRefusalOfEnvelope",
  "walletRefusalOfJobHint",
  "walletRefusalOfStates",
  "walletRefusalCarried",
])

/** The wallet's reason reaching a write into node data. */
export interface ReasonWrite {
  readonly file: string
  readonly line: number
  readonly text: string
}

/** The node-data writers of a file: the store's own, and each local function that hands its arguments to one (`const write = (patch) => updateNodeData(id, patch)`). */
export function nodeWritersOf(fns: LocalFunctions): Set<string> {
  const writers = new Set(NODE_DATA_WRITERS)
  for (const [name, fn] of fns) {
    if (fn.body && contains(fn.body, (n) => ts.isCallExpression(n) && NODE_DATA_WRITERS.has(calleeName(n)))) writers.add(name)
  }
  return writers
}

/** The wallet's reason (a reason helper's output, a function or a local built from it) inside a write into node data. */
export function reasonWrites(source: ts.SourceFile, file: string, nodeWriters: ReadonlySet<string>, fns: LocalFunctions): ReasonWrite[] {
  const reasons = new Set<string>()
  const reasonFns = new Set<string>()
  const links = new Set<string>()
  const named = (n: ts.Node, names: ReadonlySet<string>) =>
    ts.isIdentifier(n) && names.has(n.text) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n)
  const callsReason = (root: ts.Node): boolean =>
    contains(root, (n) => (ts.isCallExpression(n) && (REASON_HELPERS.has(calleeName(n)) || reasonFns.has(calleeName(n)))) || isReasonLookup(n) || named(n, reasons))
  /**
   * The offer's link: a link helper's output (a refusal whole, or its link), a `.actionUrl`, or a
   * local holding one — the local itself, never a member of it read for something else (`refusal.code`).
   */
  const holdsLink = (root: ts.Node): boolean =>
    contains(
      root,
      (n) =>
        (ts.isCallExpression(n) && LINK_HELPERS.has(calleeName(n))) ||
        (ts.isPropertyAccessExpression(n) && n.name.text === "actionUrl") ||
        (named(n, links) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n)),
    )
  const keyOf = (prop: ts.ObjectLiteralElementLike) => prop.name?.getText().replace(/^["']|["']$/g, "")
  /** The link written outside a key the save strip takes away (`walletRefusal` and its kin keep it for the session). */
  const linkOutsideStrippedKeys = (root: ts.Node): boolean => {
    const u = unwrap(root)
    if (u === undefined) return false
    if (ts.isObjectLiteralExpression(u)) {
      return u.properties.some((prop) => {
        if ((ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) && WALLET_REFUSAL_DATA_KEYS.has(keyOf(prop) ?? "")) return false
        if (ts.isPropertyAssignment(prop)) return linkOutsideStrippedKeys(prop.initializer)
        if (ts.isSpreadAssignment(prop)) return linkOutsideStrippedKeys(prop.expression)
        return holdsLink(prop)
      })
    }
    // A branch or a fallback is written; the test of `cond ? a : b` and the left of `cond && x` are not.
    if (ts.isConditionalExpression(u)) return linkOutsideStrippedKeys(u.whenTrue) || linkOutsideStrippedKeys(u.whenFalse)
    if (ts.isBinaryExpression(u) && u.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return linkOutsideStrippedKeys(u.right)
    if (ts.isBinaryExpression(u) && (u.operatorToken.kind === ts.SyntaxKind.BarBarToken || u.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) return linkOutsideStrippedKeys(u.left) || linkOutsideStrippedKeys(u.right)
    return holdsLink(u)
  }
  for (let round = 0; round < 3; round++) {
    for (const [name, fn] of fns) if (returnsOf(fn).some(callsReason)) reasonFns.add(name)
    const visit = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && n.initializer && !isFunctionLike(unwrap(n.initializer))) {
        const names = ts.isIdentifier(n.name) ? [n.name.text] : boundNames(n.name)
        if (callsReason(n.initializer)) for (const name of names) reasons.add(name)
        // `const { actionUrl } = refusal`: the link, by its own name, whatever it is read from.
        if (ts.isObjectBindingPattern(n.name)) {
          for (const el of n.name.elements) if ((el.propertyName ?? el.name).getText() === "actionUrl" && ts.isIdentifier(el.name)) links.add(el.name.text)
        }
        if (holdsLink(n.initializer)) for (const name of names) links.add(name)
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) {
        if (callsReason(n.right)) reasons.add(n.left.text)
        if (holdsLink(n.right)) links.add(n.left.text)
      }
      ts.forEachChild(n, visit)
    }
    visit(source)
  }
  /** A store write's `nodes`: of its object, or of what its updater returns. */
  const nodesOfStoreWrite = (arg: ts.Expression): ts.Node[] => {
    const a = unwrap(arg)
    const objects = a === undefined ? [] : isFunctionLike(a) ? returnsOf(a).map(unwrap) : [a]
    return objects.flatMap((o) => (o !== undefined && ts.isObjectLiteralExpression(o) ? o.properties.filter((p) => p.name?.getText() === "nodes") : []))
  }
  const found: ReasonWrite[] = []
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const name = calleeName(n)
      // `Object.assign(node.data, …)` writes node data in place.
      const assignsData = name === "assign" && receiverName(n) === "Object" && n.arguments[0] !== undefined && ts.isPropertyAccessExpression(unwrap(n.arguments[0])!) && (unwrap(n.arguments[0]) as ts.PropertyAccessExpression).name.text === "data"
      const written = nodeWriters.has(name) ? [...n.arguments] : assignsData ? n.arguments.slice(1) : name === "setState" || name === "set" ? n.arguments.flatMap(nodesOfStoreWrite) : []
      if (written.some(callsReason) || written.some(linkOutsideStrippedKeys)) found.push({ file, line: lineOf(source, n), text: normalized(n).slice(0, 200) })
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return found
}
