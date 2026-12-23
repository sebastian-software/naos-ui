// @vitest-environment happy-dom
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { transformComponent } from "@naos-ui/compiler"
import { flush } from "@naos-ui/testing"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import "../dist/context-menu.mjs"
import "../dist/dialog.mjs"
import "../dist/dropdown.mjs"
import "../dist/hover-card.mjs"
import "../dist/menu.mjs"
import "../dist/popover.mjs"
import "../dist/tooltip.mjs"

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const distDirectory = resolve(sourceDirectory, "../dist")

const overlays = [
  "naos-context-menu",
  "naos-dialog",
  "naos-dropdown",
  "naos-hover-card",
  "naos-menu",
  "naos-popover",
  "naos-tooltip",
] as const
const disableable = ["naos-context-menu", "naos-hover-card", "naos-menu", "naos-tooltip"] as const

// One parent per overlay: overlays that are open together dismiss each other.
const bindings = ["closed", "open", "literal"] as const
type Binding = (typeof bindings)[number]

const pascalCase = (name: string) =>
  name.replaceAll(/(?:^|-)([a-z])/g, (_match, letter: string) => letter.toUpperCase())

function parentSource(tag: string, binding: Binding): string {
  const child = pascalCase(tag)
  const props = [
    // First on purpose: the props after it still apply to the opening.
    `open={${binding === "literal" ? "true" : "open()"}}`,
    ...(tag === "naos-dialog" ? ["modal={false}"] : []),
    ...((disableable as readonly string[]).includes(tag) ? ["disabled={disabled()}"] : []),
    "label={label()}",
  ]
  return `
import { host, onConnected, state } from "@naos-ui/core"
import { ${child} } from "./${tag.slice("naos-".length)}.wc.tsx"

export function ${child}Parent${pascalCase(binding)}() {
  const open = state<boolean | undefined>(${binding === "open"})
  const disabled = state(false)
  const label = state("Before")
  onConnected(() => {
    Object.assign(host().element, {
      setOpen: (next: boolean | undefined) => open.set(next),
      setDisabled: (next: boolean) => disabled.set(next),
      setLabel: (next: string) => label.set(next),
    })
  })
  return <section><${child} ${props.join(" ")} /></section>
}
`
}

type Overlay = HTMLElement & { open: boolean }
type Parent = HTMLElement & {
  setOpen(next: boolean | undefined): void
  setDisabled(next: boolean): void
  setLabel(next: string): void
}

let directory = ""

beforeAll(async () => {
  directory = mkdtempSync(join(sourceDirectory, ".tmp-parent-open-binding-"))
  for (const tag of overlays) {
    for (const binding of bindings) {
      const name = `${tag.slice("naos-".length)}-parent-${binding}`
      const { code } = transformComponent({
        filename: join(sourceDirectory, `${name}.wc.tsx`),
        packageJsonPath: resolve(sourceDirectory, "../package.json"),
        source: parentSource(tag, binding),
      })
      const output = join(directory, `${name}.gen.js`)
      writeFileSync(
        output,
        code.replaceAll(
          /"\.\/([a-z-]+)\.wc\.tsx"/g,
          (_match, module: string) =>
            `"${pathToFileURL(join(distDirectory, `${module}.mjs`)).href}"`,
        ),
      )
      await import(pathToFileURL(output).href)
    }
  }
})

afterAll(() => {
  if (directory) rmSync(directory, { force: true, recursive: true })
})

afterEach(() => {
  document.body.replaceChildren()
})

/** What the overlay shows, apart from the `.open` it reports. */
function isShown(overlay: Overlay): boolean {
  const root = overlay.shadowRoot!
  const dialog = root.querySelector("dialog")
  if (dialog) return dialog.open
  const popover = root.querySelector<Overlay>("ui-popover")
  if (popover) return popover.open
  return root.querySelector('[part~="root"]')!.getAttribute("data-state") === "open"
}

