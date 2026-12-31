import { vi } from "vitest"
import type { MediaItemState, ReplyBody } from "../agent-api"
import { createCommandRunner, type CommandRunnerDeps } from "../agent-commands"
import { browserClock, type AgentCommand } from "../agent-stream"
import { createBatchStacks } from "../batch-stacks"
import type { AgentEditorLink } from "../command-kit"

/** An editor that answers as told, and a server that takes every answer. */
export function harness(overrides: Partial<CommandRunnerDeps> = {}) {
  const link = {
    readTimeline: vi.fn<AgentEditorLink["readTimeline"]>(async () => ({ revision: 7, sequenceId: "seq-1", timeline: { fps: 30, media: [] }, recentBatches: [] })),
    applyOps: vi.fn<AgentEditorLink["applyOps"]>(async () => ({ ok: true, results: [{ id: "item-1" }], revision: 8 })),
    undoBatch: vi.fn<AgentEditorLink["undoBatch"]>(async () => ({ undone: true, revision: 9 })),
    importFiles: vi.fn<AgentEditorLink["importFiles"]>(async () => ({ imported: [], failed: [] })),
    playback: vi.fn<AgentEditorLink["playback"]>(),
    renderFrames: vi.fn<AgentEditorLink["renderFrames"]>(async () => ({ ok: true, revision: 7, sequenceId: "seq-1", frames: [] })),
  }
  const replies: ReplyBody[] = []
  const reply = vi.fn(async (body: ReplyBody, _options: { readonly timeoutMs: number }) => {
    replies.push(body)
    return { ok: true as const, value: null }
  })
  const mediaPosts: Array<{ readonly requestId: string; readonly items: readonly MediaItemState[] }> = []
  const media = vi.fn(async (body: { readonly requestId: string; readonly items: readonly MediaItemState[] }) => {
    mediaPosts.push(body)
    return { ok: true as const, value: null }
  })
  const stacks = createBatchStacks()
  let ids = 0
  const deps: CommandRunnerDeps = {
    link,
    grant: "edit",
    capabilities: () => ["edit-ops", "timeline-read", "playback", "presence", "agent-session"],
    projectOpen: () => true,
    reply,
    media,
    stacks,
    importing: new Set<string>(),
    clock: browserClock,
    fetchMedia: vi.fn(async () => ({ ok: true as const, buffer: new ArrayBuffer(4), type: "image/png" })),
    composeSheet: vi.fn(async () => new Uint8Array([1, 2, 3]).buffer),
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
    ...overrides,
  }
  const runner = createCommandRunner(deps)
  let commands = 0
  const command = (kind: string, args: Record<string, unknown>, extra: Partial<AgentCommand> = {}): AgentCommand => ({
    commandId: `cmd_00000000-0000-4000-8000-${String(++commands).padStart(12, "0")}`,
    kind,
    args,
    budgetMs: 30_000,
    streamId: "stream-1",
    receivedAt: Date.now(),
    ...extra,
  })
  /** Runs one command to its answer and gives that answer. */
  const answer = async (kind: string, args: Record<string, unknown>, extra: Partial<AgentCommand> = {}) => {
    const sent = command(kind, args, extra)
    runner.run(sent)
    await runner.idle()
    return replies.find((body) => body.commandId === sent.commandId)
  }
  return { runner, link, replies, reply, media, mediaPosts, stacks, deps, command, answer }
}
