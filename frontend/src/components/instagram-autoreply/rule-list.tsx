import { MessageCircle, MessageSquare, Pencil, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useT, type MessageKey } from "@/lib/i18n"
import type { AutoReplyRule, AutoReplyTrigger } from "@/lib/instagram-autoreply-api"

const TRIGGER_LABELS: Readonly<Record<AutoReplyTrigger, MessageKey>> = {
  comment: "igAuto.triggerComment",
  dm: "igAuto.triggerDm",
}

interface RuleListProps {
  readonly rules: readonly AutoReplyRule[]
  /** Messages each rule sent this month, by rule id. */
  readonly sentByRule: Readonly<Record<string, number>>
  readonly busyRuleId: string | null
  readonly onToggle: (rule: AutoReplyRule, active: boolean) => void
  readonly onEdit: (rule: AutoReplyRule) => void
  readonly onDelete: (rule: AutoReplyRule) => void
}

export function RuleList({ rules, sentByRule, busyRuleId, onToggle, onEdit, onDelete }: RuleListProps) {
  const t = useT()

  if (rules.length === 0) {
    return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{t("igAuto.noRules")}</p>
  }

  return (
    <ul className="flex flex-col gap-2" aria-label={t("igAuto.rulesTitle")}>
      {rules.map((rule) => {
        const Icon = rule.trigger === "comment" ? MessageCircle : MessageSquare
        const listens =
          rule.keywords.length > 0
            ? t("igAuto.keywordsSummary", { keywords: rule.keywords.join(t("common.listComma")) })
            : rule.trigger === "comment"
              ? t("igAuto.anyComment")
              : t("igAuto.anyMessage")
        return (
          <li key={rule.id} className="flex items-start gap-3 rounded-lg border bg-card p-3">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate font-semibold">{rule.name}</span>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {t(TRIGGER_LABELS[rule.trigger])}
                </span>
                {rule.channel === "facebook" && (
                  <span className="rounded-full bg-[#1877f2]/10 px-2 py-0.5 text-[11px] font-medium text-[#1877f2]">
                    {t("igAuto.channelFacebook")}
                  </span>
                )}
              </div>
              <span className="text-xs text-muted-foreground">{listens}</span>
              <span className="line-clamp-2 text-xs" dir="auto">
                {rule.dmText}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("igAuto.sentCount", { n: sentByRule[rule.id] ?? 0 })}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Switch
                checked={rule.active}
                disabled={busyRuleId === rule.id}
                onCheckedChange={(checked) => onToggle(rule, checked)}
                aria-label={t("igAuto.ruleToggleLabel", { name: rule.name })}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onEdit(rule)}
                aria-label={t("igAuto.editRule", { name: rule.name })}
              >
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onDelete(rule)}
                aria-label={t("igAuto.deleteRule", { name: rule.name })}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
