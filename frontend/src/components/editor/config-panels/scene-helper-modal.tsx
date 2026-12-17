import { type ReactNode } from "react"
import { CachedImage } from "@/components/ui/cached-image"
import type { AddBRollResult, AnchorSceneStyleResult, AuditImagesResult, AuditPromptResult, BridgeToNextSceneResult, FixContinuityResult, GenerateMotionResult, ImageCriticIssue, ImprovePromptResult, OptimizeForModelResult, SceneHelperName, ShotSpec, ValidateMatchCutResult } from "@nodaro/shared/pipeline"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { creditUnits } from "@/lib/credit-units"
import type { SceneHelperState } from "@/hooks/use-scene-helper"
import type { SceneNodeFrontendData } from "@/types/nodes"
import { useT, tx } from "@/lib/i18n"
import { WalletOfferLink, WalletRefusalNote } from "@/components/wallet-refusal-note"

/**
 * §6.11 Scene-Context helper result modal.
 *
 * One dialog component, body switched by `state.name`. Each helper has its own
 * Accept patch logic that builds the partial SceneNodeFrontendData update
 * passed to `onAccept` — the parent owns the actual node-data mutation via the
 * config panel's onUpdate prop.
 *
 * All accept paths use immutable updates (`.map`, spread). The shots array is
 * never mutated in place.
 */
interface Props {
  state: SceneHelperState
  data: SceneNodeFrontendData
  onAccept: (patch: Partial<SceneNodeFrontendData>) => void
  onReject: () => void
}

// Titles for every helper name in the shared `SceneHelperName` union. Typed
// as `Record<SceneHelperName, …>` so adding a new helper to
// `SCENE_HELPER_NAMES` in @nodaro/shared raises a TS error here until a
// title is provided.
function TITLE_MAP(): Record<SceneHelperName, string> {
  return {
  audit_prompt: tx("cfgext.shbAuditPrompt"),
  improve_prompt: tx("cfgext.shbImprovePrompt"),
  generate_motion: tx("cfgext.shbGenerateMotion"),
  optimize_for_model: tx("cfgext.shbOptimizeForModel"),
  add_broll: tx("cfgext.shbAddBRoll"),
  bridge_to_next_scene: tx("cfgext.shmBridgeToNextScene"),
  anchor_scene_style: tx("cfgext.shmAnchorSceneStyle"),
  audit_images: tx("cfgext.shbAuditImages"),
  fix_continuity: tx("cfgext.shbFixContinuity"),
  validate_match_cut: tx("cfgext.shbValidateMatchCut"),
}
}

