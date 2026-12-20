/**
 * An agent's export of the open project, as the two commands the tab carries
 * out (listed wherever the framed page hands the session its export flow,
 * `export-flow.ts`; the server keeps them only where exports are on):
 *
 * - `export_start { exportId, expectRevision, size, quality, awaitingPerson }`:
 *   answered `awaiting_person` (the person is asked first; nothing is sent to
 *   the page yet) or `rendering` (the page started it), or refused.
 * - `export_cancel { exportId }`: answered `cancelling`, or `export_not_found`.
 *
 * Before anything else, a start needs a page and an editor that run agent
 * exports (`export_unavailable_here`, naming which is missing): checked ahead
 * of the grant and the project, so an old page or editor is never waited on.
 * Both are edits (a read grant is refused). Ids are checked by pattern here
 * before the flow is asked.
 */
import { AGENT_EXPORT_CAPABILITY } from "./agent-protocol"
import { fail, ok, revisionOf, text, type CommandContext, type Deadline, type Outcome } from "./command-kit"
import { EXPORT_ID } from "./export-reporter"
import type { ExportAnswer, ExportStart } from "./export-flow"

/** The export commands, as the panel lists them where it has an export flow. */
export const EXPORT_COMMAND_KINDS: readonly string[] = ["export_start", "export_cancel"]
/** Both change something: an edit grant is needed. */
export const EXPORT_EDIT_KINDS: ReadonlySet<string> = new Set(EXPORT_COMMAND_KINDS)

const SIZES: ReadonlySet<string> = new Set(["project", "1080", "720"])
const QUALITIES: ReadonlySet<string> = new Set(["high", "standard"])

const invalid = (what: string) => fail("invalid_command", `The export command came without ${what}. Nothing was done.`)
const outcomeOf = (answer: ExportAnswer): Outcome => (answer.ok ? ok(answer.value) : fail(answer.code, answer.message, answer.details))

/** Why a command of `kind` cannot be carried out in this tab at all (an export start on an old page or editor), else null. */
export function exportUnavailable(kind: string, ctx: CommandContext): Outcome | null {
  if (kind !== "export_start") return null
  if (!(ctx.pageAbilities?.() ?? []).includes(AGENT_EXPORT_CAPABILITY)) {
    return fail("export_unavailable_here", "The editor page in the tab cannot export for an agent. Nothing was done.", { missing: "page" })
  }
  if (!ctx.capabilities().includes(AGENT_EXPORT_CAPABILITY)) {
    return fail("export_unavailable_here", "The editor in the tab cannot export for an agent. Nothing was done.", { missing: "editor" })
  }
  return null
}

async function exportStart(args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const flow = ctx.exports
  if (!flow) return fail("export_unavailable_here", "The editor page in the tab cannot export for an agent. Nothing was done.", { missing: "page" })
  const exportId = text(args.exportId)
  if (!exportId || !EXPORT_ID.test(exportId)) return invalid("its export id")
  const expectRevision = revisionOf(args.expectRevision)
  if (expectRevision === undefined) return invalid("the timeline revision it checked")
  if (typeof args.size !== "string" || !SIZES.has(args.size) || typeof args.quality !== "string" || !QUALITIES.has(args.quality)) return invalid("a size and a quality")
  if (typeof args.awaitingPerson !== "boolean") return invalid("whether the person allowed exports")
  // The person's time to answer, when the server gave one: a whole number of milliseconds, at most an hour.
  const waitMs = Number.isSafeInteger(args.waitMs) && (args.waitMs as number) > 0 && (args.waitMs as number) <= 3_600_000 ? (args.waitMs as number) : undefined
  const input: ExportStart = {
    exportId,
    expectRevision,
    size: args.size as ExportStart["size"],
    quality: args.quality as ExportStart["quality"],
    awaitingPerson: args.awaitingPerson,
    ...(waitMs !== undefined ? { waitMs } : {}),
  }
  return outcomeOf(await flow.start(input, deadline.editorTimeout()))
}

async function exportCancel(args: Readonly<Record<string, unknown>>, ctx: CommandContext): Promise<Outcome> {
  const exportId = text(args.exportId)
  if (!exportId || !EXPORT_ID.test(exportId)) return invalid("its export id")
  if (!ctx.exports) return fail("export_not_found", "The editor tab does not hold that export.", { exportId })
  return outcomeOf(ctx.exports.cancel(exportId))
}

export const EXPORT_HANDLERS: Readonly<Record<string, (args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline) => Promise<Outcome>>> = {
  export_start: exportStart,
  export_cancel: exportCancel,
}
