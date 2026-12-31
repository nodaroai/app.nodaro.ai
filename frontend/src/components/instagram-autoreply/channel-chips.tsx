import type { AutoReplyChannel } from "@/lib/instagram-autoreply-api"
import { useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"

interface ChannelChipsProps {
  readonly name: string
  readonly value: AutoReplyChannel
  /** The Facebook chip is offered only once the account's Facebook Page is connected. */
  readonly facebookConnected: boolean
  readonly onChange: (value: AutoReplyChannel) => void
}

/** "Where" the rule answers: native radio buttons drawn as chips, so the keyboard and screen readers get them for free. */
export function ChannelChips({ name, value, facebookConnected, onChange }: ChannelChipsProps) {
  const t = useT()
  const options: ReadonlyArray<{ value: AutoReplyChannel; label: string; disabled: boolean }> = [
    { value: "instagram", label: t("igAuto.channelInstagram"), disabled: false },
    { value: "facebook", label: t("igAuto.channelFacebook"), disabled: !facebookConnected },
  ]
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{t("igAuto.fieldWhere")}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => (
          <label
            key={opt.value}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
              value === opt.value ? "border-primary bg-primary/10 font-medium text-foreground" : "bg-background",
              opt.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
            )}
          >
            <input
              type="radio"
              name={name}
              value={opt.value}
              checked={value === opt.value}
              disabled={opt.disabled}
              onChange={() => onChange(opt.value)}
              className="sr-only"
            />
            {opt.label}
          </label>
        ))}
      </div>
      {!facebookConnected && <p className="text-xs text-muted-foreground">{t("igAuto.fieldWhereHint")}</p>}
    </fieldset>
  )
}
