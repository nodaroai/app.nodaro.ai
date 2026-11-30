import { hasAdmin, hasCredits, scheduleTriggersEnabled } from "../../lib/config.js"
import { deploymentPayerActive } from "../../lib/deployment-payer.js"
import { getRuntimeEnv, PRODUCTION_RUNTIME_ENV } from "../../lib/runtime-env.js"

/** Whether there are customer numbers at all: where customers pay for themselves. On a deployment one account pays for, whoever uses it is nobody's customer. */
export const numbersOffered = (): boolean => hasAdmin() && hasCredits() && !deploymentPayerActive()

/**
 * Whether the numbers are made here: on the one install named `production`
 * (lib/runtime-env.ts: `RUNTIME_ENV`, else the platform's own environment
 * name), where scheduled work runs. Any other install that shares its database
 * (staging, somebody's own machine) reads the numbers and makes none of them:
 * it would count them with other code, and tell the mailing tool of it.
 */
export const runsHere = (): boolean => numbersOffered() && scheduleTriggersEnabled() && getRuntimeEnv() === PRODUCTION_RUNTIME_ENV
