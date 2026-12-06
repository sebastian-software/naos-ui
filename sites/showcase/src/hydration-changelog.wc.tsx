import { computed, effect, For, state, type ComponentOptions } from "@naos-ui/core"
import { bindResource } from "@naos-ui/data"
import {
  countDoneChecklist,
  EMPTY_CHECKLIST,
  hydrationChecklistResource,
  toggleHydrationChecklistItem,
  type HydrationChecklistItem,
} from "./hydration-store.ts"
import css from "./hydration-changelog.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function HydrationChangelog() {
  const items = state<readonly HydrationChecklistItem[]>(EMPTY_CHECKLIST)

  effect(() =>
    bindResource(hydrationChecklistResource, ({ data }) => {
      items.set(data ?? EMPTY_CHECKLIST)
    }),
  )

  const doneCount = computed(() => countDoneChecklist(items()))

  return (
    <section class="card" data-hydration-changelog>
      <header class="header">
        <div>
          <span class="kicker">Chunk 3 · Lazy-loaded route with shared cache state</span>
          <h2 class="title">Rollout Verification Checklist</h2>
          <p class="subtitle">
            Loaded only when visiting this route. Toggle any item and navigate back to Overview —
            shared cache state stays intact across route transitions.
          </p>
        </div>

        <span class="progress-badge" data-checklist-progress>
          {`${doneCount()} / ${items().length} complete`}
        </span>
      </header>

      <ul class="list">
        <For each={items()}>
          {(item) => (
            <li key={item.id} class="item" data-checklist-row={item.id}>
              <div class="item-left">
                <button
                  type="button"
                  class="item-btn"
                  data-checklist-toggle={item.id}
                  aria-pressed={item.done}
                  aria-label={`Toggle ${item.label}`}
                  onClick={() => toggleHydrationChecklistItem(item.id)}
                >
                  {item.done ? "✓" : ""}
                </button>
                <span class="item-label">{item.label}</span>
              </div>
              <span class="item-owner">{item.owner}</span>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}
