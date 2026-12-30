import { useState } from "react"
import { X } from "lucide-react"
import { INSTAGRAM_MAX_COLLABORATORS, instagramCollaborators, instagramUsername } from "@nodaro/render-rules"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useT } from "@/lib/i18n"

interface Props {
  readonly value: readonly string[] | undefined
  readonly onChange: (collaborators: string[] | undefined) => void
}

/** The Instagram accounts invited to share the post. It shows on their profile once they accept. */
export function InstagramCollaboratorsField({ value, onChange }: Props) {
  const t = useT()
  const [typed, setTyped] = useState("")
  const [refused, setRefused] = useState(false)
  const names = instagramCollaborators(value)

  /** A name typed and left without pressing Add is still meant. */
  const add = () => {
    if (!typed.trim()) return
    const name = instagramUsername(typed)
    setRefused(name === null)
    if (name === null) return
    onChange(instagramCollaborators([...names, name]))
    setTyped("")
  }
  const remove = (name: string) => {
    const left = names.filter((entry) => entry !== name)
    onChange(left.length > 0 ? left : undefined)
  }

  return (
    <div>
      <Label htmlFor="instagram-collaborators" className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">
        {t("cfgext.igCollab")}
      </Label>
      <p id="instagram-collaborators-hint" className="mt-1 text-xs text-muted-foreground">{t("cfgext.igCollabHint")}</p>
      {names.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {names.map((name) => (
            <li key={name} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">
              <bdi>@{name}</bdi>
              <button type="button" aria-label={t("cfgext.igCollabRemove", { name })} onClick={() => remove(name)}>
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {names.length < INSTAGRAM_MAX_COLLABORATORS && (
        <div className="mt-1.5 flex gap-1.5">
          <Input
            id="instagram-collaborators"
            dir="ltr"
            autoComplete="off"
            value={typed}
            placeholder={t("cfgext.igCollabPlaceholder")}
            aria-invalid={refused}
            aria-describedby="instagram-collaborators-hint instagram-collaborators-error"
            onChange={(event) => { setTyped(event.target.value); setRefused(false) }}
            onBlur={add}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return
              event.preventDefault()
              add()
            }}
          />
          <Button type="button" variant="outline" onClick={add}>{t("cfgext.igCollabAdd")}</Button>
        </div>
      )}
      <p id="instagram-collaborators-error" aria-live="polite" className="mt-1 text-xs text-red-500 empty:hidden">
        {refused ? t("cfgext.igCollabInvalid") : ""}
      </p>
    </div>
  )
}
