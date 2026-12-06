import { componentExamples } from "../../shared/component-examples"

export type PlaygroundCategory = "featured" | "core" | "data-virtual" | "components"

export type PlaygroundExample = {
  id: string
  label: string
  description: string
  category: PlaygroundCategory
  source: string
  kind?: "component"
}

const nativeFormExample = `import { host, state } from "@naos-ui/core"
import "@naos-ui/primitives/button"
import "@naos-ui/primitives/checkbox"
import "@naos-ui/primitives/date-picker"
import "@naos-ui/primitives/editable"
import "@naos-ui/primitives/select"
import "@naos-ui/primitives/select-item"
import "@naos-ui/primitives/slider"
import "@naos-ui/primitives/switch"
import "@naos-ui/primitives/tags-input"

export const options = {
  styles: [
    \`
    :host { display: block; width: min(460px, 100%); font: 0.92rem/1.5 system-ui, sans-serif; color: var(--stage-fg, #0f172a); }
    form {
      display: grid;
      gap: 0.9rem;
      padding: 1.25rem;
      border: 1px solid var(--stage-border, #dce3ec);
      border-radius: 0.75rem;
      background: var(--stage-card, #ffffff);
      box-shadow: 0 1px 3px rgb(15 23 42 / 0.05);
    }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 0.85rem; }
    .toggles { display: flex; flex-wrap: wrap; gap: 1rem; padding-top: 0.25rem; }
    .actions { display: flex; gap: 0.6rem; padding-top: 0.35rem; border-top: 1px solid var(--stage-border, #e2e8f0); }
    button {
      border: 1px solid #0d7468;
      border-radius: 0.45rem;
      padding: 0.5rem 1rem;
      background: #0d7468;
      color: #ffffff;
      font: 600 0.85rem/1.2 inherit;
      cursor: pointer;
    }
    button[type="reset"] { background: transparent; color: var(--stage-fg, #334155); border-color: var(--stage-border, #cbd5e1); }
    pre {
      margin: 0;
      padding: 0.75rem;
      border-radius: 0.5rem;
      background: #0f172a;
      color: #e2e8f0;
      font: 0.78rem/1.45 ui-monospace, SFMono-Regular, Menlo, monospace;
      overflow-x: auto;
    }
    \`,
  ],
}

export function ReleaseForm() {
  const payload = state("Submit the native form to inspect FormData.")

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const entries = {}
        for (const [key, value] of new FormData(e.currentTarget).entries()) {
          entries[key] = typeof value === "string" ? value : value.name
        }
        payload.set(JSON.stringify(entries, null, 2))
      }}
      onReset={() => payload.set("Form reset to attribute defaults.")}
    >
      <naos-editable name="title" label="Release name" value="v1.2 Platform Release" />
      <div class="grid-2">
        <naos-select name="channel" label="Channel" value="beta">
          <naos-select-item value="canary" label="Canary" />
          <naos-select-item value="beta" label="Beta" />
          <naos-select-item value="stable" label="Stable" />
        </naos-select>
        <naos-date-picker name="shipDate" label="Target date" value="2026-06-18" />
      </div>
      <naos-tags-input name="tags" label="Scope tags" value="compiler,primitives,router" />
      <naos-slider name="rollout" label="Staged rollout (%)" value="25" min="0" max="100" step="5" />
      <div class="toggles">
        <naos-switch name="dsd" value="enabled" label="Emit DSD HTML" checked />
        <naos-checkbox name="notify" value="yes" label="Notify changelog" checked />
      </div>
      <div class="actions">
        <button type="submit">Inspect FormData</button>
        <button type="reset">Reset form</button>
      </div>
      <pre>{payload()}</pre>
    </form>
  )
}
`

