/**
 * Seedance 2 reference-video quotes — the request the server prices exactly.
 *
 * A Seedance 2 run with a reference video is billed `unit × (input + output)`
 * seconds, so its price follows the reference clips' real lengths, which only
 * the server can measure (`POST /v1/credits/seedance-ref-estimate` probes them
 * and prices them as the reservation does). This module says, for a node, WHAT
 * that request is: the provider, the levers the run sends, and the reference
 * clips the run will send — read through the run's own input resolver
 * (`resolveNodeInputs`), so the quote and the run name the same clips.
 *
 * Two nodes make this call: Generate Video (and the legacy Image/Text to Video
 * nodes) with a clip wired into a reference-video handle, and Video to Video's
 * Seedance edit lane (its source clip IS reference video 1).
 *
 * A model an admin may put on the alternate route (`isRoutableVideoModel`,
 * the shared list) is asked for its Run even without a clip its price follows
 * (MAGI-2, whose runs are priced on their output seconds alone on either
 * route): only the server knows which route the run takes, so the Run button
 * shows the server's figure for the run.
 *
 * The request is also a string — its quote key, `seedance-ref-quote:<json>` —
 * so the run estimate reads and prefetches it through the same price cache as
 * every model id (`hooks/use-model-credit-cost.ts` routes the prefix to the
 * quote endpoint). A clip not produced yet (no URL, or its upstream re-runs in
 * this run) is sent as `unknownReferenceVideos`: the server quotes it at the
 * worst case, never below what the run can reserve.
 */
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import type { SeedanceRefEstimateRequest } from "@/lib/api"
import {
  applyDefaultVideoSelection,
  audioSoundtrackActive,
  billsReferenceVideoSeconds,
  geminiOmniBillsSourceClip,
  isMinimaxH3Provider,
  isSeedanceVideoEditProvider,
  isSeedance2Provider,
  isSeedanceExtendProvider,
  videoToVideoProviderOf,
  listedSeedanceTaskType,
  SEEDANCE_VIDEO_EDIT_TASK_TYPE,
  VIDEO_REF_LIMITS_BY_PROVIDER,
  videoRunsHdr,
} from "@nodaro/shared/models"
import {
  referenceModalityForHandle,
} from "@nodaro/shared/workflow"
import { isSeedanceExtendPricedBySecondsSent, seedanceExtendSentSecondWeight } from "@nodaro/shared/credits"
import {
  VIDEO_DURATION_AUTO,
} from "@nodaro/shared/model-catalog"
import {
  characterReferencesFromWired,
  characterVideoUrls,
  uiResolutionFill,
  videoCharacterRefCap,
  videoCharacterClipsBilledAsReferenceVideo,
  videoCharacterVideoCap,
} from "@nodaro/shared/video"
import { wiredCharacterVideoUrls } from "@nodaro/shared/entities"
import { hasFeature } from "@nodaro/shared/model-catalog"
import { bypassTeleports, EXTEND_VIDEO_DEFAULT_PROVIDER, isRoutableVideoModel, outputMedium, routedRunBillsReferenceVideoSeconds, routeTakesReferenceTaskType, seedanceTaskTypeAsRun, videoEditRunSize, wiredReferenceVideoSec, withSettingsWired } from "@nodaro/render-rules"
import { computeNodePrompt } from "@nodaro/prompts/prompt-fields"
import { editVideoProSpan } from "@/lib/edit-video-pro-span"
import { buildNodeRefMap } from "@/lib/node-refs"
import { expandWiredCharacterRefsForVideo } from "@/lib/video-prompt-assembly"
import { framesOfRun, getListFanOutForNode, referencePicturesOfRun, resolveNodeInputs, type FrontendResolvedInputs } from "@/components/editor/workflow-editor/node-input-resolver"
import { pricedGraph } from "@/lib/priced-graph"
import { itemsOnWireOf, runCounter } from "@/lib/run-counts"
import { NO_RERUNS, runPricedOf } from "@/lib/run-engine"
import { seedanceRefQuoteKey } from "@/lib/seedance-ref-quote-key"
import { routeTaskTypeSwitchesNow } from "@/lib/surface-availability"
import { sendsReferenceVideo } from "@/lib/audio-reference-handles"
import { picturesSentAtMost, picturesToCome, withPicturesToCome } from "@/lib/video-pictures-sent"
import { videoSelectionSent } from "@/lib/video-selection-sent"
import { videoSoundAsked } from "@/lib/video-sound"

