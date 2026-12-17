/**
 * The Copilot turn: send, stream, keep the canvas honest, settle.
 *
 * Module-level on purpose — see the note in `turn-store.ts`. Nothing here
 * touches React, so a tab switch, a closed panel or a re-render cannot abort a
 * turn the user is being billed for. The only way a turn ends early is an
 * explicit stop, a workflow change, or leaving the editor.
 */
import { getAuthHeaders } from "@/lib/api"
import { dispatchAccountChanged } from "@/lib/account-changed-event"
import { tx, type MessageKey } from "@/lib/i18n"
import { useLocaleStore } from "@/lib/locale-store"
import { queryClient } from "@/lib/query-client"
import { queryKeys } from "@/lib/query-keys"
import { runtimeApiUrl } from "@/lib/runtime-config"
import { SseHttpError, streamRequest } from "@/lib/sse-client"
import { walletRefusalOfEnvelope } from "@/lib/wallet-refusal-copy"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useCopilotUiStore } from "@/hooks/use-copilot-ui-store"
import { CopilotApiError, cancelCopilotTurn, createCopilotThread, updateCopilotThread } from "./api"
import { ensureCanvasVersion } from "./canvas-sync"
import { buildWireMessage } from "./mentions"
import { COPILOT_KEYS as K } from "./strings"
import {
  copilotState,
  setCopilotState,
  useCopilotStore,
  type CopilotEditorBridge,
  type CopilotSaveResult,
} from "./turn-store"
import { reduceTurn, startTurn } from "./turn-reducer"
import { EMPTY_TURN, type CopilotRunProposal, type CopilotRunProposalNode, type CopilotStreamEvent, type CopilotThread, type CopilotTurnState } from "./types"

/**
 * How many runs one assistant message may start on its own: exactly one.
 *
 * `run_workflow` ENDS the turn server-side, so a second proposal in the same
 * message only ever comes from the loop dispatching two tool blocks before it
 * stops — never from the copilot legitimately wanting two runs. This count is
 * the durable half of the concurrency guard; `runPhase === "running"` is the
 * fast half, and cannot stand alone because the UI-recovery revert in
 * `startProposedRun` re-opens it.
 */
const MAX_AUTO_RUNS_PER_TURN = 1

/**
 * How many times the fix loop may restart itself before it asks for a human.
 * This is the bound that matters: MAX_AUTO_RUNS_PER_TURN is per turn, and an
 * auto "Fix it" opens a NEW turn — so without this a repeatably-failing run
 * chains paid turn after paid turn with nobody watching.
 */
const MAX_AUTO_FIX_CHAIN = 2

let controller: AbortController | null = null

/**
 * Synchronous re-entry latch.
 *
 * `streaming` cannot serve as one: it is set only after `save()` and the
 * thread handshake have resolved, so two Enters ~80ms apart on a dirty canvas
 * both pass the check and open two paid turns on one thread.
 */
let sending = false

/**
 * Bumped whenever the panel is torn down (a different workflow loaded). The
 * stream loop stamps every write with the generation it started in, so an
 * `AbortError` landing a microtask after the switch cannot paint "Stopped."
 * onto the workflow the user just opened.
 */
let generation = 0

