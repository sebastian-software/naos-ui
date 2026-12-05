import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "tsdown"

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const { transformComponent } = await import(
  pathToFileURL(join(rootDir, "packages/compiler/dist/index.mjs")).href
)
const playwrightMod = await import(
  pathToFileURL(join(rootDir, "examples/tasks/node_modules/@playwright/test/index.js")).href
)
const chromium = playwrightMod.chromium ?? playwrightMod.default.chromium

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
    `,
  )

  const outDir = join(workDir, "out")
  await build({
    clean: true,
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

  function findChromiumExecutable() {
    if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE)
      return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    const defaultPath = chromium.executablePath()
    if (existsSync(defaultPath)) return undefined
    const cacheDir = join(homedir(), "Library/Caches/ms-playwright")
    if (!existsSync(cacheDir)) return undefined
    const shells = readdirSync(cacheDir)
      .filter((name) => name.startsWith("chromium_headless_shell-"))
      .sort()
      .reverse()
    for (const dir of shells) {
      for (const arch of ["chrome-headless-shell-mac-arm64", "chrome-headless-shell-mac-x64"]) {
        const candidate = join(cacheDir, dir, arch, "chrome-headless-shell")
        if (existsSync(candidate)) return candidate
      }
    }
    return undefined
  }

  const executablePath = findChromiumExecutable()
  const browser = await chromium.launch(executablePath ? { executablePath } : {})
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
      async ({ listTag, tableTag }) => {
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
        }
      },
      { listTag: compiledList.tagName, tableTag: compiledTable.tagName },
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

    console.log("ALL REAL-BROWSER VIRTUALIZATION E2E ASSERTIONS PASSED:", results)
  } finally {
    await browser.close()
  }
} finally {
  rmSync(workDir, { force: true, recursive: true })
}