export { SEEDANCE_REF_QUOTE_PREFIX, seedanceRefQuoteKey, isSeedanceRefQuoteKey, parseSeedanceRefQuoteKey } from "@/lib/seedance-ref-quote-key"

const VIDEO_GENERATION_TYPES = new Set(["generate-video", "image-to-video", "text-to-video"])
/** The other nodes the server may price by the clip or the sound their run sends. */
const QUOTED_BY_ONE_FILE: ReadonlySet<string> = new Set(["video-to-video", "edit-video-pro", "lip-sync", "extend-video"])

/**
 * The prompt a run quote is asked with. A video run's price never follows its
 * prompt's words (the route bills seconds; the default rows are per model,
 * length and size), but its run route refuses a body without one, so the quote
 * sends this stand-in: the price shows while the prompt is empty, and typing
 * it asks nothing new. A prompt the run itself refuses (empty, too long) is
 * the run's to refuse.
 */
export const QUOTE_PROMPT_STAND_IN = "A video."

/**
 * Whether a Run of `provider` with NO reference clip still asks the server for
 * the run's own price (`/v1/quote`): the Seedance 2 family, and every model an
 * admin may route (the shared list, MAGI-2 too). The listed row cannot stand in
 * for it there: a listing names the model-level route only, while a run is held
 * at its own service's route (an admin may route the model for one service and
 * not another) and that route's own factor.
 */
function asksServerWithoutClips(provider: string | undefined): boolean {
  return isSeedance2Provider(provider) || isRoutableVideoModel(provider)
}

/**
 * The Video to Video edit lane's model (a node that stores none runs the
 * default) when the route takes no edit of it (`routeTakesReferenceTaskType`:
 * HappyWan, HappyWan Prime), so its edit runs on the default provider whatever
 * the routing says (decided 2026-12-10); undefined for any other model, and for
 * one whose edit this environment switched onto the route (the availability
 * answer's `models.routeTaskTypes`, `routeTaskTypeSwitchesNow`).
 */
function editOnDefaultProvider(stored: unknown): string | undefined {
  const provider = videoToVideoProviderOf(stored)
  return isSeedanceVideoEditProvider(provider) && isRoutableVideoModel(provider) && !routeTakesReferenceTaskType(provider, SEEDANCE_VIDEO_EDIT_TASK_TYPE, routeTaskTypeSwitchesNow())
    ? provider
    : undefined
}

/**
 * The resolution a generation's Run sends: its own, else the one an untouched node
 * shows (`uiResolutionFill`). Named in the quote too, because a request that
 * names none is priced at what the model renders by default, which can be
 * dearer (Seedance 2: 720p, where the node shows and sends 480p).
 */
function sentResolution(provider: string, stored: unknown): { resolution?: string } {
  const resolution = (stored as string | undefined) ?? uiResolutionFill(provider)
  return resolution !== undefined ? { resolution } : {}
}

/**
 * What the wires bring the run that is priced: the one the node stands for in a
 * priced view (`runPricedOf`), else the first that its lists make, and without a
 * list the one there is.
 */
function inputsOfRun(node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[]): FrontendResolvedInputs {
  const lists = getListFanOutForNode(node, nodes, edges)
  const priced = runPricedOf(node)
  const row = priced ? priced.row : lists?.rowIndices[0]
  return resolveNodeInputs(node, nodes, edges, row, row === undefined ? undefined : lists?.wireIds)
}

/** The nodes that pass on what others made, and make nothing of their own. */
const HANDS_ON = new Set(["group", "collect", "list", "filter-list", "sort-list", "merge-lists", "deduplicate", "selector"])

/** Whether a wire's node hands on what a run of `rerunIds` makes anew: its own, or that of a node it passes on. */
function bringsNew(wire: WorkflowEdge, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], rerunIds: ReadonlySet<string>): boolean {
  if (rerunIds.size === 0) return false
  const met = new Set([wire.source])
  // A Set hands out what is added to it while it is walked.
  for (const id of met) {
    if (rerunIds.has(id)) return true
    const type = nodes.find((n) => n.id === id)?.type
    if (!HANDS_ON.has(type ?? "")) continue
    for (const edge of edges) if (edge.target === id) met.add(edge.source)
    if (type === "group") for (const one of nodes) if (one.parentId === id) met.add(one.id)
  }
  return false
}

/** The most runs whose clips are told apart: more than a node has groups. */
const CLIPS_TOLD_APART = 64
/** The runs whose clips are priced one by one: as many as a node has groups (`groupsOf`, `@nodaro/render-rules`). */
const CLIPS_PRICED_APART = 32

