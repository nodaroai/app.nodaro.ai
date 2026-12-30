import { columnKey, mayRemain, planFor, type InventoryRow } from "./columns.js"
import {
  MANUAL_STEPS,
  REFUSAL_MESSAGE,
  SELF_CONFIRM_WORD,
  SELF_REFUSAL_MESSAGE,
  type DbLine,
  type ErasureDeps,
  type ErasurePreview,
  type ErasureResult,
  type OutsideCopies,
  type Refusal,
  type RefusalCode,
  type TargetAccount,
} from "./types.js"

/**
 * Erasing one account and everything it holds (a GDPR erasure request), in
 * this order, each step before the account's deletion re-runnable:
 *
 *   1. refusals: oneself, an admin, the owner/operators, the deployment's
 *      payer, a typed email that is not the account's, a legal hold, a live
 *      subscription, a row the erase does not know how to remove, and a
 *      database answer that could not be read in full;
 *   2. sign-in blocked, so nothing new is written while the erase runs;
 *   3. stored files, found while the rows naming them still exist;
 *   4. copies elsewhere: the Loops contact, a Stripe customer that never paid,
 *      trained models at Replicate, voices at ElevenLabs;
 *   5. the rows the database would refuse or keep with personal fields
 *      (`columns.ts`);
 *   6. the auth user, through the Auth admin API: the cascade removes the rest;
 *   7. what the cascade could not reach: rows left by a parent that stays,
 *      social tokens revoked at the network, the browsers' anonymous visits,
 *      the address waiting for the nightly segment clear;
 *   8. the check: no auth user, and every column at zero rows except the ones
 *      kept on purpose. A count that could not be read is a failure.
 *
 * A step before 6 that fails stops the erase there: the account still exists,
 * its sign-in stays blocked, and running it again carries on. Running it on an
 * account that is gone finishes 7 and 8 and answers "already erased" when
 * there was nothing left.
 *
 * The audit line keeps the account id and what was done, never the email.
 */

const lineOf = (r: InventoryRow): DbLine => ({
  column: columnKey(r.table_schema, r.table_name, r.column_name),
  rows: r.row_count,
  error: r.error,
  plan: planFor(r),
})

const refusal = (code: RefusalCode, columns?: readonly string[]): Refusal =>
  columns ? { code, message: REFUSAL_MESSAGE[code], columns } : { code, message: REFUSAL_MESSAGE[code] }

const normalizeEmail = (s: string): string => s.trim().toLowerCase()

/** The email the admin must type: the auth user's, else the profile's. Null for an account with none (the id is typed then). */
export function confirmationTarget(target: TargetAccount, userId: string): string {
  return target.authUser?.email ?? target.profile?.email ?? userId
}

const exists = (t: TargetAccount): boolean => t.authUser !== null || t.profile !== null

/** The refusals from the database's answer: rows nothing here removes, and counts that could not be read. */
function rowRefusals(lines: readonly DbLine[]): Refusal[] {
  const unreadable = lines.filter((l) => l.rows === null).map((l) => l.column)
  const blocking = lines.filter((l) => l.plan.kind === "blocker" && (l.rows ?? 0) > 0).map((l) => l.column)
  return [
    ...(unreadable.length > 0 ? [refusal("inventory_unreadable", unreadable)] : []),
    ...(blocking.length > 0 ? [refusal("blocked_by_rows", blocking)] : []),
  ]
}

/** Everything that refuses this erase, in order (the email is checked only when one was typed). */
async function refusals(deps: ErasureDeps, adminId: string, userId: string, lines: readonly DbLine[], typed: string | null, target: TargetAccount): Promise<Refusal[]> {
  const out: Refusal[] = []
  const role = await deps.roleRefusal(adminId, userId)
  if (role) out.push(refusal(role))
  if (typed !== null && normalizeEmail(typed) !== normalizeEmail(confirmationTarget(target, userId))) out.push(refusal("confirmation_mismatch"))
  if (await deps.legalHold(userId)) out.push(refusal("legal_hold"))
  if (await deps.liveSubscription(userId)) out.push(refusal("live_subscription"))
  return [...out, ...rowRefusals(lines)]
}

/** What remains after an erase that should not: unreadable counts, and rows of a column not kept on purpose. */
function leftovers(lines: readonly DbLine[]): string[] {
  return lines.flatMap((l) => {
    if (l.rows === null) return [`${l.column}: could not be counted (${l.error ?? "unknown error"})`]
    if (l.rows > 0 && !mayRemain(l.plan)) return [`${l.column}: ${l.rows} row(s) still name the account`]
    return []
  })
}

