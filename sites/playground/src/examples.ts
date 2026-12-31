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

const nativeFormExample = `import { state } from "@naos-ui/core"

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
      accent-color: var(--naos-focus-ring, #0d7468);
    }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 0.85rem; }
    .field { display: grid; gap: 0.3rem; font-weight: 600; font-size: 0.85rem; }
    .field :is(input, select) { box-sizing: border-box; width: 100%; min-width: 0; font: inherit; font-weight: 400; }
    .field :is(input:not([type="range"]), select) {
      min-height: 2.3rem;
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--stage-border, #cbd5e1);
      border-radius: 0.45rem;
      background: transparent;
      color: inherit;
    }
    .toggles { display: flex; flex-wrap: wrap; gap: 1rem; padding-top: 0.25rem; }
    .toggles label { display: inline-flex; align-items: center; gap: 0.4rem; }
    .actions { display: flex; gap: 0.6rem; padding-top: 0.75rem; border-top: 1px solid var(--stage-border, #e2e8f0); }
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
      <label class="field">
        Release name
        <input name="title" value="v1.2 Platform Release" required />
      </label>
      <div class="grid-2">
        <label class="field">
          Channel
          <select name="channel">
            <option value="beta">Beta</option>
            <option value="canary">Canary</option>
            <option value="stable">Stable</option>
          </select>
        </label>
        <label class="field">
          Target date
          <input type="date" name="shipDate" value="2026-06-18" />
        </label>
      </div>
      <label class="field">
        Staged rollout (%)
        <input type="range" name="rollout" value="25" min="0" max="100" step="5" />
      </label>
      <div class="toggles">
        <label>
          <input type="checkbox" name="dsd" value="enabled" checked /> Emit DSD HTML
        </label>
        <label>
          <input type="checkbox" name="notify" value="yes" checked /> Notify changelog
        </label>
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
import "@naos-ui/primitives/dialog"
import "@naos-ui/primitives/menu"
import "@naos-ui/primitives/menu-item"
import "@naos-ui/primitives/popover"

export const options = {
  styles: [
    \`
    :host { display: block; width: min(460px, 100%); font: 0.92rem/1.5 system-ui, sans-serif; }
    .shell {
      --surface: #ffffff;
      --text: #0f172a;
      --muted: #475569;
      --line: #94a3b8;
      --accent: #0d7468;
      --accent-soft: #e6f6f3;
      --naos-focus-ring: var(--accent);
      --naos-dialog-bg: var(--surface);
      --naos-dialog-fg: var(--text);
      --naos-dialog-border: var(--line);
      --naos-dialog-title-fg: var(--accent);
      --naos-dialog-description-fg: var(--muted);
      --naos-dialog-trigger-bg: var(--accent);
      --naos-dialog-trigger-bg-hover: var(--accent);
      --naos-dialog-trigger-border: var(--accent);
      --naos-dialog-trigger-fg: var(--surface);
      --naos-menu-bg: var(--surface);
      --naos-menu-fg: var(--text);
      --naos-menu-border: var(--line);
      --naos-menu-trigger-bg: transparent;
      --naos-menu-trigger-bg-hover: var(--accent-soft);
      --naos-menu-trigger-border: var(--line);
      --naos-menu-trigger-fg: var(--text);
      --naos-menu-item-fg: var(--text);
      --naos-menu-item-active-bg: var(--accent-soft);
      --naos-menu-item-active-fg: var(--accent);
      --naos-popover-bg: var(--surface);
      --naos-popover-fg: var(--text);
      --naos-popover-border: var(--line);
      --naos-popover-title-fg: var(--accent);
      --naos-popover-description-fg: var(--muted);
      --naos-popover-trigger-bg: transparent;
      --naos-popover-trigger-bg-hover: var(--accent-soft);
      --naos-popover-trigger-border: var(--line);
      --naos-popover-trigger-fg: var(--text);
      display: grid;
      gap: 1rem;
      padding: 1.25rem;
      border: 1px solid var(--line);
      border-radius: 0.75rem;
      background: var(--surface);
      color: var(--text);
      transition: background 180ms ease, color 180ms ease, border-color 180ms ease;
    }
    .shell[data-theme="obsidian"] {
      --surface: #111827;
      --text: #f1f5f9;
      --muted: #cbd5e1;
      --line: #64748b;
      --accent: #2dd4bf;
      --accent-soft: #134e4a;
    }
    .shell[data-theme="indigo"] {
      --surface: #faf8ff;
      --text: #1e1b4b;
      --muted: #5b5485;
      --line: #a78bfa;
      --accent: #6d28d9;
      --accent-soft: #ede9fe;
    }
    p { margin: 0; color: var(--muted); }
    .swatches, .row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; }
    .swatch {
      border: 1px solid var(--line);
      border-radius: 999px;
      padding: 0.32rem 0.75rem;
      background: transparent;
      color: inherit;
      font: 600 0.8rem/1.2 inherit;
      cursor: pointer;
    }
    .swatch[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: var(--surface); }
    \`,
  ],
}

export function ShadowThemeStudio() {
  const theme = state("teal")

  return (
    <section class="shell" data-theme={theme()}>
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
      <p>One set of tokens reaches into every shadow root below. Open an overlay, then switch presets.</p>
      <div class="row">
        <naos-dialog label="Publish theme" title="Publish theme" description="The preset applies to every surface that reads these tokens." />
        <naos-menu label="Export as">
          <naos-menu-item value="css" label="CSS custom properties" />
          <naos-menu-item value="json" label="Design tokens JSON" />
        </naos-menu>
        <naos-popover label="Token details" title="Inherited tokens">Custom properties cross the Shadow DOM boundary.</naos-popover>
      </div>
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

const virtualListExample = `import { For, host, state, type VirtualListHandle } from "@naos-ui/core"