/**
 * Whether the runs that a priced view stands for get a clip or a sound off this
 * wire that no price has seen: the server alone knows how long one is, so the
 * clips of a list behind the last run told apart may be longer than all before.
 */
function unseenOnWire(node: WorkflowNode, nodes: ReadonlyArray<WorkflowNode>, rawEdges: ReadonlyArray<WorkflowEdge>, rerunIds: ReadonlySet<string>): (wire: WorkflowEdge) => boolean {
  if (!runPricedOf(node)?.isRest) return () => false
  const { runsOnWire } = runCounter(nodes, rawEdges, rerunIds)
  return (wire) => runsOnWire(rawEdges.find((e) => e.id === wire.id) ?? wire) > CLIPS_PRICED_APART
}

/**
 * What tells the runs of a node apart that the server prices one by one: the clip
 * each sends, on a model charged by its sound that sound, and on MiniMax H3 how
 * many pictures. Undefined where no list brings any of these: one quote is then
 * the price of every run. `runsOnWire`: how often the list on a wire runs the node.
 */
export function runsQuotedApart(
  storedNode: WorkflowNode,
  nodes: ReadonlyArray<WorkflowNode>,
  rawEdges: ReadonlyArray<WorkflowEdge>,
  rerunIds: ReadonlySet<string>,
  runsOnWire: (wire: WorkflowEdge) => number,
): ((row: number | undefined) => string) | undefined {
  const isGeneration = VIDEO_GENERATION_TYPES.has(storedNode.type ?? "")
  if (!isGeneration && !QUOTED_BY_ONE_FILE.has(storedNode.type ?? "")) return undefined
  const into = rawEdges.filter((e) => e.target === storedNode.id && runsOnWire(e) > 1)
  if (into.length === 0) return undefined
  const graphNodes = nodes as WorkflowNode[]
  const edges = bypassTeleports(graphNodes, rawEdges as WorkflowEdge[])
  const node = withSettingsWired(storedNode, graphNodes, edges) as WorkflowNode
  const data = node.data as Record<string, unknown>
  const provider = isGeneration ? applyDefaultVideoSelection({ provider: data.provider as string | undefined }).provider : undefined
  const isAudio = (e: WorkflowEdge) => referenceModalityForHandle(e.targetHandle) === "audio"
  const byAudio = storedNode.type === "lip-sync" || audioSoundtrackActive({
    provider,
    audioSoundtrack: typeof data.audioSoundtrack === "boolean" ? data.audioSoundtrack : undefined,
    audioRefCount: edges.filter((e) => e.target === node.id && isAudio(e)).length,
  })
  const byPictures = isMinimaxH3Provider(provider)
  const isRead = (e: WorkflowEdge) => !isGeneration || byPictures || (isAudio(e) ? byAudio : referenceModalityForHandle(e.targetHandle) === "video")
  if (!into.some(isRead) || seedanceRefQuoteKeyFor(storedNode, nodes, rawEdges, rerunIds) === undefined) return undefined

  const lists = getListFanOutForNode(node, graphNodes, edges)
  // A clip that the run makes anew is known to none of its runs.
  const readable = edges.filter((e) => e.target !== node.id || !bringsNew(e, graphNodes, edges, rerunIds))
  const told = new Set<string>()
  return (row) => {
    // The groups are full long before. The runs left over are asked as runs with a clip not known (`unseenOnWire`).
    if (told.size >= CLIPS_TOLD_APART) return ""
    const inputs = resolveNodeInputs(node, graphNodes, readable, row, row === undefined ? undefined : lists?.wireIds)
    const sends = JSON.stringify([
      isGeneration ? inputs.referenceVideoUrls : inputs.videoUrl,
      byAudio && (isGeneration ? inputs.referenceAudioUrls?.[0] : inputs.audioUrl),
      byPictures && [framesOfRun(node, inputs, provider).startFrameUrl !== undefined, referencePicturesOfRun(node, inputs, provider)?.length],
    ])
    told.add(sends)
    return sends
  }
}

/**
 * The quote request for `storedNode`, or undefined when its price does not
 * follow reference clips (not a Seedance 2 model, no reference video wired).
 * `rerunIds`: the nodes a run re-executes — a clip whose source re-runs is not
 * the clip the run will send, so it counts as unknown.
 */
