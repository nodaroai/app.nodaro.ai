// @test-watches frontend/src/{components,app,routes,hooks,ee,nodes,lib}/**
/**
 * A call a deployment's external wallet declined throws the sentence of a
 * decline that says nothing (`throwApiError`), with the wallet's refusal —
 * why it declined, and the next step it offers — beside its code. A screen
 * that shows a caught error's text shows that sentence, and tells the rest
 * only when it also hands the error to a wallet helper:
 *
 *  - a toast spreads `walletOfferToastArgs(err)` (no options of its own) or
 *    `walletOfferToastOptions(err)` into its options: the reason as its
 *    description, after the toast's own description when it has one (passed
 *    as the helper's second argument), and the offer as its button. Nothing
 *    for any other failure, so that toast is exactly as before;
 *  - an inline error keeps today's words in a noted state
 *    (`useWalletNotedState`: `setError(withWalletNote(err, words))`) and
 *    renders `WalletRefusalNote` beside them; a store keeps the refusal beside
 *    its error (`walletRefusalOf(err)`) for the screen that renders it;
 *  - a catch that keeps the note inline needs no offer in its toast — inside a
 *    modal it must not offer one, since a toast's button is not reachable
 *    while the modal is open.
 *
 * This guard parses every user-facing source — the set the hardcoded-copy
 * guard reads (`components/`, `app/`, `routes/`, `hooks/` and the non-admin
 * `ee/` surfaces), the node units (`nodes/`) and the `lib/` modules that
 * raise toasts — with the parser in `caught-error-scan.ts`, which says what
 * a context, a display and "told" are. A catch that can never hold a call a
 * wallet declines is exempt, each display by its exact text and count, with
 * its reason below.
 *
 * The other direction holds too: the wallet's reason is the run's person's
 * alone and is never written into node data (a save, a publish and a copy
 * hand node data to others): no reason helper's output reaches a node-data
 * write.
 *
 * Real parser, not a regex: a message is built across lines and through
 * locals, which a grep under-counts.
 */
import { describe, expect, it } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { guardKey, perSourceFile } from "@/test/source-index"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"
import { scanSource, type FileScan, type Site } from "./caught-error-scan"

const SRC = path.resolve(__dirname, "../..")
const SCANNER = path.join(__dirname, "caught-error-scan.ts")
const SCAN_ROOTS = ["components", "app", "routes", "hooks", "ee", "nodes"]
const SKIP_DIR = new Set(["__tests__", "node_modules", "(admin)"])
/** Operator-only surfaces outside the `(admin)` route group (as the hardcoded-copy guard skips them). */
const SKIP_PATHS = ["ee/components/admin", "ee/layouts/admin-layout.tsx", "ee/app/accessibility"]
/** The first test parses the tree (~40 s on a loaded machine); the rest read the cache. */
const TIMEOUT = scaledTimeout(60_000)

/**
 * A display that is exempt, by file, by the display call's exact text
 * (whitespace collapsed) and by how many times that text stands there, each
 * with why it can never tell a wallet's refusal. Kept honest by a test: an
 * entry whose sites are not exactly that many must change.
 */
