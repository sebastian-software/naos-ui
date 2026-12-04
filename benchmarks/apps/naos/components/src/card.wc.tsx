import { clx, computed, state, type ComponentOptions } from "@naos-ui/core"

import css from "./card.wc.css?inline"

export type CardProps = {
  active?: boolean
  amount?: number
  label?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

/** A small stateful leaf component: three props, one state, a computed and a listener. */
export function Card({ active = false, amount = 0, label = "" }: CardProps = {}) {
  const clicks = state(0)
  const total = computed(() => amount + clicks())

  return (
    <div class={clx("card", active && "card--active")} data-clicks={clicks()}>
      <span class="label">{label}</span>
      <span class="value">{total()}</span>
      <button type="button" class="inc" onClick={() => clicks.update((count) => count + 1)}>
        +1
      </button>
    </div>
  )
}
