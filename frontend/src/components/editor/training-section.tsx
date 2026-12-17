"use client"

/**
 * High-fidelity model (Character LoRA training) section, rendered inside the
 * Character page modal's Main tab. Self-contained: owns its own polling, busy
 * state, image-count derivation, and mutation handlers. Writes back to the
 * canvas character node via `updateNodeData` so the badge + payload-builder
 * see fresh state.
 *
 * Cloud edition only. Renders nothing when `hasCredits()` is false.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { useT, tx } from "@/lib/i18n"
import { Button } from "@/components/ui/button"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { hasCredits } from "@/lib/edition"
import { CHARACTER_LORA_TRAINING_CREDITS } from "@/lib/pricing-data"
import {
  deleteCharacterLora,
  getCharacterTraining,
  startCharacterTraining,
  type TrainingStatus,
} from "@/lib/api"
import type { CharacterNodeData } from "@/types/nodes"
import { isNodeOf } from "@/lib/workflow-node"
import { formatDate, formatNumber } from "@/lib/i18n/format"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

interface TrainingSectionProps {
  readonly characterNodeId: string
  readonly data: CharacterNodeData | null
}

const POLL_INTERVAL_MS = 8000
const MIN_PHOTOS = 4

export function TrainingSection({ characterNodeId, data }: TrainingSectionProps) {
  const t = useT()
  const trainingEnabled = hasCredits()
  const [training, setTraining] = useState<TrainingStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)

  // Mirror of backend `collectTrainingImages` — must include the same 7
  // buckets or the "N / 4 photos" gate disagrees with the route's actual
  // count. Keep in sync with backend/src/lib/character-lora.ts.
  const trainingImageCount = useMemo(() => {
    if (!data) return 0
    const urls = new Set<string>()
    if (data.sourceImageUrl) urls.add(data.sourceImageUrl)
    for (const r of data.referencePhotos ?? []) if (r.url) urls.add(r.url)
    for (const a of data.expressions ?? []) if (a.url) urls.add(a.url)
    for (const a of data.poses ?? []) if (a.url) urls.add(a.url)
    for (const a of data.angles ?? []) if (a.url) urls.add(a.url)
    for (const a of data.bodyAngles ?? []) if (a.url) urls.add(a.url)
    for (const a of data.lightingVariations ?? []) if (a.url) urls.add(a.url)
    return urls.size
  }, [data])

  // Fetch + 8s-interval poll while in-flight. Polling-primary live updates
  // per design §6.5 (Realtime would require a separate migration to publish
  // `characters` on supabase_realtime).
  useEffect(() => {
    if (!trainingEnabled || !data?.characterDbId) return
    const characterId = data.characterDbId
    let cancelled = false
    const tick = async () => {
      try {
        const t = await getCharacterTraining(characterId)
        if (cancelled) return
        setTraining(t)
        // Only write to canvas when something actually changed — polling for
        // ~15 min would otherwise produce ~112 noisy updateNodeData calls.
        const nextStatus = t.status === "untrained" ? null : t.status
        const currentNode = useWorkflowStore
          .getState()
          .nodes.find((n) => n.id === characterNodeId)
        const currentData = isNodeOf(currentNode, "character") ? currentNode.data : undefined
        if (
          currentData?.loraTrainingStatus !== nextStatus ||
          currentData?.loraReplicateVersion !== t.version ||
          currentData?.loraTriggerWord !== t.triggerWord
        ) {
          updateNodeData(characterNodeId, {
            loraTrainingStatus: nextStatus,
            loraReplicateVersion: t.version,
            loraTriggerWord: t.triggerWord,
          })
        }
        if (t.status === "queued" || t.status === "training") {
          pollTimerRef.current = setTimeout(tick, POLL_INTERVAL_MS)
        }
      } catch {
        // Network blip — retry once after the same interval.
        if (!cancelled) pollTimerRef.current = setTimeout(tick, POLL_INTERVAL_MS)
      }
    }
    tick()
    return () => {
      cancelled = true
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current)
    }
  }, [trainingEnabled, data?.characterDbId, characterNodeId, updateNodeData])

  const handleStart = useCallback(async () => {
    if (!data?.characterDbId || busy) return
    setBusy(true)
    try {
      await startCharacterTraining(data.characterDbId)
      toast.success(tx("editor.trainingStarted"))
      setTraining({
        status: "queued",
        trainingId: null,
        error: null,
        trainedAt: null,
        version: null,
        triggerWord: null,
        imageCount: trainingImageCount,
      })
    } catch (err) {
      toast.error((err as Error).message, ...walletOfferToastArgs(err))
    } finally {
      setBusy(false)
    }
  }, [data?.characterDbId, busy, trainingImageCount])

  const handleRemove = useCallback(async () => {
    if (!data?.characterDbId || busy) return
    // A training still running was already sent to the model: stopping it is
    // charged, not refunded (the stop rule), so the confirm says so.
    const stopsTraining = training?.status === "training"
    if (
      !window.confirm(
        tx(stopsTraining ? "studio.confirmStopTraining" : "editor.trainingRemoveConfirm"),
      )
    )
      return
    setBusy(true)
    try {
      await deleteCharacterLora(data.characterDbId)
      toast.success(tx("editor.trainedModelRemoved"))
      setTraining({
        status: "untrained",
        trainingId: null,
        error: null,
        trainedAt: null,
        version: null,
        triggerWord: null,
        imageCount: null,
      })
      updateNodeData(characterNodeId, {
        loraTrainingStatus: null,
        loraReplicateVersion: null,
        loraTriggerWord: null,
      })
    } catch (err) {
      toast.error((err as Error).message, ...walletOfferToastArgs(err))
    } finally {
      setBusy(false)
    }
  }, [data?.characterDbId, busy, characterNodeId, updateNodeData, training?.status])

  if (!trainingEnabled) return null

  const status = training?.status ?? "untrained"
  const insufficientPhotos = trainingImageCount < MIN_PHOTOS

  return (
    <section className="mb-6 border-t border-border dark:border-[#2D2D2D] pt-4">
      <header className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold">{t("editor.highFidelityModel")}</h3>
        <span className="text-[11px] text-muted-foreground">
          {t("editor.trainingCostLine", { credits: formatNumber(CHARACTER_LORA_TRAINING_CREDITS) })}
        </span>
      </header>

      {status === "succeeded" && (
        <div className="flex items-center gap-3 text-sm flex-wrap">
          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
            {t("editor.trainedBadge")}
          </span>
          <span className="text-muted-foreground text-xs">
            {training?.trainedAt
              ? t("editor.trainedOn", { date: formatDate(training.trainedAt) })
              : ""}
          </span>
          <button
            type="button"
            className="text-xs underline text-muted-foreground hover:text-foreground disabled:opacity-40"
            disabled={busy || insufficientPhotos}
            onClick={handleStart}
            title={t("editor.retrainTitle")}
          >
            {t("editor.retrain")}
          </button>
          <button
            type="button"
            className="text-xs underline text-muted-foreground hover:text-red-500 ms-auto disabled:opacity-40"
            disabled={busy}
            onClick={handleRemove}
          >
            {t("common.remove")}
          </button>
        </div>
      )}

      {(status === "queued" || status === "training") && (
        <div className="flex items-center gap-3 text-sm">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
          <span className="text-muted-foreground">{t("editor.trainingInProgress")}</span>
          <button
            type="button"
            className="text-xs underline text-muted-foreground hover:text-red-500 ms-auto disabled:opacity-40"
            disabled={busy}
            onClick={handleRemove}
          >
            {t("common.cancel")}
          </button>
        </div>
      )}

      {status === "failed" && (
        <div className="flex flex-col gap-2 text-sm">
          <div className="text-red-500 text-xs">
            {t("editor.trainingFailed", { error: training?.error ?? t("run.unknownError") })}
          </div>
          <button
            type="button"
            className="self-start text-xs underline hover:text-foreground disabled:opacity-40"
            disabled={busy || insufficientPhotos}
            onClick={handleStart}
          >
            {t("common.tryAgain")}
          </button>
        </div>
      )}

      {(status === "untrained" || status === "cancelled") && (
        <div className="flex flex-col gap-2 text-sm">
          <p className="text-muted-foreground text-xs">
            {t("editor.trainingDescription")}
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              size="sm"
              onClick={handleStart}
              disabled={busy || insufficientPhotos}
              className="bg-cta hover:bg-cta-hover text-white text-xs font-medium"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                t("editor.trainHighFidelity")
              )}
            </Button>
            <span className="text-xs text-muted-foreground">
              {t("editor.photosCount", { count: trainingImageCount, min: MIN_PHOTOS })}
              {insufficientPhotos && t("editor.addMoreReferences")}
            </span>
          </div>
        </div>
      )}
    </section>
  )
}
