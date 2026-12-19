import "kerameikos/tokens.css"
import "kerameikos/font.css"
import markSmallUrl from "kerameikos/marks/naos/mark-small.svg"
import { createEditor } from "./editor"
import {
  categoryLabels,
  examples,
  type PlaygroundCategory,
  type PlaygroundExample,
} from "./examples"
import { highlightGeneratedModule } from "./highlight"
import { PlaygroundCompiler, type PlaygroundDiagnostic, type PlaygroundTransform } from "./compiler"
import { type MountResult, PreviewHost } from "./preview"
import type { FormSnapshot, PreviewTheme, PreviewViewport } from "./preview-protocol"
import { buildShareUrl, loadDraft, readSharedSource, saveDraft, withoutSharedSource } from "./share"

// Attach the official Naos brand mark from Kerameikos. The favicon links are static in index.html.
const brandMark = document.getElementById("brand-mark")
if (brandMark instanceof HTMLImageElement) {
  brandMark.src = markSmallUrl
}

function assetUrl(path: string): string {
  return new URL(`${import.meta.env.BASE_URL}${path}`, window.location.origin).href
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id)
  if (!found) throw new Error(`Missing playground element #${id}`)
  return found as T
}

const exampleSelect = element<HTMLSelectElement>("example-select")
const exampleList = element<HTMLDivElement>("example-list")
const exampleCount = element<HTMLSpanElement>("example-count")
const exampleHeading = element<HTMLHeadingElement>("example-heading")
const exampleDescription = element<HTMLParagraphElement>("example-description")
const statusChip = element<HTMLSpanElement>("status-chip")
const runButton = element<HTMLButtonElement>("run-button")
const resetButton = element<HTMLButtonElement>("reset-button")
const shareButton = element<HTMLButtonElement>("share-button")
const editorHost = element<HTMLDivElement>("editor")
const tagChip = element<HTMLElement>("tag-chip")
const stage = element<HTMLDivElement>("stage")
const preview = element<HTMLDivElement>("preview")
const previewError = element<HTMLParagraphElement>("preview-error")
const staleNote = element<HTMLParagraphElement>("stale-note")
const sharedNote = element<HTMLParagraphElement>("shared-note")
const diagnosticsPanel = element<HTMLDivElement>("diagnostics")
const diagnosticsList = element<HTMLUListElement>("diagnostics-list")
const coreChip = element<HTMLSpanElement>("core-chip")
const generated = element<HTMLDivElement>("generated")
const unavailable = element<HTMLParagraphElement>("unavailable")
const workspace = element<HTMLDivElement>("workspace")
const splitter = element<HTMLDivElement>("splitter")
const eventBadge = element<HTMLSpanElement>("event-badge")
const eventLog = element<HTMLUListElement>("event-log")
const clearEventsButton = element<HTMLButtonElement>("clear-events")
const formDataOutput = element<HTMLPreElement>("formdata-output")
const refreshFormDataButton = element<HTMLButtonElement>("refresh-formdata")

const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-tab]"))
const tabPanels: Record<string, HTMLElement> = {
  preview: element<HTMLDivElement>("panel-preview"),
  inspector: element<HTMLDivElement>("panel-inspector"),
  compiled: element<HTMLDivElement>("panel-compiled"),
}
const themeButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>(".seg-btn[data-theme]"),
)
const viewportButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>(".seg-btn[data-viewport]"),
)

let compiler: PlaygroundCompiler | null = null
let nextInstanceId = 1
let debounceTimer: number | undefined
let runToken = 0
let activeTab = "preview"
let activeExample: PlaygroundExample = examples[0]!
let latestGeneratedCode = ""
let highlightedCode = ""
let capturedEventCount = 0

function renderGeneratedPlain(code: string) {
  const pre = document.createElement("pre")
  const codeElement = document.createElement("code")
  codeElement.textContent = code
  pre.append(codeElement)
  generated.replaceChildren(pre)
}

async function ensureCompiledHighlighted() {
  if (!latestGeneratedCode || highlightedCode === latestGeneratedCode) return
  const codeToHighlight = latestGeneratedCode
  renderGeneratedPlain(codeToHighlight)
  try {
    const html = await highlightGeneratedModule(codeToHighlight)
    if (latestGeneratedCode === codeToHighlight) {
      generated.innerHTML = html
      highlightedCode = codeToHighlight
    }
  } catch {
    // Best-effort syntax highlighting; plain <pre> stays rendered.
  }
}

