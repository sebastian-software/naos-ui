import "./demo.css"
// This demo page renders every primitive, so it uses the package entry, which
// registers all of them. Apps should import elements by subpath instead, e.g.
// `import "@naos-ui/primitives/button"` (#455).
import "@naos-ui/primitives"
import { autoLayout } from "@naos-ui/motion"
import { createRouter, defineRoutes, type NaosRouteMatch } from "@naos-ui/router"
import "./counter.wc.tsx"
import "./disclosure.wc.tsx"
import "./effect-lifecycle-list.wc.tsx"
import "./field.wc.tsx"
import "./list-reconciler-probe.wc.tsx"
import "./note-form.wc.tsx"
import "./reactivity-probe.wc.tsx"
import "./style-probe.wc.tsx"
import "./toolbar.wc.tsx"
import "./toggle.wc.tsx"
import "./virtual-chat-demo.wc.tsx"
import "./virtual-combobox-demo.wc.tsx"
import "./virtual-list-demo.wc.tsx"
import "./virtual-paged-demo.wc.tsx"
import "./virtual-window-demo.wc.tsx"
import { restorePagesRedirect } from "./pages-redirect.ts"

// Before the router reads the URL: restore a deep link from the Pages 404 fallback.
restorePagesRedirect(import.meta.env.BASE_URL)

const counterEvent = document.querySelector("#counter-event")
const disclosureEvent = document.querySelector("#disclosure-event")
const fieldEvent = document.querySelector("#field-event")
const primitiveEvent = document.querySelector("#primitive-event")
const primitiveForm = document.querySelector("#primitive-form")
const primitiveFormEvent = document.querySelector("#primitive-form-event")
const toggleEvent = document.querySelector("#toggle-event")
const routerEvent = document.querySelector("#router-event")
const routerOutlet = document.querySelector("#router-outlet")
const routerSection = document.querySelector("#router-case")

type RouterProductActionData = {
  id: string
  note: string
}

type RouterProductData = {
  inventory: string
  label: string
}

class RouterHomeView extends HTMLElement {
  connectedCallback() {
    this.innerHTML = `
      <article class="router-view" data-view="home">
        <p class="case-kicker">Router view</p>
        <h3>Router home</h3>
        <p>Mounted from a plain Custom Element route target.</p>
      </article>
    `
  }
}

class RouterProductView extends HTMLElement {
  productId = ""

  connectedCallback() {
    const route = this.naosRoute
    this.productId = this.productId || route?.params.id || ""
    const data = route?.data as RouterProductData | undefined
    const actionData = route?.actionData as RouterProductActionData | undefined
    const note = actionData?.note ?? "Restock request"
    this.innerHTML = `
      <article class="router-view" data-view="product">
        <p class="case-kicker">Route params, loader, action</p>
        <h3>${escapeHtml(data?.label ?? `Product ${this.productId}`)}</h3>
        <p>Search tab: ${escapeHtml(route?.search.get("tab") ?? "none")}</p>
        <p>Loader data: ${escapeHtml(data?.inventory ?? "not loaded")}</p>
        <form class="router-form" data-naos-action method="post">
          <label>
            <span>Route note</span>
            <input name="note" value="${escapeHtml(note)}">
          </label>
          <button type="submit" class="native-action">Save note</button>
        </form>
        <p data-router-action-result>Action result: ${actionData ? `saved ${escapeHtml(actionData.note)}` : "none"}</p>
      </article>
    `
  }
}

class RouterSettingsView extends HTMLElement {
  connectedCallback() {
    if (this.querySelector("[data-naos-router-outlet]")) return
    this.innerHTML = `
      <article class="router-view" data-view="settings">
        <p class="case-kicker">Settings</p>
        <h3>Router settings</h3>
        <p>This view was lazy-loaded before mount.</p>
        <div data-naos-router-outlet></div>
      </article>
    `
  }
}

class RouterSettingsHomeView extends HTMLElement {
  connectedCallback() {
    this.innerHTML = `<p data-settings-child="home">General settings</p>`
  }
}

class RouterSettingsAppearanceView extends HTMLElement {
  connectedCallback() {
    this.innerHTML = `<p data-settings-child="appearance">Appearance settings</p>`
  }
}

