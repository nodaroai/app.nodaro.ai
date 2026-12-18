import { judgeUrlsForRecording } from "../../../lib/key-ownership.js"
import { ADDRESS_REFUSALS, addressRefusalMessage, mediaAddressPath, type AddressRule, type MediaAddress } from "./project-addresses.js"
import { refuse } from "./refusal.js"

/**
 * WHOSE FILES A CONNECTED APP'S SAVE MAY NAME (decided 2026-12-18): only the
 * person's own. The address rule (`project-addresses.ts`, on the heavy-work
 * thread) says where a media file is: on this deployment's storage. This asks,
 * on the request thread once that rule has passed, whose it is, for every
 * media address the save ADDS: one the content saved before it did not name
 * (`added`, worked out on the heavy-work thread against the stored file: a
 * PUT's and a restore's current file, a PATCH's base). An address the project
 * already holds, under any media id, is not asked again, so a file the person
 * put in the project themselves (their own saves are not held to these rules)
 * never makes an app's later save fail; a project whose stored file is missing
 * or unreadable holds none, and every address is asked.
 *
 * "The person's own" is the platform's writer proof (`judgeUrlsForRecording`,
 * lib/key-ownership.ts, the question every writer that records a url a caller
 * names asks): a file one of the person's jobs made (a generation's output),
 * one in their own upload folder (an agent's upload), or one whose storing
 * row is theirs (an upload to their Media, a large upload, an import). Media
 * belong to one person: nothing is shared through a workspace or an
 * organisation, as every other read of a person's files holds.
 *
 * A file that is not theirs and a file that does not exist are refused alike,
 * in the rule's own words (422 `address_not_allowed`, naming
 * `media.<id>.assetUrl`), so the answer says nothing about another person's
 * files. A lookup that fails throws: nothing is stored (500).
 *
 * Cost: one batched judgment (`judgeKeys`) of the N distinct addresses added,
 * N at most `MAX_ADDED_MEDIA_FILES` (past it the save is 422 `too_complex`
 * and nothing is read). Each key yields at most one job id to ask (C ≤ N):
 * ceil(C/100) reads of `jobs`; ceil(N/100) reads of `assets` (a batch named
 * by more than 1,000 rows is paged, 1,000 rows a read; a database without
 * `recorded_reference` reads each batch twice); ceil(C/100) reads of relayed
 * jobs, only where a relay is possible; and for `job-covers/` keys only,
 * ceil(K/100) reads of job covers. So at most 30 reads for 1,000 files, plus
 * paging. A save that adds none reads nothing.
 */

/** The most distinct media addresses one save may add (a project grows by a few at a time; the editor's own saves are not held). */
export const MAX_ADDED_MEDIA_FILES = 1_000

/**
 * Throws the refusal for the first added media address (in the order of its
 * media id) that is not a file of `userId`'s; returns when every one is, when
 * none is added, or when the save is not held to the rule (`rule` null).
 */
export async function refuseMediaNotTheirs(userId: string, rule: AddressRule, added: readonly MediaAddress[]): Promise<void> {
  if (rule === null || added.length === 0) return
  const urls = [...new Set(added.map((m) => m.url))]
  if (urls.length > MAX_ADDED_MEDIA_FILES) throw refuse(422, "too_complex")
  // Read against the hosts the address rule read them against, so the two can never disagree.
  const answers = await judgeUrlsForRecording(userId, urls, undefined, rule.ownStorage)
  // In the order of the media ids (`mediaAddressesOf`), so the field named is the same whatever order a client wrote them in.
  for (const media of added) {
    // Only a file proven theirs: one off our storage here (`external`) means the two readings disagree, and is refused too.
    if (answers.get(media.url)?.kind !== "owned") {
      throw refuse(422, "address_not_allowed", addressRefusalMessage({ path: mediaAddressPath(media.id), message: ADDRESS_REFUSALS.mediaAddress }))
    }
  }
}
