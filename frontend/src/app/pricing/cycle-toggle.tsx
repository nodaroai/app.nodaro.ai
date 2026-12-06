import type { BillingCycle } from "@/lib/pricing-data"
import { useT } from "@/lib/i18n"
import { MONO, PINK } from "./pricing-parts"

export interface CycleToggleProps {
  readonly cycle: BillingCycle
  readonly onCycle: (cycle: BillingCycle) => void
  /** The whole months yearly billing saves on every plan (`monthsFreeOnEveryPlan`); `null` shows no badge. */
  readonly monthsFree: number | null
}

/** Monthly · switch · Annual, and the months a year of yearly billing saves, from the mock's header row. */
export function CycleToggle({ cycle, onCycle, monthsFree }: CycleToggleProps) {
  const t = useT()
  const annual = cycle === "annual"
  const side = (on: boolean) =>
    ({
      background: "none",
      border: "none",
      padding: 0,
      cursor: "pointer",
      fontFamily: "inherit",
      fontSize: 14,
      fontWeight: 600,
      color: on ? "var(--blg-t1)" : "var(--blg-t2-dim)",
    }) as const
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
      <button type="button" onClick={() => onCycle("monthly")} style={side(!annual)}>
        {t("pricing.monthly")}
      </button>
      <button
        type="button"
        role="switch"
        aria-checked={annual}
        aria-label={t("pricing.billAnnuallyAria")}
        onClick={() => onCycle(annual ? "monthly" : "annual")}
        style={{
          width: 52,
          height: 28,
          borderRadius: 99,
          border: "none",
          cursor: "pointer",
          padding: 3,
          display: "flex",
          justifyContent: annual ? "flex-end" : "flex-start",
          background: annual ? PINK : "var(--prc-toggle-off)",
          transition: "background .2s",
        }}
      >
        <span style={{ width: 22, height: 22, borderRadius: 99, background: "#fff", display: "block" }} />
      </button>
      <button type="button" onClick={() => onCycle("annual")} style={side(annual)}>
        {t("pricing.annual")}
      </button>
      {monthsFree !== null && (
        <span
          style={{
            fontFamily: MONO,
            fontSize: 11,
            letterSpacing: "0.12em",
            color: "var(--prc-pink-strong)",
            border: "1px solid var(--prc-pink-border)",
            background: "var(--prc-pink-chip)",
            borderRadius: 99,
            padding: "5px 11px",
          }}
        >
          {monthsFree === 1 ? t("pricing.monthsFreeBadgeOne") : t("pricing.monthsFreeBadge", { n: monthsFree })}
        </span>
      )}
    </div>
  )
}