function setActiveTab(next: string) {
  activeTab = next
  for (const button of tabButtons) {
    const selected = button.dataset.tab === next
    button.setAttribute("aria-selected", String(selected))
    // Roving tabindex: Tab reaches the selected tab only, arrows move between tabs.
    button.tabIndex = selected ? 0 : -1
  }
  for (const [key, panel] of Object.entries(tabPanels)) {
    panel.hidden = key !== next
  }
  if (next === "inspector") {
    refreshFormDataSnapshot()
  } else if (next === "compiled") {
    void ensureCompiledHighlighted()
  }
}

for (const button of tabButtons) {
  button.addEventListener("click", () => {
    if (button.dataset.tab) setActiveTab(button.dataset.tab)
  })
  // WAI-ARIA tabs pattern with automatic activation.
  button.addEventListener("keydown", (event) => {
    // Leave modified keys (Alt+Left is Back) to the browser.
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const index = tabButtons.indexOf(button)
    let target: number
    if (event.key === "ArrowRight") target = (index + 1) % tabButtons.length
    else if (event.key === "ArrowLeft") target = (index - 1 + tabButtons.length) % tabButtons.length
    else if (event.key === "Home") target = 0
    else if (event.key === "End") target = tabButtons.length - 1
    else return
    event.preventDefault()
    const next = tabButtons[target]!
    if (next.dataset.tab) setActiveTab(next.dataset.tab)
    next.focus()
  })
}

// --- Narrow screens: site menu (below 1080px), editor or preview (below 820px)

const navToggle = element<HTMLButtonElement>("nav-toggle")
const siteNav = element<HTMLElement>("site-nav")

function setNavOpen(open: boolean) {
  navToggle.setAttribute("aria-expanded", String(open))
  if (open) siteNav.dataset.open = "true"
  else delete siteNav.dataset.open
}

function insideMenu(node: unknown): boolean {
  return node instanceof Node && (siteNav.contains(node) || navToggle.contains(node))
}

navToggle.addEventListener("click", () => {
  setNavOpen(navToggle.getAttribute("aria-expanded") !== "true")
})
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !siteNav.dataset.open) return
  const hadFocus = insideMenu(document.activeElement)
  setNavOpen(false)
  if (hadFocus) navToggle.focus()
})
document.addEventListener("pointerdown", (event) => {
  if (siteNav.dataset.open && !insideMenu(event.target)) setNavOpen(false)
})
// Focus leaving the button and the menu (Tab, Shift+Tab) closes it.
for (const part of [navToggle, siteNav]) {
  part.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !insideMenu(event.relatedTarget)) setNavOpen(false)
  })
}
// A tap into the preview iframe never reaches this document; the window
// losing focus to the frame is the only sign of it.
window.addEventListener("blur", () => {
  if (siteNav.dataset.open) setNavOpen(false)
})
// Above 1080px the links are inline again; drop the menu state.
window.matchMedia("(max-width: 1080px)").addEventListener("change", (event) => {
  if (!event.matches) setNavOpen(false)
})

// Below 820px the editor and the output share the screen as two views.
const narrowScreen = window.matchMedia("(max-width: 820px)")
const viewButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>(".view-switch [data-view]"),
)

function showView(view: "editor" | "output") {
  workspace.dataset.view = view
  for (const button of viewButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.view === view))
  }
}

for (const button of viewButtons) {
  button.addEventListener("click", () => {
    showView(button.dataset.view === "output" ? "output" : "editor")
  })
}

/** Run from the button or Mod-Enter; on a phone this shows the live preview. */
function runExplicitly() {
  // Like the disabled Run button: nothing runs until the compiler loaded.
  if (!compiler) return
  if (narrowScreen.matches) {
    showView("output")
    setActiveTab("preview")
  }
  void run({ explicit: true })
}

function stageAppearance(): { theme: PreviewTheme; viewport: PreviewViewport } {
  const theme = stage.dataset.theme
  return {
    theme: theme === "dark" || theme === "indigo" ? theme : "light",
    viewport: stage.dataset.viewport === "mobile" ? "mobile" : "desktop",
  }
}

