// Admin → Video Remake: how each engine covers the faces in a clip before
// the video model sees it, on every run a person starts themselves (the API,
// the SDK, MCP `video_remake`). People never set it. A trend keeps its own
// setting (Admin → Trends). Until an admin saves here, no engine masks.
//
// Each engine (Prism, Pulse) has two columns, edited with the trend editor's
// own controls:
// - Precise: the face masking of a Precise run (PUT /v1/admin/video-remake/masking).
// - Motion: a Flex run's masking — always Full depth with a shot list, its
//   scene a description or a description + the original; a masking saved
//   before that is shown as ignored, to be cleared — and its prompt style
//   (left out: Flexible), PUT /v1/admin/video-remake/motion (MotionColumn.tsx).
// Pulse also has its audio, for every direct Pulse run of either style: the
// original audio back on the result (the default) or Kling's own track
// (PUT /v1/admin/video-remake/pulse-audio). Beside it, its reference audio
// ("audio in"): what the clip sent to the video model carries, per output
// resolution, a resolution left as it is following the Pulse audio
// (PUT /v1/admin/video-remake/pulse-reference-audio, saved after the Pulse
// audio, whose default it follows).
// Prism has its reference audio, for every direct Prism run of either style:
// what the reference video sent to the video model carries, per output
// resolution (the full audio, the default; the voice only; or none), the
// original audio always back on the result
// (PUT /v1/admin/video-remake/prism-reference-audio).
// Each engine also has its Style choice (StyleChoiceSelect.tsx): people choose
// Precise or Flex (the default), or Precise in Video Remake (an API or agent
// request that asks for Flex still gets Flex) or Always Flex (every direct
// run), each of which hides the Style choice in Video Remake
// (PUT /v1/admin/video-remake/style); the forced choices are greyed out until
// every environment's engine enforces them.
// Prism also has its style-only runs (StyleOnlyColumn.tsx, under its Motion
// column): what a direct run with a video and an art style and nothing to
// swap sends — the original clip (the default) or the path of any art-style
// run — and its own engine prompt (PUT /v1/admin/video-remake/style-only); a
// change is offered once one environment's engine runs such runs, and the
// server's refusal is said in place. Pulse takes no art style.
// Prism also has its Precise runs with an art style (PreciseArtStyleColumn.tsx,
// under its Precise column): the opener of such a run's prompt, "Restyle" (the
// default) or "Edit", and their OWN "Style the role pictures" (Off by
// default; the preparation steps' switch stays the Flex runs')
// (PUT /v1/admin/video-remake/precise-art-style); a change is offered once one
// environment's engine takes such runs, and the server's refusal is said in place.
// Each engine also has its runs with no person (NoPersonColumn.tsx, under its
// Precise column): whether a Precise run with no person role with pictures sends
// the clip as it is, on by default (PUT /v1/admin/video-remake/no-person); a change
// is offered once one environment's engine reads it, and the server's refusal is
// said in place.
// Beside them, whether such a run runs as Flex at all (PreciseStyleRouteColumn.tsx,
// PUT /v1/admin/video-remake/precise-style-route): On (the default) or Off, and the
// accounts' emails that skip it. It saves whatever the engines, and a note names
// the environments that do not route yet.
// Each engine also has its preparation steps (StepsColumn.tsx: the reference
// sheets, the engine prompt and the scene description), for every direct run
// of either style (PUT /v1/admin/video-remake/steps), greyed out until every
// environment's engine takes them.
// Above the engines, one switch for the whole page (AdvancedSwitch.tsx): whether
// the Video Remake page shows its Advanced chip (Prepare references and the
// pre-prompt), off until turned on (PUT /v1/admin/video-remake/advanced). A page
// option only: no run reads it. Below it, the custom style (CustomStyleSection.tsx,
// use-custom-style-section.tsx): whether a Prism run may take the style in the
// person's own words, and its two LLM steps (PUT /v1/admin/video-remake/custom-style).
// Below it, the roles from the prompt (PlanRolesSection.tsx,
// use-plan-roles-section.tsx): whether a run may take its roles planned from
// the person's own words and loose reference images, and its one LLM step
// (PUT /v1/admin/video-remake/plan-roles).
// Then the 3D previz clips (PrevizSection.tsx, use-previz-section.tsx):
// whether a run may say that its clip is a 3D previz, rendered into its look
// instead of edited (PUT /v1/admin/video-remake/previz). And the shot lock
// (ShotLockSection.tsx, use-shot-lock-section.tsx): per engine and per kind
// of run (no art style, an art style with roles, an art style alone, and the
// art styles excepted), whether a run's prompt carries the line that keeps
// the shot order (PUT /v1/admin/video-remake/shot-lock); the engine prompt's previews below
// follow its draft. And the shot list's frame rate (ShotListFpsSection.tsx,
// use-shot-list-fps-section.tsx): how many frames a second the model that
// writes a run's shot list is shown of the clip
// (PUT /v1/admin/video-remake/shot-list-fps). Under Prism, its Precise upscale
// (PreciseUpscaleSection.tsx, use-precise-upscale-section.tsx).
// Save sends each setting that changed, whole; runs pick them up within a
// minute. Every engine listed is shown, whatever this environment runs (EngineRunsNote.tsx says where one is not
// run); "Offered in" (OfferedInSection.tsx) is saved on its own, apart from the stored sets.
//
// Below it, the engine prompt per engine and style (PromptPartsTabs.tsx),
// saved on its own.
//
// At the top, the stored settings sets (SettingsSetsManager.tsx): every
// setting on this page saved under a name, loaded back as a draft (nothing is
// live until Save all), exported and imported as JSON. Each section's draft is
// held through `useSectionDraft` and bound in `bindings`, one per section of
// settings-sections.ts: a section left out there does not compile.

