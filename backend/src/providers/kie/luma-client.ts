/**
 * Luma Modify (Video-to-Video) Client (via KIE.ai)
 *
 * API: POST /api/v1/modify/generate (top-level body)
 * Poll: GET /api/v1/modify/record-info?taskId=...
 *
 * Input: prompt (English only) + videoUrl (MP4/MOV/AVI, max 500MB, max 10s)
 *
 * Polling uses `successFlag` (same as VEO):
 *   0 = generating
 *   1 = success → result at data.response.resultUrls[0]
 *   2 = create task failed
 *   3 = generate failed
 *   4 = callback failed (treat as success if resultUrls present)
 */

import { config } from "../../lib/config.js"
import {
  KIE_API_BASE,
  sleep,
  pollDelay,
  createSanitizedError,
  createUpstreamFailureError,
  MAX_POLL_ATTEMPTS_VIDEO,
  retryOnProviderTaskTimeout,
  type KieResultJson,
} from "./client.js"
import { kieSendContext, type KieSendCheck } from "./content-check-fields.js"
import { providerFetch } from "../egress.js"
import { providerDeadline, readProviderAnswer } from "../transport-error.js"
import { POLL_MISSED, pollDrops, pollReadText } from "../poll-read.js"
import { checkKieSend, kieSendInert } from "../../lib/content-check-send.js"
import { fireOnTaskCreated } from "../../lib/reconcile/fire-on-task-created.js"
import type { ReconcileOpts } from "../provider.interface.js"

const DEBUG = config.NODE_ENV === "development"

/** A finished Luma Modify task: its result, and the whole record-info answer it
 *  came in (`{ code, msg, data }`), so a caller can read what the task was
 *  billed when the record says (`kieBilledCostUsd`). */
export interface LumaTaskResult {
  resultJson: KieResultJson
  rawRecordInfo?: Record<string, unknown>
}

export async function runLumaModifyTask(
  input: Record<string, unknown>,
  /** What the request sends (the content check's request hook): checked once, before the first send. */
  contentCheck: KieSendCheck,
  reconcileOpts?: ReconcileOpts,
): Promise<LumaTaskResult> {
  const apiKey = config.KIE_API_KEY

  if (!apiKey) {
    throw createSanitizedError(
      "KIE_API_KEY is not configured",
      "Video generation"
    )
  }

  // Checked once, before the first send: a resend after a task KIE timed out sends the same request.
  const sendInput = kieSendInert(contentCheck) ? input : await checkKieSend(input, contentCheck, kieSendContext(reconcileOpts?.modelKey, "luma-modify", { reconcileOpts }))

  if (DEBUG) {
    console.log(`[KIE.ai Luma] Creating Luma Modify task`)
    console.log(`[KIE.ai Luma] Request body:`, JSON.stringify(sendInput, null, 2))
  }

  return retryOnProviderTaskTimeout("Luma Modify", async () => {
    // Step 1: Create task — body is top-level (prompt, videoUrl)
    const createResponse = await providerFetch(
      {
        provider: "kie",
        operation: "luma.modify",
        modelKey: reconcileOpts?.modelKey ?? null,
        body: sendInput,
        dimensions: reconcileOpts?.dimensions ?? {},
      },
      `${KIE_API_BASE}/api/v1/modify/generate`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(sendInput),
        signal: providerDeadline(30_000).signal,
      }
    )

    const responseText = await readProviderAnswer({ provider: "kie", operation: "luma.modify" }, createResponse)
    if (DEBUG) {
      console.log(`[KIE.ai Luma] Response status: ${createResponse.status}`)
      console.log(`[KIE.ai Luma] Response body: ${responseText.substring(0, 500)}`)
    }

    if (!createResponse.ok) {
      throw createSanitizedError(
        `Luma Modify generate failed: ${createResponse.status} - ${responseText}`,
        "Video generation"
      )
    }

    let createData: { code?: number; message?: string; msg?: string; data?: { taskId?: string } }
    try {
      createData = JSON.parse(responseText)
    } catch {
      throw createSanitizedError(
        `Luma Modify response is not valid JSON: ${responseText}`,
        "Video generation"
      )
    }

    if (
      createData.code !== 0 &&
      createData.code !== 200 &&
      createData.code !== undefined
    ) {
      throw createSanitizedError(
        `Luma Modify generate error (code ${createData.code}): ${createData.message ?? createData.msg ?? JSON.stringify(createData)}`,
        "Video generation"
      )
    }

    if (!createData.data?.taskId) {
      throw createSanitizedError(
        `Luma Modify generate response missing taskId: ${JSON.stringify(createData)}`,
        "Video generation"
      )
    }

    const taskId = createData.data.taskId
    console.log(`[KIE.ai Luma] Task created: ${taskId}`)

    await fireOnTaskCreated(reconcileOpts, taskId, "[KIE.ai Luma]")

    return pollLumaTask(taskId, MAX_POLL_ATTEMPTS_VIDEO)
  })
}

