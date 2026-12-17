// @vitest-environment node
// @test-watches frontend/src/components/editor/workflow-editor/*.ts frontend/src/nodes/*/exec.ts
/**
 * A node's start that a deployment's external wallet declined, with a next
 * step it offers (`external_wallet_denied`'s `offer` and `actionUrl`): the
 * toast that says the node failed to start carries the offer as its button.
 * Every such toast spreads `walletOfferToastOptions(…)` into its options, so a
 * new start site cannot drop the offer. This walks the node executors (the
 * same files the run-failure toast funnel walks) for every `toast.error` /
 * `guardedToast.error` whose message names `nodeRun.failedToStart`, and for
 * every catch that asks the start funnel (`checkStorageError` /
 * `promptCreditsShortfall`, which every node run's catch asks first): its
 * toasts after that question carry the offer, and a catch with no toast of
 * its own offers it through `offerNodeWalletStep`. A toast that takes no
 * options of its own carries it as its arguments instead
 * (`...walletOfferToastArgs(…)`), so without an offer it is called exactly
 * as before. The spread carries the wallet's reason in the toast's
 * description, after the toast's own words (the message a decline that says
 * nothing has stays): it comes after the toast's own options, and a toast
 * with a description of its own hands it to the helper (its second argument),
 * so the reason follows those words and never replaces them, in every toast of
 * these files (every other user-facing toast: caught-error-wallet-reason.test.ts).
 */
import { describe, expect, it } from "vitest"
import fs from "node:fs"
import path from "node:path"
import ts from "typescript"

const SRC = path.resolve(__dirname, "../..")
const EDITOR = path.join(SRC, "components/editor/workflow-editor")
const NODES = path.join(SRC, "nodes")
const TOASTS = new Set(["toast", "guardedToast"])
const START_KEY = "nodeRun.failedToStart"
const OFFER = "walletOfferToastOptions"

function files(): string[] {
  const editor = fs
    .readdirSync(EDITOR)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => path.join(EDITOR, f))
  const units = fs
    .readdirSync(NODES, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(NODES, d.name, "exec.ts")))
    .map((d) => path.join(NODES, d.name, "exec.ts"))
  return [...editor, ...units]
}

const namesStartKey = (node: ts.Node): boolean => {
  let found = false
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n) && n.text === START_KEY) found = true
    if (!found) ts.forEachChild(n, visit)
  }
  visit(node)
  return found
}

const isOfferSpread = (p: ts.ObjectLiteralElementLike): boolean =>
  ts.isSpreadAssignment(p) && ts.isCallExpression(p.expression) && ts.isIdentifier(p.expression.expression) && p.expression.expression.text === OFFER

/** Whether an options member writes a `description`: its own, or one an object it spreads holds. */
const writesDescription = (p: ts.ObjectLiteralElementLike): boolean => {
  if ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && ts.isIdentifier(p.name)) return p.name.text === "description"
  if (!ts.isSpreadAssignment(p) || isOfferSpread(p)) return false
  const holds = (e: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(e)) return holds(e.expression)
    if (ts.isConditionalExpression(e)) return holds(e.whenTrue) || holds(e.whenFalse)
    return ts.isObjectLiteralExpression(e) && e.properties.some(writesDescription)
  }
  return holds(p.expression)
}

/** Options that spread the offer AFTER their own words, so the description the helper writes is the last one. */
const spreadsOffer = (options: ts.Expression | undefined): boolean => {
  if (options === undefined || !ts.isObjectLiteralExpression(options)) return false
  const at = options.properties.findIndex(isOfferSpread)
  return at >= 0 && !options.properties.slice(at + 1).some(writesDescription)
}

interface StartToast {
  readonly where: string
  readonly spreads: boolean
}

function startToasts(): StartToast[] {
  const found: StartToast[] = []
  for (const file of files()) {
    const text = fs.readFileSync(file, "utf8")
    if (!text.includes(START_KEY)) continue
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const visit = (n: ts.Node): void => {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        n.expression.name.text === "error" &&
        ts.isIdentifier(n.expression.expression) &&
        TOASTS.has(n.expression.expression.text) &&
        n.arguments[0] !== undefined &&
        namesStartKey(n.arguments[0])
      ) {
        const { line } = source.getLineAndCharacterOfPosition(n.getStart(source))
        found.push({ where: `${path.relative(SRC, file).split(path.sep).join("/")}:${line + 1}`, spreads: spreadsOffer(n.arguments[1]) })
      }
      ts.forEachChild(n, visit)
    }
    visit(source)
  }
  return found
}

