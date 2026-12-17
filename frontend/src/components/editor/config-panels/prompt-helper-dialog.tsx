"use client"

import { useState, useEffect, useMemo } from "react"
import { Sparkles, Loader2, ArrowLeft, Check, Lightbulb, Settings } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { wizardAnalyze, wizardGenerate } from "@/lib/api"
import { useLlmNodeCredits } from "@/hooks/use-llm-price"
import { type LlmReasoningEffort } from "@nodaro/shared/llm-models"
import type { WizardQuestion, RecommendedModel, ModelChange } from "@nodaro/prompts/doctrine"
import { LlmModelSelect } from "./llm-model-select"
import { formatCreditUnits } from "@/lib/credit-units"
import { ReasoningEffortSelect } from "./reasoning-effort-select"
import { useT, tx } from "@/lib/i18n"
import { useAppDir } from "@/lib/locale-store"
import { cn } from "@/lib/utils"
import { useLocalizeNodeLabel } from "@/lib/i18n/labels"
import { useWalletNotedState } from "@/hooks/use-wallet-refusal-note"
import { WalletRefusalNote } from "@/components/wallet-refusal-note"

interface PromptHelperDialogProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly nodeType: string
  readonly currentPrompt: string
  readonly provider?: string
  readonly style?: string
  readonly aspectRatio?: string
  readonly duration?: number
  readonly nodeContext?: {
    connectedInputTypes?: string[]
    referenceImageCount?: number
    referenceImageUrls?: string[]
    hasSourceVideo?: boolean
  }
  readonly downstreamTargets?: ReadonlyArray<{ id: string; type: string; label: string }>
  readonly onAccept: (enhancedPrompt: string, modelChange?: ModelChange) => void
}

type Phase = "input" | "review" | "result"

type OutputFormat = "natural" | "json"

const CUSTOM_VALUE = "__custom__"

const GENERAL_TEXT_VALUE = "text-prompt"

// Wizard category key → JSON output key. Mirrors the prompthero-style
// schema commonly seen in ChatGPT-Image / Nano-Banana JSON prompts
// (subject, scene, camera, lighting, composition, mood, …).
const CATEGORY_TO_JSON_KEY: Record<string, string> = {
  subject: "subject",
  "subject-action": "subject",
  environment: "scene",
  lighting: "lighting",
  "camera-composition": "camera",
  "camera-movement": "camera",
  composition: "composition",
  "style-medium": "style",
  "style-look": "style",
  "mood-tone": "mood",
  "mood-energy": "mood",
  "details-texture": "details",
  "what-to-avoid": "negative_prompt",
  "pacing-speed": "pacing",
  "genre-style": "genre",
  instruments: "instruments",
  tempo: "tempo",
  vocals: "vocals",
  "production-style": "production",
  "sound-type": "sound_type",
  intensity: "intensity",
  "texture-quality": "texture",
  "purpose-intent": "purpose",
  "tone-voice": "tone",
  audience: "audience",
  "length-format": "format",
  task: "task",
  tone: "tone",
  format: "format",
  constraints: "constraints",
}

// Keep in sync with NODE_TYPE_TO_CATEGORIES in packages/shared/src/prompt-wizard-categories.ts
function WIZARD_TARGET_OPTIONS(): ReadonlyArray<{
  group: string
  items: ReadonlyArray<{ value: string; label: string }>
}> {
  // A function, not a module constant, so the group headers follow a language
  // switch. `label` stays the node's ENGLISH default label — it is localized at
  // the render site through the node-label table, same as every node header.
  return [
    {
      group: tx("common.image"),
      items: [
        { value: "generate-image", label: "Generate Image" },
        { value: "image-to-image", label: "Image to Image" },
      ],
    },
    {
      group: tx("common.video"),
      items: [
        { value: "text-to-video", label: "Text to Video" },
        { value: "image-to-video", label: "Image to Video" },
        { value: "video-to-video", label: "Video to Video" },
        { value: "motion-transfer", label: "Motion Transfer" },
        { value: "extend-video", label: "Extend Video" },
        { value: "speech-to-video", label: "Speech to Video" },
      ],
    },
    {
      group: tx("cfgext.phdGroupMusic"),
      items: [
        { value: "generate-music", label: "Generate Music" },
        { value: "suno-generate", label: "Suno Create Music" },
      ],
    },
    {
      group: tx("addnode.tabAudio"),
      items: [
        { value: "text-to-audio", label: "Text to Audio" },
      ],
    },
  ]
}

