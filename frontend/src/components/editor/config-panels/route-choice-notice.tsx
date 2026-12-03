import { AlertTriangle } from "lucide-react"
import type { HiddenRouteChoice } from "@nodaro/render-rules"
import { useT, type MessageKey } from "@/lib/i18n"
import { useSurfaceAvailability } from "@/lib/surface-availability"
import { nodeUnavailableRouteChoice, routeChoiceWiringOf } from "@/lib/route-choice-options"

/** The label of each setting a node can hold a hidden value of. */
const SETTING_LABEL: Readonly<Record<HiddenRouteChoice["setting"], MessageKey>> = {
  resolution: "field.resolution",
  duration: "field.duration",
  aspectRatio: "field.aspectRatio",
  sound: "field.audio",
  referenceTaskType: "routeChoice.settingReferenceMode",
  mode: "field.mode",
  input: "routeChoice.settingInput",
}

/** The words of an input kind or a mode (the values the server names in its refusal). */
const VALUE_LABEL: Readonly<Record<string, MessageKey>> = {
  "first-frame": "routeChoice.inputFirstFrame",
  "last-frame": "routeChoice.inputLastFrame",
  "reference-image": "routeChoice.inputReferenceImage",
  "reference-video": "routeChoice.inputReferenceVideo",
  "reference-audio": "routeChoice.inputReferenceAudio",
  keyframes: "routeChoice.inputKeyframes",
  t2v: "routeChoice.modeT2v",
  i2v: "routeChoice.modeI2v",
  v2v: "routeChoice.modeV2v",
  extend: "routeChoice.modeExtend",
  "lip-sync": "routeChoice.modeLipSync",
}

/**
 * Says a node holds a choice its model is not offered right now (no path of
 * the model's routing can serve it, lib/route-choice-options.ts): a
 * saved size, length, shape, sound or reference mode, or a kind of input wired
 * into it and the mode they make. The value stays as saved — nothing moves it —
 * and a run with it is refused by the server, which names it; the person sees
 * why before pressing Run. Renders nothing while the node holds none.
 */
export function RouteChoiceNotice({ nodeType, nodeId, data, edges }: {
  nodeType: string
  nodeId?: string
  data: Readonly<Record<string, unknown>>
  edges?: ReadonlyArray<{ readonly source?: string; readonly target: string; readonly targetHandle?: string | null }> | null
}) {
  const t = useT()
  // The hidden choices arrive with the viewer's availability answer, after the first paint.
  useSurfaceAvailability()
  const choice = nodeUnavailableRouteChoice(nodeType, data, nodeId ? routeChoiceWiringOf({ id: nodeId, type: nodeType, data }, edges) : undefined)
  if (!choice) return null
  const valueKey = (choice.setting === "input" || choice.setting === "mode") && Object.hasOwn(VALUE_LABEL, choice.value) ? VALUE_LABEL[choice.value] : undefined
  const value =
    choice.setting === "sound" ? t(choice.value === "on" ? "routeChoice.on" : "routeChoice.off")
    : choice.setting === "duration" ? (choice.value === "auto" ? t("vidcfg.durationAuto") : t("vidcfg.nSeconds", { n: Number(choice.value) }))
    : valueKey ? t(valueKey)
    : choice.value
  return (
    <div role="status" className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{t("routeChoice.notice", { setting: t(SETTING_LABEL[choice.setting]), value })}</span>
    </div>
  )
}