interface Exemption {
  readonly file: string
  readonly call: string
  readonly count: number
  readonly reason: string
}
const EXEMPT: readonly Exemption[] = [
  {
    file: "app/(dashboard)/integrations/instagram-auto-replies/page.tsx",
    call: "toast.error(errorText(err, t))",
    count: 3,
    reason: "switching an Instagram auto-reply rule on or off, deleting one, or resubscribing an account: free calls that reserve no credits, so no wallet ever refuses them",
  },
  {
    file: "components/editor/workflow-editor/run-handlers.ts",
    call: 'toast.error(tx("run.connectNodaroToRun"), { description: err.message, action: { label: tx("run.connect"), onClick: () => { window.location.href = "/integrations"; } }, })',
    count: 1,
    reason: "shown only for a NodaroConnectionRequiredError, raised before any call when the run needs a Nodaro connection; its own action opens the integrations",
  },
  {
    file: "components/editor/scene3d/scene3d-viewport.tsx",
    call: "setFailure({ revisionId: planRevisionId(plan) ?? null, message: err.message })",
    count: 1,
    reason: "the 3D canvas's own failure (a lost WebGL context, an asset that failed its download or digest), reported by the renderer: no call a wallet authorizes",
  },
  {
    file: "components/integrations/telegram-accounts/use-telegram-login.ts",
    call: 'setView({ step: "form", error: formErrorOf(err) })',
    count: 1,
    reason: "maps the error's code to one of the form's own fixed messages (formErrorOf), never its text; starting a Telegram login reserves no credits",
  },
  {
    file: "components/editor/pipeline-panel/script-panel.tsx",
    call: "setFieldErrors((prev) => ({ ...prev, [fieldKey]: humanizeErrorCode(code), }))",
    count: 1,
    reason: "only a validation code a save's reply carried in its message (extractBackendErrorCode) reaches a field; a wallet's decline never carries one and falls to the toast beside it, which tells it",
  },
  {
    file: "app/(auth)/login/page.tsx",
    call: "setError(signInErrorText(err))",
    count: 3,
    reason: "a sign-in through Supabase Auth (password, Google, SSO), never a Nodaro API call: no wallet is asked",
  },
  {
    file: "app/(auth)/signup/page.tsx",
    call: 'setError(err instanceof Error ? err.message : t("signup.signUpFailed"))',
    count: 1,
    reason: "a sign-up through Supabase Auth, never a Nodaro API call: no wallet is asked",
  },
  {
    file: "hooks/use-app-runner-store.ts",
    call: 'set({ loading: false, errorMessage: err instanceof Error ? err.message : "Failed to load app", })',
    count: 1,
    reason: "loading a published app reads it: no credits are reserved, so no wallet is asked (a run's start keeps its refusal: selectActiveRunWalletRefusal)",
  },
  {
    file: "hooks/use-app-runner-store.ts",
    call: 'patchRuntime(set, get, runId, { status: "failed", errorMessage: err instanceof Error ? err.message : "Connection lost", })',
    count: 1,
    reason: "polling a started run's status reads it: no credits are reserved, so no wallet is asked; a step the wallet declined is told from the run's node states",
  },
  {
    file: "hooks/use-app-runner-store.ts",
    call: 'patchRuntime(set, get, runId, { final: { ...current, status: "failed", errorMessage: err instanceof Error ? err.message : "Connection lost" }, })',
    count: 1,
    reason: "polling a started Render final's status reads it: no credits are reserved, so no wallet is asked; a final the wallet declined is told from its run (walletRefusal)",
  },
  {
    file: "hooks/use-presentation-store.ts",
    call: 'set({ executionStatus: "failed", errorMessage: err instanceof Error ? err.message : "Failed to load workflow", })',
    count: 1,
    reason: "loading a shared workflow reads it: no credits are reserved, so no wallet is asked (the run's start keeps its refusal beside its error)",
  },
  {
    file: "hooks/use-presentation-store.ts",
    call: 'set({ executionStatus: "failed", errorMessage: err instanceof Error ? err.message : "Connection lost", })',
    count: 1,
    reason: "polling a started run's status reads it: no credits are reserved, so no wallet is asked; a step the wallet declined is told from the run's node states",
  },
  {
    file: "hooks/use-projects-store.ts",
    call: 'set({ error: err instanceof Error ? err.message : "Failed to fetch projects", loading: false })',
    count: 1,
    reason: "reading the project list: no credits are reserved, so no wallet is asked",
  },
  {
    file: "hooks/use-projects-store.ts",
    call: 'set({ error: err instanceof Error ? err.message : "Failed to fetch project data", loading: false })',
    count: 1,
    reason: "reading a project's workflows: no credits are reserved, so no wallet is asked",
  },
  {
    file: "hooks/use-workflow-persistence.ts",
    call: 'setSaveStatus("error", message)',
    count: 1,
    reason: "saving a workflow writes its row in the database, never a call a wallet authorizes",
  },
  {
    file: "hooks/use-file-upload.ts",
    call: "setUploadError(uploadFailureText(err, file.name))",
    count: 1,
    reason: "an upload stores a file (no credits are reserved, no wallet is asked), and the hook rethrows the error to its caller, whose own catch tells it",
  },
  {
    file: "lib/media-edit-save.ts",
    call: "toast.error(uploadFailureText(err))",
    count: 2,
    reason: "uploading the edited video or image stores a file: no credits are reserved, so no wallet declines it",
  },
  {
    file: "lib/media-edit-save.ts",
    call: 'writeNodeData(target, () => ({ executionStatus: "failed", errorMessage: uploadFailureText(err), isEditorOpen: false }))',
    count: 1,
    reason: "a manual edit's video upload failed: it stores a file, so no credits are reserved and no wallet declines it (written only into the node the editor was opened for)",
  },
  {
    file: "components/editor/config-panels/llm-file-refs.tsx",
    call: 'setError(uploadRefusalText(err) ?? t("txtcfg.fileUploadFailed"))',
    count: 1,
    reason: "uploading a reference file stores a file: no credits are reserved, so no wallet declines it",
  },
  {
    file: "components/editor/config-panels/music-config.tsx",
    call: 'setUploadFailure(uploadRefusalText(err) ?? t("pipe.uploadFailed"))',
    count: 1,
    reason: "uploading a reference recording stores a file: no credits are reserved, so no wallet declines it",
  },
  {
    file: "components/editor/config-panels/youtube-thumbnail-field.tsx",
    call: 'setError(uploadRefusalText(err) ?? t("pipe.uploadFailed"))',
    count: 1,
    reason: "uploading a thumbnail picture stores a file: no credits are reserved, so no wallet declines it",
  },
  {
    file: "components/editor/config-panels/suno-midi-field.tsx",
    call: 'setError(uploadRefusalText(err) ?? t("pipe.uploadFailed"))',
    count: 1,
    reason: "uploading a MIDI file stores a file: no credits are reserved, so no wallet declines it",
  },
  {
    file: "ee/components/copilot/copilot-attach-button.tsx",
    call: "setTooLarge(err.message)",
    count: 1,
    reason: "only a file too large to upload, refused before or by the upload, which reserves no credits",
  },
  {
    file: "components/nodes/suno-voice-setup-modal.tsx",
    call: 'toast.error(tx("node.uploadFailedWith", { message: (err as Error).message }))',
    count: 2,
    reason: "uploading a recording stores a file: no credits are reserved, so no wallet declines it; inside the dialog a toast carries no offer anyway",
  },
  {
    file: "ee/lib/copilot/turn-engine.ts",
    call: "setCopilotState({ notice: describeApiError(err) })",
    count: 1,
    reason: "finding or creating a copilot thread reserves no credits; a turn the wallet declines comes back as the 402 the credits banner tells (handleStreamError)",
  },
  {
    file: "ee/lib/copilot/turn-engine.ts",
    call: 'apply( (turn) => ({ ...turn, status: "failed", error: { code: String(body.code ?? "request_failed"), message: String(body.message ?? tx(K.turnStartFailed)), }, }), bornIn, )',
    count: 1,
    reason: "any refused turn but a 402: a 402, a wallet's decline among them, is told by the credits banner just above (walletRefusalOfEnvelope) and never reaches this write",
  },
]

