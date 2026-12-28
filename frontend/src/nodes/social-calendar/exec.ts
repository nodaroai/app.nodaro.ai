import { toast } from "sonner"
import { socialCalendarRunInputs, type SocialCalendarRunProblem } from "@nodaro/render-rules"
import type { MessageKey } from "@/lib/i18n"
import type { UnitExecKit, UnitExecutor } from "../exec-kit"
import { socialCalendarApi } from "./api"
import { definition } from "./definition.generated"

const PROBLEM: Readonly<Record<SocialCalendarRunProblem, MessageKey>> = {
  "no-account": "socialCalendar.needAccount",
  "too-many-accounts": "socialCalendar.tooManyAccounts",
  "no-media": "socialCalendar.needMedia",
  "too-many-videos": "socialCalendar.tooManyVideos",
  "joined-videos": "socialCalendar.joinedVideos",
  "unfetchable-media": "socialCalendar.needMedia",
  "text-too-long": "socialCalendar.textTooLong",
}

const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

// The editor's DAG executor. The run's rules are the server's
// (socialCalendarRunInputs, which payload.ts calls too). The usual hours are
// read on the clock of where the person is now.
export const executor: UnitExecutor = {
  execute(node, kit: UnitExecKit) {
    const data = node.data as Readonly<Record<string, unknown>>
    const timeZone = browserZone()
    const run = socialCalendarRunInputs(kit.inputs.unitInputs, { ...data, timeZone }, { wiredText: kit.inputs.prompt })
    if ("problem" in run) {
      const message = kit.nodeRunError(PROBLEM[run.problem])
      toast.error(message)
      return Promise.reject(new Error(message))
    }
    // The items of one list run share its id, so they do not replace each other's posts.
    const runId = kit.listRunId() ?? crypto.randomUUID()
    // Kept on the node: its later runs on the server read the same clock.
    if (data.timeZone !== timeZone) kit.updateNodeData({ timeZone })
    kit.setUserPromptTemplate(undefined)
    return kit.runJsonNode(() => socialCalendarApi({ ...run.body, runId }), definition.label)
  },
}
