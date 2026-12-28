import { computed, event, state, type ComponentOptions } from "@naos-ui/core"
import css from "./plan-comparison.wc.css?inline"

export type PlanComparisonChangeDetail = {
  activations: number
  locale: string
  selected: "primary" | "secondary"
}

export type PlanComparisonProps = {
  altHeading?: string
  altLocale?: string
  altPrimaryLabel?: string
  altPrimaryPrice?: string
  altPrimarySummary?: string
  altSecondaryLabel?: string
  altSecondaryPrice?: string
  altSecondarySummary?: string
  heading?: string
  initialSecondary?: boolean
  locale?: string
  primaryLabel?: string
  primaryPrice?: string
  primarySummary?: string
  secondaryLabel?: string
  secondaryPrice?: string
  secondarySummary?: string
  switchToAltLabel?: string
  switchToBaseLabel?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function PlanComparison({
  altHeading = "Abrechnungszeitraum",
  altLocale = "de",
  altPrimaryLabel = "Monatliche Abrechnung mit flexibler Kündigung",
  altPrimaryPrice = "18 € / Monat",
  altPrimarySummary = "Monatlich kündbar ohne feste Vertragslaufzeit.",
  altSecondaryLabel = "Jährliche Abrechnung mit Team-Lizenz und Vorrang-Support",
  altSecondaryPrice = "14 € / Monat",
  altSecondarySummary = "Jährliche Abrechnung inklusive zwei Gratis-Monaten.",
  heading = "Billing cadence",
  initialSecondary = false,
  locale = "en",
  primaryLabel = "Monthly",
  primaryPrice = "$18 / month",
  primarySummary = "Pay month by month and cancel anytime.",
  secondaryLabel = "Annual",
  secondaryPrice = "$14 / month",
  secondarySummary = "Billed yearly with two months included.",
  switchToAltLabel = "Deutsch",
  switchToBaseLabel = "English",
}: PlanComparisonProps = {}) {
  const secondary = state(initialSecondary)
  const alternate = state(false)
  const activations = state(0)
  const changed = event<PlanComparisonChangeDetail>("comparison-change")

  // Computed values stay empty in prerendered HTML and populate after upgrade.
  const clientStatus = computed(
    () =>
      `${alternate() ? altLocale : locale} · ${secondary() ? "secondary" : "primary"} · updates: ${activations()}`,
  )

  return (
    <section
      part="card"
      lang={alternate() ? altLocale : locale}
      data-locale={alternate() ? altLocale : locale}
      data-selected={secondary() ? "secondary" : "primary"}
    >
      <div part="header">
        <h3 part="heading">{alternate() ? altHeading : heading}</h3>
        <button
          part="locale-toggle"
          type="button"
          aria-pressed={alternate() ? "true" : "false"}
          onClick={() => {
            const nextAlternate = !alternate()
            alternate.set(nextAlternate)
            const nextCount = activations() + 1
            activations.set(nextCount)
            changed.emit({
              activations: nextCount,
              locale: nextAlternate ? altLocale : locale,
              selected: secondary() ? "secondary" : "primary",
            })
          }}
        >
          {alternate() ? switchToBaseLabel : switchToAltLabel}
        </button>
      </div>
      <div part="options" role="group" aria-label={alternate() ? altHeading : heading}>
        <button
          part="option option-primary"
          type="button"
          aria-pressed={secondary() ? "false" : "true"}
          onClick={() => {
            if (!secondary()) return
            secondary.set(false)
            const nextCount = activations() + 1
            activations.set(nextCount)
            changed.emit({
              activations: nextCount,
              locale: alternate() ? altLocale : locale,
              selected: "primary",
            })
          }}
        >
          {alternate() ? altPrimaryLabel : primaryLabel}
        </button>
        <button
          part="option option-secondary"
          type="button"
          aria-pressed={secondary() ? "true" : "false"}
          onClick={() => {
            if (secondary()) return
            secondary.set(true)
            const nextCount = activations() + 1
            activations.set(nextCount)
            changed.emit({
              activations: nextCount,
              locale: alternate() ? altLocale : locale,
              selected: "secondary",
            })
          }}
        >
          {alternate() ? altSecondaryLabel : secondaryLabel}
        </button>
      </div>
      <div part="details">
        <p part="price">
          {secondary()
            ? alternate()
              ? altSecondaryPrice
              : secondaryPrice
            : alternate()
              ? altPrimaryPrice
              : primaryPrice}
        </p>
        <p part="summary">
          {secondary()
            ? alternate()
              ? altSecondarySummary
              : secondarySummary
            : alternate()
              ? altPrimarySummary
              : primarySummary}
        </p>
      </div>
      <p part="live-status" aria-live="polite">
        {clientStatus()}
      </p>
    </section>
  )
}
