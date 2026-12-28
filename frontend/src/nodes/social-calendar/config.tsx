import { useCallback, useEffect, useState } from "react"
import { AlertCircle, ExternalLink } from "lucide-react"
import { SOCIAL_CALENDAR_MAX_TEXT, calendarTakes, socialCalendarMode, type SocialCalendarPostSettings, type SocialCalendarShape, type SocialCalendarWhen } from "@nodaro/render-rules"
import type { ConfigProps } from "@/components/editor/config-panels/types"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { getSocialConnections } from "@/lib/api"
import { calendarPageUrl } from "@/lib/calendar-page"
import { useT, type MessageKey } from "@/lib/i18n"
import { PLATFORM_LABELS } from "@/lib/social-media-specs"
import type { SocialConnection } from "@/types/nodes"
import type { UnitConfigKit } from "../exec-kit"
import { hasPostOnCalendar, keptSettings, movedStepData } from "@/lib/moved-to-calendar"
import type { CalendarAccount, SocialCalendarData } from "./types"

const WHEN: ReadonlyArray<{ readonly value: SocialCalendarWhen; readonly key: MessageKey }> = [
  { value: "usual", key: "socialCalendar.whenUsual" },
  { value: "nextDay", key: "socialCalendar.whenNextDay" },
  { value: "now", key: "socialCalendar.whenNow" },
]
const FILE: ReadonlyArray<{ readonly value: SocialCalendarShape | "auto"; readonly key: MessageKey }> = [
  { value: "auto", key: "socialCalendar.fileAuto" },
  { value: "tall", key: "socialCalendar.fileTall" },
  { value: "wide", key: "socialCalendar.fileWide" },
]
/** These wait for the person even when the step schedules by itself. */
const ALWAYS_WAITS: Readonly<Record<string, MessageKey>> = {
  tiktok: "socialCalendar.waitsTiktok",
  instagram: "socialCalendar.waitsNetwork",
  "instagram-standalone": "socialCalendar.waitsNetwork",
  facebook: "socialCalendar.waitsNetwork",
}

const platformName = (platform: string): string => (PLATFORM_LABELS as Record<string, string>)[platform] ?? platform
const connectionName = (c: SocialConnection): string => c.display_name ?? c.platform_username ?? platformName(c.platform)
const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

type Accounts = { readonly state: "loading" | "failed" } | { readonly state: "ready"; readonly list: readonly SocialConnection[] }

function useCalendarAccounts(): { readonly accounts: Accounts; readonly reload: () => void } {
  const [accounts, setAccounts] = useState<Accounts>({ state: "loading" })
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let left = false
    getSocialConnections().then(
      ({ connections }) => { if (!left) setAccounts({ state: "ready", list: connections.filter((c) => calendarTakes(c.platform)) }) },
      () => { if (!left) setAccounts({ state: "failed" }) },
    )
    return () => { left = true }
  }, [version])
  const reload = useCallback(() => { setAccounts({ state: "loading" }); setVersion((v) => v + 1) }, [])
  return { accounts, reload }
}

