import { event, type ComponentOptions } from "@naos-ui/core"

import css from "./row-label.wc.css?inline"

export type RowLabelProps = {
  label?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

/** One instance per table row: a prop binding, a stylesheet, a listener and an emitter. */
export function RowLabel({ label = "" }: RowLabelProps = {}) {
  const select = event<null>("row-select")

  return (
    <a part="link" onClick={() => select.emit(null)}>
      {label}
    </a>
  )
}