function keptLines(lines: readonly DbLine[]): string[] {
  return lines.flatMap((l) => {
    if ((l.rows ?? 0) === 0) return []
    const p = l.plan
    if (p.kind === "retained" || p.kind === "unlinked" || p.kind === "unlink_first" || p.kind === "scrub_first") {
      return [`${l.column} (${l.rows}): ${p.reason}`]
    }
    return []
  })
}

/** The read-only preview: what would be removed, what kept, what refuses. Never writes. */
export async function previewErasure(deps: ErasureDeps, adminId: string, userId: string): Promise<ErasurePreview> {
  const target = await deps.readTarget(userId)
  const lines = (await deps.inventory(userId)).map(lineOf)
  if (!exists(target)) {
    const files = await deps.remainingFiles(userId).catch(() => 1)
    const left = [...leftovers(lines), ...(files > 0 ? ["files"] : [])]
    return {
      userId,
      state: left.length === 0 ? "already_erased" : "ready",
      confirmWith: "id",
      refusals: [],
      database: lines.filter((l) => (l.rows ?? 1) > 0),
      storage: null,
      thirdParties: null,
      manualSteps: MANUAL_STEPS,
    }
  }
  const refused = await refusals(deps, adminId, userId, lines, null, target)
  const storage = await deps.planStorage(userId)
  const outside = await deps.outsideCopies(userId)
  return {
    userId,
    state: refused.length > 0 ? "refused" : "ready",
    confirmWith: (target.authUser?.email ?? target.profile?.email) ? "email" : "id",
    refusals: refused,
    database: lines.filter((l) => (l.rows ?? 1) > 0),
    storage: { folders: storage.prefixes.length, files: storage.keys.length, editorFiles: storage.editorKeys.length, keptShared: storage.keptShared },
    thirdParties: {
      loopsConfigured: deps.loopsConfigured(),
      stripeCustomerId: outside.stripeCustomerId,
      everPaid: outside.everPaid,
      socialConnections: outside.connections.length,
      trainedModels: outside.characters.length,
      providerVoices: outside.voiceIds.length,
      visitorIds: outside.visitorIds.length,
    },
    manualSteps: MANUAL_STEPS,
  }
}

class Stop extends Error {}

const refusedResult = (userId: string, refused: readonly Refusal[]): ErasureResult =>
  ({ userId, status: "refused", refusals: refused, done: [], kept: [], problems: [], manualSteps: MANUAL_STEPS })

/** Erases the account. `typedEmail` is the admin's confirmation (the account's email, or its id when it has none). */
export async function eraseAccount(deps: ErasureDeps, adminId: string, userId: string, typedEmail: string): Promise<ErasureResult> {
  const target = await deps.readTarget(userId)
  if (!exists(target)) return finishGone(deps, userId, null)

  const before = (await deps.inventory(userId)).map(lineOf)
  const refused = await refusals(deps, adminId, userId, before, typedEmail, target)
  if (refused.length > 0) return refusedResult(userId, refused)
  return runErase(deps, userId, target, before, { self: false })
}

/**
 * The person deleting their own account (Settings, Danger zone). They typed
 * DELETE; an admin account, the owner/operators, the deployment payer and an
 * account under legal hold are refused (they contact support). A live
 * subscription does not refuse: it is cancelled at Stripe first, with no
 * proration, because they asked for everything to go. A run that stops before
 * the deletion lifts its own sign-in block, so they can sign in and try again.
 */
export async function eraseOwnAccount(deps: ErasureDeps, userId: string, typed: string): Promise<ErasureResult> {
  if (typed !== SELF_CONFIRM_WORD) return refusedResult(userId, [selfRefusal("confirmation_mismatch")])
  const target = await deps.readTarget(userId)
  if (!exists(target)) return finishGone(deps, userId, "self")

  const before = (await deps.inventory(userId)).map(lineOf)
  const out: Refusal[] = []
  const role = await deps.selfRoleRefusal(userId)
  if (role) out.push(selfRefusal(role))
  if (await deps.legalHold(userId)) out.push(selfRefusal("legal_hold"))
  out.push(...rowRefusals(before).map((r) => ({ ...r, message: SELF_REFUSAL_MESSAGE[r.code] ?? r.message })))
  if (out.length > 0) return refusedResult(userId, out)
  return runErase(deps, userId, target, before, { self: true })
}