export function SceneHelperModal({ state, data, onAccept, onReject }: Props) {
  const t = useT()
  if (state.status === "idle") return null

  const helperName = state.name
  return (
    <Dialog open onOpenChange={(open) => !open && onReject()}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{TITLE_MAP()[helperName] ?? helperName}</DialogTitle>
          <DialogDescription>
            {state.status === "loading" && t("cfgext.shmRunning")}
            {state.status === "error" && t("cfgext.shmFailedWithMessage", { message: state.message })}
            {state.status === "ready" && t("cfgext.shmReviewResult")}
          </DialogDescription>
          {/* A deployment's external wallet that declined: its reason, beside the failure's own words. */}
          {state.status === "error" && <WalletRefusalNote refusal={state.walletRefusal} withOffer={false} />}
        </DialogHeader>

        {state.status === "ready" && (
          <SceneHelperResultBody
            state={state}
            data={data}
            onAccept={onAccept}
            onReject={onReject}
          />
        )}

        {state.status === "error" && (
          <DialogFooter className="mt-4">
            {/* A deployment's external wallet that offered a next step: its link beside Close. */}
            <WalletOfferLink refusal={state.walletRefusal} className="self-center" />
            <Button variant="outline" onClick={onReject}>
              {t("common.close")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

type ReadyState = Extract<SceneHelperState, { status: "ready" }>

function SceneHelperResultBody(props: {
  state: ReadyState
  data: SceneNodeFrontendData
  onAccept: (patch: Partial<SceneNodeFrontendData>) => void
  onReject: () => void
}) {
  const { state, data, onAccept, onReject } = props
  // Exhaustive switch over all 10 active helpers (Phase 1B.3 + Phase 1C.1).
  // TS narrows `state.result` to the matching SceneHelperResult[N] inside each
  // branch, so no casts are needed.
  switch (state.name) {
    case "audit_prompt":
      return <AuditPromptBody result={state.result} onReject={onReject} />
    case "improve_prompt":
    case "generate_motion":
    case "optimize_for_model":
      return (
        <PerShotPatchBody
          result={state.result}
          data={data}
          onAccept={onAccept}
          onReject={onReject}
        />
      )
    case "add_broll":
      return (
        <AddBRollBody result={state.result} data={data} onAccept={onAccept} onReject={onReject} />
      )
    case "bridge_to_next_scene":
      return (
        <BridgeBody result={state.result} data={data} onAccept={onAccept} onReject={onReject} />
      )
    case "anchor_scene_style":
      return <AnchorBody result={state.result} onAccept={onAccept} onReject={onReject} />
    case "audit_images":
      return <AuditImagesBody result={state.result} data={data} onReject={onReject} />
    case "fix_continuity":
      return (
        <FixContinuityBody
          result={state.result}
          data={data}
          onAccept={onAccept}
          onReject={onReject}
        />
      )
    case "validate_match_cut":
      return (
        <ValidateMatchCutBody result={state.result} data={data} onReject={onReject} />
      )
    default:
      return null
  }
}

// ─── 6.11.2 Audit Prompt — read-only ────────────────────────────────────────
function AuditPromptBody(props: { result: AuditPromptResult; onReject: () => void }) {
  const { result: audit, onReject } = props
  const t = useT()
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">
        {audit.ok ? t("cfgext.shmNoIssuesFound") : t("cfgext.shmIssueCount", { count: audit.issues_per_shot.length })}
      </p>
      {audit.issues_per_shot.map((issue, idx) => (
        <div key={idx} className="rounded border border-zinc-200 p-2 text-sm">
          <div className="font-medium">
            {issue.shot_id} · {issue.severity}
          </div>
          <div className="text-zinc-600 mt-1">{issue.message}</div>
          <div className="text-zinc-500 mt-1 italic">{t("cfgext.shmSuggested", { fix: issue.suggested_fix })}</div>
        </div>
      ))}
      {audit.scene_level_notes && (
        <div className="text-xs text-zinc-500 italic">{audit.scene_level_notes}</div>
      )}
      <DialogFooter className="mt-4">
        <Button variant="outline" onClick={onReject}>
          {t("common.close")}
        </Button>
      </DialogFooter>
    </div>
  )
}

// ─── 6.11.3 / 6.11.5 / 6.11.6 — same shape: per-shot field overlays ─────────
function PerShotPatchBody(props: {
  result: ImprovePromptResult | GenerateMotionResult | OptimizeForModelResult
  data: SceneNodeFrontendData
  onAccept: (patch: Partial<SceneNodeFrontendData>) => void
  onReject: () => void
}) {
  const { result, data, onAccept, onReject } = props
  const t = useT()
  type ShotUpdate = {
    shot_id: string
    action?: string
    motion_prompt?: string
    dialogue_line?: string
    reasoning?: string
  }
  const updates = result.shots as ReadonlyArray<ShotUpdate>

  const applyPatch = () => {
    // Merge updates into data.shots by shot_id, overlaying provided fields only.
    const next: ShotSpec[] = data.shots.map((s) => {
      const update = updates.find((u) => u.shot_id === s.shot_id)
      if (!update) return s
      return {
        ...s,
        ...(update.action !== undefined ? { action: update.action } : {}),
        ...(update.motion_prompt !== undefined ? { motion_prompt: update.motion_prompt } : {}),
        ...(update.dialogue_line !== undefined ? { dialogue_line: update.dialogue_line } : {}),
      }
    })
    onAccept({ shots: next })
  }

  return (
    <div className="space-y-3">
      {updates.map((s, idx) => (
        <div key={idx} className="rounded border border-zinc-200 p-2 text-sm">
          <div className="font-medium">{s.shot_id}</div>
          {s.action !== undefined && (
            <div className="text-zinc-700 mt-1">{t("cfgext.shmFieldAction", { value: s.action })}</div>
          )}
          {s.motion_prompt !== undefined && (
            <div className="text-zinc-700 mt-1">{t("cfgext.shmFieldMotion", { value: s.motion_prompt })}</div>
          )}
          {s.dialogue_line !== undefined && (
            <div className="text-zinc-700 mt-1">{t("cfgext.shmFieldDialogue", { value: s.dialogue_line })}</div>
          )}
          {s.reasoning && <div className="text-xs text-zinc-500 italic mt-1">{s.reasoning}</div>}
        </div>
      ))}
      <DialogFooter className="mt-4">
        <Button variant="outline" onClick={onReject}>
          {t("cfgext.shmReject")}
        </Button>
        <Button onClick={applyPatch}>{t("cfgext.shmApplyToAll")}</Button>
      </DialogFooter>
    </div>
  )
}

// ─── 6.11.7 Add B-Roll ──────────────────────────────────────────────────────
function AddBRollBody(props: {
  result: AddBRollResult
  data: SceneNodeFrontendData
  onAccept: (patch: Partial<SceneNodeFrontendData>) => void
  onReject: () => void
}) {
  const { result, data, onAccept, onReject } = props
  const t = useT()
  const applyAll = () => {
    // Build insertion map: insert_after_shot_id → candidates[]
    const insertions = new Map<string, AddBRollResult["candidates"]>()
    for (const c of result.candidates) {
      const k = c.proposed_insert_after_shot_id
      const list = insertions.get(k) ?? []
      list.push(c)
      insertions.set(k, list)
    }
    // Walk data.shots, splicing in candidates at the right slots.
    const next: ShotSpec[] = []
    const beforeFirst = insertions.get("before_first") ?? []
    for (const c of beforeFirst) next.push(c.shot)
    for (const s of data.shots) {
      next.push(s)
      const after = insertions.get(s.shot_id) ?? []
      for (const c of after) next.push(c.shot)
    }
    onAccept({
      shots: next,
      duration_seconds: data.duration_seconds + result.scene_duration_delta,
    })
  }
  return (
    <div className="space-y-3">
      <p className="text-sm">
        {t("cfgext.shmAddsInserts", {
          count: result.candidates.length,
          delta: result.scene_duration_delta.toFixed(1),
        })}
      </p>
      {result.candidates.map((c, idx) => (
        <div key={idx} className="rounded border border-zinc-200 p-2 text-sm">
          <div className="font-medium">
            {t("cfgext.shmAfterShot", {
              shot: c.proposed_insert_after_shot_id,
              kind: c.insert_kind,
              duration: c.shot.duration_seconds.toFixed(1),
            })}
          </div>
          <div className="text-zinc-700 mt-1">{c.shot.action}</div>
          <div className="text-xs text-zinc-500 italic mt-1">{c.rationale}</div>
        </div>
      ))}
      <DialogFooter className="mt-4">
        <Button variant="outline" onClick={onReject}>
          {t("cfgext.shmReject")}
        </Button>
        <Button onClick={applyAll}>{t("cfgext.shmApplyAll")}</Button>
      </DialogFooter>
    </div>
  )
}

// ─── 6.11.10 Bridge to Next Scene ───────────────────────────────────────────
function BridgeBody(props: {
  result: BridgeToNextSceneResult
  data: SceneNodeFrontendData
  onAccept: (patch: Partial<SceneNodeFrontendData>) => void
  onReject: () => void
}) {
  const { result, data, onAccept, onReject } = props
  const t = useT()
  const applyPatch = () => {
    const next: ShotSpec[] = data.shots.map((s) =>
      s.shot_id === result.target_shot_id
        ? { ...s, bridge_image_prompt: result.bridge_image_prompt }
        : s,
    )
    onAccept({ shots: next })
  }
  return (
    <div className="space-y-3">
      <div className="rounded border border-zinc-200 p-2 text-sm">
        <div className="font-medium">{t("cfgext.shmBridgeLabel", { shot: result.target_shot_id })}</div>
        <div className="text-zinc-700 mt-1">{result.bridge_image_prompt}</div>
        <div className="text-xs text-zinc-500 italic mt-1">{result.reasoning}</div>
      </div>
      <DialogFooter className="mt-4">
        <Button variant="outline" onClick={onReject}>
          {t("cfgext.shmReject")}
        </Button>
        <Button onClick={applyPatch}>{t("preset.apply")}</Button>
      </DialogFooter>
    </div>
  )
}

// ─── 6.11.11 Anchor Scene Style ─────────────────────────────────────────────
function AnchorBody(props: {
  result: AnchorSceneStyleResult
  onAccept: (patch: Partial<SceneNodeFrontendData>) => void
  onReject: () => void
}) {
  const { result, onAccept, onReject } = props
  const t = useT()
  const applyPatch = () => {
    // SceneNodeDataSchema.scene_anchor_keyframe is AssetRefSchema.nullable() —
    // { asset_id: uuid, url: string }. Matches the helper's returned fields
    // directly.
    onAccept({
      scene_anchor_keyframe: { asset_id: result.asset_id, url: result.asset_url },
    })
  }
  return (
    <div className="space-y-3">
      <div className="aspect-video bg-zinc-100 rounded overflow-hidden">
        <img
          src={result.asset_url}
          alt={t("cfgext.shmSceneAnchorAlt")}
          className="w-full h-full object-cover"
        />
      </div>
      <div className="text-xs text-zinc-500 italic">{result.anchor_prompt}</div>
      <div className="text-xs text-zinc-500">{t("cfgext.shmCreditsSpent", { credits: creditUnits(result.credits_spent) })}</div>
      <DialogFooter className="mt-4">
        <Button variant="outline" onClick={onReject}>
          {t("cfgext.shmReject")}
        </Button>
        <Button onClick={applyPatch}>{t("cfgext.shmUseThisAnchor")}</Button>
      </DialogFooter>
    </div>
  )
}

// ─── Helpers shared by Phase 1C.1 bodies ────────────────────────────────────

/**
 * Severity → Badge variant mapping. `blocking` issues are surfaced as
 * destructive (red), `warning` as default (brand), `info` as outline (neutral).
 */
function severityBadgeVariant(
  severity: ImageCriticIssue["severity"],
): "destructive" | "default" | "outline" {
  switch (severity) {
    case "blocking":
      return "destructive"
    case "warning":
      return "default"
    case "info":
      return "outline"
  }
}

/** Renders a single ImageCriticIssue as a compact chip + message line. */
function ImageCriticIssueLine({ issue }: { issue: ImageCriticIssue }) {
  const t = useT()
  return (
    <div className="flex items-start gap-2 text-xs">
      <Badge variant={severityBadgeVariant(issue.severity)} className="shrink-0">
        {issue.severity}
      </Badge>
      <div className="flex flex-col gap-0.5">
        <span className="font-medium">{issue.type.replace(/_/g, " ")}</span>
        <span className="text-zinc-600">{issue.message}</span>
        {issue.suggested_fix && (
          <span className="text-zinc-500 italic">{t("cfgext.sceneCriticFix", { fix: issue.suggested_fix })}</span>
        )}
      </div>
    </div>
  )
}

/**
 * Compact keyframe thumbnail Card — title in the header, aspect-video image
 * (or a "no keyframe" placeholder) in the body. Used by AuditImagesBody,
 * FixContinuityBody, and ValidateMatchCutBody to render every shot / prior-
 * frame / target-frame tile. The title prop is rendered as part of the
 * header content (ReactNode so callers can include a badge or shot_id suffix);
 * `children` is rendered after the image inside the card body for callers
 * that want to nest verdict text alongside the thumbnail (audit-images).
 */
function KeyframeThumbnail({
  title,
  url,
  emptyLabel,
  children,
}: {
  title: ReactNode
  url?: string | null
  emptyLabel?: string
  children?: ReactNode
}) {
  const t = useT()
  const emptyText = emptyLabel ?? t("cfgext.shmNoKeyframe")
  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-2">
        <CardTitle className="text-xs">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {url ? (
          <div className="aspect-video bg-zinc-100 rounded overflow-hidden">
            <CachedImage
              src={url}
              alt={typeof title === "string" ? title : t("cfgext.shmKeyframeAlt")}
              className="w-full h-full object-cover"
              thumbnail
              thumbnailWidth={192}
            />
          </div>
        ) : (
          <div className="aspect-video bg-zinc-100 rounded flex items-center justify-center text-xs text-zinc-400">
            {emptyText}
          </div>
        )}
        {children}
      </CardContent>
    </Card>
  )
}

/**
 * Renders a critic-verdict block: a `Critic verdict` title + either the
 * notes-as-text empty state (when the verdict has zero issues) or the
 * ImageCriticIssueLine list + an optional notes footer. Used by
 * FixContinuityBody and ValidateMatchCutBody to surface the wrapped
 * `critic_verdict` payload that comes back from the helper.
 */
function CriticVerdictBlock({
  issues,
  notes,
  emptyFallback,
}: {
  issues: ReadonlyArray<ImageCriticIssue>
  notes?: string
  emptyFallback: string
}) {
  const t = useT()
  return (
    <div className="rounded border border-zinc-200 p-2 space-y-1.5">
      <p className="text-xs font-medium">{t("cfgext.shmCriticVerdict")}</p>
      {issues.length === 0 ? (
        <p className="text-xs text-zinc-500 italic">{notes || emptyFallback}</p>
      ) : (
        <>
          {issues.map((issue, idx) => (
            <ImageCriticIssueLine key={idx} issue={issue} />
          ))}
          {notes && (
            <p className="text-xs text-zinc-500 italic mt-1">{notes}</p>
          )}
        </>
      )}
    </div>
  )
}

// ─── 6.11.12 Audit Images — per-shot vision verdict grid ─────────────────────
function AuditImagesBody(props: {
  result: AuditImagesResult
  data: SceneNodeFrontendData
  onReject: () => void
}) {
  const { result, data, onReject } = props
  const t = useT()
  // Cross-reference each entry to its shot for the keyframe thumbnail. Map
  // lookup is O(n*m) here but the scene is bounded to ≤8 shots.
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Badge variant={result.ok ? "outline" : "destructive"}>
          {result.ok ? t("cfgext.shmAllKeyframesPass") : t("cfgext.shmIssuesFound")}
        </Badge>
        <p className="text-xs text-zinc-500">{result.summary}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {result.shot_issues.map((entry) => {
          const shot = data.shots.find((s) => s.shot_id === entry.shot_id)
          const title = (
            <span className="flex items-center justify-between gap-2">
              <span>{entry.shot_id}</span>
              {entry.skipped ? (
                <Badge variant="outline">{t("cfgext.shmNoKeyframe")}</Badge>
              ) : (
                <Badge variant={entry.ok ? "outline" : "destructive"}>
                  {entry.ok ? t("cfgext.shmPass") : t("cfgext.shmFail")}
                </Badge>
              )}
            </span>
          )
          return (
            <KeyframeThumbnail key={entry.shot_id} title={title} url={shot?.keyframe_url}>
              {entry.skipped ? (
                <p className="text-xs text-zinc-500 italic">
                  {t("cfgext.shmSkippedNoKeyframe")}
                </p>
              ) : entry.verdict ? (
                <div className="space-y-1.5">
                  {entry.verdict.issues.length === 0 ? (
                    <p className="text-xs text-zinc-500 italic">
                      {entry.verdict.notes || t("cfgext.shmNoIssues")}
                    </p>
                  ) : (
                    entry.verdict.issues.map((issue, idx) => (
                      <ImageCriticIssueLine key={idx} issue={issue} />
                    ))
                  )}
                </div>
              ) : null}
            </KeyframeThumbnail>
          )
        })}
      </div>
      <DialogFooter className="mt-4">
        <Button variant="outline" onClick={onReject}>
          {t("common.close")}
        </Button>
      </DialogFooter>
    </div>
  )
}

// ─── 6.11.13 Fix Continuity — side-by-side comparison + optional accept ─────
function FixContinuityBody(props: {
  result: FixContinuityResult
  data: SceneNodeFrontendData
  onAccept: (patch: Partial<SceneNodeFrontendData>) => void
  onReject: () => void
}) {
  const { result, data, onAccept, onReject } = props
  const t = useT()
  const targetIdx = data.shots.findIndex((s) => s.shot_id === result.target_shot_id)
  const targetShot = targetIdx >= 0 ? data.shots[targetIdx] : null
  const priorShot = targetIdx > 0 ? data.shots[targetIdx - 1] : null
  const regenerated = result.action === "regenerated" && !!result.new_keyframe_url

  const applyPatch = () => {
    if (!regenerated || !targetShot) return
    const nextShots: ShotSpec[] = data.shots.map((s) =>
      s.shot_id === result.target_shot_id
        ? {
            ...s,
            keyframe_url: result.new_keyframe_url ?? s.keyframe_url,
            keyframe_asset_id: result.new_keyframe_asset_id ?? s.keyframe_asset_id,
          }
        : s,
    )
    onAccept({ shots: nextShots })
  }

  // The "right side" (target keyframe) shows the regenerated frame when one
  // was produced; otherwise the original keyframe (no regen needed).
  const targetSideUrl = regenerated
    ? result.new_keyframe_url
    : targetShot?.keyframe_url

  return (
    <div className="space-y-3">
      <Badge variant={regenerated ? "default" : "outline"}>
        {regenerated ? t("cfgext.shmRegeneratedKeyframe") : t("cfgext.shmNoActionNeeded")}
      </Badge>
      <div className="grid grid-cols-2 gap-2">
        <KeyframeThumbnail
          title={
            <>
              {t("cfgext.shmPriorLastFrame")}
              {priorShot && <span className="ms-1 text-zinc-500">({priorShot.shot_id})</span>}
            </>
          }
          url={priorShot?.last_frame_url}
          emptyLabel={t("cfgext.shmNoLastFrame")}
        />
        <KeyframeThumbnail
          title={
            <>
              {regenerated ? t("cfgext.shmRegeneratedKeyframe") : t("cfgext.shmTargetKeyframe")}
              {targetShot && (
                <span className="ms-1 text-zinc-500">({targetShot.shot_id})</span>
              )}
            </>
          }
          url={targetSideUrl}
        />
      </div>
      <CriticVerdictBlock
        issues={result.critic_verdict.issues}
        notes={result.critic_verdict.notes}
        emptyFallback={t("cfgext.shmNoIssuesContinuity")}
      />
      <DialogFooter className="mt-4">
        <Button variant="outline" onClick={onReject}>
          {regenerated ? t("cfgext.shmReject") : t("common.close")}
        </Button>
        {regenerated && (
          <Button onClick={applyPatch}>{t("cfgext.shmApplyRegenerated")}</Button>
        )}
      </DialogFooter>
    </div>
  )
}

// ─── 6.11.14 Validate Match Cut — strength gauge + side-by-side ─────────────
/** Live getter — a module constant would freeze the labels to the boot locale. */
function MATCH_STRENGTH_BADGE(): Record<
  ValidateMatchCutResult["match_strength"],
  { variant: "outline" | "default" | "destructive"; className: string; label: string }
> {
  return {
  strong: {
    variant: "default",
    className: "bg-green-500 hover:bg-green-500 text-white",
    label: tx("cfgext.shmMatchStrong"),
  },
  moderate: {
    variant: "default",
    className: "bg-yellow-500 hover:bg-yellow-500 text-white",
    label: tx("cfgext.shmMatchModerate"),
  },
  weak: {
    variant: "default",
    className: "bg-orange-500 hover:bg-orange-500 text-white",
    label: tx("cfgext.shmMatchWeak"),
  },
  break: { variant: "destructive", className: "", label: tx("cfgext.shmMatchBreak") },
}
}

function ValidateMatchCutBody(props: {
  result: ValidateMatchCutResult
  data: SceneNodeFrontendData
  onReject: () => void
}) {
  const { result, data, onReject } = props
  const t = useT()
  const [shotAId, shotBId] = result.shot_pair
  const shotA = data.shots.find((s) => s.shot_id === shotAId)
  const shotB = data.shots.find((s) => s.shot_id === shotBId)
  const badge = MATCH_STRENGTH_BADGE()[result.match_strength]
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Badge variant={badge.variant} className={badge.className}>
          {badge.label}
        </Badge>
        <p className="text-xs text-zinc-500">
          {shotAId} → {shotBId}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <KeyframeThumbnail title={t("cfgext.shmShotAOut")} url={shotA?.keyframe_url} />
        <KeyframeThumbnail title={t("cfgext.shmShotBIn")} url={shotB?.keyframe_url} />
      </div>
      <CriticVerdictBlock
        issues={result.critic_verdict.issues}
        notes={result.critic_verdict.notes}
        emptyFallback={t("cfgext.shmNoIssues")}
      />
      {result.suggested_adjustments && (
        <div className="rounded border border-zinc-200 p-2">
          <p className="text-xs font-medium">{t("cfgext.shmSuggestedAdjustments")}</p>
          <p className="text-xs text-zinc-700 mt-1">{result.suggested_adjustments}</p>
        </div>
      )}
      <DialogFooter className="mt-4">
        <Button variant="outline" onClick={onReject}>
          {t("common.close")}
        </Button>
      </DialogFooter>
    </div>
  )
}