class RouterNotFoundView extends HTMLElement {
  connectedCallback() {
    this.innerHTML = `
      <article class="router-view" data-view="not-found">
        <p class="case-kicker">Not found</p>
        <h3>Route not found</h3>
        <p>The router kept the app shell alive and mounted the fallback view.</p>
      </article>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "router-settings-home-view": RouterSettingsHomeView
    "router-settings-appearance-view": RouterSettingsAppearanceView
    "router-home-view": RouterHomeView
    "router-not-found-view": RouterNotFoundView
    "router-product-view": RouterProductView
    "router-settings-view": RouterSettingsView
  }

  interface HTMLElement {
    naosRoute?: NaosRouteMatch
  }
}

if (!customElements.get("router-home-view")) {
  customElements.define("router-home-view", RouterHomeView)
}
if (!customElements.get("router-product-view")) {
  customElements.define("router-product-view", RouterProductView)
}
if (!customElements.get("router-settings-view")) {
  customElements.define("router-settings-view", RouterSettingsView)
}
if (!customElements.get("router-settings-home-view")) {
  customElements.define("router-settings-home-view", RouterSettingsHomeView)
}
if (!customElements.get("router-settings-appearance-view")) {
  customElements.define("router-settings-appearance-view", RouterSettingsAppearanceView)
}
if (!customElements.get("router-not-found-view")) {
  customElements.define("router-not-found-view", RouterNotFoundView)
}

if (routerOutlet && routerSection) {
  const routes = defineRoutes([
    {
      path: "/",
      tag: "router-home-view",
      focusTarget: "h3",
      title: "Naos demos",
    },
    {
      path: "/products/:id",
      tag: "router-product-view",
      focusTarget: "h3,[autofocus]",
      load: async () => Promise.resolve(),
      loader({ params, search }) {
        const id = params.id ?? "unknown"
        const previousRuns = Number(document.body.dataset.routerLoaderRuns ?? "0")
        document.body.dataset.routerLoaderRuns = String(previousRuns + 1)
        return {
          inventory: search.get("tab") === "details" ? "18 units ready" : "summary hidden",
          label: `Product ${id}`,
        } satisfies RouterProductData
      },
      action({ formData, params }) {
        return {
          id: params.id ?? "unknown",
          note: String(formData.get("note") ?? ""),
        } satisfies RouterProductActionData
      },
      props({ params }) {
        return { productId: params.id }
      },
      attrs({ params }) {
        return { "data-product-id": params.id ?? null }
      },
      title({ params }) {
        return `Product ${params.id} - Naos demos`
      },
    },
    {
      path: "/settings",
      tag: "router-settings-view",
      focusTarget: "h3",
      load: async () => Promise.resolve(),
      meta: { description: "Naos router demo settings" },
      children: [
        { path: "/", tag: "router-settings-home-view" },
        {
          path: "appearance",
          tag: "router-settings-appearance-view",
          meta: {
            tags: [{ content: "appearance", name: "naos-demo-section" }],
            title: "Appearance - Naos demos",
          },
        },
      ],
    },
  ] as const)

  const router = createRouter({
    basePath: import.meta.env.BASE_URL,
    linkRoot: routerSection,
    outlet: routerOutlet,
    routes,
    notFound: {
      tag: "router-not-found-view",
    },
  })

  for (const anchor of routerSection.querySelectorAll<HTMLAnchorElement>("[data-router-to]")) {
    const routePath = anchor.dataset.routerTo
    if (!routePath) continue
    if (routePath === "/products/:id") {
      anchor.href = router.href(
        routePath,
        { id: "42" },
        {
          search: { tab: "details" },
        },
      )
    } else {
      anchor.href = router.href(routePath as "/" | "/settings")
    }
  }
  for (const anchor of routerSection.querySelectorAll<HTMLAnchorElement>(
    "[data-router-child-to]",
  )) {
    if (anchor.dataset.routerChildTo === "/settings/appearance") {
      anchor.href = `${router.href("/settings")}/appearance`
    }
  }

  router.addEventListener("naos:routechange", (event) => {
    if (event instanceof CustomEvent) {
      const detail = event.detail as { match: NaosRouteMatch }
      const value = detail.match.url.pathname + detail.match.url.search
      document.body.dataset.lastRouterRoute = value
      if (routerEvent) {
        routerEvent.textContent = `Last router route: ${value}`
      }
    }
  })

  router.addEventListener("naos:actioncommit", (event) => {
    if (event instanceof CustomEvent) {
      const detail = event.detail as { match: NaosRouteMatch }
      const actionData = detail.match.actionData as RouterProductActionData | undefined
      if (!actionData) return
      document.body.dataset.lastRouterAction = actionData.note
      if (routerEvent) {
        routerEvent.textContent = `Last router action: ${actionData.note}`
      }
    }
  })

  router.start()
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (char) => {
    switch (char) {
      case "&":
        return "&amp;"
      case "<":
        return "&lt;"
      case ">":
        return "&gt;"
      case '"':
        return "&quot;"
      case "'":
        return "&#39;"
      default:
        return char
    }
  })
}

document.addEventListener("change", (event) => {
  if (event instanceof CustomEvent) {
    const value = String(event.detail)
    document.body.dataset.lastChange = value
    if (counterEvent) {
      counterEvent.textContent = `Last counter event: ${value}`
    }
  }
})

document.addEventListener("toggle-change", (event) => {
  if (event instanceof CustomEvent) {
    const value = String(event.detail)
    document.body.dataset.lastToggle = value
    if (toggleEvent) {
      toggleEvent.textContent = `Last toggle event: ${value}`
    }
  }
})

document.addEventListener("disclosure-change", (event) => {
  if (event instanceof CustomEvent) {
    const value = String(event.detail)
    document.body.dataset.lastDisclosure = value
    if (disclosureEvent) {
      disclosureEvent.textContent = `Last disclosure event: ${value}`
    }
  }
})

document.addEventListener("field-change", (event) => {
  if (event instanceof CustomEvent) {
    const value = String(event.detail)
    document.body.dataset.lastField = value
    if (fieldEvent) {
      fieldEvent.textContent = `Last field event: ${value}`
    }
  }
})

document.addEventListener("naos-change", (event) => {
  if (event instanceof CustomEvent) {
    const value = JSON.stringify(event.detail)
    document.body.dataset.lastPrimitive = value
    if (primitiveEvent) {
      primitiveEvent.textContent = `Last primitive event: ${value}`
    }
  }
})

document.addEventListener("naos-open-change", (event) => {
  if (event instanceof CustomEvent) {
    const value = JSON.stringify(event.detail)
    document.body.dataset.lastPrimitive = value
    if (primitiveEvent) {
      primitiveEvent.textContent = `Last primitive event: ${value}`
    }
  }
})

document.addEventListener("naos-edit-change", (event) => {
  if (event instanceof CustomEvent) {
    const value = JSON.stringify(event.detail)
    document.body.dataset.lastPrimitive = value
    if (primitiveEvent) {
      primitiveEvent.textContent = `Last primitive event: ${value}`
    }
  }
})

document.addEventListener("naos-submit", (event) => {
  if (event instanceof CustomEvent) {
    const value = JSON.stringify(event.detail)
    document.body.dataset.lastPrimitive = value
    if (primitiveEvent) {
      primitiveEvent.textContent = `Last primitive event: ${value}`
    }
  }
})

document.addEventListener("naos-cancel", (event) => {
  if (event instanceof CustomEvent) {
    const value = JSON.stringify(event.detail)
    document.body.dataset.lastPrimitive = value
    if (primitiveEvent) {
      primitiveEvent.textContent = `Last primitive event: ${value}`
    }
  }
})

document.addEventListener("naos-create", (event) => {
  if (event instanceof CustomEvent) {
    const value = JSON.stringify(event.detail)
    document.body.dataset.lastPrimitive = value
    if (primitiveEvent) {
      primitiveEvent.textContent = `Last primitive event: ${value}`
    }
  }
})

document.addEventListener("naos-status-change", (event) => {
  if (event instanceof CustomEvent) {
    const value = JSON.stringify(event.detail)
    document.body.dataset.lastPrimitive = value
    if (primitiveEvent) {
      primitiveEvent.textContent = `Last primitive event: ${value}`
    }
  }
})

document.addEventListener("naos-select", (event) => {
  if (event instanceof CustomEvent) {
    const value = JSON.stringify(event.detail)
    document.body.dataset.lastPrimitive = value
    if (primitiveEvent) {
      primitiveEvent.textContent = `Last primitive event: ${value}`
    }
  }
})

document.addEventListener("naos-press", (event) => {
  if (event instanceof CustomEvent) {
    const value = JSON.stringify(event.detail)
    document.body.dataset.lastPrimitive = value
    if (primitiveEvent) {
      primitiveEvent.textContent = `Last primitive event: ${value}`
    }
  }
})

if (primitiveForm instanceof HTMLFormElement) {
  const formatEntry = ([name, entry]: [string, FormDataEntryValue]) =>
    `${name}:${entry instanceof File ? entry.name : String(entry)}`

  primitiveForm.addEventListener("submit", (event) => {
    event.preventDefault()
    const entries = [...new FormData(primitiveForm).entries()]
    const value = entries.length > 0 ? entries.map(formatEntry).join(", ") : "none"
    document.body.dataset.lastPrimitiveForm = value
    if (primitiveFormEvent) {
      primitiveFormEvent.textContent = `Last primitive form data: ${value}`
    }
  })

  primitiveForm.addEventListener("reset", () => {
    setTimeout(() => {
      const entries = [...new FormData(primitiveForm).entries()]
      const value = entries.length > 0 ? entries.map(formatEntry).join(", ") : "none"
      document.body.dataset.lastPrimitiveForm = value
      if (primitiveFormEvent) {
        primitiveFormEvent.textContent = `Last primitive form data: ${value}`
      }
    }, 50)
  })
}

const autoLayoutList = document.querySelector("#auto-layout-list")
const autoLayoutRotate = document.querySelector("#auto-layout-rotate")
const autoLayoutAdd = document.querySelector("#auto-layout-add")

if (autoLayoutList instanceof HTMLElement) {
  const disposeAutoLayout = autoLayout(autoLayoutList, { enter: "fade" })
  window.addEventListener("pagehide", disposeAutoLayout, { once: true })

  autoLayoutRotate?.addEventListener("click", () => {
    const firstItem = autoLayoutList.firstElementChild
    if (firstItem) autoLayoutList.append(firstItem)
  })

  autoLayoutAdd?.addEventListener("click", () => {
    const item = document.createElement("li")
    const index = autoLayoutList.children.length + 1
    item.dataset.autoLayoutItem = `item-${index}`
    item.textContent = `Item ${index}`
    autoLayoutList.append(item)
  })
}

type VirtualMemberItem = {
  readonly value: string
  readonly label: string
  readonly description: string
  readonly initials: string
  readonly role: string
  readonly disabled?: boolean
}

const virtualListbox = document.querySelector("#virtual-listbox-demo") as
  | (HTMLElement & {
      items?: readonly VirtualMemberItem[]
      virtual?: boolean | { size?: number; estimate?: number; overscan?: number }
      renderItem?: (item: VirtualMemberItem) => Node | string
    })
  | null
const virtualListboxEvent = document.querySelector("#virtual-listbox-event")

if (virtualListbox) {
  const names = [
    ["Ada Lovelace", "AL", "Core"],
    ["Grace Hopper", "GH", "Compiler"],
    ["Alan Turing", "AT", "Runtime"],
    ["Margaret Hamilton", "MH", "Systems"],
    ["Donald Knuth", "DK", "Algorithms"],
  ] as const

  virtualListbox.items = Array.from({ length: 10_000 }, (_, index) => {
    const [name, initials, role] = names[index % names.length]!
    return {
      value: `member-${index}`,
      label: `${name} #${index + 1}`,
      description: `${role} · member-${index}`,
      initials,
      role,
      disabled: index === 2,
    }
  })
  virtualListbox.virtual = { size: 44, overscan: 4 }
  virtualListbox.renderItem = (item) => {
    const row = document.createElement("span")
    row.dataset.memberRow = item.value
    row.style.cssText =
      "display:flex;align-items:center;justify-content:space-between;gap:0.5rem;width:100%;font-size:0.84rem;"

    const left = document.createElement("span")
    left.style.cssText = "display:flex;align-items:center;gap:0.5rem;min-width:0;"

    const avatar = document.createElement("span")
    avatar.textContent = item.initials
    avatar.style.cssText =
      "display:inline-grid;place-items:center;width:1.5rem;height:1.5rem;border-radius:999px;background:#ccfbf1;color:#115e59;font-size:0.7rem;font-weight:700;flex:none;"

    const title = document.createElement("span")
    title.textContent = item.label
    title.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"

    const tag = document.createElement("span")
    tag.textContent = item.role
    tag.style.cssText = "font-size:0.72rem;color:#475569;flex:none;"

    left.append(avatar, title)
    row.append(left, tag)
    return row
  }

  virtualListbox.addEventListener("naos-change", (event) => {
    const detail = (event as CustomEvent<{ value: string[] }>).detail
    if (virtualListboxEvent) {
      virtualListboxEvent.textContent =
        detail.value.length > 0
          ? `Selected members: ${detail.value.join(", ")}`
          : "Selected members: none"
    }
  })
}

const virtualSelect = document.querySelector("#virtual-select-demo") as
  | (HTMLElement & {
      items?: ReadonlyArray<{ value: string; label: string; description?: string }>
      virtual?: boolean | { size?: number; estimate?: number; overscan?: number }
    })
  | null
const virtualSelectEvent = document.querySelector("#virtual-select-event")

if (virtualSelect) {
  const zones = ["EU-West", "EU-Central", "US-East", "AP-Tokyo"] as const
  virtualSelect.items = Array.from({ length: 10_000 }, (_, index) => ({
    value: `dest-${index}`,
    label: `Cluster #${index + 1}`,
    description: zones[index % zones.length],
  }))
  virtualSelect.virtual = { size: 42, overscan: 4 }
  virtualSelect.addEventListener("naos-change", (event) => {
    const detail = (event as CustomEvent<{ value: string }>).detail
    if (virtualSelectEvent) {
      virtualSelectEvent.textContent = `Selected destination: ${detail.value || "none"}`
    }
  })
}