const selfRefusal = (code: RefusalCode): Refusal => ({ code, message: SELF_REFUSAL_MESSAGE[code] ?? REFUSAL_MESSAGE[code] })

async function runErase(deps: ErasureDeps, userId: string, target: TargetAccount, before: readonly DbLine[], mode: { readonly self: boolean }): Promise<ErasureResult> {
  const actor = mode.self ? "self" : null
  const email = target.authUser?.email ?? target.profile?.email ?? null
  const done: string[] = []
  const kept: string[] = []
  const problems: string[] = []
  const step = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (err) {
      problems.push(`${what}: ${err instanceof Error ? err.message : String(err)}`)
      throw new Stop(what)
    }
  }

  let outside: OutsideCopies
  try {
    await step("Blocking sign-in", () => deps.blockSignIn(userId))
    done.push("Sign-in blocked for the duration of the erase.")

    if (mode.self && (await step("Reading the subscriptions", () => deps.liveSubscription(userId)))) {
      const n = await step("Cancelling the subscription", () => deps.cancelSubscriptions(userId))
      done.push(`Cancelled ${n} subscription(s) at Stripe, now and without proration.`)
    }

    // Read everything the cascade would make untraceable, before anything is deleted.
    outside = await step("Reading the copies held elsewhere", () => deps.outsideCopies(userId))
    const plan = await step("Finding the stored files", () => deps.planStorage(userId))

    const files = await step("Deleting the stored files", () => deps.deleteStorage(plan))
    done.push(`Deleted ${files.deleted} stored file(s) and ${files.editorDeleted} video-editor file(s).`)
    if (plan.keptShared > 0) kept.push(`${plan.keptShared} file(s) their rows name are also used by another account, so they stay for that account.`)
    if (files.kept > 0) kept.push(`${files.kept} file(s) were kept by the storage layer (a kept folder, or deletes are switched off on this deployment).`)
    if (files.failed.length > 0) problems.push(`${files.failed.length} file(s) could not be deleted now; the storage retry pass will try them again.`)
    if (files.editorFailed > 0) throw new Stop(`${files.editorFailed} video-editor file(s) could not be deleted`)

    if (deps.loopsConfigured()) {
      const loops = await step("Deleting the Loops contact", () => deps.deleteLoopsContact(email ? { email } : { userId }))
      done.push(loops.absent ? "Loops had no contact for them." : "Deleted their Loops contact.")
    }
    if (outside.stripeCustomerId && !outside.everPaid) {
      const id = outside.stripeCustomerId
      await step("Deleting the Stripe customer", () => deps.deleteStripeCustomer(id))
      done.push("Deleted their Stripe customer (they never paid).")
    } else if (outside.stripeCustomerId) {
      kept.push("They paid: their payment records stay as tax law requires (our ledger without their name, and Stripe's own customer, charges and invoices).")
    }
    for (const c of outside.characters) await step(`Deleting the trained model of character ${c.id}`, () => deps.deleteTrainedModel(userId, c))
    if (outside.characters.length > 0) done.push(`Deleted ${outside.characters.length} trained character model(s) at Replicate.`)
    for (const v of outside.voiceIds) {
      const gone = await step("Deleting a voice at ElevenLabs", () => deps.deleteProviderVoice(v))
      if (!gone) {
        problems.push("A voice at ElevenLabs could not be deleted.")
        throw new Stop("voice")
      }
    }
    if (outside.voiceIds.length > 0) done.push(`Deleted ${outside.voiceIds.length} voice(s) at ElevenLabs.`)

    for (const l of before) {
      if ((l.rows ?? 0) === 0) continue
      const p = l.plan
      if (p.kind !== "delete_first" && p.kind !== "unlink_first" && p.kind !== "scrub_first") continue
      const [schema, table, column] = l.column.split(".") as [string, string, string]
      await step(`Preparing ${l.column}`, () => deps.prepareColumn(schema, table, column, userId, p))
    }

    await step("Deleting the account", () => deps.deleteAuthUser(userId))
    done.push("Deleted the account; the database removed what hangs off it.")
  } catch (err) {
    if (!(err instanceof Stop)) throw err
    if (mode.self) await tryStep(problems, "Lifting the sign-in block so the erase can be tried again", () => deps.unblockSignIn(userId))
    const stopped: ErasureResult = { userId, status: "stopped", refusals: [], done, kept, problems, manualSteps: MANUAL_STEPS }
    await deps.audit(userId, auditPayload(stopped, null, actor))
    return stopped
  }

  // After the deletion nothing stops: each step is tried and its failure reported.
  for (const c of outside.connections) {
    try {
      await deps.revokeConnection(c)
    } catch (err) {
      problems.push(`Revoking ${c.platform} access: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (outside.connections.length > 0) done.push(`Asked ${outside.connections.length} social network(s) to revoke our access.`)
  await tryStep(problems, "Deleting the browsers' anonymous visits", () => deps.forgetVisitors(outside.visitorIds))
  if (email) await tryStep(problems, "Forgetting the address left for the segment clear", () => deps.forgetSegmentAddress(email))

  const result = await sweepAndCheck(deps, userId, done, [...kept, ...keptLines(before)], problems)
  await deps.audit(userId, auditPayload(result, outside.everPaid, actor))
  return result
}

async function tryStep(problems: string[], what: string, run: () => Promise<void>): Promise<void> {
  try {
    await run()
  } catch (err) {
    problems.push(`${what}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** Deletes what a parent row left behind, then checks that nothing but the kept columns names the account. */
async function sweepAndCheck(deps: ErasureDeps, userId: string, done: string[], kept: string[], problems: string[]): Promise<ErasureResult> {
  let lines = (await deps.inventory(userId)).map(lineOf)
  const toSweep = lines.filter((l) => l.plan.kind === "sweep_after" && (l.rows ?? 0) > 0)
  for (const l of toSweep) {
    const [schema, table, column] = l.column.split(".") as [string, string, string]
    await tryStep(problems, `Deleting what is left in ${l.column}`, () => deps.sweepColumn(schema, table, column, userId))
  }
  if (toSweep.length > 0) {
    done.push(`Deleted what was left in ${toSweep.length} table(s) the account's deletion did not reach.`)
    lines = (await deps.inventory(userId)).map(lineOf)
  }
  const target = await deps.readTarget(userId)
  const left = [
    ...(exists(target) ? ["The account still exists."] : []),
    ...leftovers(lines),
  ]
  try {
    const files = await deps.remainingFiles(userId)
    if (files > 0) left.push(`${files} file(s) are still in the account's own storage folders.`)
  } catch (err) {
    left.push(`The account's storage folders could not be checked: ${err instanceof Error ? err.message : String(err)}`)
  }
  const allProblems = [...problems, ...left]
  return {
    userId,
    status: allProblems.length === 0 ? "erased" : "erased_with_problems",
    refusals: [],
    done,
    kept,
    problems: allProblems,
    manualSteps: MANUAL_STEPS,
  }
}

/** An account already gone: finish what an earlier run left, and say so. */
async function finishGone(deps: ErasureDeps, userId: string, actor: "self" | null): Promise<ErasureResult> {
  const lines = (await deps.inventory(userId)).map(lineOf)
  let files = 0
  try {
    files = await deps.remainingFiles(userId)
  } catch {
    files = 1 // unknown counts as something to finish; the check below reports it
  }
  if (leftovers(lines).length === 0 && files === 0) {
    return { userId, status: "already_erased", refusals: [], done: [], kept: [], problems: [], manualSteps: MANUAL_STEPS }
  }
  const done: string[] = []
  const problems: string[] = []
  if (files > 0) {
    await tryStep(problems, "Deleting the files left in the account's folders", async () => {
      const plan = await deps.planStorage(userId)
      const out = await deps.deleteStorage(plan)
      done.push(`Deleted ${out.deleted} stored file(s) an earlier run left.`)
    })
  }
  if (deps.loopsConfigured()) await tryStep(problems, "Deleting the Loops contact", async () => void (await deps.deleteLoopsContact({ userId })))
  const result = await sweepAndCheck(deps, userId, done, [], problems)
  await deps.audit(userId, auditPayload(result, null, actor))
  return result
}

/** The audit line: the account id is the row's target; no email, no file names. `actor: "self"`: the person erased their own account. */
function auditPayload(result: ErasureResult, everPaid: boolean | null, actor: "self" | null): Record<string, unknown> {
  return {
    ...(actor ? { actor } : {}),
    status: result.status,
    everPaid,
    done: result.done,
    problems: result.problems.length,
  }
}
