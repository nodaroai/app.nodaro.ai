/**
 * Shared test utilities for node component tests.
 *
 * Provides mock implementations and helpers that every node test file
 * can reference to avoid duplicating boilerplate.
 */

import React, { type ComponentProps } from "react"
import type { NodeProps } from "@xyflow/react"
import type * as XyFlow from "@xyflow/react"
import type * as BaseNodeModule from "../../base-node"
import type * as RunNodeButtonModule from "../../run-node-button"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import { nodeProps, selectorStore } from "@/test-utils/typed-mocks"

// ---------------------------------------------------------------------------
// Mock BaseNode
// ---------------------------------------------------------------------------

export function MockBaseNode({
  children,
  label,
  category,
  credits,
  id,
  isRunning,
}: ComponentProps<typeof BaseNodeModule.BaseNode>) {
  return React.createElement(
    "div",
    {
      "data-testid": "base-node",
      "data-label": label,
      "data-category": category,
      "data-credits": credits,
      "data-id": id,
      "data-is-running": isRunning,
    },
    children,
  )
}

// ---------------------------------------------------------------------------
// @xyflow/react mock object
// ---------------------------------------------------------------------------

export const XYFLOW_MOCK = {
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
  Handle: ({ type, position, id }: ComponentProps<typeof XyFlow.Handle>) =>
    React.createElement("div", {
      "data-testid": `handle-${id}`,
      "data-type": type,
      "data-position": position,
    }),
  NodeResizer: () => null,
  useStore: () => 1,
  useNodeId: () => "test-node",
  useUpdateNodeInternals: () => () => {},
}

// ---------------------------------------------------------------------------
// lucide-react proxy mock factory
// ---------------------------------------------------------------------------

export const LUCIDE_MOCK = new Proxy(
  {},
  {
    get(_target, prop) {
      if (typeof prop !== "string") return undefined
      // Return a component function for any icon name
      return function MockIcon(props: Record<string, unknown>) {
        return React.createElement("span", {
          "data-testid": `icon-${prop}`,
          ...props,
        })
      }
    },
  },
)

// ---------------------------------------------------------------------------
// Workflow store mock factory
// ---------------------------------------------------------------------------

export function createWorkflowStoreMock(overrides: Partial<WorkflowState> = {}) {
  const defaults: Partial<WorkflowState> = {
    updateNodeData: () => {},
    runSingleNode: () => {},
    selectNode: () => {},
    duplicateNode: () => {},
    newNodeIds: new Set<string>(),
    clearNewNode: () => {},
    nodes: [],
    edges: [],
    characterDefinitions: [],
    addCharacterDefinition: () => {},
    autoOpenEditorNodeId: null,
    setAutoOpenEditorNodeId: () => {},
    videoAutoplay: false,
    ...overrides,
  }

  // Support Zustand selector pattern: useWorkflowStore((s) => s.foo)
  return selectorStore(defaults)
}

// ---------------------------------------------------------------------------
// Common component mocks
// ---------------------------------------------------------------------------

export function MockRunNodeButton(props: ComponentProps<typeof RunNodeButtonModule.RunNodeButton>) {
  return React.createElement("div", {
    "data-testid": "run-node-button",
    "data-credits": props.credits,
    "data-node-id": props.nodeId,
  })
}

export function MockMediaPreviewModal() {
  return null
}

export function MockDeleteConfirmationDialog() {
  return null
}

export function MockCachedImage(props: ComponentProps<typeof CachedImageModule.CachedImage>) {
  return React.createElement("img", {
    "data-testid": "cached-image",
    src: props.src,
    alt: props.alt,
  })
}

export function MockSaveToLibraryButton() {
  return null
}

export function MockImageLightbox() {
  return null
}

export function MockStorageExceededModal() {
  return null
}

// ---------------------------------------------------------------------------
// useFileUpload mock factory
// ---------------------------------------------------------------------------

export function createFileUploadMock(overrides: Record<string, unknown> = {}) {
  return () => ({
    upload: async () => ({}),
    isUploading: false,
    uploadError: null,
    clearError: () => {},
    storageExceeded: { exceeded: false, usedBytes: 0, quotaBytes: 0, tier: "" },
    clearStorageExceeded: () => {},
    ...overrides,
  })
}

// ---------------------------------------------------------------------------
// useModelCredits mock factory
// ---------------------------------------------------------------------------

export function createModelCreditsMock(returnValue = 1) {
  return () => returnValue
}

// ---------------------------------------------------------------------------
// Node render helper
// ---------------------------------------------------------------------------

/** A node component's props: React Flow's resting values (`nodeProps`), the type "test". */
export function createNodeProps(
  id: string,
  data: Record<string, unknown>,
  overrides: Partial<NodeProps> = {},
): NodeProps {
  return nodeProps({ id, type: "test", data, ...overrides })
}
