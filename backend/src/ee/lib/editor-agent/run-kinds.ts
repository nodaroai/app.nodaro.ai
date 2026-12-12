/**
 * The command kinds this server knows now. The run kinds exist only where the
 * deployment turns runs on (`EDITOR_AGENT_FEATURES` lists `runs`): elsewhere a
 * tab that names them is stored as naming none of them, exactly as before they
 * existed, and no run command is ever sent.
 *
 * Read at every use, never kept: a test turns runs on by setting the list.
 */
import { editorAgentFeatureOn } from "../../../lib/config.js"
import { COMMAND_KINDS, RUN_COMMAND_KINDS } from "./keys.js"

const RUN_KINDS: ReadonlySet<string> = new Set(RUN_COMMAND_KINDS)
const EVERY_KIND: ReadonlySet<string> = new Set(COMMAND_KINDS)
const WITHOUT_RUNS: ReadonlySet<string> = new Set(COMMAND_KINDS.filter((kind) => !RUN_KINDS.has(kind)))

/** Whether this deployment offers agent-started Edit with AI runs. */
export const runsOn = (): boolean => editorAgentFeatureOn("runs")

/** The kinds a tab's list is kept to: every kind where runs are on, else all but the run kinds. */
export function knownCommandKinds(): ReadonlySet<string> {
  return runsOn() ? EVERY_KIND : WITHOUT_RUNS
}
