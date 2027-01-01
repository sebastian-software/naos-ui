// Real-browser checks for `<For virtual>` and the `@naos-ui/virtual` drivers (Chromium).
// Run with `pnpm --filter @naos-ui/virtual test:browser` after `pnpm build:native && pnpm build`:
// it compiles components with the built compiler and bundles them against the built runtime.
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { chromium } from "@playwright/test"
import { build } from "tsdown"

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../..")
const { transformComponent } = await import(
  pathToFileURL(join(rootDir, "packages/compiler/dist/index.mjs")).href
)

const LIST_SOURCE = `
import { For, computed, state } from "@naos-ui/core"

export const options = {
  styles: [\`
  :host { display: block; }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-y: auto;
    height: 320px;
    border: 1px solid #ccc;
    box-sizing: border-box;
  }
  li[role="option"] {
    height: 32px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 8px;
  }
\`],
}

export function VirtualBenchList({
  items = [],
  filter = "",
}: {
  items?: Array<{ id: number; label: string }>
  filter?: string
} = {}) {
  const selected = state(-1)
  const isSelected = (id: number) => selected() === id
  const filtered = computed(() => globalThis.__filterItems(items, filter))

  return (
    <div>
      <button id="outside-btn" type="button">Outside</button>
      <ul role="listbox" part="list">
        <For each={filtered()} virtual={{ size: 32, overscan: 5, scroller: "self" }}>
          {(item) => (
            <li
              key={item.id}
              role="option"
              data-id={item.id}
              aria-selected={isSelected(item.id)}
              onClick={() => selected.set(item.id)}
            >
              <button type="button" class="row-btn">{item.label}</button>
              <closed-focus-cell data-id={item.id} />
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
`

const TABLE_SOURCE = `
import { For } from "@naos-ui/core"

export const options = {
  styles: [\`
  .viewport { overflow-y: auto; height: 240px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { height: 40px; padding: 0; box-sizing: border-box; }
\`],
}

export function VirtualBenchTable({
  rows = [],
}: {
  rows?: Array<{ id: number; name: string }>
} = {}) {
  return (
    <div class="viewport">
      <table>
        <thead>
          <tr><th>Name</th></tr>
        </thead>
        <tbody>
          <For each={rows} virtual={{ size: 40, overscan: 4 }}>
            {(row) => (
              <tr key={row.id} data-id={row.id}>
                <td>{row.name}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}
`

const MEASURED_SOURCE = `
import { For, type VirtualListHandle } from "@naos-ui/core"

export const options = {
  styles: [\`
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-y: auto;
    height: 320px;
    box-sizing: border-box;
  }
  li { box-sizing: border-box; }
\`],
}

export function VirtualMeasuredList({
  items = [],
  onList,
}: {
  items?: Array<{ id: number; height: number; label: string }>
  onList?: (list: VirtualListHandle) => void
} = {}) {
  return (
    <ul role="list">
      <For
        each={items}
        virtual={{
          estimate: 36,
          overscan: 4,
          scroller: "self",
          ref: (list) => onList?.(list),
        }}
      >
        {(item) => (
          <li key={item.id} data-id={item.id}>
            <div class="inner" style={\`height: \${item.height}px\`}>{item.label}</div>
          </li>
        )}
      </For>
    </ul>
  )
}
`

const CHAT_SOURCE = `
import { For } from "@naos-ui/core"

export const options = {
  styles: [\`
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-y: auto;
    height: 320px;
    box-sizing: border-box;
  }
  li { height: 40px; box-sizing: border-box; }
\`],
}

export function VirtualChatList({
  messages = [],
}: {
  messages?: Array<{ id: number; text: string }>
} = {}) {
  return (
    <ul role="list">
      <For each={messages} virtual={{ estimate: 40, overscan: 4, scroller: "self", anchor: "end" }}>
        {(msg) => (
          <li key={msg.id} data-id={msg.id}>
            {msg.text}
          </li>
        )}
      </For>
    </ul>
  )
}
`

const WINDOW_SOURCE = `
import { For } from "@naos-ui/core"

export const options = {
  styles: [\`
  .banner { height: 240px; }
  ul { margin: 0; padding: 0; list-style: none; }
  li { height: 48px; box-sizing: border-box; }
\`],
}

export function VirtualWindowList({
  items = [],
}: {
  items?: Array<{ id: number; label: string }>
} = {}) {
  return (
    <div>
      <div class="banner">Header</div>
      <ul role="list">
        <For each={items} virtual={{ estimate: 48, overscan: 4, scroller: "window" }}>
          {(item) => (
            <li key={item.id} data-id={item.id}>
              {item.label}
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
`

// Default `scroller: "parent"` with no scrolling ancestor: the page scrolls the document (#341).
const DOC_SOURCE = `
import { For } from "@naos-ui/core"

export const options = {
  styles: [\`
  ul { margin: 0; padding: 0; list-style: none; }
  li { height: 36px; box-sizing: border-box; }
\`],
}

export function VirtualDocFeed({ items = [] }: { items?: Array<{ id: number }> } = {}) {
  return (
    <ul role="list">
      <For each={items} virtual={{ size: 36 }}>
        {(item) => <li key={item.id} data-id={item.id}>{item.id}</li>}
      </For>
    </ul>
  )
}
`

const SCALED_CHAT_SOURCE = CHAT_SOURCE.replace("VirtualChatList", "VirtualScaledChat")
  .replace("estimate: 40", "estimate: 72, scaled: true")
  .replace("height: 40px", "height: 24px")

// Static content next to `<For virtual>` puts the rows in an element without a box.
const SIBLING_SOURCE = `
import { For, type VirtualListHandle } from "@naos-ui/core"

export const options = {
  styles: [\`
  .view { height: 400px; overflow-y: auto; }
  .grid { display: flex; flex-direction: column; gap: 8px; }
  .grid > *, .row { flex: none; }
  .head { height: 60px; position: sticky; top: 0; }
  .row { height: 40px; }
  .foot { height: 100px; }
\`],
}

export function VirtualSiblingList({
  items = [],
  onList,
}: {
  items?: Array<{ id: number }>
  onList?: (list: VirtualListHandle) => void
} = {}) {
  return (
    <div class="view">
      <div role="grid" class="grid">
        <div role="row" class="head">Header</div>
        <For each={items} virtual={{ size: 40, ref: (list) => onList?.(list) }}>
          {(item) => <div role="row" class="row" key={item.id} data-id={item.id}>{item.id}</div>}
        </For>
        <div class="foot">Footer</div>
      </div>
    </div>
  )
}
`

// `<Show>` and sibling elements put the rows into a wrapper without a box.
const WRAPPED_DRIVERS = {
  fixed: 'size: 40, scroller: "parent"',
  measured: 'estimate: 40, scroller: "parent"',
  scaled: 'size: 40, scaled: true, scroller: "parent"',
  window: 'size: 40, scroller: "window"',
}
const wrappedLists = Object.entries(WRAPPED_DRIVERS).flatMap(([driver, options]) =>
  ["show", "sibling"].flatMap((wrapper) =>
    ["start", "end"].map((anchor) => {
      const name = `Wrapped${[driver, wrapper, anchor].map((part) => part[0].toUpperCase() + part.slice(1)).join("")}`
      const list = `<For each={items} virtual={{ ${options}, anchor: "${anchor}", ref: (list) => onList?.(list) }}>
          {(item) => <li key={item.id} data-id={item.id}>{item.id}</li>}
        </For>`
      const source = `
import { For, Show, type VirtualListHandle } from "@naos-ui/core"

export const options = {
  styles: [\`
  ul { margin: 0; padding: 0; list-style: none; ${driver === "window" ? "" : "height: 400px; overflow: auto;"} }
  li { height: 40px; box-sizing: border-box; }
\`],
}

export function ${name}({
  items = [],
  open = true,
  onList,
}: {
  items?: Array<{ id: number }>
  open?: boolean
  onList?: (list: VirtualListHandle) => void
} = {}) {
  return <ul>${wrapper === "show" ? `<Show when={open}>${list}</Show>` : `<li>{open ? "Header" : ""}</li>${list}`}</ul>
}
`
      return { name, driver, wrapper, anchor, source }
    }),
  ),
)

const packageJsonPath = join(rootDir, "packages/virtual/package.json")
const compiledList = transformComponent({
  source: LIST_SOURCE,
  filename: join(rootDir, "packages/virtual/src/virtual-bench-list.wc.tsx"),
  packageJsonPath,
})
const compiledTable = transformComponent({
  source: TABLE_SOURCE,
  filename: join(rootDir, "packages/virtual/src/virtual-bench-table.wc.tsx"),
  packageJsonPath,
})
const compiledMeasured = transformComponent({
  source: MEASURED_SOURCE,
  filename: join(rootDir, "packages/virtual/src/virtual-measured-list.wc.tsx"),
  packageJsonPath,
})
const compiledChat = transformComponent({
  source: CHAT_SOURCE,
  filename: join(rootDir, "packages/virtual/src/virtual-chat-list.wc.tsx"),
  packageJsonPath,
})
const compiledScaledChat = transformComponent({
  source: SCALED_CHAT_SOURCE,
  filename: join(rootDir, "packages/virtual/src/virtual-scaled-chat.wc.tsx"),
  packageJsonPath,
})
const compiledSibling = transformComponent({
  source: SIBLING_SOURCE,
  filename: join(rootDir, "packages/virtual/src/virtual-sibling-list.wc.tsx"),
  packageJsonPath,
})
const compiledWindow = transformComponent({
  source: WINDOW_SOURCE,
  filename: join(rootDir, "packages/virtual/src/virtual-window-list.wc.tsx"),
  packageJsonPath,
})

for (const list of wrappedLists) {
  list.compiled = transformComponent({
    source: list.source,
    filename: join(rootDir, `packages/virtual/src/${list.name}.wc.tsx`),
    packageJsonPath,
  })
}
const compiledDoc = transformComponent({
  source: DOC_SOURCE,
  filename: join(rootDir, "packages/virtual/src/virtual-doc-feed.wc.tsx"),
  packageJsonPath,
})

