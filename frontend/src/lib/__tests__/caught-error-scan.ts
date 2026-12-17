/**
 * The parser behind `caught-error-wallet-reason.test.ts`: what one source file
 * shows of a caught error, and whether it tells what a deployment's external
 * wallet said when it declined the call. Pure on the text it is handed; the
 * guard walks the tree and holds the rules.
 *
 * A context is a place a caught error is in hand: a catch clause, a `.catch`
 * or `.then(ok, onFail)` rejection handler (inline, or a function of the file
 * named there, whatever its parameter is called), an `onError` callback, a
 * `toast.promise` error callback, or a function that takes an error
 * (`err: unknown`). Inside one, the error's text is `.message`, `String(err)`,
 * `${err}`, a message helper handed the error (`describeApiError(err)`,
 * `keyOf(err)`), its destructured `message`, or a local or an outer variable
 * built from those (an alias of the error counts as the error, `e2 = err`
 * too).
 *
 * A display is a toast, a state setter, any other call handed that text (not
 * a wallet helper, a node-data write or a call that never shows anything:
 * logging, string and collection methods, translation), an error rebuilt from
 * it (`new RunFailed(keyOf(err))`), or a setter handed the error itself whose
 * state the file renders as `.message`. It is told when it hands the error to
 * a wallet helper: a toast to `walletOfferToastArgs`/`walletOfferToastOptions`
 * (or its catch keeps the note inline, as a modal's must), a setter or any
 * other display to `withWalletNote`/`walletRefusalOf` — in its own arguments,
 * or a setter's through its paired refusal setter (`setErr` ↔
 * `setErrRefusal`).
 */
import ts from "typescript"
import { WALLET_REFUSAL_DATA_KEYS } from "@nodaro/shared/workflow"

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
/** A helper a caught error is handed to for its words (`errorMessageOf(err)`, `describeApiError(err)`, `keyOf(err)`, …). */
const MESSAGE_HELPER = /message|msg|text|describe|reason|errorOf|errOf|humanize|friendly|format|explain|^keyOf$|^wordsOf$/i
/** What returns the wallet's offer link (or its button): kept in node data only under a key the save strip takes away. */
const LINK_HELPERS: ReadonlySet<string> = new Set(["walletOfferLink", "walletOfferAction"])
/** The table of the reason's words: a lookup in it is the reason, as `walletReasonText` makes it. */
const REASON_TABLE = "WALLET_DENY_REASON_KEYS"
/** A failure callback besides `onError`: `onFail`, `onFailure`, `onFailed`, `onReject`, `onRejected`. */
const FAILURE_CALLBACK = /^on(Error|Fail|Failure|Failed|Reject|Rejected)$/
/** A helper that turns a caught value into an Error (`toError(err)`): its result is the same error. */
const ERROR_CONVERTER = /^(to|as|ensure|normalize|coerce)(Api)?Error$/i
/** A parameter that holds an error, in a function that takes one (`(err: unknown) => …`). */
const ERROR_PARAM = /^(e|err|error|cause|caught|ex|exc)$/
const ERROR_PARAM_TYPES = new Set(["unknown", "Error", "any"])
/** Named like a setter, but never a screen's state. */
const NOT_SETTERS: ReadonlySet<string> = new Set([
  "setTimeout",
  "setInterval",
  "setImmediate",
  "setItem",
  "setAttribute",
  "setAttributeNS",
  "setProperty",
  "setHeader",
  "setRequestHeader",
  "setPointerCapture",
  "setSelectionRange",
  "setData",
  "setDragImage",
])
/** Calls that never show what they are handed: logging and telemetry, text built for a display, string, collection and promise plumbing. */
const NOT_DISPLAY_CALLS: ReadonlySet<string> = new Set([
  "t", "tx", "translate", "interpolate", "interpolateNodes", "String", "Number", "Boolean", "parseInt", "parseFloat",
  "test", "match", "matchAll", "includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "split", "replace", "replaceAll",
  "search", "localeCompare", "trim", "slice", "substring", "toLowerCase", "toUpperCase", "concat", "padStart", "padEnd",
  "push", "unshift", "has", "get", "add", "delete", "set", "map", "filter", "find", "some", "every", "join", "assign",
  "reject", "resolve", "abort", "warn", "error", "info", "debug", "log", "trace",
  "captureException", "captureMessage", "reportError", "trackEvent", "track", "logEvent", "encodeURIComponent", "decodeURIComponent",
])
const NOT_DISPLAY_RECEIVER = /^(console|logger|log|Sentry|posthog|JSON|Object|Array|Math|Promise|Number|String|Reflect|URL|Date|performance|localStorage|sessionStorage)$/
/** The elements that hold a modal's content: while one is open, a toast's button is not reachable. */
const MODAL_CONTENT = new Set(["DialogContent", "AlertDialogContent", "SheetContent", "DrawerContent"])

export type SiteKind = "toast" | "setter" | "call" | "wrap"

export interface Site {
  readonly file: string
  readonly line: number
  readonly context: string
  readonly kind: SiteKind
  /** The error reaches a wallet helper beside this display. */
  readonly told: boolean
  /** The wallet's reason stands in this display's own words (a setter's state, a call's, a toast's title). */
  readonly replaces: boolean
  /** The display's whole text, whitespace collapsed: what an exemption names. */
  readonly fullText: string
  readonly text: string
}

/** A toast whose own description the offer replaces: spread over it without it, or a description or action set after the spread. */
export interface DroppedDescription {
  readonly file: string
  readonly line: number
  readonly how: "spread-over" | "set-after"
}

