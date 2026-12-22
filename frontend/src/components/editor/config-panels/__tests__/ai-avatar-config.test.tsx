/**
 * AiAvatarConfig — stale-value fail-safe useEffect tests.
 *
 * The `motionPrompt` and `expressiveness` levers only apply when
 * `supportsMotion` is true (avatar-iv engine OR image-source mode).
 * When the user switches to avatar-v + avatar-source (i.e. supportsMotion=false),
 * any persisted motionPrompt / expressiveness must be cleared so the hidden
 * fields don't linger in workflow state and the backend Zod schema never sees
 * them (CLAUDE.md Provider Enum Sync step 12b).
 */

import { describe, it, expect, vi, beforeEach } from "vitest"
import { render } from "@testing-library/react"
import type { ComponentProps } from "react"
import { AiAvatarConfig } from "../ai-avatar-config"
import type * as LabelUi from "@/components/ui/label"
import type * as TextareaUi from "@/components/ui/textarea"
import type * as InputUi from "@/components/ui/input"
import type * as SelectUi from "@/components/ui/select"
import type * as RadioGroupUi from "@/components/ui/radio-group"
import type { AiAvatarData } from "@/types/nodes"
import { configProps, dataFactory, mergedUpdates, type OnUpdate } from "@/test-utils/typed-mocks"

// =============================================================================
// Module-level mocks
// =============================================================================

vi.mock("@/components/ui/label", () => ({
  Label: ({ children, ...props }: ComponentProps<typeof LabelUi.Label>) => <label {...props}>{children}</label>,
}))
vi.mock("@/components/ui/textarea", () => ({
  Textarea: (props: ComponentProps<typeof TextareaUi.Textarea>) => <textarea {...props} />,
}))
vi.mock("@/components/ui/input", () => ({
  Input: (props: ComponentProps<typeof InputUi.Input>) => <input {...props} />,
}))
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: ComponentProps<typeof SelectUi.Select>) => <div>{children}</div>,
  SelectContent: ({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <div>{children}</div>,
  SelectItem: ({ children, value }: ComponentProps<typeof SelectUi.SelectItem>) => <option value={value}>{children}</option>,
  SelectTrigger: ({ children }: ComponentProps<typeof SelectUi.SelectTrigger>) => <div>{children}</div>,
  SelectValue: () => <span />,
}))
vi.mock("@/components/ui/slider", () => ({
  Slider: () => <div data-testid="slider" />,
}))
vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: () => <input type="checkbox" />,
}))
vi.mock("@/components/ui/radio-group", () => ({
  RadioGroup: ({ children }: ComponentProps<typeof RadioGroupUi.RadioGroup>) => <div>{children}</div>,
  // The panel gives a RadioGroupItem only its value and id; a Radix button's props do not type-check spread onto an <input>.
  RadioGroupItem: ({ value, id }: ComponentProps<typeof RadioGroupUi.RadioGroupItem>) => <input type="radio" value={value} id={id} />,
}))
vi.mock("@/components/heygen/avatar-picker", () => ({
  AvatarPicker: () => <div data-testid="avatar-picker" />,
}))
vi.mock("@/components/heygen/voice-picker", () => ({
  VoicePicker: () => <div data-testid="voice-picker" />,
}))
vi.mock("@/hooks/use-file-upload", () => ({
  useFileUpload: () => ({
    upload: vi.fn(),
    uploadId: "upload-test",
    isUploading: false,
    progress: null,
    failedFile: null,
    cancel: vi.fn(),
    retry: vi.fn(),
    uploadError: null,
    clearError: vi.fn(),
    storageExceeded: { exceeded: false, usedBytes: 0, quotaBytes: 0, remainingBytes: 0, tier: "free" },
    clearStorageExceeded: vi.fn(),
  }),
}))
vi.mock("@/lib/image", () => ({
  optimizedImageUrl: (url: string) => url,
}))
vi.mock("lucide-react", () => new Proxy({}, {
  // Any icon name resolves to a null component — the rich picker-ui package
  // imports icons a closed list cannot anticipate (Dog, Car, ...).
  get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined),
  has: () => true,
}))