async function mountParent(tag: string, binding: Binding) {
  const parent = document.createElement(`${tag}-parent-${binding}`) as Parent
  const changed = vi.fn()
  // The event bubbles and is composed, so this hears it from the first render on.
  parent.addEventListener("naos-open-change", (event) => changed((event as CustomEvent).detail))
  document.body.append(parent)
  await flush()
  const overlay = parent.shadowRoot!.querySelector<Overlay>(tag)!
  return {
    parent,
    overlay,
    changed,
    async set(open: boolean | undefined) {
      parent.setOpen(open)
      await flush()
    },
    expectOpen(open: boolean) {
      expect(overlay.open).toBe(open)
      expect(isShown(overlay)).toBe(open)
    },
  }
}

/** Closes an open overlay the way a user does. */
async function dismiss(overlay: Overlay) {
  const root = overlay.shadowRoot!
  if (overlay.localName === "naos-dialog") {
    // What the close button's `request-close` command does; happy-dom has no commands.
    root.querySelector("dialog")!.close()
  } else if (overlay.localName === "naos-popover") {
    // An open popover's content is portaled into the document.
    document.querySelector<HTMLElement>('[part~="close"]')!.click()
  } else {
    const target = overlay.localName.endsWith("menu") ? "content" : "trigger"
    root.querySelector(`[part~="${target}"]`)!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    )
  }
  await flush()
}

describe.each(overlays)("a compiled parent's open={open()} on %s", (tag) => {
  it.each(["open", "literal"] as const)("opens it on the first render (%s)", async (binding) => {
    const { expectOpen, changed } = await mountParent(tag, binding)
    expectOpen(true)
    expect(changed).not.toHaveBeenCalled()
  })

  it("opens and closes it on every change, without naos-open-change", async () => {
    const { set, expectOpen, changed, overlay } = await mountParent(tag, "closed")
    expectOpen(false)
    for (const open of [true, false, true, undefined, true, false]) {
      await set(open)
      expectOpen(Boolean(open))
    }
    expect(changed).not.toHaveBeenCalled()
    expect(overlay.hasAttribute("open")).toBe(false)
  })

  it("opens it again after the user dismissed it", async () => {
    const { set, expectOpen, changed, overlay } = await mountParent(tag, "open")
    await dismiss(overlay)
    expectOpen(false)
    expect(changed.mock.calls).toEqual([[{ open: false }]])

    await set(false)
    expectOpen(false)
    await set(true)
    expectOpen(true)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it("opens it again after a script closed it", async () => {
    const { set, expectOpen, changed, overlay } = await mountParent(tag, "open")
    overlay.open = false
    await flush()
    expectOpen(false)

    await set(false)
    await set(true)
    expectOpen(true)
    expect(changed).not.toHaveBeenCalled()
  })

  it.each(["open", "literal"] as const)(
    "keeps it dismissed while the parent updates or moves for another reason (%s)",
    async (binding) => {
      const { expectOpen, parent, overlay } = await mountParent(tag, binding)
      await dismiss(overlay)
      parent.setLabel("After")
      await flush()
      expect(overlay.shadowRoot!.querySelector('[part~="trigger"]')!.textContent).toContain("After")
      expectOpen(false)

      const container = document.createElement("div")
      document.body.append(container)
      container.append(parent)
      await flush()
      expectOpen(false)
    },
  )
})

describe("open together with the parent's other props", () => {
  it.each(disableable)("opens %s that the same update enables", async (tag) => {
    const { parent, set, expectOpen } = await mountParent(tag, "closed")
    parent.setDisabled(true)
    await set(true)
    expectOpen(false)

    await set(false)
    parent.setDisabled(false)
    await set(true)
    expectOpen(true)
  })

  it("opens a dialog in the mode written after open", async () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal")
    const { set, expectOpen } = await mountParent("naos-dialog", "open")
    await set(false)
    await set(true)
    expectOpen(true)
    expect(showModal).not.toHaveBeenCalled()
    showModal.mockRestore()
  })
})
