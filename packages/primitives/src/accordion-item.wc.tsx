import { type ComponentOptions } from "@naos-ui/core"
import css from "./accordion-item.wc.css?inline"

export type NaosAccordionItemProps = {
  disabled?: boolean
  /** The `aria-level` of the heading that wraps the trigger. */
  headingLevel?: number
  label?: string
  value?: string
}

export const options = {
  reflect: ["disabled", "label", "value"],
  styles: [css],
} satisfies ComponentOptions

export function NaosAccordionItem({
  disabled = false,
  headingLevel = 3,
  label = "",
  value = "",
}: NaosAccordionItemProps = {}) {
  void disabled
  void value

  // The APG accordion pattern wraps each trigger in a heading (#347).
  return (
    <div part="root">
      <div part="heading" role="heading" aria-level={headingLevel}>
        <button part="trigger" type="button">
          <span part="indicator" aria-hidden="true">
            +
          </span>
          <span part="label">
            <slot name="trigger">{label || value}</slot>
          </span>
        </button>
      </div>
      <div part="content">
        <slot />
      </div>
    </div>
  )
}