/** The start funnel every node run's catch asks first (types.ts, credits-shortfall.ts). */
const FUNNEL = new Set(["checkStorageError", "promptCreditsShortfall"])
/** The offer a catch with no toast of its own makes (node-wallet-offer.ts). */
const NODE_OFFER = "offerNodeWalletStep"

const isToastError = (n: ts.Node): n is ts.CallExpression =>
  ts.isCallExpression(n) &&
  ts.isPropertyAccessExpression(n.expression) &&
  n.expression.name.text === "error" &&
  ts.isIdentifier(n.expression.expression) &&
  TOASTS.has(n.expression.expression.text)

const callsNamed = (n: ts.Node, names: ReadonlySet<string>): n is ts.CallExpression =>
  ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.has(n.expression.text)

const ARGS_OFFER = "walletOfferToastArgs"

/** A toast whose arguments spread the offer's (`toast.error(message, ...walletOfferToastArgs(err))`). */
const spreadsOfferArgs = (call: ts.CallExpression): boolean =>
  call.arguments.some(
    (a) => ts.isSpreadElement(a) && ts.isCallExpression(a.expression) && ts.isIdentifier(a.expression.expression) && a.expression.expression.text === ARGS_OFFER,
  )

/** Options that carry the offer: an object spreading it, or a choice whose every object branch does. */
const carriesOffer = (options: ts.Expression | undefined): boolean => {
  if (options === undefined) return false
  if (ts.isParenthesizedExpression(options)) return carriesOffer(options.expression)
  if (ts.isConditionalExpression(options)) {
    const branches = [options.whenTrue, options.whenFalse].filter((b) => !(ts.isIdentifier(b) && b.text === "undefined"))
    return branches.length > 0 && branches.every(carriesOffer)
  }
  return spreadsOffer(options)
}

/** A toast that carries the offer, in its options or as its arguments. */
const toastCarriesOffer = (call: ts.CallExpression): boolean => spreadsOfferArgs(call) || carriesOffer(call.arguments[1])

/** Where a funnel question is answered: its nearest catch block or enclosing function body. */
function answeringBlock(n: ts.Node): ts.Node | undefined {
  for (let p = n.parent; p !== undefined; p = p.parent) {
    if (ts.isCatchClause(p)) return p.block
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p) || ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) return p.body
  }
  return undefined
}

/** The funnel's own composition (checkStorageError asks promptCreditsShortfall): not a node run's catch. */
const insideFunnel = (n: ts.Node): boolean => {
  for (let p = n.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name !== undefined && FUNNEL.has(p.name.text)) return true
  }
  return false
}

interface FunnelSite {
  readonly where: string
  readonly toasts: number
  readonly offers: boolean
}

function funnelSites(): FunnelSite[] {
  const found: FunnelSite[] = []
  for (const file of files()) {
    const text = fs.readFileSync(file, "utf8")
    if (![...FUNNEL].some((name) => text.includes(name))) continue
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const visit = (n: ts.Node): void => {
      if (callsNamed(n, FUNNEL) && !insideFunnel(n)) {
        const block = answeringBlock(n)
        const toasts: ts.CallExpression[] = []
        let offered = false
        const scan = (m: ts.Node): void => {
          if (m.getStart(source) > n.getEnd()) {
            if (isToastError(m)) toasts.push(m)
            if (callsNamed(m, new Set([NODE_OFFER]))) offered = true
          }
          ts.forEachChild(m, scan)
        }
        if (block !== undefined) scan(block)
        const { line } = source.getLineAndCharacterOfPosition(n.getStart(source))
        found.push({
          where: `${path.relative(SRC, file).split(path.sep).join("/")}:${line + 1}`,
          toasts: toasts.length,
          offers: toasts.length > 0 ? toasts.every(toastCarriesOffer) : offered,
        })
      }
      ts.forEachChild(n, visit)
    }
    visit(source)
  }
  return found
}

describe("every node run's catch that asks the start funnel offers a deployment wallet's next step", () => {
  const sites = funnelSites()

  it("finds the catches (the node executors, the asset batches, a component, a use-case node, a site capture, speaker frames)", () => {
    expect(sites.length).toBeGreaterThanOrEqual(40)
  })

  it("each toast after the question carries walletOfferToastOptions(…) or walletOfferToastArgs(…), and a catch with none offers it (offerNodeWalletStep)", () => {
    expect(sites.filter((s) => !s.offers).map((s) => `${s.where} (${s.toasts} toast${s.toasts === 1 ? "" : "s"})`)).toEqual([])
  })
})

