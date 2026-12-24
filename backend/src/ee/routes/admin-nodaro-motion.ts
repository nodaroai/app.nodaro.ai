/**
 * Video Remake's admin settings (Cloud: registered under `hasAdmin() &&
 * hasCredits()`, beside the trends admin). Admin-only.
 *
 *   GET /v1/admin/video-remake/masking   the face masking per engine (null = never saved)
 *   PUT /v1/admin/video-remake/masking   save it (the whole setting), audit-logged
 *   GET/PUT /v1/admin/video-remake/prompt-parts, POST …/prompt-parts/preview
 *                                         the direct runs' prompt part overrides (admin-nodaro-motion-prompt-parts.ts)
 *   GET/PUT /v1/admin/video-remake/motion
 *                                         the Motion style's masking and prompt style per engine (admin-nodaro-motion-motion.ts)
 *   GET/PUT /v1/admin/video-remake/pulse-audio
 *                                         the direct Pulse runs' audio (admin-nodaro-motion-pulse-audio.ts)
 *   GET/PUT /v1/admin/video-remake/pulse-reference-audio
 *                                         the direct Pulse runs' reference audio, "audio in" (admin-nodaro-motion-pulse-reference-audio.ts)
 *   GET/PUT /v1/admin/video-remake/prism-reference-audio
 *                                         the direct Prism runs' reference audio (admin-nodaro-motion-prism-reference-audio.ts)
 *   GET/PUT /v1/admin/video-remake/steps, GET …/steps/defaults, POST …/steps/check
 *                                         the direct runs' preparation steps per engine (admin-nodaro-motion-steps.ts)
 *   GET/PUT /v1/admin/video-remake/style
 *                                         who chooses a direct run's style per engine: people, or Precise in Video Remake / always Flex (admin-nodaro-motion-style.ts)
 *   GET/PUT /v1/admin/video-remake/style-only
 *                                         what a direct style-only run does per engine: its path and engine prompt (admin-nodaro-motion-style-only.ts)
 *   GET/PUT /v1/admin/video-remake/precise-art-style
 *                                         how a direct Precise run with an art style opens its prompt per engine: "restyle" or "edit" (admin-nodaro-motion-precise-art-style.ts)
 *   GET/PUT /v1/admin/video-remake/no-person
 *                                         whether a direct Precise run with no pictured person sends its source clip, per engine (admin-nodaro-motion-no-person.ts)
 *   GET/PUT /v1/admin/video-remake/precise-style-route
 *                                         whether a direct Prism Precise run with an art style runs as Flex, and the accounts that skip it (admin-nodaro-motion-precise-style-route.ts)
 *   GET/PUT /v1/admin/video-remake/precise-upscale
 *                                         per output resolution, the Topaz target of a direct Prism Precise run's take (admin-nodaro-motion-precise-upscale.ts)
 *   GET/PUT /v1/admin/video-remake/advanced
 *                                         whether a Video Remake page shows its Advanced options, one switch for the page (admin-nodaro-motion-advanced.ts)
 *   GET/PUT /v1/admin/video-remake/custom-style, GET …/custom-style/defaults, POST …/custom-style/check
 *                                         whether a run may take the style in the person's own words, and the instructions and model of its two LLM steps (admin-nodaro-motion-custom-style.ts)
 *   GET/PUT /v1/admin/video-remake/plan-roles, GET …/plan-roles/defaults, POST …/plan-roles/check
 *                                         whether roles can be planned from a person's prompt and loose images, and the instructions and model of its planning step (admin-nodaro-motion-plan-roles.ts)
 *   GET/PUT /v1/admin/video-remake/previz  whether a run may state that its clip is a 3D previz, rendered into its look instead of edited (admin-nodaro-motion-previz.ts)
 *   GET/PUT /v1/admin/video-remake/shot-lock
 *                                         per engine, whether a direct run's prompt carries the line that keeps the shot order and adds no shot (admin-nodaro-motion-shot-lock.ts)
 *   GET/PUT /v1/admin/video-remake/shot-list-fps
 *                                         how many frames a second the model that writes a run's shot list is shown of the clip (admin-nodaro-motion-shot-list-fps.ts)
 *   GET/PUT /v1/admin/video-remake/flash-offer
 *                                         per engine, Offer Flash: whether every user may pick the engine's Flash choice (Nodaro Prism Flash, Nodaro Pulse Flash); a section of the stored settings sets (admin-nodaro-motion-flash-offer.ts)
 *   GET/PUT /v1/admin/video-remake/face-grow
 *                                         per engine, how far a direct Precise run's face mask is widened onto the face's own skin (admin-nodaro-motion-face-grow.ts)
 *   GET/POST /v1/admin/video-remake/settings-sets, PUT/DELETE …/settings-sets/:id, POST …/settings-sets/check, …/export, …/:id/live
 *                                         named copies of every setting above, kept to load as a draft (admin-nodaro-motion-settings-sets.ts)
 *
 * The setting (`nodaro_motion_masking`, lib/nodaro-motion-masking.ts) is how
 * the Cast Swap engine masks faces on every DIRECT run of each engine —
 * people running Video Remake never set it, and a trend run keeps its own
 * trend's setting. Until an admin saves it, no engine masks.
 *
 * A save whose entry hides whole people (faces hidden, target "body") is 409
 * `engine_unsupported` while any environment's engine cannot do it
 * (`nodaro-motion-hide-body.ts`: the row is shared by every environment);
 * so is one whose entry draws the face mesh (`faceMesh: true`) while any
 * environment's engine cannot draw it (`nodaro-motion-face-mesh.ts`), and
 * one whose entry names a depth colormap (`depthColormap`) while any
 * environment's engine cannot draw that map (`nodaro-motion-depth-colormap.ts`);
 * so is one whose entry names a depth model size (`depthModelSize`) while any
 * environment's engine cannot draw with it (`nodaro-motion-depth-model-size.ts`),
 * one whose face mesh draws only some of its parts (`faceMeshParts`) while any
 * environment's engine does not list them, one whose depth fill is blurred
 * (`depthBlur` above 0) while any environment's engine cannot blur it
 * (`nodaro-motion-depth-blur.ts`), one whose fill is `"none"` (the faces
 * as filmed, only the face mesh drawn) while any environment's engine cannot
 * draw it (`nodaro-motion-fill-none.ts`), and one whose fill is `"solid"` (flat
 * grey) or whose blur is heavier than an environment's engine takes
 * (`nodaro-motion-fill-solid.ts`). One that carries the fill `"solid"` or a
 * blur above 5 % at all is 422 `platform_unsupported` while any environment's
 * PLATFORM does not claim it takes them (an older app's strict schema drops
 * the whole entry). One whose entry names a mask step's model other than the
 * default (`maskModel`, in any mode) is 409 `engine_unsupported` while any
 * environment's engine does not list it, and 422 `platform_unsupported` while
 * any environment's platform does not claim it takes the key (an older app
 * reads past it, so its runs would quietly mask with the default model;
 * `nodaro-motion-mask-model.ts`). The default model is saved as no key. One
 * whose entry carries the conditional mode (`maskModelAutoMinRoles`, in any
 * mode) is held the same way: 409 while any environment's engine does not
 * resolve it (`castSwap.maskModelAuto`), 422 while any environment's platform
 * does not claim it takes the key (`preciseMaskModelAuto`).
 *
 * Each save writes an `admin_actions` row (`update_nodaro_motion_masking`)
 * with the setting before and after.
 */