// =============================================================================
// Helpers
// =============================================================================

const baseAiAvatarData = dataFactory<AiAvatarData>({
  label: "AI Avatar",
  // The AI Avatar node's defaultData values (no avatar picked yet).
  provider: "heygen",
  avatarId: "",
  fieldMappings: {},
  avatarSource: "avatar",
  speechMode: "text",
  engine: "avatar-iv",
  resolution: "720p",
  aspectRatio: "16:9",
  caption: false,
})

function props(onUpdate: OnUpdate, data: AiAvatarData) {
  return configProps(data, { onUpdate })
}

beforeEach(() => {
  vi.clearAllMocks()
})

// =============================================================================
// Motion lever fail-safe
// =============================================================================

describe("AiAvatarConfig — motion lever fail-safe useEffect", () => {
  it("clears motionPrompt when engine=avatar-v and avatarSource=avatar", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseAiAvatarData({
      engine: "avatar-v",
      avatarSource: "avatar",
      motionPrompt: "wave hands",
    })
    render(<AiAvatarConfig {...props(onUpdate, data)} />)
    const merged = mergedUpdates(onUpdate)
    expect(merged.motionPrompt).toBeUndefined()
    expect("motionPrompt" in merged).toBe(true)
  })

  it("clears expressiveness when engine=avatar-v and avatarSource=avatar", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseAiAvatarData({
      engine: "avatar-v",
      avatarSource: "avatar",
      expressiveness: "high",
    })
    render(<AiAvatarConfig {...props(onUpdate, data)} />)
    const merged = mergedUpdates(onUpdate)
    expect(merged.expressiveness).toBeUndefined()
    expect("expressiveness" in merged).toBe(true)
  })

  it("clears both motionPrompt and expressiveness together in one onUpdate call", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseAiAvatarData({
      engine: "avatar-v",
      avatarSource: "avatar",
      motionPrompt: "nod slowly",
      expressiveness: "medium",
    })
    render(<AiAvatarConfig {...props(onUpdate, data)} />)
    const merged = mergedUpdates(onUpdate)
    expect(merged.motionPrompt).toBeUndefined()
    expect("motionPrompt" in merged).toBe(true)
    expect(merged.expressiveness).toBeUndefined()
    expect("expressiveness" in merged).toBe(true)
  })

  it("does NOT clear motionPrompt when engine=avatar-iv (supportsMotion=true)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseAiAvatarData({
      engine: "avatar-iv",
      avatarSource: "avatar",
      motionPrompt: "wave hands",
    })
    render(<AiAvatarConfig {...props(onUpdate, data)} />)
    for (const [u] of onUpdate.mock.calls) {
      expect("motionPrompt" in u).toBe(false)
    }
  })

  it("does NOT clear motionPrompt when avatarSource=image (supportsMotion=true regardless of engine)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseAiAvatarData({
      engine: "avatar-v",
      avatarSource: "image",
      motionPrompt: "smile",
    })
    render(<AiAvatarConfig {...props(onUpdate, data)} />)
    for (const [u] of onUpdate.mock.calls) {
      expect("motionPrompt" in u).toBe(false)
    }
  })

  it("is a no-op when motionPrompt and expressiveness are already undefined (avatar-v)", () => {
    // No stale fields — no extra onUpdate call expected for the motion levers.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseAiAvatarData({ engine: "avatar-v", avatarSource: "avatar" })
    render(<AiAvatarConfig {...props(onUpdate, data)} />)
    // Verify no motion-lever keys appear in any update
    for (const [u] of onUpdate.mock.calls) {
      expect("motionPrompt" in u).toBe(false)
      expect("expressiveness" in u).toBe(false)
    }
  })
})