const shadowThemingExample = `import { state } from "@naos-ui/core"
import "@naos-ui/primitives/button"
import "@naos-ui/primitives/progress"
import "@naos-ui/primitives/select"
import "@naos-ui/primitives/select-item"
import "@naos-ui/primitives/slider"
import "@naos-ui/primitives/switch"
import "@naos-ui/primitives/tabs"
import "@naos-ui/primitives/tab"
import "@naos-ui/primitives/tab-panel"

export const options = {
  styles: [
    \`
    :host { display: block; width: min(460px, 100%); font: 0.92rem/1.5 system-ui, sans-serif; }
    .shell {
      display: grid;
      gap: 1rem;
      padding: 1.25rem;
      border: 1px solid var(--card-border, #dce3ec);
      border-radius: 0.75rem;
      background: var(--card-bg, #ffffff);
      color: var(--card-fg, #0f172a);
      transition: background 180ms ease, color 180ms ease, border-color 180ms ease;
    }
    .swatches { display: flex; flex-wrap: wrap; gap: 0.45rem; }
    .swatch {
      border: 1px solid var(--card-border, #cbd5e1);
      border-radius: 999px;
      padding: 0.32rem 0.75rem;
      background: transparent;
      color: inherit;
      font: 600 0.8rem/1.2 inherit;
      cursor: pointer;
    }
    .swatch[aria-pressed="true"] {
      background: var(--naos-focus-ring, #0d7468);
      border-color: var(--naos-focus-ring, #0d7468);
      color: #ffffff;
    }
    .row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; }
    \`,
  ],
}

export function ShadowThemeStudio() {
  const theme = state("teal")
  const level = state(64)

  const themeVars = () => {
    if (theme() === "obsidian") {
      return {
        "--card-bg": "#111827",
        "--card-fg": "#f1f5f9",
        "--card-border": "#334155",
        "--naos-focus-ring": "#2dd4bf",
        "--naos-button-primary-bg": "#14b8a6",
        "--naos-button-primary-fg": "#042f2e",
        "--naos-switch-fg": "#f1f5f9",
        "--naos-switch-checked-bg": "#14b8a6",
        "--naos-slider-fg": "#f1f5f9",
        "--naos-slider-range-bg": "#14b8a6",
        "--naos-progress-fg": "#f1f5f9",
        "--naos-progress-range-bg": "#14b8a6",
        "--naos-select-fg": "#f1f5f9",
        "--naos-select-label-fg": "#f1f5f9",
        "--naos-select-bg": "#1e293b",
        "--naos-select-border": "#475569",
        "--naos-tabs-fg": "#f1f5f9",
      }
    }
    if (theme() === "indigo") {
      return {
        "--card-bg": "#faf8ff",
        "--card-fg": "#1e1b4b",
        "--card-border": "#ddd6fe",
        "--naos-focus-ring": "#6d28d9",
        "--naos-button-primary-bg": "#6d28d9",
        "--naos-switch-checked-bg": "#6d28d9",
        "--naos-slider-range-bg": "#6d28d9",
        "--naos-progress-range-bg": "#6d28d9",
      }
    }
    return {
      "--card-bg": "#ffffff",
      "--card-fg": "#0f172a",
      "--card-border": "#dce3ec",
      "--naos-focus-ring": "#0d7468",
      "--naos-button-primary-bg": "#0d7468",
      "--naos-switch-checked-bg": "#0d7468",
      "--naos-slider-range-bg": "#0d7468",
      "--naos-progress-range-bg": "#0d7468",
    }
  }

  return (
    <section class="shell" style={themeVars()}>
      <div class="swatches" role="group" aria-label="Shadow DOM theme presets">
        <button class="swatch" type="button" aria-pressed={theme() === "teal"} onClick={() => theme.set("teal")}>
          Architectural Teal
        </button>
        <button class="swatch" type="button" aria-pressed={theme() === "obsidian"} onClick={() => theme.set("obsidian")}>
          Obsidian Dark
        </button>
        <button class="swatch" type="button" aria-pressed={theme() === "indigo"} onClick={() => theme.set("indigo")}>
          Studio Indigo
        </button>
      </div>
      <div class="row">
        <naos-switch label="Auto-sync tokens" checked />
        <naos-button variant="primary" label="Publish theme" />
      </div>
      <naos-slider
        label="Saturation target"
        value={level()}
        min="0"
        max="100"
        onNaosChange={(e) => level.set(Number(e.detail.value))}
      />
      <naos-progress label="Token coverage" value={level()} />
      <naos-select label="Export format" value="css">
        <naos-select-item value="css" label="CSS custom properties" />
        <naos-select-item value="json" label="W3C Design Tokens JSON" />
      </naos-select>
    </section>
  )
}
`

