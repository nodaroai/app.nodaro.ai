import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useT, type MessageKey } from "@/lib/i18n"
import type { SocialPostData } from "@/types/nodes"
import { InstagramCollaboratorsField } from "./instagram-collaborators-field"
import { CheckRow } from "./tiktok-post-settings"

/** The categories a video can be uploaded to, by YouTube's own numbers. */
const CATEGORIES: ReadonlyArray<readonly [id: string, label: MessageKey]> = [
  ["22", "cfgext.ytCatPeople"],
  ["24", "cfgext.ytCatEntertainment"],
  ["1", "cfgext.ytCatFilm"],
  ["10", "cfgext.ytCatMusic"],
  ["23", "cfgext.ytCatComedy"],
  ["20", "cfgext.ytCatGaming"],
  ["27", "cfgext.ytCatEducation"],
  ["28", "cfgext.ytCatScience"],
  ["26", "cfgext.ytCatHowto"],
  ["25", "cfgext.ytCatNews"],
  ["17", "cfgext.ytCatSports"],
  ["19", "cfgext.ytCatTravel"],
  ["15", "cfgext.ytCatPets"],
  ["2", "cfgext.ytCatAutos"],
  ["29", "cfgext.ytCatNonprofits"],
]
const DEFAULT_CATEGORY = "22"

interface Props {
  readonly platform: "youtube" | "x" | "instagram" | "instagram-standalone" | "facebook"
  readonly data: SocialPostData
  readonly onUpdate: (patch: Partial<SocialPostData>) => void
}

/** What a post says about itself: that AI made it, on YouTube and X that it was paid for, on YouTube its category and audience, and on Instagram who shares it. */
export function PostDisclosureSettings({ platform, data, onUpdate }: Props) {
  const t = useT()
  return (
    <div className="space-y-3">
      {platform === "youtube" && (
        <>
          <div>
            <Label htmlFor="youtube-category" className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">
              {t("cfgext.ytCategory")}
            </Label>
            <Select value={data.categoryId ?? DEFAULT_CATEGORY} onValueChange={(categoryId) => onUpdate({ categoryId })}>
              <SelectTrigger id="youtube-category" className="mt-1.5">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map(([id, label]) => (
                  <SelectItem key={id} value={id}>{t(label)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <CheckRow
            id="youtube-madeForKids"
            label={t("cfgext.ytMadeForKids")}
            checked={data.madeForKids === true}
            onChange={(madeForKids) => onUpdate({ madeForKids })}
          />
        </>
      )}
      <CheckRow
        id={`${platform}-aiGenerated`}
        label={t("cfgext.ttAiLabel")}
        checked={data.aiGenerated !== false}
        onChange={(aiGenerated) => onUpdate({ aiGenerated })}
      />
      {(platform === "youtube" || platform === "x") && (
        <CheckRow
          id={`${platform}-paidPromotion`}
          label={t("cfgext.paidPromotion")}
          hint={t("cfgext.paidPromotionHint")}
          checked={data.paidPromotion === true}
          onChange={(paidPromotion) => onUpdate({ paidPromotion })}
        />
      )}
      {platform === "instagram" && data.action !== "post-story" && (
        <InstagramCollaboratorsField value={data.collaborators} onChange={(collaborators) => onUpdate({ collaborators })} />
      )}
    </div>
  )
}
