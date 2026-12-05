import { componentExamples } from "../../shared/component-examples"

export type PlaygroundExample = {
  id: string
  label: string
  description: string
  source: string
  kind?: "component"
}

const counterExample = `import { clx, computed, state } from "@naos-ui/core"

export const options = {
  styles: [
    \`
    button {
      display: inline-flex;
      align-items: center;
      gap: 0.6rem;
      border: 0;
      border-radius: 999px;
      padding: 0.7rem 1.5rem;
      background: #0f766e;
      color: #ffffff;
      font: 600 1rem/1 system-ui, sans-serif;
      cursor: pointer;
      transition: background 150ms ease, transform 150ms ease;
    }
    button:hover { background: #115e59; }
    button:active { transform: scale(0.96); }
    .badge {
      display: inline-grid;
      place-items: center;
      min-width: 1.7rem;
      height: 1.7rem;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.25);
      font-size: 0.85rem;
      transition: background 150ms ease;
    }
    button.active .badge { background: #f59e0b; color: #451a03; }
    \`,
  ],
}

export function Counter({ label = "Count" }) {
  const count = state(0)
  const doubled = computed(() => count() * 2)

  return (
    <button
      class={clx({ active: count() > 0 })}
      style={{ "--count": String(count()) }}
      title={\`Doubled: \${doubled()}\`}
      onClick={() => count.update((value) => value + 1)}
    >
      {label}
      <span class="badge">{count()}</span>
    </button>
  )
}
`

const conditionalExample = `import { Match, Show, Switch, state } from "@naos-ui/core"

export const options = {
  styles: [
    \`
    :host { font: 0.95rem/1.5 system-ui, sans-serif; color: #0f172a; }
    section { display: grid; gap: 0.75rem; justify-items: center; }
    button {
      border: 1px solid #0f766e;
      border-radius: 0.4rem;
      padding: 0.45rem 1rem;
      background: #ffffff;
      color: #0f766e;
      font-weight: 600;
      cursor: pointer;
    }
    p { margin: 0; padding: 0.5rem 1rem; border-radius: 0.4rem; }
    p[data-tone="idle"] { background: #e2e8f0; }
    p[data-tone="loading"] { background: #fef3c7; }
    p[data-tone="done"] { background: #ccfbf1; }
    em { color: #64748b; }
    \`,
  ],
}

export function StatusFlow() {
  const step = state(0)

  return (
    <section>
      <button onClick={() => step.update((value) => (value + 1) % 4)}>
        Next state
      </button>
      <Switch>
        <Match when={step() === 1}>
          <p data-tone="loading">Loading...</p>
        </Match>
        <Match when={step() === 2}>
          <p data-tone="done">Done - data is ready.</p>
        </Match>
        <Match>
          <p data-tone="idle">Idle - press the button.</p>
        </Match>
      </Switch>
      <Show when={step() === 3} fallback={<em>Step 3 reveals a bonus.</em>}>
        <strong>Bonus content unlocked!</strong>
      </Show>
    </section>
  )
}
`

const listExample = `import { For, state } from "@naos-ui/core"

export const options = {
  styles: [
    \`
    :host { font: 0.95rem/1.4 system-ui, sans-serif; }
    section { display: grid; gap: 0.75rem; justify-items: center; }
    button {
      border: 1px solid #0f766e;
      border-radius: 0.4rem;
      padding: 0.45rem 1rem;
      background: #0f766e;
      color: white;
      font-weight: 600;
      cursor: pointer;
    }
    ul { display: grid; gap: 0.4rem; margin: 0; padding: 0; list-style: none; }
    li {
      border: 1px solid #d7dde5;
      border-radius: 0.4rem;
      padding: 0.45rem 1.2rem;
      background: #ffffff;
      text-align: center;
    }
    \`,
  ],
}

export function ShuffleList() {
  const items = state([
    { id: "alpha", label: "Alpha" },
    { id: "beta", label: "Beta" },
    { id: "gamma", label: "Gamma" },
    { id: "delta", label: "Delta" },
  ])

  return (
    <section>
      <button
        onClick={() =>
          items.update((current) => [...current].sort(() => Math.random() - 0.5))
        }
      >
        Shuffle
      </button>
      <ul>
        <For each={items()} motion="flip">
          {(item) => <li key={item.id}>{item.label}</li>}
        </For>
      </ul>
    </section>
  )
}
`