import type { FastifyInstance, FastifyReply } from "fastify"
import { z } from "zod"
import {
  CAST_SWAP_ENGINE_OF_NODARO_MOTION,
  NODARO_MOTION_ENGINES,
  NODARO_MOTION_ENGINE_NAMES,
  type NodaroMotionEngine,
} from "@nodaro/shared/models"
import { formatZodError } from "../../lib/zod-error.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { nodaroMotionMaskingSchema, type NodaroMotionMasking } from "../../lib/nodaro-motion-masking.js"
import { readNodaroMotionMasking, saveNodaroMotionMasking } from "../../lib/nodaro-motion-masking-store.js"
import { readNodaroMotionPromptParts } from "../../lib/nodaro-motion-prompt-parts-store.js"
import { readNodaroMotionMotion } from "../../lib/nodaro-motion-motion-store.js"
import { CAST_SWAP_STYLES } from "@nodaro/shared/models"
import { loadedEngineHasPromptParts } from "../lib/cast-swap-prompt-parts.js"
import { enginePackageUnavailable, loadedPackageKnowsEngine } from "../lib/nodaro-motion-engine-package-gate.js"
import {
  directRunPromptMayGrow,
  directRunPromptPartsInvalid,
  directRunPromptProblems,
  savedFlexWording,
  type DirectRunPromptProblem,
} from "../lib/nodaro-motion-prompt-check.js"
import { promptWordingOf } from "../../lib/nodaro-motion-prompt-wording.js"
import { readNodaroMotionSteps } from "../../lib/nodaro-motion-steps-store.js"
import { loadedEngineTakesShotList } from "../../lib/cast-swap-steps.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { listEngineEnvironments } from "../lib/engine-environments.js"
import { cannotHideBodiesMessage, environmentsThatCannotHideBodies, hidesWholePeople } from "../lib/nodaro-motion-hide-body.js"
import {
  cannotDrawFaceMeshMessage,
  cannotDrawFaceMeshPartsMessage,
  drawsFaceMesh,
  environmentsThatCannotDrawFaceMesh,
  environmentsThatCannotDrawFaceMeshParts,
  faceMeshPartsOfSetting,
} from "../lib/nodaro-motion-face-mesh.js"
import { cannotDrawColormapsMessage, depthColormapOfSetting, environmentsThatCannotDrawColormaps } from "../lib/nodaro-motion-depth-colormap.js"
import { cannotBlurDepthFillMessage, depthFillBlurOfSetting, environmentsThatCannotBlurDepthFill } from "../lib/nodaro-motion-depth-blur.js"
import { cannotFillNoneMessage, environmentsThatCannotFillNone, fillsNone } from "../lib/nodaro-motion-fill-none.js"
import {
  cannotBlurToMessage,
  cannotFillSolidMessage,
  environmentsThatCannotBlurTo,
  environmentsThatCannotFillSolid,
  fillSolidCarried,
  fillsSolid,
  heavyBlurCarried,
  heavyBlurOfSettings,
  platformHoldOfFillSolidOrHeavyBlur,
} from "../lib/nodaro-motion-fill-solid.js"
import { cannotDrawModelSizesMessage, depthModelSizeOfSetting, environmentsThatCannotDrawModelSizes } from "../lib/nodaro-motion-depth-model-size.js"
import {
  cannotTakeMaskModelAutoMessage,
  cannotTakeMaskModelsMessage,
  environmentsThatCannotTakeMaskModelAuto,
  environmentsThatCannotTakeMaskModels,
  maskModelCarried,
  maskModelsOfSettings,
  platformHoldOfMaskModel,
  platformHoldOfMaskModelAuto,
} from "../lib/nodaro-motion-mask-model.js"
import { headCoverCarried, maskModelAutoCarried, withCanonicalMaskModel } from "../../lib/cast-swap-face-masking.js"
import { cannotCoverHeadsWideMessage, environmentsThatCannotCoverHeadsWide, platformHoldOfHeadCover } from "../lib/nodaro-motion-head-cover.js"
import { NODARO_MOTION_FACE_GROW_SECTION, registerNodaroMotionFaceGrowRoutes } from "./admin-nodaro-motion-face-grow.js"
import { withCanonicalFaceMeshLayers } from "../../lib/cast-swap-face-mesh-layers.js"
import {
  cannotDrawFaceMeshLayersMessage,
  environmentsThatCannotDrawFaceMeshLayers,
  faceMeshLayersCarried,
  faceMeshLayersOfSetting,
  platformHoldOfFaceMeshLayers,
} from "../lib/nodaro-motion-face-mesh-layers.js"
import { audit } from "./admin-trends-lifecycle.js"
import { defineNodaroMotionSettingsSection, sendRefusal, type AnyNodaroMotionSettingsSection } from "../lib/nodaro-motion-settings-section.js"
import { NODARO_MOTION_PROMPT_PARTS_SECTION, registerNodaroMotionPromptPartRoutes } from "./admin-nodaro-motion-prompt-parts.js"
import { NODARO_MOTION_MOTION_SECTION, registerNodaroMotionMotionRoutes } from "./admin-nodaro-motion-motion.js"
import { NODARO_MOTION_PULSE_AUDIO_SECTION, registerNodaroMotionPulseAudioRoutes } from "./admin-nodaro-motion-pulse-audio.js"
import { NODARO_MOTION_PULSE_REFERENCE_AUDIO_SECTION, registerNodaroMotionPulseReferenceAudioRoutes } from "./admin-nodaro-motion-pulse-reference-audio.js"
import { NODARO_MOTION_PRISM_REFERENCE_AUDIO_SECTION, registerNodaroMotionPrismReferenceAudioRoutes } from "./admin-nodaro-motion-prism-reference-audio.js"
import { NODARO_MOTION_STEPS_SECTION, registerNodaroMotionStepsRoutes } from "./admin-nodaro-motion-steps.js"
import { NODARO_MOTION_STYLE_SECTION, registerNodaroMotionStyleRoutes } from "./admin-nodaro-motion-style.js"
import { NODARO_MOTION_DEFAULTS_SECTION, registerVideoRemakeDefaultsRoutes } from "./admin-nodaro-motion-defaults.js"
import { registerVideoRemakeOfferRoutes } from "./admin-video-remake-offer.js"
import { registerVideoRemakeToolsShownRoutes } from "./admin-video-remake-tools-shown.js"
import { NODARO_MOTION_PROMPT_WORDING_SECTION, registerNodaroMotionPromptWordingRoutes } from "./admin-nodaro-motion-prompt-wording.js"
import { NODARO_MOTION_STYLE_ONLY_SECTION, registerNodaroMotionStyleOnlyRoutes } from "./admin-nodaro-motion-style-only.js"
import { NODARO_MOTION_PRECISE_ART_STYLE_SECTION, registerNodaroMotionPreciseArtStyleRoutes } from "./admin-nodaro-motion-precise-art-style.js"
import { NODARO_MOTION_NO_PERSON_SECTION, registerNodaroMotionNoPersonRoutes } from "./admin-nodaro-motion-no-person.js"
import { NODARO_MOTION_PRECISE_STYLE_ROUTE_SECTION, registerNodaroMotionPreciseStyleRouteRoutes } from "./admin-nodaro-motion-precise-style-route.js"
import { NODARO_MOTION_PRECISE_UPSCALE_SECTION, registerNodaroMotionPreciseUpscaleRoutes } from "./admin-nodaro-motion-precise-upscale.js"
import { NODARO_MOTION_ADVANCED_SECTION, registerNodaroMotionAdvancedRoutes } from "./admin-nodaro-motion-advanced.js"
import { NODARO_MOTION_CUSTOM_STYLE_SECTION, registerNodaroMotionCustomStyleRoutes } from "./admin-nodaro-motion-custom-style.js"
import { NODARO_MOTION_PLAN_ROLES_SECTION, registerNodaroMotionPlanRolesRoutes } from "./admin-nodaro-motion-plan-roles.js"
import { NODARO_MOTION_PREVIZ_SECTION, registerNodaroMotionPrevizRoutes } from "./admin-nodaro-motion-previz.js"
import { NODARO_MOTION_SHOT_LOCK_SECTION, registerNodaroMotionShotLockRoutes } from "./admin-nodaro-motion-shot-lock.js"
import { NODARO_MOTION_SHOT_LIST_FPS_SECTION, registerNodaroMotionShotListFpsRoutes } from "./admin-nodaro-motion-shot-list-fps.js"
import { NODARO_MOTION_FLASH_OFFER_SECTION, registerNodaroMotionFlashOfferRoutes } from "./admin-nodaro-motion-flash-offer.js"
import { registerNodaroMotionSettingsSetsRoutes } from "./admin-nodaro-motion-settings-sets.js"

