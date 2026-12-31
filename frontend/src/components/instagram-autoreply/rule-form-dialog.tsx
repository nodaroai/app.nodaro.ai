import { useId, useState, type ReactNode } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useT, type MessageKey } from "@/lib/i18n"
import type { AutoReplyRule, AutoReplyRuleInput } from "@/lib/instagram-autoreply-api"
import { ChannelChips } from "./channel-chips"
import {
  RULE_LIMITS,
  formFromRule,
  ruleInputFromForm,
  validateRuleForm,
  type RuleFormState,
} from "./rule-form-state"

/**
 * The create / edit form. The parent mounts it only while open, keyed by the
 * rule, so each opening starts from that rule saved values.
 */
interface RuleFormDialogProps {
  readonly open: boolean
  /** The rule being edited, or null for a new one. */
  readonly rule: AutoReplyRule | null
  readonly connectionId: string
  /** Whether the account's Facebook Page is connected: only then can a rule answer on Facebook. */
  readonly facebookConnected: boolean
  readonly saving: boolean
  /** A refusal from the server (plan limit, validation), shown inside the dialog. */
  readonly serverError: string | null
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (input: AutoReplyRuleInput) => void
}

export function RuleFormDialog({
  open,
  rule,
  connectionId,
  facebookConnected,
  saving,
  serverError,
  onOpenChange,
  onSubmit,
}: RuleFormDialogProps) {
  const t = useT()
  const ids = useId()
  const [form, setForm] = useState<RuleFormState>(() => formFromRule(rule))
  const [error, setError] = useState<MessageKey | null>(null)

  const set = <K extends keyof RuleFormState>(key: K, value: RuleFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }))

  const isComment = form.trigger === "comment"
  const onFacebook = form.channel === "facebook"

  const submit = () => {
    const problem = validateRuleForm(form, facebookConnected)
    setError(problem)
    if (problem === null) onSubmit(ruleInputFromForm(form, connectionId))
  }

  const shownError = error ? t(error) : serverError

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{rule ? t("igAuto.formEditTitle") : t("igAuto.newRule")}</DialogTitle>
          <DialogDescription>{t("igAuto.formDesc")}</DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <ChannelChips
            name={`${ids}-channel`}
            value={form.channel}
            facebookConnected={facebookConnected}
            onChange={(v) => set("channel", v)}
          />

          <Field id={`${ids}-name`} label={t("igAuto.fieldName")}>
            <Input
              id={`${ids}-name`}
              value={form.name}
              maxLength={RULE_LIMITS.name}
              placeholder={t("igAuto.fieldNamePlaceholder")}
              onChange={(e) => set("name", e.target.value)}
            />
          </Field>

          <ChoiceGroup
            legend={t("igAuto.fieldTrigger")}
            name={`${ids}-trigger`}
            value={form.trigger}
            options={[
              { value: "comment", label: t("igAuto.triggerCommentOption") },
              { value: "dm", label: t("igAuto.triggerDmOption") },
            ]}
            onChange={(v) => set("trigger", v === "dm" ? "dm" : "comment")}
          />
          <p className="-mt-2 text-xs text-muted-foreground">
            {isComment
              ? t(onFacebook ? "igAuto.howCommentFacebook" : "igAuto.howComment")
              : t(onFacebook ? "igAuto.howDmFacebook" : "igAuto.howDm")}
          </p>

          <Field id={`${ids}-keywords`} label={t("igAuto.fieldKeywords")} hint={t("igAuto.fieldKeywordsHint")}>
            <Input
              id={`${ids}-keywords`}
              value={form.keywordsText}
              placeholder={t("igAuto.fieldKeywordsPlaceholder")}
              onChange={(e) => set("keywordsText", e.target.value)}
            />
          </Field>

          <ChoiceGroup
            legend={t("igAuto.fieldMatchMode")}
            name={`${ids}-match`}
            value={form.matchMode}
            options={[
              { value: "contains", label: t("igAuto.matchContains") },
              { value: "exact", label: t("igAuto.matchExact") },
            ]}
            onChange={(v) => set("matchMode", v === "exact" ? "exact" : "contains")}
          />

          {isComment && (
            <>
              <Field id={`${ids}-media`} label={t("igAuto.fieldMediaIds")} hint={t(onFacebook ? "igAuto.fieldMediaIdsHintFacebook" : "igAuto.fieldMediaIdsHint")}>
                <Input
                  id={`${ids}-media`}
                  dir="ltr"
                  value={form.mediaIdsText}
                  onChange={(e) => set("mediaIdsText", e.target.value)}
                />
              </Field>
              <Field id={`${ids}-public`} label={t("igAuto.fieldPublicReply")} hint={t("igAuto.fieldPublicReplyHint")}>
                <Textarea
                  id={`${ids}-public`}
                  rows={2}
                  maxLength={RULE_LIMITS.publicReply}
                  value={form.publicReply}
                  onChange={(e) => set("publicReply", e.target.value)}
                />
              </Field>
            </>
          )}

          <Field id={`${ids}-dm`} label={t("igAuto.fieldDmText")} hint={t("igAuto.fieldDmTextHint")}>
            <Textarea
              id={`${ids}-dm`}
              rows={4}
              maxLength={RULE_LIMITS.dmText}
              value={form.dmText}
              onChange={(e) => set("dmText", e.target.value)}
            />
          </Field>

          <div className="flex items-center gap-2">
            <Switch
              id={`${ids}-button`}
              checked={form.buttonOn}
              onCheckedChange={(checked) => set("buttonOn", checked)}
            />
            <Label htmlFor={`${ids}-button`}>{t("igAuto.fieldButton")}</Label>
          </div>
          {form.buttonOn && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id={`${ids}-btitle`} label={t("igAuto.fieldButtonTitle")}>
                <Input
                  id={`${ids}-btitle`}
                  maxLength={RULE_LIMITS.buttonTitle}
                  value={form.buttonTitle}
                  onChange={(e) => set("buttonTitle", e.target.value)}
                />
              </Field>
              <Field id={`${ids}-burl`} label={t("igAuto.fieldButtonUrl")}>
                <Input
                  id={`${ids}-burl`}
                  type="url"
                  dir="ltr"
                  inputMode="url"
                  value={form.buttonUrl}
                  onChange={(e) => set("buttonUrl", e.target.value)}
                />
              </Field>
            </div>
          )}

          <div className="flex items-center gap-2">
            <Switch
              id={`${ids}-active`}
              checked={form.active}
              onCheckedChange={(checked) => set("active", checked)}
            />
            <Label htmlFor={`${ids}-active`}>{t("igAuto.fieldActive")}</Label>
          </div>

          {shownError && (
            <p role="alert" className="text-sm text-destructive">
              {shownError}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

interface ChoiceGroupProps {
  readonly legend: string
  readonly name: string
  readonly value: string
  readonly options: ReadonlyArray<{ value: string; label: string }>
  readonly onChange: (value: string) => void
}

/** Two or three plain radio buttons: native, so the keyboard and screen readers get them for free. */
function ChoiceGroup({ legend, name, value, options, onChange }: ChoiceGroupProps) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {options.map((opt) => (
          <label key={opt.value} className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="radio"
              name={name}
              value={opt.value}
              checked={value === opt.value}
              onChange={() => onChange(opt.value)}
              className="accent-primary"
            />
            {opt.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