/** The wallet's reason reaching a write into node data. */
export interface ReasonWrite {
  readonly file: string
  readonly line: number
  readonly text: string
}

/** A noted state whose note never reaches a screen, or a note handed to a write that is not its own. */
export interface NoteBindingIssue {
  readonly file: string
  readonly line: number
  readonly problem: "not-its-setter" | "never-read"
  readonly text: string
}

/** What the modal rule reads: whether the file draws a modal's content, its toasts that carry the offer, and what it draws inside a modal. */
export interface ModalFacts {
  readonly rendersModal: boolean
  readonly offerToasts: number
  /** Components drawn inside a modal's content, by the module they are imported from. */
  readonly modalChildren: readonly { readonly tag: string; readonly from: string }[]
  /** The file tells a wallet's refusal inline (a noted state, or a note it draws): it has a call a wallet can decline. */
  readonly keepsNotes: boolean
}

export interface FileScan {
  readonly sites: readonly Site[]
  readonly dropped: readonly DroppedDescription[]
  readonly reasonWrites: readonly ReasonWrite[]
  readonly noteIssues: readonly NoteBindingIssue[]
  readonly modal: ModalFacts
  readonly raisesToasts: boolean
}

const unwrap = (node: ts.Node | undefined): ts.Node | undefined => {
  let n = node
  while (
    n !== undefined &&
    (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isTypeAssertionExpression(n) || ts.isSatisfiesExpression(n))
  ) {
    n = n.expression
  }
  return n
}

type FnLike = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration
const isFunctionLike = (n: ts.Node | undefined): n is ts.ArrowFunction | ts.FunctionExpression => n !== undefined && (ts.isArrowFunction(n) || ts.isFunctionExpression(n))
const isAnyFunction = (n: ts.Node): n is FnLike => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)

const calleeName = (call: ts.CallExpression | ts.NewExpression): string => {
  const callee = call.expression
  if (ts.isIdentifier(callee)) return callee.text
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text
  return ""
}
const receiverName = (call: ts.CallExpression): string => {
  const callee = call.expression
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) ? callee.expression.text : ""
}

/** `toast(…)`, `toast.error(…)` and any wrapper named like one (`guardedToast.error(…)`), as the copy guard reads them. */
export function isToastCall(call: ts.CallExpression): boolean {
  const callee = call.expression
  const receiver = ts.isIdentifier(callee) ? callee.text : receiverName(call)
  return /toast$/i.test(receiver) && calleeName(call) !== "promise"
}

/** A React state setter (`setError(…)`), a store's own `set({ … })` or `setState(…)`, or one a store exposes — never `setTimeout`, `setItem` or a map's `.set`. */
export function isSetterCall(call: ts.CallExpression): boolean {
  const name = calleeName(call)
  if (NOT_SETTERS.has(name)) return false
  if (name === "set") return ts.isIdentifier(call.expression)
  return /^set[A-Z]/.test(name)
}

const contains = (root: ts.Node, test: (n: ts.Node) => boolean): boolean => {
  let hit = false
  const visit = (n: ts.Node): void => {
    if (hit) return
    if (test(n)) hit = true
    else ts.forEachChild(n, visit)
  }
  visit(root)
  return hit
}
const normalized = (node: ts.Node): string => node.getText().replace(/\s+/g, " ")
const lineOf = (source: ts.SourceFile, node: ts.Node): number => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1

interface Context {
  readonly kind: string
  readonly body: ts.Node
  /** Names bound to the caught error itself. */
  readonly errors: readonly string[]
  /** Names bound to its text (`catch ({ message })`, an outer variable a catch filled). */
  readonly texts: readonly string[]
  /** For a catch's outer variables: the statements that follow its try, block by block up to its function, read instead of `body`. */
  readonly after?: readonly ts.Node[]
  /** The expression a `toast.promise` error callback shows. */
  readonly shown?: ts.Node
  /** Settled results whose `.reason` is the caught error (`if (r.status === "rejected") …`). */
  readonly rejected?: readonly string[]
}

function namesOf(param: ts.ParameterDeclaration | ts.VariableDeclaration | undefined): { errors: string[]; texts: string[] } {
  if (param === undefined) return { errors: [], texts: [] }
  const name = param.name
  if (ts.isIdentifier(name)) return { errors: [name.text], texts: [] }
  if (ts.isObjectBindingPattern(name)) return { errors: [], texts: messageBindings(name) }
  return { errors: [], texts: [] }
}

/** The names a `{ message }` / `{ message: m }` pattern binds the text to. */
function messageBindings(pattern: ts.ObjectBindingPattern): string[] {
  return pattern.elements.flatMap((el) => {
    const prop = el.propertyName ? el.propertyName.getText() : el.name.getText()
    return prop === "message" && ts.isIdentifier(el.name) ? [el.name.text] : []
  })
}

/** A parameter that holds an error: named like one, and typed as one or as anything. */
function isErrorParam(param: ts.ParameterDeclaration): boolean {
  if (!ts.isIdentifier(param.name) || !ERROR_PARAM.test(param.name.text) || param.type === undefined) return false
  const types = ts.isUnionTypeNode(param.type) ? param.type.types : [param.type]
  return types.some((t) => ERROR_PARAM_TYPES.has(t.getText()))
}

type LocalFunctions = ReadonlyMap<string, ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration>

/** The file's own functions by name: a handler named in `.catch(onFail)` is read as written there. */
function localFunctions(source: ts.SourceFile): Map<string, ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration> {
  const found = new Map<string, ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration>()
  const visit = (n: ts.Node): void => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) found.set(n.name.text, n)
    else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && isFunctionLike(unwrap(n.initializer))) found.set(n.name.text, unwrap(n.initializer) as ts.ArrowFunction | ts.FunctionExpression)
    ts.forEachChild(n, visit)
  }
  visit(source)
  return found
}