export function seedanceRefQuoteRequest(
  storedNode: WorkflowNode,
  nodes: ReadonlyArray<WorkflowNode>,
  rawEdges: ReadonlyArray<WorkflowEdge>,
  rerunIds: ReadonlySet<string> = NO_RERUNS,
  forRun = false,
): SeedanceRefEstimateRequest | undefined {
  const type = storedNode.type ?? ""
  const isGeneration = VIDEO_GENERATION_TYPES.has(type)
  if (!isGeneration && type !== "video-to-video") return undefined
  const edges = bypassTeleports(nodes as WorkflowNode[], rawEdges as WorkflowEdge[]) as WorkflowEdge[]
  const node = withSettingsWired(storedNode, nodes as WorkflowNode[], edges) as WorkflowNode
  const data = node.data as Record<string, unknown>

  // The clip wires the run reads: a reference-video handle on a generation
  // node; the source `video` handle on Video to Video.
  const clipEdges = edges.filter((e) => e.target === node.id && (
    isGeneration ? referenceModalityForHandle(e.targetHandle) === "video" : e.targetHandle === "video"
  ))
  // Kling 4.0 audio soundtrack: the first audio clip goes as one more reference
  // video (@nodaro/shared `audioSoundtrackActive`), so it moves the price too.
  const audioEdges = isGeneration ? edges.filter((e) => e.target === node.id && referenceModalityForHandle(e.targetHandle) === "audio") : []
  const soundtrackProvider = isGeneration
    ? applyDefaultVideoSelection({ provider: data.provider as string | undefined, duration: data.duration as number | string | undefined }).provider
    : undefined
  const soundtrack = audioSoundtrackActive({
    provider: soundtrackProvider,
    audioSoundtrack: typeof data.audioSoundtrack === "boolean" ? data.audioSoundtrack : undefined,
    audioRefCount: audioEdges.length,
  })
  // Video subjects: a wired Character's own clip rides as one more reference
  // video (the route seats it, `seatCharacterVideos`). It moves the price as a
  // wired clip does only on a model that bills it as reference video
  // (`videoCharactersBillAsReferenceVideo`, set on no model today).
  // Only Generate Video carries video subjects (the older video nodes never do).
  const runSubjectClips = type === "generate-video" && soundtrackProvider ? characterSubjectClips(node.id, nodes, edges, soundtrackProvider) : []
  // On Kling 4.0 and Flash a video subject is priced like an image subject
  // (decided 2026-11-14): it moves no price, even when the same clip is also
  // wired as a reference video (the run sends it as the character only).
  const subjectsPriced = !!soundtrackProvider && videoCharacterClipsBilledAsReferenceVideo(soundtrackProvider)
  const subjectClips = subjectsPriced ? runSubjectClips : []
  // A Video to Video edit the route never takes (HappyWan) with no clip wired yet: its Run is asked as
  // the default provider's edit of one clip not known yet — the range from the shortest clip the model
  // takes to its worst case — never left to the model's listing, a 45 s generation on the route, which
  // can be below what the edit of a long clip holds (decided 2026-12-10). Seedance asks nothing until a
  // clip is wired, as before.
  const editOnDefault = !isGeneration && forRun && clipEdges.length === 0 ? editOnDefaultProvider(data.provider) : undefined
  if (editOnDefault) {
    return {
      provider: editOnDefault,
      resolution: videoEditRunSize(editOnDefault, data),
      duration: VIDEO_DURATION_AUTO,
      ...(data.draft === true ? { draft: true } : {}),
      referenceTaskType: SEEDANCE_VIDEO_EDIT_TASK_TYPE,
      referenceVideoUrls: [],
      unknownReferenceVideos: 1,
    }
  }
  if (clipEdges.length === 0 && !soundtrack && subjectClips.length === 0 && !(forRun && asksServerWithoutClips(soundtrackProvider))) return undefined

  // A Video to Video node that stores no model runs the default (Seedance 2.5 edit).
  const provider = soundtrackProvider ?? videoToVideoProviderOf(data.provider)
  if (!isGeneration && !isSeedanceVideoEditProvider(provider)) return undefined
  // Whether the price follows the clips: on the default route, or on the
  // alternate route (`routedRunBillsReferenceVideoSeconds`, the shared list).
  const billsClips = billsReferenceVideoSeconds(provider) || routedRunBillsReferenceVideoSeconds(provider)
  if (!billsClips && !(forRun && isRoutableVideoModel(provider))) return undefined

  // Resolve only the wires whose clip is already what the run will send.
  const isUnseen = unseenOnWire(storedNode, nodes, rawEdges, rerunIds)
  const isNew = (e: WorkflowEdge) => isUnseen(e) || bringsNew(e, nodes as WorkflowNode[], edges, rerunIds)
  const stale = new Set(clipEdges.filter(isNew).map((e) => e.id))
  const readable = edges.filter((e) => !stale.has(e.id))
  const onlyWire = (wire: WorkflowEdge) => edges.filter((e) => e.target !== node.id || e.id === wire.id)
  const isBare = (wire: WorkflowEdge) => {
    const { startFrameUrl, endFrameUrl, imageUrl, referenceImageUrls } = inputsOfRun(node, nodes as WorkflowNode[], onlyWire(wire))
    return !startFrameUrl && !endFrameUrl && !imageUrl && !referenceImageUrls?.length
  }
  const found = withPicturesToCome(node.id, nodes, readable, rerunIds, isBare) as { nodes: WorkflowNode[]; edges: WorkflowEdge[] }
  const inputs = inputsOfRun(node, found.nodes, found.edges)
  const imageMode = type === "image-to-video" || (type === "generate-video" && Boolean(inputs.startFrameUrl || inputs.imageUrl || inputs.endFrameUrl))
  const frames = framesOfRun(node, inputs, provider)
  // The size and length of the clip the Run makes of what the node stores.
  const resolution = isGeneration ? sentResolution(provider, data.resolution).resolution : videoEditRunSize(provider, data)
  const duration = isGeneration ? videoSelectionSent(imageMode ? "image-to-video" : "text-to-video", data).duration : VIDEO_DURATION_AUTO
  // Seedance 2.5's reference task type: the server resolves it by the run's
  // own rule (it measures the clips, an unknown one at the worst case), so the
  // request carries only the node's value — and only one the model takes.
  // Video to Video's edit lane has no type of its own to send: its run always
  // declares `edit` (`seedanceEditRunBody`), so a run's estimate requests
  // `edit` too (below). The declaration moves the price on HappyWan (an edit
  // is held at the source + 1 s; undeclared, Auto is held at the model's
  // longest), not on Seedance, which prices an Auto run on an edit-length clip
  // as an edit either way (decided 2026-12-09).
  const taskType = isGeneration ? listedSeedanceTaskType(provider, data.referenceTaskType) : undefined
  // A routable model's Run is priced by the server whatever its clips (only it knows the route),
  // except a request whose task type its route does not take (HappyWan's edit, which the edit lane
  // always declares): that one runs on the default provider whatever the routing says, so it is
  // priced at its own price, never quoted on the route (decided 2026-12-10). A generation node's type
  // is read as its run resolves it on the wired clips (`seedanceTaskTypeAsRun`): an Edit with no clip
  // to edit declares nothing, and that run is the route's like any generation. An edit this
  // environment switched onto the route (`routeTaskTypeSwitchesNow`) is asked of the server like one.
  const runTaskType = isGeneration
    ? seedanceTaskTypeAsRun({ provider, duration, data, referenceVideoSec: wiredReferenceVideoSec(node.id, nodes, rawEdges, rerunIds) }).taskType
    : SEEDANCE_VIDEO_EDIT_TASK_TYPE
  const routable = isRoutableVideoModel(provider) && routeTakesReferenceTaskType(provider, runTaskType, routeTaskTypeSwitchesNow())
  if (!billsClips && !(forRun && routable)) return undefined

  const wiredUrls = isGeneration
    ? (inputs.referenceVideoUrls ?? []).filter((u): u is string => typeof u === "string" && u.length > 0)
    : inputs.videoUrl ? [inputs.videoUrl] : []
  // A clip not produced yet moves the price only where the price follows the clips.
  const itemsOnWire = itemsOnWireOf(nodes, rawEdges, rerunIds)
  const bringsNone = (wire: WorkflowEdge) => {
    if (stale.has(wire.id)) return true
    const alone = inputsOfRun(node, nodes as WorkflowNode[], onlyWire(wire))
    return !(isGeneration ? alone.referenceVideoUrls?.some(Boolean) : alone.videoUrl)
  }
  const drawn = (wire: WorkflowEdge) => rawEdges.find((e) => e.id === wire.id) ?? wire
  const unknown = !billsClips ? 0 : clipEdges.filter(bringsNone).reduce((sum, wire) => sum + Math.max(1, itemsOnWire(drawn(wire))), 0)
  const pricedWiredUrls = subjectsPriced ? wiredUrls : wiredUrls.filter((u) => !runSubjectClips.includes(u))
  const urls = [...pricedWiredUrls, ...subjectClips.filter((c) => !pricedWiredUrls.includes(c))]
  if (urls.length === 0 && unknown === 0 && !soundtrack && !(forRun && asksServerWithoutClips(provider))) return undefined
  const soundtrackAudioUrl = soundtrack && !audioEdges.some(isNew)
    ? (inputs.referenceAudioUrls ?? []).find((u): u is string => typeof u === "string" && u.length > 0)
    : undefined

  // HDR (its add-on is held beside the clip) and the sound, as the Run sends them: `kling3Sound` is the older name of its `sound`.
  const dynamicRange = isGeneration && videoRunsHdr(provider, data.dynamicRange) ? "hdr" as const : undefined
  const sound = data.sound ?? (isGeneration ? data.kling3Sound : undefined)
  // The one switch the prompt-free estimate reads: the sound the run asks its model for. An edit sends its `generateAudio` alone.
  const soundAsked = videoSoundAsked(provider, isGeneration ? data : { generateAudio: data.generateAudio })
  const settings: Record<string, unknown> = { ...data, dynamicRange, sound }
  let runQuote: SeedanceRefEstimateRequest["runQuote"]
  if (forRun && routable && unknown === 0) {
    const runType = !isGeneration ? "video-to-video" : imageMode ? "generate-video" : "text-to-video"
    const isPricedByPictures = isMinimaxH3Provider(provider)
    // A wire that hands on several pictures (a Group, a Bundle) may have some of them now and get the others in the run.
    const handsOnPictures = (e: WorkflowEdge) => {
      const source = found.nodes.find(({ id }) => id === e.source)
      return !!source && (HANDS_ON.has(source.type ?? "") || outputMedium(source, e.sourceHandle) === "image")
    }
    const missing = !isPricedByPictures ? [] : found.edges
      .filter((e) => e.target === node.id && referenceModalityForHandle(e.targetHandle) === "image" && handsOnPictures(e) && bringsNew(drawn(e), nodes, edges, rerunIds))
      .flatMap((e) => {
        const alone = inputsOfRun(node, found.nodes, found.edges.filter((one) => one.target !== node.id || one.id === e.id))
        return picturesToCome(e, Math.max(0, itemsOnWire(drawn(e)) - (referencePicturesOfRun(node, alone, provider)?.length ?? 0)))
      })
    const wired = {
      startFrame: imageMode ? frames.startFrameUrl : undefined,
      references: missing.length > 0 ? [...(referencePicturesOfRun(node, inputs, provider) ?? []), ...missing] : referencePicturesOfRun(node, inputs, provider),
    }
    const pictures = isPricedByPictures ? picturesSentAtMost(storedNode, pricedGraph(nodes, rawEdges), wired, false) : wired
    const params: Record<string, unknown> = {
      provider, prompt: QUOTE_PROMPT_STAND_IN,
      ...(resolution ? { resolution } : {}), ...(isGeneration && duration !== undefined ? { duration } : {}),
      ...(pictures.startFrame ? { imageUrl: pictures.startFrame } : {}), ...(imageMode && frames.endFrameUrl ? { endFrameUrl: frames.endFrameUrl } : {}),
      ...(isGeneration ? { referenceVideoUrls: urls } : { videoUrl: urls[0] }),
      // As many as the model takes: more change no price, and a list past the request's own limit is refused one.
      referenceImageUrls: pictures.references?.slice(0, VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images), referenceAudioUrls: inputs.referenceAudioUrls,
    }
    for (const field of ["aspectRatio", "generateAudio", "sound", "dynamicRange", "seed", "draft", "nsfwChecker", "webSearch", "outputFormat", "dialogue", "characterVoices", "dialogueProvider"]) {
      if (settings[field] !== undefined) params[field] = settings[field]
    }
    if (taskType) params.referenceTaskType = taskType
    runQuote = { type: runType, params }
  }

  return {
    provider,
    ...(resolution !== undefined ? { resolution } : {}),
    ...(duration !== undefined ? { duration } : {}),
    ...(data.draft === true ? { draft: true } : {}),
    // Video to Video's edit lane requests `edit` (beside a run quote too: its prompt-free fallback is the edit).
    ...(taskType ? { referenceTaskType: taskType } : forRun && !isGeneration ? { referenceTaskType: "edit" as const } : {}),
    referenceVideoUrls: urls,
    ...(runQuote ? { runQuote } : {}),
    // The routed request's service and levers: what the prompt-free reference-video
    // estimate of this request reads (asked when the run quote fails for a moment).
    ...(forRun && routable ? {
      routeService: imageMode && Array.isArray(data.dialogue) && data.dialogue.length > 0 && data.characterVoices ? "voiced-video" as const : imageMode ? "image-to-video" as const : "text-to-video" as const,
      ...(typeof data.seed === "number" ? { seed: data.seed } : {}),
      ...(data.webSearch === true || data.nsfwChecker === true ? { unsupportedSettings: true } : {}),
      ...(soundAsked === undefined ? {} : { generateAudio: soundAsked }),
    } : {}),
    ...(unknown > 0 ? { unknownReferenceVideos: unknown } : {}),
    ...(soundtrack ? (soundtrackAudioUrl ? { soundtrackAudioUrl } : { unknownSoundtrack: true }) : {}),
    // Gemini Omni Video and Flash 1.2 bill the stretch of the clip the node's trim keeps.
    ...(geminiOmniBillsSourceClip(provider) && typeof data.videoTrimStart === "number" ? { videoTrimStart: data.videoTrimStart } : {}),
    ...(geminiOmniBillsSourceClip(provider) && typeof data.videoTrimEnd === "number" ? { videoTrimEnd: data.videoTrimEnd } : {}),
    ...(dynamicRange ? { dynamicRange } : {}),
  }
}