// User code runs in a sandboxed frame with an opaque origin (#384); this page
// only compiles it and shows what the frame reports.
const previewHost = new PreviewHost(preview, assetUrl("preview.html"), stageAppearance(), {
  onEvent(type, detail, forms) {
    appendCapturedEvent(type, detail)
    if (activeTab === "inspector") renderFormData(forms)
  },
  onForms: renderFormData,
  onRuntimeError(message) {
    showPreviewError(`Preview error: ${message}`)
  },
})

for (const button of themeButtons) {
  button.addEventListener("click", () => {
    const theme = button.dataset.theme ?? "light"
    stage.dataset.theme = theme
    for (const candidate of themeButtons) {
      candidate.setAttribute("aria-pressed", String(candidate === button))
    }
    previewHost.setAppearance(stageAppearance())
  })
}

for (const button of viewportButtons) {
  button.addEventListener("click", () => {
    const viewport = button.dataset.viewport ?? "desktop"
    stage.dataset.viewport = viewport
    for (const candidate of viewportButtons) {
      candidate.setAttribute("aria-pressed", String(candidate === button))
    }
    previewHost.setAppearance(stageAppearance())
  })
}

// Populate both the desktop curated sidebar and the synced <select> picker.
const categoryOrder: PlaygroundCategory[] = ["featured", "data-virtual", "core", "components"]
const sidebarButtons = new Map<string, HTMLButtonElement>()
exampleCount.textContent = String(examples.length)

for (const category of categoryOrder) {
  const items = examples.filter((item) => item.category === category)
  if (items.length === 0) continue

  const optgroup = document.createElement("optgroup")
  optgroup.label = categoryLabels[category]
  exampleSelect.append(optgroup)

  const group = document.createElement("div")
  group.className = "gallery-group"
  const heading = document.createElement("div")
  heading.className = "gallery-group-label"
  heading.textContent = categoryLabels[category]
  group.append(heading)

  for (const example of items) {
    const option = document.createElement("option")
    option.value = example.id
    option.textContent = example.label
    optgroup.append(option)

    const button = document.createElement("button")
    button.type = "button"
    button.className = "gallery-item"
    button.dataset.exampleId = example.id
    const name = document.createElement("span")
    name.className = "gallery-item-name"
    name.textContent = example.label
    const hint = document.createElement("span")
    hint.className = "gallery-item-hint"
    hint.textContent = example.description
    button.append(name, hint)
    button.addEventListener("click", () => selectExample(example.id))
    group.append(button)
    sidebarButtons.set(example.id, button)
  }

  exampleList.append(group)
}

function syncExampleUI(example: PlaygroundExample) {
  activeExample = example
  exampleSelect.value = example.id
  exampleHeading.textContent = example.label
  exampleDescription.textContent = example.description
  for (const [id, button] of sidebarButtons) {
    if (id === example.id) button.setAttribute("aria-current", "true")
    else button.removeAttribute("aria-current")
  }
}

const startUrl = new URL(location.href)
const initialId = startUrl.searchParams.get("example")
const initialExample = examples.find(({ id }) => id === initialId) ?? examples[0]!
syncExampleUI(initialExample)

// Code from a share link, while the link's hash is still in the address bar.
let sharedSource: string | null = null
// Bumped by Reset and example switches, which replace the buffer wholesale.
let sourceEpoch = 0
// Shared code is someone else's code. It runs only in the sandboxed preview,
// but it still waits for an explicit Run instead of mounting on load.
let sharedRunPending = false

const editor = createEditor({
  parent: editorHost,
  doc: loadDraft(initialExample.id) ?? initialExample.source,
  onChange: handleEdit,
  onSubmit: runExplicitly,
})

function dropSharedSource() {
  sharedSource = null
  if (location.hash) {
    history.replaceState(history.state, "", withoutSharedSource(new URL(location.href)))
  }
}

// A link's code replaces local work (a saved draft, or edits typed while the
// link decoded) only when the user agrees. Run saves it as the draft.
const bootSource = editor.getValue()
const initialSourceReady = readSharedSource(startUrl).then((shared) => {
  // The user already moved on to another example while the link decoded.
  if (shared === null || activeExample !== initialExample) return
  const current = editor.getValue()
  const localWork = current !== bootSource ? current : loadDraft(initialExample.id)
  // Edits typed while the link decoded may not be saved (storage blocked).
  const unsaved = localWork !== null && localWork !== loadDraft(initialExample.id)
  if (
    localWork !== null &&
    localWork !== shared &&
    !confirm(
      `This link comes with its own code for "${initialExample.label}". ` +
        (unsaved
          ? "Open it instead of your unsaved edits? They will be discarded."
          : "Open it instead of your saved draft? Your draft stays saved until you run the shared code."),
    )
  ) {
    dropSharedSource()
    return
  }
  sharedSource = shared
  if (shared !== editor.getValue()) editor.load(shared)
  sharedRunPending = shared !== initialExample.source
  sharedNote.hidden = !sharedRunPending
})