/** Where a catch's body sits: the function around it, else the file. */
function enclosingBody(node: ts.Node, source: ts.SourceFile): ts.Node {
  for (let n: ts.Node | undefined = node.parent; n !== undefined; n = n.parent) {
    if (isAnyFunction(n) && n.body) return n.body
  }
  return source
}

/** The statements after `statement`, in its block and each block around it, up to its function. */
function statementsAfter(statement: ts.Node): ts.Node[] {
  const out: ts.Node[] = []
  for (let n: ts.Node = statement; n.parent !== undefined && !isAnyFunction(n); n = n.parent) {
    const parent = n.parent
    const list = ts.isBlock(parent) || ts.isSourceFile(parent) || ts.isCaseClause(parent) || ts.isDefaultClause(parent) ? parent.statements : undefined
    const at = list === undefined ? -1 : list.indexOf(n as ts.Statement)
    if (list !== undefined && at >= 0) out.push(...list.slice(at + 1))
  }
  return out
}

/** Names declared inside `root` (its own locals, its functions' parameters). */
function declaredIn(root: ts.Node): Set<string> {
  const names = new Set<string>()
  const visit = (n: ts.Node): void => {
    if ((ts.isVariableDeclaration(n) || ts.isParameter(n)) && ts.isIdentifier(n.name)) names.add(n.name.text)
    ts.forEachChild(n, visit)
  }
  visit(root)
  return names
}

/** Every place a caught error is in hand. */
function contextsOf(source: ts.SourceFile, fns: LocalFunctions): Context[] {
  const found: Context[] = []
  const add = (kind: string, body: ts.Node | undefined, names: { errors: string[]; texts: string[] }, extra: Partial<Context> = {}) => {
    // A rejection or onError callback that also types its error is read once, as the callback.
    if (kind === "error-param" && found.some((c) => c.body === body)) return
    if (body !== undefined && (names.errors.length > 0 || names.texts.length > 0 || (extra.rejected?.length ?? 0) > 0)) found.push({ kind, body, ...names, ...extra })
  }
  /** A handler as written there, or the file's function it names, with its first parameter as the error. */
  const handler = (kind: string, node: ts.Node | undefined) => {
    const h = unwrap(node)
    const fn = h !== undefined && ts.isIdentifier(h) ? fns.get(h.text) : isFunctionLike(h) ? h : undefined
    if (fn?.body) add(kind, fn.body, namesOf(fn.parameters[0]))
  }
  const visit = (node: ts.Node): void => {
    if (ts.isCatchClause(node) && node.variableDeclaration) {
      const names = namesOf(node.variableDeclaration)
      add("catch", node.block, names)
      afterCatch(node, names)
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text
      if (method === "catch") handler(".catch", node.arguments[0])
      else if (method === "then" && node.arguments.length > 1) handler(".then", node.arguments[1])
      else if (method === "promise" && /toast$/i.test(receiverName(node))) toastPromise(node)
    } else if (ts.isIfStatement(node) && rejectedTest(node.expression) !== undefined) {
      add("settled", node.thenStatement, { errors: [], texts: [] }, { rejected: [rejectedTest(node.expression)!] })
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && rejectedTest(node.left) !== undefined) {
      add("settled", node.right, { errors: [], texts: [] }, { rejected: [rejectedTest(node.left)!] })
    } else if (ts.isPropertyAssignment(node) && FAILURE_CALLBACK.test(node.name.getText())) {
      handler("onError", node.initializer)
    } else if (ts.isMethodDeclaration(node) && FAILURE_CALLBACK.test(node.name.getText())) {
      add("onError", node.body, namesOf(node.parameters[0]))
    } else if (ts.isJsxAttribute(node) && FAILURE_CALLBACK.test(node.name.getText()) && node.initializer && ts.isJsxExpression(node.initializer)) {
      handler("onError", node.initializer.expression)
    }
    if (isAnyFunction(node) && node.body) {
      const errorParams = node.parameters.filter(isErrorParam)
      if (errorParams.length > 0) add("error-param", node.body, { errors: errorParams.map((p) => (p.name as ts.Identifier).text), texts: [] })
    }
    ts.forEachChild(node, visit)
  }
  /** `toast.promise(p, { error: (e) => … })`: its error callback's result is the toast. */
  const toastPromise = (call: ts.CallExpression) => {
    const options = unwrap(call.arguments[1])
    if (options === undefined || !ts.isObjectLiteralExpression(options)) return
    for (const p of options.properties) {
      if (!ts.isPropertyAssignment(p) || p.name.getText() !== "error") continue
      const fn = unwrap(p.initializer)
      if (!isFunctionLike(fn)) continue
      add("toast.promise", fn.body, namesOf(fn.parameters[0]), { shown: fn.body })
    }
  }
  /** The error, or its text, a catch leaves in a variable declared outside it, shown after the catch. */
  const afterCatch = (clause: ts.CatchClause, names: { errors: string[]; texts: string[] }) => {
    const inside = declaredIn(clause.block)
    const errors = new Set(names.errors)
    const texts = new Set(names.texts)
    // The catch's own locals first: `const message = err.message; failure = message`.
    for (let round = 0; round < 2; round++) {
      const local = (n: ts.Node): void => {
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
          if (isNameIn(n.initializer, errors)) errors.add(n.name.text)
          else if (contains(n.initializer, (m) => showsTextOf(m, errors, texts))) texts.add(n.name.text)
        }
        ts.forEachChild(n, local)
      }
      local(clause.block)
    }
    const outerErrors: string[] = []
    const outerTexts: string[] = []
    const visit = (n: ts.Node): void => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && !inside.has(n.left.text)) {
        const right = unwrap(n.right)
        if (right !== undefined && ts.isIdentifier(right) && errors.has(right.text)) outerErrors.push(n.left.text)
        else if (contains(n.right, (m) => showsTextOf(m, errors, texts))) outerTexts.push(n.left.text)
      }
      ts.forEachChild(n, visit)
    }
    visit(clause.block)
    if (outerErrors.length > 0 || outerTexts.length > 0) {
      const tried = clause.parent
      found.push({ kind: "after-catch", body: clause, errors: outerErrors, texts: outerTexts, after: [...(tried.finallyBlock ? [tried.finallyBlock] : []), ...statementsAfter(tried)] })
    }
  }
  visit(source)
  return found
}