/**
 * `admin_actions.target_id` is a NOT NULL uuid, and a deployment-wide setting
 * has no row id of its own: every save of this setting is filed under this
 * fixed id (with `target_type: "app_setting"` and the key in the payload).
 */
export const NODARO_MOTION_MASKING_AUDIT_TARGET = "00000000-0000-4000-8000-00000000a0f1"

const putBody = z.strictObject({ masking: nodaroMotionMaskingSchema })

/**
 * The setting with each engine's face mesh layers saved canonically (`withCanonicalFaceMeshLayers`), and its mask
 * step's model only when it is not the default (`withCanonicalMaskModel`). A new object.
 */
function canonicalLayersOf(masking: NodaroMotionMasking): NodaroMotionMasking {
  return Object.fromEntries(Object.entries(masking).map(([engine, m]) => [engine, m ? withCanonicalMaskModel(withCanonicalFaceMeshLayers(m)) : m])) as NodaroMotionMasking
}

/** The setting as a stored settings set holds it (admin-nodaro-motion-settings-sets.ts): saved as sent. */
export const NODARO_MOTION_MASKING_SECTION = defineNodaroMotionSettingsSection({
  key: "masking",
  path: "/v1/admin/video-remake/masking",
  label: "Precise masking",
  body: putBody,
  // A set of face mesh layers a parts value names is saved as that value (the full mesh: neither key), and the
  // default mask model as no key.
  prepare: (body) => ({ value: { masking: canonicalLayersOf(body.masking) } }),
  engineRefusal: async ({ masking }) => {
    // A whole-person entry, or one that draws the face mesh, is saved only once every environment's
    // engine can do it (the row is shared by every environment).
    const hides = NODARO_MOTION_ENGINES.some((engine) => hidesWholePeople(masking[engine]))
    const meshes = NODARO_MOTION_ENGINES.some((engine) => drawsFaceMesh(masking[engine]))
    // A depth colormap likewise (each map named, once).
    const colormaps = [...new Set(NODARO_MOTION_ENGINES.flatMap((engine) => depthColormapOfSetting(masking[engine]) ?? []))]
    // A depth model size likewise (each size named, once), and the face mesh's parts when not the full mesh.
    const sizes = [...new Set(NODARO_MOTION_ENGINES.flatMap((engine) => depthModelSizeOfSetting(masking[engine]) ?? []))]
    const parts = [...new Set(NODARO_MOTION_ENGINES.flatMap((engine) => faceMeshPartsOfSetting(masking[engine]) ?? []))]
    // A blurred depth fill, and the fill "none" (the faces as filmed, the face mesh alone), likewise.
    const fillBlurs = NODARO_MOTION_ENGINES.some((engine) => depthFillBlurOfSetting(masking[engine]) !== undefined)
    const nones = NODARO_MOTION_ENGINES.some((engine) => fillsNone(masking[engine]))
    // The fill "solid" (flat grey) and a blur heavier than 5 % likewise; carried at all, the platform must take them.
    const solids = NODARO_MOTION_ENGINES.some((engine) => fillsSolid(masking[engine]))
    // Face mesh layers no parts value names: the engine must draw them, and (carried at all) the platform take them.
    const layers = NODARO_MOTION_ENGINES.some((engine) => faceMeshLayersOfSetting(masking[engine]) !== undefined)
    const maskings = NODARO_MOTION_ENGINES.map((engine) => masking[engine])
    const carried = maskings.some(faceMeshLayersCarried)
    const heavyBlur = heavyBlurOfSettings(maskings)
    const newValuesCarried = maskings.some((m) => fillSolidCarried(m) || heavyBlurCarried(m))
    // The mask step's model (another than the default), in any mode: the Precise setting is read whatever its mode.
    const maskModels = maskModelsOfSettings(maskings)
    const maskModelsCarried = maskings.some(maskModelCarried)
    // Its conditional mode (a person-role count), in any mode likewise.
    const maskModelAutos = maskings.some(maskModelAutoCarried)
    // The wide head cover, in any mode likewise.
    const headCovers = maskings.some(headCoverCarried)
    if (hides || meshes || colormaps.length > 0 || sizes.length > 0 || parts.length > 0 || fillBlurs || nones || layers || carried || solids || newValuesCarried || maskModelsCarried || maskModelAutos || headCovers) {
      const environments = await listEngineEnvironments()
      // The platform hold: this row is shared, and an older platform drops an entry that carries the key (the mask
      // model: reads past it, so masks with the default).
      const held =
        platformHoldOfFaceMeshLayers(maskings, environments, Date.now(), "precise") ??
        platformHoldOfFillSolidOrHeavyBlur(maskings, environments) ??
        platformHoldOfMaskModel(maskings, environments) ??
        platformHoldOfMaskModelAuto(maskings, environments) ??
        platformHoldOfHeadCover(maskings, environments)
      if (held) return { status: 422, error: held }
      const bodies = hides ? environmentsThatCannotHideBodies(environments) : []
      if (bodies.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotHideBodiesMessage(bodies), envs: bodies } }
      }
      const mesh = meshes ? environmentsThatCannotDrawFaceMesh(environments) : []
      if (mesh.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotDrawFaceMeshMessage(mesh), envs: mesh } }
      }
      const maps = environmentsThatCannotDrawColormaps(environments, colormaps)
      if (maps.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotDrawColormapsMessage(colormaps, maps), envs: maps } }
      }
      const models = environmentsThatCannotDrawModelSizes(environments, sizes)
      if (models.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotDrawModelSizesMessage(sizes, models), envs: models } }
      }
      const partsLacking = environmentsThatCannotDrawFaceMeshParts(environments, parts)
      if (partsLacking.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotDrawFaceMeshPartsMessage(parts, partsLacking), envs: partsLacking } }
      }
      const fillBlur = fillBlurs ? environmentsThatCannotBlurDepthFill(environments) : []
      if (fillBlur.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotBlurDepthFillMessage(fillBlur), envs: fillBlur } }
      }
      const none = nones ? environmentsThatCannotFillNone(environments) : []
      if (none.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotFillNoneMessage(none), envs: none } }
      }
      const layersLacking = layers ? environmentsThatCannotDrawFaceMeshLayers(environments) : []
      if (layersLacking.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotDrawFaceMeshLayersMessage(layersLacking), envs: layersLacking } }
      }
      const solid = solids ? environmentsThatCannotFillSolid(environments) : []
      if (solid.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotFillSolidMessage(solid), envs: solid } }
      }
      const blurLacking = heavyBlur !== undefined ? environmentsThatCannotBlurTo(environments, heavyBlur) : []
      if (heavyBlur !== undefined && blurLacking.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotBlurToMessage(heavyBlur, blurLacking), envs: blurLacking } }
      }
      const modelLacking = environmentsThatCannotTakeMaskModels(environments, maskModels)
      if (modelLacking.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotTakeMaskModelsMessage(modelLacking), envs: modelLacking } }
      }
      const autoLacking = maskModelAutos ? environmentsThatCannotTakeMaskModelAuto(environments) : []
      if (autoLacking.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotTakeMaskModelAutoMessage(autoLacking), envs: autoLacking } }
      }
      const coverLacking = headCovers ? environmentsThatCannotCoverHeadsWide(environments) : []
      if (coverLacking.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotCoverHeadsWideMessage(coverLacking), envs: coverLacking } }
      }
    }
    return null
  },
  readLive: async () => {
    const { masking } = await readNodaroMotionMasking()
    return masking === null ? null : { masking }
  },
})

