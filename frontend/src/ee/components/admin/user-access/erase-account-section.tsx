import { useId, useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { Loader2, Trash2, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import {
  ErasureError,
  useEraseAccount,
  useErasurePreview,
  type ErasurePreview,
  type ErasureRefusal,
  type ErasureResult,
} from "@/ee/hooks/queries/use-admin-erasure"
import { KEPT_KINDS, REFUSAL_WORDS, REMOVED_KINDS, STATUS_WORDS, W } from "./erase-account-words"

/**
 * "Delete account permanently…" in Access & risk: a data erasure request.
 * Opens a dialog that first shows everything that would be removed, kept and
 * why, then asks for the account's email typed out, then shows what was done.
 * Every refusal and every check is the server's (ee/routes/admin-account-erasure.ts);
 * this decides nothing the server would not.
 */
export function EraseAccountSection({ userId, email }: { readonly userId: string; readonly email: string | null }) {
  const { say, dir } = useNumbersLanguage()
  const [open, setOpen] = useState(false)
  return (
    <div className="space-y-2 border-t pt-3 text-xs" dir={dir}>
      <p className="text-muted-foreground">{say(W.explain)}</p>
      <Button size="sm" variant="outline" className="text-destructive" onClick={() => setOpen(true)}>
        <Trash2 className="me-1 h-3 w-3" />
        {say(W.open)}
      </Button>
      {open && <EraseAccountDialog userId={userId} email={email} onClose={() => setOpen(false)} />}
    </div>
  )
}

function EraseAccountDialog({ userId, email, onClose }: { readonly userId: string; readonly email: string | null; readonly onClose: () => void }) {
  const { say, dir } = useNumbersLanguage()
  const preview = useErasurePreview(userId, true)
  const erase = useEraseAccount()
  const [typed, setTyped] = useState("")
  const [result, setResult] = useState<ErasureResult | null>(null)
  const [refusals, setRefusals] = useState<readonly ErasureRefusal[]>([])
  const inputId = useId()

  const run = async () => {
    setRefusals([])
    try {
      setResult(await erase.mutateAsync({ userId, confirm: typed }))
    } catch (err) {
      if (err instanceof ErasureError && err.result) setRefusals(err.result.refusals)
      else setRefusals([{ code: "inventory_unreadable", message: err instanceof Error ? err.message : String(err) }])
    }
  }

  const p = preview.data
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" dir={dir}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="h-4 w-4 text-destructive" />
            {say(W.title)}
          </DialogTitle>
          <DialogDescription>{email ?? userId}</DialogDescription>
        </DialogHeader>

        {result ? (
          <ResultView result={result} />
        ) : preview.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {say(W.loading)}
          </p>
        ) : preview.isError || !p ? (
          <div className="space-y-2 text-sm">
            <p>{say(W.loadFailed)}</p>
            <Button size="sm" variant="outline" onClick={() => void preview.refetch()}>
              {say(W.tryAgain)}
            </Button>
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <PreviewView preview={p} />
            {refusals.length > 0 && <RefusalList refusals={refusals} />}
            {p.state === "ready" && (
              <div className="space-y-1">
                <Label htmlFor={inputId}>{say(p.confirmWith === "email" ? W.confirmEmail : W.confirmId)}</Label>
                <Input id={inputId} value={typed} autoComplete="off" spellCheck={false} dir="ltr" onChange={(e) => setTyped(e.target.value)} />
              </div>
            )}
          </div>
        )}

        <DialogFooter className="gap-2">
          {result ? (
            <>
              {result.status === "erased" || result.status === "erased_with_problems" || result.status === "already_erased" ? (
                <Button asChild variant="outline">
                  <Link to="/admin/users">{say(W.backToUsers)}</Link>
                </Button>
              ) : null}
              <Button variant="ghost" onClick={onClose}>
                {say(W.close)}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose}>
                {say(W.cancel)}
              </Button>
              {p?.state === "ready" && (
                <Button variant="destructive" disabled={typed.trim().length === 0 || erase.isPending} onClick={() => void run()}>
                  {erase.isPending && <Loader2 className="me-1 h-3 w-3 animate-spin" />}
                  {say(W.erase)}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RefusalList({ refusals }: { readonly refusals: readonly ErasureRefusal[] }) {
  const { say } = useNumbersLanguage()
  return (
    <div role="alert" className="space-y-1 rounded-md border border-destructive/40 p-2">
      <p className="flex items-center gap-1 font-medium text-destructive">
        <TriangleAlert className="h-3 w-3" /> {say(W.refused)}
      </p>
      <ul className="list-disc space-y-1 ps-5">
        {refusals.map((r) => (
          <li key={r.code}>
            {REFUSAL_WORDS[r.code] ? say(REFUSAL_WORDS[r.code]) : r.message}
            {r.columns && r.columns.length > 0 && (
              <span className="block font-mono text-xs text-muted-foreground" dir="ltr">
                {r.columns.join(", ")}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function PreviewView({ preview }: { readonly preview: ErasurePreview }) {
  const { say } = useNumbersLanguage()
  if (preview.state === "already_erased") return <p>{say(W.alreadyErased)}</p>
  const removed = preview.database.filter((l) => REMOVED_KINDS.has(l.plan.kind))
  const kept = preview.database.filter((l) => KEPT_KINDS.has(l.plan.kind))
  const t = preview.thirdParties
  return (
    <div className="space-y-3">
      {preview.refusals.length > 0 && <RefusalList refusals={preview.refusals} />}
      <Block title={say(W.removed)}>
        <ul className="space-y-0.5 font-mono text-xs" dir="ltr">
          {removed.map((l) => (
            <li key={l.column}>
              {l.column} · {l.rows ?? "?"} {say(W.rows)}
            </li>
          ))}
        </ul>
      </Block>
      {preview.storage && (
        <Block title={say(W.files)}>
          <p dir="ltr">
            {preview.storage.files} + {preview.storage.editorFiles} ({preview.storage.folders} folders)
            {preview.storage.keptShared > 0 ? ` · ${preview.storage.keptShared} shared, kept` : ""}
          </p>
        </Block>
      )}
      {t && (
        <Block title={say(W.elsewhere)}>
          <ul className="list-disc space-y-0.5 ps-5">
            {t.loopsConfigured && <li>{say(W.loops)}</li>}
            {t.stripeCustomerId && <li>{say(t.everPaid ? W.paidKept : W.stripeDeleted)}</li>}
            <li dir="ltr">
              Replicate models: {t.trainedModels} · ElevenLabs voices: {t.providerVoices} · social connections: {t.socialConnections} · browsers: {t.visitorIds}
            </li>
          </ul>
        </Block>
      )}
      {kept.length > 0 && (
        <Block title={say(W.kept)}>
          <ul className="space-y-1 text-xs">
            {kept.map((l) => (
              <li key={l.column}>
                <span className="font-mono" dir="ltr">
                  {l.column} · {l.rows}
                </span>
                {l.plan.reason ? <span className="block text-muted-foreground">{l.plan.reason}</span> : null}
              </li>
            ))}
          </ul>
        </Block>
      )}
      <ManualSteps steps={preview.manualSteps} />
    </div>
  )
}

function ResultView({ result }: { readonly result: ErasureResult }) {
  const { say } = useNumbersLanguage()
  return (
    <div className="space-y-3 text-sm" role="status">
      <p className="font-medium">{say(STATUS_WORDS[result.status])}</p>
      {result.done.length > 0 && <Lines title={say(W.done)} lines={result.done} />}
      {result.kept.length > 0 && <Lines title={say(W.kept)} lines={result.kept} />}
      {result.problems.length > 0 && <Lines title={say(W.problems)} lines={result.problems} />}
      <ManualSteps steps={result.manualSteps} />
    </div>
  )
}

function ManualSteps({ steps }: { readonly steps: readonly string[] }) {
  const { say } = useNumbersLanguage()
  return steps.length > 0 ? <Lines title={say(W.manual)} lines={steps} /> : null
}

function Lines({ title, lines }: { readonly title: string; readonly lines: readonly string[] }) {
  return (
    <Block title={title}>
      <ul className="list-disc space-y-0.5 ps-5 text-xs" dir="ltr">
        {lines.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
    </Block>
  )
}

function Block({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="text-xs font-medium uppercase text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}