/** The offer's call in an options object that spreads it. */
const offerCallOf = (options: ts.ObjectLiteralExpression): ts.CallExpression | undefined => {
  const spread = options.properties.find(isOfferSpread)
  return spread !== undefined && ts.isSpreadAssignment(spread) && ts.isCallExpression(spread.expression) ? spread.expression : undefined
}

/** Options with a description of their own hand it to the offer's helper, which keeps it and adds the reason after it. */
const handsOnOwnWords = (options: ts.ObjectLiteralExpression): boolean =>
  !options.properties.some((p) => p !== undefined && !isOfferSpread(p) && writesDescription(p)) || (offerCallOf(options)?.arguments.length ?? 0) >= 2

/** Every object in these files that spreads the offer: whether it does so after its own words, and hands them on. */
function offerSpreads(): Array<{ readonly where: string; readonly last: boolean; readonly handsOn: boolean }> {
  const found: Array<{ readonly where: string; readonly last: boolean; readonly handsOn: boolean }> = []
  for (const file of files()) {
    const text = fs.readFileSync(file, "utf8")
    if (!text.includes(OFFER)) continue
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const visit = (n: ts.Node): void => {
      if (ts.isObjectLiteralExpression(n) && n.properties.some(isOfferSpread)) {
        const { line } = source.getLineAndCharacterOfPosition(n.getStart(source))
        found.push({ where: `${path.relative(SRC, file).split(path.sep).join("/")}:${line + 1}`, last: spreadsOffer(n), handsOn: handsOnOwnWords(n) })
      }
      ts.forEachChild(n, visit)
    }
    visit(source)
  }
  return found
}

describe("the wallet's reason follows the toast's own words, wherever the offer is spread", () => {
  const spreads = offerSpreads()

  it("finds the spreads (the start toasts, the job failures, the offers)", () => {
    expect(spreads.length).toBeGreaterThanOrEqual(30)
  })

  it("each comes after the toast's own description", () => {
    expect(spreads.filter((s) => !s.last).map((s) => s.where)).toEqual([])
  })

  it("each toast with a description of its own hands it to the helper, so its words stay and the reason follows them", () => {
    expect(spreads.filter((s) => !s.handsOn).map((s) => s.where)).toEqual([])
  })
})

/**
 * Every `offerNodeWalletStep` call in the editor, and whether it hands on the
 * run it is made for (its third argument names `runId`).
 */
function offerCalls(): Array<{ readonly where: string; readonly passesRun: boolean }> {
  const found: Array<{ readonly where: string; readonly passesRun: boolean }> = []
  const namesRunId = (e: ts.Node | undefined): boolean => {
    let named = false
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n) && n.text === "runId") named = true
      if (!named) ts.forEachChild(n, visit)
    }
    if (e) visit(e)
    return named
  }
  for (const file of files()) {
    const text = fs.readFileSync(file, "utf8")
    if (!text.includes("offerNodeWalletStep(")) continue
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "offerNodeWalletStep") {
        const { line } = source.getLineAndCharacterOfPosition(n.getStart(source))
        found.push({ where: `${path.relative(SRC, file).split(path.sep).join("/")}:${line + 1}`, passesRun: namesRunId(n.arguments[2]) })
      }
      ts.forEachChild(n, visit)
    }
    visit(source)
  }
  return found
}

describe("every node offer names the run it is made for", () => {
  const calls = offerCalls()

  it("finds the offers (the node executors' catches, a Component's, a list batch's end)", () => {
    expect(calls.length).toBeGreaterThanOrEqual(9)
  })

  it("each passes the run on, so two list batches at one level offer once (claimRunOffer), whatever the toast hold does", () => {
    expect(calls.filter((c) => !c.passesRun).map((c) => c.where)).toEqual([])
  })
})

describe("every toast that says a node failed to start offers a deployment wallet's next step", () => {
  const toasts = startToasts()

  it("finds the start toasts (the shared start funnel, the image refine, a 3D scene, a use-case node, a server run's decline)", () => {
    expect(toasts.length).toBeGreaterThanOrEqual(5)
  })

  it("each spreads walletOfferToastOptions(…) into its options", () => {
    expect(toasts.filter((t) => !t.spreads).map((t) => t.where)).toEqual([])
  })
})
