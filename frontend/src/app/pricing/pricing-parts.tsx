/**
 * The pricing page's shared marks, from the designer's Pricing mocks (dark:
 * sister folder `Pricing/`; light: pricing-lite, 2026-08-12). Colors resolve
 * through the `--blg-*` / `--prc-*` tokens in globals.css, so the page follows
 * the app theme.
 */

export const PINK = "var(--blg-pink)"
export const CYAN = "var(--blg-cyan)"
export const MONO = "'JetBrains Mono Variable','JetBrains Mono',monospace"

interface SectionHeaderRowProps {
  readonly dotColor: string
  readonly labelColor: string
  readonly label: string
  readonly note: string
  readonly margin: string
}

/** "● LABEL  note ————" section-header row from the mock. */
export function SectionHeaderRow({ dotColor, labelColor, label, note, margin }: SectionHeaderRowProps) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, margin }}>
      <span style={{ width: 7, height: 7, borderRadius: 99, background: dotColor }} />
      <span style={{ fontFamily: MONO, fontSize: 11, letterSpacing: "0.16em", color: labelColor }}>
        {label}
      </span>
      <span style={{ fontSize: 12.5, color: "var(--blg-t3-note)" }}>{note}</span>
      <span style={{ flex: 1, height: 1, background: "var(--prc-rule)" }} />
    </div>
  )
}