// The playground reads shared code once, on load. Following another share
// link in the same tab only changes the hash, so load the page again.
window.addEventListener("hashchange", () => {
  location.reload()
})

function handleEdit(source: string) {
  // Until the user presses Run, edits to shared code neither run nor become a
  // draft that a later visit would run automatically. Leaving the page warns.
  if (sharedRunPending) return
  persistEdits(source)
  scheduleRun()
}

function persistEdits(source: string) {
  // The link's code is stale once edited; drop it when the draft holds the
  // buffer. Without storage the hash stays, and leaving the page warns.
  if (saveDraft(activeExample.id, source, activeExample.source)) dropSharedSource()
}

function clearSharedRunGate() {
  sharedRunPending = false
  sharedNote.hidden = true
}

/** The code a reload would bring back for the active example. */
function persistedSource(): string {
  return sharedSource ?? loadDraft(activeExample.id) ?? activeExample.source
}

function hasUnsavedEdits(): boolean {
  return editor.getValue() !== persistedSource()
}

window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedEdits()) event.preventDefault()
})

function selectExample(id: string) {
  const example = examples.find((item) => item.id === id)
  if (!example || example === activeExample) return
  if (hasUnsavedEdits() && !confirm(`Discard your edits to "${activeExample.label}"?`)) {
    exampleSelect.value = activeExample.id
    return
  }
  syncExampleUI(example)
  sourceEpoch += 1
  clearSharedRunGate()
  sharedSource = null
  const url = withoutSharedSource(new URL(location.href))
  url.searchParams.set("example", example.id)
  history.replaceState(history.state, "", url)
  clearCapturedEvents()
  // A fresh undo history, so Undo cannot bring back the previous example.
  editor.load(loadDraft(example.id) ?? example.source)
  void run()
}

exampleSelect.addEventListener("change", () => {
  selectExample(exampleSelect.value)
})

runButton.addEventListener("click", runExplicitly)

resetButton.addEventListener("click", () => {
  const source = editor.getValue()
  if (
    source !== activeExample.source &&
    !confirm(`Discard your edits and restore the original "${activeExample.label}" example?`)
  ) {
    return
  }
  sourceEpoch += 1
  if (sharedRunPending) {
    // The original example is trusted code, so Reset ends a shared-code gate.
    // A fresh undo history keeps Undo from bringing the shared code back past
    // the gate.
    clearSharedRunGate()
    editor.load(activeExample.source)
    persistEdits(activeExample.source)
  } else {
    // A user edit (undoable): clears the draft.
    editor.setValue(activeExample.source)
  }
  // Reset discards shared code even when storage is unavailable.
  dropSharedSource()
  clearCapturedEvents()
  void run()
})

shareButton.addEventListener("click", async () => {
  const epoch = sourceEpoch
  const copied = editor.getValue()
  const url = await buildShareUrl(
    new URL(location.href),
    activeExample.id,
    copied,
    activeExample.source,
  )
  const label = url.hash ? "Copied with your edits" : "Copied!"
  try {
    if (!navigator.clipboard) throw new Error("Clipboard unavailable")
    await navigator.clipboard.writeText(url.href)
    shareButton.textContent = label
    window.setTimeout(() => {
      shareButton.textContent = "Copy link"
    }, 1600)
  } catch {
    // No clipboard access: put the link in the address bar to copy by hand.
    // A reload then restores the code in that link. Skip it when the user
    // reset or switched examples while the clipboard request was pending.
    if (epoch !== sourceEpoch) return
    history.replaceState(history.state, "", url)
    sharedSource = url.hash ? copied : null
  }
})

function scheduleRun() {
  window.clearTimeout(debounceTimer)
  debounceTimer = window.setTimeout(() => {
    void run({ explicit: false })
  }, 350)
}

// --- Live Events & FormData Inspector ------------------------------------