import type { VideoMaskProvider } from "@nodaro/shared/media"
import { useMemo, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { hasAdmin } from "@/lib/edition"
import { useEngineEnvironments, useNodaroMotionMasking, useSaveNodaroMotionMasking } from "@/ee/hooks/queries/use-admin-queries"
import { useNodaroMotionMotion, useSaveNodaroMotionMotion } from "@/ee/hooks/queries/use-nodaro-motion-motion"
import { useNodaroMotionPulseAudio, useSaveNodaroMotionPulseAudio } from "@/ee/hooks/queries/use-nodaro-motion-pulse-audio"
import { useNodaroMotionSteps, useSaveNodaroMotionSteps } from "@/ee/hooks/queries/use-nodaro-motion-steps"
import { useNodaroMotionStyle, useSaveNodaroMotionStyle } from "@/ee/hooks/queries/use-nodaro-motion-style"
import { useNodaroMotionAdvanced, useSaveNodaroMotionAdvanced } from "@/ee/hooks/queries/use-nodaro-motion-advanced"
import { useNodaroMotionStyleOnly, useSaveNodaroMotionStyleOnly } from "@/ee/hooks/queries/use-nodaro-motion-style-only"
import { useNodaroMotionPreciseArtStyle, useSaveNodaroMotionPreciseArtStyle } from "@/ee/hooks/queries/use-nodaro-motion-precise-art-style"
import { useNodaroMotionNoPerson, useSaveNodaroMotionNoPerson } from "@/ee/hooks/queries/use-nodaro-motion-no-person"
import { useNodaroMotionPreciseStyleRoute, useSaveNodaroMotionPreciseStyleRoute } from "@/ee/hooks/queries/use-nodaro-motion-precise-style-route"
import {
  useNodaroMotionPulseReferenceAudio,
  useSaveNodaroMotionPulseReferenceAudio,
} from "@/ee/hooks/queries/use-nodaro-motion-pulse-reference-audio"
import {
  useNodaroMotionPrismReferenceAudio,
  useSaveNodaroMotionPrismReferenceAudio,
} from "@/ee/hooks/queries/use-nodaro-motion-prism-reference-audio"
import { FaceMaskingEditor } from "../trends/components/FaceMaskingEditor"
import { DEFAULT_PULSE_AUDIO, PulseAudioSelect } from "../trends/components/PulseAudioSelect"
import { useNodaroMotionPromptParts, useSaveNodaroMotionPromptParts } from "@/ee/hooks/queries/use-nodaro-motion-prompt-parts"
import { useNodaroMotionPromptWording, useSaveNodaroMotionPromptWording } from "@/ee/hooks/queries/use-nodaro-motion-prompt-wording"
import { PrismReferenceAudioSelect } from "../trends/components/PrismReferenceAudioSelect"
import { prismReferenceAudioHeldIssues, prismReferenceAudioSaved } from "../trends/prism-reference-audio"
import { PulseReferenceAudioSelect } from "../trends/components/PulseReferenceAudioSelect"
import { pulseReferenceAudioHeldIssues, pulseReferenceAudioSaved } from "../trends/pulse-reference-audio"
import { PRECISE_BLUR_STRENGTH_PCT_BOUNDS, maskingIssues } from "../trends/model"
import { layersOfSetting } from "../trends/face-mesh-layers"
import {
  environmentsThatCannotBlurDepth,
  environmentsThatCannotBlurDepthFill,
  environmentsThatCannotDrawColormaps,
  environmentsThatCannotDrawModelSizes,
  environmentsThatCannotDrawFaceMesh,
  environmentsThatCannotDrawFaceMeshParts,
  environmentsThatCannotBlurTo,
  environmentsThatCannotFillNone,
  environmentsThatCannotForceStyle,
  fillSolidMissing as fillSolidMissingOf,
  maskModelAutoMissing as maskModelAutoMissingOf,
  headCoverMissing as headCoverMissingOf,
  maskModelMissing,
  environmentsThatCannotHideBodies,
  faceMeshMinFaceHeightMissing,
  environmentsThatCannotDrawFaceMeshLayers,
} from "../trends/clip-preparation"
import { motionIssues, motionToSaved, toSaved } from "./model"
import { PromptPartsTabs } from "./components/PromptPartsTabs"
import { OfferedInSection } from "./components/OfferedInSection"
import { ShownInToolsSection } from "./components/ShownInToolsSection"
import { EngineRunsNote } from "./components/EngineRunsNote"
import { INTERNAL_ENGINE_NAMES } from "./engine-names"
import { MotionColumn } from "./components/MotionColumn"
import { StepsColumn, stepsToSaved } from "./components/StepsColumn"
import { StyleChoiceSelect, styleToSaved } from "./components/StyleChoiceSelect"
import { AdvancedSwitch } from "./components/AdvancedSwitch"
import { StyleOnlyColumn, styleOnlyToSaved } from "./components/StyleOnlyColumn"
import { PreciseArtStyleColumn, preciseArtStyleToSaved } from "./components/PreciseArtStyleColumn"
import { NoPersonColumn, noPersonToSaved } from "./components/NoPersonColumn"
import { PreciseStyleRouteColumn, preciseStyleRouteDraftOf, preciseStyleRouteIssues, preciseStyleRouteToSaved } from "./components/PreciseStyleRouteColumn"
import { SettingsSetsManager } from "./components/SettingsSetsManager"
import type { MotionDraftOrigin } from "./components/DraftBanner"
import { useSectionDraft } from "./use-section-draft"
import { useCustomStyleSection } from "./use-custom-style-section"
import { usePlanRolesSection } from "./use-plan-roles-section"
import { usePrevizSection } from "./use-previz-section"
import { useShotLockSection } from "./use-shot-lock-section"
import { useShotListFpsSection } from "./use-shot-list-fps-section"
import { useFlashOfferSection } from "./use-flash-offer-section"
import { useFaceGrowSection } from "./use-face-grow-section"
import { usePreciseUpscaleSection } from "./use-precise-upscale-section"
import { useDefaultsSection } from "./use-defaults-section"
import {
  ADVANCED_SPEC,
  MASKING_SPEC,
  MOTION_SPEC,
  NO_PERSON_SPEC,
  PRECISE_ART_STYLE_SPEC,
  PRECISE_STYLE_ROUTE_SPEC,
  PRISM_REFERENCE_AUDIO_SPEC,
  PROMPT_PARTS_SPEC,
  PROMPT_WORDING_SPEC,
  PULSE_AUDIO_SPEC,
  PULSE_REFERENCE_AUDIO_SPEC,
  STEPS_SPEC,
  STYLE_ONLY_SPEC,
  STYLE_SPEC,
  type MotionSettingsBinding,
  type MotionSettingsBindings,
} from "./settings-sections"

/** Said under the Pulse audio select when this environment's engine does not take it yet. */
const PULSE_AUDIO_UNSUPPORTED = "This environment's engine does not take it yet: its runs deliver the original audio."

/** Said under the Prism reference audio select when this environment's engine does not take it yet. */
const PRISM_REFERENCE_AUDIO_UNSUPPORTED = "This environment's engine does not take it yet: its runs send the full audio."

/** Said under the Pulse reference audio when this environment's engine does not take it yet. */
const PULSE_REFERENCE_AUDIO_UNSUPPORTED = "This environment's engine does not take it yet: its runs follow the Pulse audio."

/** Said after a save: runs read the engine settings within a minute. */
export const SAVED_TOAST = "Saved. Runs pick it up within a minute."

/** Said after a save of the page's Advanced switch alone: no run reads it; the page reads it through a cached public answer. */
export const SAVED_PAGE_ONLY_TOAST = "Saved. The Video Remake page picks it up within a couple of minutes."

const AUTO_HINT =
  "Only when the video model refuses the clip: one retry with the faces covered, charged only then (the quote names it apart)."

export default function AdminNodaroMotionPage() {
  const { data, isLoading, error } = useNodaroMotionMasking()
  const save = useSaveNodaroMotionMasking()
  const motionQuery = useNodaroMotionMotion()
  // The setting is shared by every environment: Body (the whole person hidden) is offered only once EVERY
  // environment's engine can hide whole people (the server refuses the save otherwise).
  const envs = useEngineEnvironments()
  // Nothing is known of the environments: said in words where they are read (a refetch that fails keeps what it knew).
  const envsUnreadable = !envs.data && envs.error != null
  const bodyMissingIn = environmentsThatCannotHideBodies(envs.data)
  // The face mesh likewise: shown, greyed out and naming the environments whose engine cannot draw it.
  const faceMeshMissingIn = environmentsThatCannotDrawFaceMesh(envs.data)
  // The depth colormaps likewise: each offered only once every environment's engine draws it.
  const depthColormapsMissingIn = environmentsThatCannotDrawColormaps(envs.data)
  // The depth model sizes likewise (Precise and Motion alike).
  const depthModelSizesMissingIn = environmentsThatCannotDrawModelSizes(envs.data)
  // The Motion column's depth blur and face mesh parts likewise (a Cast Swap engine from 0.430.0 declares them).
  const depthBlurMissingIn = environmentsThatCannotBlurDepth(envs.data)
  const faceMeshPartsMissingIn = environmentsThatCannotDrawFaceMeshParts(envs.data)
  // The face mesh layers: a set no parts value names needs every environment's engine and platform (the Precise
  // column's own platform claim: an app that takes them in the Motion setting may still refuse them in Precise).
  const faceMeshLayersMissing = environmentsThatCannotDrawFaceMeshLayers(envs.data)
  const preciseFaceMeshLayersMissing = environmentsThatCannotDrawFaceMeshLayers(envs.data, "precise")
  // Full depth's smallest face with mesh lines likewise (a Cast Swap engine from 0.436.1), and every environment's
  // PLATFORM too (one shared database: an older app drops an entry that carries it); the Motion column's alone, as the
  // Precise column is never Full depth.
  const minFaceMissing = faceMeshMinFaceHeightMissing(envs.data)
  // The Precise column's fill None (the faces as filmed, the face mesh alone) and a depth fill's blur, likewise
  // (the Motion column never offers them: a direct Motion run does not draw them).
  const fillNoneMissingIn = environmentsThatCannotFillNone(envs.data)
  // The Precise column's fill Solid (flat grey) and a blur above 5 % likewise, by engine and by platform (an older app's
  // Precise schema would drop the engine's whole entry).
  const fillSolidMissing = fillSolidMissingOf(envs.data)
  const heavyBlur = { bounds: PRECISE_BLUR_STRENGTH_PCT_BOUNDS, missingFor: (pct: number) => environmentsThatCannotBlurTo(envs.data, pct) }
  // Offered once the environments are known (as Solid is): a model none of them was asked about is never offered.
  const maskModelMissingFor = envs.data ? (model: VideoMaskProvider) => maskModelMissing(envs.data, model) : undefined
  // The mask model chosen by person roles likewise: offered once the environments are known.
  const maskModelAutoMissing = maskModelAutoMissingOf(envs.data)
  // The wide head cover likewise: offered once the environments are known.
  const headCoverMissing = headCoverMissingOf(envs.data)
  const depthFillBlurMissingIn = environmentsThatCannotBlurDepthFill(envs.data)
  const saveMotion = useSaveNodaroMotionMotion()
  const pulseQuery = useNodaroMotionPulseAudio()
  const savePulse = useSaveNodaroMotionPulseAudio()
  const pulseRefQuery = useNodaroMotionPulseReferenceAudio()
  const savePulseRef = useSaveNodaroMotionPulseReferenceAudio()
  const prismAudioQuery = useNodaroMotionPrismReferenceAudio()
  const savePrismAudio = useSaveNodaroMotionPrismReferenceAudio()
  const stepsQuery = useNodaroMotionSteps()
  const saveSteps = useSaveNodaroMotionSteps()
  const styleQuery = useNodaroMotionStyle()
  const saveStyle = useSaveNodaroMotionStyle()
  // A forced style is offered only once every environment's engine enforces it (the setting is shared).
  const forceStyleMissingIn = environmentsThatCannotForceStyle(envs.data)
  // The page's Advanced switch: one for the whole page, needing no engine (a page option only).
  const advancedQuery = useNodaroMotionAdvanced()
  const saveAdvanced = useSaveNodaroMotionAdvanced()
  // Prism's style-only runs: a change is offered once one environment's engine runs them (StyleOnlyColumn).
  const styleOnlyQuery = useNodaroMotionStyleOnly()
  const saveStyleOnly = useSaveNodaroMotionStyleOnly()
  // Prism's Precise runs with an art style: a change is offered once one environment's engine takes them (PreciseArtStyleColumn).
  const preciseArtStyleQuery = useNodaroMotionPreciseArtStyle()
  const savePreciseArtStyle = useSaveNodaroMotionPreciseArtStyle()
  // Each engine's runs with no person: a change is offered once one environment's engine reads it (NoPersonColumn).
  const noPersonQuery = useNodaroMotionNoPerson()
  const saveNoPerson = useSaveNodaroMotionNoPerson()
  // Whether such a run runs as Flex at all: saved whatever the engines (PreciseStyleRouteColumn).
  const preciseStyleRouteQuery = useNodaroMotionPreciseStyleRoute()
  const savePreciseStyleRoute = useSaveNodaroMotionPreciseStyleRoute()
  // The prompt parts and the Flex wording (edited in PromptPartsTabs, held here so a stored set reaches them).
  const promptPartsQuery = useNodaroMotionPromptParts()
  const savePromptParts = useSaveNodaroMotionPromptParts()
  const wordingQuery = useNodaroMotionPromptWording()
  const saveWording = useSaveNodaroMotionPromptWording()
  // A stored set or a file loaded as a draft (SettingsSetsManager): while it is, no draft follows live by itself.
  const [origin, setOrigin] = useState<MotionDraftOrigin | null>(null)
  const held = origin !== null
  // Each draft starts from what is stored, and again after each save (use-section-draft.ts).
  const masking = useSectionDraft(MASKING_SPEC, data, (v) => v.masking, save.mutateAsync, held)
  const motion = useSectionDraft(MOTION_SPEC, motionQuery.data, (v) => v.motion, saveMotion.mutateAsync, held)
  const pulse = useSectionDraft(PULSE_AUDIO_SPEC, pulseQuery.data, (v) => v.pulseAudio, savePulse.mutateAsync, held)
  const pulseRef = useSectionDraft(PULSE_REFERENCE_AUDIO_SPEC, pulseRefQuery.data, (v) => v.pulseReferenceAudio, savePulseRef.mutateAsync, held)
  const prismAudio = useSectionDraft(PRISM_REFERENCE_AUDIO_SPEC, prismAudioQuery.data, (v) => v.prismReferenceAudio, savePrismAudio.mutateAsync, held)
  const steps = useSectionDraft(STEPS_SPEC, stepsQuery.data, (v) => v.steps, saveSteps.mutateAsync, held)
  const style = useSectionDraft(STYLE_SPEC, styleQuery.data, (v) => v.style, saveStyle.mutateAsync, held)
  const advanced = useSectionDraft(ADVANCED_SPEC, advancedQuery.data, (v) => v.show, saveAdvanced.mutateAsync, held)
  const styleOnly = useSectionDraft(STYLE_ONLY_SPEC, styleOnlyQuery.data, (v) => v.styleOnly, saveStyleOnly.mutateAsync, held)
  const preciseArtStyle = useSectionDraft(PRECISE_ART_STYLE_SPEC, preciseArtStyleQuery.data, (v) => v.preciseArtStyle, savePreciseArtStyle.mutateAsync, held)
  const noPerson = useSectionDraft(NO_PERSON_SPEC, noPersonQuery.data, (v) => v.noPerson, saveNoPerson.mutateAsync, held)
  const customStyle = useCustomStyleSection(held)
  const planRoles = usePlanRolesSection(held)
  const previz = usePrevizSection(held)
  const defaults = useDefaultsSection(held)
  const shotLock = useShotLockSection(held, defaults.waveModes)
  const shotListFps = useShotListFpsSection(held)
  const flashOffer = useFlashOfferSection(held)
  const faceGrow = useFaceGrowSection(held)
  const preciseUpscale = usePreciseUpscaleSection(held)
  const preciseStyleRoute = useSectionDraft(PRECISE_STYLE_ROUTE_SPEC, preciseStyleRouteQuery.data, (v) => v.preciseStyleRoute, savePreciseStyleRoute.mutateAsync, held)
  const promptParts = useSectionDraft(PROMPT_PARTS_SPEC, promptPartsQuery.data, (v) => v.promptParts, savePromptParts.mutateAsync, held)
  const wording = useSectionDraft(PROMPT_WORDING_SPEC, wordingQuery.data, (v) => v.promptWording, saveWording.mutateAsync, held)
  const [pulseDraft, setPulseDraft] = [pulse.draft, pulse.setDraft]
  const [pulseRefDraft, setPulseRefDraft] = [pulseRef.draft, pulseRef.setDraft]
  // The Pulse audio live (never saved: the original audio), undefined until it loads.
  const livePulseAudio = pulseQuery.data ? (pulseQuery.data.pulseAudio ?? DEFAULT_PULSE_AUDIO) : undefined
  // The Pulse reference audio follows the Pulse audio: each side is compared, and saved, without what equals the default
  // of its own Pulse audio (the draft's beside the draft, the live one beside live, and beside a stored set, which is
  // compared with live). So a set that leaves it as it is matches whatever the Pulse audio, as Save would send it.
  const pulseRefBinding: MotionSettingsBinding = {
    ...pulseRef.binding,
    ready: pulseRef.binding.ready && livePulseAudio !== undefined,
    live:
      pulseRefQuery.data && livePulseAudio !== undefined
        ? { pulseReferenceAudio: pulseReferenceAudioSaved(pulseRefQuery.data.pulseReferenceAudio, livePulseAudio) }
        : undefined,
    draft: { pulseReferenceAudio: pulseReferenceAudioSaved(pulseRefDraft, pulseDraft) },
    canon: (body) => ({ pulseReferenceAudio: pulseReferenceAudioSaved((body as { pulseReferenceAudio?: unknown } | null)?.pulseReferenceAudio, livePulseAudio) }),
  }
  // Every section, for the stored sets: the record type fails to compile without each one (settings-sections.ts).
  const bindings: MotionSettingsBindings = {
    "prompt-wording": wording.binding,
    masking: masking.binding,
    motion: motion.binding,
    steps: steps.binding,
    style: style.binding,
    defaults: defaults.binding,
    "pulse-audio": pulse.binding,
    "pulse-reference-audio": pulseRefBinding,
    "prism-reference-audio": prismAudio.binding,
    "style-only": styleOnly.binding,
    "precise-art-style": preciseArtStyle.binding,
    "no-person": noPerson.binding,
    "precise-style-route": preciseStyleRoute.binding,
    "precise-upscale": preciseUpscale.binding,
    advanced: advanced.binding,
    "custom-style": customStyle.binding,
    "plan-roles": planRoles.binding,
    previz: previz.binding,
    "shot-lock": shotLock.binding,
    "shot-list-fps": shotListFps.binding,
    "flash-offer": flashOffer.binding,
    "face-grow": faceGrow.binding,
    "prompt-parts": promptParts.binding,
  }
  const [draft, setDraft] = [masking.draft, masking.setDraft]
  const [motionDraft, setMotionDraft] = [motion.draft, motion.setDraft]
  const [prismAudioDraft, setPrismAudioDraft] = [prismAudio.draft, prismAudio.setDraft]
  const [stepsDraft, setStepsDraft] = [steps.draft, steps.setDraft]
  const [styleDraft, setStyleDraft] = [style.draft, style.setDraft]
  const [advancedDraft, setAdvancedDraft] = [advanced.draft, advanced.setDraft]
  const [styleOnlyDraft, setStyleOnlyDraft] = [styleOnly.draft, styleOnly.setDraft]
  const [preciseArtStyleDraft, setPreciseArtStyleDraft] = [preciseArtStyle.draft, preciseArtStyle.setDraft]
  const [noPersonDraft, setNoPersonDraft] = [noPerson.draft, noPerson.setDraft]
  const [preciseStyleRouteDraft, setPreciseStyleRouteDraft] = [preciseStyleRoute.draft, preciseStyleRoute.setDraft]

  const saved = useMemo(() => JSON.stringify(toSaved(data?.masking ?? {})), [data])
  const next = toSaved(draft)
  const changed = JSON.stringify(next) !== saved
  const savedMotion = useMemo(() => JSON.stringify(motionToSaved(motionQuery.data?.motion ?? {})), [motionQuery.data])
  const nextMotion = motionToSaved(motionDraft)
  // Until the Motion setting has loaded there is nothing of it to save.
  const motionChanged = !!motionQuery.data && JSON.stringify(nextMotion) !== savedMotion
  // Never saved reads as the original audio: choosing it then is no change.
  const pulseChanged = !!pulseQuery.data && pulseDraft !== (pulseQuery.data.pulseAudio ?? DEFAULT_PULSE_AUDIO)
  // Never saved (or a resolution left out) reads as the full mix at +4: choosing it then is no change. Compared as
  // saved, so No audio's kept pitch shift, or a value written as its id, is no change either.
  // A resolution left out follows the Pulse audio: compared without what equals the default of each side's own Pulse
  // audio, so changing the Pulse audio alone is no change here, and is saved first (what this one follows).
  const pulseRefChanged =
    !!pulseRefQuery.data &&
    livePulseAudio !== undefined &&
    JSON.stringify(pulseReferenceAudioSaved(pulseRefDraft, pulseDraft)) !==
      JSON.stringify(pulseReferenceAudioSaved(pulseRefQuery.data.pulseReferenceAudio, livePulseAudio))
  const prismAudioChanged =
    !!prismAudioQuery.data &&
    JSON.stringify(prismReferenceAudioSaved(prismAudioDraft)) !== JSON.stringify(prismReferenceAudioSaved(prismAudioQuery.data.prismReferenceAudio))
  const issues = [
    ...(data?.engines ?? []).flatMap((e) => {
      const m = draft[e.id]
      // The Precise setting takes the heavier blur (up to 20 %); the Motion setting a trend's bound (`motionIssues`).
      return [...(m ? maskingIssues(m, { blurStrengthPct: PRECISE_BLUR_STRENGTH_PCT_BOUNDS }) : []), ...motionIssues(motionDraft[e.id])].map((i) => `${e.name}: ${i}`)
    }),
    // A setting every environment shares, held only at a resolution it changed (the server would refuse it): a stored
    // value an environment lost never holds the other resolutions or the page's other saves.
    ...(prismAudioQuery.data ? prismReferenceAudioHeldIssues(prismAudioDraft, prismAudioQuery.data.prismReferenceAudio, envs.data, { envsUnreadable }) : []),
    // Likewise the Pulse reference audio, at a resolution it changed to a value off the default of the Pulse audio.
    // Both sides are read against the Pulse audio this Save leaves stored (it is saved first), as the server's check does.
    ...(pulseRefQuery.data && livePulseAudio !== undefined
      ? pulseReferenceAudioHeldIssues(pulseRefDraft, pulseDraft, pulseRefQuery.data.pulseReferenceAudio, pulseDraft, envs.data, { envsUnreadable })
      : []),
  ]
  // Never saved reads as no steps: a draft with none set is then no change.
  const nextSteps = stepsToSaved(stepsDraft)
  const stepsChanged = !!stepsQuery.data && JSON.stringify(nextSteps) !== JSON.stringify(stepsToSaved(stepsQuery.data.steps))
  // Never saved reads as people choosing: choosing "Users choose" then is no change.
  const nextStyle = styleToSaved(styleDraft)
  const styleChanged = !!styleQuery.data && JSON.stringify(nextStyle) !== JSON.stringify(styleToSaved(styleQuery.data.style))
  // Never saved reads as the defaults (Original clip, Template): choosing them then is no change.
  const nextStyleOnly = styleOnlyToSaved(styleOnlyDraft)
  const styleOnlyChanged = !!styleOnlyQuery.data && JSON.stringify(nextStyleOnly) !== JSON.stringify(styleOnlyToSaved(styleOnlyQuery.data.styleOnly))
  // Never saved reads as the default (Restyle): choosing it then is no change.
  const nextPreciseArtStyle = preciseArtStyleToSaved(preciseArtStyleDraft)
  const preciseArtStyleChanged =
    !!preciseArtStyleQuery.data && JSON.stringify(nextPreciseArtStyle) !== JSON.stringify(preciseArtStyleToSaved(preciseArtStyleQuery.data.preciseArtStyle))
  // Never saved reads as the default (on): choosing it then is no change.
  const nextNoPerson = noPersonToSaved(noPersonDraft)
  const noPersonChanged = !!noPersonQuery.data && JSON.stringify(nextNoPerson) !== JSON.stringify(noPersonToSaved(noPersonQuery.data.noPerson))
  // Never saved reads as On with nobody on the list: choosing that then is no change. Something that is not an email holds Save.
  const nextPreciseStyleRoute = preciseStyleRouteToSaved(preciseStyleRouteDraft)
  const preciseStyleRouteChanged =
    !!preciseStyleRouteQuery.data &&
    JSON.stringify(nextPreciseStyleRoute) !== JSON.stringify(preciseStyleRouteToSaved(preciseStyleRouteDraftOf(preciseStyleRouteQuery.data.preciseStyleRoute)))
  const preciseStyleRouteHeld = preciseStyleRouteIssues(preciseStyleRouteDraft).length > 0
  // Never saved reads as hidden: leaving the switch off then is no change.
  const advancedChanged = !!advancedQuery.data && advancedDraft !== advancedQuery.data.show
  // Only the page's switch changed: it is the page that picks it up, not runs.
  const onlyAdvancedChanged =
    advancedChanged &&
    !changed &&
    !motionChanged &&
    !pulseChanged &&
    !pulseRefChanged &&
    !prismAudioChanged &&
    !stepsChanged &&
    !styleChanged &&
    !defaults.changed &&
    !styleOnlyChanged &&
    !preciseArtStyleChanged &&
    !noPersonChanged &&
    !preciseStyleRouteChanged &&
    !customStyle.changed &&
    !planRoles.changed &&
    !previz.changed &&
    !shotLock.changed &&
    !shotListFps.changed &&
    !flashOffer.changed &&
    !faceGrow.changed &&
    !preciseUpscale.changed
  const pending =
    save.isPending ||
    saveMotion.isPending ||
    savePulse.isPending ||
    savePulseRef.isPending ||
    savePrismAudio.isPending ||
    saveSteps.isPending ||
    saveStyle.isPending ||
    defaults.pending ||
    saveStyleOnly.isPending ||
    savePreciseArtStyle.isPending ||
    saveNoPerson.isPending ||
    savePreciseStyleRoute.isPending ||
    saveAdvanced.isPending ||
    customStyle.pending ||
    planRoles.pending ||
    previz.pending ||
    shotLock.pending ||
    shotListFps.pending ||
    flashOffer.pending ||
    faceGrow.pending ||
    preciseUpscale.pending

  if (!hasAdmin()) return null

  // Each setting that changed, the Precise one first; a refusal of either is said and stops there.
  const onSave = async () => {
    try {
      if (changed) await save.mutateAsync(next)
      if (motionChanged) await saveMotion.mutateAsync(nextMotion)
      if (pulseChanged) await savePulse.mutateAsync(pulseDraft)
      // After the Pulse audio: the server leaves out what equals the default of the Pulse audio in effect.
      if (pulseRefChanged) await savePulseRef.mutateAsync(pulseReferenceAudioSaved(pulseRefDraft, pulseDraft))
      if (prismAudioChanged) await savePrismAudio.mutateAsync(prismReferenceAudioSaved(prismAudioDraft))
      if (stepsChanged) await saveSteps.mutateAsync(nextSteps)
      if (styleChanged) await saveStyle.mutateAsync(nextStyle)
      if (defaults.changed) await defaults.save()
      // Its refusal is also said under Prism's style-only runs (saveStyleOnly.error).
      if (styleOnlyChanged) await saveStyleOnly.mutateAsync(nextStyleOnly)
      // Its refusal is also said under Prism's Precise column (savePreciseArtStyle.error).
      if (preciseArtStyleChanged) await savePreciseArtStyle.mutateAsync(nextPreciseArtStyle)
      // Its refusal is also said under each engine's Precise column (saveNoPerson.error).
      if (noPersonChanged) await saveNoPerson.mutateAsync(nextNoPerson)
      // Its refusal is also said beside them (savePreciseStyleRoute.error).
      if (preciseStyleRouteChanged) await savePreciseStyleRoute.mutateAsync(nextPreciseStyleRoute)
      if (advancedChanged) await saveAdvanced.mutateAsync(advancedDraft)
      // Its refusal is also said at its fields (CustomStyleSection).
      if (customStyle.changed) await customStyle.save()
      // Its refusal is also said at its fields (PlanRolesSection).
      if (planRoles.changed) await planRoles.save()
      // Their refusals are also said under their switches (PrevizSection, ShotLockSection).
      if (previz.changed) await previz.save()
      if (shotLock.changed) await shotLock.save()
      // Its refusal is also said under its select (ShotListFpsSection).
      if (shotListFps.changed) await shotListFps.save()
      // Its refusal (no engine runs the Flash choices yet) is also said under its switches (FlashOfferSection).
      if (flashOffer.changed) await flashOffer.save()
      if (faceGrow.changed) await faceGrow.save() // its refusal is also said in each Precise column
      if (preciseUpscale.changed) await preciseUpscale.save()
      toast.success(onlyAdvancedChanged ? SAVED_PAGE_ONLY_TOAST : SAVED_TOAST)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold">Video Remake</h1>
          <p className="text-sm text-muted-foreground">
            How each engine prepares the clip for every run people start themselves (the API, the SDK and MCP), in the
            Precise and the Motion style. People never see or set these engine settings. A trend keeps its own setting.
          </p>
        </div>
        <Button size="sm" className="min-h-9" disabled={
            (!changed &&
              !motionChanged &&
              !pulseChanged &&
              !pulseRefChanged &&
              !prismAudioChanged &&
              !stepsChanged &&
              !styleChanged &&
              !styleOnlyChanged &&
              !preciseArtStyleChanged &&
              !noPersonChanged &&
              !preciseStyleRouteChanged &&
              !advancedChanged &&
              !customStyle.changed &&
              !planRoles.changed &&
              !previz.changed &&
              !shotLock.changed &&
              !shotListFps.changed &&
              !flashOffer.changed &&
              !faceGrow.changed &&
              !preciseUpscale.changed &&
              !defaults.changed) ||
            issues.length > 0 ||
            preciseStyleRouteHeld ||
            pending ||
            // A loaded set saves whole, through Save all in its banner (never half of it from here).
            held
          } title={held ? "A stored set is loaded: save it with Save all, or discard it." : undefined} onClick={() => void onSave()}>
          {pending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
          Save
        </Button>
      </div>

      <SettingsSetsManager bindings={bindings} origin={origin} onOrigin={setOrigin} />

      <div role="group" aria-label="Video Remake page" className="mb-6 rounded-lg border p-4">
        {advancedQuery.data ? (
          <AdvancedSwitch checked={advancedDraft} onChange={setAdvancedDraft} />
        ) : advancedQuery.error ? (
          <p className="text-xs text-destructive">{advancedQuery.error.message}</p>
        ) : (
          <p className="text-xs text-muted-foreground">Loading…</p>
        )}
      </div>
      {customStyle.node}
      {planRoles.node}
      {previz.node}
      {shotLock.node}
      {shotListFps.node}
      <OfferedInSection />
      <ShownInToolsSection />
      {flashOffer.node}
      {defaults.node}

      {isLoading && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error instanceof Error ? error.message : String(error)}</p>}

      {data && (
        <>
          <p className="mb-4 text-xs text-muted-foreground" data-saved-state>
            {data.masking === null
              ? "Never saved: no engine masks faces."
              : data.updatedAt
                ? `Saved ${new Date(data.updatedAt).toLocaleString()}.`
                : "Saved."}
          </p>
          <div className="flex flex-col gap-4">
            {data.engines.map((engine) => (
              <section key={engine.id} aria-labelledby={`engine-${engine.id}`} className="rounded-lg border p-4">
                <h2 id={`engine-${engine.id}`} className="mb-3 text-base font-semibold">
                  {engine.name} <span className="font-normal text-muted-foreground">({INTERNAL_ENGINE_NAMES[engine.internal] ?? engine.internal})</span>
                </h2>
                <EngineRunsNote engine={engine.id} name={engine.name} />
                <div role="group" aria-label={`${engine.name} Style`} className="mb-4 max-w-md">
                  {styleQuery.data ? (
                    <StyleChoiceSelect
                      value={styleDraft[engine.id]}
                      missingIn={forceStyleMissingIn}
                      onChange={(choice) => setStyleDraft((d) => ({ ...d, [engine.id]: choice }))}
                    />
                  ) : styleQuery.error ? (
                    <p className="text-xs text-destructive">{styleQuery.error.message}</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">Loading…</p>
                  )}
                </div>
                <div className="grid gap-4 lg:grid-cols-2">
                  <div role="group" aria-label={`${engine.name} Precise`} className="flex min-w-0 flex-col gap-2">
                    <h3 className="text-sm font-semibold">Precise</h3>
                    <FaceMaskingEditor
                      value={draft[engine.id]}
                      autoHint={AUTO_HINT}
                      bodyMissingIn={bodyMissingIn}
                      faceMeshMissingIn={faceMeshMissingIn}
                      depthColormapsMissingIn={depthColormapsMissingIn}
                      depthModelSizesMissingIn={depthModelSizesMissingIn}
                      faceMeshPartsMissingIn={faceMeshPartsMissingIn}
                      faceMeshLayersMissing={preciseFaceMeshLayersMissing}
                      fillNoneMissingIn={fillNoneMissingIn}
                      depthFillBlurMissingIn={depthFillBlurMissingIn}
                      fillSolidMissing={fillSolidMissing}
                      heavyBlur={heavyBlur}
                      maskModelMissingFor={maskModelMissingFor}
                      maskModelAutoMissing={maskModelAutoMissing}
                      headCoverMissing={headCoverMissing}
                      onChange={(m) =>
                        setDraft((d) => {
                          const out = { ...d }
                          if (m) out[engine.id] = m
                          else delete out[engine.id]
                          return out
                        })
                      }
                    />
                    {/* The face grow: its own setting (its own row), beside the masking it applies to. */}
                    {faceGrow.fieldFor(engine.id, draft[engine.id], envs.data)}
                    {engine.id === "nodaro-prism" && (
                      <div className="mt-2 border-t pt-3">
                        {preciseStyleRouteQuery.data ? (
                          <PreciseStyleRouteColumn
                            value={preciseStyleRouteDraft}
                            envs={envs.data}
                            supported={preciseStyleRouteQuery.data.supported}
                            error={savePreciseStyleRoute.error?.message}
                            flexMaskingLayers={layersOfSetting(motionDraft[engine.id]?.masking ?? draft[engine.id])}
                            onChange={(draft) => {
                              savePreciseStyleRoute.reset()
                              setPreciseStyleRouteDraft(draft)
                            }}
                          />
                        ) : preciseStyleRouteQuery.error ? (
                          <p className="text-xs text-destructive">{preciseStyleRouteQuery.error.message}</p>
                        ) : (
                          <p className="text-xs text-muted-foreground">Loading…</p>
                        )}
                      </div>
                    )}
                    {(engine.id === "nodaro-prism" || (engine.id === "nodaro-wave" && defaults.waveModes)) && (
                      <div className="mt-2 border-t pt-3">
                        {preciseArtStyleQuery.data ? (
                          <PreciseArtStyleColumn
                            engine={engine.id}
                            value={preciseArtStyleDraft[engine.id]}
                            envs={envs.data}
                            supported={preciseArtStyleQuery.data.supported}
                            error={savePreciseArtStyle.error?.message}
                            onChange={(entry) => {
                              savePreciseArtStyle.reset()
                              setPreciseArtStyleDraft((d) => ({ ...d, [engine.id]: entry }))
                            }}
                          />
                        ) : preciseArtStyleQuery.error ? (
                          <p className="text-xs text-destructive">{preciseArtStyleQuery.error.message}</p>
                        ) : (
                          <p className="text-xs text-muted-foreground">Loading…</p>
                        )}
                      </div>
                    )}
                    <div className="mt-2 border-t pt-3">
                      {noPersonQuery.data ? (
                        <NoPersonColumn
                          engine={engine.id}
                          value={noPersonDraft[engine.id]}
                          envs={envs.data}
                          supported={noPersonQuery.data.supported}
                          error={saveNoPerson.error?.message}
                          onChange={(entry) => {
                            saveNoPerson.reset()
                            setNoPersonDraft((d) => ({ ...d, [engine.id]: entry }))
                          }}
                        />
                      ) : noPersonQuery.error ? (
                        <p className="text-xs text-destructive">{noPersonQuery.error.message}</p>
                      ) : (
                        <p className="text-xs text-muted-foreground">Loading…</p>
                      )}
                    </div>
                  </div>
                  <div role="group" aria-label={`${engine.name} Motion`} className="flex min-w-0 flex-col gap-2">
                    <h3 className="text-sm font-semibold">Motion</h3>
                    {motionQuery.data ? (
                      <MotionColumn
                        value={motionDraft[engine.id]}
                        supports={motionQuery.data.supports}
                        envs={envs.data}
                        faceMeshMissingIn={faceMeshMissingIn}
                        depthColormapsMissingIn={depthColormapsMissingIn}
                        depthModelSizesMissingIn={depthModelSizesMissingIn}
                        depthBlurMissingIn={depthBlurMissingIn}
                        faceMeshPartsMissingIn={faceMeshPartsMissingIn}
                        faceMeshLayersMissing={faceMeshLayersMissing}
                        faceMeshMinFaceHeightMissing={minFaceMissing}
                        onChange={(entry) => setMotionDraft((d) => ({ ...d, [engine.id]: entry }))}
                      />
                    ) : motionQuery.error ? (
                      <p className="text-xs text-destructive">{motionQuery.error.message}</p>
                    ) : (
                      <p className="text-xs text-muted-foreground">Loading…</p>
                    )}
                    {(engine.id === "nodaro-prism" || (engine.id === "nodaro-wave" && defaults.waveModes)) && (
                      <div className="mt-2 border-t pt-3">
                        {styleOnlyQuery.data ? (
                          <StyleOnlyColumn
                            engine={engine.id}
                            value={styleOnlyDraft[engine.id]}
                            envs={envs.data}
                            supported={styleOnlyQuery.data.supported}
                            error={saveStyleOnly.error?.message}
                            onChange={(entry) => {
                              saveStyleOnly.reset()
                              setStyleOnlyDraft((d) => ({ ...d, [engine.id]: entry }))
                            }}
                          />
                        ) : styleOnlyQuery.error ? (
                          <p className="text-xs text-destructive">{styleOnlyQuery.error.message}</p>
                        ) : (
                          <p className="text-xs text-muted-foreground">Loading…</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div role="group" aria-label={`${engine.name} preparation steps`} className="mt-4 min-w-0">
                  {stepsQuery.data ? (
                    <StepsColumn
                      engine={engine.id}
                      value={stepsDraft[engine.id]}
                      envs={envs.data}
                      motion={motionDraft[engine.id]}
                      onChange={(steps) =>
                        setStepsDraft((d) => {
                          const out = { ...d }
                          if (steps) out[engine.id] = steps
                          else delete out[engine.id]
                          return out
                        })
                      }
                    />
                  ) : stepsQuery.error ? (
                    <p className="text-xs text-destructive">{stepsQuery.error.message}</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">Loading…</p>
                  )}
                </div>
                {engine.id === "nodaro-pulse" && (
                  <div role="group" aria-label={`${engine.name} audio`} className="mt-4 max-w-sm">
                    {pulseQuery.data ? (
                      <PulseAudioSelect
                        value={pulseDraft}
                        onChange={setPulseDraft}
                        note={pulseQuery.data.supported ? undefined : PULSE_AUDIO_UNSUPPORTED}
                      />
                    ) : pulseQuery.error ? (
                      <p className="text-xs text-destructive">{pulseQuery.error.message}</p>
                    ) : (
                      <p className="text-xs text-muted-foreground">Loading…</p>
                    )}
                  </div>
                )}
                {engine.id === "nodaro-pulse" && (
                  <div role="group" aria-label={`${engine.name} reference audio`} className="mt-4 max-w-md">
                    {pulseRefQuery.data && pulseQuery.data ? (
                      <PulseReferenceAudioSelect
                        value={pulseRefDraft}
                        out={pulseDraft}
                        onChange={setPulseRefDraft}
                        note={pulseRefQuery.data.supported ? undefined : PULSE_REFERENCE_AUDIO_UNSUPPORTED}
                        envs={envs.data}
                        envsUnreadable={envsUnreadable}
                      />
                    ) : pulseRefQuery.error ? (
                      <p className="text-xs text-destructive">{pulseRefQuery.error.message}</p>
                    ) : (
                      <p className="text-xs text-muted-foreground">Loading…</p>
                    )}
                  </div>
                )}
                {engine.id === "nodaro-prism" && (
                  <div role="group" aria-label={`${engine.name} reference audio`} className="mt-4 max-w-md">
                    {prismAudioQuery.data ? (
                      <PrismReferenceAudioSelect
                        value={prismAudioDraft}
                        onChange={setPrismAudioDraft}
                        note={prismAudioQuery.data.supported ? undefined : PRISM_REFERENCE_AUDIO_UNSUPPORTED}
                        envs={envs.data}
                        envsUnreadable={envsUnreadable}
                      />
                    ) : prismAudioQuery.error ? (
                      <p className="text-xs text-destructive">{prismAudioQuery.error.message}</p>
                    ) : (
                      <p className="text-xs text-muted-foreground">Loading…</p>
                    )}
                  </div>
                )}
                {engine.id === "nodaro-prism" && preciseUpscale.node}
              </section>
            ))}
          </div>
          {issues.length > 0 && (
            <ul className="mt-4 list-disc pl-5 text-sm text-destructive" aria-live="polite">
              {issues.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          )}
        </>
      )}
      <PromptPartsTabs
        waveModes={defaults.waveModes}
        internalNames={INTERNAL_ENGINE_NAMES}
        draft={promptParts.draft}
        onDraft={promptParts.setDraft}
        wordingDraft={wording.draft}
        onWordingDraft={wording.setDraft}
        shotLockUnsaved={shotLock.unsaved}
        held={held}
      />
    </div>
  )
}
