import { Fragment, type CSSProperties } from "react"
import { useT, type MessageKey } from "@/lib/i18n"
import { surfaceLegalLinks, type SurfaceLegalLink } from "@/lib/surface-selectors"

const LABEL: Readonly<Record<SurfaceLegalLink["page"], MessageKey>> = {
  terms: "pricing.terms",
  privacy: "pricing.privacy",
  refund: "pricing.refund",
}

/** The terms, privacy and refund pages of this deployment, dot-separated: the caller lays out the row. */
export function LegalLinks({ className, style }: {
  readonly className?: string
  readonly style?: CSSProperties
}) {
  const t = useT()
  return surfaceLegalLinks().map(({ page, href }, i) => (
    <Fragment key={page}>
      {i > 0 && <span>&middot;</span>}
      <a href={href} target="_blank" rel="noopener noreferrer" className={className} style={style}>
        {t(LABEL[page])}
      </a>
    </Fragment>
  ))
}
