// @reads-none talks to the database and Redis; reads no repo file
import { hasCredits } from "./config.js"
import { adoptReservation, markReserved, reservationTag, takeReservation, wasReserved } from "./large-upload-claim.js"
import { reserveFileStorage, reserveNamedFileStorage, returnFileStorage } from "./upload-storage-ledger.js"
import { findUploadedMedia, reserveUploadStorage, storageLimitBody, type StorageLimitBody } from "./upload-media.js"
import { refundStorage } from "../utils/file-validation.js"

/**
 * The large-upload lane's storage for one file, reserved and returned once
 * however many runs of `/complete` take part (`lib/large-upload-complete.ts`):
 * a run that stopped and the run that took its work over must count the file
 * once, and only a run whose file was never recorded may give it back — and
 * remove the file.
 *
 * LEDGER (where storage is counted): the reservation is a database row keyed
 * by the file's Media id (`lib/upload-storage-ledger.ts`, migration 983). The
 * database decides everything after the reservation: a second reserve counts
 * nothing, a return happens once and only while no Media row has the id, and
 * the Media insert takes the reservation over.
 *
 * MARKER (where no storage is counted per file): the account-total RPCs,
 * with a Redis marker that carries the owning run's tag. A run that takes the
 * work over adopts the reservation by rewriting the tag, so only the run that
 * holds it may return it (and remove the file).
 */

export type ReserveOutcome =
  /** Reserved now, or already held by an earlier run of this file: carry on and record. */
  | { readonly kind: "ok" }
  /** The file is already a Media file: answer it as it is. */
  | { readonly kind: "recorded" }
  /** It does not fit. Nothing was counted, and nothing names the file. */
  | { readonly kind: "refused"; readonly body: StorageLimitBody }
  /**
   * Another run gave the file up (its storage returned, its file removed): do not record it. `taken`: the id's record
   * is gone while another Media row still names the object at its key, so nothing may be joined there.
   */
  | { readonly kind: "given-up"; readonly taken?: true }
  /** An earlier file under the same id is being released (deleted, then given back): ask again in a moment. */
  | { readonly kind: "busy" }

export interface FileReservation {
  /** Reserve the file's storage (once across runs). */
  reserve(): Promise<ReserveOutcome>
  /**
   * Reserve the file's declared size BEFORE its parts are joined, so every joined object has a reservation row the
   * hourly cleanup can find, and a file that does not fit is never joined. Null where that is not possible (the
   * marker, or the database without migration 988): the caller keeps the order it had (join, then {@link reserve}).
   * A later {@link reserve} of the same file answers `ok` (held).
   */
  reserveBeforeJoin(): Promise<ReserveOutcome | null>
  /**
   * Give back this run's reservation, when it may. True when it did and
   * nothing names the file, so the caller may remove it; false when another
   * run owns it now, or a Media row has the file, or nothing was reserved.
   */
  giveBack(): Promise<boolean>
  /** The record was already there (another run wrote it): give back only what this run counted that the record does not own. */
  afterDuplicate(): Promise<void>
  /**
   * The record under this file's id names another object. `byDirectRoute`: `POST /v1/upload` wrote it (the
   * same Idempotency-Key's file, which counted its own bytes). On the ledger the record took this id's
   * reservation over: what this run counted is returned directly, once, but only when the direct route wrote
   * the record; a record the lane wrote owns that reservation (as after a duplicate). On the marker this run's
   * reservation (reserved or adopted) is given back once, whoever wrote the record.
   */
  giveBackForOtherRecord(byDirectRoute: boolean): Promise<void>
  /**
   * Whether removing the file must be decided by `giveBack` (true) rather than by holding the work alone. The
   * ledger always decides (an earlier run's reservation, or this run's whose answer was lost, may exist); the
   * marker decides once this run holds a reservation.
   */
  decidesRemoval(): boolean
  /**
   * Whether the file's Media id can no longer be recorded under: on the ledger, once its storage was given back
   * (a Media row under a returned id is refused). Never on the marker (keyed by the upload, not the id).
   */
  idGivenUp(): boolean
  /**
   * Whether this run's reservation names its upload (migration 988's reserve answered `reserved` or `held`): the Media
   * insert then names the upload too, since the database records an insert that names none under no named row.
   */
  namesUpload(): boolean
}

export interface ReservationInput {
  readonly userId: string
  readonly uploadId: string
  readonly assetId: string
  readonly sizeBytes: number
  /** Where the file is stored (the ledger keeps it, so an unfinished file can be found and released). */
  readonly objectKey: string
  /** The tag the upload wrote on its stored object (the ledger keeps it: a release deletes only that object). */
  readonly objectTag?: string
  /** This run's claim owner (the marker's tag). */
  readonly owner: string
  /** How long a marker is kept (ms). */
  readonly markerTtlMs: number
}

/** The reservation for this file: the database ledger where storage is counted (migration 983 required), the marker otherwise. */
export function fileReservation(input: ReservationInput): FileReservation {
  return hasCredits() ? ledgerReservation(input) : markerReservation(input)
}

