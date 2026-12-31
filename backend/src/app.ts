import Fastify, { type FastifyRequest } from "fastify"
import { requestLogSerializer, LOG_REDACT } from "./lib/log-redaction.js"
import { installLaneRequestScope } from "./lib/concurrency-lanes/request-scope.js"
import { randomUUID } from "node:crypto"
import cors from "@fastify/cors"
import { isOriginAllowedDynamic } from "./lib/dynamic-origins.js"
import { config, hasAdmin, hasCredits, isCloud, isMultiUser, siteCaptureEnabled } from "./lib/config.js"
import { warmLlmMeteredSchemaGate } from "./lib/llm-metered-schema-gate.js"
import { registerNodaroCloudBillingProvider } from "./lib/billing-provider.js"
import { loadOverlay } from "./lib/overlay/load.js"
import { loadContentGuard } from "./lib/content-guard-load.js"
import { loadPurchasePolicyIfCloud } from "./lib/purchase-policy-boot.js"
import { registerRequestUserScope } from "./lib/request-user-scope.js"
import { registerMainlinePromptPolicies } from "./lib/prompt-policies/index.js"
import { useProviderSafetySettings } from "./lib/provider-safety.js"
import { CLIENT_HEADER } from "./lib/job-source.js"
import { IDEMPOTENCY_HEADER } from "./lib/idempotency-header.js"
import { WORKSPACE_HEADER } from "@nodaro/shared/organizations"
import { EDITOR_PROJECT_REQUEST_HEADERS } from "./lib/editor-project-headers.js"
import { EDITOR_PANEL_HEADER, EDITOR_RUN_HEADER } from "./lib/editor-agent-headers.js"

/**
 * The CORS options the app registers. Exported so a test can register them on
 * a throwaway instance and assert a real PREFLIGHT, rather than grepping this
 * file for a symbol — a header that is textually present but wrongly resolved
 * still breaks every browser call from that origin.
 *
 * `allowedHeaders` is load-bearing, not cosmetic. `@nodaro/sdk` sends
 * CLIENT_HEADER on every request, WORKSPACE_HEADER once a workspace is
 * selected and IDEMPOTENCY_HEADER on every retry-safe write, and all the
 * Nodaro client apps (worlds / studio / person / voice / recast / recut /
 * stitch) are browser SPAs calling this API cross-origin. A custom request
 * header missing from this list fails the preflight — not one endpoint, every
 * call that carries it from that origin. Adding a header to the SDK without
 * adding it here is a fleet-wide outage: `__tests__/cors-allowed-headers.test.ts`
 * fails on any header literal the SDK sends that this list does not carry.
 */
/**
 * How long a browser may reuse a preflight answer, in seconds. Without it the
 * browser asks again after 5 s, and every call the SDK makes from another
 * origin is preflighted (it always sends CLIENT_HEADER), so most calls from
 * the client apps paid a second round trip. 7200 is Chromium's ceiling.
 */
export const CORS_PREFLIGHT_MAX_AGE_SECONDS = 7200