/** Why a modal's toasts may keep the offer: their calls are never a wallet's to decline. */
const NO_CREDITS = "its calls reserve no credits, so no wallet declines them and none of its toasts ever carries an offer"

/**
 * The files whose toasts may carry the wallet's offer while a modal they
 * draw, or draw inside, is open — each with how many such toasts it has and
 * why none can reach a person there. A toast's button is not reachable over a
 * modal (its first click lands on the overlay and closes it): a call a wallet
 * can decline, raised with a modal open, tells the reason in the modal
 * instead (`useWalletNotedState` + `WalletRefusalNote`) or closes it first.
 * The rule sees a modal and its toasts in one file, and a component drawn
 * inside another file's modal content (one level); not a component nested
 * deeper. A modal that tells the wallet inline (a noted state, a note it
 * draws) has a call a wallet can decline: it is never listed, and none of its
 * toasts carries the offer, whatever its other calls are.
 */
const OFFER_TOAST_BESIDE_MODAL: Readonly<Record<string, { readonly count: number; readonly reason: string }>> = {
  "components/editor/asset-picker/asset-picker-modal.tsx": { count: 2, reason: `deleting an entity and cloning a community listing: ${NO_CREDITS}` },
  "components/editor/component-marketplace-modal.tsx": { count: 1, reason: `updating a component: ${NO_CREDITS}` },
  "components/editor/editor-toolbar.tsx": { count: 5, reason: `export and import of a workflow file: ${NO_CREDITS}` },
  "components/presentation/credential-lock-dialog.tsx": { count: 1, reason: `saving an app's credential lock: ${NO_CREDITS}` },
  "components/presentation/publish-dialog.tsx": { count: 2, reason: `publishing an app: ${NO_CREDITS}` },
  "components/presentation/share-dialog.tsx": { count: 3, reason: `sharing a workflow: ${NO_CREDITS}` },
  "components/presentation/collaborators-panel.tsx": { count: 4, reason: `inviting and removing collaborators (drawn in the share dialog): ${NO_CREDITS}` },
  "components/presentation/view-link/view-link-section.tsx": { count: 1, reason: `a view link (drawn in the share dialog): ${NO_CREDITS}` },
  "components/presentation/workflow-thumbnail-button.tsx": { count: 1, reason: `uploading a workflow's thumbnail: ${NO_CREDITS}` },
  "components/research/social-post-picker.tsx": { count: 1, reason: `saving and removing a post: ${NO_CREDITS}` },
  "components/settings/gallery-visibility-card.tsx": { count: 1, reason: `the gallery setting: ${NO_CREDITS}` },
  "components/templates/edit-template-dialog.tsx": { count: 1, reason: `editing a template: ${NO_CREDITS}` },
  "components/templates/publish-template-dialog.tsx": { count: 1, reason: `publishing a template: ${NO_CREDITS}` },
  "app/(dashboard)/apps/page.tsx": { count: 3, reason: `managing published apps: ${NO_CREDITS}` },
  "app/(dashboard)/archived-runs/page.tsx": { count: 1, reason: `archived runs: ${NO_CREDITS}` },
  "app/(dashboard)/settings/api/page.tsx": { count: 3, reason: `API keys: ${NO_CREDITS}` },
  "app/(dashboard)/settings/connected-apps/page.tsx": { count: 1, reason: `connected apps: ${NO_CREDITS}` },
  "app/(dashboard)/settings/developer-apps/detail/page.tsx": { count: 3, reason: `a developer app: ${NO_CREDITS}` },
  "app/(dashboard)/settings/developer-apps/page.tsx": { count: 2, reason: `developer apps: ${NO_CREDITS}` },
  "app/(dashboard)/settings/page.tsx": { count: 4, reason: `account settings: ${NO_CREDITS}` },
  "app/gallery/page.tsx": { count: 1, reason: `reporting a gallery item: ${NO_CREDITS}` },
  "ee/components/community/community-preview-modal.tsx": { count: 2, reason: `cloning and favoriting a community listing: ${NO_CREDITS}` },
  "ee/components/community/publish-dialog.tsx": { count: 1, reason: `publishing to the community: ${NO_CREDITS}` },
  "ee/components/community/report-dialog.tsx": { count: 1, reason: `reporting a listing: ${NO_CREDITS}` },
  "ee/components/credits/GetCreditsModal.tsx": { count: 1, reason: `buying credits (a payment, never a wallet's to decline): ${NO_CREDITS}` },
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIR.has(entry.name)) continue
    const p = path.join(dir, entry.name)
    if (SKIP_PATHS.some((skip) => path.relative(SRC, p).split(path.sep).join("/") === skip)) continue
    if (entry.isDirectory()) walk(p, out)
    else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec|stories|d)\.tsx?$/.test(entry.name)) out.push(p)
  }
  return out
}

