"use client"

import { useRef, useMemo, useEffect } from "react"
import { useSurfaceAvailability } from "@/lib/surface-availability"
import { useT } from "@/lib/i18n"
import { useLocalizeNodeLabel } from "@/lib/i18n/labels"
import { Play, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useFileUpload } from "@/hooks/use-file-upload"
import { isUploadCancelled } from "@/lib/upload-tracker"
import { UploadStatus } from "@/components/upload/upload-status"
import { useCarriedEdges } from "@/hooks/use-carried-edges"
import { useMediaEditor, MediaEditorModal } from "@/components/editor/media-editor"
import { AssetPickerConfigButton } from "@/components/editor/asset-picker/asset-picker-config-button"
import type {
  CharacterNodeData,
  FaceNodeData,
  ObjectNodeData,
  CreatureNodeData,
  LocationNodeData,
} from "@/types/nodes"
import { ANIMALS } from "@nodaro/shared/catalogs"
import { DEFAULT_IDENTITY_LOCK } from "@nodaro/prompts/doctrine"
import { IMAGE_GEN_MODELS, IMAGE_GEN_MODEL_IDS, withoutDeniedModels } from "./model-options"
import { ModelSearchSelect } from "./model-search-select"
import { ModelDescriptionHint } from "./model-description-hint"
import { MappableField } from "./mappable-field"
import { prefetchModelCredits, useModelCredits } from "@/ee/hooks/use-model-credits"
import { formatCreditUnits } from "@/lib/credit-units"
import type { ConfigProps } from "./types"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "@nodaro/shared/model-catalog"
import { useWalletNotedState } from "@/hooks/use-wallet-refusal-note"
import { WalletRefusalNote } from "@/components/wallet-refusal-note"

type CharacterConfigProps = ConfigProps<CharacterNodeData> & { nodeId?: string }