/** `r.status === "rejected"` (either way round): the settled result `r`, whose `.reason` is then a caught error. */
function rejectedTest(n: ts.Node): string | undefined {
  const u = unwrap(n)
  if (u === undefined || !ts.isBinaryExpression(u) || (u.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken && u.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsToken)) return undefined
  const sides: readonly [ts.Expression, ts.Expression][] = [[u.left, u.right], [u.right, u.left]]
  for (const [a, b] of sides) {
    if (ts.isPropertyAccessExpression(a) && a.name.text === "status" && ts.isIdentifier(a.expression) && ts.isStringLiteral(b) && b.text === "rejected") return a.expression.text
  }
  return undefined
}

const isNameIn = (n: ts.Node | undefined, names: ReadonlySet<string>): boolean => {
  const u = unwrap(n)
  return u !== undefined && ts.isIdentifier(u) && names.has(u.text)
}
const isReference = (n: ts.Node, names: ReadonlySet<string>): boolean =>
  ts.isIdentifier(n) &&
  names.has(n.text) &&
  !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) &&
  !(ts.isPropertyAssignment(n.parent) && n.parent.name === n) &&
  !(ts.isVariableDeclaration(n.parent) && n.parent.name === n)

/** The caught error: a name bound to it, or a settled result's `.reason` where the result was found rejected. */
function errorTest(errors: ReadonlySet<string>, rejected: ReadonlySet<string>): (m: ts.Node | undefined) => boolean {
  return (m) => {
    const u = unwrap(m)
    if (u === undefined) return false
    if (ts.isIdentifier(u)) return errors.has(u.text)
    return ts.isPropertyAccessExpression(u) && u.name.text === "reason" && ts.isIdentifier(u.expression) && rejected.has(u.expression.text)
  }
}

/** Whether `n` shows the error's text: its message, its string, a message helper handed it, or a name holding its text. */
function showsTextOf(n: ts.Node, errors: ReadonlySet<string>, texts: ReadonlySet<string>, rejected: ReadonlySet<string> = new Set()): boolean {
  const isError = errorTest(errors, rejected)
  if (ts.isPropertyAccessExpression(n) && n.name.text === "message" && isError(n.expression)) return true
  if (ts.isElementAccessExpression(n) && isError(n.expression) && n.argumentExpression.getText().includes("message")) return true
  if (ts.isCallExpression(n)) {
    const name = calleeName(n)
    if (name === "String" && n.arguments.some(isError)) return true
    if (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "toString" && isError(n.expression.expression)) return true
    if (!TOAST_HELPERS.has(name) && !NOTE_HELPERS.has(name) && !REASON_HELPERS.has(name) && MESSAGE_HELPER.test(name) && n.arguments.some(isError)) return true
  }
  if (ts.isTemplateSpan(n) && isError(n.expression)) return true
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken && (isError(n.left) || isError(n.right))) return true
  return isReference(n, texts)
}

/** Whether a call's result is thrown away: a statement of its own (awaited, voided, an arrow's whole body, after `&&` / `||`). */
function discarded(call: ts.Node): boolean {
  let n: ts.Node = call
  for (;;) {
    const p = n.parent
    if (p === undefined) return false
    if (ts.isParenthesizedExpression(p) || ts.isAwaitExpression(p) || ts.isVoidExpression(p)) n = p
    else if (ts.isBinaryExpression(p) && p.right === n && (p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || p.operatorToken.kind === ts.SyntaxKind.BarBarToken)) n = p
    else return ts.isExpressionStatement(p) || (ts.isArrowFunction(p) && p.body === n)
  }
}

/** The setter names a display setter pairs with, as its refusal's own state: `setErr` ↔ `setErrRefusal`, `setActionError` ↔ `setActionRefusal`. */
function refusalSettersOf(setter: string): string[] {
  const stem = setter.slice(3)
  const base = stem.replace(/(Error|Err|Msg|Message|Text|Note|Problem)$/, "")
  return [...new Set([stem, base].filter(Boolean))].flatMap((s) => [`set${s}Refusal`, `set${s}WalletRefusal`])
}

