import { useEffect, useMemo, useState } from "react"
import { STYLE_PRESETS } from "@nodaro/prompts/presets"
import { pipelinesApi } from "@/lib/pipelines-api"
import { useT, tx, type MessageKey } from "@/lib/i18n"
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import { walletRefusalOf } from "@/lib/wallet-refusal-copy"
import { WalletRefusalNote } from "@/components/wallet-refusal-note"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "@nodaro/shared/model-catalog"
import { useWalletNotedState } from "@/hooks/use-wallet-refusal-note"

/**
 * Phase 3 — "Nodaro Cinema" Composer Spec (design anchor).
 *
 * The cinematic shot composer from the approved mockup: a COMPOSER SPEC panel
 * (FRAMING / DIRECTING) beside a slate-styled preview. Reads scene/shot data
 * from the pipeline and saves per-shot edits via `editShot` / re-rolls the
 * keyframe via `regenerateKeyframe` (the routes already built). Cosmetic
 * technical fields (lens, grade, motion strength, TTS) are surfaced to match
 * the mockup; the load-bearing ones (keyframe + motion prompt, duration,
 * entities, model) are wired to real data.
 */

interface ShotView {
  shot_id?: string
  camera?: { shot_type?: string; angle?: string; motion?: string }
  motion_prompt?: string
  dialogue_line?: string | null
  duration_seconds?: number
  visual_keyframe_prompt?: string
  keyframe_url?: string | null
  video_url?: string | null
}
interface SceneNodeDataView {
  scene_id?: string
  description?: string
  video_model?: string
  image_model?: string
  cast_keys?: string[]
  location_key?: string
  object_keys?: string[]
  shots?: ShotView[]
}
interface SceneEntity {
  id: string
  entity_key: string
  metadata?: { scene_node_data?: SceneNodeDataView } | null
}

const LENSES = [
  "Helios 54-2 78mm",
  "Helios 44-2 58mm",
  "Zeiss Planar 50mm",
  "Cooke S4 32mm",
  "Anamorphic 35mm",
]
const DURATIONS = [3, 5, 6, 8] as const
const MOTION_LEVELS = ["Low Drift", "Medium Velocity", "High Kinetic"] as const
type MotionLevel = (typeof MOTION_LEVELS)[number]
const MOTION_LEVEL_KEYS: Record<MotionLevel, MessageKey> = {
  "Low Drift": "pipe.cinemaMotionLow",
  "Medium Velocity": "pipe.cinemaMotionMedium",
  "High Kinetic": "pipe.cinemaMotionHigh",
}

const LABEL =
  "block font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground"

export function ComposerSpec({ pipelineId }: { pipelineId: string }) {
  const t = useT()
  const [scenes, setScenes] = useState<SceneEntity[] | null>(null)
  const [error, setError, { withWalletNote, walletRefusalFor }] = useWalletNotedState<string | null>(null)
  const [activeShot, setActiveShot] = useState(0)

  useEffect(() => {
    let cancelled = false
    pipelinesApi
      .getEntities(pipelineId, "scene")
      .then((rows) => {
        if (!cancelled) setScenes(rows as unknown as SceneEntity[])
      })
      .catch((e) => {
        if (!cancelled) setError(withWalletNote(e, e instanceof Error ? e.message : tx("pipe.cinemaFailedLoadShots")))
      })
    return () => {
      cancelled = true
    }
  }, [pipelineId, withWalletNote])

  // Flatten every scene's shots into one ordered shot list (the filmstrip).
  const shots = useMemo(() => {
    const out: Array<{ sceneId: string; scene: SceneNodeDataView; shot: ShotView; n: number }> =
      []
    for (const s of scenes ?? []) {
      const d = s.metadata?.scene_node_data
      for (const shot of d?.shots ?? []) {
        out.push({ sceneId: s.id, scene: d!, shot, n: out.length + 1 })
      }
    }
    return out
  }, [scenes])

  if (error) {
    return (
      <>
        <p className="p-4 text-sm text-red-400">{error}</p>
        <WalletRefusalNote refusal={walletRefusalFor(error)} className="px-4 pb-4" />
      </>
    )
  }
  if (!scenes) return <p className="p-4 text-sm text-muted-foreground">{t("pipe.cinemaLoadingComposer")}</p>
  if (shots.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {t("pipe.cinemaShotsWillAppear")}
      </p>
    )
  }

  const current = shots[Math.min(activeShot, shots.length - 1)]!

  return (
    <div className="flex min-h-[78vh] flex-col overflow-hidden rounded-lg border border-[#1d1d1d] bg-[#0a0a0a] text-foreground">
      <div className="flex min-h-0 flex-1">
        <ComposerPanel
          key={`${current.sceneId}:${current.shot.shot_id}`}
          pipelineId={pipelineId}
          sceneId={current.sceneId}
          scene={current.scene}
          shot={current.shot}
          shotNumber={current.n}
        />
        <SlatePreview shot={current.shot} number={current.n} scene={current.scene} />
      </div>
      <ShotFilmstrip
        shots={shots}
        active={activeShot}
        onSelect={setActiveShot}
      />
    </div>
  )
}