/**
 * Every setting the Admin → Video Remake page edits, one section per save route, in the order a loaded settings set
 * saves them (admin-nodaro-motion-settings-sets.ts): the Flex wording first (the prompt checks word a Flex run as it
 * will run), the engine prompt last (its check reads the masking, Motion and steps settings it runs with). A set that
 * holds both a longer prompt and a masking that makes it longer is saved again once the others are; the page reports
 * each section's result. `nodaro-motion-settings-sections.test.ts` fails when a Video Remake admin PUT is missing here.
 */
export const NODARO_MOTION_SETTINGS_SECTIONS: readonly AnyNodaroMotionSettingsSection[] = [
  NODARO_MOTION_PROMPT_WORDING_SECTION,
  NODARO_MOTION_MASKING_SECTION,
  NODARO_MOTION_FACE_GROW_SECTION,
  NODARO_MOTION_MOTION_SECTION,
  NODARO_MOTION_STEPS_SECTION,
  NODARO_MOTION_STYLE_SECTION,
  NODARO_MOTION_DEFAULTS_SECTION,
  NODARO_MOTION_PULSE_AUDIO_SECTION,
  NODARO_MOTION_PULSE_REFERENCE_AUDIO_SECTION,
  NODARO_MOTION_PRISM_REFERENCE_AUDIO_SECTION,
  NODARO_MOTION_STYLE_ONLY_SECTION,
  NODARO_MOTION_PRECISE_ART_STYLE_SECTION,
  NODARO_MOTION_NO_PERSON_SECTION,
  NODARO_MOTION_PRECISE_STYLE_ROUTE_SECTION,
  NODARO_MOTION_PRECISE_UPSCALE_SECTION,
  NODARO_MOTION_ADVANCED_SECTION,
  NODARO_MOTION_CUSTOM_STYLE_SECTION,
  NODARO_MOTION_PLAN_ROLES_SECTION,
  NODARO_MOTION_PREVIZ_SECTION,
  NODARO_MOTION_SHOT_LOCK_SECTION,
  NODARO_MOTION_SHOT_LIST_FPS_SECTION,
  NODARO_MOTION_FLASH_OFFER_SECTION,
  NODARO_MOTION_PROMPT_PARTS_SECTION,
]

