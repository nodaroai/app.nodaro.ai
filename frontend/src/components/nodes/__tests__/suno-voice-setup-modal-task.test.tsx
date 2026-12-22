import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react"

/**
 * The persona's generate answer names the task the record-info poll asks
 * about: under `providerTaskId` and `kieTaskId`, or under `providerTaskId`
 * alone where the deployment hides its provider details. The dialog polls
 * that task and keeps it on the node whichever name it came under
 * (lib/job-output-task.ts). The real dialog and store; only the network is
 * mocked.
 */

const h = vi.hoisted(() => ({
  /** What the generate request answers. */
  answer: {} as Record<string, unknown>,
}))

vi.mock("sonner", () => ({
  toast: { info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  sunoVoiceGenerateApi: vi.fn(async () => h.answer),
  sunoVoiceRecordInfoApi: vi.fn(async () => ({ status: "success", voiceId: "voice-1" })),
}))

// The dialog shows the live persona price (react-query); not what this is about.
vi.mock("@/hooks/use-model-credit-cost", () => ({ useModelCredits: () => 200 }))
// The recordings upload through useFileUpload, which reads the signed-in user.
vi.mock("@/hooks/use-auth", async (io) => ({ ...(await io<object>()), useAuth: () => ({ user: { id: "user-1" } }) }))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { sunoVoiceRecordInfoApi } from "@/lib/api"
import { translate } from "@/lib/i18n"
import { SunoVoiceSetupModal } from "../suno-voice-setup-modal"
import type { SunoVoiceData, WorkflowNode } from "@/types/nodes"

const WF = "wf-1"
const VOICE = "v1"
/** A setup already validated and recorded: what is left is the paid step. */
const SETUP: Partial<SunoVoiceData> = {
  sourceAudioUrl: "https://cdn/source.mp3",
  validateTaskId: "validate-1",
  validateInfo: "Read this phrase aloud",
  verifyAudioUrl: "https://cdn/reading.mp3",
  status: "wait_validating",
}

const dataOf = (id: string) => useWorkflowStore.getState().nodes.find((n) => n.id === id)!.data as Record<string, unknown>

function openSetup() {
  const node = { id: VOICE, type: "suno-voice", position: { x: 0, y: 0 }, data: { label: VOICE, ...SETUP } } as unknown as WorkflowNode
  useWorkflowStore.getState().loadWorkflow(WF, "W", [node], [])
  useWorkflowStore.setState({ loadedAccess: { workflowId: WF, access: "edit" } })
  render(<SunoVoiceSetupModal nodeId={VOICE} data={dataOf(VOICE) as unknown as SunoVoiceData} open onClose={vi.fn()} />)
  fireEvent.click(screen.getByRole("button", { name: translate("en", "node.continue") }))
}

async function createVoice() {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${translate("en", "node.createVoice")}`) }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("the persona's task, under either of its names", () => {
  it.each([
    ["under both names", { jobId: "voice-job", providerTaskId: "task-1", kieTaskId: "task-1" }],
    ["as providerTaskId alone (a deployment that hides its provider details)", { jobId: "voice-job", providerTaskId: "task-1" }],
    ["as kieTaskId alone", { jobId: "voice-job", kieTaskId: "task-1" }],
  ])("an answer naming it %s: the dialog polls it and keeps it on the node", async (_how, answer) => {
    h.answer = answer
    openSetup()
    await createVoice()
    expect(vi.mocked(sunoVoiceRecordInfoApi)).toHaveBeenCalledWith("task-1")
    expect(dataOf(VOICE)).toMatchObject({ generateJobId: "voice-job", generateKieTaskId: "task-1", voiceId: "voice-1", status: "success" })
  })

  it("an answer naming no task is a failure, never a poll of nothing", async () => {
    h.answer = { jobId: "voice-job" }
    openSetup()
    await createVoice()
    expect(vi.mocked(sunoVoiceRecordInfoApi)).not.toHaveBeenCalled()
    expect(dataOf(VOICE)).toMatchObject({ status: "fail" })
    expect(dataOf(VOICE).errorMessage).toBe(
      translate("en", "apiErr.unexpectedResponse", { context: translate("en", "apiErr.startVoiceGeneration") }),
    )
  })
})
