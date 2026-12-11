import type { AppReport } from "@/ee/hooks/queries/use-admin-queries"
import { exportPreamble } from "@/ee/lib/admin-export"

/**
 * What the App Reports page shows of a report and writes in its export. Pure.
 *
 * Where the deployment hides its provider details, a report's payload is shown
 * without the keys that name the provider of its job (`provider`,
 * `providerKind`) or carry the provider's own words about a failure
 * (`errorDetail`), as the job pages leave them out. The server is the gate and
 * sends none of them there; this keeps a payload stored before the switch, or
 * read from an older server, from showing them on the page or in a file.
 */
const PROVIDER_PAYLOAD_KEYS: ReadonlySet<string> = new Set(["provider", "providerKind", "errorDetail"])

/** The payload as shown and exported: whole, or without the provider's keys where they are hidden. */
export function shownPayload(
  payload: Readonly<Record<string, unknown>> | null,
  providerDetailsHidden: boolean,
): Readonly<Record<string, unknown>> | null {
  if (!providerDetailsHidden || payload === null || typeof payload !== "object") return payload
  return Object.fromEntries(Object.entries(payload).filter(([key]) => !PROVIDER_PAYLOAD_KEYS.has(key)))
}

/** Where the failing work originated: a published app run, a direct-job calling
 *  surface (jobs.source: mcp / web / cli / sdk / api / …), or a workflow run's
 *  trigger. Priority: the resolved app beats the raw surface — an app run's
 *  jobs are orchestrated, so the two never actually compete. */
export function reportSource(r: AppReport): { label: string; detail?: string } {
  const appSlug = r.job?.app_slug ?? r.execution?.app_slug ?? r.app_slug
  if (appSlug) return { label: `app: ${appSlug}` }
  if (r.job?.source) return { label: r.job.source, detail: r.job.source_detail ?? undefined }
  const trigger = r.job?.execution_trigger ?? r.execution?.trigger_type
  if (trigger) {
    if (trigger === "mcp") return { label: "mcp", detail: r.job?.mcp_client ?? r.execution?.mcp_client ?? undefined }
    return { label: trigger === "manual" ? "workflow" : `workflow: ${trigger}` }
  }
  return { label: "—" }
}

/** The export's description: it promises the provider's errors only where they are shown. */
function exportDescription(providerDetailsHidden: boolean): string {
  const holds = providerDetailsHidden
    ? "image links, observed-vs-chosen picker gaps, errors, prompts"
    : "image links, observed-vs-chosen picker gaps, provider errors, prompts"
  return `Diagnostic reports from Nodaro apps and platform nodes. Each section is one report; the JSON block is its full payload (${holds}).`
}

export function reportsMarkdown(
  rows: readonly AppReport[],
  total: number,
  filters: Record<string, string>,
  providerDetailsHidden: boolean,
): string {
  const sections = rows.map((r) => {
    const source = reportSource(r)
    const meta = [
      `source: ${source.label}${source.detail ? ` (${source.detail})` : ""}`,
      `node: ${r.node}`,
      `severity: ${r.severity}`,
      `status: ${r.status}`,
      `created: ${r.created_at}`,
      ...(r.job_id ? [`job: ${r.job_id}`] : []),
      ...(r.user_email || r.user_id ? [`user: ${r.user_email ?? r.user_id}`] : []),
    ].join(" · ")
    return [
      `## [${r.kind}] ${r.title}`,
      "",
      meta,
      ...(r.job?.error_message ? ["", `Job error: ${r.job.error_message}`] : []),
      "",
      "```json",
      JSON.stringify(shownPayload(r.payload, providerDetailsHidden), null, 2),
      "```",
    ].join("\n")
  })
  return (
    exportPreamble({
      title: "App reports",
      description: exportDescription(providerDetailsHidden),
      filters,
      rowCount: rows.length,
      total,
    }) + sections.join("\n\n")
  )
}