export function CharacterConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodeId }: CharacterConfigProps) {
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const setCharacterStudioNodeId = useWorkflowStore((s) => s.setCharacterStudioNodeId)

  const exprCount = (data.expressions ?? []).length
  const poseCount = (data.poses ?? []).length
  const motionCount = (data.motions ?? []).length

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">{localizeNode("Character Asset")}</div>
        <div className="text-[13px] font-semibold text-foreground">{data.characterName || t("cfgext.entUnnamed")}</div>
        <div className="text-[11px] text-muted-foreground">
          {t("cfgext.entCharacterSummary", {
            style: data.style ?? "",
            gender: data.gender ?? "",
            expr: exprCount,
            poses: poseCount,
            motions: motionCount,
          })}
        </div>
      </div>

      {/* Choose an existing character — from the user's library or the public
          gallery — or replace the one already bound. The modal handles the
          rebind + full-detail hydration (every asset bucket) in one place. */}
      <AssetPickerConfigButton kind="character" nodeId={nodeId} currentDbId={data.characterDbId || null} />

      <button
        type="button"
        onClick={() => nodeId && setCharacterStudioNodeId(nodeId)}
        className="w-full text-start bg-[#1e3a5f] border border-[#3b82f644] rounded-md px-3.5 py-2.5 flex items-center gap-2 hover:bg-[#234670] transition-colors disabled:opacity-50"
        disabled={!nodeId}
        aria-label={t("cfgext.entOpenCharacterStudio")}
      >
        <span className="text-base leading-none">⬡</span>
        <span>
          <span className="block text-[11px] font-semibold text-[#93c5fd]">{t("cfgext.entOpenCharacterStudio")}</span>
          <span className="block text-[11px] text-muted-foreground">{t("cfgext.entCharacterStudioSub")}</span>
        </span>
        <span className="ms-auto text-[#3b82f6]">→</span>
      </button>

      <div className="border-t border-border pt-3 flex flex-col gap-3">
        {/* Identity Lock — kept verbatim from the pre-studio CharacterConfig */}
        <div>
          <Label htmlFor="char-identity-lock">{t("cfgext.entIdentityLock")}</Label>
          <Select
            value={data.identityLock ?? DEFAULT_IDENTITY_LOCK}
            onValueChange={(v) => onUpdate({ identityLock: v as NonNullable<CharacterNodeData["identityLock"]> })}
          >
            <SelectTrigger id="char-identity-lock"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="off">{t("cfgext.entIdentityLockOff")}</SelectItem>
              <SelectItem value="soft">{t("cfgext.entIdentityLockSoft")}</SelectItem>
              <SelectItem value="strict">{t("cfgext.entIdentityLockStrict")}</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {t("cfgext.entIdentityLockHint")}
          </p>
        </div>

        {/* Identity Injection — when enabled, downstream Generate/Modify Image
            and Image-to-Video nodes receive `injectCharacterContext: true` +
            the character's DB id, so the backend appends the canonical
            description + an identity-preserve suffix to the prompt before
            the model call. Default OFF for backwards-compat. */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="char-inject-identity"
              checked={data.injectIdentityInPrompts === true}
              onChange={(e) => onUpdate({ injectIdentityInPrompts: e.target.checked })}
            />
            <Label htmlFor="char-inject-identity" className="text-xs">
              {t("cfgext.entInjectIdentity")}
            </Label>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {t("cfgext.entInjectIdentityHint")}
          </p>
          {data.injectIdentityInPrompts && !(data.canonicalDescription && data.canonicalDescription.trim().length > 0) && (
            <p className="text-[11px] text-amber-500">
              {t("cfgext.entNoCanonicalDescription")}
            </p>
          )}
        </div>

        {/* Video subject (Kling 4.0 / Kling 4.0 Flash): a short clip of this
            character, sent as a subject made from the clip. */}
        <CharacterVideoSubjectField
          uploadId={nodeId ? `${nodeId}:subject-video` : undefined}
          value={data.subjectVideoUrl}
          onChange={(url) => onUpdate({ subjectVideoUrl: url })}
        />

        {/* Field Mappings — keep the {} input-injection mapping for the Character Name,
            the one referenceable field that survives the move to the studio. */}
        <MappableField field="characterName" label={t("cfgext.entCharacterName")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Input
            id="char-name"
            value={data.characterName}
            onChange={(e) => onUpdate({ characterName: e.target.value })}
            placeholder={t("cfgext.entCharacterNamePlaceholder")}
          />
        </MappableField>
      </div>
    </div>
  )
}

/**
 * The Character node's video subject: a 3-8 s single-shot clip of the
 * character, uploaded or pasted as a URL. Kling 4.0 and Kling 4.0 Flash send
 * the character as a subject made from it (`wiredCharacterVideoUrls`); the
 * server measures the clip and refuses one of the wrong length before
 * anything is charged. Every other model ignores the field.
 */
function CharacterVideoSubjectField({ value, onChange, uploadId }: { value: string | undefined; onChange: (url: string) => void; uploadId?: string }) {
  const t = useT()
  const fileRef = useRef<HTMLInputElement>(null)
  // The clip's upload: its progress, and a failure with Retry, show under the field.
  const { upload, uploadId: trackedId, isUploading: uploading } = useFileUpload(uploadId)
  const [error, setError, { withWalletNote, walletRefusalFor }] = useWalletNotedState<string | null>(null)
  const clip = value?.trim() ?? ""

  const onFile = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = ""
    if (!file) return
    setError(null)
    try {
      const result = await upload(file)
      onChange(result.url)
    } catch (e) {
      if (isUploadCancelled(e)) return
      setError(withWalletNote(e, e instanceof Error && e.message ? e.message : t("cfgext.entVideoSubjectUploadFailed")))
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor="char-subject-video">{t("cfgext.entVideoSubject")}</Label>
      {clip ? <video src={clip} controls muted playsInline className="w-full max-h-40 rounded-md bg-black" /> : null}
      <div className="flex gap-2">
        <Input
          id="char-subject-video"
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t("cfgext.entVideoSubjectPlaceholder")}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
          aria-label={t("cfgext.entVideoSubjectUpload")}
          title={t("cfgext.entVideoSubjectUpload")}
        >
          <Upload className="h-3.5 w-3.5" />
        </Button>
      </div>
      <UploadStatus uploadId={trackedId} compact />
      <input
        ref={fileRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      {clip ? (
        <button type="button" className="self-start text-[11px] text-muted-foreground underline" onClick={() => onChange("")}>
          {t("cfgext.entVideoSubjectRemove")}
        </button>
      ) : null}
      <p className="text-[11px] text-muted-foreground">{t("cfgext.entVideoSubjectHint")}</p>
      {error ? <p className="text-[11px] text-red-500">{error}</p> : null}
      <WalletRefusalNote refusal={walletRefusalFor(error)} />
    </div>
  )
}

export function FaceConfig({ data, onUpdate, sources, fieldMappings, onMapField }: ConfigProps<FaceNodeData>) {
  // Re-render when the deployment's availability sets arrive: they land
  // after the first paint, and without a subscription this dropdown would
  // keep showing every model for the rest of the session.
  useSurfaceAvailability()
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  const selectedNodeId = useWorkflowStore((s) => s.selectedNodeId)
  const nodes = useWorkflowStore((s) => s.nodes)
  const edges = useCarriedEdges()
  const fileInputRef = useRef<HTMLInputElement>(null)
  // The media editor shows the picture's upload (its progress, a failure with Retry) itself.
  const faceMediaEditor = useMediaEditor({
    onComplete: async (results) => {
      const result = results[0]
      if (!result) return
      const url = result.processedUrl ?? result.uploadResult.url
      onUpdate({ sourceImageUrl: url })
    },
  })

  useEffect(() => {
    prefetchModelCredits(IMAGE_GEN_MODEL_IDS)
  }, [])
  const creditCost = useModelCredits(data.provider || IMAGE_MODEL_ROLE_DEFAULTS.character)

  const isRunning = data.executionStatus === "running"

  const hasConnectedImage = useMemo(() => {
    if (!selectedNodeId) return false
    const IMAGE_TYPES = new Set(["upload-image", "generate-image", "edit-image", "image-to-image"])
    return edges
      .filter((e) => e.target === selectedNodeId)
      .some((e) => {
        const src = nodes.find((n) => n.id === e.source)
        return src && IMAGE_TYPES.has(src.type ?? "")
      })
  }, [selectedNodeId, edges, nodes])

  const existingNames = useMemo(() => {
    const names: string[] = []
    for (const n of nodes) {
      if (n.type === "face" && n.id !== selectedNodeId) {
        const nd = n.data
        if (nd.faceName) names.push(nd.faceName)
      }
    }
    return names
  }, [nodes, selectedNodeId])

  function handleNameChange(newName: string) {
    if (!newName) {
      onUpdate({ faceName: newName })
      return
    }
    let finalName = newName
    let version = 2
    const wasVersioned = existingNames.includes(newName)
    while (existingNames.includes(finalName)) {
      finalName = `${newName} (${version})`
      version++
    }
    if (wasVersioned) {
      onUpdate({ faceName: finalName, generatedResults: [], activeResultIndex: 0, executionStatus: "idle" })
    } else {
      onUpdate({ faceName: finalName })
    }
  }

  const duplicateWarning = useMemo(() => {
    if (!data.faceName) return null
    if (data.faceDbId) return null
    const exactMatch = existingNames.includes(data.faceName)
    if (exactMatch) return t("cfgext.entFaceDuplicateWarning", { name: data.faceName })
    return null
  }, [data.faceName, data.faceDbId, existingNames, t])

  function handleUploadImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    faceMediaEditor.openEditor([file])
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  return (
    <div className="flex flex-col gap-3">
      <MappableField field="faceName" label={t("cfgext.entFaceName")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Input id="face-name" value={data.faceName} onChange={(e) => onUpdate({ faceName: e.target.value })} onBlur={(e) => handleNameChange(e.target.value)} placeholder={t("cfgext.entFaceNamePlaceholder")} />
        {duplicateWarning && (<p className="text-[11px] text-amber-500 mt-0.5">{duplicateWarning}</p>)}
      </MappableField>
      <MappableField field="description" label={t("settings.descriptionTab")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Textarea id="face-desc" value={data.description} onChange={(e) => onUpdate({ description: e.target.value })} placeholder={t("cfgext.entFaceDescriptionPlaceholder")} rows={3} />
      </MappableField>
      <div>
        <Label htmlFor="face-style">{t("pipe.style")}</Label>
        <Select value={data.style} onValueChange={(v) => onUpdate({ style: v as FaceNodeData["style"] })}>
          <SelectTrigger id="face-style"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="realistic">{t("imgcfg.styleRealistic")}</SelectItem>
            <SelectItem value="anime">{t("cfgext.entStyleAnime")}</SelectItem>
            <SelectItem value="3d-pixar">{t("cfgext.entStyle3dPixar")}</SelectItem>
            <SelectItem value="illustration">{t("cfgext.entStyleIllustration")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div>
        <Label htmlFor="face-image">{t("cfgext.entReferencePhoto")}</Label>
        <p className="text-[11px] text-muted-foreground mb-1">{t("cfgext.entReferencePhotoHint")}</p>
        <div className="flex gap-1.5">
          <Input id="face-image" value={data.sourceImageUrl} onChange={(e) => onUpdate({ sourceImageUrl: e.target.value })} placeholder={t("cfgext.entUrlOrUploadPlaceholder")} className="flex-1" />
          <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/heic,image/heif" className="hidden" onChange={handleUploadImage} />
          <Button variant="outline" size="icon" className="shrink-0 h-9 w-9" disabled={faceMediaEditor.isOpen} onClick={() => fileInputRef.current?.click()} title={t("cfgext.entUploadFromComputer")} aria-label={t("cfgext.entUploadFromComputer")}>
            <Upload className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div>
        <Label className="text-xs">{t("cfgext.entImageModel")}</Label>
        <ModelSearchSelect
          value={data.provider || IMAGE_MODEL_ROLE_DEFAULTS.character}
          onChange={(v) => onUpdate({ provider: v })}
          options={withoutDeniedModels(IMAGE_GEN_MODELS, { nodeType: "face" })}
          triggerClassName="h-8 text-xs mt-1"
          contentClassName="z-[9999]"
          ariaLabel={t("pipe.imageModel")}
        />
      </div>
      <ModelDescriptionHint modelId={data.provider} />

      <Separator />

      <Button
        size="sm"
        className="w-full text-xs h-8 text-white hover:opacity-90"
        style={{ backgroundColor: '#ff0073' }}
        disabled={isRunning || !data.faceName || (!data.sourceImageUrl && !hasConnectedImage)}
        onClick={() => { if (selectedNodeId && runSingleNode) runSingleNode(selectedNodeId) }}
      >
        {isRunning ? (<><Loader2 className="w-3 h-3 me-1.5 animate-spin" />{t("cfgext.entGenerating")}</>) : (<><Play className="w-3 h-3 me-1.5" />{t("cfgext.entGenerateHeadshot")}{creditCost > 0 ? ` (${formatCreditUnits(creditCost)})` : ""}</>)}
      </Button>
      {!data.sourceImageUrl && !hasConnectedImage && data.faceName && (
        <p className="text-[11px] text-muted-foreground">{t("cfgext.entFaceNoReferenceHint", { node: localizeNode("Upload Image") })}</p>
      )}

      <MediaEditorModal editor={faceMediaEditor} />
    </div>
  )
}

type ObjectConfigProps = ConfigProps<ObjectNodeData> & { nodeId?: string }

export function ObjectConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodeId }: ObjectConfigProps) {
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const setObjectStudioNodeId = useWorkflowStore((s) => s.setObjectStudioNodeId)

  const anglesCount = (data.angles ?? []).length
  const materialsCount = (data.materials ?? []).length
  const variationsCount = (data.variations ?? []).length
  const motionCount = (data.motionClips ?? []).length
  const refsCount = (data.referencePhotos ?? []).length

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">{localizeNode("Object/Props Asset")}</div>
        <div className="text-[13px] font-semibold text-foreground">{data.objectName || t("cfgext.entUnnamedObject")}</div>
        <div className="text-[11px] text-muted-foreground">
          {t("cfgext.entObjectSummary", {
            style: data.style ?? "",
            category: data.category ?? "",
            angles: anglesCount,
            materials: materialsCount,
            variations: variationsCount,
            motion: motionCount,
            refs: refsCount,
          })}
        </div>
      </div>

      <AssetPickerConfigButton kind="object" nodeId={nodeId} currentDbId={data.objectDbId || null} />

      <button
        type="button"
        onClick={() => nodeId && setObjectStudioNodeId(nodeId)}
        className="w-full text-start bg-[#0e3a2e] border border-[#34D39944] rounded-md px-3.5 py-2.5 flex items-center gap-2 hover:bg-[#114b3b] transition-colors disabled:opacity-50"
        disabled={!nodeId}
        aria-label={t("cfgext.entOpenObjectStudio")}
      >
        <span className="text-base leading-none">⬡</span>
        <span>
          <span className="block text-[11px] font-semibold text-[#6ee7b7]">{t("cfgext.entOpenObjectStudio")}</span>
          <span className="block text-[11px] text-muted-foreground">{t("cfgext.entStudioSubMotionRefs")}</span>
        </span>
        <span className="ms-auto text-[#34D399]">→</span>
      </button>

      <div className="border-t border-border pt-3 flex flex-col gap-3">
        {/* Style Lock — when enabled, downstream image/video nodes wired to
            this object will use the canonical caption + style lock for better
            visual consistency. Default ON. */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="obj-style-lock"
              checked={data.styleLock ?? true}
              onChange={(e) => onUpdate({ styleLock: e.target.checked })}
            />
            <Label htmlFor="obj-style-lock" className="text-xs">
              {t("cfgext.entStyleLock")}
            </Label>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {t("cfgext.entStyleLockHintObject")}
          </p>
        </div>

        {/* Field Mappings — keep the {} input-injection mapping for the
            Object Name, the one referenceable field that survives the move
            to the studio. */}
        <MappableField field="objectName" label={t("cfgext.entObjectName")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Input
            id="obj-name"
            value={data.objectName}
            onChange={(e) => onUpdate({ objectName: e.target.value })}
            placeholder={t("cfgext.entObjectNamePlaceholder")}
          />
        </MappableField>
      </div>
    </div>
  )
}

type CreatureConfigProps = ConfigProps<CreatureNodeData> & { nodeId?: string }

// Datalist suggestions for the free-text species field — the 126-entry animal
// catalog (cats/dogs/wild/birds/sea/mythical/etc.). The field accepts ANY free
// text (e.g. "griffin", "red fox"); these are just autocomplete hints. Ids are
// stable so they're safe as React keys.
const ANIMAL_SPECIES_SUGGESTIONS = ANIMALS

export function CreatureConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodeId }: CreatureConfigProps) {
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const setCreatureStudioNodeId = useWorkflowStore((s) => s.setCreatureStudioNodeId)

  const anglesCount = (data.angles ?? []).length
  const posesCount = (data.poses ?? []).length
  const variationsCount = (data.variations ?? []).length
  const motionCount = (data.motionClips ?? []).length
  const refsCount = (data.referencePhotos ?? []).length

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">{localizeNode("Animal/Creature Asset")}</div>
        <div className="text-[13px] font-semibold text-foreground">{data.creatureName || t("cfgext.entUnnamedCreature")}</div>
        <div className="text-[11px] text-muted-foreground">
          {t("cfgext.entCreatureSummary", {
            style: data.style ?? "",
            species: data.species || data.category || "",
            angles: anglesCount,
            poses: posesCount,
            variations: variationsCount,
            motion: motionCount,
            refs: refsCount,
          })}
        </div>
      </div>

      <AssetPickerConfigButton kind="creature" nodeId={nodeId} currentDbId={data.creatureDbId || null} />

      <button
        type="button"
        onClick={() => nodeId && setCreatureStudioNodeId(nodeId)}
        className="w-full text-start bg-[#2e1e4a] border border-[#A78BFA44] rounded-md px-3.5 py-2.5 flex items-center gap-2 hover:bg-[#3a2960] transition-colors disabled:opacity-50"
        disabled={!nodeId}
        aria-label={t("cfgext.entOpenCreatureStudio")}
      >
        <span className="text-base leading-none">⬡</span>
        <span>
          <span className="block text-[11px] font-semibold text-[#c4b5fd]">{t("cfgext.entOpenCreatureStudio")}</span>
          <span className="block text-[11px] text-muted-foreground">{t("cfgext.entStudioSubMotionRefs")}</span>
        </span>
        <span className="ms-auto text-[#A78BFA]">→</span>
      </button>

      <div className="border-t border-border pt-3 flex flex-col gap-3">
        {/* Appearance — free-text species/type with autocomplete from the
            animal catalog. Accepts arbitrary text (e.g. "griffin") so mythical
            / hybrid creatures aren't locked to the 126-entry catalog. Distinct
            from object's hard category enum. */}
        <div className="flex flex-col gap-1">
          <Label htmlFor="creature-species" className="text-xs">
            {t("cfgext.entSpeciesType")}
          </Label>
          <Input
            id="creature-species"
            list="creature-species-suggestions"
            value={data.species ?? ""}
            onChange={(e) => onUpdate({ species: e.target.value })}
            placeholder={t("cfgext.entSpeciesPlaceholder")}
          />
          <datalist id="creature-species-suggestions">
            {ANIMAL_SPECIES_SUGGESTIONS.map((a) => (
              <option key={a.id} value={a.label} />
            ))}
          </datalist>
          <p className="text-[11px] text-muted-foreground">
            {t("cfgext.entSpeciesHint")}
          </p>
        </div>

        {/* Style Lock — when enabled, downstream image/video nodes wired to
            this creature will use the canonical caption + style lock for better
            visual consistency. Default ON. */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="creature-style-lock"
              checked={data.styleLock ?? true}
              onChange={(e) => onUpdate({ styleLock: e.target.checked })}
            />
            <Label htmlFor="creature-style-lock" className="text-xs">
              {t("cfgext.entStyleLock")}
            </Label>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {t("cfgext.entStyleLockHintCreature")}
          </p>
        </div>

        {/* Field Mappings — keep the {} input-injection mapping for the
            Creature Name, the one referenceable field that survives the move
            to the studio. */}
        <MappableField field="creatureName" label={t("cfgext.entCreatureName")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Input
            id="creature-name"
            value={data.creatureName}
            onChange={(e) => onUpdate({ creatureName: e.target.value })}
            placeholder={t("cfgext.entCreatureNamePlaceholder")}
          />
        </MappableField>
      </div>
    </div>
  )
}

type LocationConfigProps = ConfigProps<LocationNodeData> & { nodeId?: string }

export function LocationConfig({ data, onUpdate, sources, fieldMappings, onMapField, nodeId }: LocationConfigProps) {
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const setLocationStudioNodeId = useWorkflowStore((s) => s.setLocationStudioNodeId)

  const todCount = (data.timeOfDay ?? []).length
  const weatherCount = (data.weather ?? []).length
  const seasonsCount = (data.seasons ?? []).length
  const anglesCount = (data.angles ?? []).length
  const lightingCount = (data.lighting ?? []).length

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">{localizeNode("Location Asset")}</div>
        <div className="text-[13px] font-semibold text-foreground">{data.locationName || t("cfgext.entUnnamedLocation")}</div>
        <div className="text-[11px] text-muted-foreground">
          {t("cfgext.entLocationSummary", {
            style: data.style ?? "",
            category: data.category ?? "",
            tod: todCount,
            weather: weatherCount,
            seasons: seasonsCount,
            angles: anglesCount,
            lighting: lightingCount,
          })}
        </div>
      </div>

      <AssetPickerConfigButton kind="location" nodeId={nodeId} currentDbId={data.locationDbId || null} />

      <button
        type="button"
        onClick={() => nodeId && setLocationStudioNodeId(nodeId)}
        className="w-full text-start bg-[#0e3a4a] border border-[#22D3EE44] rounded-md px-3.5 py-2.5 flex items-center gap-2 hover:bg-[#114b5f] transition-colors disabled:opacity-50"
        disabled={!nodeId}
        aria-label={t("cfgext.entOpenLocationStudio")}
      >
        <span className="text-base leading-none">⬡</span>
        <span>
          <span className="block text-[11px] font-semibold text-[#67e8f9]">{t("cfgext.entOpenLocationStudio")}</span>
          <span className="block text-[11px] text-muted-foreground">{t("cfgext.entLocationStudioSub")}</span>
        </span>
        <span className="ms-auto text-[#22D3EE]">→</span>
      </button>

      <div className="border-t border-border pt-3 flex flex-col gap-3">
        {/* Style Lock — when enabled, downstream image/video nodes wired to this
            location will use the canonical caption + style lock for better
            visual consistency. Default ON. */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="loc-style-lock"
              checked={data.styleLock ?? true}
              onChange={(e) => onUpdate({ styleLock: e.target.checked })}
            />
            <Label htmlFor="loc-style-lock" className="text-xs">
              {t("cfgext.entStyleLock")}
            </Label>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {t("cfgext.entStyleLockHintLocation")}
          </p>
        </div>

        {/* Field Mappings — keep the {} input-injection mapping for the Location Name,
            the one referenceable field that survives the move to the studio. */}
        <MappableField field="locationName" label={t("cfgext.entLocationName")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Input
            id="loc-name"
            value={data.locationName}
            onChange={(e) => onUpdate({ locationName: e.target.value })}
            placeholder={t("cfgext.entLocationNamePlaceholder")}
          />
        </MappableField>
      </div>
    </div>
  )
}
