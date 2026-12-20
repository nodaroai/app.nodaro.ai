/**
 * The command kinds this server knows now. The run kinds exist only where the
 * deployment turns runs on (`EDITOR_AGENT_FEATURES` lists `runs`), and the
 * export kinds only where it turns exports on (`export`): elsewhere a tab that
 * names them is stored as naming none of them, exactly as before they existed,
 * and no such command is ever sent.
 *
 * Read at every use, never kept: a test turns a family on by setting the list.
 */
import { editorAgentFeatureOn } from "../../../lib/config.js"
import { COMMAND_KINDS, EXPORT_COMMAND_KINDS, RUN_COMMAND_KINDS } from "./keys.js"

const RUN_KINDS: ReadonlySet<string> = new Set(RUN_COMMAND_KINDS)
const EXPORT_KINDS: ReadonlySet<string> = new Set(EXPORT_COMMAND_KINDS)

/** Whether this deployment offers agent-started Edit with AI runs. */
export const runsOn = (): boolean => editorAgentFeatureOn("runs")
/** Whether this deployment offers agent-started exports of the open project. */
export const exportsOn = (): boolean => editorAgentFeatureOn("export")

const KNOWN = new Map<string, ReadonlySet<string>>()

/** The kinds a tab's list is kept to: every kind but the run kinds where runs are off, and the export kinds where exports are off. */
export function knownCommandKinds(): ReadonlySet<string> {
  const runs = runsOn()
  const exports = exportsOn()
  const key = `${runs ? 1 : 0}${exports ? 1 : 0}`
  let known = KNOWN.get(key)
  if (!known) {
    known = new Set(COMMAND_KINDS.filter((kind) => (runs || !RUN_KINDS.has(kind)) && (exports || !EXPORT_KINDS.has(kind))))
    KNOWN.set(key, known)
  }
  return known
}