const virtualListExample = `import { For, state } from "@naos-ui/core"

export const options = {
  styles: [
    \`
    :host { display: block; width: min(360px, 100%); font: 0.9rem/1.4 system-ui, sans-serif; color: #0f172a; }
    section { display: grid; gap: 0.6rem; }
    header { display: flex; justify-content: space-between; align-items: center; font-size: 0.82rem; color: #475569; }
    strong { color: #0f766e; }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
      height: 220px;
      overflow-y: auto;
      border: 1px solid #cbd5e1;
      border-radius: 0.5rem;
      background: #ffffff;
      box-sizing: border-box;
    }
    li {
      display: flex;
      justify-content: space-between;
      align-items: center;
      height: 36px;
      padding: 0 0.75rem;
      border-bottom: 1px solid #eef2f6;
      box-sizing: border-box;
      cursor: pointer;
    }
    li[aria-selected="true"] { background: #f0fdfa; color: #115e59; font-weight: 600; }
    \`,
  ],
}

export function VirtualRows() {
  const rows = state(
    Array.from({ length: 10_000 }, (_, index) => ({
      id: index,
      label: \`Row #\${index + 1}\`,
      badge: index % 5 === 0 ? "pinned" : "ready",
    })),
  )
  const selected = state(0)
  const windowLabel = state("1-8 / 10,000")
  const isSelected = (id: number) => selected() === id

  return (
    <section>
      <header>
        <span>Window: {windowLabel()}</span>
        <strong>Selected: #{selected() + 1}</strong>
      </header>
      <ul role="listbox" aria-label="Virtualized rows">
        <For
          each={rows()}
          virtual={{
            size: 36,
            overscan: 4,
            scroller: "self",
            onRangeChange: ({ start, end, count }) => {
              windowLabel.set(\`\${start + 1}-\${end} / \${count.toLocaleString()}\`)
            },
          }}
        >
          {(row) => (
            <li
              key={row.id}
              role="option"
              aria-selected={isSelected(row.id)}
              onClick={() => selected.set(row.id)}
            >
              <span>{row.label}</span>
              <span>{row.badge}</span>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}
`

