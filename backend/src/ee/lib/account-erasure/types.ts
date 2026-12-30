import type { RemovedConnection } from "../../../services/social/revoke-connection.js"
import type { ColumnPlan, InventoryRow } from "./columns.js"
import type { StorageOutcome, StoragePlan } from "./storage.js"

/** Why an account is not erased. Each has its own sentence (`REFUSAL_MESSAGE`). */
export type RefusalCode =
  | "cannot_erase_self"
  | "target_is_admin"
  | "target_protected"
  | "payer_account_protected"
  | "confirmation_mismatch"
  | "legal_hold"
  | "live_subscription"
  | "blocked_by_rows"
  | "inventory_unreadable"

export const REFUSAL_MESSAGE: Record<RefusalCode, string> = {
  cannot_erase_self: "You cannot delete your own account.",
  target_is_admin: "Admins cannot be deleted. Change the role first.",
  target_protected: "The platform owner and operators cannot be deleted.",
  payer_account_protected: "This deployment's billing account cannot be deleted.",
  confirmation_mismatch: "The email you typed is not this account's email.",
  legal_hold: "This account holds files that are evidence of a complaint or under a restriction. Close the case or lift the restriction first.",
  live_subscription: "This account has a live subscription. Cancel it in billing first.",
  blocked_by_rows: "Something still points at this account that the erase cannot remove by itself (listed below).",
  inventory_unreadable: "What the database holds for this account could not be read in full, so nothing was deleted.",
}

/**
 * The same refusals, as the person deleting their own account reads them
 * (Settings, Danger zone). Only the codes a self-service erase can meet.
 */
export const SELF_REFUSAL_MESSAGE: Partial<Record<RefusalCode, string>> = {
  target_is_admin: "This account is an administrator account and cannot be deleted from Settings. Contact support.",
  target_protected: "This account cannot be deleted from Settings. Contact support.",
  payer_account_protected: "This account pays for this deployment and cannot be deleted from Settings. Contact support.",
  confirmation_mismatch: "Type DELETE to confirm.",
  legal_hold: "This account cannot be deleted right now. Contact support.",
  blocked_by_rows: "This account cannot be deleted from Settings. Contact support.",
  inventory_unreadable: "Your account could not be deleted right now. Nothing was deleted. Try again later.",
}

/** The word the person types to delete their own account. */
export const SELF_CONFIRM_WORD = "DELETE"

export interface Refusal {
  readonly code: RefusalCode
  readonly message: string
  /** For `blocked_by_rows` and `inventory_unreadable`: the columns, as `schema.table.column`. */
  readonly columns?: readonly string[]
}

/** One column of the database that names the account, with its rows and what the erase does with them. */
export interface DbLine {
  readonly column: string
  readonly rows: number | null
  readonly error: string | null
  readonly plan: ColumnPlan
}

export interface ThirdPartyPlan {
  /** Loops can be asked here (an API key is set). */
  readonly loopsConfigured: boolean
  readonly stripeCustomerId: string | null
  /** The account ever paid money: its payment records stay (tax law), only Stripe's customer stays too. */
  readonly everPaid: boolean
  readonly socialConnections: number
  /** Characters with a trained (or training) model at Replicate. */
  readonly trainedModels: number
  /** Voices at ElevenLabs that only this account's rows name. */
  readonly providerVoices: number
  /** Browsers (first-party visitor ids) the account signed in from. */
  readonly visitorIds: number
}

/** Kept elsewhere and NOT erasable from here: the admin asks for it by hand. */
export const MANUAL_STEPS = [
  "Microsoft Clarity keeps session recordings keyed by the account id; it has no deletion API. Ask Clarity support to delete that user id.",
  "Google Analytics 4 keeps events with the account id as user id. Delete that user id in GA4 (Admin, Data deletion requests, or the User Deletion API).",
  "Supabase Auth's own sign-in log (auth.audit_log_entries) keeps sign-in events until Supabase's own retention removes them.",
] as const

export interface ErasurePreview {
  readonly userId: string
  /** `already_erased`: no account, and nothing left that names it. */
  readonly state: "ready" | "refused" | "already_erased"
  /** What the admin types to confirm: the account's email, or its id when it has none (or is already gone). */
  readonly confirmWith: "email" | "id"
  readonly refusals: readonly Refusal[]
  readonly database: readonly DbLine[]
  readonly storage: {
    readonly folders: number
    readonly files: number
    readonly editorFiles: number
    /** Files the account's rows name that another account also uses: kept. */
    readonly keptShared: number
  } | null
  readonly thirdParties: ThirdPartyPlan | null
  readonly manualSteps: readonly string[]
}

