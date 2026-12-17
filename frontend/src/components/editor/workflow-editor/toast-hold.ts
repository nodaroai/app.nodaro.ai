/**
 * The run's toast hold. A node run over a list holds its items' toasts
 * (`setSuppressToasts`), and every execution handler toasts through
 * `guardedToast`, which drops a toast while the hold is on.
 *
 * A leaf (it imports sonner only), so a module that toasts through the hold
 * does not join the import cycle poll-job.ts sits in (tools/structure: C1).
 * poll-job.ts re-exports both, so its importers and its test mocks are
 * unchanged.
 */
import { toast } from "sonner";

/** When true, toast notifications are suppressed (used during list fan-out). */
let _suppressToasts = false;
export function setSuppressToasts(suppress: boolean): void {
  _suppressToasts = suppress;
}

/** Whether the hold is on: a toast sent through `guardedToast` now is dropped. */
export function toastsHeld(): boolean {
  return _suppressToasts;
}

/** Toast wrapper that respects the suppression flag. Use instead of raw `toast.*` in execution handlers. */
export const guardedToast = {
  info: (...args: Parameters<typeof toast.info>) => { if (!_suppressToasts) toast.info(...args); },
  success: (...args: Parameters<typeof toast.success>) => { if (!_suppressToasts) toast.success(...args); },
  error: (...args: Parameters<typeof toast.error>) => { if (!_suppressToasts) toast.error(...args); },
  warning: (...args: Parameters<typeof toast.warning>) => { if (!_suppressToasts) toast.warning(...args); },
};