const virtualComboboxExample = `import { effect, host, state } from "@naos-ui/core"
import { bindResource, paginatedResource } from "@naos-ui/data"
import "@naos-ui/primitives/combobox"

type CityItem = { value: string; label: string; description: string }

const REGIONS = ["Europe", "North America", "Asia-Pacific", "Nordics", "DACH"]
const CITIES = ["Berlin", "Oslo", "Zurich", "Tokyo", "Lisbon", "Vienna", "Seattle", "Kyoto"]
const CATALOG: readonly CityItem[] = Array.from({ length: 500 }, (_, index) => ({
  value: \`city-\${index + 1}\`,
  label: \`\${CITIES[index % CITIES.length]} Hub #\${index + 1}\`,
  description: \`\${REGIONS[index % REGIONS.length]} - Server page \${Math.floor(index / 25) + 1}\`,
}))

const cache = new Map<string, ReturnType<typeof createCityResource>>()

function createCityResource(query: string) {
  const term = query.trim().toLowerCase()
  return paginatedResource<CityItem, [string, string]>(
    ["playground-cities", term],
    async ([, needle], { cursor, signal }) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 60)
        signal.addEventListener("abort", () => {
          clearTimeout(timer)
          reject(signal.reason)
        })
      })
      const matches = needle
        ? CATALOG.filter((item) => item.label.toLowerCase().includes(needle))
        : CATALOG
      const offset = cursor ? Number(cursor) : 0
      const slice = matches.slice(offset, offset + 25)
      const nextOffset = offset + slice.length
      return {
        items: slice,
        nextCursor: nextOffset < matches.length ? String(nextOffset) : null,
      }
    },
    { dedupeBy: (item) => item.value, debounce: 100 },
  )
}

function getCityResource(query: string) {
  const key = query.trim().toLowerCase()
  let resource = cache.get(key)
  if (!resource) {
    resource = createCityResource(key)
    cache.set(key, resource)
  }
  return resource
}

export const options = {
  styles: [
    \`
    :host { display: block; width: min(360px, 100%); font: 0.9rem/1.45 system-ui, sans-serif; color: #0f172a; }
    section { display: grid; gap: 0.65rem; }
    .meta { display: flex; justify-content: space-between; font-size: 0.8rem; color: #475569; }
    \`,
  ],
}

export function AsyncCityCombobox() {
  const query = state("")
  const selected = state("")
  const items = state<readonly CityItem[]>([])
  const loading = state(false)
  const hasMore = state(false)

  effect(() => {
    const resource = getCityResource(query())
    return bindResource(resource, (snapshot) => {
      items.set(snapshot.items)
      loading.set(snapshot.status === "pending" || snapshot.loadingMore)
      hasMore.set(snapshot.hasMore)
    })
  })

  effect(() => {
    const box = host().root.querySelector("naos-combobox") as
      | (HTMLElement & {
          items?: readonly CityItem[]
          virtual?: { size: number; overscan: number }
          filter?: false
          loading?: boolean
          hasMore?: boolean
          renderItem?: (item: CityItem) => Node
        })
      | null
    if (!box) return
    const needle = query().trim().toLowerCase()
    box.items = items()
    box.virtual = { size: 42, overscan: 6 }
    box.filter = false
    box.loading = loading()
    box.hasMore = hasMore()
    box.renderItem = (item) => {
      const wrap = document.createElement("span")
      wrap.style.cssText = "display:grid;gap:2px"
      const title = document.createElement("span")
      const idx = needle ? item.label.toLowerCase().indexOf(needle) : -1
      if (idx >= 0) {
        const mark = document.createElement("mark")
        mark.textContent = item.label.slice(idx, idx + needle.length)
        title.append(item.label.slice(0, idx), mark, item.label.slice(idx + needle.length))
      } else {
        title.textContent = item.label
      }
      const sub = document.createElement("small")
      sub.style.cssText = "font-size:0.75rem;opacity:0.7"
      sub.textContent = item.description
      wrap.append(title, sub)
      return wrap
    }
  })

  return (
    <section>
      <naos-combobox
        label="Destination hub"
        placeholder="Search 500 server-paged hubs..."
        value={selected()}
        onNaosInput={(e: Event) =>
          query.set((e as CustomEvent<{ inputValue: string }>).detail.inputValue)
        }
        onNaosChange={(e: Event) =>
          selected.set((e as CustomEvent<{ value: string }>).detail.value)
        }
        onNaosLoadMore={() => {
          void getCityResource(query()).loadMore()
        }}
      />
      <div class="meta">
        <span>Loaded: {items().length}</span>
        <strong>{selected() ? \`Value: \${selected()}\` : "Pick an option"}</strong>
      </div>
    </section>
  )
}
`