export type ErasureStatus =
  /** The account is gone and the check found nothing left but what is kept on purpose. */
  | "erased"
  /** The account is gone, but the check after found something (listed). */
  | "erased_with_problems"
  /** A step before the account's deletion failed: sign-in is blocked, the account still exists; run again. */
  | "stopped"
  | "refused"
  | "already_erased"

export interface ErasureResult {
  readonly userId: string
  readonly status: ErasureStatus
  readonly refusals: readonly Refusal[]
  /** Plain sentences, in order, of what was done. */
  readonly done: readonly string[]
  /** What is kept on purpose, and why. */
  readonly kept: readonly string[]
  /** What went wrong (a stopped step, a failed check). */
  readonly problems: readonly string[]
  readonly manualSteps: readonly string[]
}

export interface TargetAccount {
  readonly authUser: { readonly id: string; readonly email: string | null } | null
  readonly profile: { readonly email: string | null; readonly role: string | null } | null
}

/** A social connection, as the social service gives its access back after the row is gone. */
export type Connection = RemovedConnection

export interface TrainedCharacter {
  readonly id: string
  readonly trainingInFlight: string | null
  readonly trained: boolean
}

/** What the erase reads of the outside world before the account goes. */
export interface OutsideCopies {
  readonly connections: readonly Connection[]
  readonly characters: readonly TrainedCharacter[]
  readonly voiceIds: readonly string[]
  readonly visitorIds: readonly string[]
  readonly stripeCustomerId: string | null
  readonly everPaid: boolean
}

/** Every read and write the erase makes, so the order and the checks are tested without a database. */
export interface ErasureDeps {
  readTarget(userId: string): Promise<TargetAccount>
  /** Self / payer / admin / owner refusal, as the block button refuses them; null when allowed. */
  roleRefusal(adminId: string, userId: string): Promise<RefusalCode | null>
  inventory(userId: string): Promise<readonly InventoryRow[]>
  legalHold(userId: string): Promise<boolean>
  liveSubscription(userId: string): Promise<boolean>
  /** Self-service: an admin, the owner/operators or the deployment payer (as for the admin erase, minus "oneself"). */
  selfRoleRefusal(userId: string): Promise<RefusalCode | null>
  /** Self-service: cancels every live subscription at Stripe now, no proration. The number cancelled. Throws on failure. */
  cancelSubscriptions(userId: string): Promise<number>
  outsideCopies(userId: string): Promise<OutsideCopies>
  loopsConfigured(): boolean
  planStorage(userId: string): Promise<StoragePlan>
  deleteStorage(plan: StoragePlan): Promise<StorageOutcome>
  /** Objects still in the account's own folders. */
  remainingFiles(userId: string): Promise<number>
  blockSignIn(userId: string): Promise<void>
  /** Lifts the erase's own sign-in block (a self-service erase that stopped: the person can sign in and try again). */
  unblockSignIn(userId: string): Promise<void>
  /** `absent`: there was no such contact. Throws when Loops could not be asked or refused. */
  deleteLoopsContact(who: { email: string } | { userId: string }): Promise<{ absent: boolean }>
  deleteStripeCustomer(customerId: string): Promise<void>
  /** Stops a training in flight and deletes the trained model. Throws on failure. */
  deleteTrainedModel(userId: string, character: TrainedCharacter): Promise<void>
  /** True when the voice is gone at the provider. */
  deleteProviderVoice(voiceId: string): Promise<boolean>
  /** Applies a `delete_first` / `unlink_first` / `scrub_first` plan to this column's rows. Throws on failure. */
  prepareColumn(schema: string, table: string, column: string, userId: string, plan: DbLine["plan"]): Promise<void>
  /** Deletes the rows of a `sweep_after` column still naming the account. Throws on failure. */
  sweepColumn(schema: string, table: string, column: string, userId: string): Promise<void>
  deleteAuthUser(userId: string): Promise<void>
  revokeConnection(connection: Connection): Promise<void>
  /** Deletes the visits of these browsers that no longer name an account. */
  forgetVisitors(visitorIds: readonly string[]): Promise<void>
  /** Deletes the address the profile's deletion left for the nightly segment clear (Loops contact is already gone). */
  forgetSegmentAddress(email: string): Promise<void>
  audit(userId: string, payload: Record<string, unknown>): Promise<void>
}

export type { InventoryRow, StoragePlan, StorageOutcome }
