import { memo } from "react"
import { Copy, FileText } from "lucide-react"
import { toast } from "sonner"
import { StatusBadge, GlassCard, GlassButton, UnhideBanner, resolveTextCardActions, type OutputStatus, type OutputCardActions } from "./shared"
import { ActionMenu } from "./action-menu"
import { ActionBar } from "./action-bar"
import { shareMedia } from "./share-utils"
import { useT } from "@/lib/i18n"

interface TextOutputCardProps {
  label: string
  status: OutputStatus
  text?: string
  nodeId?: string
  actions?: OutputCardActions
  /** What a failed card says in place of "generation failed" (a deployment wallet's reason); absent: as before. */
  failedText?: string
}

function TextOutputCardImpl({ label, status, text, nodeId, actions, failedText }: TextOutputCardProps) {
  const t = useT()
  const bound = resolveTextCardActions(actions, nodeId)
  return (
    <GlassCard>
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{label}</span>
        <div className="flex items-center gap-2">
          <StatusBadge status={status} />
          {text && (
            <GlassButton
              onClick={() => { navigator.clipboard.writeText(text); toast.success(t("node.textCopied")) }}
              title={t("common.copy")}
            >
              <Copy className="w-3.5 h-3.5" />
            </GlassButton>
          )}
          {text && (
            <div className="hidden md:block">
              <ActionMenu
                mediaType="text"
                onShare={() => shareMedia({ text, title: label, type: "text" })}
                onHide={bound.onHide}
              />
            </div>
          )}
        </div>
      </div>

      {status === "running" || status === "waiting" ? (
        <div className="flex items-center h-20 rounded-lg bg-muted/30 px-4">
          {/* Animated typing dots */}
          <div className="flex gap-1.5">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="w-2 h-2 rounded-full bg-[#ff0073]/50"
                style={{
                  animation: "typing-dots 1.4s ease-in-out infinite",
                  animationDelay: `${i * 0.2}s`,
                }}
              />
            ))}
          </div>
        </div>
      ) : text ? (
        <>
          <div dir="auto" className="bg-muted/30 rounded-lg p-3 text-sm text-foreground whitespace-pre-wrap max-h-64 overflow-y-auto border border-border leading-relaxed">
            {text}
          </div>
          <ActionBar
            mediaType="text"
            label={label}
            onShare={() => shareMedia({ text, title: label, type: "text" })}
            onHide={bound.onHide}
          />
          {bound.isRevealed && bound.onUnhide && (
            <UnhideBanner onUnhide={bound.onUnhide} />
          )}
        </>
      ) : (
        <div className="flex flex-col items-center justify-center h-20 rounded-lg bg-muted/30 text-muted-foreground">
          <FileText className="w-8 h-8 mb-1 animate-pulse" />
          <span className="text-xs">
            {status === "failed" ? (failedText ?? t("present.generationFailed")) : t("present.awaitingGeneration")}
          </span>
        </div>
      )}
    </GlassCard>
  )
}

export const TextOutputCard = memo(TextOutputCardImpl)
