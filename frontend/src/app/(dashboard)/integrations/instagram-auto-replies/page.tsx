import { useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { ArrowLeft, Loader2, Plus, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ActivityList } from "@/components/instagram-autoreply/activity-list"
import { FacebookPageRow } from "@/components/instagram-autoreply/facebook-page-row"
import { RuleFormDialog } from "@/components/instagram-autoreply/rule-form-dialog"
import { RuleList } from "@/components/instagram-autoreply/rule-list"
import { TryBox } from "@/components/instagram-autoreply/try-box"
import { UsageSummary } from "@/components/instagram-autoreply/usage-summary"
import {
  useAutoReplyAccounts,
  useAutoReplyRules,
  useAutoReplySends,
  useAutoReplyStats,
  useAutoReplyStatus,
  useDeleteAutoReplyRule,
  useResubscribeAutoReplyAccount,
  useSaveAutoReplyRule,
  useToggleAutoReplyRule,
} from "@/hooks/queries/use-instagram-autoreply-queries"
import { useAppDir } from "@/lib/locale-store"
import { useT, type TFunction } from "@/lib/i18n"
import {
  apiErrorCode,
  instagramHandle,
  type AutoReplyRule,
  type AutoReplyRuleInput,
} from "@/lib/instagram-autoreply-api"
import { cn } from "@/lib/utils"

/** A refusal in words: the plan's limit gets its own sentence, anything else the server's message. */
function errorText(err: unknown, t: TFunction): string {
  const code = apiErrorCode(err)
  if (code === "plan_limit") return t("igAuto.planLimit")
  if (code === "page_not_connected") return t("igAuto.fbNeedPage")
  if (code === "page_reconnect_needed") return t("igAuto.fbReconnectNeeded")
  return err instanceof Error ? err.message : t("common.somethingWentWrong")
}

/**
 * Instagram auto-replies: rules that answer comments (one private message per
 * comment) and direct messages for an account connected through Instagram
 * Login. The page is layout; each block is its own component.
 */
export default function InstagramAutoRepliesPage() {
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const status = useAutoReplyStatus()
  const enabled = status.data?.enabled === true
  const accounts = useAutoReplyAccounts(enabled)
  const [pickedAccount, setPickedAccount] = useState<string | null>(null)

  const accountList = useMemo(() => accounts.data?.accounts ?? [], [accounts.data])
  const account = accountList.find((a) => a.connectionId === pickedAccount) ?? accountList[0] ?? null
  const connectionId = account?.connectionId ?? null
  const facebookPage = account?.facebookPage ?? null
  // Meta gives no way to tell from the Instagram login alone whether the
  // account is linked to a Page, so the row is offered wherever the Page
  // connect is, and stays once a Page is connected.
  const showFacebookRow = facebookPage !== null || status.data?.pagesAvailable === true

  const rules = useAutoReplyRules(connectionId)
  const sends = useAutoReplySends(connectionId)
  const stats = useAutoReplyStats(connectionId)
  const save = useSaveAutoReplyRule(connectionId)
  const toggle = useToggleAutoReplyRule(connectionId)
  const remove = useDeleteAutoReplyRule(connectionId)
  const resubscribe = useResubscribeAutoReplyAccount()

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<AutoReplyRule | null>(null)
  const [deleting, setDeleting] = useState<AutoReplyRule | null>(null)

  const ruleList = rules.data?.rules ?? []
  const sentByRule = useMemo(
    () => Object.fromEntries((stats.data?.byRule ?? []).map((r) => [r.ruleId, r.sent])),
    [stats.data],
  )

  const openForm = (rule: AutoReplyRule | null) => {
    save.reset()
    setEditing(rule)
    setFormOpen(true)
  }

  const submit = (input: AutoReplyRuleInput) => {
    save.mutate(
      { id: editing?.id ?? null, input },
      {
        onSuccess: () => {
          toast.success(t("igAuto.ruleSaved"))
          setFormOpen(false)
        },
      },
    )
  }

  const back = (
    <Link to="/integrations" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className={cn("h-4 w-4", isRtl && "rotate-180")} aria-hidden />
      {t("igAuto.backToIntegrations")}
    </Link>
  )

  if (status.isLoading) {
    return (
      <div className="flex justify-center py-24" role="status" aria-label={t("common.loading")}>
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-3">
        {back}
        <h1 className="text-[30px] font-extrabold tracking-[-0.035em]">{t("igAuto.title")}</h1>
        <p className="max-w-[620px] text-sm text-muted-foreground">{t("igAuto.subtitle")}</p>
      </header>

      {!enabled ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">{t("igAuto.unavailable")}</p>
      ) : accounts.isLoading ? (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label={t("common.loading")} />
      ) : account === null ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border p-6">
          <p className="text-sm text-muted-foreground">{t("igAuto.noAccounts")}</p>
          <Button asChild variant="outline">
            <Link to="/integrations">{t("igAuto.goToIntegrations")}</Link>
          </Button>
        </div>
      ) : (
        <>
          <section className="flex flex-col gap-3 rounded-lg border bg-card p-4" aria-label={t("igAuto.accountLabel")}>
            <div className="flex flex-wrap items-center gap-3">
              {account.avatarUrl ? (
                <img src={account.avatarUrl} alt="" className="h-8 w-8 rounded-full" />
              ) : (
                <div className="h-8 w-8 rounded-full bg-muted" aria-hidden />
              )}
              {accountList.length > 1 ? (
                <Select value={account.connectionId} onValueChange={setPickedAccount}>
                  <SelectTrigger className="w-60" aria-label={t("igAuto.accountLabel")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {accountList.map((a) => (
                      <SelectItem key={a.connectionId} value={a.connectionId}>
                        {t("igAuto.recipient", { username: instagramHandle(a.username) })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="font-mono text-sm" dir="ltr">
                  {t("igAuto.recipient", { username: instagramHandle(account.username) })}
                </span>
              )}
              <Button
                type="button"
                variant={account.reconnectNeeded ? "default" : "outline"}
                size="sm"
                className="ms-auto"
                disabled={resubscribe.isPending}
                onClick={() =>
                  resubscribe.mutate(account.connectionId, {
                    onSuccess: () => toast.success(t("igAuto.reconnectMessagesDone")),
                    onError: (err) => toast.error(errorText(err, t)),
                  })
                }
              >
                {resubscribe.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                {t("igAuto.reconnectMessages")}
              </Button>
            </div>
            {account.reconnectNeeded && (
              <p role="alert" className="text-sm text-destructive">
                {t("igAuto.reconnectNeeded")}
              </p>
            )}
            {showFacebookRow && <FacebookPageRow page={facebookPage} />}
            <div className="flex flex-col gap-1 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground">{t("igAuto.howItWorksTitle")}</p>
              <p>{t("igAuto.howComment")}</p>
              <p>{t("igAuto.howDm")}</p>
            </div>
          </section>

          {status.data && <UsageSummary status={status.data} stats={stats.data} />}

          <section className="flex flex-col gap-3" aria-labelledby="ig-auto-rules">
            <div className="flex items-center justify-between gap-3">
              <h2 id="ig-auto-rules" className="text-base font-semibold">
                {t("igAuto.rulesTitle")}
              </h2>
              <Button type="button" className="gap-1.5" onClick={() => openForm(null)}>
                <Plus className="h-4 w-4" />
                {t("igAuto.newRule")}
              </Button>
            </div>
            {rules.isLoading ? (
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label={t("common.loading")} />
            ) : rules.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorText(rules.error, t)}
              </p>
            ) : (
              <RuleList
                rules={ruleList}
                sentByRule={sentByRule}
                busyRuleId={toggle.isPending ? (toggle.variables?.id ?? null) : null}
                onToggle={(rule, active) =>
                  toggle.mutate(
                    { id: rule.id, patch: { active } },
                    { onError: (err) => toast.error(errorText(err, t)) },
                  )
                }
                onEdit={openForm}
                onDelete={setDeleting}
              />
            )}
          </section>

          <TryBox rules={ruleList} />

          <ActivityList sends={sends.data?.sends ?? []} rules={ruleList} />

          {formOpen && (
            <RuleFormDialog
              key={editing?.id ?? "new"}
              open={formOpen}
              rule={editing}
              connectionId={account.connectionId}
              facebookConnected={facebookPage !== null}
              saving={save.isPending}
              serverError={save.isError ? errorText(save.error, t) : null}
              onOpenChange={setFormOpen}
              onSubmit={submit}
            />
          )}

          <DeleteConfirmationDialog
            isOpen={deleting !== null}
            onClose={() => setDeleting(null)}
            onConfirm={() => {
              const target = deleting
              setDeleting(null)
              if (!target) return
              remove.mutate(target.id, {
                onSuccess: () => toast.success(t("igAuto.ruleDeleted")),
                onError: (err) => toast.error(errorText(err, t)),
              })
            }}
            title={deleting ? t("igAuto.deleteTitle", { name: deleting.name }) : undefined}
            description={t("igAuto.deleteDesc")}
          />
        </>
      )}
    </div>
  )
}