/** The displays in one context: each toast, setter, call or rebuilt error that shows the caught error's text. */
function sitesIn(
  context: Context,
  source: ts.SourceFile,
  file: string,
  rawErrorSetters: Map<string, ts.CallExpression[]>,
  nodeWriters: ReadonlySet<string>,
  displayFns: ReadonlyMap<string, DisplayFunction>,
): Site[] {
  const errors = new Set(context.errors)
  const texts = new Set(context.texts)
  const rejected = new Set(context.rejected ?? [])
  const carriers = new Set<string>()
  const reasons = new Set<string>()
  const isError = errorTest(errors, rejected)
  const isErrorOrItsText = (a: ts.Node): boolean => {
    const u = unwrap(a)
    return isError(u) || (u !== undefined && isReference(u, texts))
  }
  const handsError = (helpers: ReadonlySet<string>) => (n: ts.Node): boolean =>
    (ts.isCallExpression(n) && helpers.has(calleeName(n)) && n.arguments.some(isErrorOrItsText)) || isReference(n, carriers)
  const callsReason = (n: ts.Node): boolean =>
    (ts.isCallExpression(n) && REASON_HELPERS.has(calleeName(n)) && !TOAST_HELPERS.has(calleeName(n))) || isReasonLookup(n) || isReference(n, reasons)
  const showsText = (n: ts.Node): boolean => showsTextOf(n, errors, texts, rejected)
  /** An alias of the error: the error itself, a branch, `err ?? fallback`, or an Error made of it (`toError(err)`). */
  const aliasesError = (init: ts.Node | undefined): boolean => {
    const u = unwrap(init)
    if (u === undefined) return false
    if (isError(u)) return true
    if (ts.isConditionalExpression(u)) return isError(u.whenTrue) || isError(u.whenFalse)
    if (ts.isBinaryExpression(u) && (u.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || u.operatorToken.kind === ts.SyntaxKind.BarBarToken)) return isError(u.left) || isError(u.right)
    return ts.isCallExpression(u) && ERROR_CONVERTER.test(calleeName(u)) && u.arguments.some((a) => isError(a))
  }
  const roots = context.after ?? [context.body]
  // Locals: an alias of the error, its text, what a wallet helper made of it, the reason's words.
  for (let round = 0; round < 3; round++) {
    const visit = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && n.initializer) {
        const init = unwrap(n.initializer)
        if (ts.isObjectBindingPattern(n.name)) {
          // `const { message } = err as Error`; `const { description } = walletOfferToastOptions(err)` is the reason.
          if (isError(init)) for (const t of messageBindings(n.name)) texts.add(t)
          if (contains(n.initializer, (m) => ts.isCallExpression(m) && REASON_HELPERS.has(calleeName(m)))) for (const name of boundNames(n.name)) reasons.add(name)
        } else if (ts.isIdentifier(n.name)) {
          if (aliasesError(init)) errors.add(n.name.text)
          else if (contains(n.initializer, handsError(TOAST_HELPERS)) || contains(n.initializer, handsError(NOTE_HELPERS))) carriers.add(n.name.text)
          else if (contains(n.initializer, showsText)) texts.add(n.name.text)
          if (contains(n.initializer, callsReason)) reasons.add(n.name.text)
        }
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) {
        // `e2 = err`, `msg = err.message`, `msg = walletReasonOf(err) ?? msg`
        if (aliasesError(n.right)) errors.add(n.left.text)
        else if (contains(n.right, showsText)) texts.add(n.left.text)
        if (contains(n.right, callsReason)) reasons.add(n.left.text)
      }
      ts.forEachChild(n, visit)
    }
    roots.forEach(visit)
  }
  // The setters this context hands the error's refusal to (`setErrRefusal(walletRefusalOf(e))`).
  const refusalSetters = new Set<string>()
  const collect = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && isSetterCall(n) && n.arguments.some((a) => contains(a, handsError(NOTE_HELPERS)))) refusalSetters.add(calleeName(n))
    ts.forEachChild(n, collect)
  }
  roots.forEach(collect)
  // A catch that keeps the error's note inline tells it there: its toasts need no offer of their own.
  const notedInline = roots.some((root) => contains(root, (n) => ts.isCallExpression(n) && isSetterCall(n) && n.arguments.some((a) => contains(a, handsError(NOTE_HELPERS)))))

  const sites: Site[] = []
  const push = (n: ts.Node, kind: SiteKind, told: boolean, replaces: boolean) => {
    const fullText = normalized(n)
    sites.push({ file, line: lineOf(source, n), context: context.kind, kind, told, replaces, fullText, text: fullText.slice(0, 200) })
  }
  if (context.shown !== undefined) {
    // A toast.promise error callback: what it returns is the toast.
    if (contains(context.shown, showsText) || contains(context.shown, callsReason)) push(context.shown.parent, "toast", contains(context.shown, handsError(TOAST_HELPERS)), false)
    return sites
  }
  const visit = (n: ts.Node, within: boolean): void => {
    if (ts.isCallExpression(n)) {
      const name = calleeName(n)
      const shows = n.arguments.some((a) => contains(a, showsText) || contains(a, callsReason))
      if (isToastCall(n)) {
        if (shows) {
          const told = n.arguments.some((a) => contains(a, handsError(TOAST_HELPERS))) || notedInline
          push(n, "toast", told, n.arguments[0] !== undefined && contains(n.arguments[0], callsReason))
        }
        n.arguments.forEach((a) => visit(a, true))
        return
      }
      if (isSetterCall(n)) {
        if (n.arguments.length === 1 && isError(n.arguments[0])) {
          // The error itself kept in state: a display only where the file renders its `.message`.
          rawErrorSetters.set(name, [...(rawErrorSetters.get(name) ?? []), n])
        } else if (shows) {
          const told = n.arguments.some((a) => contains(a, handsError(NOTE_HELPERS))) || refusalSettersOf(name).some((r) => refusalSetters.has(r))
          push(n, "setter", told, n.arguments.some((a) => contains(a, callsReason)))
        }
        n.arguments.forEach((a) => visit(a, true))
        return
      }
      const helper = TOAST_HELPERS.has(name) || NOTE_HELPERS.has(name) || REASON_HELPERS.has(name)
      if (nodeWriters.has(name) || helper) {
        // A node-data write keeps today's words (the other rule holds it); a helper is the telling itself.
        n.arguments.forEach((a) => visit(a, true))
        return
      }
      // A message helper handed the error itself builds words for a display; handed words, it may show them.
      const builder = MESSAGE_HELPER.test(name) && n.arguments.some((a) => isError(a))
      const plumbing = NOT_DISPLAY_CALLS.has(name) || NOT_SETTERS.has(name) || NOT_DISPLAY_RECEIVER.test(receiverName(n)) || builder
      // A call handed the error itself is that function's to tell (it is a context of its own when it takes one).
      const delegates = n.arguments.some((a) => isError(a))
      // A call is a display when its result is thrown away, or when it is one of the file's functions that shows what it is handed there.
      const fnInfo = ts.isIdentifier(n.expression) ? displayFns.get(name) : undefined
      const showsThere = fnInfo !== undefined && n.arguments.some((a, i) => fnInfo.shown.has(i) && (contains(a, showsText) || contains(a, callsReason)))
      // The error handed to the parameter that function gives a wallet helper tells it there.
      const toldThere = fnInfo !== undefined && n.arguments.some((a, i) => fnInfo.tells.has(i) && isErrorOrItsText(a))
      if (!within && !plumbing && name !== "" && shows && (showsThere || (!delegates && discarded(n)))) {
        push(n, "call", toldThere || n.arguments.some((a) => contains(a, handsError(NOTE_HELPERS)) || contains(a, handsError(TOAST_HELPERS))), n.arguments.some((a) => contains(a, callsReason)))
        n.arguments.forEach((a) => visit(a, true))
        return
      }
    } else if (ts.isNewExpression(n) && (n.arguments ?? []).some((a) => contains(a, showsText)) && !keepsErrorBeside(n, errors)) {
      // An error rebuilt from the caught one's words keeps its refusal only when handed it.
      const assign = n.parent && ts.isCallExpression(n.parent) && calleeName(n.parent) === "assign" ? n.parent : undefined
      const args = [...(n.arguments ?? []), ...(assign ? assign.arguments : [])]
      if (!within) push(n, "wrap", args.some((a) => contains(a, handsError(NOTE_HELPERS))), false)
      ;(n.arguments ?? []).forEach((a) => visit(a, true))
      return
    }
    ts.forEachChild(n, (c) => visit(c, within))
  }
  roots.forEach((root) => visit(root, false))
  return sites
}

