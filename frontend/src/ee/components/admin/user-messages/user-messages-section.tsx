/**
 * The "Message user" action and the conversation log beneath it, as one block
 * on the user's admin detail view.
 *
 * Kept together because they are one story: what you can say, and what has
 * already been said. An admin about to send "we spotted a failure in your run"
 * needs to see that someone else sent that same message an hour ago.
 *
 * The per-user dashboard opens the composer from its own buttons (the action
 * row, the template starters, the next best action): it passes `composer`, and
 * the section then follows that state and leaves its own header out.
 */
import { useState } from "react"
import { Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { MessageUserDialog } from "./message-user-dialog"
import { MessageHistory } from "./message-history"

/** The composer's state when a page drives it: open on a template, or closed. */
export interface ComposerControl {
  /** The template to open on; null while closed. */
  readonly templateId: string | null
  readonly onClose: () => void
}

export function UserMessagesSection({
  userId,
  userEmail,
  composer,
}: {
  readonly userId: string
  readonly userEmail: string
  readonly composer?: ComposerControl
}) {
  const [ownOpen, setOwnOpen] = useState(false)
  const open = composer ? composer.templateId !== null : ownOpen

  return (
    <div className="space-y-3">
      {!composer && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Mail className="h-4 w-4" />
            Messages
          </div>
          <Button size="sm" variant="outline" onClick={() => setOwnOpen(true)}>
            <Mail className="mr-1.5 h-3.5 w-3.5" />
            Message user
          </Button>
        </div>
      )}

      <MessageHistory userId={userId} />

      {/* Mounted only while open so the templates query is not fired for every
          expanded row on the users table. Keyed by the template, so a starter
          opens a fresh form on its own template. */}
      {open && (
        <MessageUserDialog
          key={composer?.templateId ?? "own"}
          open={open}
          onOpenChange={(next) => {
            if (next) return
            if (composer) composer.onClose()
            else setOwnOpen(false)
          }}
          userId={userId}
          userEmail={userEmail}
          initialTemplateId={composer?.templateId ?? undefined}
        />
      )}
    </div>
  )
}
