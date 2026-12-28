import { CalendarClock } from "lucide-react"
import { calendarTakes, movedToCalendar } from "@nodaro/render-rules"
import { Button } from "@/components/ui/button"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useT } from "@/lib/i18n"
import { isNodeOf } from "@/lib/workflow-node"
import type { SocialConnection, SocialPostData } from "@/types/nodes"
import { StillOnCalendar } from "@/nodes/social-calendar/config"
import { hasPostOnCalendar, keptSettings, movedStepData } from "@/lib/moved-to-calendar"
import type { CalendarAccount } from "@/nodes/social-calendar/types"

/** A text naming a step ("{Write caption}") is filled in only where that step is connected: it is not copied. */
const namesAStep = (text: string): boolean => /\{[^{}\n]+\}/.test(text)

/**
 * On a step that publishes at once, in a flow that also has a Calendar step:
 * says so, and offers to hand its post to the calendar. A step that was moved
 * publishes nothing until it is moved back, even if the calendar is deleted.
 */
export function MoveToCalendar({ data, connection, onUpdate }: {
  readonly data: SocialPostData
  readonly connection: SocialConnection | undefined
  readonly onUpdate: (patch: Partial<SocialPostData>) => void
}) {
  const t = useT()
  const nodes = useWorkflowStore((s) => s.nodes)
  const calendar = nodes.find((node) => isNodeOf(node, "social-calendar"))
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const moved = data.movedToCalendar === true
  if (!moved && (!calendar || !connection || !calendarTakes(connection.platform))) return null

  const settings = calendar?.data
  const accounts = settings?.accounts ?? []
  // One post per account and run: a second step's video and privacy would mix with the first's.
  const taken = !moved && connection !== undefined && movedStepData(nodes, connection.id) !== undefined
  const left = !moved && connection !== undefined && !accounts.some((account) => account.id === connection.id) && hasPostOnCalendar(settings?.calendarPosts, connection.id)

  const move = () => {
    if (!calendar || !connection) return
    const kept = keptSettings(connection.platform, data)
    const own: CalendarAccount = {
      ...(accounts.find((account) => account.id === connection.id) ?? {
        id: connection.id,
        name: connection.display_name ?? connection.platform_username ?? "",
        platform: connection.platform,
        when: "usual" as const,
      }),
      ...(kept ? { settings: kept } : {}),
    }
    const caption = data.caption ?? ""
    updateNodeData(calendar.id, {
      accounts: [...accounts.filter((account) => account.id !== own.id), own],
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(settings?.prompt?.trim() || !caption.trim() || namesAStep(caption) ? {} : { prompt: caption }),
    })
    onUpdate({ movedToCalendar: true, movedAccountId: own.id })
  }
  const moveBack = () => {
    // Off the calendar too, so one run never prepares the post there and publishes it here —
    // unless another moved step still counts on the same account.
    const id = data.movedAccountId
    const stillNeeded = nodes.filter((node) => movedToCalendar(node) && (node.data as unknown as SocialPostData).movedAccountId === id).length > 1
    if (calendar && id && !stillNeeded) updateNodeData(calendar.id, { accounts: accounts.filter((account) => account.id !== id) })
    onUpdate({ movedToCalendar: undefined, movedAccountId: undefined })
  }

  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
      <p className="flex items-start gap-2">
        <CalendarClock className="h-4 w-4 mt-px shrink-0" />
        {t(moved ? "cfgext.socialMovedToCalendar" : "cfgext.socialPublishesNow")}
      </p>
      {moved && <p>{t("cfgext.socialMovedHint")}</p>}
      {left && <StillOnCalendar />}
      {taken && <p>{t("cfgext.socialAccountTaken")}</p>}
      <Button type="button" size="sm" variant="outline" disabled={taken} onClick={moved ? moveBack : move}>
        {t(moved ? "cfgext.socialMoveBack" : "cfgext.socialMoveToCalendar")}
      </Button>
    </div>
  )
}