export function PromptHelperDialog({
  open,
  onClose,
  nodeType,
  currentPrompt,
  provider,
  style,
  aspectRatio,
  duration,
  nodeContext,
  downstreamTargets,
  onAccept,
}: PromptHelperDialogProps) {
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const localizeNode = useLocalizeNodeLabel()
  // Shared state
  const [llmModel, setLlmModel] = useState<string | undefined>(() => {
    return localStorage.getItem("prompt-wizard-model") || "gemini-3.1-pro"
  })
  const [reasoningEffort, setReasoningEffort] = useState<LlmReasoningEffort | undefined>(() => {
    return (localStorage.getItem("prompt-wizard-reasoning-effort") as LlmReasoningEffort | null) || undefined
  })
  const [loading, setLoading] = useState(false)
  const [error, setError, { withWalletNote, walletRefusalFor }] = useWalletNotedState("")
  // A call a deployment's wallet declined keeps today's words; its reason and step show beside them.

  // Target selector state (only for text-prompt nodes)
  const hasTargetSelector = !!downstreamTargets
  const defaultTarget = downstreamTargets?.[0]?.type ?? GENERAL_TEXT_VALUE
  const [selectedTargetType, setSelectedTargetType] = useState<string>(
    downstreamTargets ? defaultTarget : nodeType,
  )

  // The nodeType sent to the backend — either the selected target or the raw prop
  const effectiveNodeType = hasTargetSelector ? selectedTargetType : nodeType

  // Types already shown in Connected group — excluded from static groups to avoid duplicate Radix Select values
  const connectedTypes = useMemo(
    () => new Set(downstreamTargets?.map((target) => target.type) ?? []),
    [downstreamTargets],
  )

  // Phase 1 state
  const [roughIdea, setRoughIdea] = useState(currentPrompt || "")

  // Phase 2 state
  const [phase, setPhase] = useState<Phase>("input")
  const [questions, setQuestions] = useState<WizardQuestion[]>([])
  const [selections, setSelections] = useState<Record<string, string>>({})
  const [multiSelections, setMultiSelections] = useState<Record<string, string[]>>({})
  const [customTexts, setCustomTexts] = useState<Record<string, string>>({})

  // Phase 3 state
  const [generatedPrompt, setGeneratedPrompt] = useState("")
  const [recommendedModel, setRecommendedModel] = useState<RecommendedModel | null>(null)
  // Output format toggle — natural-language (default) vs prompthero-style JSON.
  // JSON mode serializes the wizard's structured answers directly into a JSON
  // dict (subject / scene / camera / lighting / composition / mood / …) rather
  // than relying on the LLM-rendered prose.
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("natural")

  // User preference (persisted in localStorage)
  const [showPreference, setShowPreference] = useState(false)
  const [userPreference, setUserPreference] = useState("")

  useEffect(() => {
    const savedPref = localStorage.getItem("prompt-wizard-preference")
    if (savedPref) setUserPreference(savedPref)
  }, [])

  function handleModelChange(modelId: string) {
    setLlmModel(modelId)
    localStorage.setItem("prompt-wizard-model", modelId)
  }

  function handleReasoningEffortChange(value: LlmReasoningEffort | undefined) {
    setReasoningEffort(value)
    if (value) {
      localStorage.setItem("prompt-wizard-reasoning-effort", value)
    } else {
      localStorage.removeItem("prompt-wizard-reasoning-effort")
    }
  }

  function handlePreferenceChange(value: string) {
    setUserPreference(value)
    if (value) {
      localStorage.setItem("prompt-wizard-preference", value)
    } else {
      localStorage.removeItem("prompt-wizard-preference")
    }
  }

  // The model's estimate while metered pricing is on (shown `≈N`), else the
  // tier price, exactly as before (`useLlmPrice`).
  const { credits: creditCost, estimate: creditEstimate } = useLlmNodeCredits("prompt-helper", { llmModel, reasoningEffort }, 1)
  const creditLabel = creditCost === undefined ? "" : `${creditEstimate ? "≈" : ""}${formatCreditUnits(creditCost)}`

  // -- Phase 1: Analyze --
  async function handleAnalyze() {
    setLoading(true)
    setError("")
    try {
      const result = await wizardAnalyze({
        nodeType: effectiveNodeType,
        prompt: roughIdea || undefined,
        provider,
        style,
        aspectRatio,
        duration,
        llmModel,
        reasoningEffort,
        nodeContext,
        userPreference: userPreference || undefined,
      })

      setQuestions(result.questions)

      // Initialize selections from AI pre-selections
      const initSelections: Record<string, string> = {}
      const initMulti: Record<string, string[]> = {}
      for (const q of result.questions) {
        if (q.multi && Array.isArray(q.selected)) {
          initMulti[q.category] = q.selected
        } else if (typeof q.selected === "string") {
          initSelections[q.category] = q.selected
        }
      }
      setSelections(initSelections)
      setMultiSelections(initMulti)
      setCustomTexts({})
      setPhase("review")
    } catch (err) {
      setError(withWalletNote(err, err instanceof Error ? err.message : tx("cfgext.phdAnalysisFailed")))
    } finally {
      setLoading(false)
    }
  }

  // -- Phase 2: Generate --
  async function handleGenerate() {
    setLoading(true)
    setError("")
    try {
      const selectionList = questions.map((q) => {
        if (q.multi) {
          const vals = multiSelections[q.category] ?? []
          return {
            category: q.category,
            value: vals.join(","),
            isCustom: false,
          }
        }
        const val = selections[q.category]
        const isCustom = val === CUSTOM_VALUE
        return {
          category: q.category,
          value: isCustom ? (customTexts[q.category] ?? "") : (val ?? ""),
          isCustom,
        }
      }).filter((s) => s.value)

      const result = await wizardGenerate({
        nodeType: effectiveNodeType,
        provider,
        style,
        aspectRatio,
        duration,
        llmModel,
        reasoningEffort,
        selections: selectionList,
        originalPrompt: roughIdea || undefined,
        nodeContext,
        userPreference: userPreference || undefined,
      })

      setGeneratedPrompt(result.prompt)
      setRecommendedModel(result.recommendedModel ?? null)
      setPhase("result")
    } catch (err) {
      setError(withWalletNote(err, err instanceof Error ? err.message : tx("cfgext.phdGenerationFailed")))
    } finally {
      setLoading(false)
    }
  }

  // -- Phase 3: Accept --
  function handleAccept(applyModel: boolean) {
    const modelChange = applyModel && recommendedModel
      ? { field: recommendedModel.field, value: recommendedModel.provider }
      : undefined
    const finalPrompt = outputFormat === "json" ? buildJsonPrompt() : generatedPrompt
    onAccept(finalPrompt, modelChange)
    handleClose()
  }

  function handleClose() {
    setPhase("input")
    if (downstreamTargets) {
      setSelectedTargetType(defaultTarget)
    }
    setRoughIdea(currentPrompt || "")
    // Don't reset llmModel — persisted in localStorage
    setQuestions([])
    setSelections({})
    setMultiSelections({})
    setCustomTexts({})
    setGeneratedPrompt("")
    setRecommendedModel(null)
    setOutputFormat("natural")
    setError("")
    setLoading(false)
    onClose()
  }

  // -- Selection Handlers --
  function handleSingleSelect(category: string, value: string) {
    setSelections((prev) => ({ ...prev, [category]: value }))
  }

  function handleMultiToggle(category: string, value: string) {
    setMultiSelections((prev) => {
      const current = prev[category] ?? []
      const next = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value]
      return { ...prev, [category]: next }
    })
  }

  function handleCustomText(category: string, text: string) {
    setCustomTexts((prev) => ({ ...prev, [category]: text }))
  }

  const canGenerate =
    !loading &&
    questions.length > 0 &&
    questions.some((q) =>
      q.multi
        ? (multiSelections[q.category]?.length ?? 0) > 0
        : !!selections[q.category] && (selections[q.category] !== CUSTOM_VALUE || !!customTexts[q.category])
    )

  /**
   * Serialize wizard answers into a prompthero-style JSON dict.
   * Empty/unset fields are omitted entirely (no `null` keys).
   * Reference image roles collapse into a `references` array.
   */
  function buildJsonPrompt(): string {
    const out: Record<string, unknown> = {}
    if (roughIdea.trim()) out.idea = roughIdea.trim()
    const refs: Array<{ index: number; role: string }> = []

    for (const q of questions) {
      // Resolve the selected label (or custom text) for this question
      let label: string | undefined
      if (q.multi) {
        const vals = multiSelections[q.category] ?? []
        if (vals.length === 0) continue
        const labels = vals.map((v) => q.options.find((o) => o.value === v)?.label ?? v)
        label = labels.join(", ")
      } else {
        const val = selections[q.category]
        if (!val) continue
        if (val === CUSTOM_VALUE) {
          const custom = customTexts[q.category]?.trim()
          if (!custom) continue
          label = custom
        } else {
          label = q.options.find((o) => o.value === val)?.label ?? val
        }
      }
      if (!label) continue

      // Reference image role → references[]
      const refMatch = q.category.match(/^reference-role-(\d+)$/)
      if (refMatch) {
        refs.push({ index: parseInt(refMatch[1], 10), role: label })
        continue
      }

      const jsonKey = CATEGORY_TO_JSON_KEY[q.category] ?? q.category.replace(/-/g, "_")
      out[jsonKey] = label
    }

    if (refs.length > 0) {
      refs.sort((a, b) => a.index - b.index)
      out.references = refs.map((r) => ({ slot: r.index, role: r.role }))
    }
    if (provider) out.model = provider
    if (aspectRatio) out.aspect_ratio = aspectRatio
    if (duration) out.duration_seconds = duration

    return JSON.stringify(out, null, 2)
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose() }}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col gap-0 p-0 overflow-hidden">
        <DialogHeader className="shrink-0 px-6 pt-6 pb-3 border-b">
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary-ink" />
            {t("cfgext.phdTitle")}
            {phase !== "input" && (
              <span className="text-xs font-normal text-muted-foreground ms-2">
                {t("cfgext.phdStepOf", { n: phase === "review" ? 2 : 3, total: 3 })}
              </span>
            )}
          </DialogTitle>
          <button
            type="button"
            onClick={() => setShowPreference((p) => !p)}
            className={`absolute top-4 end-10 p-1 rounded-md transition-colors ${showPreference || userPreference ? "text-primary-ink bg-[#ff0073]/10" : "text-muted-foreground hover:text-foreground"}`}
            title={t("cfgext.phdPrefsTitle")}
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
          <div className="flex items-center gap-1.5 flex-wrap mt-1">
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{effectiveNodeType}</span>
            {provider && <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{provider}</span>}
          </div>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 flex flex-col gap-3">
          {/* User preference (collapsible) */}
          {showPreference && (
            <div className="flex flex-col gap-1.5 p-3 rounded-lg border border-[#ff0073]/20 bg-[#ff0073]/5">
              <label className="text-xs font-medium text-muted-foreground">
                {t("cfgext.phdGeneralPreference")} <span className="text-[11px] font-normal">{t("cfgext.phdGeneralPreferenceNote")}</span>
              </label>
              <Textarea
                rows={2}
                value={userPreference}
                onChange={(e) => handlePreferenceChange(e.target.value)}
                placeholder={t("cfgext.phdPreferencePh")}
                className="text-xs resize-none"
                maxLength={500}
              />
              {userPreference && (
                <p className="text-[11px] text-muted-foreground">{t("cfgext.phdPrefSaved")}</p>
              )}
            </div>
          )}

          {/* PHASE 1: Input */}
          {phase === "input" && (
            <>
              {hasTargetSelector && (
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">
                    {t("cfgext.phdPromptTarget")}
                  </label>
                  <Select value={selectedTargetType} onValueChange={setSelectedTargetType}>
                    <SelectTrigger className="h-auto min-h-[2rem] sm:min-h-[2.5rem] text-xs py-1.5">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {downstreamTargets && downstreamTargets.length > 0 && (
                        <>
                          <SelectGroup>
                            <SelectLabel className="text-[11px] text-muted-foreground">{t("integ.connected")}</SelectLabel>
                            {downstreamTargets.map((target) => (
                              <SelectItem key={target.id} value={target.type}>
                                <span>{localizeNode(target.label)}</span>
                                <span className="ms-1.5 text-[11px] text-muted-foreground">{target.type}</span>
                              </SelectItem>
                            ))}
                          </SelectGroup>
                          <SelectSeparator />
                        </>
                      )}
                      {WIZARD_TARGET_OPTIONS().map((group) => {
                        const filtered = group.items.filter((item) => !connectedTypes.has(item.value))
                        if (!filtered.length) return null
                        return (
                          <SelectGroup key={group.group}>
                            <SelectLabel className="text-[11px] text-muted-foreground">{group.group}</SelectLabel>
                            {filtered.map((item) => (
                              <SelectItem key={item.value} value={item.value}>{localizeNode(item.label)}</SelectItem>
                            ))}
                          </SelectGroup>
                        )
                      })}
                      <SelectSeparator />
                      <SelectItem value={GENERAL_TEXT_VALUE}>{t("cfgext.phdGeneralText")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1 block">
                  {t("cfgext.phdDescribeLabel")}
                </label>
                <Textarea
                  rows={3}
                  value={roughIdea}
                  onChange={(e) => setRoughIdea(e.target.value)}
                  placeholder={t("cfgext.phdIdeaPh")}
                  className="text-xs resize-none"
                  maxLength={5000}
                />
              </div>

              <LlmModelSelect feature="prompt-helper" value={llmModel} onChange={handleModelChange} />
              <ReasoningEffortSelect
                feature="prompt-helper"
                modelId={llmModel}
                value={reasoningEffort}
                onChange={handleReasoningEffortChange}
              />
            </>
          )}

          {/* PHASE 2: Review Form */}
          {phase === "review" && (
            <>
              {/* Collapsed rough idea */}
              {roughIdea && (
                <div className="text-xs bg-muted/50 rounded-md px-2.5 py-2 border">
                  <span className="text-muted-foreground font-medium">{t("cfgext.phdYourIdea")}</span>
                  <span className="break-words">{roughIdea.length > 120 ? roughIdea.slice(0, 120) + "..." : roughIdea}</span>
                </div>
              )}

              {/* Question rows */}
              <div className="flex flex-col gap-3">
                {questions.map((q) => {
                  // Extract reference image index for thumbnail display
                  const refMatch = q.category.match(/^reference-role-(\d+)$/)
                  const refIdx = refMatch ? parseInt(refMatch[1], 10) - 1 : -1
                  const refImageUrl = refIdx >= 0 ? nodeContext?.referenceImageUrls?.[refIdx] : undefined

                  return (
                  <div key={q.category} className="flex flex-col gap-1.5 p-3 rounded-lg border bg-card">
                    <div className="flex items-center gap-2">
                      {refImageUrl && (
                        <img
                          src={refImageUrl}
                          alt={t("cfgext.phdReferenceN", { n: refIdx + 1 })}
                          className="w-12 h-12 rounded-md object-cover border flex-shrink-0"
                        />
                      )}
                      <label className="text-xs font-medium">{q.label}</label>
                    </div>

                    {q.multi ? (
                      /* Multi-select: checkboxes */
                      <div className="flex flex-col gap-1.5">
                        {q.options.map((opt) => (
                          <label key={opt.value} className="flex items-start gap-2 cursor-pointer">
                            <Checkbox
                              checked={(multiSelections[q.category] ?? []).includes(opt.value)}
                              onCheckedChange={() => handleMultiToggle(q.category, opt.value)}
                              className="mt-0.5"
                            />
                            <div>
                              <span className="text-xs font-medium">{opt.label}</span>
                              {opt.description && (
                                <p className="text-[11px] text-muted-foreground">{opt.description}</p>
                              )}
                            </div>
                          </label>
                        ))}
                      </div>
                    ) : (
                      /* Single-select: dropdown */
                      <>
                        <Select
                          value={selections[q.category] ?? ""}
                          onValueChange={(v) => handleSingleSelect(q.category, v)}
                        >
                          <SelectTrigger className="h-auto min-h-[2rem] sm:min-h-[2.5rem] text-xs py-1.5">
                            <SelectValue placeholder={t("cfgext.phdSelectPh")} />
                          </SelectTrigger>
                          <SelectContent className="max-w-[min(90vw,600px)]">
                            {q.options.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value} className="whitespace-normal">
                                <div className="flex flex-col">
                                  <span>{opt.label}</span>
                                  {opt.description && (
                                    <span className="text-[11px] text-muted-foreground leading-tight">{opt.description}</span>
                                  )}
                                </div>
                              </SelectItem>
                            ))}
                            {q.allowCustom && (
                              <SelectItem value={CUSTOM_VALUE}>{t("imgcfg.customOption")}</SelectItem>
                            )}
                          </SelectContent>
                        </Select>

                        {/* Custom text input */}
                        {selections[q.category] === CUSTOM_VALUE && (
                          <Input
                            value={customTexts[q.category] ?? ""}
                            onChange={(e) => handleCustomText(q.category, e.target.value)}
                            placeholder={t("cfgext.phdCustomPh")}
                            className="h-8 text-xs mt-1"
                          />
                        )}
                      </>
                    )}
                  </div>
                  )
                })}
              </div>
            </>
          )}

          {/* PHASE 3: Result */}
          {phase === "result" && (
            <>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-muted-foreground">
                    {outputFormat === "json" ? t("cfgext.phdGeneratedPromptJson") : t("cfgext.phdGeneratedPrompt")}
                  </label>
                  <div className="inline-flex rounded-md border bg-background p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setOutputFormat("natural")}
                      className={`px-2 py-0.5 rounded-sm transition-colors ${outputFormat === "natural" ? "bg-cta text-white" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      {t("cfgext.phdNatural")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOutputFormat("json")}
                      className={`px-2 py-0.5 rounded-sm transition-colors ${outputFormat === "json" ? "bg-cta text-white" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      {t("out.json")}
                    </button>
                  </div>
                </div>
                {outputFormat === "natural" ? (
                  <Textarea
                    rows={4}
                    value={generatedPrompt}
                    onChange={(e) => setGeneratedPrompt(e.target.value)}
                    className="text-xs resize-none"
                  />
                ) : (
                  <Textarea dir="ltr"
                    rows={10}
                    value={buildJsonPrompt()}
                    readOnly
                    className="text-xs resize-none font-mono"
                  />
                )}
              </div>

              {/* Model recommendation card */}
              {recommendedModel && (
                <div className="flex items-start gap-3 p-3 rounded-lg border bg-muted/30">
                  <Lightbulb className="w-4 h-4 text-amber-500 mt-0.5 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium">{t("cfgext.phdRecommended", { label: recommendedModel.label })}</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{recommendedModel.reason}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleAccept(true)}
                    className="flex-shrink-0 text-xs h-7"
                  >
                    <Check className="w-3 h-3 me-1" />
                    {t("cfgext.phdApplyAndUse")}
                  </Button>
                </div>
              )}
            </>
          )}

          {/* Error display (all phases) */}
          {error && (
            <p className="text-xs text-destructive">{error}</p>
          )}
          <WalletRefusalNote refusal={walletRefusalFor(error)} />
        </div>

        <div className="shrink-0 px-6 py-3 border-t bg-background">
          {phase === "input" && (
            <Button
              onClick={handleAnalyze}
              disabled={loading}
              className="w-full bg-cta hover:bg-cta-hover text-white"
            >
              {loading ? (
                <><Loader2 className="w-3.5 h-3.5 animate-spin me-1.5" />{t("cfgext.phdAnalyzing")}</>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5 me-1.5" />
                  {t("cfgext.phdBuildPrompt")}
                  <span className="ms-1.5 text-[11px] opacity-80 bg-white/20 px-1.5 py-0.5 rounded">{creditLabel}</span>
                </>
              )}
            </Button>
          )}

          {phase === "review" && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setPhase("input")}
                className="flex-shrink-0"
              >
                <ArrowLeft className={cn("w-3.5 h-3.5 me-1", isRtl && "rotate-180")} />
                {t("cfgext.phdReanalyze")}
                <span className="ms-1 text-[11px] opacity-60">{creditLabel}</span>
              </Button>
              <Button
                onClick={handleGenerate}
                disabled={!canGenerate}
                className="flex-1 bg-cta hover:bg-cta-hover text-white"
              >
                {loading ? (
                  <><Loader2 className="w-3.5 h-3.5 animate-spin me-1.5" />{t("cfgext.entGenerating")}</>
                ) : (
                  <>
                    {t("cfgext.phdGeneratePrompt")}
                    <span className="ms-1.5 text-[11px] opacity-80 bg-white/20 px-1.5 py-0.5 rounded">{creditLabel}</span>
                  </>
                )}
              </Button>
            </div>
          )}

          {phase === "result" && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setPhase("review")}
                className="flex-shrink-0"
              >
                <ArrowLeft className={cn("w-3.5 h-3.5 me-1", isRtl && "rotate-180")} />
                {t("common.back")}
              </Button>
              <Button
                onClick={() => handleAccept(false)}
                className="flex-1 bg-cta hover:bg-cta-hover text-white"
              >
                {t("cfgext.phdUseThisPrompt")}
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
