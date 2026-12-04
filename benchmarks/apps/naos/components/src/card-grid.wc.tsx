import { For, state, type ComponentOptions } from "@naos-ui/core"

import { buildCards, type Card as CardData } from "../../../../shared/data.js"
import { Card } from "./card.wc.tsx"
import css from "./card-grid.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function CardGrid() {
  const cards = state<CardData[]>([])

  return (
    <section>
      <div class="actions">
        <button type="button" id="mount1k" onClick={() => cards.set(buildCards(1000))}>
          Mount 1,000
        </button>
        <button type="button" id="mount10k" onClick={() => cards.set(buildCards(10000))}>
          Mount 10,000
        </button>
        <button
          type="button"
          id="updateprops"
          onClick={() =>
            cards.set(
              cards().map((card) => ({
                id: card.id,
                label: card.label,
                value: card.value + 1,
                active: !card.active,
              })),
            )
          }
        >
          Update props
        </button>
        <button type="button" id="unmount" onClick={() => cards.set([])}>
          Unmount all
        </button>
      </div>
      <div class="grid">
        <For each={cards()}>
          {(card) => (
            <div key={card.id} data-bench-item>
              <Card label={card.label} amount={card.value} active={card.active} />
            </div>
          )}
        </For>
      </div>
    </section>
  )
}
