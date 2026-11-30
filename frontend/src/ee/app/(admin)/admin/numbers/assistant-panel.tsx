import { useEffect, useRef, useState } from "react"
import { ApiError, errorWords } from "@/ee/components/admin/numbers/errors"
import { dayWords } from "@/ee/components/admin/numbers/format"
import { useAssistantKeys, useMakeKey, useRemoveKey, type AssistantKey, type MadeKey } from "@/ee/components/admin/numbers/keys-api"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { AskFirst, CopyLine, Loaded, Panel } from "@/ee/components/admin/numbers/parts"

/**
 * How an admin asks these numbers from their own assistant: a key of its own,
 * made here and shown once, and the line that connects. A key opens the numbers
 * and nothing else of the account's.
 */

/** The new key, in the line that uses it: it is on the screen until the page is left, and nowhere after that. */
function NewKey({ made }: { readonly made: MadeKey }) {
  const { say } = useNumbersLanguage()
  const box = useRef<HTMLDivElement>(null)
  // It came in answer to a button that is further up.
  useEffect(() => {
    box.current?.focus()
  }, [made.id])
  const address = `${window.location.origin}/v1/admin/mcp`
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label={say({ en: "The new key", he: "המפתח החדש" })} className="space-y-2 rounded-lg border border-amber-500/60 p-3">
      <p>{say({ en: "Copy this line now and run it once on your computer. The key in it is not shown again.", he: "להעתיק עכשיו את השורה ולהריץ אותה פעם אחת במחשב. המפתח שבתוכה לא יוצג שוב." })}</p>
      <CopyLine text={`claude mcp add --transport http nodaro-numbers ${address} --header "Authorization: Bearer ${made.key}"`} />
    </div>
  )
}

function usedWords(key: AssistantKey): Words {
  if (key.lastUsedAt === null) return { en: "never used", he: "עוד לא היה בשימוש" }
  return { en: `last used on ${dayWords(key.lastUsedAt, "en")}`, he: `שימוש אחרון ב־${dayWords(key.lastUsedAt, "he")}` }
}

/** Somebody else took it away meanwhile. */
const isGone = (err: Error): boolean => err instanceof ApiError && err.status === 404

function KeyRow({ of: key, onGone }: { readonly of: AssistantKey; readonly onGone: (key: AssistantKey) => void }) {
  const { say } = useNumbersLanguage()
  const remove = useRemoveKey()
  const takeAway = () => remove.mutate(key.id, { onSuccess: () => onGone(key), onError: (err) => isGone(err) && onGone(key) })
  const whose = key.mine ? say({ en: "yours", he: "של החשבון הזה" }) : (key.email ?? say({ en: "another admin's", he: "של מנהל אחר" }))
  return (
    <li className="space-y-2 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0">
          <code dir="ltr" className="font-mono text-xs">…{key.endsWith}</code> · <bdi>{whose}</bdi>
          <span className="text-muted-foreground">
            {" "}
            · {say({ en: `made on ${dayWords(key.createdAt, "en")}`, he: `נוצר ב־${dayWords(key.createdAt, "he")}` })} · {say(usedWords(key))}
          </span>
        </p>
        <AskFirst
          words={{ en: "Take away", he: "ביטול המפתח" }}
          name={{ en: `Take away the key that ends in ${key.endsWith}`, he: `ביטול המפתח שנגמר ב־${key.endsWith}` }}
          ask={{ en: `The key that ends in ${key.endsWith} stops working at once. Take it away?`, he: `המפתח שנגמר ב־${key.endsWith} יפסיק לעבוד מיד. לבטל אותו?` }}
          busy={remove.isPending}
          onYes={takeAway}
        />
      </div>
      {remove.error && !isGone(remove.error) && <p role="alert" className="text-sm text-destructive">{say(errorWords(remove.error))}</p>}
    </li>
  )
}

function Keys({ onGone }: { readonly onGone: (key: AssistantKey) => void }) {
  const { say } = useNumbersLanguage()
  const { data, isLoading, error } = useAssistantKeys()
  const [gone, setGone] = useState<AssistantKey | null>(null)
  const box = useRef<HTMLDivElement>(null)
  // The row that held the keyboard goes with its key.
  useEffect(() => {
    if (gone) box.current?.focus()
  }, [gone])
  const label = say({ en: "The keys there are", he: "המפתחות שיש" })
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label={label} className="space-y-2">
      <p role="status" className="text-sm text-muted-foreground">
        {gone && say({ en: `The key that ends in ${gone.endsWith} does not work any more.`, he: `המפתח שנגמר ב־${gone.endsWith} לא עובד יותר.` })}
      </p>
      <Loaded isLoading={isLoading} error={error} ready={data !== undefined}>
        {data !== undefined && data.length > 0 && (
          <ul aria-label={label} className="divide-y text-sm">
            {data.map((key) => (
              <KeyRow
                key={key.id}
                of={key}
                onGone={(k) => {
                  setGone(k)
                  onGone(k)
                }}
              />
            ))}
          </ul>
        )}
      </Loaded>
    </div>
  )
}

export function AssistantPanel() {
  const { say } = useNumbersLanguage()
  const make = useMakeKey()
  /** The keys made here, the newest first: one that was made is never told again, so nothing but its end takes it off the screen. */
  const [made, setMade] = useState<readonly MadeKey[]>([])
  const forget = (gone: AssistantKey) => {
    setMade((all) => all.filter((k) => k.id !== gone.id))
    // "Five at most" is not so any more.
    if (make.error) make.reset()
  }
  return (
    <Panel
      title={say({ en: "Ask in your own words", he: "לשאול במילים חופשיות" })}
      hint={say({
        en: "The same numbers from Claude Code. It reads only, and is given account ids, never names or addresses.",
        he: "אותם מספרים מתוך קלוד. הוא רק קורא, ומקבל מספרי חשבונות, אף פעם לא שמות או כתובות.",
      })}
    >
      <ol className="list-inside list-decimal space-y-3 text-sm">
        <li className="space-y-2">
          <span>{say({ en: "Make a key for this computer. It opens these numbers and nothing else, and works while you are an admin.", he: "יוצרים מפתח למחשב הזה. הוא פותח רק את המספרים האלה, ועובד כל עוד החשבון הוא של מנהל." })}</span>
          <div>
            <AskFirst words={{ en: "Make a key", he: "יצירת מפתח" }} ask={null} busy={make.isPending} busyWords={{ en: "Making…", he: "נוצר…" }} onYes={() => make.mutate(undefined, { onSuccess: (key) => setMade((all) => [key, ...all]) })} />
          </div>
          {make.error && <p role="alert" className="text-sm text-destructive">{say(errorWords(make.error))}</p>}
          {made.map((key) => (
            <NewKey key={key.id} made={key} />
          ))}
        </li>
        <li>{say({ en: "Ask: “Who is at risk of leaving, and what should we do first?”", he: "ושואלים: \"מי בסיכון לעזוב, ומה לעשות קודם?\"" })}</li>
      </ol>
      <Keys onGone={forget} />
    </Panel>
  )
}
