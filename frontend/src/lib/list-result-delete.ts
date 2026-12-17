/**
 * What deleting one of a node's results does to its list (an image node run
 * over a list): every row that showed the deleted file goes, and so does what
 * a deployment's wallet said about that row (`__listWalletRefusals`,
 * row-aligned with `__listResults`), so a reason never moves onto the
 * neighbouring row. A list left with one row or none is a list no more: its
 * fields are cleared. Nothing for a node that holds no list, and the refusals
 * are written only on a node that holds them.
 */
import { listWalletRefusalsKept } from "@/lib/list-wallet-refusals"

export function listFieldsAfterResultDelete(data: Readonly<Record<string, unknown>>, deletedUrl: string | undefined): Record<string, unknown> {
  const listResults = data.__listResults
  if (!Array.isArray(listResults)) return {}
  const kept = (index: number): boolean => !deletedUrl || listResults[index] !== deletedUrl
  const rows = listResults.filter((_, index) => kept(index))
  const holdsRefusals = data.__listWalletRefusals !== undefined
  if (rows.length <= 1) {
    return {
      __listResults: undefined,
      __listInputs: undefined,
      __listTotal: undefined,
      __listCompleted: undefined,
      ...(holdsRefusals ? { __listWalletRefusals: undefined } : {}),
    }
  }
  return {
    __listResults: rows,
    __listTotal: rows.length,
    __listCompleted: rows.length,
    ...(holdsRefusals ? { __listWalletRefusals: listWalletRefusalsKept(data.__listWalletRefusals, kept) } : {}),
  }
}
