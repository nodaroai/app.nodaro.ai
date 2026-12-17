/**
 * The parser pieces the caught-error guard's two rules share
 * (`caught-error-scan.ts` for displays, `caught-error-node-data.ts` for
 * node-data writes): the wallet helpers' names, and small readers of the
 * TypeScript syntax tree. Pure on the nodes they are handed.
 */
import ts from "typescript"

/** What a toast hands the caught error to: the reason and the offer, as options or as arguments. */
export const TOAST_HELPERS: ReadonlySet<string> = new Set(["walletOfferToastOptions", "walletOfferToastArgs"])

/** What an inline error or a store hands it to (or the reply it carried): the refusal, kept beside today's words. */
export const NOTE_HELPERS: ReadonlySet<string> = new Set(["withWalletNote", "walletRefusalOf", "walletRefusalOfEnvelope"])

/** What returns the wallet's reason as words: told beside a screen's words, never in them, never in node data. */
export const REASON_HELPERS: ReadonlySet<string> = new Set([
  "walletReasonOf",
  "walletReasonText",
  "walletReasonOfJob",
  "walletReasonOfRunText",
  "runFailureText",
  "walletOfferToastOptions",
  "walletOfferToastArgs",
])

/** The writes into a canvas node's data (the store's, the merge, a node built whole, a graph edit). */
export const NODE_DATA_WRITERS: ReadonlySet<string> = new Set([
  "updateNodeData",
  "updateNodeWithData",
  "updateNode",
  "updateNodeDataByEntityId",
  "markNodesStatus",
  "patchNodeData",
  "withNodeData",
  "mergeNodeData",
  "createWorkflowNode",
  "setNodes",
  "editGraph",
  "addNode",
  "batchAddNodesAndEdges",
])

/** The table of the reason's words: a lookup in it is the reason, as `walletReasonText` makes it. */
export const REASON_TABLE = "WALLET_DENY_REASON_KEYS"

export const unwrap = (node: ts.Node | undefined): ts.Node | undefined => {
  let n = node
  while (
    n !== undefined &&
    (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isTypeAssertionExpression(n) || ts.isSatisfiesExpression(n))
  ) {
    n = n.expression
  }
  return n
}

export type FnLike = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration

export const isFunctionLike = (n: ts.Node | undefined): n is ts.ArrowFunction | ts.FunctionExpression => n !== undefined && (ts.isArrowFunction(n) || ts.isFunctionExpression(n))

export const isAnyFunction = (n: ts.Node): n is FnLike => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)

export const calleeName = (call: ts.CallExpression | ts.NewExpression): string => {
  const callee = call.expression
  if (ts.isIdentifier(callee)) return callee.text
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text
  return ""
}

export const receiverName = (call: ts.CallExpression): string => {
  const callee = call.expression
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) ? callee.expression.text : ""
}

export const contains = (root: ts.Node, test: (n: ts.Node) => boolean): boolean => {
  let hit = false
  const visit = (n: ts.Node): void => {
    if (hit) return
    if (test(n)) hit = true
    else ts.forEachChild(n, visit)
  }
  visit(root)
  return hit
}

export const normalized = (node: ts.Node): string => node.getText().replace(/\s+/g, " ")

export const lineOf = (source: ts.SourceFile, node: ts.Node): number => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1

export type LocalFunctions = ReadonlyMap<string, ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration>

/** The file's own functions by name: a handler named in `.catch(onFail)` is read as written there. */
export function localFunctions(source: ts.SourceFile): Map<string, ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration> {
  const found = new Map<string, ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration>()
  const visit = (n: ts.Node): void => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) found.set(n.name.text, n)
    else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && isFunctionLike(unwrap(n.initializer))) found.set(n.name.text, unwrap(n.initializer) as ts.ArrowFunction | ts.FunctionExpression)
    ts.forEachChild(n, visit)
  }
  visit(source)
  return found
}

/** What a function returns: its expression body, or each `return` of its block (never a nested function's). */
export function returnsOf(fn: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration): ts.Node[] {
  if (!fn.body) return []
  if (!ts.isBlock(fn.body)) return [fn.body]
  const out: ts.Node[] = []
  const visit = (n: ts.Node): void => {
    if (n !== fn && isAnyFunction(n)) return
    if (ts.isReturnStatement(n) && n.expression) out.push(n.expression)
    ts.forEachChild(n, visit)
  }
  visit(fn.body)
  return out
}

/** The names a binding pattern binds (`const { description, action: a } = …`). */
export function boundNames(pattern: ts.BindingPattern): string[] {
  return pattern.elements.flatMap((el) => (ts.isBindingElement(el) ? (ts.isIdentifier(el.name) ? [el.name.text] : boundNames(el.name)) : []))
}

/** `WALLET_DENY_REASON_KEYS[…]`: the reason's words, looked up directly. */
export const isReasonLookup = (n: ts.Node): boolean => ts.isElementAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === REASON_TABLE
