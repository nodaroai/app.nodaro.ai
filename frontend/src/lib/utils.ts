import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { toast } from "sonner"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Narrow an unknown value to a non-empty string, else undefined. For reading
 *  loosely-typed bag fields (job `input_data`, index-signature node data) as
 *  display strings. */
export function nonEmptyString(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined
}

/** Copy text to clipboard with toast feedback. */
export function copyToClipboard(text: string, toastMessage = "Copied") {
  navigator.clipboard.writeText(text).then(() => toast.success(toastMessage)).catch(() => {})
}

/** Download text content as a .txt file. */
export function downloadTextFile(text: string, filename: string) {
  const blob = new Blob([text], { type: "text/plain" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  // download-site: a file this page made (a JSON or text export), no stored result
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** Pure computation for result deletion — returns update data for updateNodeData. */
export function computeDeleteResultUpdates(
  results: readonly object[],
  activeIndex: number,
  indexToDelete: number,
  syncKey?: string,
  syncField = "url",
): Record<string, unknown> {
  const newResults = results.filter((_: unknown, i: number) => i !== indexToDelete)
  let newActiveIndex = activeIndex
  if (indexToDelete === activeIndex) newActiveIndex = 0
  else if (indexToDelete < activeIndex) newActiveIndex = activeIndex - 1
  const updates: Record<string, unknown> = {
    generatedResults: newResults,
    activeResultIndex: newActiveIndex,
  }
  if (syncKey) {
    const kept = newResults[newActiveIndex] as Readonly<Record<string, unknown>> | undefined
    updates[syncKey] = kept?.[syncField]
  }
  return updates
}