export function buildCorsOptions(mcpIframeRe: RegExp) {
  const base = {
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    // The video editor saves projects from another origin (`/v1/editor-projects/:id/file`):
    // its save headers must pass the preflight. (The revision its file read answers with is
    // exposed by that route itself, so no other response changes.) Its Edit with AI panel names
    // its paired agent session with EDITOR_PANEL_HEADER (`/v1/editor-agent/sessions/:sid/*`), and
    // names an agent-started run with EDITOR_RUN_HEADER on that run's job requests (lib/editor-agent-run.ts).
    // The MCP upload widget sends a file with its link's token in UPLOAD_LINK_HEADER (lib/upload-link-address.ts),
    // from the chat host's frame on another origin.
    allowedHeaders: ["Content-Type", "Authorization", CLIENT_HEADER, WORKSPACE_HEADER, POLL_KEY_HEADER, IDEMPOTENCY_HEADER, ...EDITOR_PROJECT_REQUEST_HEADERS, EDITOR_PANEL_HEADER, EDITOR_RUN_HEADER, UPLOAD_LINK_HEADER],
    credentials: true,
    maxAge: CORS_PREFLIGHT_MAX_AGE_SECONDS,
  }
  return {
    // Per-request options. The one-argument form is the promise delegator —
    // @fastify/cors treats a two-argument function as callback-style and
    // would double-fire if it also returned a promise.
    delegator: async (req: FastifyRequest) => {
      const origin = req.headers.origin

      // An opaque origin, serialised as the literal "null": what a sandboxed
      // iframe sends, and the Figma plugin UI is exactly that. The only thing
      // that makes an allowed "null" dangerous is pairing it with credentials,
      // so this branch reflects the origin WITHOUT them. Nothing here rides on
      // ambient credentials anyway — auth is a Bearer header the browser never
      // attaches on its own — so an opaque page gets no more than curl does.
      if (origin === "null") return { ...base, origin: true, credentials: false }

      // Same-origin / curl requests have no Origin header — allow them.
      if (!origin) return { ...base, origin: true }
      if (mcpIframeRe.test(origin)) return { ...base, origin: true }
      return { ...base, origin: await isOriginAllowedDynamic(origin) }
    },
  }
}
import { UPLOAD_LINK_HEADER } from "./lib/upload-link-address.js"
import { loadPrivatePlugins } from "./lib/private-plugins/load.js"
import { createRoutePricingRegistry } from "./lib/route-pricing-registry.js"
import { installRequestTimeoutLog, requestTimeoutServerOptions } from "./lib/request-timeout.js"
import { describeUploadBufferBudget, uploadBufferBudgetWarning } from "./lib/upload-buffer-budget.js"
import { healthRoutes } from "./routes/health.js"
import { projectRoutes } from "./routes/projects.js"
import { generationSessionRoutes } from "./routes/generation-sessions.js"
import { trashRoutes } from "./routes/trash.js"
import { workflowRoutes } from "./routes/workflows.js"
import { jobRoutes } from "./routes/jobs.js"
import { mcpConversationRoutes } from "./routes/mcp-conversations.js"
import { jobRatingRoutes } from "./routes/job-ratings.js"
import { generateImageRoutes } from "./routes/generate-image.js"
import { editImageRoutes } from "./routes/edit-image.js"
import { imageToImageRoutes } from "./routes/image-to-image.js"
import { generateVideoRoutes } from "./routes/generate-video.js"
import { videoToVideoRoutes } from "./routes/video-to-video.js"
import { textToVideoRoutes } from "./routes/text-to-video.js"
import { lipSyncRoutes } from "./routes/lip-sync.js"
import { videoDepthRoutes } from "./routes/video-depth.js"
import { textToSpeechRoutes } from "./routes/text-to-speech.js"
import { generateScriptRoutes } from "./routes/generate-script.js"
import { combineVideosRoutes } from "./routes/combine-videos.js"
import { applyEdlRoutes } from "./routes/apply-edl.js"
import { usecaseRunRoutes } from "./routes/use-case-run.js"
import { usecaseContinueRoutes } from "./routes/use-case-continue.js"
import { podcastPackRoutes } from "./routes/podcast-pack.js"
import { imageCollageRoutes } from "./routes/image-collage.js"
import { imageOverlayRoutes } from "./routes/image-overlay.js"
import { fontRoutes } from "./routes/fonts.js"
import { siteAssetRoutes } from "./routes/site-assets.js"
import { imageOverlayPlacementRoutes } from "./routes/image-overlay-placement.js"
import { assembleNarratedVideoRoutes } from "./routes/assemble-narrated-video.js"
import { referenceSheetRoutes } from "./routes/reference-sheet.js"
import { referenceBoardRoutes } from "./routes/reference-board.js"
import { mergeVideoAudioRoutes } from "./routes/merge-video-audio.js"
import videoSfxRoutes from "./routes/video-sfx.js"
import { trimAudioRoutes } from "./routes/trim-audio.js"
import { trimVideoRoutes } from "./routes/trim-video.js"
import { extractFrameRoutes } from "./routes/extract-frame.js"
import { resizeVideoRoutes } from "./routes/resize-video.js"
import { adjustVolumeRoutes } from "./routes/adjust-volume.js"
import { audioFxRoutes } from "./routes/audio-fx.js"
import { pitchTempoRoutes } from "./routes/pitch-tempo.js"
import { speedRampRoutes } from "./routes/speed-ramp.js"
import { loopVideoRoutes } from "./routes/loop-video.js"
import { fadeVideoRoutes } from "./routes/fade-video.js"
import { videoOverlayRoutes } from "./routes/video-overlay.js"
import { stillToVideoRoutes } from "./routes/still-to-video.js"
import { slideshowRoutes } from "./routes/slideshow.js"
import { transcodeVideoRoutes } from "./routes/transcode-video.js"
import { addCaptionsRoutes } from "./routes/add-captions.js"
import { mixAudioRoutes } from "./routes/mix-audio.js"
import { combineAudioRoutes } from "./routes/combine-audio.js"
import { splitMediaRoutes } from "./routes/split-media.js"
import { extractAudioRoutes } from "./routes/extract-audio.js"
import { silenceDetectRoutes } from "./routes/silence-detect.js"
import { audioSyncRoutes } from "./routes/audio-sync.js"
// Node units (tools/units/README.md): every unit's route.ts, and — registered
// only where credits exist — every Cloud-only unit's route.ee.ts.
// @registry-enumerates registers every node unit's route
import { UNIT_ROUTES } from "./nodes/_generated/routes.js"
import { UNIT_EE_ROUTES } from "./ee/nodes/_generated/routes.js"
import { generateMusicRoutes } from "./routes/generate-music.js"
import { uploadRoutes } from "./routes/upload.js"
import { largeUploadRoutes } from "./routes/large-upload.js"
import { uploadLimitsRoutes } from "./routes/upload-limits.js"
import { uploadByKeyRoutes } from "./routes/upload-by-key.js"
import { imageSizesRoutes } from "./routes/image-sizes.js"
import { uploadProxyRoutes } from "./routes/upload-proxy.js"
import { uploadHandoffRoutes } from "./routes/upload-handoff.js"
import { uploadLinkLargeRoutes } from "./routes/upload-link-large.js"
import { mediaProcessRoutes } from "./routes/media-process.js"
import { mediaDiscardRoutes } from "./routes/media-discard.js"
import { youtubeAudioRoutes } from "./routes/youtube-audio.js"
import { developerAppRoutes } from "./routes/developer-apps.js"
import { downloadVideoRoutes } from "./routes/download-video.js"
import { videoMetadataRoutes } from "./routes/video-metadata.js"
import { contentRightsRoutes } from "./routes/content-rights.js"
import { contentComplaintsRoutes } from "./routes/content-complaints.js"
import { counterNoticesRoutes } from "./routes/counter-notices.js"
import { extractYouTubeAudioRoutes } from "./routes/extract-youtube-audio.js"
import { textToAudioRoutes } from "./routes/text-to-audio.js"
import { imageProxyRoutes } from "./routes/image-proxy.js"
import { generateCharacterRoutes } from "./routes/generate-character.js"
import { generateFaceRoutes } from "./routes/generate-face.js"
import { generateCharacterAssetRoutes } from "./routes/generate-character-asset.js"
import { generateCharacterMotionRoutes } from "./routes/generate-character-motion.js"
import { splitImageRoutes } from "./routes/split-image.js"
import { characterRoutes } from "./routes/characters.js"
import { faceRoutes } from "./routes/faces.js"
import { objectRoutes } from "./routes/objects.js"
import { objectRestoreRoutes } from "./routes/object-restore.js"
import { objectMainImageApprovalRoutes } from "./routes/object-main-image-approval.js"
import { objectLlmCaptionRoutes } from "./routes/object-llm-caption.js"
import { generateObjectAssetRoutes } from "./routes/generate-object-asset.js"
import { generateObjectRoutes } from "./routes/generate-object.js"
import { generateObjectMotionRoutes } from "./routes/generate-object-motion.js"
import { creatureRoutes } from "./routes/creatures.js"
import { creatureRestoreRoutes } from "./routes/creature-restore.js"
import { creatureMainImageApprovalRoutes } from "./routes/creature-main-image-approval.js"
import { creatureLlmCaptionRoutes } from "./routes/creature-llm-caption.js"
import { generateCreatureRoutes } from "./routes/generate-creature.js"
import { generateCreatureAssetRoutes } from "./routes/generate-creature-asset.js"
import { generateCreatureMotionRoutes } from "./routes/generate-creature-motion.js"
import { locationRoutes } from "./routes/locations.js"
import { nodePresetRoutes } from "./routes/node-presets.js"
import { savedPostRoutes } from "./routes/saved-posts.js"
import { collectionRoutes } from "./routes/collections.js"
import { paletteRoutes } from "./routes/palettes.js"
import { moodboardRoutes } from "./routes/moodboards.js"
import { collectionNodeRoutes } from "./routes/collection-nodes.js"
import { socialPostReadRoutes } from "./routes/social-post-reads.js"
import { nodePresetGroupRoutes } from "./routes/node-preset-groups.js"
import { promptSnippetRoutes } from "./routes/prompt-snippets.js"
import { locationRestoreRoutes } from "./routes/location-restore.js"
import { locationMainImageApprovalRoutes } from "./routes/location-main-image-approval.js"
import { locationLlmCaptionRoutes } from "./routes/location-llm-caption.js"
import { generateLocationRoutes } from "./routes/generate-location.js"
import { generateLocationAssetRoutes } from "./routes/generate-location-asset.js"
import { generateSurroundContinuationRoutes } from "./routes/generate-surround-continuation.js"
import { generateLocationMotionRoutes } from "./routes/generate-location-motion.js"
import { adminSettingsRoutes } from "./ee/routes/admin-settings.js"
import { useCaseFeeRoutes } from "./ee/routes/use-case-fee.js"
import { adminImportSourcesRoutes } from "./ee/routes/admin-import-sources.js"
import { adminImportShareRoutes } from "./ee/routes/admin-import-share.js"
import { adminContentRestrictionsRoutes } from "./ee/routes/admin-content-restrictions.js"
import { adminComplaintsRoutes } from "./ee/routes/admin-complaints.js"
import { adminCounterNoticesRoutes } from "./ee/routes/admin-counter-notices.js"
import { adminRepeatInfringersRoutes } from "./ee/routes/admin-repeat-infringers.js"
import { adminAvailabilityRoutes } from "./ee/routes/admin-availability.js"
import { consentRoutes } from "./ee/routes/consent.js"
import { trendRoutes } from "./ee/routes/trends.js"
import { castSwapStyleChoiceRoutes } from "./ee/routes/cast-swap-style-choice.js"
import { castSwapAdvancedRoutes } from "./ee/routes/cast-swap-advanced.js"
import { castSwapArtStylesRoutes } from "./ee/routes/cast-swap-art-styles.js"
import { videoRemakePreviewsRoutes } from "./ee/routes/video-remake-previews.js"
import { videoRemakeSideBySideRoutes } from "./ee/routes/video-remake-side-by-side.js"
import { adminTrendsRoutes } from "./ee/routes/admin-trends.js"
import { trendRadarRoutes } from "./ee/routes/trend-radar.js"
import { adminNodaroMotionRoutes } from "./ee/routes/admin-nodaro-motion.js"
import { adminVideoRouteHoldRoutes, adminVideoRouteRoutes } from "./ee/routes/admin-video-route.js"
import { publishRouteListing } from "./ee/billing/video-route-listing-publish.js"
import { videoRouteInternalRoutes } from "./ee/routes/video-route-internal.js"
import { imageRouteInternalRoutes } from "./ee/routes/image-route-internal.js"
import { adminProviderSafetyRoutes } from "./ee/routes/admin-provider-safety.js"
import { adminContentCheckRoutes } from "./ee/routes/admin-content-check.js"
import { providerSafetyLocksRoutes } from "./routes/provider-safety-locks.js"
import { motionTransferRoutes } from "./routes/motion-transfer.js"
import { videoUpscaleRoutes } from "./routes/video-upscale.js"
import { faceSwapRoutes } from "./routes/face-swap.js"
import { generateMaskRoutes } from "./routes/generate-mask.js"
import { videoMaskRoutes } from "./routes/video-mask.js"
import { maskCompositeRoutes } from "./routes/mask-composite.js"
import { maskEraseRoutes } from "./routes/mask-erase.js"
import { maskOutlineRoutes } from "./routes/mask-outline.js"
import { videoFaceMeshRoutes } from "./routes/video-face-mesh.js"
import { videoSceneCutsRoutes } from "./routes/video-scene-cuts.js"
import { statsRoutes } from "./routes/stats.js"
import { cancelJobsRoutes } from "./routes/cancel-jobs.js"
import { creditsRoutes } from "./ee/routes/credits.js"
import { ugcQuoteRoutes } from "./ee/routes/ugc-quote.js"
import { registerCreditsBalanceRoutes } from "./ee/routes/credits-balance.js"
import { registerCopilotRoutes } from "./ee/routes/copilot.js"
import { claimSignupGrantRoutes } from "./ee/routes/claim-signup-grant.js"
import { welcomeOfferRoutes } from "./ee/routes/welcome-offer.js"
import { accessibilityReportRoutes } from "./ee/routes/accessibility-report.js"
import { editorProjectRoutes } from "./ee/routes/editor-projects.js"
import { editorProjectsStore } from "./ee/lib/editor-projects/bucket.js"
import { editorAgentRoutes } from "./ee/routes/editor-agent.js"
import { editorAgentInternalRoutes } from "./ee/routes/editor-agent-internal.js"
import { editorAgentInternalCrewRoutes } from "./ee/routes/editor-agent-internal-crew.js"
import { editorAgentInternalRunsRoutes } from "./ee/routes/editor-agent-internal-runs.js"
import { editorAgentInternalProjectsRoutes } from "./ee/routes/editor-agent-internal-projects.js"
import { editorAgentInternalExportsRoutes } from "./ee/routes/editor-agent-internal-exports.js"
import { editorAgentExportsRoutes } from "./ee/routes/editor-agent-exports.js"
import { editorAgentRunsRoutes } from "./ee/routes/editor-agent-runs.js"
import { verifyEditorAgentRun } from "./ee/lib/editor-agent/run-label.js"
import { registerEditorAgentRunHook, registerEditorAgentRunVerifier } from "./lib/editor-agent-run.js"
import { adminFreeGrantRoutes } from "./ee/routes/admin-free-grants.js"
import { adminUsersLinkageRoutes } from "./ee/routes/admin-users-linkage.js"
import { consentRegionRoutes } from "./ee/routes/consent-region.js"
import { consentCountRoutes } from "./ee/routes/consent-count.js"
import { siteStepRoutes } from "./ee/routes/site-step.js"
import { profileSignupOriginRoutes } from "./ee/routes/profile-signup-origin.js"
import { journeyRoutes } from "./ee/routes/journey.js"
import { adminJourneyRoutes } from "./ee/routes/admin-journey.js"
import { adminFunnelRoutes } from "./ee/routes/admin-funnel.js"
import { adminJourneySourcesRoutes } from "./ee/routes/admin-journey-sources.js"
import { adminConsentCountsRoutes } from "./ee/routes/admin-consent-counts.js"
import { adminUserDashboardRoutes } from "./ee/routes/admin-user-dashboard.js"
import { adminUserMoneyRoutes } from "./ee/routes/admin-user-money.js"
import { adminAnalyticsRoutes } from "./ee/routes/admin-analytics.js"
import { adminAssistantRoutes } from "./ee/routes/admin-assistant.js"
import { adminNumbersKeysRoutes } from "./ee/routes/admin-numbers-keys.js"
import { adminOrganizationViewRoutes } from "./ee/routes/admin-organization-view.js"
import { adminWeeklyRoutes } from "./ee/routes/admin-weekly.js"
import { adminAccessRoutes } from "./ee/routes/admin-access.js"
import { adminPaymentChecksRoutes } from "./ee/routes/admin-payment-checks.js"
import { adminRoutes } from "./ee/routes/admin.js"
import { adminModelPricingRoutes } from "./ee/routes/admin-model-pricing.js"
import { libraryRoutes } from "./routes/library.js"
import { libraryFavoriteRoutes } from "./routes/library-favorite.js"
import { favoritesRoutes } from "./routes/favorites.js"
import { storageStatusRoutes } from "./routes/storage-status.js"
import { profileAttributionRoutes } from "./routes/profile-attribution.js"
import { mediaDeleteRoutes } from "./routes/media-delete.js"
import { mediaImportUrlRoutes } from "./routes/media-import-url.js"
import { mediaUrlImportRoutes } from "./routes/media-url-import.js"
import { transcribeRoutes } from "./routes/transcribe.js"
import { adminCreditsRoutes } from "./ee/routes/admin-credits.js"
import { adminPriceSheetRoutes } from "./ee/routes/admin-price-sheet.js"
import { adminPricingPageRoutes } from "./ee/routes/admin-pricing-page.js"
import { pricingExperimentAdmin } from "./ee/routes/admin-pricing-experiment.js"
import { adminJobsRoutes } from "./ee/routes/admin-jobs.js"
import { adminCastSwapStepsRoutes } from "./ee/routes/admin-cast-swap-steps.js"
import { adminMotionPriceCheckRoutes } from "./ee/routes/admin-motion-price-check.js"
import { adminRemakeFaultsRoutes } from "./ee/routes/admin-remake-faults.js"
import { adminSsoRoutes } from "./ee/routes/admin-sso.js"
import { adminAccountErasureRoutes } from "./ee/routes/admin-account-erasure.js"
import { accountErasureSelfRoutes } from "./ee/routes/account-erasure-self.js"
import { adminLocationRoutes } from "./ee/routes/admin-locations.js"
import { workflowCostRoutes } from "./routes/workflow-costs.js"
import { billingSurfaceRoutes } from "./routes/billing-surface.js"
import { sunoRoutes } from "./routes/suno.js"
import { stripeWebhookRoutes } from "./ee/routes/stripe-webhook.js"
import { billingRoutes } from "./ee/routes/billing.js"
import { pricingPageRoutes } from "./ee/routes/pricing-page.js"
import { connectedInstancesRoutes } from "./ee/routes/connected-instances.js"
import { galleryRoutes } from "./routes/gallery.js"
import { runtimeSurfaceProfile, surfaceProfileFailedToLoad } from "./lib/surface-profile.js"
import { exitOnToolAppSettingsProblems } from "./lib/surface-tool-app-settings.js"
import { loadAvailabilityOverrides } from "./lib/availability-override.js"
import { loadSwitchedOffModels } from "./lib/model-switch.js"
import { configureDeploymentPayer, deploymentPayerActive, payerWebFreeConflict } from "./lib/deployment-payer.js"
import { providerDetailsHidden } from "./lib/provider-details.js"
import { deploymentBillingRoutes } from "./ee/routes/deployment-billing.js"
import { surfaceAvailabilityRoutes } from "./routes/surface-availability.js"
import { editPlanCapabilitiesRoutes } from "./routes/edit-plan-capabilities.js"
import { speakerFramesCapabilitiesRoutes } from "./routes/speaker-frames-capabilities.js"
import { registerEditPlanModeGuard } from "./routes/edit-plan-mode-guard.js"
import { registerSpeakerViewVideoGuard } from "./routes/speaker-view-video-guard.js"
import clipLengthRoutes from "./routes/clip-length.js"
import { userSettingsRoutes } from "./routes/user-settings.js"
import { meRoutes } from "./routes/me.js"
import { meLanesRoutes } from "./routes/me-lanes.js"
import { adminGalleryReportsRoutes } from "./ee/routes/admin-gallery-reports.js"
import { adminGalleryModerationRoutes } from "./ee/routes/admin-gallery-moderation.js"
import { adminCreditAuditRoutes } from "./ee/routes/admin-credit-audit.js"
import { adminCreditAuditLlmRoutes } from "./ee/routes/admin-credit-audit-llm.js"
import { adminCreditAnomalyRoutes } from "./ee/routes/admin-credit-anomalies.js"
import { adminPickerGapsRoutes } from "./ee/routes/admin-picker-gaps.js"
import { adminCopilotGapsRoutes } from "./ee/routes/admin-copilot-gaps.js"
import { adminAppReportsRoutes } from "./ee/routes/admin-app-reports.js"
import { adminAgentSuggestionsRoutes } from "./ee/routes/admin-agent-suggestions.js"
import { adminKieCreditsRoutes } from "./ee/routes/admin-kie-credits.js"
import { adminHostedDeploymentsRoutes } from "./ee/routes/admin-hosted-deployments.js"
import { adminSiteAnalyticsRoutes } from "./ee/routes/admin-site-analytics.js"
import { adminHeaderVersionsRoutes } from "./ee/routes/admin-header-versions.js"
import { adminOnlineUsersRoutes } from "./ee/routes/admin-online-users.js"
import { adminUserSurfacesRoutes } from "./ee/routes/admin-user-surfaces.js"
import { adminUserLookupRoutes } from "./ee/routes/admin-user-lookup.js"
import { adminLanesRoutes } from "./ee/routes/admin-lanes.js"
import { adminPanelsRoutes, registerProviderDetailsPanelRefusal } from "./ee/routes/admin-panels.js"
import { recordPresence } from "./ee/lib/presence-instance.js"
import { recordUserSurface } from "./ee/lib/user-surfaces-instance.js"
import { recordThisEngineEnvironment } from "./ee/lib/engine-environments.js"
import { adminStuckPipelinesRoutes } from "./ee/routes/admin-stuck-pipelines.js"
import { adminMessagesRoutes } from "./ee/routes/admin-messages.js"
import { adminReviewRoutes } from "./ee/routes/admin-review.js"
import { adminSubscriptionHealthRoutes } from "./ee/routes/admin-subscription-health.js"
import { communityRoutes } from "./ee/routes/community.js"
import { adminCommunityRoutes } from "./ee/routes/admin-community.js"
import { keeperRoutes } from "./ee/routes/keepers.js"
import { aiWriterRoutes } from "./routes/ai-writer.js"
import { llmChatRoutes } from "./routes/llm-chat.js"
import { llmSuggestDescriptionRoutes } from "./routes/llm-suggest-description.js"
import { characterPortraitApprovalRoutes } from "./routes/character-portrait-approval.js"
import { characterTrainingRoutes } from "./routes/character-training.js"
import { replicateTrainingWebhookRoutes } from "./routes/replicate-training-webhook.js"
import { webScrapeRoutes } from "./routes/web-scrape.js"
import { siteCaptureRoutes } from "./routes/site-capture.js"
import { metaAdsScrapeRoutes } from "./routes/meta-ads-scrape.js"
import { instagramScrapeRoutes } from "./routes/instagram-scrape.js"
import { reduceRoutes } from "./routes/reduce.js"
import { downloadRoutes } from "./routes/download.js"
import { renderVideoRoutes } from "./routes/render-video.js"
import { sceneGraphAIRoutes } from "./routes/scene-graph-ai.js"
import { afterEffectsAIRoutes } from "./routes/after-effects-ai.js"
import { lottieOverlayAIRoutes } from "./routes/lottie-overlay-ai.js"
import { threeDTitleAIRoutes } from "./routes/three-d-title-ai.js"
import { motionGraphicsAIRoutes } from "./routes/motion-graphics-ai.js"
import { audioIsolationRoutes } from "./routes/audio-isolation.js"
import { audioSeparationRoutes } from "./routes/audio-separation.js"
import { textToDialogueRoutes } from "./routes/text-to-dialogue.js"
import { voiceCloneConsentRoutes } from "./routes/voice-clone-consent.js"
import { imageToTextRoutes } from "./routes/image-to-text.js"
import { describeToPickerRoutes } from "./routes/describe-to-picker.js"
import { textToPickerRoutes } from "./routes/text-to-picker.js"
import { llmStructuredRoutes } from "./routes/llm-structured.js"
import { llmStructuredJobsRoutes } from "./routes/llm-structured-jobs.js"
import { scene3DRoutes } from "./routes/3d-scene.js"
import { scene3DArtifactRoutes } from "./routes/scene3d-artifacts.js"
import { scene3DRevisionEditRoutes } from "./routes/scene3d-revision-edits.js"
import { pro3DRenderRoutes } from "./routes/pro-3d-render.js"
import { scene3DPrivateStore } from "./lib/private-plugins/scene3d-storage.js"
import { shotsRoutes } from "./routes/shots.js"
import { shareRoutes } from "./routes/shares.js"
import { shareCardRoutes } from "./routes/share-card.js"
import { modelsRoutes } from "./routes/models.js"
import { voicesRoutes } from "./routes/voices.js"
import { voiceFavoriteRoutes } from "./routes/voice-favorites.js"
import { voiceLibraryFacetRoutes } from "./routes/voice-library-facets.js"
import { pluginNodeVoicesRoutes } from "./routes/plugin-node-voices.js"
import { houseModelsServedRoutes } from "./routes/house-models-served.js"
import { heygenCatalogRoutes } from "./routes/heygen-catalog.js"
import { voiceCloneRoutes } from "./routes/voice-clones.js"
import { voiceChangerRoutes } from "./routes/voice-changer.js"
import { dubbingRoutes } from "./routes/dubbing.js"
import { dubbingReadRoutes } from "./routes/dubbing-read.js"
import { dubbingLanguageRoutes } from "./routes/dubbing-languages.js"
import { voiceRemixRoutes } from "./routes/voice-remix.js"
import { voiceDesignRoutes } from "./routes/voice-design.js"
import { forcedAlignmentRoutes } from "./routes/forced-alignment.js"
import { shotSequenceRoutes } from "./routes/shot-sequence.js"
import { videoDirectorRoutes } from "./routes/video-director.js"
import { subWorkflowRoutes } from "./routes/sub-workflows.js"
import { workflowExecutionRoutes } from "./routes/workflow-execution.js"
import { workflowRenderFinalRoutes } from "./routes/workflow-render-final.js"
import { webhookTriggerRoutes } from "./routes/webhook-triggers.js"
import { webhookEndpointRoutes } from "./routes/webhook-endpoints.js"
import { pipelinesRoutes } from "./routes/pipelines.js"
import { sceneHelpersRoutes } from "./routes/scene-helpers.js"
import { extendVideoRoutes } from "./routes/extend-video.js"
import { videoRetakeRoutes } from "./routes/video-retake.js"
import { speechToVideoRoutes } from "./routes/speech-to-video.js"
import { aiAvatarRoutes } from "./routes/ai-avatar.js"
import { switchXRoutes } from "./routes/switchx.js"
import { cinematicAvatarRoutes } from "./routes/cinematic-avatar.js"
import { socialMediaFormatRoutes } from "./routes/social-media-format.js"
import { webhookOutputRoutes } from "./routes/webhook-output.js"
import { httpCredentialRoutes } from "./routes/http-credentials.js"
import { presentationRoutes } from "./routes/presentation.js"
import { workflowViewLinkRoutes } from "./routes/workflow-view-links.js"
import { workflowViewRoutes } from "./routes/workflow-views.js"
import { apiTokenRoutes } from "./routes/api-tokens.js"
import { metaCallbackRoutes } from "./routes/meta-callbacks.js"
import { socialAuthRoutes } from "./routes/social-auth.js"
import { nodaroConnectRoutes } from "./routes/nodaro-connect.js"
import { socialPublishRoutes } from "./routes/social-publish.js"
import { scheduledPostsRoutes } from "./routes/scheduled-posts.js"
import { socialCollabInviteRoutes } from "./routes/social-collab-invites.js"
import { socialRecommendedTimeRoutes } from "./routes/social-recommended-time.js"
import { socialCreatorInfoRoutes } from "./routes/social-creator-info.js"
import { telegramWebhookRoutes } from "./routes/telegram-webhook.js"
import { instagramWebhookRoutes } from "./routes/instagram-webhook.js"
import { instagramAutoreplyRoutes } from "./routes/instagram-autoreply.js"
import { telegramChannelRoutes } from "./routes/telegram-channel.js"
import { publishedAppsRoutes } from "./routes/published-apps.js"
import { workflowTemplatesRoutes } from "./routes/workflow-templates.js"
import { appRunnerRoutes } from "./routes/app-runner.js"
import { appRenderFinalRoutes } from "./routes/app-render-final.js"
import { appRunResumeRoutes } from "./routes/app-run-resume.js"
import { componentExecuteRoutes } from "./routes/component-execute.js"
import { ogTagsRoutes } from "./routes/og-tags.js"
import { appAnalyticsRoutes } from "./routes/app-analytics.js"
import { monetizationRoutes } from "./ee/routes/monetization.js"
import { freecutExportRoutes } from "./ee/routes/freecut-export.js"
import { embedRoutes } from "./routes/embed.js"
import { qaCheckRoutes } from "./routes/qa-check.js"
import { imageCriticRoutes } from "./routes/image-critic.js"
import { saveToStorageRoutes } from "./routes/save-to-storage.js"
import { jobsFromUploadRoutes } from "./routes/jobs-from-upload.js"
import { promptHelperRoutes } from "./routes/prompt-helper.js"
import { adminLlmModelsRoutes } from "./ee/routes/admin-llm-models.js"
import { nodeDefaultsRoutes } from "./routes/node-defaults.js"
import { nodesRoutes } from "./routes/nodes.js"
import { pickerCatalogsRoutes } from "./routes/picker-catalogs.js"
import { catalogsRoutes } from "./routes/catalogs.js"
import { oauthRoutes } from "./routes/oauth.js"
import { connectedAppsRoutes } from "./routes/connected-apps.js"
import { registerOauthRegister } from "./routes/oauth-register.js"
import { oauthPluginConnectRoutes, POLL_KEY_HEADER } from "./routes/oauth-plugin-connect.js"
import { ssoRoutes } from "./routes/sso.js"
import { registerWellKnown } from "./routes/well-known.js"
import { registerMcpRoute } from "./routes/mcp.js"
import { adminNodeDefaultsRoutes } from "./ee/routes/admin-node-defaults.js"
import { tutorialsRoutes } from "./routes/tutorials.js"
import { adminTutorialsRoutes } from "./ee/routes/admin-tutorials.js"
import { adminTutorialCategoriesRoutes } from "./ee/routes/admin-tutorial-categories.js"
import { adminClientAppsRoutes } from "./ee/routes/admin-client-apps.js"
import { executionStatsRoutes } from "./routes/execution-stats.js"
import { onboardingRoutes } from "./routes/onboarding.js"
import { setupStatusRoutes } from "./routes/setup-status.js"
import { versionRoutes } from "./routes/version.js"
import { nodaroExclusiveRoutes } from "./routes/nodaro-exclusive.js"
import { providerKeysRoutes } from "./routes/provider-keys.js"
import { openapiRoutes } from "./routes/openapi.js"
import { registerAuthHook } from "./middleware/auth.js"
import { registerInputLinkJudge } from "./middleware/input-links.js"
import { registerNetworkBlockHook } from "./middleware/network-block.js"
import { registerPluginRouteScopeHook } from "./lib/plugin-route-scopes.js"
import { registerPlanRolesDailyLimit } from "./lib/plan-roles-daily-limit.js"
import { registerCastSwapPrevizGate } from "./lib/cast-swap-previz-gate.js"
import { registerCastSwapRoleFaceGate } from "./lib/cast-swap-role-face.js"
import { registerFirstRemakeEstimateHook } from "./ee/lib/first-remake-offer.js"
import { registerVideoRemakeQuoteAnswerHook } from "./ee/lib/video-remake-estimate-answer.js"
import { registerTokenWorkflowScopeGuard } from "./middleware/token-workflow-scope.js"
import { registerSequenceExecutionGuard } from "./middleware/sequence-execution-guard.js"
import { registerVideoAnalysisAccess } from "./middleware/video-analysis-access.js"
import { registerRetiredVideoProviderHook } from "./middleware/retired-video-provider.js"
import { registerServerOnlyBodyKeysHook } from "./middleware/server-only-body-keys.js"
import { registerNodaroMotionEngineHook } from "./middleware/nodaro-motion-engine.js"
import { registerVideoRemakeQualityHook } from "./middleware/video-remake-quality.js"
import { registerVideoRemakeDefaultsHook } from "./middleware/video-remake-defaults.js"
import { videoRemakeRewriteUrl } from "./lib/video-remake-paths.js"
import { registerNodaroMotionPulseAudioHook } from "./middleware/nodaro-motion-pulse-audio.js"
import { registerNodaroMotionPrismReferenceAudioHook } from "./middleware/nodaro-motion-prism-reference-audio.js"
import { registerNodaroMotionPulseReferenceAudioHook } from "./middleware/nodaro-motion-pulse-reference-audio.js"
import { registerOrgsContextHook } from "./lib/orgs-context.js"
import { registerBillingContextHook } from "./lib/billing-context.js"
import { registerMcpHostFilter } from "./middleware/mcp-host-filter.js"
import { rateLimitKeyGenerator } from "./lib/rate-limit-key.js"
import rateLimit from "@fastify/rate-limit"
import formbody from "@fastify/formbody"
import { installTolerantJsonParser } from "./lib/tolerant-json-parser.js"
import { registerInternalErrorSanitizer, registerErrorTelemetry, registerRefusalErrorHandler } from "./lib/http-errors.js"