interface Scanned {
  readonly rel: string
  readonly scan: FileScan
  /** A user-facing file (the copy guard's set or a node unit), not a `lib/` module. */
  readonly userFacing: boolean
}

function scanAll(): Scanned[] {
  // The scanner's own stamp too: an edit to the rules drops what was cached.
  const key = guardKey(__filename, guardKey(SCANNER))
  const scanned = (file: string, userFacing: boolean): Scanned => {
    const rel = path.relative(SRC, file).split(path.sep).join("/")
    return { rel, scan: perSourceFile(key, file, (text) => scanSource(rel, text)), userFacing }
  }
  return [
    ...SCAN_ROOTS.flatMap((root) => walk(path.join(SRC, root))).map((file) => scanned(file, true)),
    ...walk(path.join(SRC, "lib")).map((file) => scanned(file, false)),
  ]
}

/** The displays the rule covers: every user-facing file's, and a `lib/` module's when it raises toasts. */
function displays(all: readonly Scanned[]): Site[] {
  return all.filter((s) => s.userFacing || s.scan.raisesToasts).flatMap((s) => s.scan.sites)
}

const exemptionOf = (site: Site): Exemption | undefined => EXEMPT.find((e) => e.file === site.file && e.call === site.fullText)
const where = (site: Site): string => `${site.file}:${site.line} [${site.context}/${site.kind}] ${site.text}`

/** A module a file imports, as a scanned file of the tree (`@/x`, `./x`), if it is one. */
function resolveImport(byRel: ReadonlyMap<string, FileScan>, from: string, spec: string): string | undefined {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(path.join(SRC, from)), spec) : undefined
  if (base === undefined) return undefined
  for (const ending of [".tsx", ".ts", "/index.tsx", "/index.ts"]) {
    const rel = path.relative(SRC, base + ending).split(path.sep).join("/")
    if (byRel.has(rel)) return rel
  }
  return undefined
}

/** Each file whose offer toasts can be raised with a modal open: drawing the modal itself, or drawn inside another file's. */
function offerToastsBesideModals(all: readonly Scanned[]): Map<string, { count: number; why: string }> {
  const byRel = new Map(all.map((s) => [s.rel, s.scan]))
  const found = new Map<string, { count: number; why: string }>()
  for (const s of all) {
    if (s.scan.modal.rendersModal && s.scan.modal.offerToasts > 0) found.set(s.rel, { count: s.scan.modal.offerToasts, why: "draws a modal" })
    for (const child of s.scan.modal.modalChildren) {
      const rel = resolveImport(byRel, s.rel, child.from)
      const scan = rel === undefined ? undefined : byRel.get(rel)
      if (rel !== undefined && scan !== undefined && scan.modal.offerToasts > 0) found.set(rel, { count: scan.modal.offerToasts, why: `drawn as <${child.tag}> inside ${s.rel}'s modal` })
    }
  }
  return found
}