const moveBeforeExample = `import { For, state } from "@naos-ui/core"

export const options = {
  styles: [
    \`
    :host { display: block; width: min(440px, 100%); font: 0.9rem/1.45 system-ui, sans-serif; color: var(--stage-fg, #0f172a); }
    section {
      display: grid;
      gap: 0.75rem;
      padding: 1.15rem;
      border: 1px solid var(--stage-border, #dce3ec);
      border-radius: 0.75rem;
      background: var(--stage-card, #ffffff);
    }
    p { margin: 0; font-size: 0.83rem; color: var(--stage-muted, #475569); }
    .controls { display: flex; flex-wrap: wrap; gap: 0.45rem; }
    button {
      border: 1px solid #0d7468;
      border-radius: 0.4rem;
      padding: 0.4rem 0.8rem;
      background: #0d7468;
      color: #ffffff;
      font: 600 0.82rem/1.2 inherit;
      cursor: pointer;
    }
    ul { display: grid; gap: 0.45rem; margin: 0; padding: 0; list-style: none; }
    li {
      display: grid;
      grid-template-columns: 5.5rem minmax(0, 1fr);
      align-items: center;
      gap: 0.55rem;
      padding: 0.45rem 0.65rem;
      border: 1px solid var(--stage-border, #dce3ec);
      border-radius: 0.45rem;
      background: var(--stage-subtle, #f8fafc);
    }
    span { font-size: 0.78rem; font-weight: 700; color: #0d7468; }
    input {
      min-width: 0;
      border: 1px solid #cbd5e1;
      border-radius: 0.35rem;
      padding: 0.35rem 0.5rem;
      font: inherit;
      background: #ffffff;
      color: #0f172a;
    }
    \`,
  ],
}

export function FocusPreservingList() {
  const rows = state([
    { id: "auth", name: "Auth", note: "Keep typing here, then click Rotate" },
    { id: "router", name: "Router", note: "Native moveBefore() preserves focus" },
    { id: "data", name: "Data", note: "Zero recreated DOM nodes" },
    { id: "virtual", name: "Virtual", note: "Longest increasing subsequence moves" },
  ])

  return (
    <section>
      <p>Focus any input below, then rotate or reverse the list. Caret and input state stay attached.</p>
      <div class="controls">
        <button
          type="button"
          onClick={() => rows.update((list) => [...list.slice(1), list[0]])}
        >
          Rotate rows
        </button>
        <button
          type="button"
          onClick={() => rows.update((list) => [...list].reverse())}
        >
          Reverse order
        </button>
      </div>
      <ul>
        <For each={rows()} motion="flip">
          {(row) => (
            <li key={row.id}>
              <span>{row.name}</span>
              <input value={row.note} aria-label={row.name} />
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}
`