/** Rate-limit key derivation (`lib/rate-limit-key.ts`), re-exported for its tests. */
export { rateLimitKeyGenerator }

export async function buildApp() {
  // Load any deployment-supplied overlay BEFORE routes/workers so its egress
  // decorator, billing provider, prompt policies and catalog/person packs are
  // registered before first use. No-op + byte-identical when
  // NODARO_OVERLAY_PACKAGE is unset (spec §7.2 / G1). Fatal (exit 1) if a named
  // overlay fails to load.
  await loadOverlay()
  await loadContentGuard()
  await loadPurchasePolicyIfCloud()

  // Mainline prompt policies run AFTER the overlay's (registration order):
  // the minor-age floor is a platform safety invariant, not deployment content.
  registerMainlinePromptPolicies()
  useProviderSafetySettings()

  // SAI-4 / H8 — fail closed. If a surface profile was configured but did not
  // load, refuse to boot rather than silently serving the un-narrowed mainline
  // (email login, Nodaro brand, un-denied nodes/models, public gallery). The
  // check is exact: parseSurfaceProfile returns SURFACE_PROFILE_DEFAULT by
  // identity ONLY on a load failure. Inert on mainline (env unset) and in
  // community (gate closed).
  if (surfaceProfileFailedToLoad()) {
    console.error(
      "[surface-profile] FATAL: NODARO_SURFACE_PROFILE is set but did not load " +
        "(unreadable @file, invalid JSON, or failed validation). Refusing to boot a " +
        "narrowing deployment mainline-open. Fix the profile and redeploy.",
    )
    process.exit(1)
  }

  // The deployment's own words for its mini apps and clips for its header's
  // tiles (`toolApps.words`, `toolApps.clips`): any problem, an app or tile
  // this build does not know included, refuses the boot of every process
  // that builds the app. Inert unless one of the two is set.
  exitOnToolAppSettingsProblems()

  // B5: warm the admin availability-override cache. Non-blocking by design —
  // a dead settings DB must not hang boot; until the read lands, requests
  // serve the surface profile's FACTORY set (the deployment's safe baseline,
  // same guarantee class as the 60s TTL drift between sibling instances).
  await loadAvailabilityOverrides()
  // The admin's model switch (model_pricing.is_enabled) — the fourth layer of
  // the same funnel, warmed the same way: kicked, never awaited.
  await loadSwitchedOffModels()

  // Deployment payer (item 9) — BLOCKING and fail-loud, the opposite
  // posture from the availability warm above: a payer that is configured but
  // does not resolve means every job this boot accepted would silently bill
  // requesters the deployment promised to cover — refuse to boot instead.
  // Inert (zero queries) when `billing.payerAccount` is absent.
  const payerBoot = await configureDeploymentPayer()
  if (!payerBoot.ok) {
    console.error(
      // The fixed half no longer says "did not resolve": this branch also
      // carries a payer that resolved but could not be brought up (an
      // unwritable settings row, an unreadable grade). `reason` names which.
      `[deployment-payer] FATAL: billing.payerAccount is configured but could not be brought up — ${payerBoot.reason}. ` +
        "Refusing to boot a deployment-payer instance requester-billed. Fix the profile (or the payer account) and redeploy.",
    )
    process.exit(1)
  }

  // B5 — under a payer the spend pool resolves at the PAYER's tier, and a card
  // top-up turns a free payer into `payg`. With PAYG_WEB_BLOCK_ENABLED on, that
  // combination refuses EVERY browser-session run on the instance against a
  // free pool of zero — credits bought, nothing runnable, and no error naming
  // the cause. Latent while the flag is off; refuse rather than let the day
  // someone sets it be the day the instance dies. (The other refusal, a
  // `deployment_payer_settings` write that did not land, lives INSIDE
  // configureDeploymentPayer above — it must land before anything trusts the
  // row migration 381's RLS helper reads.)
  const payerWebFree = payerWebFreeConflict(config.PAYG_WEB_BLOCK_ENABLED)
  if (payerWebFree) {
    console.error(`[deployment-payer] FATAL: ${payerWebFree}`)
    process.exit(1)
  }

  const app = Fastify({
    // Same defaults as `logger: true`, plus a req serializer that redacts
    // OAuth secrets (code/state/access_token query values) out of logged
    // URLs — with the plain default, every /v1/social/callback hit wrote a
    // live authorization code into the deployment logs (lib/log-redaction.ts).
    // Credentials a line logs outside the serializer (the multipart parser's options) are censored too.
    logger: { serializers: { req: requestLogSerializer }, redact: LOG_REDACT },
    // A request id unique across replicas and restarts. Fastify's default is
    // `req-<n>`, a per-process counter: two replicas hand out the same id, and
    // the content rights ledger keys a spend's retry on it (`rights_events.
    // request_id`, lib/content-rights.ts) — a shared id would let one request
    // pass as another's retry.
    genReqId: () => randomUUID(),
    // ...and the server's own, never a caller's: a `request-id` header is not
    // honored (Fastify 5's default, pinned here because the ledger depends on
    // it — a caller naming its own id could replay a spend as its "retry").
    requestIdHeader: false,
    bodyLimit: 1_048_576, // 1 MB for JSON endpoints
    // How long a request may take to arrive (headers + body); never bounds a
    // response. connectionTimeout and handlerTimeout stay off: both would cut
    // live streams (a silent GET /mcp, SSE). See lib/request-timeout.ts.
    ...requestTimeoutServerOptions(config.HTTP_REQUEST_TIMEOUT_MS),
    // Default is 100 chars per path param. Our HMAC-signed upload-page
    // tokens (`/v1/upload-page/:token`, a link minted before they moved to the fragment) are ~330 chars (base64url-encoded
    // JSON payload + signature), and routes with longer params 404 as
    // "Route not found" with the default. Bump to a generous 4 KB so any
    // signed-token route works. Same applies to `:token` in upload-proxy
    // and any future signed-token URLs.
    maxParamLength: 4096,
    // Video Remake's silent aliases (lib/video-remake-paths.ts): the admin
    // settings' former prefix, and the product's routes while the loaded Cast
    // Swap engine serves only their former prefix.
    rewriteUrl: videoRemakeRewriteUrl,
  })

  // Every route's pricing chain, as registered: POST /v1/quote prices a node a
  // deployment's own module runs with the chain that route attached
  // (lib/route-pricing-registry.ts). Before any route, so none is missed.
  const routePricing = createRoutePricingRegistry()
  app.addHook("onRoute", routePricing.note)
  app.decorate("routePricingOf", routePricing.pricingOf)

  // Concurrency lanes: every route handler runs in a request scope, so the
  // provider and LLM funnels inside it know whose request it is, how long it
  // may wait for a slot and when its client left (lib/concurrency-lanes/
  // request-scope.ts). An onRoute hook: before any plugin or route registers.
  installLaneRequestScope(app)
  // One log line for each request cut by the request timeout above.
  installRequestTimeoutLog(app)
  // The upload memory budget of this process, and where its size came from (lib/upload-buffer-budget.ts).
  app.log.info(describeUploadBufferBudget())
  const uploadBudgetWarning = uploadBufferBudgetWarning()
  if (uploadBudgetWarning) app.log.warn(uploadBudgetWarning)

  // A refusal that escapes a route (a plugin route that lets a toolkit
  // refusal propagate, or the voice lock's own error) answers as itself:
  // `{ error: { code, message } }` with its 4xx. Everything else falls through
  // to Fastify's default handler unchanged. Before any plugin or route
  // registers: a route keeps the error handler of the moment it registered.
  registerRefusalErrorHandler(app)
  // Before the auth hook, so everything after it runs inside the scope.
  registerRequestUserScope(app)

  // application/x-www-form-urlencoded body parser — required by OAuth-spec
  // clients (Claude.ai etc.) that POST to /v1/oauth/token with form-encoded
  // bodies per RFC 6749 §3.2. Without this, Fastify's default JSON parser
  // drops the body and Zod sees undefined fields.
  await app.register(formbody)

  // Tolerant root-level application/json parser: an empty body with a JSON
  // content-type parses to `undefined` instead of 400 (the SDK sets the header
  // on bodyless writes), and bodied requests parse normally even when the edge
  // forwards them chunked (no content-length). Replaces the old header-stripping
  // onRequest hook, which equated "no content-length" with "no body" and 415'd
  // every JSON write when the edge switched to chunked forwarding (2026-07-17
  // outage). The Stripe/Replicate webhook parsers stay scoped via app.register()
  // and override this only for their own routes. See the helper's doc comment.
  installTolerantJsonParser(app)

  // Global backstop: strip raw error detail from any `internal_error` 500 body
  // (logging the original server-side) unless the route used `sendInternalError`.
  // Guarantees no route can leak a raw DB/provider message just by forgetting
  // the helper. Registered early so it applies to every route below.
  registerInternalErrorSanitizer(app)

  // Server-error telemetry: uncaught route throws (Fastify default handler
  // path) are reported into `app_reports` (kind "internal-error") so they
  // surface at /admin/app-reports; sendInternalError + the sanitizer net
  // report their own paths. Observability only — never alters a response.
  registerErrorTelemetry(app)

  // Claude.ai MCP UI iframes get a per-instance sandbox subdomain on
  // claudemcpcontent.com. Origins look like
  // `https://d603a1e129f461a456764f10cd89c6fb.claudemcpcontent.com` —
  // 32-char hex prefix. Match the whole family with one regex so widgets
  // (e.g. upload-image) can fetch our backend without each iframe origin
  // being separately allowlisted. Only pages served from this domain are
  // legit MCP widgets, so granting CORS broadly is safe — Bearer auth /
  // upload tokens still gate protected routes.
  const CLAUDE_MCP_IFRAME_RE = /^https:\/\/[a-f0-9]+\.claudemcpcontent\.com$/

  await app.register(cors, buildCorsOptions(CLAUDE_MCP_IFRAME_RE))

  // Restrict mcp.*.nodaro.ai to MCP-only paths (404s anything else).
  // Registered BEFORE the auth hook so 404'd requests don't waste a DB lookup.
  registerMcpHostFilter(app)

  // Rate limiter — opt-in per-route via { config: { rateLimit: {...} } }.
  // Currently used by /v1/oauth/register (10/min/IP) to mitigate unauthenticated
  // DCR abuse. Other routes don't apply rate limiting unless they declare it.
  // In-memory store; switch to Redis when we add multi-replica scale.
  await app.register(rateLimit, {
    global: false,
    keyGenerator: rateLimitKeyGenerator,
    errorResponseBuilder: (_req, context) => ({
      statusCode: 429,
      error: {
        code: "rate_limit_exceeded",
        message: `Too many requests. Retry in ${Math.ceil(context.ttl / 1000)}s.`,
      },
    }),
  })

  registerAuthHook(app)
  // The keys a route keeps the server's own measurements under are never a
  // caller's: dropped from every body from outside before any route reads it.
  registerServerOnlyBodyKeysHook(app)
  // Admin network blocks: browser sessions from a blocked network (after auth,
  // so an admin is recognised and never refused). Inert without an admin panel.
  registerNetworkBlockHook(app)
  // Media inputs given as links to other sites, where the deployment makes them
  // follow its link-import switch (`imports.inputLinks`, lib/input-links.ts):
  // judged before every route's own preHandlers — its credit guard, its probes,
  // its holds. Inert (one env read) on a deployment that has not set it.
  registerInputLinkJudge(app)
  // The agent-started editor run a job request names (lib/editor-agent-run.ts): checked
  // before every route's own preHandlers, so the job's provenance and its hold know it.
  // Inert (no read) without the header, and where no verifier is registered.
  registerEditorAgentRunHook(app)
  // Who is signed in right now, for the admin list (ee/lib/presence.ts): after
  // the response, in the background, at most one note per user and surface per
  // 30 s. Only where an admin panel can show it.
  if (hasAdmin()) app.addHook("onResponse", async (req, reply) => recordPresence(req, reply.statusCode))
  // The same note, kept for good: which surfaces each account has used (migration 607).
  if (hasAdmin()) app.addHook("onResponse", async (req, reply) => recordUserSurface(req, reply.statusCode))
  // A brand-new account's first signed-in request joins its browser's signed-out
  // steps of that day, as counts only (ee/funnel/join.ts): after the response,
  // never awaited by it. Cloud only, loaded only there.
  if (hasCredits()) (await import("./ee/funnel/join.js")).registerNewAccountJoin(app)
  if (hasCredits()) (await import("./ee/funnel/active-account.js")).registerActiveAccounts(app)
  // App-token scopes for routes a private plugin serves (it cannot see the grant).
  registerPluginRouteScopeHook(app)
  // An account's daily allowance of Video Remake's role planning (a free route the engine serves).
  registerPlanRolesDailyLimit(app)
  // A Video Remake body that states a 3D previz clip never reaches an engine that would drop the key.
  registerCastSwapPrevizGate(app)
  // Likewise a person role asking to keep its own face (`face: "original"`), which an engine from before the Face chip ignores.
  registerCastSwapRoleFaceGate(app)
  // "First Remake on us": a Video Remake quote says what the offer would cover (Cloud).
  if (hasCredits()) registerFirstRemakeEstimateHook(app)
  // A Video Remake quote names the size delivered, never how it is made, whichever engine answered it (Cloud).
  if (hasCredits()) registerVideoRemakeQuoteAnswerHook(app)
  // A personal API key limited to some workflows reaches only the routes that
  // declare which workflow they touch (`config.workflowScope`); everything
  // else refuses it. Before every route's own preHandlers (creditGuard among
  // them), so a refused run reserves nothing.
  registerTokenWorkflowScopeGuard(app)
  registerSequenceExecutionGuard(app)
  // A retired video model id in a request body runs as the model it became
  // (RETIRED_VIDEO_PROVIDERS), before any route prices or validates it.
  registerRetiredVideoProviderHook(app)
  registerVideoAnalysisAccess(app)
  // A Video Remake run or quote naming its engine by any id (public, earlier
  // or internal) reaches the plugin's route as the internal id every engine takes.
  registerNodaroMotionEngineHook(app)
  registerVideoRemakeDefaultsHook(app)
  // Its Quality choice (`quality: "full" | "economy"`) reaches only an engine that takes it; any other would refuse the value.
  registerVideoRemakeQualityHook(app)
  // A direct Video Remake run's Pulse audio is the admin's setting, never the caller's
  // (a trend run keeps the one its trend composed).
  registerNodaroMotionPulseAudioHook(app)
  // Then its Pulse reference audio, which reads the run's audio out as that hook left it (so it must come after it).
  registerNodaroMotionPulseReferenceAudioHook(app)
  // Likewise its Prism reference audio (a trend run keeps the one its trend composed).
  registerNodaroMotionPrismReferenceAudioHook(app)

  // Workspace context — AFTER the auth hook, which is what resolves the
  // identity this validates against. A no-op unless organizations are
  // enabled AND a private plugin provides the orgs service.
  registerOrgsContextHook(app)
  // P14: the per-request payer resolve point. MUST follow the orgs-context
  // hook — rung 2 reads the req.workspaceId it validates.
  registerBillingContextHook(app)
  // POST /v1/edit-plan refuses an unknown or undeclared Edit Plan mode before
  // the credit guard (decided 2026-10-06). An onRoute hook, so it must precede
  // every route: it reaches the plugin's route and the self-host shim alike.
  registerEditPlanModeGuard(app)
  // POST /v1/speaker-view takes a `videoUrl` instead of an `edl` (decided
  // 2026-10-11): the guard measures the clip once and rewrites the body into the
  // one-clip edit the plugin already reads, for the plugin and the shim alike.
  registerSpeakerViewVideoGuard(app)

  await app.register(healthRoutes)
  await app.register(projectRoutes)
  await app.register(generationSessionRoutes)
  await app.register(trashRoutes)
  await app.register(workflowRoutes)
  await app.register(jobRoutes)
  await app.register(mcpConversationRoutes)
  await app.register(jobRatingRoutes)
  await app.register(generateImageRoutes)
  await app.register(editImageRoutes)
  await app.register(imageToImageRoutes)
  await app.register(generateVideoRoutes)
  await app.register(videoToVideoRoutes)
  await app.register(textToVideoRoutes)
  await app.register(lipSyncRoutes)
  await app.register(videoDepthRoutes)
  await app.register(textToSpeechRoutes)
  await app.register(generateScriptRoutes)
  await app.register(combineVideosRoutes)
  await app.register(applyEdlRoutes)
  await app.register(usecaseRunRoutes)
  await app.register(usecaseContinueRoutes)
  await app.register(podcastPackRoutes)
  await app.register(imageCollageRoutes)
  await app.register(imageOverlayRoutes)
  await app.register(fontRoutes)
  await app.register(siteAssetRoutes)
  await app.register(imageOverlayPlacementRoutes)
  await app.register(assembleNarratedVideoRoutes)
  await app.register(referenceSheetRoutes)
  await app.register(referenceBoardRoutes)
  await app.register(mergeVideoAudioRoutes)
  await app.register(videoSfxRoutes)
  // video-analysis route moved to @nodaroai/cloud-plugins — it registers via
  // loadPrivatePlugins({ app }) below (POST /v1/video-analysis + /probe).
  await app.register(trimAudioRoutes)
  await app.register(trimVideoRoutes)
  await app.register(extractFrameRoutes)
  await app.register(resizeVideoRoutes)
  await app.register(adjustVolumeRoutes)
  await app.register(audioFxRoutes)
  await app.register(pitchTempoRoutes)
  await app.register(speedRampRoutes)
  await app.register(loopVideoRoutes)
  await app.register(fadeVideoRoutes)
  await app.register(videoOverlayRoutes)
  await app.register(stillToVideoRoutes)
  await app.register(slideshowRoutes)
  await app.register(transcodeVideoRoutes)
  await app.register(addCaptionsRoutes)
  await app.register(mixAudioRoutes)
  await app.register(combineAudioRoutes)
  await app.register(splitMediaRoutes)
  await app.register(extractAudioRoutes)
  await app.register(silenceDetectRoutes)
  await app.register(audioSyncRoutes)
  for (const route of Object.values(UNIT_ROUTES)) await app.register(route)
  await app.register(generateMusicRoutes)
  await app.register(uploadRoutes)
  await app.register(largeUploadRoutes)
  await app.register(uploadLimitsRoutes)
  await app.register(uploadByKeyRoutes)
  await app.register(imageSizesRoutes)
  await app.register(uploadProxyRoutes)
  await app.register(uploadHandoffRoutes)
  await app.register(uploadLinkLargeRoutes)
  await app.register(mediaProcessRoutes)
  await app.register(mediaDiscardRoutes)
  await app.register(youtubeAudioRoutes)
  await app.register(developerAppRoutes)
  await app.register(downloadVideoRoutes)
  await app.register(videoMetadataRoutes)
  await app.register(contentRightsRoutes)
  await app.register(contentComplaintsRoutes)
  await app.register(counterNoticesRoutes)
  await app.register(extractYouTubeAudioRoutes)
  await app.register(textToAudioRoutes)
  await app.register(imageProxyRoutes)
  await app.register(generateCharacterRoutes)
  await app.register(generateFaceRoutes)
  await app.register(generateCharacterAssetRoutes)
  await app.register(generateCharacterMotionRoutes)
  await app.register(splitImageRoutes)
  await app.register(characterRoutes)
  await app.register(faceRoutes)
  await app.register(objectRoutes)
  await app.register(objectRestoreRoutes)
  await app.register(objectMainImageApprovalRoutes)
  await app.register(objectLlmCaptionRoutes)
  await app.register(generateObjectAssetRoutes)
  await app.register(generateObjectRoutes)
  await app.register(generateObjectMotionRoutes)
  await app.register(creatureRoutes)
  await app.register(creatureRestoreRoutes)
  await app.register(creatureMainImageApprovalRoutes)
  await app.register(creatureLlmCaptionRoutes)
  await app.register(generateCreatureRoutes)
  await app.register(generateCreatureAssetRoutes)
  await app.register(generateCreatureMotionRoutes)
  await app.register(locationRoutes)
  await app.register(nodePresetRoutes)
  await app.register(savedPostRoutes)
  // Collections (migration 462): every edition — the caps come from the tier on
  // Nodaro Cloud and from two env ceilings elsewhere.
  await app.register(collectionRoutes)
  // Colour palettes and moodboards (migration 522): every edition. A generate-
  // image direction names one (`palette:<id>` / `moodboard:<id>`).
  await app.register(paletteRoutes)
  await app.register(moodboardRoutes)
  // The two collection nodes (Save to Collection, Read Collection): sync-HTTP routes over the same store.
  await app.register(collectionNodeRoutes)
  await app.register(socialPostReadRoutes)
  await app.register(nodePresetGroupRoutes)
  await app.register(promptSnippetRoutes)
  await app.register(locationRestoreRoutes)
  await app.register(locationMainImageApprovalRoutes)
  await app.register(locationLlmCaptionRoutes)
  await app.register(generateLocationRoutes)
  await app.register(generateLocationAssetRoutes)
  await app.register(generateSurroundContinuationRoutes)
  await app.register(generateLocationMotionRoutes)
  if (hasAdmin()) await app.register(journeyRoutes)
  if (hasAdmin()) await app.register(adminJourneyRoutes)
  if (hasAdmin()) await app.register(adminFunnelRoutes)
  if (hasAdmin()) await app.register(adminJourneySourcesRoutes)
  // How the privacy popup was shown and answered, per version (Admin → Site analytics). Cloud only, like the count route it reads.
  if (hasAdmin() && hasCredits()) await app.register(adminConsentCountsRoutes)
  if (hasAdmin()) await app.register(adminUserDashboardRoutes)
  // The money parts of the per-user dashboard: Cloud only, like every credit route.
  if (hasAdmin() && hasCredits()) await app.register(adminUserMoneyRoutes)
  // Admin → Payment checks: each purchase's path through the purchase-lock rules, and releasing a lock. Cloud only.
  if (hasAdmin() && hasCredits()) await app.register(adminPaymentChecksRoutes)
  // The customer numbers, an organization's page, and what a person may ask for (ee/analytics).
  if (hasAdmin() && hasCredits() && !deploymentPayerActive()) await app.register(adminAnalyticsRoutes)
  if (hasAdmin() && hasCredits() && !deploymentPayerActive()) await app.register(adminOrganizationViewRoutes)
  if (hasAdmin() && hasCredits() && !deploymentPayerActive()) await app.register(adminWeeklyRoutes)
  if (hasAdmin() && hasCredits() && !deploymentPayerActive()) await app.register(adminAssistantRoutes)
  if (hasAdmin() && hasCredits() && !deploymentPayerActive()) await app.register(adminNumbersKeysRoutes)
  if (hasAdmin()) await app.register(adminSettingsRoutes)
  if (hasAdmin()) await app.register(adminImportSourcesRoutes)
  if (hasAdmin()) await app.register(adminImportShareRoutes)
  if (hasAdmin()) await app.register(adminContentRestrictionsRoutes)
  if (hasAdmin()) await app.register(adminComplaintsRoutes)
  if (hasAdmin()) await app.register(adminCounterNoticesRoutes)
  if (hasAdmin()) await app.register(adminRepeatInfringersRoutes)
  if (hasAdmin()) await app.register(adminAvailabilityRoutes)
  await app.register(motionTransferRoutes)
  await app.register(videoUpscaleRoutes)
  await app.register(faceSwapRoutes)
  await app.register(generateMaskRoutes)
  await app.register(videoMaskRoutes)
  await app.register(maskCompositeRoutes)
  await app.register(maskEraseRoutes)
  await app.register(maskOutlineRoutes)
  await app.register(videoFaceMeshRoutes)
  await app.register(videoSceneCutsRoutes)
  await app.register(statsRoutes)
  await app.register(executionStatsRoutes)
  await app.register(cancelJobsRoutes)
  // R33: ask the database for the metered LLM schema once at boot, so metered
  // pricing turns on as soon as it is confirmed (tier pricing until then).
  // Under the rollback metered pricing is off whatever the schema: no probe.
  if (hasCredits() && !config.LLM_TIER_PRICING_ROLLBACK) warmLlmMeteredSchemaGate()
  if (hasCredits()) await app.register(creditsRoutes)
  if (hasCredits()) await app.register(ugcQuoteRoutes)
  if (hasCredits()) await app.register(useCaseFeeRoutes)
  if (hasCredits()) await registerCreditsBalanceRoutes(app)
  if (hasCredits()) await registerCopilotRoutes(app)
  if (hasCredits()) await app.register(claimSignupGrantRoutes)
  if (hasCredits()) await app.register(welcomeOfferRoutes)
  // The accessibility statement's report form (Cloud: the statement is Nodaro's own).
  if (hasCredits()) await app.register(accessibilityReportRoutes)
  if (hasCredits()) for (const route of Object.values(UNIT_EE_ROUTES)) await app.register(route)
  // Marketing-email consent prompt + Loops sync (Cloud-only).
  if (hasCredits()) await app.register(consentRoutes)
  // Which privacy choices a visitor is asked for (public; the shared header reads it).
  if (hasCredits()) await app.register(consentRegionRoutes)
  // How the privacy popup is shown and answered, counted anonymously (public; the shared header sends it).
  if (hasCredits()) await app.register(consentCountRoutes)
  // The visitor steps of the Nodaro sites, counted once a day without knowing who (public; the sites send them).
  if (hasCredits()) await app.register(siteStepRoutes)
  // Where an account signed up, written once from its sign-up page (signed-in browser session only).
  if (hasCredits()) await app.register(profileSignupOriginRoutes)
  // Trends: the public catalog and trend runs (Cast Swap recipes; ee/lib/trends).
  if (hasCredits()) await app.register(trendRoutes)
  // Video Remake: whether people choose a direct run's style per engine (public; the admin's setting).
  if (hasCredits()) await app.register(castSwapStyleChoiceRoutes)
  // Video Remake: whether a Video Remake page shows its Advanced options (public; the admin's setting, a page option only).
  if (hasCredits()) await app.register(castSwapAdvancedRoutes)
  // Video Remake: the art styles its picker offers, each with its preview clip (public; a catalog read).
  if (hasCredits()) await app.register(castSwapArtStylesRoutes)
  if (hasCredits()) await app.register(videoRemakePreviewsRoutes)
  // Video Remake: a finished run's original and result in one video, rendered in the background (owner or admin; free).
  if (hasCredits()) await app.register(videoRemakeSideBySideRoutes)
  // Trends admin: build, test, promote admin runs to examples, publish (engine check per environment).
  if (hasAdmin() && hasCredits()) await app.register(adminTrendsRoutes)
  // Trend Radar: the daily run's candidate queue and settings (admin session only; the cron's tick).
  if (hasAdmin() && hasCredits()) await app.register(trendRadarRoutes)
// Video Remake (Cast Swap): the admin's face masking per engine, read by the engine through tk.settings.
if (hasAdmin() && hasCredits()) await app.register(adminNodaroMotionRoutes)
// Admin → Video route: per-model routing of the Seedance 2.x family (ee/routes/admin-video-route.ts).
// Where provider details are hidden (lib/provider-details.ts) only the held settlements are
// served, to platform operators (their list and the decision on one): nothing else can make it.
if (hasAdmin() && hasCredits()) await app.register(providerDetailsHidden() ? adminVideoRouteHoldRoutes : adminVideoRouteRoutes)
// The standalone orchestrator admits a routable video job through this process (it loads no plugin).
if (hasCredits()) await app.register(videoRouteInternalRoutes)
// …and an image job's route admission the same way (ee/billing/image-route-admission.ts).
if (hasCredits()) await app.register(imageRouteInternalRoutes)
  // Provider content filters, per model (admin read; platform operator write). Not served
  // where provider details are hidden: the page names the providers and their parameters.
  if (hasAdmin() && !providerDetailsHidden()) await app.register(adminProviderSafetyRoutes)
  // Admin → Content Check: its settings for this environment (admin read; platform operator write) and its reports.
  if (hasAdmin()) await app.register(adminContentCheckRoutes)
  // Which models an admin forced the filter on for: the node checkbox shows it.
  await app.register(providerSafetyLocksRoutes)
  // The review surface only means something where the grant exists.
  if (hasCredits()) await app.register(adminFreeGrantRoutes)
  // The Users page's linked-account marking rides on the same clusters RPC.
  if (hasCredits()) await app.register(adminUsersLinkageRoutes)
  if (hasAdmin()) await app.register(adminAccessRoutes)
  if (hasAdmin()) await app.register(adminRoutes)
  // The price list: list, create or update a row, switch, delete (its history: admin-price-sheet.ts).
  if (hasAdmin()) await app.register(adminModelPricingRoutes)
  if (hasAdmin()) await app.register(adminJobsRoutes)
  if (hasAdmin()) await app.register(adminCastSwapStepsRoutes)
  // The Motion price check: every Video Remake run's holds, charges and step costs (credits: the hold ledger).
  // Not served where provider details are hidden: the step costs are what the platform paid.
  if (!providerDetailsHidden()) {
    if (hasAdmin() && hasCredits()) await app.register(adminMotionPriceCheckRoutes)
  }
  // The Remake faults list: every Video Remake run that recorded a fault (Video Remake exists only where credits do).
  if (hasAdmin() && hasCredits()) await app.register(adminRemakeFaultsRoutes)
  if (hasAdmin()) await app.register(adminSsoRoutes)
  // Deleting an account and all it holds, for good (a GDPR erasure request).
  if (hasAdmin()) await app.register(adminAccountErasureRoutes)
  // Deleting your own account and everything in it (Settings, Danger zone). The erase engine is ee: Business and Cloud.
  if (hasAdmin()) await app.register(accountErasureSelfRoutes)
  if (hasAdmin()) await app.register(adminLocationRoutes)
  await app.register(libraryRoutes)
  // Favorites on library files, and the combined favorites list + picker-option
  // favorites (migration 688; every edition — lib/favorites-tables.ts).
  await app.register(libraryFavoriteRoutes)
  await app.register(favoritesRoutes)
  await app.register(storageStatusRoutes)
  await app.register(profileAttributionRoutes)
  await app.register(mediaDeleteRoutes)
  await app.register(mediaImportUrlRoutes)
  await app.register(clipLengthRoutes)
  await app.register(mediaUrlImportRoutes)
  await app.register(transcribeRoutes)
  if (hasCredits()) await app.register(adminCreditsRoutes)  // CreditsService + TIER_CREDITS
  // The price sheet: price-list history, revert, the admin lock, plan yields.
  if (hasAdmin() && hasCredits()) await app.register(adminPriceSheetRoutes)
  // Admin → Pricing page: the pricing block's content, its live figures and its history.
  if (hasAdmin() && hasCredits()) await app.register(adminPricingPageRoutes)
  if (hasAdmin() && hasCredits()) await app.register(pricingExperimentAdmin)
  await app.register(workflowCostRoutes)
  // B2: core billing surface/account routes (all editions — none provider is inert).
  await app.register(billingSurfaceRoutes)
  // B2: register the credit-bearing billing provider in cloud (no-op otherwise).
  // Dynamic import inside the shim keeps ee/ out of community/business bundles.
  await registerNodaroCloudBillingProvider()
  await app.register(sunoRoutes)
  if (hasCredits()) await app.register(stripeWebhookRoutes)
  if (hasCredits()) await app.register(billingRoutes)
  // The pricing page's data (public): plans, packs, the cards' models and the full table, from what charges.
  if (hasCredits()) await app.register(pricingPageRoutes)
  // Track A — the billing account's own routes. REGISTRATION IS THE REAL GATE:
  // on any deployment without a `billing.payerAccount` these paths do not
  // exist, so the whole surface (the only place in the product that renders
  // Nodaro's real balance or spends a card) is absent rather than forbidden.
  // `requireDeploymentPayer` guards each route as well — a guard that can be
  // mounted anywhere must be safe anywhere — but this line is what makes the
  // feature inert on mainline (R2).
  if (hasCredits() && deploymentPayerActive()) await app.register(deploymentBillingRoutes)
  // Community cloud-connect containment surface (Phase 4a) — flag-gated with
  // the DCR branch so the whole feature appears/disappears together.
  if (hasCredits() && config.COMMUNITY_CONNECT_ENABLED) await app.register(connectedInstancesRoutes)
  // Surface profile (B1): a deployment that hides gallery must not register the
  // public /v1/gallery route either — a hidden nav entry over a live public
  // route is a decorative-only deny.
  if (!runtimeSurfaceProfile().nav.hide.includes("gallery")) await app.register(galleryRoutes)
  await app.register(userSettingsRoutes)
  await app.register(meRoutes)
  await app.register(meLanesRoutes)
  if (hasAdmin()) await app.register(adminGalleryReportsRoutes)
  if (hasAdmin()) await app.register(adminGalleryModerationRoutes)
  // The credit audit (charge against provider cost) and the anomalies list (charge against what
  // the provider billed) are not served where provider details are hidden (lib/provider-details.ts).
  if (hasAdmin() && !providerDetailsHidden()) await app.register(adminCreditAuditRoutes)
  if (hasAdmin() && !providerDetailsHidden()) await app.register(adminCreditAuditLlmRoutes)
  if (hasAdmin() && !providerDetailsHidden()) await app.register(adminCreditAnomalyRoutes)
  if (hasAdmin()) await app.register(adminPickerGapsRoutes)
  if (hasAdmin()) await app.register(adminCopilotGapsRoutes)
  if (hasAdmin()) await app.register(adminAppReportsRoutes)
  if (hasAdmin()) await app.register(adminAgentSuggestionsRoutes)
  // The provider account's balance: not served where provider details are hidden.
  if (hasAdmin() && !providerDetailsHidden()) await app.register(adminKieCreditsRoutes)
  if (hasAdmin()) await app.register(adminHostedDeploymentsRoutes)
  if (hasAdmin()) await app.register(adminSiteAnalyticsRoutes)
  // The shared header's versions across Nodaro's own products: the platform's fleet, so Cloud only.
  if (isCloud()) await app.register(adminHeaderVersionsRoutes)
  if (hasAdmin()) await app.register(adminOnlineUsersRoutes)
  // The surfaces each account has used, kept for good (migration 607): the durable sibling of the list above.
  if (hasAdmin()) await app.register(adminUserSurfacesRoutes)
  // The admin pickers' accounts: search, by address, by id, the admins (never the whole table).
  if (hasAdmin()) await app.register(adminUserLookupRoutes)
  // Concurrency lanes: the switch in every edition with an admin; sizes and ceilings on Cloud (the route checks).
  if (hasAdmin()) await app.register(adminLanesRoutes)
  // The admin panels the loaded plugins declare (empty where none does): the admin site's nav entry and page for each.
  if (hasAdmin()) await app.register(adminPanelsRoutes)
  // Where provider details are hidden at boot, a panel marked as showing them is not served either: its
  // route answers not found. Added before the plugins register their routes (loadPrivatePlugins below).
  if (hasAdmin()) registerProviderDetailsPanelRefusal(app)
  if (hasAdmin()) await app.register(adminStuckPipelinesRoutes)
  if (hasAdmin()) await app.register(adminMessagesRoutes)
  if (hasAdmin()) await app.register(adminReviewRoutes)
  if (hasCredits()) await app.register(adminSubscriptionHealthRoutes)  // getStripe + TIER_CREDITS
  if (isMultiUser()) await app.register(communityRoutes)
  if (isMultiUser()) await app.register(adminCommunityRoutes)
  // Nodaro Keepers: the shared catalog of the four item kinds (migration 566),
  // copied through the community clone rule — the same editions as sharing.
  if (isMultiUser()) await app.register(keeperRoutes)
  // Video-editor projects saved to the account (migration 703; ee/routes/editor-projects.ts).
  if (isCloud()) {
    // Resolved once now, so a misconfigured private bucket is logged at boot (the routes then answer 503).
    editorProjectsStore(app.log)
    await app.register(editorProjectRoutes)
    // An MCP client working in the person's open editor tab (ee/routes/editor-agent.ts, the tab's
    // side; ee/routes/editor-agent-internal.ts and -crew.ts, the agent's, reached only by the MCP hop); Redis only.
    // The runs' routes (-runs.ts, -internal-runs.ts) register only where EDITOR_AGENT_FEATURES lists `runs`.
    await app.register(editorAgentRoutes)
    await app.register(editorAgentInternalRoutes)
    await app.register(editorAgentInternalCrewRoutes)
    await app.register(editorAgentRunsRoutes)
    await app.register(editorAgentInternalRunsRoutes)
    // The person's editor projects read by an agent (registered only where EDITOR_AGENT_FEATURES lists `projects`).
    await app.register(editorAgentInternalProjectsRoutes)
    // An agent's exports of the open project (-exports.ts, -internal-exports.ts; registered only where EDITOR_AGENT_FEATURES lists `export`).
    await app.register(editorAgentExportsRoutes)
    await app.register(editorAgentInternalExportsRoutes)
    // The check behind a job request's run label (ee/lib/editor-agent/run-label.ts). Where
    // EDITOR_AGENT_FEATURES does not list `runs` it reads nothing: the person's own request naming a
    // run is refused `runs_off` (runs turned off while the tab still runs one), any other label dropped.
    registerEditorAgentRunVerifier(verifyEditorAgentRun)
  }
  await app.register(aiWriterRoutes)
  await app.register(llmChatRoutes)
  await app.register(llmSuggestDescriptionRoutes)
  await app.register(characterPortraitApprovalRoutes)
  if (hasCredits()) await app.register(characterTrainingRoutes)
  if (hasCredits()) await app.register(replicateTrainingWebhookRoutes)
  await app.register(webScrapeRoutes)
  if (siteCaptureEnabled()) await app.register(siteCaptureRoutes)
  await app.register(metaAdsScrapeRoutes)
  await app.register(instagramScrapeRoutes)
  await app.register(reduceRoutes)
  await app.register(downloadRoutes)
  await app.register(renderVideoRoutes)
  await app.register(sceneGraphAIRoutes)
  await app.register(afterEffectsAIRoutes)
  await app.register(lottieOverlayAIRoutes)
  await app.register(threeDTitleAIRoutes)
  await app.register(motionGraphicsAIRoutes)
  await app.register(audioIsolationRoutes)
  await app.register(audioSeparationRoutes)
  await app.register(textToDialogueRoutes)
  await app.register(voiceCloneConsentRoutes)
  await app.register(imageToTextRoutes)
  await app.register(describeToPickerRoutes)
  await app.register(textToPickerRoutes)
  await app.register(llmStructuredRoutes)
  await app.register(llmStructuredJobsRoutes)
  await app.register(scene3DRoutes)
  await app.register(scene3DArtifactRoutes, { store: scene3DPrivateStore() })
  await app.register(scene3DRevisionEditRoutes, { store: scene3DPrivateStore() })
  await app.register(pro3DRenderRoutes)
  await app.register(shotsRoutes)
  // Share links (migration 680): view-only links to a result, a session or a project.
  await app.register(shareRoutes)
  // Its card: the HTML a link's own address (`/s/<token>`, frontend/Caddyfile) answers, for link previews.
  await app.register(shareCardRoutes)
  await app.register(modelsRoutes)
  await app.register(surfaceAvailabilityRoutes)
  // Which Edit Plan modes the loaded plugin plans (read per request — the
  // plugins load further down).
  await app.register(editPlanCapabilitiesRoutes)
  await app.register(speakerFramesCapabilitiesRoutes)
  await app.register(voicesRoutes)
  await app.register(voiceFavoriteRoutes)
  await app.register(voiceLibraryFacetRoutes)
  // The voices a plugin-served node speaks in, for the standalone orchestrator
  // under the voice lock (internal only; read per request — the plugins load
  // further down).
  await app.register(pluginNodeVoicesRoutes)
  // The house models this deployment serves, for the standalone orchestrator
  // (internal only; read per request — the plugins load further down).
  await app.register(houseModelsServedRoutes)
  await app.register(heygenCatalogRoutes)
  await app.register(voiceCloneRoutes)
  await app.register(voiceChangerRoutes)
  await app.register(dubbingRoutes)
  await app.register(dubbingReadRoutes)
  await app.register(dubbingLanguageRoutes)
  await app.register(voiceRemixRoutes)
  await app.register(voiceDesignRoutes)
  await app.register(forcedAlignmentRoutes)
  await app.register(shotSequenceRoutes)
  await app.register(videoDirectorRoutes)
  await app.register(subWorkflowRoutes)
  await app.register(workflowExecutionRoutes)
  await app.register(workflowRenderFinalRoutes)
  await app.register(webhookTriggerRoutes)
  // Outbound webhooks (job.completed / job.failed) — core, every edition.
  // Sent by the dispatcher loop server.ts starts.
  await app.register(webhookEndpointRoutes)
  await app.register(pipelinesRoutes)
  await app.register(sceneHelpersRoutes)
  await app.register(extendVideoRoutes)
  await app.register(videoRetakeRoutes)
  await app.register(speechToVideoRoutes)
  await app.register(aiAvatarRoutes)
  await app.register(switchXRoutes)
  await app.register(cinematicAvatarRoutes)
  await app.register(socialMediaFormatRoutes)
  await app.register(webhookOutputRoutes)
  // Stored credentials for Webhook Output — core (self-hosters need them too),
  // browser-session only inside the route.
  await app.register(httpCredentialRoutes)
  await app.register(presentationRoutes)
  await app.register(workflowViewLinkRoutes)
  await app.register(workflowViewRoutes)
  await app.register(apiTokenRoutes)
  await app.register(socialAuthRoutes)
  await app.register(socialCreatorInfoRoutes)
  await app.register(socialCollabInviteRoutes)
  await app.register(socialRecommendedTimeRoutes)
  // Community cloud-connect, instance side (Phase 4a): self-hosted editions
  // connect to Nodaro Cloud as a provider. Meaningless on cloud itself.
  if (!isCloud()) await app.register(nodaroConnectRoutes)
  await app.register(metaCallbackRoutes)
  await app.register(socialPublishRoutes)
  await app.register(scheduledPostsRoutes)
  await app.register(telegramWebhookRoutes)
  // Instagram auto-replies (Nodaro Chat app): the signed webhook keeps its raw
  // body in its own plugin scope, like the Stripe webhook.
  await app.register(instagramWebhookRoutes)
  await app.register(instagramAutoreplyRoutes)
  await app.register(telegramChannelRoutes)
  await app.register(publishedAppsRoutes)
  await app.register(workflowTemplatesRoutes)
  await app.register(appRunnerRoutes)
  await app.register(appRenderFinalRoutes)
  await app.register(appRunResumeRoutes)
  await app.register(componentExecuteRoutes)
  await app.register(ogTagsRoutes)
  await app.register(appAnalyticsRoutes)
  if (hasCredits()) await app.register(monetizationRoutes)
  if (hasCredits()) await app.register(freecutExportRoutes)
  // Cloud-only proprietary features (e.g. voice-changer-pro), loaded from the
  // private @nodaroai/cloud-plugins package. No-op on community/business
  // (hasCredits() false); on cloud, a load failure is fatal (process.exit(1)
  // inside the loader) unless PRIVATE_MODULES=optional. See
  // backend/src/lib/private-plugins/load.ts.
  const privatePlugins = await loadPrivatePlugins({ app })
  // What this environment's alternate route lists, for the processes that load no plugin (fire and forget; never rejects).
  if (hasCredits()) void publishRouteListing()
  // Trends (spec D17): record what this environment's engine supports, so
  // publishing a trend can check every environment. Fire and forget: it
  // never rejects, and boot never waits on it (cloud + Railway only).
  void recordThisEngineEnvironment(privatePlugins.pluginBuildId ?? null)
  await app.register(embedRoutes)
  await app.register(qaCheckRoutes)
  await app.register(imageCriticRoutes)
  await app.register(saveToStorageRoutes)
  await app.register(jobsFromUploadRoutes)
  await app.register(promptHelperRoutes)
  if (hasAdmin()) await app.register(adminLlmModelsRoutes)
  await app.register(nodeDefaultsRoutes)
  await app.register(nodesRoutes)
  await app.register(pickerCatalogsRoutes)
  await app.register(catalogsRoutes)
  await app.register(oauthRoutes)
  // The grants a user gave through OAuth, and the button that takes one back.
  await app.register(connectedAppsRoutes)
  await registerOauthRegister(app)
  await app.register(oauthPluginConnectRoutes)
  await app.register(ssoRoutes)
  await registerWellKnown(app)
  await registerMcpRoute(app)
  if (hasAdmin()) await app.register(adminNodeDefaultsRoutes)
  await app.register(tutorialsRoutes)
  if (hasAdmin()) await app.register(adminTutorialsRoutes)
  if (hasAdmin()) await app.register(adminTutorialCategoriesRoutes)
  if (hasAdmin()) await app.register(adminClientAppsRoutes)
  await app.register(onboardingRoutes)
  // Self-host install health screen — deliberately NOT registered on cloud
  // (operators there have the admin panel; no reason to expose config-presence
  // booleans on a public SaaS endpoint).
  if (!isCloud()) await app.register(setupStatusRoutes)
  await app.register(versionRoutes)
  // 4b: the Nodaro-exclusive nodes' relay routes. ONLY when the private
  // plugin lane is absent — on cloud @nodaroai/cloud-plugins registers the
  // SAME wire paths and a double registration is a Fastify boot crash.
  if (!hasCredits()) await app.register(nodaroExclusiveRoutes)
  // The paste field behind the Install-health tiles — self-host only, same
  // reasoning as setup-status; on Cloud provider keys are platform config.
  if (!isCloud()) await app.register(providerKeysRoutes)
  await app.register(openapiRoutes)

  return app
}