/**
 * Poll an existing Luma Modify task until success / fail / max attempts.
 * Exported so reconciliation handlers can resume polling a stuck task.
 */
export async function pollLumaTask(
  taskId: string,
  maxAttempts: number = MAX_POLL_ATTEMPTS_VIDEO,
): Promise<LumaTaskResult> {
  const apiKey = config.KIE_API_KEY
  if (!apiKey) {
    throw createSanitizedError("KIE_API_KEY is not configured", "Video generation")
  }

  // successFlag: 0=generating, 1=success, 2=create failed, 3=generate failed, 4=callback failed
  let attempts = 0
  const drops = pollDrops()
  while (attempts < maxAttempts) {
    attempts++
    await sleep(pollDelay(attempts))

    const detailResponse = await pollReadText(
      drops,
      { provider: "kie", operation: "luma.recordInfo" },
      () =>
        providerFetch(
          { provider: "kie", operation: "luma.recordInfo", modelKey: null, body: undefined, dimensions: {} },
          `${KIE_API_BASE}/api/v1/modify/record-info?taskId=${taskId}`,
          { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) }
        ),
      () => {
        if (DEBUG) console.log(`[KIE.ai Luma] Poll attempt ${attempts} timeout, retrying...`)
      },
    )
    if (detailResponse === POLL_MISSED) continue

    if (!detailResponse.ok) {
      console.warn(
        `[KIE.ai Luma] Poll attempt ${attempts} failed: ${detailResponse.status}`
      )
      continue
    }

    const detailText = detailResponse.text
    if (DEBUG) {
      console.log(`[KIE.ai Luma] Poll attempt ${attempts} response: ${detailText.substring(0, 300)}`)
    }

    let detailData: {
      code?: number
      msg?: string
      data?: {
        taskId?: string
        successFlag?: number
        errorCode?: number
        errorMessage?: string
        response?: {
          taskId?: string
          resultUrls?: string[]
        }
      }
    }
    try {
      detailData = JSON.parse(detailText)
    } catch {
      console.warn(
        `[KIE.ai Luma] Poll attempt ${attempts} invalid JSON`
      )
      continue
    }

    const successFlag = detailData.data?.successFlag
    if (DEBUG) {
      console.log(`[KIE.ai Luma] Task ${taskId} successFlag: ${successFlag} (attempt ${attempts})`)
    }

    // successFlag 1 = success
    if (successFlag === 1) {
      const resultUrls = detailData.data?.response?.resultUrls
      if (!resultUrls?.length) {
        throw createSanitizedError(
          "Luma Modify task succeeded but no resultUrls found",
          "Video generation"
        )
      }

      console.log(`[KIE.ai Luma] Video complete! URL: ${resultUrls[0]}`)

      return {
        resultJson: { resultUrls },
        rawRecordInfo: detailData as Record<string, unknown>,
      }
    }

    // successFlag 4 = callback failed, but may still have results
    if (successFlag === 4) {
      const resultUrls = detailData.data?.response?.resultUrls
      if (resultUrls?.length) {
        console.warn(`[KIE.ai Luma] Callback failed but resultUrls present, treating as success`)
        return {
          resultJson: { resultUrls },
          rawRecordInfo: detailData as Record<string, unknown>,
        }
      }
      // No results — treat as failure
      throw createUpstreamFailureError(
        "Luma Modify task callback failed with no results",
        "Video generation"
      )
    }

    // successFlag 2 or 3 = failed
    if (successFlag === 2 || successFlag === 3) {
      const errorMsg =
        detailData.data?.errorMessage ??
        `Error code: ${detailData.data?.errorCode ?? "unknown"}`
      throw createUpstreamFailureError(
        `Luma Modify task failed: ${errorMsg}`,
        "Video generation",
        { taskCode: detailData.data?.errorCode },
      )
    }

    // successFlag 0 = still generating, continue polling
  }

  throw createSanitizedError(
    `Luma Modify task timed out after ${maxAttempts} poll attempts`,
    "Video generation"
  )
}