/**
 * `err instanceof Error ? err : new Error(msg)`: the rebuilt error stands only for a thrown value
 * that is no Error, which carries no refusal. Any other test (`instanceof RunFailed`) rebuilds a
 * declined call too, so it is no exception.
 */
function keepsErrorBeside(rebuilt: ts.Node, errors: ReadonlySet<string>): boolean {
  let n: ts.Node = rebuilt
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent
  const p = n.parent
  if (!ts.isConditionalExpression(p) || p.whenFalse !== n || !isNameIn(p.whenTrue, errors)) return false
  const test = unwrap(p.condition)
  return test !== undefined && ts.isBinaryExpression(test) && test.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && isNameIn(test.left, errors) && test.right.getText() === "Error"
}

/** A toast's options that spread the offer over a description of their own, or set one after it. */
function droppedDescriptions(source: ts.SourceFile, file: string): DroppedDescription[] {
  const found: DroppedDescription[] = []
  const isOfferSpread = (p: ts.ObjectLiteralElementLike): p is ts.SpreadAssignment =>
    ts.isSpreadAssignment(p) && ts.isCallExpression(p.expression) && calleeName(p.expression) === "walletOfferToastOptions"
  const named = (p: ts.ObjectLiteralElementLike, names: readonly string[]) =>
    (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && ts.isIdentifier(p.name) && names.includes(p.name.text)
  const visit = (n: ts.Node): void => {
    if (ts.isObjectLiteralExpression(n)) {
      const props = n.properties
      const offerAt = props.findIndex(isOfferSpread)
      if (offerAt >= 0) {
        const offer = props[offerAt] as ts.SpreadAssignment
        const ownBefore = props.slice(0, offerAt).some((p) => named(p, ["description"]))
        if (ownBefore && (offer.expression as ts.CallExpression).arguments.length < 2) found.push({ file, line: lineOf(source, offer), how: "spread-over" })
        const after = props.slice(offerAt + 1).find((p) => named(p, ["description", "action"]))
        if (after !== undefined) found.push({ file, line: lineOf(source, after), how: "set-after" })
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return found
}

/** What a function returns: its expression body, or each `return` of its block (never a nested function's). */
function returnsOf(fn: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration): ts.Node[] {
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

/** A file's function that shows some of its parameters (`shown`), and hands some to a wallet helper (`tells`), by place. */
interface DisplayFunction {
  readonly shown: ReadonlySet<number>
  readonly tells: ReadonlySet<number>
}

/** The file's functions that show a parameter in a toast or a setter (`const fail = (message, caught) => { toast.error(message, ...walletOfferToastArgs(caught)) }`). */
function displayFunctionsOf(fns: LocalFunctions): Map<string, DisplayFunction> {
  const found = new Map<string, DisplayFunction>()
  const helpers = new Set([...TOAST_HELPERS, ...NOTE_HELPERS])
  for (const [name, fn] of fns) {
    if (!fn.body) continue
    const shown = new Set<number>()
    const tells = new Set<number>()
    fn.parameters.forEach((param, i) => {
      if (!ts.isIdentifier(param.name)) return
      const names = new Set([param.name.text])
      const refers = (a: ts.Node) => contains(a, (m) => isReference(m, names))
      if (contains(fn.body!, (n) => ts.isCallExpression(n) && (isToastCall(n) || isSetterCall(n)) && n.arguments.some(refers))) shown.add(i)
      if (contains(fn.body!, (n) => ts.isCallExpression(n) && helpers.has(calleeName(n)) && n.arguments.some(refers))) tells.add(i)
    })
    if (shown.size > 0) found.set(name, { shown, tells })
  }
  return found
}

/** The names a binding pattern binds (`const { description, action: a } = …`). */
function boundNames(pattern: ts.BindingPattern): string[] {
  return pattern.elements.flatMap((el) => (ts.isBindingElement(el) ? (ts.isIdentifier(el.name) ? [el.name.text] : boundNames(el.name)) : []))
}

/** `WALLET_DENY_REASON_KEYS[…]`: the reason's words, looked up directly. */
const isReasonLookup = (n: ts.Node): boolean => ts.isElementAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === REASON_TABLE

/** The node-data writers of a file: the store's own, and each local function that hands its arguments to one (`const write = (patch) => updateNodeData(id, patch)`). */
function nodeWritersOf(fns: LocalFunctions): Set<string> {
  const writers = new Set(NODE_DATA_WRITERS)
  for (const [name, fn] of fns) {
    if (fn.body && contains(fn.body, (n) => ts.isCallExpression(n) && NODE_DATA_WRITERS.has(calleeName(n)))) writers.add(name)
  }
  return writers
}

/** The wallet's reason (a reason helper's output, a function or a local built from it) inside a write into node data. */
function reasonWrites(source: ts.SourceFile, file: string, nodeWriters: ReadonlySet<string>, fns: LocalFunctions): ReasonWrite[] {
  const reasons = new Set<string>()
  const reasonFns = new Set<string>()
  const links = new Set<string>()
  const named = (n: ts.Node, names: ReadonlySet<string>) =>
    ts.isIdentifier(n) && names.has(n.text) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n)
  const callsReason = (root: ts.Node): boolean =>
    contains(root, (n) => (ts.isCallExpression(n) && (REASON_HELPERS.has(calleeName(n)) || reasonFns.has(calleeName(n)))) || isReasonLookup(n) || named(n, reasons))
  /** The offer's link: a link helper's output, a refusal's `.actionUrl`, or a local built from them. */
  const holdsLink = (root: ts.Node): boolean =>
    contains(root, (n) => (ts.isCallExpression(n) && LINK_HELPERS.has(calleeName(n))) || (ts.isPropertyAccessExpression(n) && n.name.text === "actionUrl") || named(n, links))
  /** Written outside a key the save strip takes away (`walletRefusal` and its kin keep the link for the session). */
  const linkOutsideStrippedKeys = (root: ts.Node): boolean => {
    const u = unwrap(root)
    if (u !== undefined && ts.isObjectLiteralExpression(u)) {
      return u.properties.some((prop) => {
        if (ts.isPropertyAssignment(prop) && WALLET_REFUSAL_DATA_KEYS.has(prop.name.getText().replace(/^["']|["']$/g, ""))) return false
        return linkOutsideStrippedKeys(ts.isPropertyAssignment(prop) ? prop.initializer : prop)
      })
    }
    return u !== undefined && holdsLink(u)
  }
  for (let round = 0; round < 3; round++) {
    for (const [name, fn] of fns) if (returnsOf(fn).some(callsReason)) reasonFns.add(name)
    const visit = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && n.initializer && !isFunctionLike(unwrap(n.initializer))) {
        const names = ts.isIdentifier(n.name) ? [n.name.text] : boundNames(n.name)
        if (callsReason(n.initializer)) for (const name of names) reasons.add(name)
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

/** Each noted state's note handed to its own setter, and read where the screen tells it (a JSX attribute, or a hook's returned field). */
function noteBindings(source: ts.SourceFile, file: string): NoteBindingIssue[] {
  const issues: NoteBindingIssue[] = []
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isArrayBindingPattern(n.name) && n.initializer && ts.isCallExpression(unwrap(n.initializer)!) && calleeName(unwrap(n.initializer) as ts.CallExpression) === "useWalletNotedState") {
      const [, setterEl, toolsEl] = n.name.elements
      const setter = setterEl && ts.isBindingElement(setterEl) && ts.isIdentifier(setterEl.name) ? setterEl.name.text : undefined
      const tools = toolsEl && ts.isBindingElement(toolsEl) && ts.isObjectBindingPattern(toolsEl.name) ? toolsEl.name : undefined
      const local = (prop: string) =>
        tools?.elements.find((el) => (el.propertyName ?? el.name).getText() === prop && ts.isIdentifier(el.name))?.name.getText()
      const noter = local("withWalletNote")
      const reader = local("walletRefusalFor")
      const scope = enclosingBody(n, source)
      const callsOf = (name: string | undefined) => {
        const out: ts.CallExpression[] = []
        if (name === undefined) return out
        const find = (m: ts.Node): void => {
          if (ts.isCallExpression(m) && ts.isIdentifier(m.expression) && m.expression.text === name) out.push(m)
          ts.forEachChild(m, find)
        }
        find(scope)
        return out
      }
      for (const call of callsOf(noter)) {
        let p: ts.Node = call.parent
        while (ts.isParenthesizedExpression(p) || ts.isAsExpression(p)) p = p.parent
        const own = ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === setter && p.arguments.some((a) => unwrap(a) === call)
        if (!own) issues.push({ file, line: lineOf(source, call), problem: "not-its-setter", text: normalized(call).slice(0, 160) })
      }
      const read = callsOf(reader).some((call) => {
        let p: ts.Node = call.parent
        while (ts.isParenthesizedExpression(p)) p = p.parent
        return (ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent)) || ts.isPropertyAssignment(p)
      })
      if (!read) issues.push({ file, line: lineOf(source, n), problem: "never-read", text: normalized(n).slice(0, 160) })
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return issues
}

/** What the modal rule reads of a file. */
function modalFacts(source: ts.SourceFile): ModalFacts {
  const imports = new Map<string, string>()
  for (const st of source.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !st.importClause || st.importClause.isTypeOnly) continue
    const from = st.moduleSpecifier.text
    if (st.importClause.name) imports.set(st.importClause.name.text, from)
    const named = st.importClause.namedBindings
    if (named && ts.isNamedImports(named)) for (const el of named.elements) imports.set(el.name.text, from)
  }
  let rendersModal = false
  let offerToasts = 0
  const children: { tag: string; from: string }[] = []
  const tagOf = (n: ts.JsxOpeningElement | ts.JsxSelfClosingElement) => n.tagName.getText()
  const visit = (n: ts.Node, inModal: boolean): void => {
    let inside = inModal
    if (ts.isJsxElement(n) && MODAL_CONTENT.has(tagOf(n.openingElement))) {
      rendersModal = true
      inside = true
    }
    if (inModal && (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n))) {
      const tag = tagOf(n)
      const from = imports.get(tag)
      if (/^[A-Z]/.test(tag) && !MODAL_CONTENT.has(tag) && from !== undefined && !children.some((c) => c.tag === tag)) children.push({ tag, from })
    }
    if (ts.isCallExpression(n) && isToastCall(n) && n.arguments.some((a) => contains(a, (m) => ts.isCallExpression(m) && TOAST_HELPERS.has(calleeName(m))))) offerToasts++
    ts.forEachChild(n, (c) => visit(c, inside))
  }
  visit(source, false)
  const keepsNotes = contains(source, (n) => (ts.isCallExpression(n) && calleeName(n) === "useWalletNotedState") || ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === "WalletRefusalNote"))
  return { rendersModal, offerToasts, modalChildren: children, keepsNotes }
}

/** A file none of whose text can hold a context, a modal or a wallet helper: nothing to parse. */
const RELEVANT = /catch|onError|onFail|onReject|rejected|\.then\(|toast|useWalletNotedState|DialogContent|SheetContent|DrawerContent|walletReason|runFailureText|walletOffer|actionUrl|WALLET_DENY_REASON_KEYS/
const NOTHING: FileScan = { sites: [], dropped: [], reasonWrites: [], noteIssues: [], modal: { rendersModal: false, offerToasts: 0, modalChildren: [], keepsNotes: false }, raisesToasts: false }

/** One file's sites, dropped descriptions, reason writes, note bindings and modal facts, in one parse. */
export function scanSource(file: string, text: string): FileScan {
  if (!RELEVANT.test(text)) return NOTHING
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind)
  const raisesToasts = contains(source, (n) => ts.isCallExpression(n) && isToastCall(n))
  // A display seen from two contexts (a catch inside a function that takes an error) is judged
  // once, by the innermost: contexts come in source order, an enclosing one before those inside it.
  const byCall = new Map<string, Site>()
  const rawErrorSetters = new Map<string, ts.CallExpression[]>()
  const fns = localFunctions(source)
  const nodeWriters = nodeWritersOf(fns)
  const displayFns = displayFunctionsOf(fns)
  for (const context of contextsOf(source, fns)) {
    for (const site of sitesIn(context, source, file, rawErrorSetters, nodeWriters, displayFns)) byCall.set(`${site.line}:${site.fullText}`, site)
  }
  // The error itself kept in state, shown as `{error.message}`: told only where the file hands that state to a note helper.
  for (const [setter, calls] of rawErrorSetters) {
    const state = stateOfSetter(source, setter)
    if (state === undefined || !readsMessageOf(source, state)) continue
    const told = contains(source, (n) => ts.isCallExpression(n) && NOTE_HELPERS.has(calleeName(n)) && n.arguments.some((a) => isNameIn(a, new Set([state]))))
    for (const call of calls) {
      const fullText = normalized(call)
      byCall.set(`${lineOf(source, call)}:${fullText}`, { file, line: lineOf(source, call), context: "state", kind: "setter", told, replaces: false, fullText, text: fullText.slice(0, 200) })
    }
  }
  return {
    sites: [...byCall.values()],
    dropped: droppedDescriptions(source, file),
    reasonWrites: reasonWrites(source, file, nodeWriters, fns),
    noteIssues: noteBindings(source, file),
    modal: modalFacts(source),
    raisesToasts,
  }
}

/** The state a setter writes: `const [state, setter] = useState(…)` (or a noted state). */
function stateOfSetter(source: ts.SourceFile, setter: string): string | undefined {
  let state: string | undefined
  const visit = (n: ts.Node): void => {
    if (state !== undefined) return
    if (ts.isVariableDeclaration(n) && ts.isArrayBindingPattern(n.name)) {
      const [first, second] = n.name.elements
      if (second && ts.isBindingElement(second) && second.name.getText() === setter && first && ts.isBindingElement(first) && ts.isIdentifier(first.name)) state = first.name.text
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return state
}

/** Whether the file reads `state.message` (or `state?.message`). */
const readsMessageOf = (source: ts.SourceFile, state: string): boolean =>
  contains(source, (n) => ts.isPropertyAccessExpression(n) && n.name.text === "message" && ts.isIdentifier(n.expression) && n.expression.text === state)
