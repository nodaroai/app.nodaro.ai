import { useT, formatDateTime, type MessageKey } from "@/lib/i18n"
import {
  instagramHandle,
  type AutoReplyRule,
  type AutoReplySend,
  type AutoReplySendKind,
  type AutoReplySendStatus,
} from "@/lib/instagram-autoreply-api"

const KIND_LABELS: Readonly<Record<AutoReplySendKind, MessageKey>> = {
  private_reply: "igAuto.kindPrivateReply",
  dm: "igAuto.kindDm",
  public_reply: "igAuto.kindPublicReply",
}

const STATUS_LABELS: Readonly<Record<AutoReplySendStatus, MessageKey>> = {
  sent: "igAuto.statusSent",
  failed: "igAuto.statusFailed",
  skipped: "igAuto.statusSkipped",
}

const STATUS_CLASS: Readonly<Record<AutoReplySendStatus, string>> = {
  sent: "text-emerald-600 dark:text-emerald-400",
  failed: "text-destructive",
  skipped: "text-muted-foreground",
}

interface ActivityListProps {
  readonly sends: readonly AutoReplySend[]
  readonly rules: readonly AutoReplyRule[]
}

/** The latest replies sent (or not) for the selected account. */
export function ActivityList({ sends, rules }: ActivityListProps) {
  const t = useT()
  const ruleName = (id: string | null) => (id ? rules.find((r) => r.id === id)?.name : undefined)

  return (
    <section aria-labelledby="ig-auto-activity" className="flex flex-col gap-2">
      <h2 id="ig-auto-activity" className="text-base font-semibold">
        {t("igAuto.activityTitle")}
      </h2>
      {sends.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("igAuto.activityEmpty")}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {sends.map((send) => {
            const name = ruleName(send.ruleId)
            return (
              <li key={send.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                <span className={`font-medium ${STATUS_CLASS[send.status]}`}>{t(STATUS_LABELS[send.status])}</span>
                <span>{t(KIND_LABELS[send.kind])}</span>
                {send.channel === "facebook" && (
                  <span className="rounded-full bg-[#1877f2]/10 px-2 py-0.5 text-[11px] font-medium text-[#1877f2]">
                    {t("igAuto.channelFacebook")}
                  </span>
                )}
                <span dir="ltr" className="font-mono text-xs">
                  {send.recipientUsername
                    ? t("igAuto.recipient", { username: instagramHandle(send.recipientUsername) })
                    : t("igAuto.unknownRecipient")}
                </span>
                {name && <span className="text-xs text-muted-foreground">{name}</span>}
                <time className="ms-auto text-xs text-muted-foreground" dateTime={send.createdAt}>
                  {formatDateTime(send.createdAt)}
                </time>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
