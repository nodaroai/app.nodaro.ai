import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { useTiktokCreatorInfo } from "@/hooks/queries/use-tiktok-creator-info"
import { useT, type MessageKey } from "@/lib/i18n"
import { interpolateNodes } from "@/lib/i18n/interpolate-nodes"
import { tiktokPostProblem, type TiktokCreatorInfo, type TiktokPostSettings } from "@/lib/tiktok-post"
import type { SocialPostData } from "@/types/nodes"

const MUSIC_URL = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
const BRANDED_URL = "https://www.tiktok.com/legal/page/global/bc-policy/en"
const HEADING = "text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]"

const PRIVACY_LABELS: Readonly<Record<string, MessageKey>> = {
  public: "cfgext.ttEveryone",
  friends: "cfgext.ttFriends",
  followers: "cfgext.ttFollowers",
  private: "cfgext.ttOnlyMe",
}

interface Props {
  readonly data: SocialPostData
  readonly onUpdate: (patch: Partial<SocialPostData>) => void
}

export function CheckRow({ id, label, hint, checked, disabled, onChange }: {
  readonly id: string
  readonly label: string
  readonly hint?: string
  readonly checked: boolean
  readonly disabled?: boolean
  readonly onChange: (on: boolean) => void
}) {
  return (
    <div className={`flex items-start gap-2 ${disabled ? "opacity-50" : ""}`} title={disabled ? hint : undefined}>
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} />
      <label htmlFor={id} className={`text-xs ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}>
        {label}
        {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
      </label>
    </div>
  )
}

function PolicyLink({ href, children }: { readonly href: string; readonly children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
      {children}
    </a>
  )
}

/**
 * The posting screen TikTok's rules ask for: whose account this is, who can see
 * the post (never pre-selected), what viewers may do with it (off until turned
 * on), whether it promotes something, and TikTok's terms before posting.
 */
export function TiktokPostSettingsFields({ data, onUpdate }: Props) {
  const t = useT()
  const info = useTiktokCreatorInfo(data.connectionId)
  if (!data.connectionId) return null

  if (info.isPending) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" /> {t("common.loading")}
      </p>
    )
  }
  if (info.isError) {
    return (
      <div role="alert" className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950/30">
        <p className="text-xs text-red-700 dark:text-red-400">{info.error.message}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void info.refetch()}>
          {t("common.retry")}
        </Button>
      </div>
    )
  }
  return <Fields data={data} onUpdate={onUpdate} creator={info.data} />
}

function Fields({ data, onUpdate, creator }: Props & { readonly creator: TiktokCreatorInfo }) {
  const t = useT()
  const settings: TiktokPostSettings = data.tiktok ?? {}
  const set = (patch: TiktokPostSettings) => onUpdate({ tiktok: { ...settings, ...patch } })

  const disclosing = settings.discloseContent === true
  const branded = disclosing && settings.brandedContent === true
  const privacy = settings.privacy && creator.privacyOptions.includes(settings.privacy) ? settings.privacy : undefined
  const problem = tiktokPostProblem({ tiktok: { ...settings, privacy } })

  const interactions = [
    { key: "allowComment", label: t("cfgext.ttComment"), off: creator.commentDisabled },
    { key: "allowDuet", label: t("cfgext.ttDuet"), off: creator.duetDisabled },
    { key: "allowStitch", label: t("cfgext.ttStitch"), off: creator.stitchDisabled },
  ] as const

  const music = <PolicyLink href={MUSIC_URL}>{t("cfgext.ttMusicName")}</PolicyLink>

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-xs">
        {creator.avatarUrl && <img src={creator.avatarUrl} alt="" className="h-5 w-5 rounded-full" />}
        <span>{t("cfgext.ttPostingAs", { name: creator.nickname || creator.username })}</span>
      </div>

      <div>
        <Label htmlFor="tiktok-privacy" className={HEADING}>{t("cfgext.ttWhoCanSee")}</Label>
        <Select value={privacy ?? ""} onValueChange={(v) => set({ privacy: v as TiktokPostSettings["privacy"] })}>
          <SelectTrigger id="tiktok-privacy" className="mt-1.5">
            <SelectValue placeholder={t("cfgext.ttChoose")} />
          </SelectTrigger>
          <SelectContent>
            {creator.privacyOptions.map((option) => (
              <SelectItem key={option} value={option} disabled={option === "private" && branded}>
                {PRIVACY_LABELS[option] ? t(PRIVACY_LABELS[option]) : option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {branded && privacy !== "private" && (
          <p className="mt-1 text-[11px] text-muted-foreground">{t("cfgext.ttBrandedNotPrivate")}</p>
        )}
      </div>

      <fieldset className="space-y-2">
        <legend className={HEADING}>{t("cfgext.ttAllow")}</legend>
        {interactions.map(({ key, label, off }) => (
          <CheckRow
            key={key}
            id={`tiktok-${key}`}
            label={label}
            hint={off ? t("cfgext.ttOffInAccount") : undefined}
            checked={!off && settings[key] === true}
            disabled={off}
            onChange={(on) => set({ [key]: on })}
          />
        ))}
      </fieldset>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="tiktok-disclose" className="text-xs">{t("cfgext.ttDisclose")}</Label>
          <Switch
            id="tiktok-disclose"
            checked={disclosing}
            onCheckedChange={(on) =>
              set(on ? { discloseContent: true } : { discloseContent: false, yourBrand: false, brandedContent: false })
            }
          />
        </div>
        <p className="text-[11px] text-muted-foreground">{t("cfgext.ttDiscloseHint")}</p>
        {disclosing && (
          <div className="space-y-2">
            <CheckRow
              id="tiktok-yourBrand"
              label={t("cfgext.ttYourBrand")}
              hint={t("cfgext.ttYourBrandHint")}
              checked={settings.yourBrand === true}
              onChange={(on) => set({ yourBrand: on })}
            />
            <CheckRow
              id="tiktok-brandedContent"
              label={t("cfgext.ttBranded")}
              hint={privacy === "private" ? t("cfgext.ttBrandedNotPrivate") : t("cfgext.ttBrandedHint")}
              checked={settings.brandedContent === true}
              disabled={privacy === "private" && settings.brandedContent !== true}
              onChange={(on) => set({ brandedContent: on })}
            />
            {(settings.yourBrand || branded) && (
              <p className="text-[11px]">{t(branded ? "cfgext.ttLabelPaid" : "cfgext.ttLabelPromo")}</p>
            )}
          </div>
        )}
      </div>

      <CheckRow
        id="tiktok-aiGenerated"
        label={t("cfgext.ttAiLabel")}
        checked={settings.aiGenerated !== false}
        onChange={(on) => set({ aiGenerated: on })}
      />

      {problem && <p role="status" className="text-[11px] text-amber-600 dark:text-amber-400">{t(problem)}</p>}

      <div className="space-y-1 text-[11px] text-muted-foreground">
        <p>
          {branded
            ? interpolateNodes(t("cfgext.ttTermsBranded"), {
                branded: <PolicyLink href={BRANDED_URL}>{t("cfgext.ttBrandedName")}</PolicyLink>,
                music,
              })
            : interpolateNodes(t("cfgext.ttTerms"), { music })}
        </p>
        {creator.maxVideoDurationSec && <p>{t("cfgext.ttMaxLength", { n: creator.maxVideoDurationSec })}</p>}
        <p>{t("cfgext.ttProcessing")}</p>
      </div>
    </div>
  )
}
