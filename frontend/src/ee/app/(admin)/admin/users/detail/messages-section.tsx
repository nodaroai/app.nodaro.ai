import type { ReactNode } from "react"
import { Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { UserMessagesSection } from "@/ee/components/admin/user-messages/user-messages-section"
import { Section, SectionState } from "./section"
import { consentAnsweredAt, consentLabel, shortDateTime } from "./format"
import type { ConsentView, OverviewResponse } from "./types"

/** The message templates the server offers (backend admin message templates), with their starter buttons. */
const STARTERS: readonly { readonly id: string; readonly label: string }[] = [
  { id: "issue_detected", label: "We spotted an issue" },
  { id: "credits_refunded", label: "We refunded credits" },
  { id: "general_followup", label: "General follow-up" },
]

export const DEFAULT_TEMPLATE = "general_followup"

export function MessagesSection({
  userId,
  email,
  overview,
  composerTemplate,
  onCompose,
  onClose,
}: {
  readonly userId: string
  readonly email: string
  readonly overview: { readonly data: OverviewResponse | undefined; readonly isLoading: boolean; readonly error: Error | null }
  /** The template the composer is open on; null while closed. */
  readonly composerTemplate: string | null
  readonly onCompose: (templateId: string) => void
  readonly onClose: () => void
}) {
  return (
    <Section
      id="messages"
      title="Messages to this user"
      tone="blue"
      aside={
        <Button className="bg-blue-600 text-white hover:bg-blue-700" onClick={() => onCompose(DEFAULT_TEMPLATE)}>
          <Mail className="h-4 w-4 me-2" />
          New message
        </Button>
      }
    >
      <p className="text-sm text-muted-foreground">
        Write to them by email from a template. Every message any admin sent them is listed below, so check it first.
      </p>
      <div className="flex flex-wrap gap-2">
        {STARTERS.map((s) => (
          <Button key={s.id} variant="outline" size="sm" onClick={() => onCompose(s.id)}>
            {s.label}
          </Button>
        ))}
      </div>

      <SectionState isLoading={overview.isLoading} error={overview.error} ready={overview.data !== undefined}>
        {overview.data && <ConsentGrid consent={overview.data.consent} />}
      </SectionState>
      <p className="text-xs text-muted-foreground">
        Service emails about their account and runs are always allowed. This answer is only about marketing.
      </p>

      <UserMessagesSection userId={userId} userEmail={email} composer={{ templateId: composerTemplate, onClose }} />
    </Section>
  )
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="rounded-lg border bg-background p-3 space-y-0.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium break-words">{children}</p>
    </div>
  )
}

function ConsentGrid({ consent }: { readonly consent: ConsentView }) {
  const answeredAt = consentAnsweredAt(consent)
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="consent-grid">
      <Fact label="Marketing emails">
        <span className="capitalize">{consentLabel(consent.status)}</span>
        {answeredAt ? <span className="text-muted-foreground font-normal"> · {shortDateTime(answeredAt)}</span> : null}
      </Fact>
      <Fact label="Where they answered">{consent.sourceApp ?? "—"}</Fact>
      <Fact label="Times asked">
        {consent.timesShown}
        {consent.lastShownAt ? <span className="text-muted-foreground font-normal"> · last {shortDateTime(consent.lastShownAt)}</span> : null}
      </Fact>
      <Fact label="Consent version">{consent.consentVersion ?? "—"}</Fact>
      <Fact label="Mailing list">{consent.syncPending ? "Sync pending" : "Up to date"}</Fact>
    </div>
  )
}