function ComposerPanel({
  pipelineId,
  sceneId,
  scene,
  shot,
  shotNumber,
}: {
  pipelineId: string
  sceneId: string
  scene: SceneNodeDataView
  shot: ShotView
  shotNumber: number
}) {
  const t = useT()
  const [tab, setTab] = useState<"framing" | "directing">("framing")
  const [framing, setFraming] = useState(shot.visual_keyframe_prompt ?? "")
  const [directing, setDirecting] = useState(shot.motion_prompt ?? "")
  const [grade, setGrade] = useState(STYLE_PRESETS[0]?.id ?? "")
  const [lens, setLens] = useState(LENSES[0])
  const [duration, setDuration] = useState<number>(
    DURATIONS.includes((shot.duration_seconds ?? 6) as never)
      ? (shot.duration_seconds as number)
      : 6,
  )
  const [motionLevel, setMotionLevel] = useState<MotionLevel>("Medium Velocity")
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  // A deployment's external wallet that declined a call: its reason and step under the note, which reads as before.
  const [noteRefusal, setNoteRefusal] = useState<ExternalWalletRefusal | undefined>(undefined)

  const stems = [
    ...(scene.cast_keys ?? []).map((k) => ({ k, kind: "cast" as const })),
    ...(scene.location_key ? [{ k: scene.location_key, kind: "loc" as const }] : []),
    ...(scene.object_keys ?? []).map((k) => ({ k, kind: "obj" as const })),
  ]
  const engineNode =
    tab === "framing"
      ? t("pipe.cinemaFramingCore", { model: scene.image_model ?? IMAGE_MODEL_ROLE_DEFAULTS.general })
      : t("pipe.cinemaDirectingCore", { model: scene.video_model ?? "kling-3.0" })

  const save = async () => {
    if (!shot.shot_id || busy) return
    setBusy(true)
    setNote(null)
    setNoteRefusal(undefined)
    try {
      await pipelinesApi.editShot(pipelineId, sceneId, shot.shot_id, {
        visual_keyframe_prompt: framing.trim() ? framing : undefined,
        motion_prompt: directing,
        duration_seconds: duration,
      })
      setNote(tx("pipe.cinemaSpecSaved"))
      window.setTimeout(() => setNote(null), 1500)
    } catch (e) {
      setNote(e instanceof Error ? e.message : tx("editor.saveFailed"))
      setNoteRefusal(walletRefusalOf(e))
    } finally {
      setBusy(false)
    }
  }

  const generate = async () => {
    if (!shot.shot_id || busy) return
    setBusy(true)
    setNoteRefusal(undefined)
    setNote(tx("pipe.cinemaRerollingKeyframe"))
    try {
      await pipelinesApi.regenerateKeyframe(pipelineId, sceneId, shot.shot_id)
      setNote(tx("pipe.cinemaKeyframeRerolled"))
      window.setTimeout(() => setNote(null), 1500)
    } catch (e) {
      setNote(e instanceof Error ? e.message : tx("pipe.cinemaGenerateFailed"))
      setNoteRefusal(walletRefusalOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex w-[340px] shrink-0 flex-col overflow-y-auto border-e border-[#1d1d1d] p-4">
      <div className="mb-3 flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold tracking-wide text-foreground">
            <span className="text-[#ff0073]">≡</span> {t("pipe.cinemaComposerSpec")}
          </div>
          <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
            {t("pipe.cinemaSelectedShotParams")}
          </div>
        </div>
        <span className="rounded-sm bg-cta px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-white">
          {t("pipe.cinemaProView")}
        </span>
      </div>

      {/* FRAMING / DIRECTING tabs */}
      <div className="mb-4 grid grid-cols-2 gap-2">
        {(["framing", "directing"] as const).map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-md border px-3 py-2 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors ${
              tab === id
                ? "border-[#ff0073] bg-cta text-white"
                : "border-[#2a2a2a] bg-transparent text-muted-foreground hover:border-[#ff0073]/50"
            }`}
          >
            {id === "framing" ? `▢ ${t("pipe.cinemaFraming")}` : `▷ ${t("pipe.cinemaDirecting")}`}
          </button>
        ))}
      </div>

      <div className="mb-4">
        <span className={LABEL}>{t("pipe.cinemaActiveEngineNode")}</span>
        <div className="mt-1 rounded-md border border-[#ff0073]/40 bg-[#ff0073]/10 px-2 py-1.5 font-mono text-[11px] text-[#ff0073]">
          {engineNode}
        </div>
      </div>

      <div className="mb-4">
        <div className="mb-1 flex items-center justify-between">
          <span className={LABEL}>{t("pipe.cinemaInjectedEntities")}</span>
          <span className="font-mono text-[11px] text-muted-foreground">
            {t("pipe.cinemaNLoaded", { n: stems.length })}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {stems.map(({ k, kind }) => (
            <span
              key={`${kind}:${k}`}
              className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] ${
                kind === "cast"
                  ? "border-sky-500/50 text-sky-300"
                  : kind === "loc"
                    ? "border-[#ff0073]/50 text-[#ff0073]"
                    : "border-emerald-500/50 text-emerald-300"
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" />@{k}
            </span>
          ))}
          <span className="rounded-md border border-dashed border-[#2a2a2a] px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            {t("pipe.cinemaPlusInject")}
          </span>
        </div>
      </div>

      <div className="mb-4">
        <span className={LABEL}>
          {tab === "framing" ? `▢ ${t("pipe.cinemaFramingSpec")}` : `▷ ${t("pipe.cinemaDirectingScript")}`}
        </span>
        <textarea
          value={tab === "framing" ? framing : directing}
          onChange={(e) =>
            tab === "framing" ? setFraming(e.target.value) : setDirecting(e.target.value)
          }
          rows={4}
          className="mt-1 w-full resize-none rounded-md border border-[#2a2a2a] bg-[#111] p-2 font-mono text-[11px] leading-relaxed text-foreground outline-none focus:border-[#ff0073]"
        />
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3">
        <label className={LABEL}>
          {t("pipe.cinemaGradeStyle")}
          <select
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
            className="mt-1 w-full rounded-md border border-[#2a2a2a] bg-[#111] p-1.5 text-[11px] text-foreground outline-none focus:border-[#ff0073]"
          >
            {STYLE_PRESETS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          {t("pipe.cinemaLensAperture")}
          <select
            value={lens}
            onChange={(e) => setLens(e.target.value)}
            className="mt-1 w-full rounded-md border border-[#2a2a2a] bg-[#111] p-1.5 text-[11px] text-foreground outline-none focus:border-[#ff0073]"
          >
            {LENSES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mb-2 flex items-center justify-between">
        <span className={LABEL}>{t("pipe.cinemaDurationSpec")}</span>
        <div className="flex gap-1">
          {DURATIONS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDuration(d)}
              className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                duration === d
                  ? "bg-cta text-white"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {d}s
            </button>
          ))}
        </div>
      </div>

      <div className="mb-2 flex items-center justify-between">
        <span className={LABEL}>{t("pipe.cinemaMotionStrength")}</span>
        <button
          type="button"
          onClick={() =>
            setMotionLevel(
              MOTION_LEVELS[(MOTION_LEVELS.indexOf(motionLevel as never) + 1) % MOTION_LEVELS.length],
            )
          }
          className="rounded border border-[#ff0073]/40 bg-[#ff0073]/10 px-2 py-0.5 font-mono text-[11px] text-[#ff0073]"
        >
          {t(MOTION_LEVEL_KEYS[motionLevel])}
        </button>
      </div>

      <div className="mb-4 flex items-center justify-between">
        <span className={LABEL}>{t("pipe.cinemaTtsVoice")}</span>
        <span className="rounded border border-[#ff0073]/40 bg-[#ff0073]/10 px-2 py-0.5 font-mono text-[11px] text-[#ff0073]">
          {t("pipe.cinemaTtsAutoOn")}
        </span>
      </div>

      <div className="mt-auto flex items-center gap-2 rounded-md border border-[#2a2a2a] p-2">
        <div className="flex-1">
          <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
            {t("pipe.cinemaTokenOverhead")}
          </div>
          <div className="font-mono text-[11px] text-foreground">
            {note ?? t("pipe.cinemaReady4k")}
          </div>
          {note && <WalletRefusalNote refusal={noteRefusal} className="mt-1" />}
        </div>
        <button
          type="button"
          onClick={() => void (tab === "framing" ? generate() : save())}
          disabled={busy || !shot.shot_id}
          title={tab === "framing" ? t("pipe.cinemaRerollKeyframe") : t("pipe.cinemaSaveDirectingSpec")}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-cta text-white disabled:opacity-40"
        >
          {busy ? "…" : "✦"}
        </button>
      </div>
      {tab === "framing" && (
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || !shot.shot_id}
          className="mt-2 rounded-md border border-[#2a2a2a] py-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground hover:text-foreground disabled:opacity-40"
        >
          {t("pipe.cinemaSaveSpec")}
        </button>
      )}
      <div className="mt-2 font-mono text-[11px] text-muted-foreground">
        {t("pipe.cinemaShotGrade", { n: shotNumber, grade: STYLE_PRESETS.find((s) => s.id === grade)?.label ?? "" })}
      </div>
    </div>
  )
}

function SlatePreview({
  shot,
  number,
  scene,
}: {
  shot: ShotView
  number: number
  scene: SceneNodeDataView
}) {
  const t = useT()
  const title = (scene.description ?? t("pipe.cinemaUntitledShot")).slice(0, 40)
  return (
    <div className="flex min-w-0 flex-1 flex-col p-4">
      <div className="mb-2 flex items-start justify-between">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#ff0073]">
            {t("pipe.cinemaShotSeconds", { n: String(number).padStart(2, "0"), s: shot.duration_seconds ?? 6 })} ·{" "}
            <span className="text-emerald-400">{t("node.ready")}</span>
          </div>
          <div className="text-lg font-semibold uppercase tracking-wide text-foreground">
            {title}
          </div>
        </div>
        <div className="text-end">
          <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-foreground">
            {t("pipe.cinema4kDci")}
          </div>
          <div className="font-mono text-[11px] text-muted-foreground">
            {t("pipe.cinemaCodec")}
          </div>
        </div>
      </div>

      <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-lg border border-[#1d1d1d] bg-black">
        <div className="absolute inset-x-0 top-0 h-10 bg-black" />
        <div className="absolute inset-x-0 bottom-0 h-10 bg-black" />
        {shot.video_url ? (
          // eslint-disable-next-line jsx-a11y/media-has-caption -- a pipeline shot's generated clip; no captions exist for it
          <video
            key={shot.video_url}
            src={shot.video_url}
            controls
            poster={shot.keyframe_url ?? undefined}
            className="h-full w-full object-contain"
          />
        ) : shot.keyframe_url ? (
          <img
            src={shot.keyframe_url}
            alt={t("pipe.shotNumber", { n: number })}
            className="h-full w-full object-contain"
          />
        ) : (
          <span className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
            {t("pipe.cinemaKeyframePending")}
          </span>
        )}
        <span className="absolute bottom-3 start-3 rounded border border-[#2a2a2a] bg-black/70 px-2 py-0.5 font-mono text-[11px] text-[#ff0073]">
          {t("pipe.cinemaTimecode", { n: number })}
        </span>
        <span className="absolute bottom-3 end-3 rounded border border-[#2a2a2a] bg-black/70 px-2 py-0.5 font-mono text-[11px] text-foreground">
          {t("pipe.cinemaLensStatus")}
        </span>
      </div>
    </div>
  )
}

function ShotFilmstrip({
  shots,
  active,
  onSelect,
}: {
  shots: Array<{ shot: ShotView; n: number }>
  active: number
  onSelect: (i: number) => void
}) {
  const t = useT()
  return (
    <div className="flex items-center gap-3 border-t border-[#1d1d1d] p-3">
      <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
        {t("pipe.cinemaFilmstripSequence")}
      </span>
      <div className="flex gap-1.5 overflow-x-auto">
        {shots.map((s, i) => (
          <button
            key={i}
            type="button"
            onClick={() => onSelect(i)}
            className={`h-10 w-16 shrink-0 overflow-hidden rounded border ${
              active === i ? "border-[#ff0073]" : "border-[#2a2a2a]"
            }`}
          >
            {s.shot.keyframe_url ? (
              <img src={s.shot.keyframe_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <span className="flex h-full w-full items-center justify-center bg-[#161616] font-mono text-[11px] text-muted-foreground">
                {t("pipe.cinemaShotAbbrev", { n: String(s.n).padStart(2, "0") })}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