function apply(next: (turn: CopilotTurnState) => CopilotTurnState, bornIn = generation): void {
  if (bornIn !== generation) return
  setCopilotState({ turn: next(copilotState().turn) })
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/**
 * Send a message and run the turn.
 *
 * Two properties callers depend on, neither obvious from the signature:
 *
 *  - **It never rejects.** A read-only workflow, a failed save, an insufficient
 *    balance, a dropped stream and the re-entry latch are all early returns or
 *    handled errors. A caller that needs to know whether a turn actually
 *    started must ASK — `copilotState().turn.userText` — because catching will
 *    catch nothing.
 *  - **The workflow is resolved HERE, not by the caller.** It reads the editor's
 *    current workflow and find-or-creates a thread on it. The home-page handoff
 *    therefore re-checks the workflow and thread immediately before calling
 *    this, and that check is only sound while nothing awaits between this
 *    function's entry and the `streaming: true` / `threadId` pin below. An
 *    `await` inserted above that point silently reopens a hole where a turn
 *    lands on the wrong workflow.
 */
export async function sendCopilotMessage(
  rawText: string,
  opts: { auto?: boolean } = {},
): Promise<void> {
  const state = copilotState()
  if (sending || state.streaming) return
  const text = rawText.trim()
  if (!text) return
  sending = true
  try {
    await send(rawText, opts, state)
  } finally {
    sending = false
  }
}

async function send(
  rawText: string,
  opts: { auto?: boolean },
  state: ReturnType<typeof copilotState>,
): Promise<void> {
  const text = rawText.trim()

  const wire = buildWireMessage(text, state.mentions)
  const workflow = useWorkflowStore.getState()
  if (workflow.isReadOnly) return

  // A workflow the user never saved has no row for `edit_workflow` to write to,
  // and unsaved edits would be clobbered by the copilot's own write. Both cases
  // have the same fix: flush first, and refuse rather than lose work.
  if (!workflow.workflowId || workflow.isDirty) {
    const { save, projectId } = copilotState().bridge
    if (!save || !projectId) {
      setCopilotState({ notice: tx(K.openEditorToSave) })
      return
    }
    // Resolved ONCE: the notice doubles as a sentinel across the await below,
    // and re-translating it there would miss after a mid-save language switch.
    const savingNotice = tx(K.saving)
    setCopilotState({ notice: savingNotice })
    // `save` RESOLVES with { success: false } on every real failure path
    // (remote conflict, write error, no project) — it does not throw. Reading
    // the result is the whole guard; a try/catch alone would let a failed save
    // fall through and hand the copilot a graph without the user's edits.
    const result = await save(projectId).catch(() => ({ success: false }) as CopilotSaveResult)
    if (copilotState().notice === savingNotice) setCopilotState({ notice: null })
    if (!result?.success) {
      setCopilotState({
        notice: tx(SAVE_FAILED_NOTICE.get(result?.error ?? "") ?? K.saveFailed),
      })
      return
    }
    // The user can type while the save is in flight; the flag, not the call, is
    // the invariant that the copilot and the canvas agree on one graph.
    if (useWorkflowStore.getState().isDirty) {
      setCopilotState({ notice: tx(K.changedWhileSaving) })
      return
    }
  }

  const workflowId = useWorkflowStore.getState().workflowId
  if (!workflowId) {
    setCopilotState({ notice: tx(K.saveFirst) })
    return
  }

  let threadId = state.threadId
  if (!threadId || state.workflowId !== workflowId) {
    try {
      // A thread is created on the FIRST send, not when the panel opens — a
      // user who only looks around should not leave threads behind.
      const handshake = await createCopilotThread({ workflowId })
      threadId = handshake.thread.id
      setCopilotState({ threadId, workflowId })
      // Find-or-create: only seed an EMPTY transcript for a thread that really
      // is new, or a race with the thread lookup blanks a real conversation.
      if (handshake.thread.userTurnCount === 0) {
        queryClient.setQueryData(queryKeys.copilot.thread(threadId), { thread: handshake.thread, messages: [] })
      }
      // The toggle works before a thread exists, so a preference set while the
      // panel was empty has to be pushed onto the freshly created thread.
      await syncRunSettings(threadId, handshake.thread)
    } catch (err) {
      setCopilotState({ notice: describeApiError(err) })
      return
    }
  }

  controller = new AbortController()
  const bornIn = generation
  // A run the panel is still following outlives the turn that proposed it: its
  // outcome is what Auto's fix loop reacts to, and its card carries the only
  // Stop the panel offers. Clearing it here would silently drop both.
  const following = copilotState().runPhase === "running" && copilotState().executionId !== null
  setCopilotState({
    turn: startTurn(text, Date.now()),
    streaming: true,
    ...(following ? {} : { runPhase: "idle" as const, executionId: null }),
    autoRunCount: 0,
    autoFixChain: opts.auto ? copilotState().autoFixChain + 1 : 0,
    // NOT lastReportedExecutionId: only starting a new run (or discarding the
    // one being followed) may re-open reporting. Clearing it here would let a
    // panel remount report the same failed execution again — and in Auto mode
    // that is another paid turn.
    proposalDismissed: false,
    activityCollapsed: false,
    notice: null,
    insufficient: null,
    draft: "",
    mentions: [],
  })
  useCopilotUiStore.getState().setTurnActive(true)

  try {
    const headers = await getAuthHeaders()
    const stream = streamRequest<CopilotStreamEvent>(`/v1/copilot/threads/${encodeURIComponent(threadId)}/messages`, {
      body: {
        message: wire,
        baseVersion: useWorkflowStore.getState().loadedVersion ?? undefined,
        // The guard-time ceiling hint; the server's thread row stays authoritative.
        tier: copilotState().modelTier,
        // The language the person is reading the panel in, read live at send
        // time (not the profile column) — the copilot answers in it.
        locale: useLocaleStore.getState().locale,
      },
      baseUrl: runtimeApiUrl(),
      headers,
      signal: controller.signal,
    })
    for await (const event of stream) {
      if (bornIn !== generation) break
      // `create_workflow` edits the workflow it just made, and that edit emits
      // a `workflow_updated` carrying the NEW id — mid-turn, while the user is
      // looking at a different canvas. Dropped here, at the one point both the
      // reducer and `onEvent` read from, because both would get it wrong in
      // their own way: the reducer would describe the open workflow as having
      // gained nodes it never gained (and the auto-layout that follows would
      // rearrange it), and `onEvent` would try to reconcile the open canvas to
      // a version number belonging to another row entirely.
      if (isForeignWorkflowUpdate(event, workflowId)) continue
      apply((turn) => reduceTurn(turn, event), bornIn)
      await onEvent(event, workflowId)
    }
    // A stream can end without a terminal event (dropped connection). Do not
    // leave the composer locked behind a turn that is no longer arriving.
    if (copilotState().turn.status === "streaming") {
      apply((turn) => ({ ...turn, status: "cancelled" }), bornIn)
    }
  } catch (err) {
    handleStreamError(err, bornIn)
  } finally {
    controller = null
    if (bornIn === generation) {
      setCopilotState({ streaming: false })
      tidyCanvasAfterBuild(workflowId)
    }
    useCopilotUiStore.getState().setTurnActive(false)
    queryClient.invalidateQueries({ queryKey: queryKeys.copilot.thread(threadId) })
    queryClient.invalidateQueries({ queryKey: queryKeys.credits.all })
    // The turn spent credits; the hosted header's balance is its own (`invalidateBalance`).
    dispatchAccountChanged()
  }
}

/**
 * Lay the graph out once the copilot has finished adding to it.
 *
 * The server positions new nodes on a fixed 340×280 grid, which cannot be
 * right: a node here is a media card between 200 and 650px, so a large build
 * lands as an overlapping pile the user has to untangle with Tidy Up by hand.
 * Only the browser knows the rendered sizes, so only the browser can fix it —
 * this asks for the SAME size-aware ELK pass that Tidy Up and the Studio-import
 * layout already run (`needsAutoLayout`), rather than a second implementation.
 *
 * Only when nodes were ADDED. A turn that merely retyped a prompt must not
 * rearrange a canvas the user laid out by hand, and re-running the layout on an
 * unchanged graph moves nodes for no reason.
 */
function tidyCanvasAfterBuild(workflowId: string): void {
  const added = copilotState().turn.update?.addedNodeIds.length ?? 0
  if (added === 0) return
  // The user may have moved on while the turn was finishing; laying out a
  // workflow they are no longer looking at would be a surprise edit.
  if (useWorkflowStore.getState().workflowId !== workflowId) return
  useWorkflowStore.getState().setNeedsAutoLayout(true)
}

/**
 * An update about a workflow this turn is not attached to.
 *
 * `workflow_created` is deliberately NOT foreign: it is ABOUT another
 * workflow by design, and the panel wants it.
 */
function isForeignWorkflowUpdate(event: CopilotStreamEvent, workflowId: string): boolean {
  return event.type === "workflow_updated" && event.data.workflowId !== workflowId
}

async function onEvent(event: CopilotStreamEvent, workflowId: string): Promise<void> {
  // The editor navigated to a different workflow mid-turn. Stop rather than
  // reconcile another workflow's version onto this canvas. Guarding on the id
  // captured at send time is an invariant; an unmount hook would not be one,
  // since the panel unmounts on an ordinary tab switch too.
  if (useWorkflowStore.getState().workflowId !== workflowId) {
    controller?.abort()
    return
  }
  if (event.type === "metadata") {
    // Remembered past the end of the stream: it is how the panel later tells
    // its own unfinished turn from another tab's.
    setCopilotState({ lastTurnId: event.data.turnId })
    copilotState().setRunSettings(
      event.data.runMode,
      event.data.autoRunLimitCredits,
      event.data.allowPublishing,
      event.data.modelTier,
    )
    return
  }
  if (event.type === "workflow_updated") {
    const outcome = await ensureCanvasVersion(workflowId, event.data.version, controller?.signal)
    if (outcome === "dirty" || outcome === "failed") {
      setCopilotState({ notice: tx(K.canvasBehind) })
    }
    return
  }
  if (event.type === "run_proposed") {
    onProposal(event.data)
  }
}

function onProposal(proposal: CopilotRunProposal): void {
  const { bridge, autoRunCount, runMode, autoRunLimit, runPhase } = copilotState()

  // A single assistant message can carry two `run_workflow` calls, and the
  // loop dispatches every tool block before it ends the turn — so two
  // proposals can arrive one microtask apart. `runPhase` is the ONLY signal
  // that moves synchronously: `bridge.isRunning` is a React round-trip and is
  // still false when the second proposal lands. Read it BEFORE the reset write
  // below, or a second execution starts on the same graph — billed, invisible,
  // and unreachable by Stop, which can only follow one execution id.
  if (runPhase === "running") return

  setCopilotState({ runPhase: "proposed" })
  if (runMode !== "auto") return

  // A single-node proposal is priced as ONE node. Auto compares the number
  // the user set a ceiling on against what will actually be spent — the
  // whole-graph estimate would refuse cheap single-node runs on a big canvas
  // and, worse, could let an expensive one through on a small one. A whole
  // run is compared at what it can hold, the figure its balance check reads.
  const node = proposal.node
  const nodeEstimate = node ? (bridge.estimateNode?.(node.id) ?? null) : null
  const estimate = nodeEstimate ? nodeEstimate.credits : bridge.creditHold
  const unchecked = nodeEstimate ? nodeEstimate.unchecked : bridge.estimateUnchecked

  const canAuto =
    (node ? bridge.runNode !== null : bridge.run !== null) &&
    // The estimate is recomputed asynchronously and holds the PREVIOUS graph's
    // number while it refetches — which is exactly the moment a proposal
    // arrives, since the copilot proposes right after it adds nodes. Never
    // decide to spend against a price that is not demonstrably this graph's.
    estimateIsCurrent(bridge) &&
    // A UGC price still on its way, or not to be had: the card asks the person
    // instead of spending against a figure the server has not checked.
    unchecked === null &&
    // Secondary, and slower: the editor's own view of whether a run is live.
    !bridge.isRunning &&
    autoRunCount < MAX_AUTO_RUNS_PER_TURN &&
    estimate <= autoRunLimit
  if (canAuto) startProposedRun()
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

/**
 * Start the proposed run. `skipConfirm` because the proposal card IS the
 * confirmation — the editor's own dialog would be a second one.
 */
/**
 * Is the proposed node still the node that was proposed?
 *
 * A proposal outlives the graph it was made against: the user can edit,
 * retype or delete a node between reading the card and pressing Run, and
 * `edit_workflow` can change an existing node's TYPE. Running "the node with
 * that id" without checking would spend credits on something the card does
 * not describe.
 *
 * Both halves are needed. The version alone misses nothing the user did (it
 * moves on every save) but the TYPE is what makes the failure silent when it
 * happens: same id, different node, card unchanged.
 */
function proposedNodeIsIntact(node: CopilotRunProposalNode): boolean {
  const store = useWorkflowStore.getState()
  if (store.loadedVersion !== node.graphVersion) return false
  const live = store.nodes.find((n: { id: string }) => n.id === node.id)
  return Boolean(live) && (live as { type?: string }).type === node.type
}

/** Start the single-node run a card proposed, or say why not. */
function startProposedNodeRun(node: CopilotRunProposalNode): void {
  const { bridge } = copilotState()
  if (!bridge.runNode) return
  // The canvas check comes FIRST and it matters which way round: a moved
  // version also makes the estimate stale, so checking the price first would
  // answer "still pricing" to a user whose real problem is that the card no
  // longer describes their canvas — the wrong diagnosis, and one they would
  // retry into forever.
  if (!proposedNodeIsIntact(node)) {
    copilotState().dismissProposal()
    setCopilotState({ notice: tx(K.nodeRunStale) })
    return
  }
  // The card shows a price and this click agrees to spend it. A price computed
  // for a different graph is not this one's.
  if (!estimateIsCurrent(bridge)) {
    setCopilotState({ notice: tx(K.estimateStale) })
    return
  }
  // A single-node run has no execution to follow: the canvas owns its
  // progress and its Stop, and the copilot's auto fix-loop stays
  // workflow-level. So the card's job ends here — leaving the panel on a
  // "Running" state it could never resolve would be the lie. Dismissed at
  // once, so a second press meanwhile (a price on its way, a confirmation
  // open) starts nothing; "Running" is said only once the run is under way.
  copilotState().dismissProposal()
  void Promise.resolve(bridge.runNode(node.id, { skipConfirm: true })).then((result) => {
    if (result?.started) {
      setCopilotState({ notice: tx(K.nodeRunStarted, { label: node.label }) })
      return
    }
    if (result?.reason === "unrunnable") {
      setCopilotState({ notice: tx(K.nodeRunFailed) })
      return
    }
    // The person declined the confirmation (their own Cancel says nothing more), or the click was
    // one already being priced: the card comes back while it is still the proposal.
    if (copilotState().turn.proposal?.node?.id === node.id) {
      setCopilotState({ runPhase: "proposed", proposalDismissed: false, notice: null })
    }
  })
}

export function startProposedRun(): void {
  const { bridge, runPhase, turn } = copilotState()
  const node = turn.proposal?.node
  if (node) {
    startProposedNodeRun(node)
    return
  }
  // `runPhase` first: it is synchronous, so it also catches a double-click on
  // the card's Run button, which `bridge.isRunning` would be too slow for.
  if (!bridge.run || runPhase === "running" || bridge.isRunning) return
  setCopilotState({
    runPhase: "running",
    executionId: null,
    lastReportedExecutionId: null,
    autoRunCount: copilotState().autoRunCount + 1,
    proposalDismissed: false,
  })
  // The editor answers with the execution it started, or null if it bailed —
  // not enough credits, nothing executable, a declined confirm, a failed start.
  // Inferring this from `bridge.isRunning` does not work: React has not
  // flushed the bail's `setIsRunning(false)` by the time this resolves, so the
  // panel would sit on "Running" with no Stop and no execution to follow.
  void Promise.resolve(bridge.run({ skipConfirm: true })).then((result) => {
    if (copilotState().runPhase !== "running") return
    if (result?.executionId) {
      noteExecutionStarted(result.executionId)
      return
    }
    setCopilotState({ runPhase: "proposed" })
  })
}

/**
 * Declining a run is a local dismiss, not a message. Posting "[run] declined"
 * would spend a full paid turn to tell the model something the next turn's
 * context preamble already states.
 */
export function skipProposedRun(): void {
  copilotState().dismissProposal()
}

/**
 * The panel reports how the execution it started ended.
 *
 * Deduped in the STORE, not in the caller: the panel unmounts on an ordinary
 * editor-tab switch, so a component-local ref would let a remount report the
 * same execution again — and in Auto mode that means paying for another turn.
 */
export function reportRunOutcome(executionId: string, status: "succeeded" | "failed"): void {
  const state = copilotState()
  if (state.lastReportedExecutionId === executionId) return
  setCopilotState({ runPhase: status, lastReportedExecutionId: executionId })

  // Only a FAILURE in Auto mode continues on its own — that is the fix loop the
  // feature exists for. A success needs no paid round-trip to confirm itself.
  if (status !== "failed" || state.runMode !== "auto" || state.streaming) return
  if (state.autoFixChain >= MAX_AUTO_FIX_CHAIN) {
    setCopilotState({ notice: tx(K.autoFixExhausted) })
    return
  }
  void sendCopilotMessage(tx(K.fixItMessage), { auto: true })
}

/** Stop following an execution — the user discarded it, so its outcome is not news. */
export function clearRunFollow(): void {
  setCopilotState({ runPhase: "idle", executionId: null, lastReportedExecutionId: null })
}

export function noteExecutionStarted(executionId: string): void {
  if (copilotState().runPhase === "running") setCopilotState({ executionId })
}

/** Polling gave up (the execution is gone). Say so rather than sit on "Running". */
export function abandonRunFollow(notice: string): void {
  if (copilotState().runPhase !== "running") return
  setCopilotState({ runPhase: "idle", executionId: null, lastReportedExecutionId: null, notice })
}

/** An estimate is only usable if it was computed for the graph on screen right now. */
function estimateIsCurrent(bridge: CopilotEditorBridge): boolean {
  if (bridge.estimateStale) return false
  const loaded = useWorkflowStore.getState().loadedVersion
  return bridge.estimateVersion !== null && bridge.estimateVersion === loaded
}

/** Ask mode, or a user who wants the fix loop on demand. */
export function askForFix(): void {
  void sendCopilotMessage(tx(K.fixItMessage))
}

// ---------------------------------------------------------------------------
// Stopping and teardown
// ---------------------------------------------------------------------------

export async function stopCopilotTurn(): Promise<void> {
  const { threadId, streaming } = copilotState()
  if (!streaming) return
  controller?.abort()
  if (threadId) {
    // Replica-safe: the local abort only reaches THIS server, the flag reaches
    // whichever one is actually running the loop.
    try {
      await cancelCopilotTurn(threadId)
    } catch {
      // The turn is already finishing; the local abort is enough.
    }
  }
}

/** The editor unmounted, or a different workflow loaded. */
export function teardownCopilot(workflowId: string | null): void {
  generation += 1
  controller?.abort()
  controller = null
  useCopilotUiStore.getState().setTurnActive(false)
  useCopilotStore.setState({ streaming: false, turn: EMPTY_TURN })
  copilotState().resetForWorkflow(workflowId)
}

/** Push a locally-set Ask/Auto preference onto a thread that does not have it yet. */
async function syncRunSettings(threadId: string, thread: CopilotThread): Promise<void> {
  const { runMode, autoRunLimit } = copilotState()
  if (thread.runMode === runMode && thread.autoRunLimitCredits === autoRunLimit) return
  try {
    await updateCopilotThread(threadId, { runMode, autoRunLimitCredits: autoRunLimit, modelTier: copilotState().modelTier })
  } catch {
    // Not worth failing the send over — the turn still runs in the mode the
    // server has, and the metadata event will correct the UI.
    copilotState().setRunSettings(thread.runMode, thread.autoRunLimitCredits, thread.allowPublishing, thread.modelTier)
  }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

function handleStreamError(err: unknown, bornIn: number): void {
  if (bornIn !== generation) return
  if (err instanceof DOMException && err.name === "AbortError") {
    apply((turn) => ({ ...turn, status: "cancelled" }), bornIn)
    return
  }
  if (err instanceof SseHttpError) {
    const body = parseErrorBody(err.message)
    if (err.status === 402) {
      // A deployment's external wallet that said why, or offered a step: the
      // banner says so (the same reader as every other request's 402).
      const walletRefusal = walletRefusalOfEnvelope(body)
      setCopilotState({
        insufficient: {
          required: numberOr(body.required, 0),
          // Track A (D10) names it `remaining`; the older pool 402 names the
          // same figure `balance`. One banner, either word.
          balance: numberOr(body.balance ?? body.remaining, 0),
          code: String(body.code ?? ""),
          ...(walletRefusal ? { walletRefusal } : {}),
        },
      })
      apply((turn) => ({ ...turn, status: "failed", error: null }), bornIn)
      return
    }
    apply(
      (turn) => ({
        ...turn,
        status: "failed",
        error: {
          code: String(body.code ?? "request_failed"),
          message: String(body.message ?? tx(K.turnStartFailed)),
        },
      }),
      bornIn,
    )
    return
  }
  apply(
    (turn) => ({
      ...turn,
      status: "failed",
      error: { code: "network_error", message: tx(K.connectionLost) },
    }),
    bornIn,
  )
}

/** `SseHttpError` folds the response body into its message; dig it back out. */
function parseErrorBody(message: string): Record<string, unknown> {
  const start = message.indexOf("{")
  if (start === -1) return {}
  try {
    const parsed = JSON.parse(message.slice(start)) as Record<string, unknown> & {
      error?: Record<string, unknown>
    }
    // Both shapes at once. The pool 402 puts its figures INSIDE `error`; the
    // Track A allowance 402 (D10) puts `required`/`remaining` BESIDE it, and
    // reading only the inner object dropped them silently — the banner then
    // told the user the turn needed 0 and they had 0. Inner keys win, so
    // `code` and `message` are exactly what they were.
    return { ...parsed, ...(parsed.error ?? {}) }
  } catch {
    return {}
  }
}

function describeApiError(err: unknown): string {
  if (err instanceof CopilotApiError) return err.message
  return tx(K.threadStartFailed)
}

/**
 * Turn the persistence layer's error codes into something a person can act on.
 * Holds KEYS, translated where the notice is written — a map of sentences here
 * would freeze them in whatever language the module first loaded in.
 */
const SAVE_FAILED_NOTICE = new Map<string, MessageKey>([
  ["remote_conflict", K.saveRemoteConflict],
  ["not_writable", K.saveNotWritable],
  ["Empty workflow", K.saveEmptyWorkflow],
  ["No project ID", K.saveNoProject],
])

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}