function clearCapturedEvents() {
  capturedEventCount = 0
  eventBadge.hidden = true
  eventBadge.textContent = "0"
  eventLog.innerHTML =
    '<li class="event-empty">Interact with the preview to capture bubbling native events.</li>'
}

function appendCapturedEvent(eventType: string, eventDetail: string) {
  if (capturedEventCount === 0) {
    eventLog.replaceChildren()
  }
  capturedEventCount += 1
  eventBadge.hidden = false
  eventBadge.textContent = String(capturedEventCount)

  const item = document.createElement("li")
  item.className = "event-item"
  const type = document.createElement("span")
  type.className = "event-type"
  type.textContent = eventType

  const detail = document.createElement("span")
  detail.className = "event-detail"
  detail.textContent = eventDetail

  const time = document.createElement("span")
  time.className = "event-time"
  time.textContent = new Date().toLocaleTimeString([], {
    hour12: false,
    minute: "2-digit",
    second: "2-digit",
  })

  item.append(type, detail, time)
  eventLog.prepend(item)
  while (eventLog.childElementCount > 40) {
    eventLog.lastElementChild?.remove()
  }
}

const noFormsText = "No <form> found in the current preview."

function renderFormData(forms: FormSnapshot[]) {
  formDataOutput.textContent =
    forms.length === 0
      ? noFormsText
      : JSON.stringify(forms.length === 1 ? forms[0] : forms, null, 2)
}

/** Asks the preview frame for its forms; the reply arrives through onForms. */
function refreshFormDataSnapshot() {
  if (!previewHost.readForms()) renderFormData([])
}

clearEventsButton.addEventListener("click", clearCapturedEvents)
refreshFormDataButton.addEventListener("click", refreshFormDataSnapshot)

// --- Resizable Split Pane ------------------------------------------------

let splitPercent = 46

const minSplit = 24
const maxSplit = 72

function applySplit(next: number) {
  splitPercent = Math.max(minSplit, Math.min(maxSplit, next))
  workspace.style.setProperty("--split", `${splitPercent}%`)
  const now = Math.round(splitPercent)
  splitter.setAttribute("aria-valuenow", String(now))
  splitter.setAttribute("aria-valuetext", `Editor ${now}% wide`)
}

applySplit(splitPercent)

splitter.addEventListener("pointerdown", (event) => {
  event.preventDefault()
  splitter.dataset.dragging = "true"
  splitter.setPointerCapture(event.pointerId)

  const onMove = (moveEvent: PointerEvent) => {
    const rect = workspace.getBoundingClientRect()
    if (rect.width <= 0) return
    const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100
    applySplit(pct)
  }
  const onUp = () => {
    delete splitter.dataset.dragging
    splitter.removeEventListener("pointermove", onMove)
    splitter.removeEventListener("pointerup", onUp)
    splitter.removeEventListener("pointercancel", onUp)
  }
  splitter.addEventListener("pointermove", onMove)
  splitter.addEventListener("pointerup", onUp)
  splitter.addEventListener("pointercancel", onUp)
})

splitter.addEventListener("keydown", (event) => {
  // Leave modified keys (Alt+Left is Back) to the browser.
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key === "ArrowLeft") {
    event.preventDefault()
    applySplit(splitPercent - 3)
  } else if (event.key === "ArrowRight") {
    event.preventDefault()
    applySplit(splitPercent + 3)
  } else if (event.key === "Home") {
    event.preventDefault()
    applySplit(minSplit)
  } else if (event.key === "End") {
    event.preventDefault()
    applySplit(maxSplit)
  }
})

// --- Compiler Run Loop ---------------------------------------------------

function renderDiagnostics(message: string, diagnostics: PlaygroundDiagnostic[]) {
  diagnosticsList.replaceChildren()
  editor.showDiagnostics(diagnostics)
  const entries = diagnostics.length > 0 ? diagnostics : [null]
  for (const diagnostic of entries) {
    const item = document.createElement("li")
    if (!diagnostic) {
      item.textContent = message
    } else {
      const code = document.createElement("strong")
      code.textContent = diagnostic.code
      item.append(code)
      const loc = diagnostic.loc
      if (loc) {
        const jump = document.createElement("button")
        jump.type = "button"
        jump.className = "diagnostic-location"
        jump.textContent = `line ${loc.startLine}, column ${loc.startColumn}`
        jump.addEventListener("click", () => {
          showView("editor")
          editor.revealLocation(loc.startLine, loc.startColumn)
        })
        item.append(" (", jump, ")")
      }
      item.append(`: ${diagnostic.message}`)
      if (diagnostic.hint) {
        const hint = document.createElement("em")
        hint.textContent = ` ${diagnostic.hint}`
        item.append(hint)
      }
      if (diagnostic.docsUrl) {
        const docs = document.createElement("a")
        docs.href = diagnostic.docsUrl
        docs.target = "_blank"
        docs.rel = "noopener noreferrer"
        docs.textContent = "Docs"
        item.append(" ", docs)
      }
    }
    diagnosticsList.append(item)
  }
  diagnosticsPanel.hidden = false
}