const eventsExample = `import { event, state } from "@naos-ui/core"

export const options = {
  styles: [
    \`
    :host { font: 0.95rem/1.5 system-ui, sans-serif; }
    section { display: grid; gap: 0.6rem; justify-items: center; }
    button {
      border: 0;
      border-radius: 0.4rem;
      padding: 0.5rem 1.2rem;
      background: #0f766e;
      color: white;
      font-weight: 600;
      cursor: pointer;
    }
    output { color: #475569; font-size: 0.85rem; }
    \`,
  ],
}

export function Announcer() {
  const sent = state(0)
  // Dispatches a bubbling, typed CustomEvent host consumers can listen to:
  // element.addEventListener("announce", (event) => event.detail)
  const announce = event<number>("announce")

  return (
    <section>
      <button
        onClick={() => {
          sent.update((value) => value + 1)
          announce.emit(sent())
        }}
      >
        Emit typed event
      </button>
      <output>Dispatched {sent()} "announce" events - inspect them in devtools.</output>
    </section>
  )
}
`

const tracingExample = `import { computed, inspect, state } from "@naos-ui/core"

export const options = {
  styles: [
    \`
    :host { font: 0.95rem/1.5 system-ui, sans-serif; }
    section { display: grid; gap: 0.6rem; justify-items: center; }
    button {
      border: 0;
      border-radius: 0.4rem;
      padding: 0.5rem 1.2rem;
      background: #0f766e;
      color: white;
      font-weight: 600;
      cursor: pointer;
    }
    em { color: #64748b; font-size: 0.85rem; }
    \`,
  ],
}

export function TracedCounter() {
  const count = state(0)
  const squared = computed(() => count() * count())

  // Dev-only reactive tracing: logs on mount and whenever a source changes.
  // Open the browser console to watch it fire.
  inspect(count(), squared())

  return (
    <section>
      <button onClick={() => count.update((value) => value + 1)}>
        Increment ({count()})
      </button>
      <em>Open the devtools console to see inspect() tracing.</em>
    </section>
  )
}
`

export const examples: readonly PlaygroundExample[] = [
  {
    id: "counter",
    label: "Counter - state & scoped styles",
    description: "state(), computed(), clx() classes, style objects, and options.styles.",
    source: counterExample,
  },
  {
    id: "conditional",
    label: "Conditional views - Show & Switch",
    description: "Explicit <Show> fallback plus first-match-wins <Switch>/<Match> arms.",
    source: conditionalExample,
  },
  {
    id: "list-flip",
    label: "Keyed list - FLIP motion",
    description: '<For motion="flip"> animates keyed reorders through @naos-ui/motion.',
    source: listExample,
  },
  {
    id: "virtual-list",
    label: "Virtual list - 10,000 rows",
    description:
      "<For virtual={{ size: 36, onRangeChange }}> windows large keyed lists through @naos-ui/virtual with live range updates and ARIA positions.",
    source: virtualListExample,
  },
  {
    id: "virtual-combobox",
    label: "Virtual combobox - async paging",
    description:
      "<naos-combobox filter={false} virtual> driven by @naos-ui/data paginatedResource(), bindResource(), renderItem, and naos-load-more.",
    source: virtualComboboxExample,
  },
  {
    id: "events",
    label: "Typed events",
    description: "event<Detail>() dispatches typed, bubbling CustomEvents from the host.",
    source: eventsExample,
  },
  {
    id: "tracing",
    label: "Dev tracing - inspect()",
    description: "Dev-only reactive console tracing on the dependency-gated update path.",
    source: tracingExample,
  },
  ...componentExamples.map(({ id, label, description, markup, tags, setup }) => ({
    id,
    label,
    description,
    kind: "component" as const,
    source: [
      ...(setup ? ['import { state } from "@naos-ui/core"'] : []),
      ...tags.map((tag) => `import "@naos-ui/primitives/${tag.slice(5)}"`),
      "",
      "export const options = {",
      '  styles: [":host { font: 1rem/1.5 system-ui; } section, form { display: grid; gap: 1rem; }"],',
      "}",
      "",
      "export function Example() {",
      ...(setup ? [`  ${setup}`, ""] : []),
      "  return (",
      "    <section>",
      "      " + markup,
      "    </section>",
      "  )",
      "}",
      "",
    ].join("\n"),
  })),
]