describe("every screen that shows a caught error tells a deployment wallet's reason and offers its step", () => {
  it(
    "each toast, state setter, display call or rebuilt error showing a caught error's text hands that error to a wallet helper",
    () => {
      const missing = displays(scanAll()).filter((s) => !s.told && exemptionOf(s) === undefined)
      expect(
        missing.map(where),
        `${missing.length} display(s) of a caught error that never tell a wallet's refusal — spread walletOfferToastArgs(err) / walletOfferToastOptions(err) into the toast, or keep the words through a noted state's withWalletNote(err, …) and render WalletRefusalNote beside them (or exempt the display below, with its reason):`,
      ).toEqual([])
    },
    TIMEOUT,
  )

  it(
    "the reason is told beside the screen's own words, never in them",
    () => {
      const replacing = displays(scanAll()).filter((s) => s.replaces)
      expect(replacing.map(where), "the wallet's reason stands in a setter's state, a call's words or a toast's title — keep today's words and render WalletRefusalNote (or the toast's description) beside them:").toEqual([])
    },
    TIMEOUT,
  )

  it(
    "a toast with a description of its own passes it on, and nothing set after the offer overrides it",
    () => {
      const dropped = scanAll().flatMap((s) => s.scan.dropped)
      expect(
        dropped.map((d) => `${d.file}:${d.line} ${d.how}`),
        "walletOfferToastOptions(err) spread over a description of the toast's own replaces it (pass that description as the second argument), and a description or action set after the spread replaces the reason or the offer:",
      ).toEqual([])
    },
    TIMEOUT,
  )

  it(
    "the exemptions stay honest — each matches exactly as many displays as it says, with its reason",
    () => {
      const sites = displays(scanAll())
      const off = EXEMPT.flatMap((e) => {
        const n = sites.filter((s) => exemptionOf(s) === e).length
        return n === e.count ? [] : [`${e.file}: ${e.call} — ${n} site(s), listed as ${e.count}`]
      })
      expect(off).toEqual([])
      expect(EXEMPT.filter((e) => e.reason.trim().length < 20).map((e) => `${e.file}: ${e.call}`)).toEqual([])
    },
    TIMEOUT,
  )

  it(
    "each noted state hands its note to its own setter, and its screen reads it where it tells it",
    () => {
      const issues = scanAll().flatMap((s) => s.scan.noteIssues)
      expect(
        issues.map((i) => `${i.file}:${i.line} ${i.problem} ${i.text}`),
        "withWalletNote's words go straight to the setter it came with (setError(withWalletNote(err, words))), and walletRefusalFor(state) is read into a JSX attribute (WalletRefusalNote's refusal) or a returned field:",
      ).toEqual([])
    },
    TIMEOUT,
  )

  it(
    "no toast that carries the offer is raised with a modal open, unless its calls are never a wallet's to decline",
    () => {
      const found = offerToastsBesideModals(scanAll())
      const unlisted = [...found].filter(([rel, f]) => OFFER_TOAST_BESIDE_MODAL[rel]?.count !== f.count).map(([rel, f]) => `${rel}: ${f.count} offer toast(s), ${f.why} (listed: ${OFFER_TOAST_BESIDE_MODAL[rel]?.count ?? "no"})`)
      expect(unlisted, "a modal's toast cannot be clicked: tell the reason in the modal (useWalletNotedState + WalletRefusalNote) and drop the toast's offer, close the dialog first, or list the file with why its calls are never declined:").toEqual([])
      const stale = Object.keys(OFFER_TOAST_BESIDE_MODAL).filter((rel) => !found.has(rel))
      expect(stale).toEqual([])
      const byRel = new Map(scanAll().map((s) => [s.rel, s.scan]))
      const tellsInline = [...found.keys()].filter((rel) => byRel.get(rel)?.modal.keepsNotes)
      expect(tellsInline, "a modal that tells the wallet inline has a call a wallet can decline: none of its toasts may carry the offer, listed or not").toEqual([])
      expect(Object.entries(OFFER_TOAST_BESIDE_MODAL).filter(([, e]) => e.reason.trim().length < 20).map(([rel]) => rel)).toEqual([])
    },
    TIMEOUT,
  )
})

describe("the wallet's reason is never written into node data", () => {
  it(
    "no reason helper's output reaches a write into a node's data",
    () => {
      const writes = scanAll().flatMap((s) => s.scan.reasonWrites)
      expect(writes.map((w) => `${w.file}:${w.line} ${w.text}`)).toEqual([])
    },
    TIMEOUT,
  )
})