const optimisticDataExample = `import { effect, state } from "@naos-ui/core"
import { bindResource, fetchResource } from "@naos-ui/data"

export const options = {
  styles: [
    \`
    :host { display: block; width: min(440px, 100%); font: 0.9rem/1.5 system-ui, sans-serif; color: var(--stage-fg, #0f172a); }
    section {
      display: grid;
      gap: 0.8rem;
      padding: 1.2rem;
      border: 1px solid var(--stage-border, #dce3ec);
      border-radius: 0.75rem;
      background: var(--stage-card, #ffffff);
    }
    header { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
    .pill {
      border-radius: 999px;
      padding: 0.18rem 0.6rem;
      font-size: 0.75rem;
      font-weight: 700;
      background: #e6f6f3;
      color: #0d7468;
    }
    .pill[data-error="true"] { background: #fee2e2; color: #b91c1c; }
    label { display: inline-flex; align-items: center; gap: 0.45rem; font-size: 0.84rem; color: var(--stage-muted, #475569); }
    .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    button {
      border: 1px solid #0d7468;
      border-radius: 0.4rem;
      padding: 0.45rem 0.9rem;
      background: #0d7468;
      color: #ffffff;
      font: 600 0.84rem/1.2 inherit;
      cursor: pointer;
    }
    button.ghost { background: transparent; color: #0d7468; }
    output { font-size: 0.82rem; font-variant-numeric: tabular-nums; color: var(--stage-muted, #475569); }
    \`,
  ],
}

export function OptimisticCounter() {
  const votes = state(128)
  const failNext = state(false)
  const status = state("ready")
  const log = state("Click Upvote to apply an optimistic mutation with automatic rollback on failure.")
  const resource = state(null)

  effect(() => {
    let active = resource()
    if (!active) {
      active = fetchResource(["playground-votes", "rfc-0013"], async () => 128)
      resource.set(active)
    }
    return bindResource(active, (snap) => {
      if (typeof snap.data === "number") votes.set(snap.data)
      status.set(snap.fetching ? "syncing" : snap.status)
    })
  })

  return (
    <section>
      <header>
        <strong>RFC 0013 endorsements: {votes()}</strong>
        <span class="pill" data-error={status() === "error"}>
          {status()}
        </span>
      </header>
      <label>
        <input
          type="checkbox"
          checked={failNext()}
          onChange={(e) => failNext.set(e.currentTarget.checked)}
        />
        Simulate server failure (triggers rollback)
      </label>
      <div class="actions">
        <button
          type="button"
          onClick={() => {
            const active = resource()
            if (!active || !active.mutate) return
            const shouldFail = failNext()
            const target = votes() + 1
            log.set(\`Optimistically set \${target}... waiting for server (450 ms)\`)
            void active
              .mutate(
                async () => {
                  await new Promise((resolve) => setTimeout(resolve, 450))
                  if (shouldFail) throw new Error("Server rejected mutation (503)")
                  return target
                },
                { optimisticData: target, rollbackOnError: true, revalidate: false },
              )
              .then(
                () => log.set(\`Confirmed \${target} from server.\`),
                (err) => log.set(\`Rolled back to \${votes()}: \${err.message}\`),
              )
          }}
        >
          Upvote (+1)
        </button>
        <button
          type="button"
          class="ghost"
          onClick={() => {
            const active = resource()
            if (active && active.refetch) void active.refetch()
          }}
        >
          Refetch
        </button>
      </div>
      <output>{log()}</output>
    </section>
  )
}
`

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
      background: #0d7468;
      color: #ffffff;
      font: 600 1rem/1 system-ui, sans-serif;
      cursor: pointer;
      transition: background 150ms ease, transform 150ms ease;
    }
    button:hover { background: #0f5f56; }
    button:active { transform: scale(0.96); }
    .badge {
      display: inline-grid;
      place-items: center;
      min-width: 1.7rem;
      height: 1.7rem;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.25);
      font-size: 0.85rem;
      font-variant-numeric: tabular-nums;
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
    :host { font: 0.95rem/1.5 system-ui, sans-serif; color: var(--stage-fg, #0f172a); }
    section { display: grid; gap: 0.75rem; justify-items: center; }
    button {
      border: 1px solid #0d7468;
      border-radius: 0.4rem;
      padding: 0.45rem 1rem;
      background: var(--stage-card, #ffffff);
      color: #0d7468;
      font-weight: 600;
      cursor: pointer;
    }
    p { margin: 0; padding: 0.5rem 1rem; border-radius: 0.4rem; color: #0f172a; }
    p[data-tone="idle"] { background: #e2e8f0; }
    p[data-tone="loading"] { background: #fef3c7; }
    p[data-tone="done"] { background: #ccfbf1; }
    em { color: var(--stage-muted, #64748b); }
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
      border: 1px solid #0d7468;
      border-radius: 0.4rem;
      padding: 0.45rem 1rem;
      background: #0d7468;
      color: white;
      font-weight: 600;
      cursor: pointer;
    }
    ul { display: grid; gap: 0.4rem; margin: 0; padding: 0; list-style: none; width: 220px; }
    li {
      border: 1px solid #d7dde5;
      border-radius: 0.4rem;
      padding: 0.45rem 1.2rem;
      background: #ffffff;
      color: #0f172a;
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
    :host { display: block; width: min(380px, 100%); font: 0.9rem/1.4 system-ui, sans-serif; color: var(--stage-fg, #0f172a); }
    section { display: grid; gap: 0.6rem; min-width: 0; }
    header { display: flex; justify-content: space-between; align-items: center; font-size: 0.82rem; font-variant-numeric: tabular-nums; color: var(--stage-muted, #475569); }
    strong { color: #0d7468; }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
      width: 100%;
      height: 260px;
      overflow-y: auto;
      overflow-x: hidden;
      scrollbar-gutter: stable;
      overscroll-behavior: contain;
      contain: layout style;
      border: 1px solid var(--stage-border, #cbd5e1);
      border-radius: 0.5rem;
      background: var(--stage-card, #ffffff);
      box-sizing: border-box;
    }
    li {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.5rem;
      height: 36px;
      padding: 0 0.75rem;
      border-bottom: 1px solid #eef2f6;
      box-sizing: border-box;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
    }
    li[aria-selected="true"] { background: #e6f6f3; color: #0d7468; font-weight: 600; }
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

export const options = {
  styles: [
    \`
    :host { display: block; width: min(380px, 100%); font: 0.9rem/1.45 system-ui, sans-serif; color: var(--stage-fg, #0f172a); }
    section { display: grid; gap: 0.65rem; min-width: 0; }
    naos-combobox { --naos-combobox-width: 100%; --naos-combobox-min-width: 100%; --naos-combobox-max-height: 14rem; --naos-combobox-option-height: 42px; }
    .meta { display: flex; justify-content: space-between; font-size: 0.8rem; font-variant-numeric: tabular-nums; color: var(--stage-muted, #475569); }
    \`,
  ],
}

export function AsyncCityCombobox() {
  const query = state("")
  const selected = state("")
  const items = state([])
  const loading = state(false)
  const hasMore = state(false)
  const resources = state(new Map())

  effect(() => {
    const term = query().trim().toLowerCase()
    const map = resources()
    let resource = map.get(term)
    if (!resource) {
      const regions = ["Europe", "North America", "Asia-Pacific", "Nordics", "DACH"]
      const cities = ["Berlin", "Oslo", "Zurich", "Tokyo", "Lisbon", "Vienna", "Seattle", "Kyoto"]
      const catalog = Array.from({ length: 500 }, (_, index) => ({
        value: \`city-\${index + 1}\`,
        label: \`\${cities[index % cities.length]} Hub #\${index + 1}\`,
        description: \`\${regions[index % regions.length]} - Server page \${Math.floor(index / 25) + 1}\`,
      }))
      resource = paginatedResource(
        ["playground-cities", term],
        async ([, needle], { cursor, signal }) => {
          await new Promise((resolve, reject) => {
            const timer = setTimeout(resolve, 60)
            signal.addEventListener("abort", () => {
              clearTimeout(timer)
              reject(signal.reason)
            })
          })
          const matches = needle
            ? catalog.filter((item) => item.label.toLowerCase().includes(needle))
            : catalog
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
      map.set(term, resource)
    }
    return bindResource(resource, (snapshot) => {
      items.set(snapshot.items)
      loading.set(snapshot.status === "pending" || snapshot.loadingMore)
      hasMore.set(snapshot.hasMore)
    })
  })

  effect(() => {
    const box = host().root.querySelector("naos-combobox")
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
        onNaosInput={(e) => query.set(e.detail.inputValue)}
        onNaosChange={(e) => selected.set(e.detail.value)}
        onNaosLoadMore={() => {
          const resource = resources().get(query().trim().toLowerCase())
          if (resource) void resource.loadMore()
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
    :host { font: 0.95rem/1.5 system-ui, sans-serif; color: var(--stage-fg, #0f172a); }
    section { display: grid; gap: 0.6rem; justify-items: center; }
    button {
      border: 0;
      border-radius: 0.4rem;
      padding: 0.5rem 1.2rem;
      background: #0d7468;
      color: white;
      font-weight: 600;
      cursor: pointer;
    }
    output { color: var(--stage-muted, #475569); font-size: 0.85rem; font-variant-numeric: tabular-nums; }
    \`,
  ],
}

export function Announcer() {
  const sent = state(0)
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
      <output>Dispatched {sent()} "announce" events - open the Events & FormData tab.</output>
    </section>
  )
}
`

const tracingExample = `import { computed, inspect, state } from "@naos-ui/core"

export const options = {
  styles: [
    \`
    :host { font: 0.95rem/1.5 system-ui, sans-serif; color: var(--stage-fg, #0f172a); }
    section { display: grid; gap: 0.6rem; justify-items: center; }
    button {
      border: 0;
      border-radius: 0.4rem;
      padding: 0.5rem 1.2rem;
      background: #0d7468;
      color: white;
      font-weight: 600;
      cursor: pointer;
    }
    em { color: var(--stage-muted, #64748b); font-size: 0.85rem; }
    \`,
  ],
}

export function TracedCounter() {
  const count = state(0)
  const squared = computed(() => count() * count())

  inspect(count(), squared())

  return (
    <section>
      <button onClick={() => count.update((value) => value + 1)}>
        Increment ({count()})
      </button>
      <em>Open the browser console to see inspect() tracing.</em>
    </section>
  )
}
`

export const categoryLabels: Record<PlaygroundCategory, string> = {
  featured: "Featured",
  core: "Core & Motion",
  "data-virtual": "Data & Virtualization",
  components: "Primitives Catalogue",
}

export const examples: readonly PlaygroundExample[] = [
  {
    id: "native-form",
    label: "Native HTML form",
    description:
      "Form-associated primitives participating in real FormData, submit, and reset without a form library.",
    category: "featured",
    source: nativeFormExample,
  },
  {
    id: "shadow-theming",
    label: "Live Shadow DOM theming",
    description:
      "Style encapsulated Web Components in real time with standard --naos-* CSS custom properties.",
    category: "featured",
    source: shadowThemingExample,
  },
  {
    id: "move-before",
    label: "Focus-preserving reorder",
    description:
      "Keyed <For> reorders rows with native moveBefore() and FLIP motion without losing input focus.",
    category: "featured",
    source: moveBeforeExample,
  },
  {
    id: "optimistic-data",
    label: "Optimistic data & rollback",
    description:
      "@naos-ui/data fetchResource() with optimistic mutate() and automatic rollback on server error.",
    category: "data-virtual",
    source: optimisticDataExample,
  },
  {
    id: "virtual-list",
    label: "Virtual list (10,000 rows)",
    description:
      "<For virtual={{ size: 36, onRangeChange }}> windows large keyed lists with live range updates.",
    category: "data-virtual",
    source: virtualListExample,
  },
  {
    id: "virtual-combobox",
    label: "Async paged combobox",
    description:
      "<naos-combobox filter={false} virtual> driven by paginatedResource(), renderItem, and naos-load-more.",
    category: "data-virtual",
    source: virtualComboboxExample,
  },
  {
    id: "counter",
    label: "Counter & signals",
    description: "state(), computed(), clx() classes, style objects, and options.styles.",
    category: "core",
    source: counterExample,
  },
  {
    id: "conditional",
    label: "Conditional views",
    description: "Explicit <Show> fallback plus first-match-wins <Switch>/<Match> arms.",
    category: "core",
    source: conditionalExample,
  },
  {
    id: "list-flip",
    label: "Keyed FLIP list",
    description: '<For motion="flip"> animates keyed reorders through @naos-ui/motion.',
    category: "core",
    source: listExample,
  },
  {
    id: "events",
    label: "Typed CustomEvents",
    description: "event<Detail>() dispatches typed, bubbling CustomEvents from the host.",
    category: "core",
    source: eventsExample,
  },
  {
    id: "tracing",
    label: "Dev tracing (inspect)",
    description: "Dev-only reactive console tracing on the dependency-gated update path.",
    category: "core",
    source: tracingExample,
  },
  ...componentExamples.map(({ id, label, description, markup, tags, setup }) => ({
    id,
    label,
    description,
    category: "components" as const,
    kind: "component" as const,
    source: [
      ...(setup ? ['import { state } from "@naos-ui/core"'] : []),
      ...tags.map((tag) => `import "@naos-ui/primitives/${tag.slice(5)}"`),
      "",
      "export const options = {",
      '  styles: [":host { display: block; width: min(440px, 100%); font: 0.95rem/1.5 system-ui; color: var(--stage-fg, #0f172a); } section, form { display: grid; gap: 1rem; }"],',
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