/**
 * The clips the Run's wired characters carry as video subjects on `provider`
 * (empty on a model that takes none) — read through the same grouping the Run
 * sends (`characterReferencesFromWired`, capped at the model's characters).
 */
function characterSubjectClips(
  consumerNodeId: string,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
  provider: string,
): string[] {
  if (videoCharacterVideoCap(provider) === 0 || !hasFeature(provider, "character-subjects")) return []
  const clips = wiredCharacterVideoUrls(consumerNodeId, nodes, edges)
  if (clips.size === 0) return []
  return characterVideoUrls(
    characterReferencesFromWired(expandWiredCharacterRefsForVideo(consumerNodeId, nodes, edges), clips).slice(0, videoCharacterRefCap(provider)),
  )
}

/**
 * Whether a video generation node's run is priced as a reference-video run:
 * {@link sendsReferenceVideo} (a wired reference video, or a Kling 4.0
 * soundtrack), less the wires that are only a character's video subject. On a
 * Generate Video model that prices a video subject like an image subject
 * (Kling 4.0 and Flash, decided 2026-11-14), a wired clip that is also one of
 * the run's character clips goes to the model as the character only, so it
 * moves no price — the server's estimate (`videoRefWired`) and the run
 * (`pricedReferenceVideoUrls`) leave it out the same way. A wire whose clip is
 * not known yet (no URL, or its source re-runs) still counts: the estimate may
 * over-quote, never under-quote.
 */