const workDir = mkdtempSync(join(tmpdir(), "naos-virtual-e2e-"))
try {
  const runtimePath = join(rootDir, "packages/runtime/dist/internal.mjs")
  const virtualPath = join(rootDir, "packages/virtual/dist/index.mjs")
  const rewrite = (code) =>
    code
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(runtimePath))
      .replaceAll('"@naos-ui/virtual"', JSON.stringify(virtualPath))

  writeFileSync(join(workDir, "list.mjs"), rewrite(compiledList.code))
  writeFileSync(join(workDir, "table.mjs"), rewrite(compiledTable.code))
  writeFileSync(join(workDir, "measured.mjs"), rewrite(compiledMeasured.code))
  writeFileSync(join(workDir, "chat.mjs"), rewrite(compiledChat.code))
  writeFileSync(join(workDir, "scaled-chat.mjs"), rewrite(compiledScaledChat.code))
  writeFileSync(join(workDir, "sibling.mjs"), rewrite(compiledSibling.code))
  writeFileSync(join(workDir, "window.mjs"), rewrite(compiledWindow.code))
  writeFileSync(join(workDir, "doc.mjs"), rewrite(compiledDoc.code))
  for (const { name, compiled } of wrappedLists) {
    writeFileSync(join(workDir, `${name}.mjs`), rewrite(compiled.code))
  }
  writeFileSync(
    join(workDir, "entry.mjs"),
    `
    class ClosedFocusCell extends HTMLElement {
      #input
      constructor() {
        super()
        const root = this.attachShadow({ mode: "closed" })
        this.#input = document.createElement("input")
        this.#input.type = "text"
        root.append(this.#input)
      }
      focusInner() {
        this.#input.focus()
      }
      hasInnerFocus() {
        return this.#input.matches(":focus")
      }
    }
    customElements.define("closed-focus-cell", ClosedFocusCell)
    import "./list.mjs"
    import "./table.mjs"
    import "./measured.mjs"
    import "./chat.mjs"
    import "./scaled-chat.mjs"
    import "./sibling.mjs"
    import "./window.mjs"
    import "./doc.mjs"
    ${wrappedLists.map(({ name }) => `import "./${name}.mjs"`).join("\n    ")}
    import * as NaosVirtual from ${JSON.stringify(virtualPath)}
    import { resolveScroller } from ${JSON.stringify(join(rootDir, "packages/virtual/src/dom.ts"))}
    globalThis.__naosVirtual = NaosVirtual
    globalThis.__naosResolveScroller = resolveScroller
    `,
  )

  const outDir = join(workDir, "out")
  await build({
    clean: true,
    // Run from the package folder, tsdown would merge the package's own config
    // and could split the bundle into chunks the page can't load.
    config: false,
    dts: false,
    entry: { app: join(workDir, "entry.mjs") },
    format: ["esm"],
    logLevel: "silent",
    minify: false,
    outDir,
    platform: "browser",
    target: "es2022",
    treeshake: false,
  })
  const bundleCode = readFileSync(join(outDir, "app.js"), "utf8")

  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
    const pageErrors = []
    page.on("pageerror", (err) => pageErrors.push(String(err)))

    await page.setContent(`<!doctype html><html><body><script>
      globalThis.__filterRuns = 0;
      globalThis.__filterItems = (list, q) => {
        globalThis.__filterRuns += 1;
        return q ? list.filter((item) => item.label.includes(q)) : list;
      };
    </script></body></html>`)
    await page.addScriptTag({ type: "module", content: bundleCode })

    const results = await page.evaluate(
      async ({ listTag, tableTag, measuredTag, chatTag, windowTag }) => {
        const waitFrames = async (n = 3) => {
          for (let i = 0; i < n; i += 1) {
            await new Promise((r) => requestAnimationFrame(r))
          }
        }

        // 1. Mount 100,000 items in list element
        const items = Array.from({ length: 100_000 }, (_, i) => ({
          id: i,
          label: i % 10 === 0 ? `Special-${i}` : `Item-${i}`,
        }))
        const listEl = document.createElement(listTag)
        listEl.items = items
        document.body.append(listEl)
        await waitFrames()

        const ul = listEl.shadowRoot.querySelector("ul")
        const rows = () => [...ul.querySelectorAll('li[role="option"]')]
        const spacers = () => [...ul.querySelectorAll("[data-naos-virtual-spacer]")]

        const initialCount = rows().length
        const initialScrollHeight = ul.scrollHeight
        const filterRunsAfterMount = globalThis.__filterRuns

        // 2. Retained node identity check on 1-row scroll
        const row5Before = ul.querySelector('li[data-id="5"]')
        ul.scrollTop = 32
        await waitFrames()
        const row5After = ul.querySelector('li[data-id="5"]')
        const sameIdentity = row5Before === row5After

        // 3. Scroll to middle (row 50,000) & verify content, ARIA, and zero computed recompute
        ul.scrollTop = 50_000 * 32
        await waitFrames()
        const midRows = rows()
        const midIds = midRows.map((r) => Number(r.dataset.id))
        const midAriaOk = midRows.every(
          (r) =>
            r.getAttribute("aria-setsize") === "100000" &&
            r.getAttribute("aria-posinset") === String(Number(r.dataset.id) + 1),
        )
        const filterRunsAfterScroll = globalThis.__filterRuns

        // 4. Keyed selection works on windowed list
        const row50k = ul.querySelector('li[data-id="50000"]')
        row50k.click()
        await waitFrames(1)
        const selectedAfterClick = row50k.getAttribute("aria-selected")

        // 5. Scroll to very end (row 99,999)
        ul.scrollTop = 100_000 * 32
        await waitFrames()
        const endIds = rows().map((r) => Number(r.dataset.id))
        const hasLastRow = endIds.includes(99_999)
        const lastRowPos = ul.querySelector('li[data-id="99999"]')?.getAttribute("aria-posinset")

        // 6. Focus survival + exact coordinate + lazy focusout cleanup (Option B2)
        ul.scrollTop = 0
        await waitFrames()
        const focusRow = ul.querySelector('li[data-id="5"]')
        const focusBtn = focusRow.querySelector("button.row-btn")
        focusBtn.focus()
        const focusedBeforeScroll = listEl.shadowRoot.activeElement === focusBtn

        ul.scrollTop = 50_000 * 32
        await waitFrames()
        const focusRowPinned = ul.querySelector('li[data-id="5"]')
        const focusSurvived =
          focusRowPinned === focusRow && listEl.shadowRoot.activeElement === focusBtn
        // Row 5 stays at its true coordinate (5 * 32 = 160), not sticking at scrollTop!
        const pinnedOffsetTop = focusRowPinned.offsetTop - ul.offsetTop - ul.clientTop
        const pinnedSpacerCount = spacers().length

        // Blur focus to outside button -> lazy focusout cleanup unmounts row 5 immediately!
        listEl.shadowRoot.querySelector("#outside-btn").focus()
        await waitFrames()
        const unmountedAfterBlur = ul.querySelector('li[data-id="5"]') === null

        // 7. Focus inside a CLOSED Shadow Root survives scrolling out of window
        ul.scrollTop = 0
        await waitFrames()
        const closedRow = ul.querySelector('li[data-id="4"]')
        const closedCell = closedRow.querySelector("closed-focus-cell")
        closedCell.focusInner()
        ul.scrollTop = 40_000 * 32
        await waitFrames()
        const closedFocusSurvived =
          ul.querySelector('li[data-id="4"]') === closedRow && closedCell.hasInnerFocus()
        listEl.shadowRoot.querySelector("#outside-btn").focus()
        await waitFrames()

        // 8. Filtering recomputes and updates aria-setsize / aria-posinset
        ul.scrollTop = 0
        listEl.filter = "Special-"
        await waitFrames()
        const filteredRows = rows()
        const filteredSetSize = filteredRows[0]?.getAttribute("aria-setsize")
        const filteredPos0 = filteredRows[0]?.getAttribute("aria-posinset")
        const filterRunsAfterFilter = globalThis.__filterRuns

        // 9. Disconnect & Reconnect preserves scrolling behavior (filter "Special-" keeps every 10th id, so index 2000 = id 20000)
        listEl.remove()
        await waitFrames(1)
        document.body.append(listEl)
        await waitFrames()
        const reconnectedUl = listEl.shadowRoot.querySelector("ul")
        reconnectedUl.scrollTop = 2000 * 32
        await waitFrames()
        const reconnectedIds = [...reconnectedUl.querySelectorAll('li[role="option"]')].map((r) =>
          Number(r.dataset.id),
        )

        // 10. Table <tbody> virtualization + aria-rowcount / aria-rowindex
        const tableEl = document.createElement(tableTag)
        tableEl.rows = Array.from({ length: 10_000 }, (_, i) => ({ id: i, name: `Row ${i}` }))
        document.body.append(tableEl)
        await waitFrames()
        const table = tableEl.shadowRoot.querySelector("table")
        const viewport = tableEl.shadowRoot.querySelector(".viewport")
        const theadRowIndex = table.querySelector("thead tr").getAttribute("aria-rowindex")
        const tableRowCount = table.getAttribute("aria-rowcount")
        const bodyRowsTop = [...table.querySelectorAll("tbody tr:not([aria-hidden])")]
        const topBodyRow0Index = bodyRowsTop[0]?.getAttribute("aria-rowindex")

        viewport.scrollTop = 5000 * 40
        await waitFrames()
        const bodyRowsMid = [...table.querySelectorAll("tbody tr:not([aria-hidden])")]
        const midTableRowCount = bodyRowsMid.length
        const midTableAriaOk = bodyRowsMid.every(
          (tr) => tr.getAttribute("aria-rowindex") === String(Number(tr.dataset.id) + 2),
        )

        // 11. Phase 2: Measured variable-height list + jump correction above anchor
        const measuredItems = Array.from({ length: 5000 }, (_, i) => ({
          id: i,
          height: i % 3 === 0 ? 28 : i % 3 === 1 ? 56 : 96,
          label: `Var ${i}`,
        }))
        const measuredEl = document.createElement(measuredTag)
        measuredEl.items = measuredItems
        document.body.append(measuredEl)
        await waitFrames(4)
        const measuredUl = measuredEl.shadowRoot.querySelector("ul")
        const measuredMountedCount = measuredUl.querySelectorAll("li:not([aria-hidden])").length
        const measuredScrollHeight = measuredUl.scrollHeight

        // Scroll down so an observed row sits above scrollTop, then grow that row via data update by +60px
        measuredUl.scrollTop = 260
        await waitFrames(4)
        const scrollTopBeforeGrow = measuredUl.scrollTop
        const rowAbove = measuredUl.querySelector('li[data-id="1"]')
        const rowAboveExpanded = Boolean(rowAbove)
        if (rowAbove) {
          measuredEl.items = measuredItems.map((it) =>
            it.id === 1 ? { ...it, height: it.height + 60 } : it,
          )
          await waitFrames(4)
        }
        const scrollTopAfterGrow = measuredUl.scrollTop

        // 12. Phase 2: Chat anchor="end" + streaming append + shift prepend
        const chatMessages = Array.from({ length: 500 }, (_, i) => ({
          id: i + 1,
          text: `Msg ${i + 1}`,
        }))
        const chatEl = document.createElement(chatTag)
        chatEl.messages = chatMessages
        document.body.append(chatEl)
        await waitFrames(4)
        const chatUl = chatEl.shadowRoot.querySelector("ul")
        const chatInitialHasLast = Boolean(chatUl.querySelector('li[data-id="500"]'))
        const chatInitialAtBottom =
          Math.abs(chatUl.scrollHeight - chatUl.clientHeight - chatUl.scrollTop) <= 2

        const afterStream = [
          ...chatMessages,
          ...Array.from({ length: 5 }, (_, i) => ({ id: 501 + i, text: `Msg ${501 + i}` })),
        ]
        chatEl.messages = afterStream
        await waitFrames(4)
        const chatStreamHas505 = Boolean(chatUl.querySelector('li[data-id="505"]'))
        const chatStreamAtBottom =
          Math.abs(chatUl.scrollHeight - chatUl.clientHeight - chatUl.scrollTop) <= 2

        chatUl.scrollTop = 4000
        await waitFrames(4)
        const chatBeforePrepend = chatUl.scrollTop
        chatEl.messages = [
          ...Array.from({ length: 20 }, (_, i) => ({ id: -19 + i, text: `Old ${i}` })),
          ...afterStream,
        ]
        await waitFrames(4)
        const chatAfterPrepend = chatUl.scrollTop

        // 13. Phase 2: Window-scrolled list
        listEl.remove()
        tableEl.remove()
        measuredEl.remove()
        chatEl.remove()
        const windowEl = document.createElement(windowTag)
        windowEl.items = Array.from({ length: 2000 }, (_, i) => ({ id: i, label: `Win ${i}` }))
        document.body.append(windowEl)
        await waitFrames(4)
        const windowUl = windowEl.shadowRoot.querySelector("ul")
        const windowInitialCount = windowUl.querySelectorAll("li:not([aria-hidden])").length
        window.scrollTo(0, 240 + 500 * 48)
        await waitFrames(4)
        const windowMidHas500 = Boolean(windowUl.querySelector('li[data-id="500"]'))
        const windowMidCount = windowUl.querySelectorAll("li:not([aria-hidden])").length
        const windowMidPos = windowUl
          .querySelector('li[data-id="500"]')
          ?.getAttribute("aria-posinset")

        return {
          initialCount,
          initialScrollHeight,
          filterRunsAfterMount,
          filterRunsAfterScroll,
          filterRunsAfterFilter,
          sameIdentity,
          midCount: midRows.length,
          midHas50k: midIds.includes(50_000),
          midAriaOk,
          selectedAfterClick,
          hasLastRow,
          lastRowPos,
          focusedBeforeScroll,
          focusSurvived,
          pinnedOffsetTop,
          pinnedSpacerCount,
          unmountedAfterBlur,
          closedFocusSurvived,
          filteredSetSize,
          filteredPos0,
          reconnectedHas2000: reconnectedIds.includes(20_000),
          theadRowIndex,
          tableRowCount,
          topBodyRow0Index,
          midTableRowCount,
          midTableAriaOk,
          measuredMountedCount,
          measuredScrollHeight,
          rowAboveExpanded,
          scrollTopBeforeGrow,
          scrollTopAfterGrow,
          chatInitialHasLast,
          chatInitialAtBottom,
          chatStreamHas505,
          chatStreamAtBottom,
          chatBeforePrepend,
          chatAfterPrepend,
          windowInitialCount,
          windowMidHas500,
          windowMidCount,
          windowMidPos,
        }
      },
      {
        listTag: compiledList.tagName,
        tableTag: compiledTable.tagName,
        measuredTag: compiledMeasured.tagName,
        chatTag: compiledChat.tagName,
        windowTag: compiledWindow.tagName,
      },
    )

    assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join("; ")}`)
    assert.ok(
      results.initialCount > 0 && results.initialCount < 100,
      `expected <100 rows, got ${results.initialCount}`,
    )
    assert.equal(results.initialScrollHeight, 100_000 * 32)
    assert.equal(results.sameIdentity, true, "retained row must keep identical DOM node reference")
    assert.ok(
      results.midCount > 0 && results.midCount < 100,
      `expected <100 mid rows, got ${results.midCount}`,
    )
    assert.equal(results.midHas50k, true, "middle window should include item 50,000")
    assert.equal(
      results.midAriaOk,
      true,
      "aria-setsize and aria-posinset must match logical indices",
    )
    assert.equal(
      results.filterRunsAfterScroll,
      results.filterRunsAfterMount,
      "computed() must NOT re-evaluate on structural scroll flushes",
    )
    assert.equal(results.selectedAfterClick, "true", "keyed selector selection must work")
    assert.equal(results.hasLastRow, true, "fling to end should render row 99,999")
    assert.equal(results.lastRowPos, "100000")
    assert.equal(results.focusedBeforeScroll, true)
    assert.equal(results.focusSurvived, true, "focused row must survive scrolling out of window")
    assert.equal(
      results.pinnedOffsetTop,
      5 * 32,
      "pinned row must remain at its exact logical coordinate (160px)",
    )
    assert.equal(
      results.pinnedSpacerCount,
      3,
      "pinned out-of-window row should split into 3 spacers",
    )
    assert.equal(
      results.unmountedAfterBlur,
      true,
      "lazy focusout cleanup must unmount pinned row on blur",
    )
    assert.equal(
      results.closedFocusSurvived,
      true,
      "focus inside closed Shadow Root must survive scroll",
    )
    assert.equal(results.filteredSetSize, "10000")
    assert.equal(results.filteredPos0, "1")
    assert.ok(results.filterRunsAfterFilter > results.filterRunsAfterScroll)
    assert.equal(
      results.reconnectedHas2000,
      true,
      "disconnect/reconnect must rebind virtual scrolling",
    )
    assert.equal(results.theadRowIndex, "1")
    assert.equal(results.tableRowCount, "10001")
    assert.equal(results.topBodyRow0Index, "2")
    assert.ok(results.midTableRowCount > 0 && results.midTableRowCount < 50)
    assert.equal(results.midTableAriaOk, true, "table aria-rowindex must include header row offset")
    assert.ok(
      results.measuredMountedCount > 0 && results.measuredMountedCount < 60,
      `measured list mounted ${results.measuredMountedCount} rows`,
    )
    // Median of {28, 56, 96} is 56, so scrollHeight moves well above initial 5000*36 = 180,000
    assert.ok(
      results.measuredScrollHeight > 220_000,
      `expected median adoption to raise scrollHeight above 220k, got ${results.measuredScrollHeight}`,
    )
    assert.equal(results.rowAboveExpanded, true)
    assert.equal(
      results.scrollTopAfterGrow - results.scrollTopBeforeGrow,
      60,
      "growing a row above the viewport must apply +60px jump correction",
    )
    assert.equal(results.chatInitialHasLast, true, "anchor=end must mount final message initially")
    assert.equal(results.chatInitialAtBottom, true, "anchor=end must land scrolled to bottom")
    assert.equal(results.chatStreamHas505, true, "streaming append must show latest message")
    assert.equal(results.chatStreamAtBottom, true, "streaming append must remain pinned to bottom")
    assert.equal(
      results.chatAfterPrepend - results.chatBeforePrepend,
      20 * 40,
      "shift prepend of 20x40px items must shift scrollTop by +800px",
    )
    assert.ok(results.windowInitialCount > 0 && results.windowInitialCount < 60)
    assert.equal(
      results.windowMidHas500,
      true,
      "windowDriver must render item 500 at target scrollY",
    )
    assert.ok(results.windowMidCount > 0 && results.windowMidCount < 60)
    assert.equal(results.windowMidPos, "501")

    console.log("ALL REAL-BROWSER VIRTUALIZATION E2E ASSERTIONS PASSED:", results)

    // Regressions from the December 2026 audit (#341, #342, #344, #346), on a fresh page.
    const page2 = await browser.newPage({ viewport: { width: 800, height: 600 } })
    const page2Errors = []
    page2.on("pageerror", (err) => page2Errors.push(String(err)))
    await page2.setContent(`<!doctype html><html><body style="margin:0"></body></html>`)
    await page2.addScriptTag({ type: "module", content: bundleCode })
    const audit = await page2.evaluate(
      async ({ measuredTag, docTag }) => {
        const waitFrames = async (n = 3) => {
          for (let i = 0; i < n; i += 1) {
            await new Promise((r) => requestAnimationFrame(r))
          }
        }
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
        const mountedRows = (root) => root.querySelectorAll("li:not([aria-hidden])")
        const mountMeasured = async (items, onList) => {
          const el = document.createElement(measuredTag)
          el.items = items
          el.onList = onList
          document.body.append(el)
          await waitFrames(4)
          return { el, ul: el.shadowRoot.querySelector("ul") }
        }
        const rows = (length, height) =>
          Array.from({ length }, (_, i) => ({ id: i, height: height(i), label: `Row ${i}` }))

        // #341: no scrolling ancestor, the document scrolls.
        const header = document.createElement("div")
        header.style.height = "100px"
        const docEl = document.createElement(docTag)
        docEl.items = Array.from({ length: 20_000 }, (_, i) => ({ id: i }))
        document.body.append(header, docEl)
        await waitFrames(4)
        const docUl = docEl.shadowRoot.querySelector("ul")
        window.scrollTo(0, 100 + 1000 * 36)
        await waitFrames(4)
        const docRow = docUl.querySelector('li[data-id="1000"]')
        const docRowTop = docRow ? Math.round(docRow.getBoundingClientRect().top) : null
        const docMounted = mountedRows(docUl).length
        docEl.remove()
        header.remove()
        window.scrollTo(0, 0)

        // #341: a height-constrained <body> with containment scrolls itself.
        const bodyFeed = document.createElement(docTag)
        bodyFeed.items = Array.from({ length: 20_000 }, (_, i) => ({ id: i }))
        document.body.style.cssText =
          "margin:0;height:400px;overflow-y:auto;container-type:inline-size"
        document.body.append(bodyFeed)
        await waitFrames(4)
        document.body.scrollTop = 1000 * 36
        await waitFrames(4)
        const bodyFeedUl = bodyFeed.shadowRoot.querySelector("ul")
        const bodyRow = bodyFeedUl.querySelector('li[data-id="1000"]')
        const bodyRowTop = bodyRow ? Math.round(bodyRow.getBoundingClientRect().top) : null
        bodyFeed.remove()
        document.body.style.cssText = "margin:0"

        // #344: three rows above the anchor grow in one ResizeObserver batch.
        const batchItems = rows(1000, () => 36)
        const batch = await mountMeasured(batchItems)
        batch.ul.scrollTop = 100 * 36
        await waitFrames(4)
        const anchorBefore = batch.ul.querySelector('li[data-id="100"]').getBoundingClientRect().top
        batch.el.items = batchItems.map((it) =>
          it.id >= 97 && it.id <= 99 ? { ...it, height: 76 } : it,
        )
        await waitFrames(4)
        const anchorAfter = batch.ul.querySelector('li[data-id="100"]').getBoundingClientRect().top
        batch.el.remove()

        // #342: rows already match the estimate, so scrollToIndex leaves its target pending.
        let list = null
        const jump = await mountMeasured(
          rows(10_000, () => 36),
          (handle) => (list = handle),
        )
        list.scrollToIndex(500, { align: "start" })
        await waitFrames(4)
        await sleep(300)
        const jumpTop = jump.ul.scrollTop
        jump.ul.scrollTop = 50_000
        await waitFrames(6)
        const userTop = jump.ul.scrollTop
        jump.el.remove()

        // #346: a sort moves retained rows to new indices.
        const tall = [0, 1, 2].map((id) => ({ id, height: 150, label: `Tall ${id}` }))
        const short = Array.from({ length: 197 }, (_, i) => ({
          id: i + 3,
          height: 20,
          label: `Short ${i + 3}`,
        }))
        const sorted = await mountMeasured([...tall, ...short])
        sorted.el.items = [...short, ...tall]
        await waitFrames(6)
        const sortedRows = mountedRows(sorted.ul)
        const sortedFillBottom = Math.round(
          sortedRows[sortedRows.length - 1].getBoundingClientRect().bottom,
        )
        const sortedViewportBottom = Math.round(sorted.ul.getBoundingClientRect().bottom)
        const sortedFirstId = sortedRows[0].dataset.id
        sorted.el.remove()

        return {
          docRowTop,
          docMounted,
          bodyRowTop,
          anchorShift: Math.round(anchorAfter - anchorBefore),
          jumpTop,
          userTop,
          sortedFirstId,
          sortedFillBottom,
          sortedViewportBottom,
        }
      },
      { measuredTag: compiledMeasured.tagName, docTag: compiledDoc.tagName },
    )
    await page2.close()

    assert.deepEqual(page2Errors, [], `unexpected page errors: ${page2Errors.join("; ")}`)
    assert.equal(audit.docRowTop, 0, "#341: row 1000 must sit at the top of the scrolled document")
    assert.equal(audit.bodyRowTop, 0, "#341: a contained, scrolling <body> drives the list")
    assert.ok(
      audit.docMounted > 16 && audit.docMounted < 60,
      `#341: expected a windowed slice of rows, got ${audit.docMounted}`,
    )
    assert.equal(
      audit.anchorShift,
      0,
      "#344: batch-measured rows above the anchor must not shift it",
    )
    assert.equal(audit.jumpTop, 500 * 36, "#342: scrollToIndex(500) lands on row 500")
    assert.equal(audit.userTop, 50_000, "#342: a later user scroll must not be pulled back")
    assert.equal(audit.sortedFirstId, "3", "#346: the sorted list starts with the first short row")
    assert.ok(
      audit.sortedFillBottom >= audit.sortedViewportBottom,
      `#346: rows must fill the viewport after a sort (${audit.sortedFillBottom} < ${audit.sortedViewportBottom})`,
    )
    console.log("AUDIT REGRESSIONS PASSED:", audit)

    // P2 regressions from the December 2026 audit (#369, #371, #373, #375, #377),
    // driving the drivers directly with a minimal renderer.
    const page3 = await browser.newPage({ viewport: { width: 800, height: 600 } })
    const page3Errors = []
    page3.on("pageerror", (err) => page3Errors.push(String(err)))
    await page3.setContent(`<!doctype html><html><body style="margin:0"></body></html>`)
    await page3.addScriptTag({ type: "module", content: bundleCode })
    const p2 = await page3.evaluate(async () => {
      const V = globalThis.__naosVirtual
      const waitFrames = async (n = 3) => {
        for (let i = 0; i < n; i += 1) {
          await new Promise((r) => requestAnimationFrame(r))
        }
      }
      const settle = async () => {
        await waitFrames(4)
        await new Promise((r) => setTimeout(r, 200))
        await waitFrames(2)
      }
      /**
       * Mounts a driver whose rows are plain divs sized by `rowSize(i)`. With
       * `emptyFirst`, renders remove the old rows before asking for segments.
       */
      const mount = ({
        create,
        layout,
        list,
        horizontal = false,
        rowSize,
        options,
        emptyFirst = false,
      }) => {
        let driver
        const render = () => {
          for (const old of Array.from(list.children)) driver.unobserveRow(old)
          if (emptyFirst) list.replaceChildren()
          const nodes = []
          for (const seg of driver.segments()) {
            if (seg.kind === "spacer") {
              nodes.push(
                horizontal
                  ? V.syncHorizontalSpacer(list, undefined, seg.size)
                  : V.syncSpacer(list, undefined, seg.size),
              )
              continue
            }
            for (let i = seg.start; i < seg.end; i += 1) {
              const row = document.createElement("div")
              row.dataset.i = String(i)
              row.style.cssText = horizontal
                ? `flex:0 0 ${rowSize(i)}px;height:24px;box-sizing:border-box`
                : `height:${rowSize(i)}px;box-sizing:border-box`
              nodes.push(row)
            }
          }
          list.replaceChildren(...nodes)
          for (const node of nodes) {
            if (node.dataset.i !== undefined) driver.observeRow(node, Number(node.dataset.i))
          }
        }
        driver = create(list, { layout, onRange: render, ...options })
        driver.setLength(layout.length())
        render()
        return { driver, render }
      }
      const rowEdge = (list, i, edge) => {
        const row = list.querySelector(`[data-i="${i}"]`)
        return row ? row.getBoundingClientRect()[edge] : null
      }
      const result = {}

      // #369: a header above the list grows to 3,000px, then the reader scrolls.
      for (const kind of ["fixed", "measured"]) {
        const scroller = document.createElement("div")
        scroller.style.cssText = "height:400px;overflow-y:auto"
        const header = document.createElement("div")
        const list = document.createElement("div")
        scroller.append(header, list)
        document.body.append(scroller)
        const layout = kind === "fixed" ? V.fixedLayout(36) : V.measuredLayout(36)
        layout.setLength(10_000)
        const { driver } = mount({
          create: V.containerDriver,
          layout,
          list,
          rowSize: () => 36,
          options: { scroller },
        })
        await waitFrames(2)
        header.style.height = "3000px"
        await waitFrames(2)
        scroller.scrollTop = 3000 + 1000
        await settle()
        const top = scroller.getBoundingClientRect().top
        const visible = Array.from(list.querySelectorAll("[data-i]")).filter((row) => {
          const rect = row.getBoundingClientRect()
          return rect.bottom > top && rect.top < top + 400
        })
        result[`header_${kind}_first`] = visible[0]?.dataset.i ?? null
        result[`header_${kind}_count`] = visible.length
        driver.destroy()
        scroller.remove()
      }

      // #371: horizontal scrollers in LTR and RTL (where scrollLeft runs from 0 to negative values).
      for (const dir of ["ltr", "rtl"]) {
        for (const kind of ["fixed", "measured"]) {
          const list = document.createElement("div")
          list.dir = dir
          list.style.cssText = "width:400px;overflow-x:auto;display:flex"
          document.body.append(list)
          const layout = kind === "fixed" ? V.fixedLayout(100) : V.measuredLayout(100)
          layout.setLength(200)
          const { driver } = mount({
            create: V.scaledContainerDriver,
            layout,
            list,
            horizontal: true,
            rowSize: () => 100,
            options: { axis: "horizontal", scroller: "self", overscan: 2 },
          })
          await waitFrames(2)
          const rect = list.getBoundingClientRect()
          // Distance of a column's start edge from the scroller's start edge.
          // A column that isn't rendered yields null, so the check can't pass by accident.
          const startGap = (i) => {
            const edge = rowEdge(list, i, dir === "rtl" ? "right" : "left")
            if (edge === null) return null
            return dir === "rtl" ? rect.right - edge : edge - rect.left
          }
          list.scrollLeft = dir === "rtl" ? -5000 : 5000
          await settle()
          result[`${dir}_${kind}_col50`] = startGap(50)
          driver.scrollToIndex(120, { align: "start" })
          await settle()
          result[`${dir}_${kind}_scrollLeft`] = list.scrollLeft
          result[`${dir}_${kind}_col120`] = startGap(120)
          // 100M px, beyond every browser's element-size limit: only a scaled list gets there.
          driver.setLength(1_000_000)
          driver.scrollToIndex(600_000, { align: "start" })
          await settle()
          result[`${dir}_${kind}_col600000`] = startGap(600_000)
          driver.destroy()
          list.remove()
        }
      }

      // Scaled lists that empty their container before asking for segments.
      for (const axis of ["vertical", "horizontal"]) {
        for (const kind of ["fixed", "measured"]) {
          const horizontal = axis === "horizontal"
          const list = document.createElement("div")
          list.style.cssText = horizontal
            ? "width:400px;overflow-x:auto;display:flex"
            : "height:400px;overflow-y:auto"
          document.body.append(list)
          const layout = kind === "fixed" ? V.fixedLayout(100) : V.measuredLayout(100)
          layout.setLength(120_000)
          const { driver } = mount({
            create: V.scaledContainerDriver,
            layout,
            list,
            horizontal,
            rowSize: () => 100,
            options: { axis, scroller: "self" },
            emptyFirst: true,
          })
          await waitFrames(2)
          const edge = horizontal ? "left" : "top"
          const gap = (i) => {
            const at = rowEdge(list, i, edge)
            return at === null ? null : at - list.getBoundingClientRect()[edge]
          }
          driver.scrollToIndex(60_000, { align: "start" })
          await settle()
          const jumped = gap(60_000)
          // A small step, like a wheel or key press, that needs new rows.
          list.scrollBy({ [edge]: 700, behavior: "instant" })
          await settle()
          result[`emptyFirst_${axis}_${kind}`] = [jumped, gap(60_007)]
          driver.destroy()
          list.remove()
        }
      }

      // #373: measured column widths with the horizontal driver.
      {
        const list = document.createElement("div")
        list.style.cssText = "width:400px;overflow-x:auto;display:flex"
        document.body.append(list)
        const layout = V.measuredLayout(100)
        layout.setLength(50)
        const { driver } = mount({
          create: V.scaledContainerDriver,
          layout,
          list,
          horizontal: true,
          rowSize: () => 180,
          options: { axis: "horizontal", scroller: "self" },
        })
        await settle()
        result.columnSize = layout.size(0)
        driver.destroy()
        list.remove()
      }

      // #375 and #377: scaled lists (10M rows of 36px, about 36x the DOM range).
      {
        const list = document.createElement("div")
        list.style.cssText = "height:400px;overflow-y:auto"
        document.body.append(list)
        const layout = V.fixedLayout(36)
        layout.setLength(10_000_000)
        const { driver, render } = mount({
          create: V.scaledContainerDriver,
          layout,
          list,
          rowSize: () => 36,
          options: { scroller: "self" },
        })
        const top = list.getBoundingClientRect().top
        const misses = []
        for (const target of [3_141_593, 5_000_123, 7_777_777]) {
          driver.scrollToIndex(target, { align: "start" })
          await settle()
          const offset = rowEdge(list, target, "top")
          if (offset === null || Math.abs(offset - top) > 0.5) misses.push([target, offset - top])
        }
        result.scaledJumpMisses = misses

        // Probe the row near the viewport bottom so it stays mounted after each step.
        const rowAt = (y) =>
          Array.from(list.querySelectorAll("[data-i]")).find((row) => {
            const rect = row.getBoundingClientRect()
            return rect.top <= y && rect.bottom > y
          })?.dataset.i
        const steps = []
        for (const step of [40, 100, 350]) {
          const probe = rowAt(top + 380)
          const before = rowEdge(list, probe, "top")
          list.scrollBy({ top: step, behavior: "instant" })
          await settle()
          steps.push(Math.round(before - rowEdge(list, probe, "top")))
        }
        result.scaledSteps = steps

        // An append while scrolled keeps the rows under the viewport.
        const probe = rowAt(top + 200)
        const before = rowEdge(list, probe, "top")
        driver.setLength(10_000_100)
        render()
        await settle()
        driver.setLength(11_000_000)
        render()
        await settle()
        result.scaledAppendShift = Math.round(rowEdge(list, probe, "top") - before)
        driver.destroy()
        list.remove()
      }
      // Under CSS scroll-behavior: smooth, the driver's own corrections stay instant.
      {
        const list = document.createElement("div")
        list.style.cssText = "height:400px;overflow-y:auto;scroll-behavior:smooth"
        document.body.append(list)
        const layout = V.fixedLayout(36)
        layout.setLength(10_000_000)
        const { driver, render } = mount({
          create: V.scaledContainerDriver,
          layout,
          list,
          rowSize: () => 36,
          options: { scroller: "self" },
        })
        list.scrollTo({ top: 5_000_000, behavior: "instant" })
        await settle()
        const top = list.getBoundingClientRect().top
        const probe = Array.from(list.querySelectorAll("[data-i]")).find(
          (row) => row.getBoundingClientRect().bottom > top + 200,
        ).dataset.i
        const before = rowEdge(list, probe, "top")
        driver.setLength(11_000_000)
        render()
        await new Promise((r) => setTimeout(r, 100))
        await waitFrames(2)
        const after = rowEdge(list, probe, "top")
        result.smoothCssAppendShift = after === null ? null : Math.round(after - before)

        // An "auto" scrollToIndex animates under CSS smooth and still lands exactly.
        driver.scrollToIndex(8_000_000, { align: "start" })
        await new Promise((r) => {
          list.addEventListener("scrollend", r, { once: true })
          setTimeout(r, 3000)
        })
        await settle()
        const landed = rowEdge(list, 8_000_000, "top")
        result.smoothCssJumpMiss = landed === null ? null : Math.round(landed - top)
        driver.destroy()
        list.remove()
      }

      // #341: a reader in the page footer below a scaled measured list stays
      // there while the list's last rows are measured.
      {
        const header = document.createElement("div")
        header.style.height = "1000px"
        const list = document.createElement("div")
        const footer = document.createElement("div")
        footer.style.height = "5000px"
        document.body.append(header, list, footer)
        const layout = V.measuredLayout(36)
        layout.setLength(10_000)
        const { driver } = mount({
          create: V.scaledContainerDriver,
          layout,
          list,
          // The last rows are taller than the estimate.
          rowSize: (i) => (i < 9900 ? 36 : 60),
          options: { scroller: document.scrollingElement, maxScrollSize: 100_000 },
        })
        await settle()
        window.scrollTo({ top: 1000 + 100_000 + 2000, behavior: "instant" })
        await settle()
        result.scaledFooterScroll = Math.round(window.scrollY)
        driver.destroy()
        header.remove()
        list.remove()
        footer.remove()
        window.scrollTo({ top: 0, behavior: "instant" })
      }

      // #521: the list end and the footer are both on screen. Rows below the
      // reader turn out smaller and scaling stops, or taller and it starts;
      // the row below the viewport's top edge stays where it is.
      for (const [kind, count, raw, index, height] of [
        ["stop", 2789, 99_410, 2773, 1],
        ["start", 2770, 99_600, 2767, 236],
      ]) {
        const header = document.createElement("div")
        header.style.height = "1000px"
        const list = document.createElement("div")
        const footer = document.createElement("div")
        footer.style.height = "5000px"
        document.body.append(header, list, footer)
        const layout = V.measuredLayout(36)
        layout.setLength(count)
        const heights = new Map()
        const { driver } = mount({
          create: V.scaledContainerDriver,
          layout,
          list,
          rowSize: (i) => heights.get(i) ?? 36,
          options: { scroller: document.scrollingElement, maxScrollSize: 100_000 },
        })
        await settle()
        window.scrollTo({ top: 1000 + raw, behavior: "instant" })
        await settle()
        const before = rowEdge(list, index, "top")
        const totalBefore = layout.total()
        for (let i = index; i < count; i += 1) {
          heights.set(i, height)
          const row = list.querySelector(`[data-i="${i}"]`)
          if (row) row.style.height = `${height}px`
        }
        await settle()
        result[`scaledEnd_${kind}`] = {
          crossed: totalBefore > 100_000 !== layout.total() > 100_000,
          moved: Math.round(rowEdge(list, index, "top") - before),
        }
        driver.destroy()
        header.remove()
        list.remove()
        footer.remove()
        window.scrollTo({ top: 0, behavior: "instant" })
      }
      return result
    })
    await page3.close()

    assert.deepEqual(page3Errors, [], `unexpected page errors: ${page3Errors.join("; ")}`)
    for (const kind of ["fixed", "measured"]) {
      assert.equal(p2[`header_${kind}_first`], "27", `#369 (${kind}): row 27 tops the viewport`)
      assert.ok(p2[`header_${kind}_count`] >= 11, `#369 (${kind}): rows fill the viewport`)
      for (const dir of ["ltr", "rtl"]) {
        const label = `#371 (${dir}, ${kind})`
        assert.equal(p2[`${dir}_${kind}_col50`], 0, `${label}: column 50 at the start edge`)
        assert.equal(
          p2[`${dir}_${kind}_scrollLeft`],
          dir === "rtl" ? -12_000 : 12_000,
          `${label}: scrollToIndex`,
        )
        assert.equal(p2[`${dir}_${kind}_col120`], 0, `${label}: column 120 at the start edge`)
        assert.equal(p2[`${dir}_${kind}_col600000`], 0, `${label}: column 600,000 of a scaled list`)
      }
    }
    for (const axis of ["vertical", "horizontal"]) {
      for (const kind of ["fixed", "measured"]) {
        assert.deepEqual(
          p2[`emptyFirst_${axis}_${kind}`],
          [0, 0],
          `${axis}, ${kind}: emptying the container before segments() keeps the scroll position`,
        )
      }
    }
    assert.equal(p2.columnSize, 180, "#373: horizontal measuredLayout records widths")
    assert.deepEqual(p2.scaledJumpMisses, [], "#377: scaled scrollToIndex lands exactly")
    assert.deepEqual(p2.scaledSteps, [40, 100, 350], "#377: small scaled steps move 1:1")
    assert.equal(p2.scaledAppendShift, 0, "#375: appending to a scaled list keeps the viewport")
    assert.equal(
      p2.smoothCssAppendShift,
      0,
      "#375: corrections stay instant under CSS scroll-behavior: smooth",
    )
    assert.equal(
      p2.smoothCssJumpMiss,
      0,
      "#377: an auto scrollToIndex under CSS scroll-behavior: smooth lands exactly",
    )
    assert.equal(
      p2.scaledFooterScroll,
      1000 + 100_000 + 2000,
      "#341: measuring a scaled list's last rows leaves a reader in the footer",
    )
    for (const kind of ["stop", "start"]) {
      assert.deepEqual(
        p2[`scaledEnd_${kind}`],
        { crossed: true, moved: 0 },
        `#521: rows keep their place at the list end when scaling ${kind}s`,
      )
    }
    console.log("P2 AUDIT REGRESSIONS PASSED:", p2)

    // Browser gaps from #382 and the focused row's key lookup from #386, on a fresh page.
    const page4 = await browser.newPage({ viewport: { width: 800, height: 600 } })
    const page4Errors = []
    page4.on("pageerror", (err) => page4Errors.push(String(err)))
    await page4.setContent(`<!doctype html><html><body style="margin:0"></body></html>`)
    await page4.addScriptTag({ type: "module", content: bundleCode })
    const gaps = await page4.evaluate(
      async ({ measuredTag, docTag }) => {
        const waitFrames = async (n = 3) => {
          for (let i = 0; i < n; i += 1) {
            await new Promise((r) => requestAnimationFrame(r))
          }
        }
        const settle = async () => {
          await waitFrames(4)
          await new Promise((r) => setTimeout(r, 200))
          await waitFrames(2)
        }
        const mountedRows = (root) => [...root.querySelectorAll("li:not([aria-hidden])")]
        const result = {}

        // #386: a focused row far away must not make every scroll flush read every item's key.
        {
          let keyReads = 0
          const makeItems = (order) =>
            order.map((n) => ({
              get id() {
                keyReads += 1
                return n
              },
            }))
          const ids = Array.from({ length: 200_000 }, (_, i) => i)
          const feed = document.createElement(docTag)
          feed.items = makeItems(ids)
          document.body.append(feed)
          await waitFrames(4)
          const ul = feed.shadowRoot.querySelector("ul")
          const focused = ul.querySelector('li[data-id="5"]')
          focused.tabIndex = -1
          focused.focus()
          keyReads = 0
          for (let step = 1; step <= 5; step += 1) {
            window.scrollTo(0, step * 20_000 * 36)
            await waitFrames(3)
          }
          result.focusKeyReads = keyReads
          result.focusedKept = ul.querySelector('li[data-id="5"]') === focused
          // A new items array moves key 5 to a new index.
          feed.items = makeItems(ids.toReversed())
          await waitFrames(4)
          window.scrollTo(0, 50_000 * 36)
          await waitFrames(4)
          const moved = ul.querySelector('li[data-id="5"]')
          result.focusedMovedPos = moved?.getAttribute("aria-posinset") ?? null
          focused.blur()
          await waitFrames(4)
          result.blurredGone = ul.querySelector('li[data-id="5"]') === null
          feed.remove()
          window.scrollTo(0, 0)
        }

        // #341: an `overflow-y: auto` wrapper without a height grows with the
        // list and never scrolls; the list follows the document instead.
        {
          const wrapper = document.createElement("div")
          wrapper.style.overflowY = "auto"
          const feed = document.createElement(docTag)
          feed.items = Array.from({ length: 20_000 }, (_, i) => ({ id: i }))
          wrapper.append(feed)
          document.body.append(wrapper)
          await settle()
          const ul = feed.shadowRoot.querySelector("ul")
          result.unsizedMounted = mountedRows(ul).length
          window.scrollTo(0, 1000 * 36)
          await settle()
          result.unsizedScrolledMounted = mountedRows(ul).length
          result.unsizedTopRow =
            mountedRows(ul).find((row) => {
              const rect = row.getBoundingClientRect()
              return rect.top <= 0 && rect.bottom > 0
            })?.dataset.id ?? null
          wrapper.remove()
          window.scrollTo(0, 0)
        }

        // #341: a sized panel taller than two viewports that mounts empty and
        // gets its rows later keeps scrolling the list.
        {
          const panel = document.createElement("div")
          panel.style.cssText = "height:1500px;overflow-y:auto"
          const feed = document.createElement(docTag)
          panel.append(feed)
          document.body.append(panel)
          await settle()
          feed.items = Array.from({ length: 20_000 }, (_, i) => ({ id: i }))
          await settle()
          panel.scrollTop = 1000 * 36
          await settle()
          const ul = feed.shadowRoot.querySelector("ul")
          const top = panel.getBoundingClientRect().top
          result.tallPanelMounted = mountedRows(ul).length
          result.tallPanelTopRow =
            mountedRows(ul).find((row) => {
              const rect = row.getBoundingClientRect()
              return rect.top <= top && rect.bottom > top
            })?.dataset.id ?? null
          panel.remove()
        }

        // #521: a `height: 100%` list in such a panel. Its rows spill out of it
        // without resizing any element, and the panel starts to scroll.
        {
          const panel = document.createElement("div")
          panel.style.cssText = "height:1500px;overflow-y:auto"
          const feed = document.createElement(docTag)
          feed.style.height = "100%"
          panel.append(feed)
          document.body.append(panel)
          const list = feed.shadowRoot.querySelector("ul")
          list.style.height = "100%"
          await settle()
          feed.items = Array.from({ length: 20_000 }, (_, i) => ({ id: i }))
          await settle()
          panel.scrollTop = 1000 * 36
          await settle()
          const top = panel.getBoundingClientRect().top
          result.spillMounted = mountedRows(list).length
          result.spillTopRow =
            mountedRows(list).find((row) => {
              const rect = row.getBoundingClientRect()
              return rect.top <= top && rect.bottom > top
            })?.dataset.id ?? null
          panel.remove()
        }

        // #521: `data-naos-virtual="off"` on an unsized wrapper renders every
        // row, also once the list follows the document.
        {
          const wrapper = document.createElement("div")
          wrapper.style.overflowY = "auto"
          wrapper.setAttribute("data-naos-virtual", "off")
          const feed = document.createElement(docTag)
          feed.items = Array.from({ length: 300 }, (_, i) => ({ id: i }))
          wrapper.append(feed)
          document.body.append(wrapper)
          await settle()
          result.wrapperOffMounted = mountedRows(feed.shadowRoot.querySelector("ul")).length
          wrapper.remove()
        }

        // #521: an inline list element with block rows still counts as tall.
        {
          const wrapper = document.createElement("div")
          wrapper.style.overflowY = "auto"
          const list = document.createElement("x-inline-list")
          const block = document.createElement("div")
          block.style.height = "50000px"
          list.append(block)
          wrapper.append(list)
          document.body.append(wrapper)
          result.inlineDisplay = getComputedStyle(list).display
          result.inlineFollowsDocument =
            globalThis.__naosResolveScroller(list) === document.scrollingElement
          wrapper.remove()
        }

        // #382: `scroller: "parent"` in a document-scrolled page with content growing above.
        {
          const header = document.createElement("div")
          header.style.height = "100px"
          const feed = document.createElement(docTag)
          feed.items = Array.from({ length: 20_000 }, (_, i) => ({ id: i }))
          document.body.append(header, feed)
          await waitFrames(4)
          header.style.height = "3000px"
          await waitFrames(2)
          window.scrollTo(0, 3000 + 1000 * 36)
          await settle()
          const ul = feed.shadowRoot.querySelector("ul")
          const row = ul.querySelector('li[data-id="1000"]')
          result.docGrowRowTop = row ? Math.round(row.getBoundingClientRect().top) : null
          result.docGrowFilled = mountedRows(ul).some(
            (li) => li.getBoundingClientRect().top >= window.innerHeight - 36,
          )
          feed.remove()
          header.remove()
          window.scrollTo(0, 0)
        }

        const mixedRows = (length) =>
          Array.from({ length }, (_, i) => ({
            id: i,
            height: i % 3 === 0 ? 28 : i % 3 === 1 ? 56 : 96,
            label: `Row ${i}`,
          }))
        const mountMeasured = async (items) => {
          const el = document.createElement(measuredTag)
          el.items = items
          document.body.append(el)
          await waitFrames(4)
          return { el, ul: el.shadowRoot.querySelector("ul") }
        }
        // Top of the row under `y` (viewport coordinates) and its id.
        const probeAt = (ul, y) => {
          const row = mountedRows(ul).find((li) => {
            const rect = li.getBoundingClientRect()
            return rect.top <= y && rect.bottom > y
          })
          return row ? { id: row.dataset.id, top: row.getBoundingClientRect().top } : null
        }
        const rowTop = (ul, id) =>
          ul.querySelector(`li[data-id="${id}"]`)?.getBoundingClientRect().top

        // #382: jump deep into unmeasured rows, then scroll up through them. Rows measured on
        // the way up differ from the estimate; the correction must keep each step 1:1.
        {
          const { el, ul } = await mountMeasured(mixedRows(5000))
          ul.scrollTop = 60_000
          await settle()
          const top = ul.getBoundingClientRect().top
          const steps = []
          for (let i = 0; i < 6; i += 1) {
            const probe = probeAt(ul, top + 300)
            ul.scrollBy({ top: -150, behavior: "instant" })
            await settle()
            const after = rowTop(ul, probe.id)
            steps.push(after === undefined ? null : Math.round(after - probe.top))
          }
          result.measuredUpSteps = steps
          el.remove()
        }

        // #382: filter measured rows while scrolled; rows stay contiguous and fill the viewport.
        {
          const items = mixedRows(2000)
          const { el, ul } = await mountMeasured(items)
          ul.scrollTop = 8000
          await settle()
          el.items = items.filter((it) => it.id % 2 === 0)
          await settle()
          const rows = mountedRows(ul)
          result.filterAllEven = rows.every((li) => Number(li.dataset.id) % 2 === 0)
          let gaps = 0
          for (let i = 1; i < rows.length; i += 1) {
            const prev = rows[i - 1].getBoundingClientRect().bottom
            if (Math.abs(rows[i].getBoundingClientRect().top - prev) > 0.5) gaps += 1
          }
          result.filterGaps = gaps
          const view = ul.getBoundingClientRect()
          result.filterFilled =
            rows[0].getBoundingClientRect().top <= view.top &&
            rows[rows.length - 1].getBoundingClientRect().bottom >= view.bottom
          el.remove()
        }

        // #382: a scaled list of 1,000,000 rows (36M px), stepped with the keyboard below.
        {
          const V = globalThis.__naosVirtual
          const list = document.createElement("div")
          list.tabIndex = 0
          list.style.cssText = "height:400px;overflow-y:auto;outline:none"
          document.body.append(list)
          const layout = V.fixedLayout(36)
          layout.setLength(1_000_000)
          let driver
          const render = () => {
            const nodes = []
            for (const seg of driver.segments()) {
              if (seg.kind === "spacer") {
                nodes.push(V.syncSpacer(list, undefined, seg.size))
                continue
              }
              for (let i = seg.start; i < seg.end; i += 1) {
                const row = document.createElement("div")
                row.dataset.i = String(i)
                row.style.cssText = "height:36px;box-sizing:border-box"
                nodes.push(row)
              }
            }
            list.replaceChildren(...nodes)
          }
          driver = V.scaledContainerDriver(list, { layout, onRange: render, scroller: "self" })
          driver.setLength(1_000_000)
          render()
          driver.scrollToIndex(500_000, { align: "start" })
          await settle()
          globalThis.__scaled = { list, driver }
          result.scaledRatio = (1_000_000 * 36) / list.scrollHeight
          const first = list.querySelector('[data-i="500000"]')
          result.scaledJumpMiss = first
            ? Math.round(first.getBoundingClientRect().top - list.getBoundingClientRect().top)
            : null
          list.focus()
        }
        return result
      },
      { measuredTag: compiledMeasured.tagName, docTag: compiledDoc.tagName },
    )

    // Keyboard steps on the scaled list must move the rows by the browser's own key step
    // (measured on a plain scroller of the same size), not by the ~3.6x DOM ratio. The DOM
    // position itself moves back onto the mapping at scrollend, so it is not compared.
    // Every scroll on the target stamps `__lastScroll`. After a key press, wait until the
    // target has been quiet for 250 ms, which also drains the scaled driver's own
    // re-anchoring scroll at scrollend.
    // Fails the run if the press never scrolled or the scroller never went quiet.
    const pressAndSettle = async (key) => {
      const armedAt = await page4.evaluate(() => performance.now())
      await page4.keyboard.press(key)
      const settled = await page4.evaluate(async (armed) => {
        const start = performance.now()
        while (performance.now() - start < 3000) {
          await new Promise((r) => requestAnimationFrame(r))
          const last = globalThis.__lastScroll
          if (last > armed && performance.now() - last > 250) return true
        }
        return false
      }, armedAt)
      assert.ok(settled, `${key} must scroll and then settle within 3 s`)
    }
    const trackScrolls = () =>
      page4.evaluate(() => {
        globalThis.__lastScroll = 0
        globalThis.__keyTarget.addEventListener("scroll", () => {
          globalThis.__lastScroll = performance.now()
        })
      })
    const keys = ["ArrowDown", "ArrowDown", "PageDown", "ArrowUp", "PageUp"]
    await page4.evaluate(async () => {
      const plain = document.createElement("div")
      plain.tabIndex = 0
      plain.style.cssText = "height:400px;overflow-y:auto;outline:none"
      plain.innerHTML = '<div style="height:2000000px"></div>'
      document.body.prepend(plain)
      plain.scrollTop = 1_000_000
      plain.focus()
      globalThis.__keyTarget = plain
      // Let the scrollend of the setup scroll pass before the first key press.
      await new Promise((r) => setTimeout(r, 300))
    })
    await trackScrolls()
    const nativeSteps = []
    for (const key of keys) {
      const before = await page4.evaluate(() => globalThis.__keyTarget.scrollTop)
      await pressAndSettle(key)
      nativeSteps.push(
        Math.round((await page4.evaluate(() => globalThis.__keyTarget.scrollTop)) - before),
      )
    }
    await page4.evaluate(() => {
      globalThis.__keyTarget.remove()
      globalThis.__keyTarget = globalThis.__scaled.list
      globalThis.__scaled.list.focus()
    })
    await trackScrolls()
    const keySteps = []
    for (const key of keys) {
      const before = await page4.evaluate(() => {
        const list = globalThis.__keyTarget
        const top = list.getBoundingClientRect().top
        const row = [...list.querySelectorAll("[data-i]")].find(
          (el) => el.getBoundingClientRect().bottom > top + 200,
        )
        return { id: row.dataset.i, top: row.getBoundingClientRect().top }
      })
      await pressAndSettle(key)
      const after = await page4.evaluate(
        (id) =>
          globalThis.__keyTarget.querySelector(`[data-i="${id}"]`)?.getBoundingClientRect().top ??
          null,
        before.id,
      )
      keySteps.push(after === null ? null : Math.round(before.top - after))
    }
    await page4.evaluate(() => globalThis.__scaled.driver.destroy())
    await page4.close()

    assert.deepEqual(page4Errors, [], `unexpected page errors: ${page4Errors.join("; ")}`)
    assert.ok(
      gaps.focusKeyReads < 20_000,
      `#386: five scroll flushes with a focused row read ${gaps.focusKeyReads} keys`,
    )
    assert.equal(gaps.focusedKept, true, "#386: the focused row stays mounted")
    assert.equal(
      gaps.focusedMovedPos,
      String(200_000 - 5),
      "#386: a new items array moves the focused row to its new index",
    )
    assert.equal(gaps.blurredGone, true, "#386: a row that lost the focus leaves")
    assert.ok(
      gaps.unsizedMounted < 100,
      `#341: an unsized overflow: auto wrapper mounted ${gaps.unsizedMounted} rows`,
    )
    assert.ok(
      gaps.unsizedScrolledMounted < 100,
      `#341: scrolling the page mounted ${gaps.unsizedScrolledMounted} rows`,
    )
    assert.equal(gaps.unsizedTopRow, "1000", "#341: the unsized wrapper's list follows the page")
    assert.ok(
      gaps.tallPanelMounted < 200,
      `#341: a tall sized panel mounted ${gaps.tallPanelMounted} rows`,
    )
    assert.equal(gaps.tallPanelTopRow, "1000", "#341: a tall sized panel keeps its own scrolling")
    assert.ok(
      gaps.spillMounted > 0 && gaps.spillMounted < 80,
      `#521: a list with rows spilling out of it mounted ${gaps.spillMounted} rows`,
    )
    assert.equal(
      gaps.spillTopRow,
      "1000",
      "#521: the panel scrolls rows that spill out of the list",
    )
    assert.equal(gaps.wrapperOffMounted, 300, "#521: an unsized wrapper opts its list out")
    assert.equal(gaps.inlineDisplay, "inline")
    assert.ok(gaps.inlineFollowsDocument, "#521: an inline list in an unsized wrapper")
    assert.equal(gaps.docGrowRowTop, 0, "#382: document-scrolled list follows a grown header")
    assert.equal(gaps.docGrowFilled, true, "#382: document-scrolled list fills the viewport")
    assert.deepEqual(
      gaps.measuredUpSteps,
      [150, 150, 150, 150, 150, 150],
      "#382: scrolling up through unmeasured rows moves 1:1",
    )
    assert.equal(gaps.filterAllEven, true, "#382: filtered measured list shows kept rows only")
    assert.equal(gaps.filterGaps, 0, "#382: filtered measured rows stay contiguous")
    assert.equal(gaps.filterFilled, true, "#382: filtered measured rows fill the viewport")
    assert.ok(gaps.scaledRatio > 3, `#382: 1M rows must be scaled (ratio ${gaps.scaledRatio})`)
    assert.equal(gaps.scaledJumpMiss, 0, "#382: scaled scrollToIndex(500000) lands exactly")
    assert.ok(
      nativeSteps.every((step) => step !== 0),
      `#382: keys must scroll a plain scroller (${nativeSteps})`,
    )
    assert.deepEqual(keySteps, nativeSteps, "#382: keyboard steps move scaled rows 1:1")
    console.log("BROWSER GAP CHECKS PASSED:", { ...gaps, nativeSteps, keySteps })

    // A scaled list pinned to its end whose rows are smaller than the estimate
    // used to render forever, on mount and when hidden. That blocks the page, so
    // the check has a page and a time limit of its own.
    const page5 = await browser.newPage({ viewport: { width: 800, height: 600 } })
    await page5.setContent(`<!doctype html><html><body style="margin:0"></body></html>`)
    await page5.addScriptTag({ type: "module", content: bundleCode })
    const scaledChat = await Promise.race([
      page5
        .evaluate(async (tag) => {
          const waitFrames = async (n = 6) => {
            for (let i = 0; i < n; i += 1) await new Promise((r) => requestAnimationFrame(r))
          }
          const chat = document.createElement(tag)
          chat.messages = Array.from({ length: 1000 }, (_, i) => ({ id: i, text: `${i}` }))
          document.body.append(chat)
          await waitFrames()
          const ul = chat.shadowRoot.querySelector("ul")
          const belowEnd = () => {
            const last = ul.querySelector("[data-id='999']")
            return last && last.getBoundingClientRect().bottom - ul.getBoundingClientRect().bottom
          }
          const mounted = belowEnd()
          chat.style.display = "none"
          await waitFrames()
          chat.style.display = ""
          await waitFrames()
          return { mounted, shownAgain: belowEnd() }
        }, compiledScaledChat.tagName)
        .catch(String),
      new Promise((r) => setTimeout(r, 10_000, "the page froze")),
    ])
    assert.deepEqual(
      scaledChat,
      { mounted: 0, shownAgain: 0 },
      "a scaled list with short rows starts at its end",
    )
    await page5.close()

    // Spacing between rows from CSS, on a fresh page: every mounted row is where
    // it is in the same list with all rows rendered.
    const page6 = await browser.newPage({ viewport: { width: 800, height: 600 } })
    const page6Errors = []
    page6.on("pageerror", (err) => page6Errors.push(String(err)))
    await page6.setContent(`<!doctype html><html><body style="margin:0"></body></html>`)
    await page6.addScriptTag({ type: "module", content: bundleCode })
    await page6.exposeFunction("setPageHeight", (height) =>
      page6.setViewportSize({ width: 800, height }),
    )
    const spacing = await page6.evaluate(async () => {
      const V = globalThis.__naosVirtual
      const COUNT = 600
      const waitFrames = async (n = 3) => {
        for (let i = 0; i < n; i += 1) await new Promise((r) => requestAnimationFrame(r))
      }
      /** Mounts 40px rows in a shadow root and renders the driver's segments like generated code. */
      const mount = async ({ css, create, layout, scroller = "self", off = false, anchor }) => {
        const host = document.createElement("div")
        const root = host.attachShadow({ mode: "open" })
        const table = css.includes("td")
        root.innerHTML = `<style>
          ul { margin: 0; padding: 0; list-style: none; }
          .view { height: 400px; overflow-y: auto; }
          .row { height: 40px; box-sizing: border-box; }
          ${css}
        </style>${
          table
            ? '<div class="view"><table><tbody class="list"></tbody></table></div>'
            : scroller === "self"
              ? '<ul class="list view"></ul>'
              : '<div class="view"><h2>Header</h2><ul class="list"></ul></div>'
        }`
        document.body.append(host)
        const list = root.querySelector(".list")
        const view = root.querySelector(".view")
        if (off) list.dataset.naosVirtual = "off"
        const rows = new Map()
        const spacers = []
        let queued = false
        const render = () => {
          queued = false
          driver.setLength(COUNT)
          const nodes = []
          let used = 0
          for (const segment of driver.segments()) {
            if (segment.kind === "spacer") {
              spacers[used] = V.syncSpacer(list, spacers[used], segment.size)
              nodes.push(spacers[used++])
              continue
            }
            for (let i = segment.start; i < segment.end; i += 1) {
              if (!rows.has(i)) {
                const row = document.createElement(table ? "tr" : "li")
                row.className = "row"
                if (table) row.innerHTML = "<td></td>"
                rows.set(i, row)
              }
              nodes.push(rows.get(i))
            }
          }
          for (const [i, row] of rows) {
            if (nodes.includes(row)) continue
            driver.unobserveRow(row)
            row.remove()
            rows.delete(i)
          }
          for (const node of Array.from(list.children)) {
            if (!nodes.includes(node)) node.remove()
          }
          nodes.forEach((node, i) => {
            if (list.children[i] !== node) list.insertBefore(node, list.children[i] ?? null)
          })
          for (const [i, row] of rows) driver.observeRow(row, i)
        }
        const onRange = () => {
          if (queued) return
          queued = true
          queueMicrotask(render)
        }
        const driver = V[create](list, {
          layout: V[layout](40),
          onRange,
          anchor,
          ...(create === "windowDriver" ? {} : { scroller: table ? "parent" : scroller }),
        })
        onRange()
        await waitFrames()
        const top = (i) => {
          const row = rows.get(i)
          return row
            ? row.getBoundingClientRect().top - view.getBoundingClientRect().top - view.clientTop
            : Infinity
        }
        return {
          driver,
          view,
          top,
          positions: () => new Map([...rows.keys()].map((i) => [i, top(i) + view.scrollTop])),
          remove() {
            driver.destroy()
            host.remove()
          },
        }
      }

      const result = {}
      const CASES = {
        margin: ".row { margin-bottom: 8px }",
        margins: ".row { margin: 6px 0 8px }",
        gap: ".list { display: flex; flex-direction: column; gap: 8px } .row { flex: none }",
        grid: ".list { display: grid; row-gap: 8px }",
        padding: ".list { padding: 20px 0 } .row + .row, [aria-hidden] + .row { margin-top: 8px }",
        // `border-spacing` is 2px by default.
        table: "td { padding: 0 }",
      }
      for (const [name, css] of Object.entries(CASES)) {
        const all = await mount({
          css,
          create: "containerDriver",
          layout: "fixedLayout",
          off: true,
        })
        const expected = all.positions()
        const height = all.view.scrollHeight
        all.remove()
        for (const create of ["containerDriver", "scaledContainerDriver"]) {
          for (const layout of ["fixedLayout", "measuredLayout"]) {
            const list = await mount({ css, create, layout })
            let worst = 0
            const check = () => {
              for (const [i, position] of list.positions()) {
                worst = Math.max(worst, Math.abs(position - expected.get(i)))
              }
              worst = Math.max(worst, Math.abs(list.view.scrollHeight - height))
            }
            check()
            for (let step = 0; step < 6; step += 1) {
              list.view.scrollTop += 150
              await waitFrames(2)
              check()
            }
            list.driver.scrollToIndex(300, { align: "start" })
            await waitFrames()
            check()
            worst = Math.max(worst, Math.abs(list.top(300)))
            list.view.scrollTop = 1e6
            await waitFrames()
            check()
            result[`${name} ${create} ${layout}`] = Math.round(worst)
            list.remove()
          }
        }
      }

      // A `size` that already includes the margin keeps working.
      for (const create of ["containerDriver", "scaledContainerDriver"]) {
        const included = await mount({
          css: ".row { height: 32px; margin-bottom: 8px }",
          create,
          layout: "fixedLayout",
        })
        // Where a row of 32px is in a viewport of 400px.
        for (const [align, top] of [
          ["start", 0],
          ["center", 184],
          ["end", 368],
        ]) {
          included.driver.scrollToIndex(300, { align })
          await waitFrames()
          result[`margin in size ${create} ${align}`] = Math.round(included.top(300) - top)
          result[`margin in size ${create} ${align} height`] =
            included.view.scrollHeight - COUNT * 40
        }
        included.remove()
      }

      // Measuring must not start the rows' own transitions.
      const animated = await mount({
        css: ".row { transition: all 1s } .row + .row { margin-top: 8px }",
        create: "containerDriver",
        layout: "fixedLayout",
      })
      result["transition running"] = animated.view.getAnimations({ subtree: true }).length
      animated.driver.scrollToIndex(300, { align: "start" })
      await waitFrames()
      result["transition"] = Math.round(animated.top(300))
      animated.remove()

      // A media query changes the spacing while the reader is far from the top.
      for (const [name, css] of [
        ["gap", (px) => `.list { display: grid; row-gap: ${px}px }`],
        ["margin", (px) => `.row { margin-top: ${px}px }`],
      ]) {
        for (const create of ["containerDriver", "scaledContainerDriver"]) {
          const list = await mount({
            css: `${css(8)} .view { height: 60vh } @media (max-height: 500px) { ${css(18)} }`,
            create,
            layout: "measuredLayout",
          })
          list.driver.scrollToIndex(300, { align: "start" })
          await waitFrames()
          await globalThis.setPageHeight(450)
          await waitFrames()
          result[`${name} media query ${create}`] = Math.round(list.top(300))
          list.driver.scrollToIndex(320, { align: "start" })
          await waitFrames()
          result[`${name} jump after media query ${create}`] = Math.round(list.top(320))
          list.remove()
          await globalThis.setPageHeight(600)
        }
      }

      // The header above the list and its margins, in a scroller with a border.
      for (const create of ["containerDriver", "scaledContainerDriver"]) {
        for (const css of ["", CASES.margins]) {
          const parent = await mount({
            css: `.view { border: 3px solid } ${css}`,
            create,
            layout: "fixedLayout",
            scroller: "parent",
          })
          parent.driver.scrollToIndex(300, { align: "start" })
          await waitFrames()
          result[`parent scroller ${create} ${css}`] = Math.round(parent.top(300))
          parent.remove()
        }
      }

      // The page scrolls.
      const page = await mount({
        css: `.view { height: auto; overflow: visible } ${CASES.margin}`,
        create: "windowDriver",
        layout: "measuredLayout",
        scroller: "window",
      })
      page.driver.scrollToIndex(300, { align: "start" })
      await waitFrames()
      result["window driver"] = Math.round(page.top(300) + page.view.getBoundingClientRect().top)
      page.remove()

      // A chat with 500px of other content above it is hidden, the viewport
      // changes, and the chat shows again: it is back at its end.
      for (const create of ["containerDriver", "scaledContainerDriver", "windowDriver"]) {
        for (const layout of ["fixedLayout", "measuredLayout"]) {
          const isWindow = create === "windowDriver"
          const chat = await mount({
            css: `h2 { height: 500px; margin: 0 } .list { display: grid; row-gap: 8px }
              .view { ${isWindow ? "height: auto; overflow: visible" : "height: 60vh"} }`,
            create,
            layout,
            scroller: isWindow ? "window" : "parent",
            anchor: "end",
          })
          const list = chat.view.querySelector(".list")
          const scroller = isWindow ? document.scrollingElement : chat.view
          const belowEnd = () =>
            Math.round(
              list.getBoundingClientRect().bottom -
                (isWindow ? 0 : scroller.getBoundingClientRect().top) -
                scroller.clientHeight,
            )
          const name = `hidden chat ${create} ${layout}`
          result[`${name} mounted`] = belowEnd()
          list.style.display = "none"
          await waitFrames()
          const position = scroller.scrollTop
          await globalThis.setPageHeight(450)
          await waitFrames()
          result[`${name} moved the content around it`] =
            scroller.scrollTop - Math.min(position, scroller.scrollHeight - scroller.clientHeight)
          list.style.display = ""
          await waitFrames(5)
          result[`${name} shown`] = belowEnd()
          chat.remove()
          await globalThis.setPageHeight(600)
        }
      }

      // A chat on the page with a footer below it: a shorter window doesn't pull
      // a reader of the footer back.
      const footer = document.createElement("footer")
      footer.style.height = "300px"
      const chat = await mount({
        css: ".view { height: auto; overflow: visible }",
        create: "windowDriver",
        layout: "fixedLayout",
        scroller: "window",
        anchor: "end",
      })
      document.body.append(footer)
      await waitFrames()
      window.scrollBy(0, 10)
      await waitFrames()
      const position = window.scrollY
      await globalThis.setPageHeight(410)
      await waitFrames()
      result["window footer"] = window.scrollY - position
      // At the bottom of the page, they stay there.
      window.scrollTo(0, 1e6)
      await waitFrames()
      for (const height of [400, 800]) {
        await globalThis.setPageHeight(height)
        await waitFrames()
        result[`window footer, ${height}px high`] = Math.round(
          footer.getBoundingClientRect().bottom - window.innerHeight,
        )
      }
      await globalThis.setPageHeight(600)
      chat.remove()
      footer.remove()
      window.scrollTo(0, 0)
      return result
    })
    assert.deepEqual(page6Errors, [])
    assert.deepEqual(
      Object.entries(spacing).filter(([, off]) => off !== 0),
      [],
      "rows with spacing from CSS are where they belong",
    )

    // A list between a sticky header and a footer in the same grid.
    const siblings = await page6.evaluate(async (tag) => {
      const waitFrames = async (n = 4) => {
        for (let i = 0; i < n; i += 1) await new Promise((r) => requestAnimationFrame(r))
      }
      const grid = document.createElement(tag)
      let list = null
      grid.onList = (handle) => (list = handle)
      grid.items = Array.from({ length: 1000 }, (_, i) => ({ id: i }))
      document.body.append(grid)
      await waitFrames()
      const view = grid.shadowRoot.querySelector(".view")
      const position = (i) => {
        const row = grid.shadowRoot.querySelector(`[data-id="${i}"]`)
        return row && row.getBoundingClientRect().top - view.getBoundingClientRect().top
      }
      const first = position(0)
      // 100 rows of 40px + 8px down.
      view.scrollTop = 4800
      await waitFrames()
      const scrolled = position(102)
      list.scrollToIndex(500, { align: "start" })
      await waitFrames()
      const jumped = position(500)
      grid.remove()
      return { first, scrolled, jumped }
    }, compiledSibling.tagName)
    assert.deepEqual(
      siblings,
      { first: 68, scrolled: 68 + 2 * 48, jumped: 0 },
      "a list next to static content follows the scroller",
    )

    // Chats stay at their end when the keyboard opens and closes, and when a
    // message is shorter than its estimate.
    const pinned = await page6.evaluate(
      async ({ chatTag }) => {
        const waitFrames = async (n = 4) => {
          for (let i = 0; i < n; i += 1) await new Promise((r) => requestAnimationFrame(r))
        }
        const result = {}
        for (const [name, css] of [
          ["plain", ""],
          ["short", "ul li { height: 24px }"],
          ["short with margin", "ul li { height: 24px; margin-bottom: 8px }"],
        ]) {
          const chat = document.createElement(chatTag)
          let messages = Array.from({ length: 500 }, (_, i) => ({ id: i, text: `${i}` }))
          chat.messages = messages
          document.body.append(chat)
          const style = document.createElement("style")
          style.textContent = css
          chat.shadowRoot.append(style)
          await waitFrames()
          const ul = chat.shadowRoot.querySelector("ul")
          const atEnd = () =>
            ul.scrollHeight - ul.clientHeight - ul.scrollTop < 1 &&
            ul.querySelector(`[data-id="${messages.length - 1}"]`) !== null
          const steps = { mounted: atEnd() }
          ul.style.height = "170px"
          await waitFrames()
          steps.shrunk = atEnd()
          messages = [...messages, { id: messages.length, text: "new" }]
          chat.messages = messages
          await waitFrames()
          steps.appended = atEnd()
          ul.style.height = "320px"
          await waitFrames()
          steps.grown = atEnd()

          // A reader who scrolled up stays where they are.
          ul.scrollTop -= 1000
          await waitFrames()
          const top = ul.getBoundingClientRect().top
          const row = [...ul.querySelectorAll("[data-id]")].find(
            (li) => li.getBoundingClientRect().top >= top,
          )
          const before = row.getBoundingClientRect().top
          ul.style.height = "170px"
          await waitFrames()
          steps.readerStays = row.isConnected && row.getBoundingClientRect().top === before
          result[name] = steps
          chat.remove()
        }
        return result
      },
      { chatTag: compiledChat.tagName },
    )
    const stays = { mounted: true, shrunk: true, appended: true, grown: true, readerStays: true }
    assert.deepEqual(pinned, { plain: stays, short: stays, "short with margin": stays })
    assert.deepEqual(page6Errors, [])
    await page6.close()
    console.log("SPACING AND PINNED END CHECKS PASSED:", {
      scaledChat,
      spacing,
      siblings,
      pinned,
    })

    // Lists inside `<Show>` and next to siblings, where the rows' parent has no box.
    const page7 = await browser.newPage({ viewport: { width: 800, height: 600 } })
    const page7Errors = []
    page7.on("pageerror", (err) => page7Errors.push(String(err)))
    await page7.setContent(`<!doctype html><html><body style="margin:0"></body></html>`)
    await page7.addScriptTag({ type: "module", content: bundleCode })
    const wrapped = await page7.evaluate(
      async (lists) => {
        const waitFrames = async (n = 5) => {
          for (let i = 0; i < n; i += 1) await new Promise((r) => requestAnimationFrame(r))
        }
        const rows = (count) => Array.from({ length: count }, (_, id) => ({ id }))
        const result = {}
        for (const { name, tag, driver, wrapper, anchor } of lists) {
          const header = wrapper === "sibling" ? 40 : 0
          let list, handle, ul
          const mount = async (hidden = false) => {
            document.body.replaceChildren()
            scrollTo(0, 0)
            list = document.createElement(tag)
            list.onList = (value) => (handle = value)
            list.items = rows(1000)
            list.style.display = hidden ? "none" : "block"
            document.body.append(list)
            await waitFrames()
            ul = list.shadowRoot.querySelector("ul")
          }
          const show = async (shown) => {
            list.style.display = shown ? "block" : "none"
            await waitFrames()
          }
          const view = () =>
            driver === "window"
              ? { top: 0, bottom: innerHeight }
              : { top: ul.getBoundingClientRect().top, bottom: ul.getBoundingClientRect().bottom }
          const rect = (id) =>
            list.shadowRoot.querySelector(`[data-id="${id}"]`)?.getBoundingClientRect()
          /** Where a row is in the viewport; `null` when it isn't mounted. */
          const top = (id) => (rect(id) ? rect(id).top - view().top : null)
          const atEnd = () => {
            const last = rect(list.items.length - 1)
            return last !== undefined && Math.abs(last.bottom - view().bottom) < 1
          }
          const isFilled = () => {
            const { top, bottom } = view()
            const mounted = [...list.shadowRoot.querySelectorAll("[data-id]")].map((row) =>
              row.getBoundingClientRect(),
            )
            return (
              Math.min(...mounted.map((row) => row.top)) <= top &&
              Math.max(...mounted.map((row) => row.bottom)) >= bottom
            )
          }
          const steps = {}
          /** Adds and removes rows above row `id`, which must not move. */
          const holds = async (id) => {
            const before = top(id)
            const added = Array.from({ length: 30 }, (_, i) => ({ id: -30 + i }))
            list.items = [...added, ...list.items]
            await waitFrames()
            const held = top(id) === before && isFilled()
            list.items = list.items.slice(30)
            await waitFrames()
            return held && top(id) === before && isFilled()
          }

          await mount()
          if (anchor === "start") {
            steps.first = top(0) === header
            const scroller = driver === "window" ? document.scrollingElement : ul
            // Down and up again, in steps smaller and larger than the viewport.
            for (const y of [200, 4000, 4300, 30_000, 400]) {
              scroller.scrollTop = y
              await waitFrames()
              steps[`scrolled to ${y}`] =
                isFilled() && top(Math.ceil(y / 40)) === header + 40 * Math.ceil(y / 40) - y
            }
            handle.scrollToIndex(500, { align: "start" })
            await waitFrames()
            steps.jumped = top(500) === 0 && isFilled()
            steps.held = await holds(500)
            // A jump while the list is hidden happens when it's shown.
            await show(false)
            handle.scrollToIndex(700, { align: "start" })
            await waitFrames()
            await show(true)
            steps.jumpedHidden = top(700) === 0 && isFilled()
            steps.heldAfterwards = await holds(700)
          } else {
            steps.mounted = atEnd()
            list.items = rows(1010)
            await waitFrames()
            steps.appended = atEnd()
            await show(false)
            list.items = rows(1020)
            await waitFrames()
            await show(true)
            steps.shownAgain = atEnd()
            list.items = []
            await waitFrames()
            list.items = rows(1000)
            await waitFrames()
            steps.refilled = atEnd()
            // A banner above the list that shows up without a scroll.
            const banner = document.createElement("div")
            banner.style.height = "100px"
            list.before(banner)
            await waitFrames()
            list.items = rows(1010)
            await waitFrames()
            steps.movedDown = atEnd()
            await mount(true)
            list.items = rows(1010)
            await waitFrames()
            await show(true)
            steps.filledHidden = atEnd()
            handle.scrollToIndex(500, { align: "start" })
            await waitFrames()
            steps.held = await holds(500)
            handle.scrollToIndex(1009, { align: "end" })
            await waitFrames()
            list.items = rows(1020)
            await waitFrames()
            steps.jumpedToEnd = atEnd()
          }
          if (wrapper === "show") {
            list.open = false
            await waitFrames()
            list.open = true
            await waitFrames()
            steps.opened = isFilled() && (anchor === "start" || atEnd())
          }
          result[name] = Object.keys(steps).filter((step) => !steps[step])
        }
        return result
      },
      wrappedLists.map((list) => ({ ...list, tag: list.compiled.tagName, compiled: undefined })),
    )
    assert.deepEqual(
      wrapped,
      Object.fromEntries(wrappedLists.map(({ name }) => [name, []])),
      "lists inside `<Show>` and next to siblings scroll, jump and stay at their end",
    )
    assert.deepEqual(page7Errors, [])
    await page7.close()
    console.log("WRAPPED LIST CHECKS PASSED:", wrappedLists.length)
  } finally {
    await browser.close()
  }
} finally {
  rmSync(workDir, { force: true, recursive: true })
}