function ledgerReservation(input: ReservationInput): FileReservation {
  /** This run's reserve counted the bytes (not another run's, not a record's). */
  let countedHere = false
  let returned = false
  let givenUp = false
  /** This run's reserve was answered `reserved` or `held` by the reserve that names the upload. */
  let named = false
  return {
    decidesRemoval: () => true,
    idGivenUp: () => givenUp,
    namesUpload: () => named,
    async reserveBeforeJoin() {
      const answer = await reserveNamedFileStorage(input.userId, input.assetId, input.sizeBytes, {
        uploadId: input.uploadId,
        objectKey: input.objectKey,
        objectTag: input.objectTag,
      })
      switch (answer) {
        case "reserved":
          countedHere = true
          named = true
          return { kind: "ok" }
        case "held":
          named = true
          return { kind: "ok" }
        case "recorded":
          return { kind: "recorded" }
        case "refunded":
          givenUp = true
          return { kind: "given-up" }
        case "taken":
          givenUp = true
          return { kind: "given-up", taken: true }
        case "busy":
        case "releasing":
          return { kind: "busy" }
        case "refused":
          return { kind: "refused", body: await storageLimitBody(input.userId, input.sizeBytes) }
        case "unavailable":
          return null
      }
    },
    async reserve() {
      // A reserve that throws may have been counted before its answer was lost: `giveBack` asks the ledger.
      const { answer, named: byName } = await reserveFileStorage(input.userId, input.assetId, input.sizeBytes, {
        uploadId: input.uploadId,
        objectKey: input.objectKey,
        objectTag: input.objectTag,
      })
      switch (answer) {
        case "reserved":
          countedHere = true
          named ||= byName
          return { kind: "ok" }
        case "held":
          named ||= byName
          return { kind: "ok" }
        case "recorded":
          return { kind: "recorded" }
        case "refunded":
          givenUp = true
          return { kind: "given-up" }
        case "taken":
          givenUp = true
          return { kind: "given-up", taken: true }
        case "busy":
        case "releasing":
          return { kind: "busy" }
        case "refused":
          // The same refusal body every upload lane answers.
          return { kind: "refused", body: await storageLimitBody(input.userId, input.sizeBytes) }
      }
    },
    async giveBack() {
      // Only this upload's reservation: another upload's under the same id (it may be recording now) is never returned.
      if ((await returnFileStorage(input.userId, input.assetId, input.uploadId)) !== true) return false
      givenUp = true
      // Given back: the ledger saw no Media row, and none can be written now. Checked again all the same.
      return (await findUploadedMedia(input.userId, input.assetId).catch(() => "unknown" as const)) === null
    },
    async afterDuplicate() {
      // The Media row took the reservation over: nothing to give back.
    },
    async giveBackForOtherRecord(byDirectRoute) {
      if (!byDirectRoute || !countedHere || returned) return
      returned = true
      await refundStorage(input.userId, input.sizeBytes)
    },
  }
}

function markerReservation(input: ReservationInput): FileReservation {
  /** This run's tag on the marker, once it reserved or adopted the storage. */
  let tag: string | null = null
  let reservedHere = false
  return {
    decidesRemoval: () => tag !== null,
    idGivenUp: () => false,
    namesUpload: () => false,
    reserveBeforeJoin: async () => null,
    async reserve() {
      const adopted = reservationTag("adopted", input.owner)
      if (await wasReserved(input.uploadId)) {
        // An earlier run reserved it: take it over (it can no longer return it).
        if (await adoptReservation(input.uploadId, adopted, input.markerTtlMs)) {
          tag = adopted
          return { kind: "ok" }
        }
      }
      const refusal = await reserveUploadStorage(input.userId, input.sizeBytes)
      if (refusal) return { kind: "refused", body: refusal }
      reservedHere = true
      tag = reservationTag("reserved", input.owner)
      await markReserved(input.uploadId, tag, input.markerTtlMs).catch(() => undefined)
      return { kind: "ok" }
    },
    async giveBack() {
      if (tag === null) return false
      // The marker cannot see a Media row: ask first, and give nothing back unless no row has the file.
      const row = await findUploadedMedia(input.userId, input.assetId).catch(() => "unknown" as const)
      if (row !== null) return false
      // Only while the marker is still this run's: a run that took the work over owns it now.
      if (!(await takeReservation(input.uploadId, tag).catch(() => false))) return false
      await refundStorage(input.userId, input.sizeBytes)
      return true
    },
    async afterDuplicate() {
      if (!reservedHere || tag === null) return
      if (await takeReservation(input.uploadId, tag).catch(() => false)) await refundStorage(input.userId, input.sizeBytes)
    },
    async giveBackForOtherRecord() {
      // The record does not own the marker's reservation: this run's (reserved or adopted) goes back, once
      // (taking the tag off the marker is what makes it once).
      if (tag === null) return
      if (await takeReservation(input.uploadId, tag).catch(() => false)) await refundStorage(input.userId, input.sizeBytes)
    },
  }
}