export function sendsPricedReferenceVideo(
  node: WorkflowNode,
  nodes: ReadonlyArray<WorkflowNode>,
  rawEdges: ReadonlyArray<WorkflowEdge>,
  provider: string | undefined,
  audioSoundtrack: boolean | undefined,
  rerunIds: ReadonlySet<string> = NO_RERUNS,
): boolean {
  if (!sendsReferenceVideo(node.id, provider, audioSoundtrack, rawEdges)) return false
  // Cheap exits first: this runs in the node's store selector.
  if (node.type !== "generate-video" || !provider || videoCharacterVideoCap(provider) === 0 || videoCharacterClipsBilledAsReferenceVideo(provider)) return true
  // The wires the run reads, as the quote request reads them.
  const edges = bypassTeleports(nodes as WorkflowNode[], rawEdges as WorkflowEdge[]) as WorkflowEdge[]
  const into = (modality: "video" | "audio") => edges.filter((e) => e.target === node.id && referenceModalityForHandle(e.targetHandle) === modality)
  const clipEdges = into("video")
  if (clipEdges.length === 0 || audioSoundtrackActive({ provider, audioSoundtrack, audioRefCount: into("audio").length })) return true
  const subjectClips = characterSubjectClips(node.id, nodes, edges, provider)
  if (subjectClips.length === 0) return true
  if (clipEdges.some((e) => bringsNew(e, nodes as WorkflowNode[], edges, rerunIds))) return true
  const inputs = resolveNodeInputs(node, nodes as WorkflowNode[], edges)
  const wiredUrls = (inputs.referenceVideoUrls ?? []).filter((u): u is string => typeof u === "string" && u.length > 0)
  if (wiredUrls.length < clipEdges.length) return true
  return wiredUrls.some((u) => !subjectClips.includes(u))
}