function showPreviewError(message: string) {
  previewError.textContent = message
  previewError.hidden = false
}

// After a failed build or mount the preview still runs the last working
// version; say so.
function setPreviewStale(stale: boolean) {
  const showsComponent = previewHost.hasComponent
  if (stale && showsComponent) preview.dataset.stale = "true"
  else delete preview.dataset.stale
  staleNote.hidden = !(stale && showsComponent)
}

/**
 * Compiles and mounts the editor's code. While shared code waits for consent
 * only an explicit Run (button or Mod-Enter) gets past the gate; debounced
 * runs and other automatic triggers stop here.
 */
async function run({ explicit = false }: { explicit?: boolean } = {}) {
  if (sharedRunPending && !explicit) return
  if (!compiler) return
  window.clearTimeout(debounceTimer)
  const token = (runToken += 1)
  // A newer run, even one that fails to compile, retires a mount in flight.
  previewHost.cancelPending()
  if (sharedRunPending) {
    // Run is the consent for shared code; it becomes the draft from here on.
    clearSharedRunGate()
    persistEdits(editor.getValue())
  }

  let result: PlaygroundTransform
  try {
    result = compiler.transform(editor.getValue(), `play${nextInstanceId}`)
  } catch (error) {
    const message = `The compiler failed: ${error instanceof Error ? error.message : String(error)}`
    renderDiagnostics(message, [])
    previewError.hidden = true
    setPreviewStale(true)
    statusChip.dataset.state = "unavailable"
    statusChip.textContent = "Compiler error"
    return
  }
  nextInstanceId += 1
  statusChip.dataset.state = "ready"
  statusChip.textContent = "Compiler ready"

  if (!result.ok) {
    renderDiagnostics(result.message, result.diagnostics)
    previewError.hidden = true
    setPreviewStale(true)
    return
  }

  diagnosticsPanel.hidden = true
  editor.showDiagnostics([])
  tagChip.textContent = `<${result.tagName}>`
  tagChip.hidden = false
  coreChip.textContent = result.coreVersion ? `naos-core ${result.coreVersion}` : ""

  let mounted: MountResult | null = null
  let mountError: unknown = null
  try {
    mounted = await previewHost.mount(result.code, result.tagName)
  } catch (error) {
    mountError = error
  }
  if (token !== runToken || mounted?.status === "superseded") return
  if (mounted?.status === "mounted") {
    previewError.hidden = true
    setPreviewStale(false)
    for (const message of mounted.runtimeErrors) showPreviewError(`Preview error: ${message}`)
  } else {
    showPreviewError(
      `Preview failed: ${mountError instanceof Error ? mountError.message : String(mountError)}`,
    )
    setPreviewStale(true)
  }

  latestGeneratedCode = result.code
  highlightedCode = ""
  if (activeTab === "compiled") {
    void ensureCompiledHighlighted()
  } else if (activeTab === "inspector") {
    refreshFormDataSnapshot()
  }
}

Promise.all([PlaygroundCompiler.load(assetUrl("naos-compiler.wasm")), initialSourceReady])
  .then(([loaded]) => {
    compiler = loaded
    statusChip.dataset.state = "ready"
    statusChip.textContent = "Compiler ready"
    runButton.disabled = false
    if (!sharedRunPending) void run()
  })
  .catch((error: unknown) => {
    statusChip.dataset.state = "unavailable"
    statusChip.textContent = "Compiler unavailable"
    unavailable.textContent =
      `The compiler module could not be loaded (${
        error instanceof Error ? error.message : String(error)
      }). ` +
      "If you are running the playground locally, build the assets first: pnpm build:playground"
    unavailable.hidden = false
  })