describe("the guard reads a fresh file as the rule says", () => {
  const sitesOf = (text: string): readonly Site[] => scanSource("fixture.tsx", text).sites
  const shape = (sites: readonly Site[]) => sites.map((s) => [s.context, s.kind, s.told])

  it("fails a catch that shows its error's text in a toast or a setter, and a .catch, an onError and a function that takes an error", () => {
    const sites = sitesOf(`
      async function a() { try { await go() } catch (e) { toast.error(e instanceof Error ? e.message : tx("x")) } }
      async function b() { try { await go() } catch (err) { const message = err instanceof Error ? err.message : String(err); setErrMsg(message) } }
      function c() { go().catch((err) => setError(\`failed: \${err}\`)) }
      const d = useMutation({ mutationFn: go, onError: (err) => toast.error(err.message || t("x")) })
      const e = (err: unknown) => toast.error(describeError(err))
      async function f() { try { await go() } catch ({ message }) { setProblem(message) } }
    `)
    expect(shape(sites)).toEqual([
      ["catch", "toast", false],
      ["catch", "setter", false],
      [".catch", "setter", false],
      ["onError", "toast", false],
      ["error-param", "toast", false],
      ["catch", "setter", false],
    ])
  })

  it("fails the shapes a first reading missed: a destructured or aliased error, a named .then handler, toast.promise, a kept error shown as .message, text shown after the catch", () => {
    const sites = sitesOf(`
      async function a() { try { await go() } catch (err) { const { message } = err as Error; setNote(message) } }
      async function b() { try { await go() } catch (err) { let e2; e2 = err; toast.error(e2.message) } }
      const onFail = (reason: string) => setProblem(String(reason))
      function c() { go().then(done, onFail) }
      function d() { toast.promise(go(), { loading: "…", error: (e) => e.message }) }
      function E() { const [error, setError] = useState(null); go().catch((err) => setError(err)); return <p>{error?.message}</p> }
      async function f() { let failure; try { await go() } catch (err) { failure = err.message } if (failure) toast.error(failure) }
    `)
    expect(shape(sites)).toEqual([
      ["catch", "setter", false],
      ["catch", "toast", false],
      [".then", "setter", false],
      ["toast.promise", "toast", false],
      ["after-catch", "toast", false],
      ["state", "setter", false],
    ])
  })

  it("fails any other call shown the text, an error rebuilt from it, and a file's function that shows what it is handed", () => {
    const sites = sitesOf(`
      async function a() { try { await go() } catch (err) { notify(err.message) } }
      async function b() { try { await go() } catch (err) { onFailed(\`failed: \${err.message}\`) } }
      async function c() { try { await go() } catch (error) { throw new RunFailed(keyOf(error), undefined, wordsOf(error)) } }
      function D() { const fail = (message: string) => { toast.error(message); return Promise.reject(new Error(message)) }; async function run() { try { await go() } catch (err) { return fail(err.message) } } }
      async function e() { try { await go() } catch (error) { throw error instanceof RunFailed ? error : new RunFailed(keyOf(error)) } }
      function f() { return new Promise((resolve, reject) => go().catch((err) => reject(err instanceof Error ? err : new Error(String(err))))) }
    `)
    expect(shape(sites)).toEqual([
      ["catch", "call", false],
      ["catch", "call", false],
      ["catch", "wrap", false],
      ["catch", "call", false],
      ["catch", "wrap", false],
    ])
  })

  it("fails a file's display function handed the error beside its text unless it gives that error to a wallet helper", () => {
    const sites = sitesOf(`
      const fail = (message: string, caught?: unknown) => { toast.error(message) }
      const tell = (message: string, caught?: unknown) => { toast.error(message, ...walletOfferToastArgs(caught)) }
      async function a() { try { await go() } catch (err) { fail(err.message, err) } }
      async function b() { try { await go() } catch (err) { tell(err.message, err) } }
    `)
    expect(sites.map((s) => [s.kind, s.told])).toEqual([["call", false], ["call", true]])
  })

  it("fails the review's further shapes: a finally, an alias through ?? or toError, an onFail callback, a settled result's reason", () => {
    const sites = sitesOf(`
      async function a() { let failure; try { await go() } catch (err) { failure = err.message } finally { if (failure) toast.error(failure) } }
      async function b() { try { await go() } catch (err) { const e = err ?? new Error("x"); toast.error(e.message) } }
      async function c() { try { await go() } catch (err) { const e2 = toError(err); setNote(e2.message) } }
      const D = () => <Uploader onFail={(e) => toast.error(e.message)} />
      async function f(xs) { const results = await Promise.allSettled(xs); for (const r of results) if (r.status === "rejected") toast.error(r.reason.message) }
      function g(results) { results.forEach((r) => r.status === "rejected" && notify(String(r.reason))) }
    `)
    expect(shape(sites)).toEqual([
      ["after-catch", "toast", false],
      ["catch", "toast", false],
      ["catch", "setter", false],
      ["onError", "toast", false],
      ["settled", "toast", false],
      ["settled", "call", false],
    ])
  })

  it("never reads a timer, storage, a map, logging, string plumbing or a value a helper builds as a display", () => {
    const sites = sitesOf(`
      async function a() {
        try { await go() } catch (err) {
          setTimeout(() => retry(), 1000); localStorage.setItem("last", err.message); seen.set(id, err.message)
          console.error(err.message); if (/quota/.test(err.message)) return; const code = extractCode(err.message)
          setBusy(false); reject(err.message)
        }
      }
      // onReject is also a dismiss: its first parameter is an error only when named like one.
      const H = () => <SceneHelper onReject={(item) => toast.error(item.message)} onFailed={(row: unknown) => setRowNote(String(row))} />
    `)
    expect(sites).toEqual([])
  })

  it("passes the same displays once they hand the error to a wallet helper, and ignores what shows no error text", () => {
    const sites = sitesOf(`
      async function a() { try { await go() } catch (e) { toast.error(e instanceof Error ? e.message : tx("x"), ...walletOfferToastArgs(e)) } }
      async function b() { try { await go() } catch (err) { const message = err instanceof Error ? err.message : String(err); setErrMsg(withWalletNote(err, message)) } }
      async function c() { try { await go() } catch (err) { toast.error(tx("t"), { description: err.message, ...walletOfferToastOptions(err, err.message) }) } }
      async function d() { try { await go() } catch (err) { set({ errorMessage: err.message, walletRefusal: walletRefusalOf(err) }) } }
      async function e() { try { await go() } catch (err) { toast.error(tx("x")); setBusy(false) } }
      async function f() { try { await go() } catch (err) { setError(withWalletNote(err, err.message)); toast.error(err.message) } }
      async function g() { try { await go() } catch (error) { throw new RunFailed(keyOf(error), undefined, wordsOf(error), walletRefusalOf(error)) } }
    `)
    expect(sites.map((s) => [s.kind, s.told, s.replaces])).toEqual([
      ["toast", true, false],
      ["setter", true, false],
      ["toast", true, false],
      ["setter", true, false],
      ["setter", true, false],
      ["toast", true, false],
      ["wrap", true, false],
    ])
  })

  it("pairs a setter with its own refusal state only, never with any note helper in its catch", () => {
    const sites = sitesOf(`
      async function a() { try { await go() } catch (e) { setErr(e.message); setErrRefusal(walletRefusalOf(e)) } }
      async function b() { try { await go() } catch (e) { setActionError(e.message); setActionRefusal(walletRefusalOf(e)) } }
      async function c() { try { await go() } catch (e) { setTitle(e.message); setErrRefusal(walletRefusalOf(e)) } }
    `)
    expect(sites.map((s) => [s.text.slice(0, 14), s.told])).toEqual([
      ["setErr(e.messa", true],
      ["setActionError", true],
      ["setTitle(e.mes", false],
    ])
  })

  it("reads a reason destructured from a wallet helper as the reason", () => {
    const scan = scanSource("fixture.tsx", `async function a() { try { await go() } catch (e) { const { description } = walletOfferToastOptions(e); setErr(description ?? e.message) } }`)
    expect(scan.sites.map((s) => [s.kind, s.replaces])).toEqual([["setter", true]])
  })

  it("fails the reason put in place of a screen's words, and a description the offer replaces or that replaces the reason", () => {
    const scan = scanSource(
      "fixture.tsx",
      `async function a() { try { await go() } catch (e) { setErr(walletReasonOf(e) ?? e.message); setErrRefusal(walletRefusalOf(e)) } }
       async function b() { try { await go() } catch (e) { toast.error(tx("t"), { description: e.message, ...walletOfferToastOptions(e) }) } }
       async function c() { try { await go() } catch (e) { toast.error(tx("t"), { ...walletOfferToastOptions(e), description: e.message }) } }`,
    )
    expect(scan.sites.map((s) => [s.kind, s.told, s.replaces])).toEqual([["setter", true, true], ["toast", true, false], ["toast", true, false]])
    expect(scan.dropped.map((d) => [d.line, d.how])).toEqual([[2, "spread-over"], [3, "set-after"]])
  })

  it("fails a noted state whose note goes to another setter, or whose screen never reads it", () => {
    const scan = scanSource(
      "fixture.tsx",
      `function A() {
         const [error, setError, { withWalletNote, walletRefusalFor }] = useWalletNotedState(null)
         const [other, setOther] = useState(null)
         async function run() { try { await go() } catch (err) { setOther(withWalletNote(err, err.message)) } }
         return <WalletRefusalNote refusal={walletRefusalFor(error)} />
       }
       function B() {
         const [error, setError, { withWalletNote, walletRefusalFor }] = useWalletNotedState(null)
         async function run() { try { await go() } catch (err) { setError(withWalletNote(err, err.message)) } }
         return <p>{error}</p>
       }`,
    )
    expect(scan.noteIssues.map((i) => [i.line, i.problem])).toEqual([[4, "not-its-setter"], [8, "never-read"]])
  })

  it("reads a modal's content, the offer toasts beside it and the components drawn inside it", () => {
    const scan = scanSource(
      "fixture.tsx",
      `import { Picker } from "@/components/picker"
       function M() { async function run() { try { await go() } catch (e) { toast.error(e.message, ...walletOfferToastArgs(e)) } }
         return <Dialog><DialogContent><Picker /></DialogContent></Dialog> }`,
    )
    expect(scan.modal).toEqual({ rendersModal: true, offerToasts: 1, modalChildren: [{ tag: "Picker", from: "@/components/picker" }], keepsNotes: false })
    expect(scanSource("fixture.tsx", `function N() { const [e, setE, { walletRefusalFor }] = useWalletNotedState(null); return <DialogContent><WalletRefusalNote refusal={walletRefusalFor(e)} /></DialogContent> }`).modal.keepsNotes).toBe(true)
  })

  it("fails the wallet's reason written into node data, directly, through a local, a function, a reassignment or a store's updater", () => {
    const scan = scanSource(
      "fixture.ts",
      `function a(node, err) { updateNodeData(node.id, { executionStatus: "failed", errorMessage: walletReasonOf(err) ?? err.message }) }
       function b(node, err) { const patch = { errorMessage: walletReasonText(walletRefusalOf(err)) }; useWorkflowStore.getState().updateNodeData(node.id, patch) }
       function c(node, err) { updateNodeData(node.id, { executionStatus: "failed", errorMessage: err.message, walletRefusal: walletRefusalOf(err) }) }
       function failurePatch(err) { return { errorMessage: walletReasonOf(err) } }
       function d(node, err) { updateNodeData(node.id, failurePatch(err)) }
       function e(node, err) { let msg = err.message; msg = walletReasonOf(err) ?? msg; editGraph({ nodes: [{ ...node, data: { errorMessage: msg } }] }) }
       function f(node, err) { useWorkflowStore.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, data: { errorMessage: walletReasonOf(err) } })) })) }
       function g(err) { addNode("text", { errorMessage: walletReasonOf(err) }); batchAddNodesAndEdges([{ data: { note: walletReasonText(walletRefusalOf(err)) } }], []) }
       function h(node, err) { const write = (p) => updateNodeData(node.id, p); write({ errorMessage: walletReasonOf(err) }) }`,
    )
    expect(scan.reasonWrites.map((w) => w.line)).toEqual([1, 2, 5, 6, 7, 8, 8, 9])
  })

  it("fails the reason through a destructured helper, a direct lookup or Object.assign onto node data, and the offer's link outside the keys a save strips", () => {
    const scan = scanSource(
      "fixture.ts",
      `function a(node, err) { const { description } = walletOfferToastOptions(err); updateNodeData(node.id, { errorMessage: description }) }
       function b(node, r) { updateNodeData(node.id, { errorMessage: tx(WALLET_DENY_REASON_KEYS[r.reason]) }) }
       function c(node, err) { Object.assign(node.data, { errorMessage: walletReasonOf(err) }) }
       function d(node, r) { updateNodeData(node.id, { link: walletOfferLink(r), offer: walletOfferAction(r) }) }
       function e(node, r) { const url = r.actionUrl; setNodes((ns) => ns.map((n) => ({ ...n, data: { ...n.data, offerUrl: url } }))) }
       function f(node, r) { updateNodeData(node.id, { executionStatus: "failed", walletRefusal: { ...r, actionUrl: r.actionUrl } }) }
       function g(node, err) { Object.assign(node, { errorMessage: walletReasonOf(err) }) }
       function h(node, err) { updateNodeData(node.id, { lastDecline: walletRefusalOf(err) }) }
       function i(node, job) { updateNodeData(node.id, { decline: walletRefusalOfJobHint(job.error_hint) }) }
       function j(node, refusal) { const { actionUrl } = refusal; updateNodeData(node.id, { ctaUrl: actionUrl }) }
       function k(node, err) { updateNodeData(node.id, { executionStatus: "failed", walletRefusal: walletRefusalOf(err) }) }`,
    )
    expect(scan.reasonWrites.map((w) => w.line)).toEqual([1, 2, 3, 4, 5, 8, 9, 10])
  })
})