function AccountRow({ connection, chosen, kept, left, auto, onChange }: {
  readonly connection: SocialConnection
  readonly chosen: CalendarAccount | undefined
  /** The choices of a step moved here for this account: switching it off and on keeps them. */
  readonly kept: SocialCalendarPostSettings | undefined
  /** Switched off, with a post from the last run still on the calendar. */
  readonly left: boolean
  readonly auto: boolean
  readonly onChange: (next: CalendarAccount | null) => void
}) {
  const t = useT()
  const name = connectionName(connection)
  const waits = auto ? ALWAYS_WAITS[connection.platform] : undefined
  const base: CalendarAccount = { id: connection.id, name, platform: connection.platform, when: "usual", ...(kept ? { settings: kept } : {}) }
  return (
    <li className="flex flex-col gap-2 border-t border-border py-2.5 first:border-t-0">
      <div className="flex items-center gap-2.5">
        {connection.platform_avatar_url
          ? <img src={connection.platform_avatar_url} alt="" className="h-7 w-7 rounded-full shrink-0" />
          : <span aria-hidden className="h-7 w-7 rounded-full bg-muted shrink-0" />}
        <span className="flex-1 min-w-0 leading-tight">
          <span className="block truncate text-sm font-medium">{name}</span>
          <span className="block text-[11px] text-muted-foreground">{platformName(connection.platform)}</span>
        </span>
        <Switch checked={chosen !== undefined} onCheckedChange={(on) => onChange(on ? base : null)} aria-label={t("socialCalendar.publishTo", { account: `${name}, ${platformName(connection.platform)}` })} />
      </div>
      {chosen && (
        <div className="grid grid-cols-2 gap-2">
          <Select value={chosen.when} onValueChange={(when) => onChange({ ...chosen, when: when as SocialCalendarWhen })}>
            <SelectTrigger aria-label={t("socialCalendar.whenFor", { account: name })} className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{WHEN.map((o) => <SelectItem key={o.value} value={o.value}>{t(o.key)}</SelectItem>)}</SelectContent>
          </Select>
          <Select
            value={chosen.shape ?? "auto"}
            onValueChange={(shape) => {
              const { shape: _before, ...rest } = chosen
              onChange(shape === "auto" ? rest : { ...rest, shape: shape as SocialCalendarShape })
            }}
          >
            <SelectTrigger aria-label={t("socialCalendar.fileFor", { account: name })} className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{FILE.map((o) => <SelectItem key={o.value} value={o.value}>{t(o.key)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}
      {chosen && connection.reconnect_needed && <p className="text-[11px] text-amber-600 dark:text-amber-400">{t("socialCalendar.reconnect")}</p>}
      {chosen?.settings && <p className="text-[11px] text-muted-foreground">{t("socialCalendar.keptSettings")}</p>}
      {left && <StillOnCalendar />}
      {chosen && waits && <p className="text-[11px] text-muted-foreground">{t(waits)}</p>}
    </li>
  )
}

/** Taking an account off the step does not take its posts off the calendar. */
export function StillOnCalendar() {
  const t = useT()
  const page = calendarPageUrl()
  return (
    <p className="text-[11px] text-amber-600 dark:text-amber-400">
      {t("cfgext.socialStillOnCalendar")}{" "}
      {page && <a href={page} target="_blank" rel="noopener noreferrer" className="underline">{t("socialCalendar.open")}</a>}
    </p>
  )
}

/**
 * Calendar's settings: whether its posts wait for approval, and which accounts
 * they go to, each with its own time and its own video. The accounts come from
 * the person's connections; one that was disconnected is dropped at the next
 * change here, and a run names it as skipped.
 */
export function ConfigPanel({ data, onUpdate, sources = [], nodes }: ConfigProps<SocialCalendarData> & { readonly kit: UnitConfigKit; readonly nodeId: string }) {
  const t = useT()
  const { accounts, reload } = useCalendarAccounts()
  const mode = socialCalendarMode(data.mode)
  const chosen = data.accounts ?? []
  const textWired = sources.some((s) => s.targetHandle === "text")

  const change = (id: string, next: CalendarAccount | null) => {
    if (accounts.state !== "ready") return
    const live = chosen.filter((a) => accounts.list.some((c) => c.id === a.id))
    const without = live.filter((a) => a.id !== id)
    const replaced = next && live.some((a) => a.id === id) ? live.map((a) => (a.id === id ? next : a)) : next ? [...without, next] : without
    onUpdate({ accounts: replaced, timeZone: browserZone() })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label>{t("socialCalendar.mode")}</Label>
        <Select value={mode} onValueChange={(v) => onUpdate({ mode: socialCalendarMode(v) })}>
          <SelectTrigger aria-label={t("socialCalendar.mode")} className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="wait">{t("socialCalendar.modeWait")}</SelectItem>
            <SelectItem value="auto">{t("socialCalendar.modeAuto")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">{t(mode === "wait" ? "socialCalendar.modeWaitHint" : "socialCalendar.modeAutoHint")}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("socialCalendar.accounts")}</Label>
        {accounts.state === "loading" && <p role="status" className="text-xs text-muted-foreground">{t("socialCalendar.loading")}</p>}
        {accounts.state === "failed" && (
          <div role="alert" className="flex items-center gap-2 text-xs text-red-500">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="flex-1">{t("socialCalendar.loadFailed")}</span>
            <button type="button" onClick={reload} className="underline">{t("socialCalendar.tryAgain")}</button>
          </div>
        )}
        {accounts.state === "ready" && accounts.list.length === 0 && <p className="text-xs text-muted-foreground">{t("socialCalendar.noAccounts")}</p>}
        {accounts.state === "ready" && accounts.list.length > 0 && (
          <ul className="flex flex-col">
            {accounts.list.map((c) => {
              const own = chosen.find((a) => a.id === c.id)
              const moved = movedStepData(nodes, c.id)
              return (
                <AccountRow
                  key={c.id}
                  connection={c}
                  chosen={own}
                  kept={moved && keptSettings(c.platform, moved)}
                  left={!own && hasPostOnCalendar(data.calendarPosts, c.id)}
                  auto={mode === "auto"}
                  onChange={(next) => change(c.id, next)}
                />
              )
            })}
          </ul>
        )}
        <a href="/integrations" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs underline">
          {t("socialCalendar.connect")} <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="social-calendar-text">{t("socialCalendar.text")}</Label>
        <Textarea
          id="social-calendar-text"
          dir="auto"
          className="min-h-[90px] text-sm resize-y"
          value={typeof data.prompt === "string" ? data.prompt : ""}
          maxLength={SOCIAL_CALENDAR_MAX_TEXT}
          disabled={textWired}
          onChange={(e) => onUpdate({ prompt: e.target.value })}
        />
        <p className="text-[11px] text-muted-foreground">{t(textWired ? "socialCalendar.textWired" : "socialCalendar.textHint")}</p>
      </div>
      <p className="text-[11px] text-muted-foreground border-t border-border pt-2">{t("socialCalendar.rerun")}</p>
    </div>
  )
}