export const options = {
  styles: [
    \`
    :host { display: block; width: min(380px, 100%); font: 0.9rem/1.4 system-ui, sans-serif; color: var(--stage-fg, #0f172a); }
    section { display: grid; gap: 0.6rem; min-width: 0; }
    header { display: flex; justify-content: space-between; align-items: center; font-size: 0.82rem; font-variant-numeric: tabular-nums; color: var(--stage-muted, #475569); }
    form { display: flex; gap: 0.5rem; align-items: center; font-size: 0.82rem; }
    input { width: 6rem; }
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
  let list = null as VirtualListHandle | null
  let viewport = null as HTMLUListElement | null
  let target = null as HTMLInputElement | null

  return (
    <section>
      <header>
        <span>Window: {windowLabel()}</span>
        <strong>Selected: #{selected() + 1}</strong>
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const id = Number(target?.value) - 1
          list?.scrollToIndex(id, { align: "center", behavior: "instant" })
          // Render the row now, so it can take the focus.
          host().flushSync()
          viewport?.querySelector<HTMLElement>(\`[data-id="\${id}"]\`)?.focus({ preventScroll: true })
        }}
      >
        <label for="target">Go to row</label>
        <input id="target" ref={target} type="number" min="1" max="10000" value="5000" />
        <button type="submit">Go</button>
      </form>
      <ul ref={viewport} role="listbox" aria-label="Virtualized rows">
        <For
          each={rows()}
          virtual={{
            size: 36,
            overscan: 4,
            scroller: "self",
            ref: list,
            onRangeChange: ({ start, end, count }) => {
              windowLabel.set(\`\${start + 1}-\${end} / \${count.toLocaleString()}\`)
            },
          }}
        >
          {(row) => (
            <li
              key={row.id}
              role="option"
              tabindex="-1"
              data-id={row.id}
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

const pagedSearchExample = `import { effect, For, state } from "@naos-ui/core"
import { bindResource, paginatedResource } from "@naos-ui/data"

export const options = {
  styles: [
    \`
    :host { display: block; width: min(380px, 100%); font: 0.9rem/1.45 system-ui, sans-serif; color: var(--stage-fg, #0f172a); }
    section { display: grid; gap: 0.65rem; min-width: 0; }
    label { display: grid; gap: 0.3rem; font-weight: 600; font-size: 0.85rem; }
    input {
      box-sizing: border-box;
      width: 100%;
      min-height: 2.3rem;
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--stage-border, #cbd5e1);
      border-radius: 0.45rem;
      background: var(--stage-card, #ffffff);
      color: inherit;
      font: inherit;
      font-weight: 400;
    }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
      height: 14rem;
      overflow-y: auto;
      border: 1px solid var(--stage-border, #cbd5e1);
      border-radius: 0.5rem;
      background: var(--stage-card, #ffffff);
    }
    li {
      display: grid;
      align-content: center;
      box-sizing: border-box;
      height: 48px;
      padding: 0 0.75rem;
    }
    small { font-size: 0.75rem; color: var(--stage-muted, #475569); }
    .meta { display: flex; justify-content: space-between; font-size: 0.8rem; font-variant-numeric: tabular-nums; color: var(--stage-muted, #475569); }
    \`,
  ],
}

export function PagedCitySearch() {
  const query = state("")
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

  return (
    <section>
      <label>
        Destination hub
        <input
          type="search"
          placeholder="Search 500 server-paged hubs..."
          value={query()}
          onInput={(e) => query.set(e.currentTarget.value)}
        />
      </label>
      <ul aria-label="Matching hubs" tabIndex={0}>
        <For
          each={items()}
          virtual={{
            size: 48,
            overscan: 6,
            scroller: "self",
            onRangeChange: ({ end, count }) => {
              if (!hasMore() || loading() || end < count - 5) return
              const resource = resources().get(query().trim().toLowerCase())
              if (resource) void resource.loadMore()
            },
          }}
        >
          {(item) => (
            <li key={item.value}>
              <span>{item.label}</span>
              <small>{item.description}</small>
            </li>
          )}
        </For>
      </ul>
      <div class="meta">
        <span>Loaded: {items().length}</span>
        <strong>{loading() ? "Loading..." : hasMore() ? "Scroll for more" : "All loaded"}</strong>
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
      "Native controls inside one compiled component, with real FormData, submit, and reset.",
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
      "<For virtual={{ size: 36, onRangeChange, ref }}> windows large keyed lists with live range updates and jumps to any row.",
    category: "data-virtual",
    source: virtualListExample,
  },
  {
    id: "paged-search",
    label: "Async paged search",
    description:
      "A native search input over paginatedResource(), with <For virtual> loading the next page as you scroll.",
    category: "data-virtual",
    source: pagedSearchExample,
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
