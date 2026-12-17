// @vitest-environment node
// @test-watches frontend/src/**/*.ts frontend/src/**/*.tsx
/**
 * Every screen that sends a film pipeline request whose route holds credits
 * (a new film, a branch, a scene, keyframe or clip regenerated, a scene
 * helper) reads a deployment wallet's decline off the error the client throws
 * (`walletRefusalOf`, lib/pipelines-api.ts, the note hook's `withWalletNote`,
 * or a toast's `walletOfferToastOptions` / `walletOfferToastArgs`, which read
 * it there) and offers the step it named (`WalletRefusalNote` or
 * `WalletOfferLink` beside its error, or the toast's button). A new caller of
 * one of those requests fails here until it does.
 *
 * What each says when there is nothing to offer is held where it is decided:
 * the client throws such a failure exactly as before
 * (pipelines-api-wallet-refusal.test.ts), and both helpers answer nothing for
 * it (wallet-refusal-copy, wallet-refusal-note tests).
 */
import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"

const SRC = join(__dirname, "..", "..")
/** The pipeline requests whose route reserves credits. */
const RESERVING = /\bpipelinesApi\.(create|branch|regenerateScene|regenerateKeyframe|reanimateShot|runSceneHelper)\(/
/** Reading the decline off the error: the refusal itself, the note hook's words, or a toast's options. */
const READS_DECLINE = /\bwalletRefusalOf\(|\bwithWalletNote\(|\bwalletOfferToast(?:Options|Args)\(/
/** Offering its step: the note (unless told to leave the offer out), the link alone, or a toast's button. */
const OFFERS_STEP = /<WalletRefusalNote\b(?![^>]*withOffer=\{false\})|<WalletOfferLink\b|\bwalletOfferToast(?:Options|Args)\(/
/** A screen whose offer another file shows: the hook keeps the refusal in its state, the modal offers it. */
const OFFER_SHOWN_BY: Readonly<Record<string, string>> = {
  "hooks/use-scene-helper.ts": "components/editor/config-panels/scene-helper-modal.tsx",
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

const callers = sourceFiles(SRC)
  .map((path) => ({ rel: relative(SRC, path).split("\\").join("/"), src: readFileSync(path, "utf8") }))
  .filter(({ src }) => RESERVING.test(src))

describe("film pipeline requests that hold credits — every screen offers a wallet's step", () => {
  it("finds the screens that send them", () => {
    expect(callers.map((c) => c.rel).sort()).toEqual([
      "components/editor/config-panels/generative-configs.tsx",
      "components/editor/pipeline-panel/pipeline-panel.tsx",
      "components/editor/pipeline-panel/script-panel.tsx",
      "components/pipeline/clip-editor.tsx",
      "components/pipeline/composer-spec.tsx",
      "components/pipeline/shot-inspector.tsx",
      "hooks/use-scene-helper.ts",
      "routes/pipeline-page.tsx",
    ])
  })

  it.each(callers.map((c) => [c.rel, c.src] as const))("%s reads the wallet's decline off the error and offers its step", (rel, src) => {
    expect(src).toMatch(READS_DECLINE)
    const offering = OFFER_SHOWN_BY[rel] ? readFileSync(join(SRC, OFFER_SHOWN_BY[rel]), "utf8") : src
    expect(offering).toMatch(OFFERS_STEP)
  })

  it("the film page keeps the words of its action banner and its start error, with the reason and the step under each", () => {
    const src = readFileSync(join(SRC, "routes/pipeline-page.tsx"), "utf8")
    expect(src).toContain("setActionRefusal(walletRefusalOf(e))")
    expect(src).toContain("{t(actionError)}")
    expect(src).toContain("<WalletRefusalNote refusal={actionRefusal}")
    expect(src).toContain("setErrorRefusal(walletRefusalOf(e))")
    expect(src).toContain("<WalletRefusalNote refusal={errorRefusal}")
  })

  it("the offer reads a note as offering, unless the note is told to leave it out", () => {
    expect('<WalletRefusalNote refusal={r} className="mt-2" />').toMatch(OFFERS_STEP)
    expect("<WalletRefusalNote refusal={r} withOffer={false} />").not.toMatch(OFFERS_STEP)
    expect("setErr(withWalletNote(e, text))").toMatch(READS_DECLINE)
  })

  it("a branch's failure toast keeps its words, and the wallet's reason and step ride on it", () => {
    // The message is the decline's own sentence; the toast's description is the reason (walletOfferToastArgs).
    const src = readFileSync(join(SRC, "components/editor/pipeline-panel/pipeline-panel.tsx"), "utf8")
    expect(src).toContain("const message = err instanceof Error ? err.message : String(err)")
    expect(src).toContain('toast.error(tx("pipe.branchFailed", { message }), ...walletOfferToastArgs(err))')
  })
})