/** The engines as the admin screen lists them: public id, name, and the internal engine it runs on. */
export interface NodaroMotionAdminEngine {
  id: NodaroMotionEngine
  name: string
  internal: string
}

export interface NodaroMotionMaskingView {
  /** null = never saved: no engine masks. An engine left out masks nothing. */
  masking: NodaroMotionMasking | null
  updatedAt: string | null
  engines: NodaroMotionAdminEngine[]
}

const ENGINES: NodaroMotionAdminEngine[] = NODARO_MOTION_ENGINES.map((id) => ({
  id,
  name: NODARO_MOTION_ENGINE_NAMES[id],
  internal: CAST_SWAP_ENGINE_OF_NODARO_MOTION[id],
}))

async function view(): Promise<NodaroMotionMaskingView> {
  const { masking, updatedAt } = await readNodaroMotionMasking()
  return { masking, updatedAt, engines: ENGINES.map((e) => ({ ...e })) }
}

function badRequest(reply: FastifyReply, error: z.ZodError) {
  return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(error) } })
}

export async function adminNodaroMotionRoutes(app: FastifyInstance) {
  registerNodaroMotionPromptPartRoutes(app)
  registerNodaroMotionMotionRoutes(app)
  registerNodaroMotionPulseAudioRoutes(app)
  registerNodaroMotionPulseReferenceAudioRoutes(app)
  registerNodaroMotionPrismReferenceAudioRoutes(app)
  registerNodaroMotionStepsRoutes(app)
  registerNodaroMotionStyleRoutes(app)
  registerVideoRemakeDefaultsRoutes(app)
  registerVideoRemakeOfferRoutes(app)
  registerVideoRemakeToolsShownRoutes(app)
  registerNodaroMotionPromptWordingRoutes(app)
  registerNodaroMotionStyleOnlyRoutes(app)
  registerNodaroMotionPreciseArtStyleRoutes(app)
  registerNodaroMotionNoPersonRoutes(app)
  registerNodaroMotionPreciseStyleRouteRoutes(app)
  registerNodaroMotionPreciseUpscaleRoutes(app)
  registerNodaroMotionAdvancedRoutes(app)
  registerNodaroMotionCustomStyleRoutes(app)
  registerNodaroMotionPlanRolesRoutes(app)
  registerNodaroMotionPrevizRoutes(app)
  registerNodaroMotionShotLockRoutes(app)
  registerNodaroMotionShotListFpsRoutes(app)
  registerNodaroMotionFlashOfferRoutes(app)
  registerNodaroMotionFaceGrowRoutes(app)
  registerNodaroMotionSettingsSetsRoutes(app, NODARO_MOTION_SETTINGS_SECTIONS)
  app.get("/v1/admin/video-remake/masking", { preHandler: requireAdmin }, async (req, reply) => {
    try {
      return { data: await view() }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to read the Video Remake masking")
    }
  })

  app.put("/v1/admin/video-remake/masking", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = NODARO_MOTION_MASKING_SECTION.body.safeParse(req.body)
    if (!parsed.success) return badRequest(reply, parsed.error)
    try {
      const prepared = NODARO_MOTION_MASKING_SECTION.prepare(parsed.data)
      if ("refusal" in prepared) return sendRefusal(reply, prepared.refusal)
      const refusal = await NODARO_MOTION_MASKING_SECTION.engineRefusal!(prepared.value, null)
      if (refusal) return sendRefusal(reply, refusal)
      const { masking } = prepared.value
      const before = (await readNodaroMotionMasking()).masking
      // An engine whose masking may lengthen its direct runs' prompt — the masking or the face mesh turning
      // on, or its fill (a fill's guard, the fill none's mesh line), colormap or mesh parts changing
      // (`directRunPromptMayGrow`) — has the saved prompt overrides of those runs (Precise, and Motion where it
      // falls back to this masking) checked again on a large run, and the save is refused when they no longer fit.
      const changed = NODARO_MOTION_ENGINES.filter((engine) => directRunPromptMayGrow(before?.[engine], masking[engine]))
      const meshTurnsOn = changed.some((engine) => drawsFaceMesh(masking[engine]) && !drawsFaceMesh(before?.[engine]))
      if (changed.length > 0 && loadedEngineHasPromptParts()) {
        const saved = (await readNodaroMotionPromptParts()).promptParts
        // An engine this package does not run is never asked (it would check its default engine's prompt): its
        // masking changing with a saved prompt cannot be checked here, so the save is refused.
        const unchecked = changed.find((engine) => CAST_SWAP_STYLES.some((style) => saved?.[engine]?.[style] !== undefined) && !loadedPackageKnowsEngine(engine))
        if (unchecked) return sendRefusal(reply, enginePackageUnavailable(unchecked))
        const motion = (await readNodaroMotionMotion()).motion
        // The Precise shot list's marker counts too, on an engine that runs it.
        const steps = loadedEngineTakesShotList() ? (await readNodaroMotionSteps()).steps : null
        // A Flex run's prompt is checked worded as the engine's direct Flex runs are (the new wording is longer).
        const wording = await savedFlexWording()
        const problems: DirectRunPromptProblem[] = []
        for (const engine of changed) {
          for (const style of CAST_SWAP_STYLES) {
            const texts = saved?.[engine]?.[style]
            if (!texts) continue
            const found = await directRunPromptProblems(
              app,
              req,
              reply,
              engine,
              style,
              texts,
              motion?.[engine],
              masking[engine],
              steps?.[engine],
              promptWordingOf(wording, engine),
            )
            if (!found) return reply
            problems.push(...found)
          }
        }
        if (problems.length > 0) {
          return directRunPromptPartsInvalid(
            reply,
            problems,
            `${meshTurnsOn ? "With the face mesh on" : "With this masking"}, the saved Video Remake prompt no longer fits: ${problems[0]!.message} Shorten or reset the prompt overrides first.`,
          )
        }
      }
      await saveNodaroMotionMasking(masking, req.userId!)
      await audit(req, "update_nodaro_motion_masking", "app_setting", NODARO_MOTION_MASKING_AUDIT_TARGET, {
        key: "nodaro_motion_masking",
        before,
        after: masking,
      })
      return { data: await view() }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to save the Video Remake masking")
    }
  })
}
