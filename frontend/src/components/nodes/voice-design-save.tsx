"use client"

import { useState } from "react"
import { Check, Copy, Save } from "lucide-react"
import { toast } from "sonner"
import { savedDesignedVoice, shownResultJobId, withSavedDesignedVoice } from "@nodaro/render-rules"
import { useT, tx } from "@/lib/i18n"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { isNodeOf } from "@/lib/workflow-node"
import { useSavedVoicesStatus, useSaveDesignedVoice, useVoiceClones } from "@/hooks/use-voice-clones"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { RESULT_ACTION_IDLE, RESULT_ACTION_SHAPE } from "@/components/editor/result-action-look"
import { cn } from "@/lib/utils"
import type { VoiceDesignData } from "@/types/nodes"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

/** The longest name a voice is kept under (the server's own limit). */
const NAME_MAX = 100

/** A job the server knows: a result that never had one carries a made-up id, which the save would refuse. */
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Where the action is drawn: on the node's card, or among a result's actions in the settings panel. */
type VoiceDesignSavePlacement = "node" | "panel"

/**
 * The action as a button: the shape every action on a result wears, across
 * the width it is given. On the card its label is centred under the player; in
 * the panel it lines up with Save to Library above it.
 */
const ACTION: Readonly<Record<VoiceDesignSavePlacement, string>> = {
  node: cn("nodrag nopan w-full justify-center", RESULT_ACTION_SHAPE),
  panel: cn("w-full", RESULT_ACTION_SHAPE),
}

/** The result is saved: the same button, in the colour of a thing that is done. */
const SAVED = "bg-green-500/10 text-green-700 dark:text-green-400 hover:bg-green-500/20"

/**
 * Save voice, for the result a Voice Design node shows: drawn on the node,
 * under the player, and in the settings panel's Latest results, under Save to
 * Library (results-gallery-actions.tsx).
 *
 * A run leaves an audio sample and a preview id that is not a voice yet. Saving
 * the result the node shows makes a voice the account can use again, and the
 * node records, under that result's job, the voice it was saved as: what the
 * `voiceId` output then hands on (@nodaro/render-rules saved-designed-voice.ts).
 *
 * It is a button, in the look of an action on a result (result-action-look.ts),
 * in both places. Drawn only where there is something to act on: a saved
 * result shows the name it was saved under (a click copies the voice id); any
 * other shown result offers Save, where the deployment has saved voices
 * switched on. Before that is known nothing is drawn, so the action never
 * appears and is then taken away. An account on the free plan is offered the
 * action too, and it says what the account needs instead of taking a name.
 */
export function VoiceDesignSave({
  nodeId,
  data,
  placement = "node",
}: {
  readonly nodeId: string
  readonly data: VoiceDesignData
  readonly placement?: VoiceDesignSavePlacement
}) {
  const t = useT()
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const shownJobId = shownResultJobId(data)
  const jobId = shownJobId !== undefined && JOB_ID.test(shownJobId) ? shownJobId : undefined
  const mark = savedDesignedVoice(data)
  // One read serves both: whether saving is offered here, and whether the
  // account still keeps the voice a mark names. Not asked for a node with no result.
  const hasResult = jobId !== undefined
  const { data: status } = useSavedVoicesStatus(hasResult)
  const { data: voices } = useVoiceClones(hasResult)
  const save = useSaveDesignedVoice()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [copied, setCopied] = useState(false)

  if (jobId === undefined) return null

  // A mark whose voice was deleted since reads as not saved, so it can be saved again.
  const saved = mark && (voices === undefined || voices.some((voice) => voice.elevenlabsVoiceId === mark.voiceId)) ? mark : undefined

  if (saved) {
    return (
      <button
        type="button"
        className={cn(ACTION[placement], SAVED)}
        title={t("node.voiceIdValue", { id: saved.voiceId })}
        onClick={(e) => {
          e.stopPropagation()
          // Refused where the page may not write to the clipboard: nothing was copied, so nothing says it was.
          navigator.clipboard.writeText(saved.voiceId).then(
            () => {
              setCopied(true)
              setTimeout(() => setCopied(false), 2000)
            },
            () => undefined,
          )
        }}
      >
        {copied ? <Check className="w-3 h-3 shrink-0" /> : <Copy className="w-3 h-3 shrink-0" />}
        <span className="min-w-0 truncate">{t("node.savedVoiceAs", { name: saved.name })}</span>
        {/* The tick is visual only: this says it to a screen reader. */}
        <span className="sr-only" role="status">
          {copied ? t("common.copied") : ""}
        </span>
      </button>
    )
  }

  if (!status?.enabled || data.executionStatus === "running" || data.executionStatus === "pending") return null

  const trimmed = name.trim()

  async function submit() {
    if (!trimmed || save.isPending || jobId === undefined) return
    try {
      const voice = await save.mutateAsync({ jobId, name: trimmed })
      // The node as it is NOW: another result may have been saved while this request was out.
      const node = useWorkflowStore.getState().nodes.find((candidate) => candidate.id === nodeId)
      const current = isNodeOf(node, "voice-design") ? node.data : data
      updateNodeData(nodeId, {
        savedVoices: withSavedDesignedVoice(current.savedVoices, jobId, { voiceId: voice.elevenlabsVoiceId, name: voice.name }),
      })
      toast.success(tx("node.voiceSaved", { name: voice.name }))
      setOpen(false)
      setName("")
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : tx("apiErr.saveDesignedVoice"), ...walletOfferToastArgs(err))
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn(ACTION[placement], RESULT_ACTION_IDLE)} onClick={(e) => e.stopPropagation()}>
          <Save className="w-3 h-3 shrink-0" />
          <span className="min-w-0 truncate">{t("node.saveVoice")}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3" align="start">
        {status.upgradeRequired ? (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-muted-foreground text-start">{t("node.saveVoicePaidOnly")}</p>
            <Button asChild size="sm">
              <a href="/pricing" target="_blank" rel="noopener noreferrer">
                {t("credits.upgradePlanCta")}
              </a>
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <p className="text-xs text-muted-foreground text-start">{t("node.saveVoiceHint")}</p>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={NAME_MAX}
              placeholder={t("node.saveVoiceName")}
              aria-label={t("node.saveVoiceName")}
              className="h-8 text-sm"
            />
            <Button type="submit" size="sm" disabled={!trimmed || save.isPending}>
              {save.isPending ? t("common.saving") : t("common.save")}
            </Button>
          </form>
        )}
      </PopoverContent>
    </Popover>
  )
}
