import { useId, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useT } from "@/lib/i18n"
import type { AutoReplyRule } from "@/lib/instagram-autoreply-api"
import { useTestAutoReplyRule } from "@/hooks/queries/use-instagram-autoreply-queries"

interface TryBoxProps {
  readonly rules: readonly AutoReplyRule[]
}

/** A dry run: type a comment or message and see what a rule would send. Nothing is sent. */
export function TryBox({ rules }: TryBoxProps) {
  const t = useT()
  const ids = useId()
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [text, setText] = useState("")
  const test = useTestAutoReplyRule()

  const ruleId = pickedId && rules.some((r) => r.id === pickedId) ? pickedId : (rules[0]?.id ?? null)
  if (ruleId === null) return null

  const run = () => {
    if (text.trim().length === 0) return
    test.mutate({ id: ruleId, text: text.trim() })
  }

  const result = test.data

  return (
    <section aria-labelledby={`${ids}-title`} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div>
        <h2 id={`${ids}-title`} className="text-sm font-semibold">
          {t("igAuto.tryTitle")}
        </h2>
        <p className="text-xs text-muted-foreground">{t("igAuto.tryDesc")}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${ids}-rule`}>{t("igAuto.tryRule")}</Label>
        <Select
          value={ruleId}
          onValueChange={(v) => {
            setPickedId(v)
            test.reset()
          }}
        >
          <SelectTrigger id={`${ids}-rule`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {rules.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${ids}-text`}>{t("igAuto.tryText")}</Label>
        <Textarea
          id={`${ids}-text`}
          rows={2}
          dir="auto"
          value={text}
          placeholder={t("igAuto.tryPlaceholder")}
          onChange={(e) => setText(e.target.value)}
        />
      </div>

      <div>
        <Button type="button" variant="outline" onClick={run} disabled={test.isPending || text.trim().length === 0}>
          {test.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("igAuto.tryRun")}
        </Button>
      </div>

      <div aria-live="polite">
        {test.isError && (
          <p role="alert" className="text-sm text-destructive">
            {test.error instanceof Error ? test.error.message : t("common.somethingWentWrong")}
          </p>
        )}
        {result && !result.matched && <p className="text-sm text-muted-foreground">{t("igAuto.tryNoMatch")}</p>}
        {result?.matched && (
          <div className="flex flex-col gap-2 text-sm">
            <p className="font-medium">{t("igAuto.tryMatch")}</p>
            {result.would.publicReply && (
              <div className="rounded-md bg-muted p-2">
                <p className="text-xs font-semibold text-muted-foreground">{t("igAuto.tryPublicReply")}</p>
                <p dir="auto" className="whitespace-pre-wrap">
                  {result.would.publicReply}
                </p>
              </div>
            )}
            {result.would.dm && (
              <div className="rounded-md bg-muted p-2">
                <p className="text-xs font-semibold text-muted-foreground">{t("igAuto.tryDm")}</p>
                <p dir="auto" className="whitespace-pre-wrap">
                  {result.would.dm.text}
                </p>
                {result.would.dm.button && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("igAuto.tryButton", { title: result.would.dm.button.title })}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