/** Whether an Extend Video provider is charged for the seconds of the source it sends (its sent-second weight is above 0). */
function chargesSecondsSent(provider: string): boolean {
  return isSeedanceExtendPricedBySecondsSent(provider) && seedanceExtendSentSecondWeight(provider) > 0
}

/**
 * The wires of a node that is priced by its one file, less those whose file no
 * price has seen (`unseenOnWire`). The server gives no price without the file, so
 * the node then shows none, rather than that of another file.
 */
function seenWires(node: WorkflowNode, nodes: ReadonlyArray<WorkflowNode>, rawEdges: ReadonlyArray<WorkflowEdge>, edges: WorkflowEdge[], rerunIds: ReadonlySet<string>): WorkflowEdge[] {
  const isUnseen = unseenOnWire(node, nodes, rawEdges, rerunIds)
  const file = node.type === "lip-sync" ? "audioUrl" : "videoUrl"
  const unseen = new Set(edges.filter((e) => e.target === node.id && isUnseen(e)
    && inputsOfRun(node, nodes as WorkflowNode[], edges.filter((one) => one.target !== node.id || one.id === e.id))[file]).map((e) => e.id))
  return unseen.size === 0 ? edges : edges.filter((e) => !unseen.has(e.id))
}

/** The node's quote key, or undefined when its price does not follow reference clips. */
export function seedanceRefQuoteKeyFor(
  node: WorkflowNode,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
  rerunIds: ReadonlySet<string> = NO_RERUNS,
): string | undefined {
  if (node.type === "edit-video-pro") {
    const data = node.data as Record<string, unknown>
    const provider = typeof data.provider === "string" ? data.provider : "seedance-2"
    const graphEdges = bypassTeleports(nodes as WorkflowNode[], edges as WorkflowEdge[]) as WorkflowEdge[]
    const inputs = inputsOfRun(node, nodes as WorkflowNode[], seenWires(node, nodes, edges, graphEdges, rerunIds))
    const prompt = computeNodePrompt("edit-video-pro", data, { refMap: buildNodeRefMap(node.id, nodes, graphEdges), wired: inputs.prompt, appendWired: true })
    const params = { provider, prompt: prompt || inputs.prompt, videoUrl: inputs.videoUrl, ...editVideoProSpan(data), referenceImageUrls: inputs.referenceImageUrls, generateAudio: data.generateAudio }
    return seedanceRefQuoteKey({ provider, referenceVideoUrls: [], runQuote: { type: "edit-video-pro", params } })
  }
  if (node.type === "lip-sync" || node.type === "extend-video") {
    const effective = withSettingsWired(node, nodes as WorkflowNode[], edges as WorkflowEdge[]) as WorkflowNode
    const data = effective.data as Record<string, unknown>
    // An Extend Video naming no model runs the node's default.
    const provider = data.provider ?? (node.type === "extend-video" ? EXTEND_VIDEO_DEFAULT_PROVIDER : undefined)
    // Every extend whose seconds sent are charged (`seedanceExtendSentSecondWeight`
    // above 0: HappyWan's two and, since 2026-12-20, Muse Video 2.0's) waits on
    // the source's length like Seedance's; a weight of 0 would price without it.
    if (typeof provider !== "string" || !(node.type === "lip-sync" ? isSeedance2Provider(provider) : isSeedanceExtendProvider(provider) || chargesSecondsSent(provider))) return undefined
    const inputs = inputsOfRun(effective, nodes as WorkflowNode[], seenWires(node, nodes, edges, bypassTeleports(nodes as WorkflowNode[], edges as WorkflowEdge[]) as WorkflowEdge[], rerunIds))
    const params: Record<string, unknown> = {
      provider, prompt: QUOTE_PROMPT_STAND_IN, resolution: data.resolution,
      ...(node.type === "lip-sync" ? { imageUrl: inputs.imageUrl, audioUrl: inputs.audioUrl, seed: data.seed }
        : { videoUrl: inputs.videoUrl, duration: data.duration, referenceImageUrls: inputs.referenceImageUrls }),
    }
    return seedanceRefQuoteKey({ provider, referenceVideoUrls: [], runQuote: { type: node.type, params } })
  }
  const request = seedanceRefQuoteRequest(node, nodes, edges, rerunIds, true)
  return request ? seedanceRefQuoteKey(request) : undefined
}
